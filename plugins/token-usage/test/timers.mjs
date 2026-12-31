/**
 * Host timer compatibility across DSH 0.3 (`timer` / ctx.timer), DSH 0.4
 * (`std:timer` via optional ctx.get, no ctx.timer), and a truly missing service.
 * Real cache and scanner cleanup paths are exercised; no files outside a
 * scratch directory are touched.
 * Run: node plugins/token-usage/test/timers.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCache } from '../cache.js'
import { createScanner, initialScanState } from '../scanner.js'
import { inject } from '../index.js'
import { timersOf, timerServiceOf } from '../../../shared/timers.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function createFakeTimerService(style = 'function') {
  const state = { timeoutCalls: 0, intervalCalls: 0, disposed: 0, pending: 0 }
  const makeDisposer = () => {
    if (style === 'object') {
      return {
        dispose() {
          if (state.pending > 0) state.pending -= 1
          state.disposed += 1
        },
      }
    }
    return () => {
      if (state.pending > 0) state.pending -= 1
      state.disposed += 1
    }
  }
  return {
    state,
    timeout(_callback, _delay) {
      state.timeoutCalls += 1
      state.pending += 1
      return makeDisposer()
    },
    interval(_callback, _delay) {
      state.intervalCalls += 1
      state.pending += 1
      return makeDisposer()
    },
  }
}

function emptyState() {
  return {
    sessions: new Map(),
    dirty: false,
    dirtyIds: new Set(),
    revision: 0,
    updatedAt: 0,
    fingerprint: '',
    scan: initialScanState(),
  }
}

async function exercisePluginPath(name, ctx, service) {
  const home = mkdtempSync(join(tmpdir(), 'token-usage-timer-'))
  try {
    const state = emptyState()
    const cache = createCache(ctx, { state, home, now: () => 1_000 })
    cache.scheduleSave(5_000)
    cache.startTicker(30_000)
    check(service.state.timeoutCalls === 1 && service.state.intervalCalls === 1,
      `${name}: cache schedules timeout and interval through the resolved timer service`)
    check(service.state.pending === 2, `${name}: both cache timer handles are live before dispose`)
    await cache.dispose()
    check(service.state.disposed === 2 && service.state.pending === 0,
      `${name}: cache dispose releases timeout and interval handles`)

    const scannerState = { scan: initialScanState(), scanning: false, failures: 0 }
    const scanner = createScanner({
      ctx,
      state: scannerState,
      endpoints: { keyOf: value => value, fingerprint: () => '' },
      persistence: {
        async list() {
          throw Object.assign(new Error('unavailable'), { code: 'probe-failure' })
        },
      },
      sessions: { list: () => [] },
      retryDelaysMs: [1_000],
      now: () => 1_000,
      notify() {},
    })
    const scan = await scanner.scanAll()
    check(scan.status === 'failed' && service.state.timeoutCalls === 2,
      `${name}: failed scan schedules its bounded retry through the timer service`)
    check(service.state.pending === 1, `${name}: retry timer is live until cleanup`)
    scanner.dispose()
    check(service.state.pending === 0 && service.state.disposed === 3,
      `${name}: scanner dispose releases its retry timer`)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

check(!inject.includes('timer') && !inject.includes('std:timer'),
  'token-usage inject does not require either version-specific timer service name')
check(inject.includes('webServer') && inject.includes('sessionProjections'),
  'token-usage still declares its real required services')

// DSH 0.3 shape: service mixed directly on the Host context (ctx.timer) with no
// optional lookup available in this fake.
{
  const service = createFakeTimerService('function')
  const ctx = { timer: service }
  await exercisePluginPath('0.3 ctx.timer', ctx, service)
}

// DSH 0.4 shape: only ctx.get('std:timer'); direct ctx.timer is a throwing
// accessor so an accidental direct read would fail this test.
{
  const service = createFakeTimerService('function')
  const ctx = {
    get(name) {
      if (name === 'std:timer') return service
      return undefined
    },
    get timer() {
      throw new Error('direct ctx.timer must not be read in DSH 0.4')
    },
  }
  await exercisePluginPath('0.4 ctx.get(std:timer)', ctx, service)
}

// 0.4/other Cordis timer builds returning a DisposableTimer object.
{
  const service = createFakeTimerService('object')
  const adapter = timersOf({
    get(name) { return name === 'std:timer' ? service : undefined },
  })
  const cancel = adapter.interval(() => {}, 10)
  cancel()
  cancel()
  check(service.state.pending === 0 && service.state.disposed === 1,
    'DisposableTimer object handles are normalized to a cleanup that releases exactly once')
}

// Both names present: prefer 0.4's std:timer.
{
  const current = createFakeTimerService()
  const legacy = createFakeTimerService()
  const ctx = {
    get(name) {
      if (name === 'std:timer') return current
      if (name === 'timer') return legacy
      return undefined
    },
  }
  check(timerServiceOf(ctx) === current, 'std:timer is preferred when both service names are available')
}

// Missing service: the Host falls back to its own Node timers, still calling
// and releasing them; no timer service name is required for activation.
{
  let hostTimeouts = 0
  let hostIntervals = 0
  let clears = 0
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const realSetInterval = globalThis.setInterval
  const realClearInterval = globalThis.clearInterval
  const state = {
    get() { return undefined },
    get timer() {
      throw new Error('missing timer must not be read directly')
    },
  }
  globalThis.setTimeout = (...args) => {
    hostTimeouts += 1
    return realSetTimeout(...args)
  }
  globalThis.clearTimeout = handle => {
    clears += 1
    return realClearTimeout(handle)
  }
  globalThis.setInterval = (...args) => {
    hostIntervals += 1
    return realSetInterval(...args)
  }
  globalThis.clearInterval = handle => {
    clears += 1
    return realClearInterval(handle)
  }
  try {
    check(timerServiceOf(state) === undefined, 'missing timer service is reported as unavailable')
    const cache = createCache(state, { state: emptyState(), home: tmpdir(), now: () => 1_000 })
    cache.scheduleSave(5_000)
    cache.startTicker(30_000)
    check(hostTimeouts === 1 && hostIntervals === 1, 'missing service falls back to Host Node timers')
    await cache.dispose()
    check(clears === 2, 'Host fallback timers are cleared on dispose')
  } finally {
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    globalThis.setInterval = realSetInterval
    globalThis.clearInterval = realClearInterval
  }
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — token-usage resolves DSH 0.3 timer, DSH 0.4 std:timer, DisposableTimer and missing-service Host fallback; timers are released on cleanup')
