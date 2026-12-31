/**
 * R13 cache migration: a legacy Session scalar (or a same-version cache
 * missing dated buckets) is rejected and rebuilt from durable events; a failed
 * rebuild stays partial and never moves the old scalar into today's window.
 * Run: node plugins/token-usage/test/migration.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { cacheFile, createCache } from '../cache.js'
import { createRoutes } from '../routes.js'
import { createScanner, initialScanState } from '../scanner.js'
import { dayKeyOf } from '../scan.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const home = mkdtempSync(join(tmpdir(), 'token-usage-migration-'))
const file = cacheFile(home)
mkdirSync(dirname(file), { recursive: true })
const nowTime = new Date(2026, 11, 20, 12, 0, 0, 0).getTime()
const day1Time = new Date(2026, 11, 19, 12, 0, 0, 0).getTime()
const day2Time = nowTime
const day1 = dayKeyOf(day1Time)
const day2 = dayKeyOf(day2Time)
const usage = { inputTokens: 9, cacheReadTokens: 0, outputTokens: 3, cacheWriteTokens: 0 }
const events = [
  { seq: 1, time: day1Time, type: 'assistant/attempt',
    data: { turn: 1, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage } }] } },
  { seq: 2, time: day2Time, type: 'assistant/attempt',
    data: { turn: 2, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage } }] } },
]
const endpoints = {
  fingerprint: () => 'fp-live',
  keyOf: provider => `fp:${provider}`,
  facts: key => ({ key, label: key, address: null, addressKnown: false, providers: [key] }),
  entries: () => ({}),
}
const noopTimers = { timeout() { return () => {} }, interval() { return () => {} } }

function createState() {
  return {
    sessions: new Map(),
    dirtyIds: new Set(),
    dirty: false,
    scanning: false,
    updatedAt: 0,
    revision: 0,
    failures: 0,
    remapNeeded: false,
    fingerprint: '',
    signal: 0,
    scan: initialScanState(),
  }
}

function createPersistence(control) {
  return {
    async list() {
      control.listCalls += 1
      return [{ header: { id: 's1' }, sizeBytes: 100 }]
    },
    async open() {
      control.openCalls += 1
      if (control.failOpen) {
        const error = new Error('disk read failed')
        error.code = 'EIO'
        throw error
      }
      return {
        inheritedEventCount: 0,
        async read() { return { events } },
        async close() {},
      }
    },
  }
}

function writeCache(version, extra = {}) {
  writeFileSync(file, JSON.stringify({
    version,
    fingerprint: 'fp-live',
    endpoints: { p1: { l: 'Provider One', a: 'https://p1.example', p: ['p1'] } },
    sessions: {
      s1: {
        z: 100,
        s: nowTime,
        a: 2,
        u: 0,
        i: 0,
        ua: 4,
        d: { [`${day1}\tp1\tm1`]: { m: 1, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 } },
        ...extra,
      },
    },
  }))
}

async function rebuildFrom(cacheVersion, extra) {
  writeCache(cacheVersion, extra)
  const state = createState()
  const cache = createCache(null, {
    state,
    home,
    now: () => nowTime,
    retentionDays: 400,
    sessionRetentionMs: 90 * 86_400_000,
    fingerprint: () => endpoints.fingerprint(),
    buildEndpoints: () => endpoints.entries(),
  })
  const loaded = await cache.load()
  for (const [id, stored] of loaded?.sessions || []) state.sessions.set(id, stored)
  state.fingerprint = loaded?.fingerprint || ''
  const control = { listCalls: 0, openCalls: 0, failOpen: false }
  const scanner = createScanner({
    state,
    endpoints,
    persistence: createPersistence(control),
    timers: noopTimers,
    now: () => nowTime,
    onFinished: () => { state.dirty = true },
  })
  const scanned = await scanner.scanAll({ reason: 'initial' })
  scanner.dispose()
  return { state, loaded, scanned, control }
}

function makeRoutes(state) {
  return createRoutes(null, {
    state,
    endpoints,
    sessionQuery: { async readSession() { return { events, inheritedEventCount: 0 } } },
    now: () => nowTime,
  })
}

try {
  // 1. v12 only has a scalar: it must not be trusted or folded into today.
  const v12 = await rebuildFrom(12)
  check(v12.loaded?.migrated === true && v12.loaded?.fromVersion === 12
    && v12.loaded?.invalidated === 'version' && v12.loaded?.sessions?.size === 0,
  'v12 cache is invalidated as a whole generation')
  check(v12.loaded?.endpoints?.p1?.l === 'Provider One', 'v12 migration keeps the endpoint registry')
  check(v12.scanned.status === 'ok' && v12.control.openCalls === 1,
    'v12 migration triggers one cold durable rescan')
  const v12Entry = v12.state.sessions.get('s1')
  check(v12Entry?.unattributedAttempts === 2 && v12Entry?.unattributedDays?.[day1] === 1
    && v12Entry?.unattributedDays?.[day2] === 1 && v12Entry?.unattributedUndated === 0,
  'rescan rebuilds dated unattributed buckets from durable event times')
  const v12Routes = makeRoutes(v12.state)
  const v12Today = v12Routes.snapshotToday()
  check(v12Today.unattributedAttempts === 1 && v12Today.unattributedUnavailable === 0,
    'today shows only the rebuilt day-2 attempt, not the old scalar of 4')
  check(v12Routes.snapshotHistory(7).unattributedAttempts === 2
    && v12Routes.snapshotSources(7).unattributedAttempts === 2,
  'window endpoints see both rebuilt attempts')
  check(v12Routes.snapshotAudit().unattributedAttempts === 2,
    'audit all-time diagnostic reflects the rebuilt events, not the old scalar')

  // 2. Same-version cache whose scalar has no dated buckets is rejected too.
  const v13 = await rebuildFrom(13, { ud: undefined, uu: undefined })
  check(v13.loaded?.invalidated === 'unattributed-schema' && v13.loaded?.rejectedSessions === 1
    && v13.loaded?.sessions?.size === 0,
  'v13 scalar-only Session is rejected for a durable rescan')
  const v13Entry = v13.state.sessions.get('s1')
  check(v13.scanned.status === 'ok' && v13.control.openCalls === 1
    && v13Entry?.unattributedDays?.[day1] === 1 && v13Entry?.unattributedDays?.[day2] === 1,
  'same-version invalidated Session is rebuilt from durable events')

  // 3. A rescan that fails is partial and does not invent today's or global data.
  {
    writeCache(12)
    const state = createState()
    const cache = createCache(null, { state, home, now: () => nowTime, fingerprint: () => endpoints.fingerprint() })
    const loaded = await cache.load()
    state.fingerprint = loaded.fingerprint
    const control = { listCalls: 0, openCalls: 0, failOpen: true }
    const scanner = createScanner({
      state,
      endpoints,
      persistence: createPersistence(control),
      timers: noopTimers,
      now: () => nowTime,
      onFinished: () => { state.dirty = true },
    })
    const partial = await scanner.scanAll({ reason: 'initial' })
    scanner.dispose()
    check(partial.status === 'partial' && partial.failed === 1 && partial.error === 'read-failed',
      'failed migration rescan is reported as partial/read-failed')
    check(state.sessions.size === 0 && state.updatedAt === 0 && state.revision === 0,
      'failed migration rescan keeps no fake Session or success markers')
    const routes = makeRoutes(state)
    const today = routes.snapshotToday()
    check(today.unattributedAttempts === 0 && today.scan.status === 'partial'
      && today.scan.reason === 'initial',
    'failed migration exposes partial state and zero dated attempts, never a fabricated today count')
  }
} finally {
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — token-usage v12/v13 scalar migration rescans from durable events and failed rescans stay explicit/partial')
