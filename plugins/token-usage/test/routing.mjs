/**
 * Endpoint mapping fingerprint, v13 cache/reload round trips and authenticated
 * route/SSE/action contracts for token-usage.
 * Run: node plugins/token-usage/test/routing.mjs
 */
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCache } from '../cache.js'
import { createEndpoints, endpointsFile } from '../endpoints.js'
import { createRevisionHub } from '../revision.js'
import { createRoutes, EVENTS_PATH, RETRY_PATH, REBUILD_PATH } from '../routes.js'
import { createScanner, initialScanState } from '../scanner.js'
import { dayKeyOf } from '../scan.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const TIME = new Date(2026, 11, 19, 12, 0, 0, 0).getTime()
const DAY = dayKeyOf(TIME)
const logger = { info() {}, warn() {}, error() {} }
const scratch = mkdtempSync(join(tmpdir(), 'token-usage-routing-'))

function editor(providers) {
  return {
    configuration: () => [{
      entry: { options: { id: 'llm-pi-ai' } },
      override: { providers },
    }],
  }
}

function noopTimers() {
  return {
    timeout() { return () => {} },
    interval() { return () => {} },
  }
}

function makeState(fingerprint = '') {
  return {
    sessions: new Map(),
    dirtyIds: new Set(),
    dirty: false,
    scanning: false,
    updatedAt: 0,
    revision: 0,
    failures: 0,
    remapNeeded: false,
    fingerprint,
    signal: 0,
    scan: initialScanState(),
  }
}

function makePersistence(files) {
  const control = { listCalls: 0, openCalls: 0, opened: [] }
  return {
    control,
    persistence: {
      async list() {
        control.listCalls += 1
        return [...files.keys()].map((id, index) => ({ header: { id }, sizeBytes: 100 + index }))
      },
      async open(id) {
        control.openCalls += 1
        control.opened.push(id)
        return {
          inheritedEventCount: 0,
          async read() { return { events: files.get(id) || [] } },
          async close() {},
        }
      },
    },
  }
}

async function settle(predicate, message) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (predicate()) return true
    await new Promise(resolve => setImmediate(resolve))
  }
  failures.push(message)
  return false
}

try {
  // 1. Fingerprint follows key/address/pin but not labels.
  {
    let warnings = 0
    const epCtx = { logger: { ...logger, warn() { warnings += 1 } } }
    const ep = createEndpoints(scratch, epCtx)
    await ep.refresh()
    const firstConfig = editor({ p1: { baseURL: 'https://a.example/v1/', displayName: 'One' } })
    ep.configure(firstConfig)
    const fp1 = ep.fingerprint()
    check(fp1.length === 64 && /^[0-9a-f]+$/u.test(fp1), 'mapping fingerprint is a stable SHA-256 hex digest')
    check(ep.keyOf('p1') === 'https://a.example/v1', 'live base address is the endpoint bucket key')
    check(ep.facts('https://a.example/v1').label === 'One', 'display name is still exposed for presentation')

    ep.configure(editor({ p1: { baseURL: 'https://a.example/v1', displayName: 'One (renamed)' } }))
    check(ep.fingerprint() === fp1, 'displayName-only change keeps the mapping fingerprint')
    check(ep.facts('https://a.example/v1').label === 'One (renamed)', 'displayName-only change updates the displayed label')
    check(ep.keyOf('p1') === 'https://a.example/v1', 'displayName-only change keeps the bucket key')

    ep.configure(editor({ p1: { baseURL: 'https://b.example/v1', displayName: 'One (renamed)' } }))
    const fpAddress = ep.fingerprint()
    check(fpAddress !== fp1, 'base address change changes the mapping fingerprint')
    check(ep.keyOf('p1') === 'https://b.example/v1', 'address change changes the endpoint bucket key')

    const pin = (label, address, key = 'acct-1') => {
      writeFileSync(endpointsFile(scratch), JSON.stringify({
        providers: { retired: { key, label, address } },
      }))
    }
    pin('Old label', 'https://legacy.example/v1')
    await ep.refresh()
    ep.configure(editor({ p1: { baseURL: 'https://b.example/v1', displayName: 'One (renamed)' } }))
    const fpPin = ep.fingerprint()
    check(ep.keyOf('retired') === 'acct-1', 'pin key remains the bucket key for a retired route')
    check(ep.facts('acct-1').label === 'Old label' && ep.facts('acct-1').address === 'https://legacy.example/v1',
      'pin label and address are adopted')

    pin('New label', 'https://legacy.example/v1')
    await ep.refresh()
    ep.configure(editor({ p1: { baseURL: 'https://b.example/v1', displayName: 'One (renamed)' } }))
    check(ep.fingerprint() === fpPin, 'pin label-only change keeps the mapping fingerprint')
    check(ep.facts('acct-1').label === 'New label', 'pin label-only change updates the display label')
    check(ep.keyOf('retired') === 'acct-1', 'pin label-only change keeps the bucket key')

    pin('New label', 'https://legacy.example/v2')
    await ep.refresh()
    ep.configure(editor({ p1: { baseURL: 'https://b.example/v1', displayName: 'One (renamed)' } }))
    check(ep.fingerprint() !== fpPin, 'pin address change changes the mapping fingerprint')

    pin('New label', 'https://legacy.example/v2', 'acct-2')
    await ep.refresh()
    ep.configure(editor({ p1: { baseURL: 'https://b.example/v1', displayName: 'One (renamed)' } }))
    check(ep.keyOf('retired') === 'acct-2', 'pin key change changes the bucket key')
    check(warnings > 0, 'missing endpoint override file was handled through the logger without throwing')
  }

  // 2. Runtime rebuild and reload round trips over a real cache file.
  {
    const home = join(scratch, 'roundtrip')
    const events = [
      { seq: 1, time: TIME, type: 'request/header', data: { header: { config: { provider: 'p1', model: 'm1' } } } },
      { seq: 2, time: TIME, type: 'assistant/message', surfaceOp: 'append',
        data: { turn: 1, step: 1, usage: { inputTokens: 11, cacheReadTokens: 2, outputTokens: 3, cacheWriteTokens: 4 },
          message: { source: { provider: 'p1', model: 'm1' }, content: [{ text: 'ok' }] } } },
    ]
    const files = new Map([['s1', events]])
    const ep = createEndpoints(home, epCtx())
    await ep.refresh()
    ep.configure(editor({ p1: { baseURL: 'https://old.example/v1', displayName: 'Old' } }))
    const oldFp = ep.fingerprint()
    const oldKey = `${DAY}\thttps://old.example/v1\tm1`
    const newKey = `${DAY}\thttps://new.example/v1\tm1`

    const state = makeState('')
    const { control, persistence } = makePersistence(files)
    const cache = createCache(null, {
      state,
      home,
      now: () => TIME,
      retentionDays: 400,
      sessionRetentionMs: 90 * 86_400_000,
      fingerprint: () => ep.fingerprint(),
      buildEndpoints: () => ep.entries(),
    })
    const scanner = createScanner({
      state,
      endpoints: ep,
      persistence,
      timers: noopTimers(),
      now: () => TIME,
      onFinished: () => { state.dirty = true },
    })
    const initial = await scanner.scanAll({ reason: 'initial' })
    check(initial.status === 'ok' && initial.rescanned === 1 && control.openCalls === 1, 'initial cold scan reads the session once')
    check(state.fingerprint === oldFp && state.sessions.get('s1')?.days?.has(oldKey), 'old mapping produced the old endpoint bucket')
    await cache.save()
    const oldRaw = readFileSync(join(home, 'cache', 'dsh-token-usage.json'), 'utf8')
    const oldPersisted = JSON.parse(oldRaw)
    check(oldPersisted.version === 13 && oldPersisted.fingerprint === oldFp && oldPersisted.sessions?.s1?.d?.[oldKey],
      'v13 cache persists old mapping fingerprint and old-key bucket')

    // Runtime mapping edit + explicit rebuild, with the same sizeBytes.
    ep.configure(editor({ p1: { baseURL: 'https://new.example/v1', displayName: 'Old' } }))
    const newFp = ep.fingerprint()
    check(newFp !== oldFp, 'runtime mapping edit changes the fingerprint')
    state.remapNeeded = true
    const rebuilt = await scanner.requestRebuild()
    check(rebuilt.rebuild === true && rebuilt.status === 'ok' && rebuilt.cached === 0 && rebuilt.rescanned === 1,
      'explicit rebuild ignores size cache and fully rescans')
    check(control.openCalls === 2, 'rebuild reads the session again despite the unchanged sizeBytes')
    check(state.remapNeeded === false && state.fingerprint === newFp, 'successful rebuild clears remapNeeded and advances fingerprint')
    check(state.sessions.get('s1').days.has(newKey) && !state.sessions.get('s1').days.has(oldKey),
      'successful rebuild removes old-key buckets and installs new-key buckets')
    await cache.save()
    const newPersisted = JSON.parse(readFileSync(join(home, 'cache', 'dsh-token-usage.json'), 'utf8'))
    check(newPersisted.fingerprint === newFp && newPersisted.sessions?.s1?.d?.[newKey] && !newPersisted.sessions?.s1?.d?.[oldKey],
      'rebuilt v13 cache stores only the new generation buckets')

    // Rewind to the old saved file, then simulate a new activation after the
    // mapping changed while the plugin was inactive: cache invalidates and the
    // first scan recomputes from durable events instead of inheriting old keys.
    writeFileSync(join(home, 'cache', 'dsh-token-usage.json'), oldRaw)
    const reloadState = makeState('')
    const cacheReload = createCache(null, {
      state: reloadState,
      home,
      now: () => TIME,
      fingerprint: () => ep.fingerprint(),
      buildEndpoints: () => ep.entries(),
    })
    const loaded = await cacheReload.load()
    check(loaded?.invalidated === 'fingerprint' && loaded?.sessions?.size === 0,
      'reload with a changed mapping rejects the old v13 session buckets even when sizeBytes match')
    for (const [id, stored] of loaded?.sessions || []) reloadState.sessions.set(id, stored)
    reloadState.fingerprint = loaded.fingerprint
    ep.adoptLoaded(loaded.endpoints)
    ep.configure(editor({ p1: { baseURL: 'https://new.example/v1', displayName: 'Old' } }))
    const scanReload = createScanner({
      state: reloadState,
      endpoints: ep,
      persistence,
      timers: noopTimers(),
      now: () => TIME,
      onFinished: () => { reloadState.dirty = true },
    })
    const reloaded = await scanReload.scanAll({ reason: 'initial' })
    check(reloaded.status === 'ok' && reloaded.rescanned === 1 && reloaded.cached === 0 && control.openCalls === 3,
      'reload after fingerprint mismatch triggers one full rescan')
    check(reloadState.sessions.get('s1').days.has(newKey) && !reloadState.sessions.get('s1').days.has(oldKey),
      'reload rescan recomputes old cache into new mapping buckets with no old key residual')
    check(reloadState.fingerprint === newFp && reloadState.remapNeeded === false,
      'reload scan advances to the live mapping fingerprint')
    await cacheReload.save()

    // A label-only change while inactive keeps the fingerprint; the valid v13
    // cache is reused and no session log is opened again.
    ep.configure(editor({ p1: { baseURL: 'https://new.example/v1', displayName: 'New label' } }))
    check(ep.fingerprint() === newFp, 'inactive label-only edit keeps the fingerprint')
    const labelState = makeState('')
    const cacheLabel = createCache(null, {
      state: labelState,
      home,
      now: () => TIME,
      fingerprint: () => ep.fingerprint(),
      buildEndpoints: () => ep.entries(),
    })
    const labelLoaded = await cacheLabel.load()
    check(labelLoaded?.sessions?.has('s1') && labelLoaded?.invalidated === undefined,
      'label-only reload still reuses matching v13 buckets')
    for (const [id, stored] of labelLoaded.sessions) labelState.sessions.set(id, stored)
    labelState.fingerprint = labelLoaded.fingerprint
    const openedBefore = control.openCalls
    const scanLabel = createScanner({
      state: labelState,
      endpoints: ep,
      persistence,
      timers: noopTimers(),
      now: () => TIME,
      onFinished: () => { labelState.dirty = true },
    })
    const labelScan = await scanLabel.scanAll({ reason: 'initial' })
    check(labelScan.status === 'ok' && labelScan.cached === 1 && labelScan.rescanned === 0,
      'label-only reload counts the cache hit without rescan')
    check(control.openCalls === openedBefore, 'label-only reload does not open or reread the session log')
    check(ep.facts('https://new.example/v1').label === 'New label', 'label-only reload updates the displayed endpoint label')
  }

  // 3. Routes: both ranking surfaces exclude unknown models, unattributed is
  // reported separately, scan status/error is visible, and all routes are
  // required-auth. SSE carries only revision/status and cleans up its stream.
  {
    const now = Date.now()
    const today = dayKeyOf(now)
    const state = {
      sessions: new Map([['s1', {
        days: new Map([
          [`${today}\tp1\tm1`, { m: 10, h: 1, o: 5, cw: 2, ic: 3, oc: 4, n: 1 }],
          [`${today}\tunknown\tunknown`, { m: 9, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 }],
          [`${today}\tp1\tunknown`, { m: 4, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 }],
        ]),
        unattributedAttempts: 2,
        unattributedDays: { [today]: 2 },
      }]]),
      scanning: false,
      updatedAt: now - 1000,
      revision: 7,
      signal: 3,
      remapNeeded: true,
      scan: {
        status: 'partial', error: 'read-failed', failed: 1,
        failedAt: now - 500, nextRetryAt: now + 1000, retryExhausted: false,
        errors: [{ scope: 'session', id: 's2', code: 'read-failed' }],
      },
    }
    const endpoints = {
      keyOf: provider => provider,
      facts: key => ({ key, label: key, address: null, addressKnown: false, providers: [key] }),
      entries: () => ({}),
      fingerprint: () => 'route-fp',
    }
    const hub = createRevisionHub()
    const actions = { retry: 0, rebuild: 0 }
    const scanner = {
      async requestRetry() { actions.retry += 1; return state.scan },
      async requestRebuild() { actions.rebuild += 1; return state.scan },
    }
    const registered = []
    const ctx = {
      effect(fn) { return fn() },
      get(name) {
        if (name !== 'webServer') return undefined
        return { register(route) { registered.push(route); return () => {} } }
      },
    }
    const routes = createRoutes(ctx, {
      state,
      endpoints,
      scanner,
      hub,
      sessionQuery: { async readSession() { return { events: [] } } },
      maxHistoryDays: 30,
      clientErrorFile: join(scratch, 'client.log'),
      now: () => now,
    })
    routes.registerAll()
    check(registered.length === 9, `nine authenticated routes are registered (got ${registered.length})`)
    check(registered.every(route => route.auth === 'required'), 'every token-usage route declares required auth through shared/http')
    const byPath = new Map(registered.map(route => [route.path, route]))
    check([EVENTS_PATH, RETRY_PATH, REBUILD_PATH].every(path => byPath.has(path)), 'SSE/retry/rebuild routes are registered')

    const todaySnap = routes.snapshotToday()
    check(todaySnap.total === 31 && todaySnap.models.length === 1 && todaySnap.models[0].model === 'm1',
      'today total keeps unattributed tokens but model ranking excludes unknown')
    check(todaySnap.sources.every(row => row.key !== 'unknown') && todaySnap.sources[0].key === 'p1' && todaySnap.sources[0].total === 22,
      'today endpoint ranking excludes unknown endpoint but keeps partially attributed p1 totals')
    check(todaySnap.unattributedAttempts === 2 && todaySnap.unattributed.tokens === 13 && todaySnap.unattributed.requests === 2,
      'today reports unattributed attempt count and tokens separately')
    check(todaySnap.scan.status === 'partial' && todaySnap.scan.error === 'read-failed' && todaySnap.revision === 7,
      'today exposes scan status/error and aggregate revision')

    const historySnap = routes.snapshotHistory(30)
    check(historySnap.totals.total === 31 && historySnap.totals.requests === 3 && historySnap.totals.dailyAverage === 31 / 30,
      'history totals include all buckets including unattributed requests')
    check(historySnap.scan.status === 'partial' && historySnap.scan.error === 'read-failed' && historySnap.unattributedAttempts === 2,
      'history route exposes scan and attribution state')

    const sourcesSnap = routes.snapshotSources(30)
    check(sourcesSnap.models.length === 1 && sourcesSnap.models[0].model === 'm1', 'global model ranking excludes unknown models')
    check(sourcesSnap.endpoints.length === 1 && sourcesSnap.endpoints[0].key === 'p1', 'endpoint ranking excludes unknown endpoint')
    check(sourcesSnap.endpoints[0].models.length === 1 && sourcesSnap.endpoints[0].models[0].model === 'm1',
      'nested endpoint model ranking excludes unknown models')
    check(sourcesSnap.endpoints[0].total === 22 && sourcesSnap.totals.total === 31, 'endpoint rows exclude unattributed summary while totals include it')
    check(sourcesSnap.unattributedAttempts === 2 && sourcesSnap.unattributed.tokens === 13,
      'sources snapshot exposes its unattributed summary')
    check(sourcesSnap.scan.status === 'partial' && sourcesSnap.scan.error === 'read-failed', 'sources route exposes scan status/error')

    const auditSnap = routes.snapshotAudit()
    check(auditSnap.unattributedAttempts === 2 && auditSnap.top[0]?.unattributedAttempts === 2,
      'audit reports unattributed attempts globally and per session')
    check(auditSnap.scan.status === 'partial' && auditSnap.scan.error === 'read-failed' && auditSnap.revision === 7,
      'audit exposes scan status/error and revision')

    let activeSockets = new Set()
    let base = ''
    const server = http.createServer((req, res) => {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname
      const route = byPath.get(pathname)
      if (!route) { res.statusCode = 404; res.end(); return }
      void route.handler(req, res)
    })
    server.on('connection', socket => {
      activeSockets.add(socket)
      socket.on('close', () => activeSockets.delete(socket))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${server.address().port}`
    try {
      const todayHttp = await (await fetch(`${base}/dsh-token-usage/today`)).json()
      check(todayHttp.total === 31 && todayHttp.scan.status === 'partial' && todayHttp.scan.error === 'read-failed',
        'HTTP today route carries aggregate and scan status/error')
      const sourcesHttp = await (await fetch(`${base}/dsh-token-usage/sources?days=30`)).json()
      check(sourcesHttp.models.every(row => row.model !== 'unknown') && sourcesHttp.unattributedAttempts === 2,
        'HTTP sources route filters unknown ranking and exposes unattributed count')
      const revisionHttp = await (await fetch(`${base}/dsh-token-usage/revision`)).json()
      check(revisionHttp.revision === 7 && revisionHttp.signal === 3 && revisionHttp.scan.status === 'partial',
        'HTTP revision route includes signal and scan state')

      const retryResponse = await fetch(`${base}${RETRY_PATH}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      check(retryResponse.status === 200 && (await retryResponse.json()).ok === true && actions.retry === 1,
        'authenticated POST retry invokes the scan controller')
      const rebuildResponse = await fetch(`${base}${REBUILD_PATH}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      check(rebuildResponse.status === 200 && (await rebuildResponse.json()).ok === true && actions.rebuild === 1,
        'authenticated POST rebuild invokes the scan controller')
      const noMedia = await fetch(`${base}${RETRY_PATH}`, { method: 'POST', body: '{}' })
      check(noMedia.status === 415 && actions.retry === 1, 'retry route uses shared/http JSON media enforcement')
      const wrongMethod = await fetch(`${base}${REBUILD_PATH}`)
      check(wrongMethod.status === 405 && actions.rebuild === 1, 'rebuild route rejects non-POST methods')

      // SSE: initial snapshot, one hub update, then cleanup ends the stream.
      const controller = new AbortController()
      const response = await fetch(`${base}${EVENTS_PATH}`, { signal: controller.signal })
      check(response.status === 200 && response.headers.get('content-type')?.startsWith('text/event-stream'),
        'events route opens a text/event-stream response')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      async function nextEvent() {
        for (;;) {
          const boundary = buffer.indexOf('\n\n')
          if (boundary >= 0) {
            const block = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            const data = block.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
            if (data) return JSON.parse(data)
            continue
          }
          const { value, done } = await reader.read()
          if (done) return null
          buffer += decoder.decode(value, { stream: true })
        }
      }
      const first = await nextEvent()
      check(first?.signal === 3 && first?.revision === 7 && first?.scan?.status === 'partial',
        'SSE first frame is the current revision/status snapshot')
      check(!Object.hasOwn(first || {}, 'sessions') && !Object.hasOwn(first || {}, 'points') && !Object.hasOwn(first || {}, 'totals'),
        'SSE carries only aggregate revision/status, not usage rows')
      state.signal = 4
      state.revision = 8
      state.scan = { ...state.scan, status: 'ok', error: null, failed: 0 }
      hub.publish(routes.revisionSnapshot())
      const second = await nextEvent()
      check(second?.signal === 4 && second?.revision === 8 && second?.scan?.status === 'ok',
        'hub publish delivers the updated aggregate revision/status frame')
      check(hub.size() === 1, 'one SSE subscriber is tracked before cleanup')
      routes.closeStreams()
      check(hub.size() === 0, 'closeStreams unsubscribes and cleans the SSE connection')
      const end = await reader.read()
      check(end.done === true, 'closeStreams ends the SSE HTTP response')

      // A client disconnect also releases its hub subscription.
      const controller2 = new AbortController()
      const response2 = await fetch(`${base}${EVENTS_PATH}`, { signal: controller2.signal })
      const reader2 = response2.body.getReader()
      await reader2.read()
      check(hub.size() === 1, 'second SSE client subscribed')
      controller2.abort()
      try { await reader2.cancel() } catch {}
      await settle(() => hub.size() === 0, 'client disconnect removes the SSE subscription')
      check(hub.size() === 0, 'aborted SSE client leaves no hub listener')
    } finally {
      routes.closeStreams()
      for (const socket of activeSockets) socket.destroy()
      await new Promise(resolve => server.close(resolve))
    }
  }
} finally {
  try { rmSync(scratch, { recursive: true, force: true }) } catch {}
}

function epCtx() {
  return { logger }
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — mapping fingerprint, v13 rebuild/reload round trips, attribution routes and authenticated SSE/actions passed')
