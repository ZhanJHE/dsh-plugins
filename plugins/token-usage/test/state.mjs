/**
 * Scan state machine: list failure is not empty success, single-session read
 * failure is partial, bounded backoff is disposable, explicit retry resets it,
 * and remap/rebuild commits only after a complete rescan.
 * Run: node plugins/token-usage/test/state.mjs
 */
import { createScanner, initialScanState, DEFAULT_RETRY_DELAYS_MS } from '../scanner.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const TIME = Date.UTC(2026, 11, 19, 4, 0, 0)
const usage = (m, o = 0, cw = 0) => ({ inputTokens: m, outputTokens: o, cacheWriteTokens: cw })
const events = [
  { seq: 1, time: TIME, type: 'assistant/message', surfaceOp: 'append',
    data: { turn: 1, step: 1, usage: usage(11, 3, 2),
      message: { source: { provider: 'p1', model: 'm1' }, content: [{ text: 'ok' }] } } },
]
const events2 = [
  { seq: 1, time: TIME, type: 'assistant/message', surfaceOp: 'append',
    data: { turn: 1, step: 1, usage: usage(7, 1),
      message: { source: { provider: 'p2', model: 'm2' }, content: [{ text: 'two' }] } } },
]

function createTimers() {
  let nextId = 1
  const pending = new Map()
  return {
    pending,
    timeout(callback, delay) {
      const id = nextId++
      pending.set(id, { callback, delay })
      return () => { pending.delete(id) }
    },
    interval(callback, delay) {
      const id = nextId++
      pending.set(id, { callback, delay, interval: true })
      return () => { pending.delete(id) }
    },
    fireNext() {
      const first = pending.entries().next()
      if (first.done) return false
      const [id, item] = first.value
      pending.delete(id)
      item.callback()
      return true
    },
    delays() { return [...pending.values()].map(item => item.delay) },
  }
}

function createState(fingerprint = 'fp-old') {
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

function createPersistence() {
  const control = {
    listCalls: 0,
    openCalls: 0,
    failList: false,
    listErrorCode: 'EACCES',
    failIds: new Set(),
    files: new Map([['s1', events], ['s2', events2]]),
    snapshots: [{ header: { id: 's1' }, sizeBytes: 100 }, { header: { id: 's2' }, sizeBytes: 200 }],
  }
  const persistence = {
    async list() {
      control.listCalls += 1
      if (control.failList) {
        const error = new Error('permission denied: secret path')
        error.code = control.listErrorCode
        throw error
      }
      return control.snapshots.map(item => ({ ...item }))
    },
    async open(id) {
      control.openCalls += 1
      if (control.failIds.has(id)) {
        const error = new Error('disk read failed: secret path')
        error.code = 'EIO'
        throw error
      }
      return {
        inheritedEventCount: 0,
        async read() { return { events: control.files.get(id) || [] } },
        async close() {},
      }
    },
  }
  return { control, persistence }
}

function createEndpoints() {
  const value = { fingerprint: 'fp-old' }
  return {
    value,
    endpoints: {
      fingerprint: () => value.fingerprint,
      keyOf: provider => `${value.fingerprint}:${provider}`,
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

// 1. list() rejection: cold failure is visible and never treated as an empty
// successful scan; updatedAt/revision do not move. Backoff is bounded.
{
  const state = createState('fp-old')
  const { control, persistence } = createPersistence()
  control.failList = true
  const timers = createTimers()
  let clock = 1_000
  const finished = []
  const scanner = createScanner({
    state,
    endpoints: createEndpoints().endpoints,
    persistence,
    timers,
    now: () => clock,
    onFinished: () => { state.dirty = true; finished.push(clock) },
  })
  check(DEFAULT_RETRY_DELAYS_MS.length === 4 && DEFAULT_RETRY_DELAYS_MS.join(',') === '1000,5000,30000,120000',
    'bounded automatic retry delays are 1s, 5s, 30s, 2m')

  const cold = await scanner.scanAll({ reason: 'initial' })
  check(cold.status === 'failed' && cold.error === 'list-failed', 'list rejection sets scan.status failed and stable list-failed code')
  check(cold.failed === 1 && cold.errors?.[0]?.reason === 'EACCES', 'list failure records failure count and safe error reason')
  check(!String(cold.error).includes('secret') && !JSON.stringify(cold).includes('secret path'), 'scan state does not leak exception messages')
  check(cold.failedAt === clock && cold.completedAt === clock, 'failure time and completion time are recorded')
  check(state.updatedAt === 0 && state.revision === 0, 'failed cold scan does not update success updatedAt/revision')
  check(state.sessions.size === 0 && state.scanning === false, 'failed list creates no fake session rows and clears scanning')
  check(finished.length === 1 && state.dirty === true, 'failed scan still persists failure bookkeeping')
  check(control.openCalls === 0, 'failed list never opens sessions')
  check(cold.nextRetryAt === clock + 1000 && cold.retryDelayMs === 1000 && cold.retriesScheduled === 1,
    'first automatic retry is scheduled after 1000ms')
  check(timers.delays().join(',') === '1000', 'one retry timer is pending after the first failure')

  for (const expectedDelay of [5000, 30000, 120000]) {
    clock += state.scan.retryDelayMs
    check(timers.fireNext(), 'pending retry timer can fire')
    await settle(() => control.listCalls >= ({ 5000: 2, 30000: 3, 120000: 4 }[expectedDelay]) && state.scanning === false,
      `retry for ${expectedDelay}ms delay completes`)
    if (state.scan.error !== 'list-failed') break
    check(state.scan.retryDelayMs === expectedDelay && state.scan.nextRetryAt === clock + expectedDelay,
      `next automatic retry delay is ${expectedDelay}ms`)
    check(state.updatedAt === 0 && state.revision === 0, `failed retry ${expectedDelay}ms keeps updatedAt/revision unchanged`)
  }
  check(control.listCalls === 4 && timers.delays().join(',') === '120000',
    'initial failure plus three retries have run; the fourth retry is pending at 120000ms')
  clock += state.scan.retryDelayMs
  check(timers.fireNext(), 'final bounded retry timer can fire')
  await settle(() => control.listCalls === 5 && state.scanning === false, 'final bounded retry completes')
  await settle(() => state.scan.retryExhausted === true, 'automatic retry budget becomes exhausted')
  check(state.scan.retryExhausted === true && state.scan.nextRetryAt === null && state.scan.retryDelayMs === null,
    'after 1s/5s/30s/2m retries, the scanner waits for explicit retry')
  check(timers.pending.size === 0, 'exhausted automatic retry budget leaves no timer behind')

  // Explicit retry recovers, resets backoff and publishes the successful result.
  control.failList = false
  clock = 10_000
  const recovered = await scanner.requestRetry()
  check(recovered.status === 'ok' && recovered.error === null && recovered.failed === 0, 'explicit retry recovers to ok and clears the error')
  check(state.updatedAt === 10_000 && state.revision === 1, 'successful full scan updates updatedAt and increments aggregate revision')
  check(state.sessions.has('s1') && state.sessions.has('s2'), 'successful retry publishes scanned session buckets')
  check(recovered.retryExhausted === false && recovered.nextRetryAt === null && recovered.retriesScheduled === 0,
    'successful scan resets retry bookkeeping')
  check(timers.pending.size === 0, 'successful scan leaves no retry timer')

  // Warm failure keeps the usable aggregate and leaves success timestamps alone.
  const sessionsBefore = state.sessions
  const firstEntry = state.sessions.get('s1')
  control.failList = true
  clock = 11_000
  const warm = await scanner.scanAll({ reason: 'retry' })
  check(warm.status === 'failed' && warm.error === 'list-failed', 'warm list failure is also visible as failed')
  check(state.updatedAt === 10_000 && state.revision === 1, 'warm list failure keeps previous updatedAt/revision')
  check(state.sessions === sessionsBefore && state.sessions.get('s1') === firstEntry, 'warm list failure preserves usable sessions')
  check(timers.delays().join(',') === '1000', 'backoff starts again at 1s after an intervening success')
  scanner.dispose()
  check(timers.pending.size === 0 && state.scanning === false, 'scanner.dispose cancels the pending retry timer')
}

// 2. Single-session read failure is partial, keeps usable data, and recovers
// through the explicit retry without rerunning an unchanged cached session.
{
  const state = createState('fp-old')
  const { control, persistence } = createPersistence()
  control.failIds.add('s2')
  const timers = createTimers()
  let clock = 2_000
  const scanner = createScanner({
    state,
    endpoints: createEndpoints().endpoints,
    persistence,
    timers,
    now: () => clock,
    onFinished: () => { state.dirty = true },
  })
  const partial = await scanner.scanAll({ reason: 'initial' })
  check(partial.status === 'partial' && partial.error === 'read-failed', 'single-session failure produces partial + read-failed')
  check(partial.failed === 1 && partial.errors?.length === 1 && partial.errors[0].id === 's2', 'partial records failed count and session error')
  check(state.sessions.has('s1') && !state.sessions.has('s2'), 'partial keeps successful session data without inventing the failed one')
  check(state.sessions.get('s1').days.size === 1, 'usable session bucket is present in partial result')
  check(state.updatedAt === 0 && state.revision === 0, 'partial scan does not claim complete success timestamps')
  check(partial.failedAt === clock && partial.nextRetryAt === clock + 1000 && timers.delays().join(',') === '1000',
    'partial scan exposes failure time and schedules bounded retry')
  check(control.openCalls === 2, 'only the two listed sessions were attempted before partial')

  control.failIds.delete('s2')
  clock = 3_000
  const recovered = await scanner.scanAll({ reason: 'manual' })
  check(recovered.status === 'ok' && recovered.error === null && recovered.failed === 0, 'manual retry completes the failed session')
  check(state.updatedAt === 3_000 && state.revision === 1, 'complete recovery now updates success updatedAt/revision')
  check(state.sessions.has('s1') && state.sessions.has('s2'), 'recovered scan retains both usable sessions')
  check(control.openCalls === 3, 'unchanged cached s1 is not reopened; only s2 is read on recovery')
  check(timers.pending.size === 0, 'recovery clears pending retry timer')
  scanner.dispose()
}

// 3. Runtime mapping change: remapNeeded survives a partial rebuild and old
// buckets stay untouched until a full rebuild succeeds; same sizeBytes never
// causes a cache skip in rebuild mode.
{
  const state = createState('fp-old')
  const { control, persistence } = createPersistence()
  const ep = createEndpoints()
  const timers = createTimers()
  let clock = 4_000
  const scanner = createScanner({
    state,
    endpoints: ep.endpoints,
    persistence,
    timers,
    now: () => clock,
    onFinished: () => { state.dirty = true },
  })
  const initial = await scanner.scanAll({ reason: 'initial' })
  check(initial.status === 'ok' && initial.rescanned === 2 && initial.cached === 0, 'initial old-mapping scan fills the warm cache')
  const oldSessions = state.sessions
  const oldEntry = oldSessions.get('s1')
  check([...oldEntry.days.keys()].every(key => key.includes('\tfp-old:p1\t')), 'old mapping produced old endpoint keys')
  const revisionBefore = state.revision
  const updatedBefore = state.updatedAt

  // The settings handler does: endpoints.configure(...); remapNeeded = live != state.fingerprint.
  ep.value.fingerprint = 'fp-new'
  state.remapNeeded = true
  control.failIds.add('s2')
  clock = 5_000
  const partialRebuild = await scanner.requestRebuild()
  check(partialRebuild.rebuild === true && partialRebuild.status === 'partial', 'rebuild with one failing session is partial')
  check(state.remapNeeded === true, 'remapNeeded does not disappear before a complete rescan')
  check(state.fingerprint === 'fp-old', 'failed rebuild keeps the old active mapping fingerprint')
  check(state.sessions === oldSessions && state.sessions.get('s1') === oldEntry, 'failed rebuild does not commit fresh mixed-generation buckets')
  check(state.updatedAt === updatedBefore && state.revision === revisionBefore, 'failed rebuild does not update success updatedAt/revision')
  check([...state.sessions.get('s1').days.keys()].every(key => key.includes('\tfp-old:p1\t')), 'old keys remain until a successful rebuild')
  const opensAfterPartial = control.openCalls
  check(opensAfterPartial === 4, 'rebuild ignores matching sizeBytes and reads both sessions cold')

  control.failIds.delete('s2')
  clock = 6_000
  const rebuilt = await scanner.requestRetry()
  check(rebuilt.rebuild === true && rebuilt.status === 'ok' && rebuilt.cached === 0, 'manual retry of pending rebuild performs a full cold rebuild')
  check(rebuilt.rescanned === 2 && control.openCalls === opensAfterPartial + 2, 'successful rebuild rereads every session even with equal sizes')
  check(state.remapNeeded === false && state.fingerprint === 'fp-new', 'remapNeeded clears only after rebuild succeeds and fingerprint advances')
  check(state.updatedAt === 6_000 && state.revision === revisionBefore + 1, 'successful rebuild publishes a new successful revision')
  check([...state.sessions.get('s1').days.keys()].every(key => key.includes('\tfp-new:p1\t')), 'old endpoint keys do not remain after rebuild')
  check([...state.sessions.get('s2').days.keys()].every(key => key.includes('\tfp-new:p2\t')), 'every session is rebound to the new mapping keys')
  check(timers.pending.size === 0, 'successful rebuild leaves no retry timer')
  scanner.dispose()
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — scan failed/partial state, bounded backoff, explicit retry and transactional rebuild checks passed')
