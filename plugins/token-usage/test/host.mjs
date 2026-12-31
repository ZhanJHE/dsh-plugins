/**
 * Host wiring smoke with a mock Cordis context: real index.apply, routes,
 * endpoints configEditor, cache file and projection re-registration during a
 * runtime mapping change → explicit rebuild round trip.
 * Run: node plugins/token-usage/test/host.mjs
 */
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, inject } from '../index.js'
import { dayKeyOf } from '../scan.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
// Local noon of a fixed date: the expected local day is the same in every
// timezone, while the injected clock below is the only source of "now".
const TIME = new Date(2026, 11, 19, 12, 0, 0, 0).getTime()
let clock = TIME
const home = mkdtempSync(join(tmpdir(), 'token-usage-host-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = home

function createContext(providersRef) {
  const listeners = new Map()
  const effects = []
  const routes = []
  const pending = new Map()
  let nextTimer = 1
  const control = {
    listCalls: 0,
    openCalls: 0,
    projections: [],
    disposedProjections: 0,
    feedListeners: new Set(),
    liveStates: new Map(),
  }
  const events = [
    { seq: 1, time: TIME, type: 'request/header', data: { header: { config: { provider: 'p1', model: 'm1' } } } },
    { seq: 2, time: TIME, type: 'assistant/message', surfaceOp: 'append',
      data: { turn: 1, step: 1, usage: { inputTokens: 10, cacheReadTokens: 0, outputTokens: 5, cacheWriteTokens: 2 },
        message: { source: { provider: 'p1', model: 'm1' }, content: [{ text: 'ok' }] } } },
  ]
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') effects.push(disposer)
      return disposer
    },
    on(name, listener) {
      const list = listeners.get(name) || []
      list.push(listener)
      listeners.set(name, list)
      return () => {
        const current = listeners.get(name) || []
        const index = current.indexOf(listener)
        if (index >= 0) current.splice(index, 1)
      }
    },
    emit(name, ...args) {
      for (const listener of [...(listeners.get(name) || [])]) listener(...args)
    },
    get(name) {
      if (name === 'webServer') return ctx.webServer
      return undefined
    },
  }
  ctx.webServer = {
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }
  ctx.timer = {
    timeout(callback, delay) {
      const id = nextTimer++
      const handle = setTimeout(() => {
        pending.delete(id)
        callback()
      }, Math.max(0, Math.min(delay, 25)))
      pending.set(id, { kind: 'timeout', delay })
      return () => { pending.delete(id); clearTimeout(handle) }
    },
    interval(callback, delay) {
      const id = nextTimer++
      const handle = setInterval(callback, Math.max(delay, 60_000))
      pending.set(id, { kind: 'interval', delay })
      return () => { pending.delete(id); clearInterval(handle) }
    },
  }
  ctx.configEditor = {
    configuration: () => [{
      entry: { options: { id: 'llm-pi-ai' } },
      override: { providers: providersRef.current },
    }],
  }
  ctx.sessionPersistence = {
    async list() {
      control.listCalls += 1
      return [{ header: { id: 's1' }, sizeBytes: 100 }]
    },
    async open(id) {
      control.openCalls += 1
      return {
        inheritedEventCount: 0,
        async read() { return { events: id === 's1' ? events : [] } },
        async close() {},
      }
    },
    async stat() { return { sizeBytes: 100 } },
  }
  ctx.sessions = { list: () => [] }
  ctx.sessionQuery = { async readSession() { return { events, inheritedEventCount: 0 } } }
  ctx.sessionProjections = {
    async register(def) {
      control.projections.push(def)
      return {
        stateOf(session) {
          if (control.liveStates.has(session.id)) return control.liveStates.get(session.id)
          throw new Error('no live sessions in this host smoke')
        },
        async dispose() { control.disposedProjections += 1 },
      }
    },
    onEventChanged(listener) {
      control.feedListeners.add(listener)
      return () => { control.feedListeners.delete(listener) }
    },
  }
  return { ctx, control, effects, routes, pending }
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (await predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  failures.push(message)
  return false
}

let server
let socketSet = new Set()
let effects = []
let pendingTimers
let feedListenerCount
try {
  const providers = { p1: { baseURL: 'https://old.example/v1', displayName: 'Old' } }
  const providersRef = { current: providers }
  const { ctx, control, effects: registeredEffects, routes, pending } = createContext(providersRef)
  effects = registeredEffects
  pendingTimers = pending
  feedListenerCount = () => control.feedListeners.size
  apply(ctx, { now: () => clock })
  check(!inject.includes('timer') && !inject.includes('std:timer'),
    'host inject does not require a version-specific timer service name')
  check(routes.length === 9 && routes.every(route => route.auth === 'required'), 'apply registers nine required-auth routes before async initialization')
  check(control.projections.length === 0, 'projection registration happens asynchronously during activation')

  const byPath = new Map(routes.map(route => [route.path, route]))
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    const route = byPath.get(pathname)
    if (!route) { res.statusCode = 404; res.end(); return }
    void route.handler(req, res)
  })
  server.on('connection', socket => {
    socketSet.add(socket)
    socket.on('close', () => socketSet.delete(socket))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const today = async () => (await fetch(`${base}/dsh-token-usage/today`)).json()

  await waitFor(async () => {
    const body = await today()
    return body.scan?.status === 'ok' && body.revision === 1
  }, 'initial host scan completes with ok revision 1')
  const first = await today()
  check(first.total === 17 && first.scan.status === 'ok' && first.updatedAt > 0, 'host initial scan publishes cacheWrite-inclusive total and success state')
  check(control.projections.length === 1 && control.projections[0].key === 'localTokenUsage' && control.projections[0].stateVersion >= 4_000_000_000,
    'projection registers with a dated-attribution mapping-derived stateVersion')
  check(control.openCalls === 1, 'host initial scan reads the session once')
  const cacheFile = join(home, 'cache', 'dsh-token-usage.json')
  await waitFor(() => {
    try { return JSON.parse(readFileSync(cacheFile, 'utf8')).version === 13 } catch { return false }
  }, 'initial host scan flushes the v13 cache')
  const oldCache = JSON.parse(readFileSync(cacheFile, 'utf8'))
  const oldFp = oldCache.fingerprint
  check(typeof oldFp === 'string' && oldFp.length === 64 && Object.keys(oldCache.sessions.s1.d).some(key => key.includes('https://old.example/v1')),
    'host cache stores old mapping fingerprint and old-key buckets')

  // Runtime mapping edit (as emitted by the DSH settings/config events).
  providersRef.current = { p1: { baseURL: 'https://new.example/v1', displayName: 'Old' } }
  ctx.emit('settings/document-updated')
  const mapped = await waitFor(async () => (await today()).remapNeeded === true, 'settings event marks remapNeeded')
  const remappedBody = await today()
  check(mapped && remappedBody.scan.status === 'ok' && remappedBody.revision === 1 && remappedBody.updatedAt === first.updatedAt,
    'mapping change does not rewrite/rescan history or move success revision before rebuild')
  check(control.openCalls === 1, 'mapping change alone does not rescan')
  await waitFor(() => {
    try { return readFileSync(cacheFile, 'utf8') !== JSON.stringify(oldCache) } catch { return true }
  }, 'remap bookkeeping flushes endpoint registry')
  await new Promise(resolve => setTimeout(resolve, 40))
  const pendingSave = JSON.parse(readFileSync(cacheFile, 'utf8'))
  check(pendingSave.fingerprint === oldFp && Object.keys(pendingSave.sessions.s1.d).some(key => key.includes('https://old.example/v1')),
    'pending-remap cache keeps old bucket fingerprint so reload invalidates it')

  const rebuildResponse = await fetch(`${base}/dsh-token-usage/rebuild`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  })
  const rebuildBody = await rebuildResponse.json()
  check(rebuildResponse.status === 200 && rebuildBody.ok === true && rebuildBody.remapNeeded === false && rebuildBody.revision === 2,
    'rebuild route returns a cleared remapNeeded and new revision')
  check(control.openCalls === 2, 'rebuild route triggers a full cold rescan')
  check(control.projections.length === 2 && control.disposedProjections === 1,
    'rebuild recreates the projection generation and disposes the previous one')
  check(control.projections[1].stateVersion !== control.projections[0].stateVersion,
    'projection stateVersion changes with the mapping fingerprint')
  const rebuiltBody = await today()
  check(rebuiltBody.total === 17 && rebuiltBody.scan.status === 'ok' && rebuiltBody.revision === 2,
    'rebuilt aggregate has the same totals under the new mapping')
  await waitFor(() => {
    try { return JSON.parse(readFileSync(cacheFile, 'utf8')).fingerprint !== oldFp } catch { return false }
  }, 'rebuilt cache flushes with the new fingerprint')
  const rebuiltCache = JSON.parse(readFileSync(cacheFile, 'utf8'))
  check(Object.keys(rebuiltCache.sessions.s1.d).every(key => key.includes('https://new.example/v1') && !key.includes('https://old.example/v1')),
    'rebuilt cache contains only new-key buckets')

  // Label-only change: no remapNeeded and no extra session read; update is visible via registry.
  providersRef.current = { p1: { baseURL: 'https://new.example/v1', displayName: 'New label' } }
  ctx.emit('llm/adapters-updated')
  await waitFor(async () => (await today()).sources?.[0]?.label === 'New label', 'label-only event updates displayed endpoint label')
  const labelBody = await fetch(`${base}/dsh-token-usage/sources?days=30`).then(res => res.json())
  check(labelBody.endpoints?.[0]?.label === 'New label' && labelBody.remapNeeded === false, 'label-only change refreshes presentation without remapNeeded')
  check(control.openCalls === 2 && control.projections.length === 2, 'label-only change does not rescan or recreate the projection')

  // The same totals are still present after the label edit.
  const finalToday = await today()
  check(finalToday.total === 17 && finalToday.revision === 2 && finalToday.updatedAt === rebuiltBody.updatedAt,
    'label-only refresh preserves aggregate revision and totals')

  // Official sessionProjections.onEventChanged feed drives live revisions once;
  // the session/event fallback must not double-increment the aggregate.
  const liveSession = { id: 'live1' }
  const liveDay = dayKeyOf(clock)
  control.liveStates.set('live1', {
    days: { [`${liveDay}\tlive-endpoint\tm-live`]: { m: 20, h: 0, o: 4, cw: 1, ic: 2, oc: 3, n: 1 } },
    surface: { nodes: [], chars: 0 },
    assistantMessages: 1,
    noUsageMessages: 0,
    inherited: 0,
    unattributedAttempts: 1,
    unattributedDays: { [liveDay]: 1 },
    unattributedUndated: 0,
  })
  ctx.emit('session/event', liveSession, { type: 'assistant/attempt', seq: 1 })
  for (const listener of [...control.feedListeners]) {
    listener(liveSession, [{ key: 'localTokenUsage', val: { requests: 1 } }], 1)
  }
  const liveBody = await today()
  check(liveBody.total === 42 && liveBody.revision === 3 && liveBody.updatedAt === finalToday.updatedAt,
    'official projection feed increments aggregate revision once for live usage')
  check(liveBody.unattributedAttempts === 1 && liveBody.models.length === 2 && liveBody.models.every(row => row.model !== 'unknown'),
    'live projection contribution carries unattributed count without an unknown model ranking row')
  await waitFor(() => {
    try { return JSON.parse(readFileSync(cacheFile, 'utf8')).sessions?.live1 !== undefined } catch { return false }
  }, 'live update flushes dirty cache including the new session')
  check(control.feedListeners.size === 1, 'one official projection feed subscription is active')
  for (const listener of [...control.feedListeners]) {
    listener(liveSession, [{ key: 'localTokenUsage', val: { requests: 1 } }], 1)
  }
  const repeatedFeed = await today()
  check(repeatedFeed.total === liveBody.total && repeatedFeed.revision === liveBody.revision
    && repeatedFeed.unattributedAttempts === 1 && repeatedFeed.updatedAt === liveBody.updatedAt,
  'a repeated projection publication does not add the live day contribution twice')

  // The same injected clock drives the local-day boundary. Crossing local
  // midnight changes only the presentation window: today becomes the new day,
  // the old day is still visible through a 7-day window, and the successful
  // aggregate revision/updatedAt do not move because no rescan happened.
  const boundary = new Date(2026, 11, 20, 0, 0, 0, 0).getTime()
  clock = boundary - 1
  const beforeBoundary = await today()
  check(beforeBoundary.day === dayKeyOf(TIME) && beforeBoundary.total === 42,
    'the injected clock keeps the fixed event day before local midnight')
  clock = boundary
  const afterBoundary = await today()
  check(afterBoundary.day === dayKeyOf(boundary) && afterBoundary.total === 0
    && afterBoundary.revision === liveBody.revision && afterBoundary.updatedAt === finalToday.updatedAt,
  'crossing local midnight changes today without changing successful revision/updatedAt')
  const weekAfterBoundary = await fetch(`${base}/dsh-token-usage/sources?days=7`).then(res => res.json())
  check(weekAfterBoundary.totals.total === 42 && weekAfterBoundary.unattributedAttempts === 1,
    'the previous local day remains inside the 7-day window after midnight')
} finally {
  for (const dispose of [...effects].reverse()) {
    try { await dispose() } catch (error) { failures.push(`effect cleanup threw: ${error?.message || error}`) }
  }
  if (server) {
    for (const socket of socketSet) socket.destroy()
    await new Promise(resolve => server.close(resolve))
  }
  if (pendingTimers) check(pendingTimers.size === 0, `all host timers are cleared on dispose (${pendingTimers.size} pending)`)
  if (feedListenerCount) check(feedListenerCount() === 0, 'official projection feed subscription is removed on dispose')
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — real index.apply host wiring, runtime remap → rebuild, projection reset and label-only refresh passed')
