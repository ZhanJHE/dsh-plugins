/**
 * Token-usage history scan state machine.
 *
 * A failed sessionPersistence.list() is never an empty successful scan. It
 * produces scan.status='failed' with a stable error code while preserving the
 * last successful aggregate (updatedAt/revision stay unchanged). A single
 * Session read failure produces 'partial' and keeps the usable Sessions.
 *
 * Failed and partial scans use a bounded automatic backoff
 * (1s, 5s, 30s, 2m); after the last attempt they wait for an explicit retry.
 * Explicit retry/rebuild resets the backoff. Timers are disposers returned by
 * shared/timers.js (DSH 0.3 `timer` or 0.4 `std:timer`) and are also cleared
 * here on activation disposal.
 */
import { foldEvents } from './scan.js'
import { timersOf } from '../../shared/timers.js'

export const DEFAULT_RETRY_DELAYS_MS = Object.freeze([1_000, 5_000, 30_000, 120_000])

export function initialScanState() {
  return {
    live: 0,
    cached: 0,
    rescanned: 0,
    failed: 0,
    source: 'none',
    inheritedSessions: 0,
    inheritedEvents: 0,
    status: 'idle',
    error: null,
    errors: [],
    reason: 'initial',
    rebuild: false,
    attempts: 0,
    retriesScheduled: 0,
    retryDelayMs: null,
    nextRetryAt: null,
    retryExhausted: false,
    startedAt: null,
    failedAt: null,
    completedAt: null,
  }
}

function safeReason(error) {
  const value = error && typeof error === 'object' ? error.code || error.name : undefined
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,64}$/u.test(value) ? value : 'error'
}

function entryFromFolded(folded, sizeBytes, timestamp) {
  return {
    days: folded.days,
    surface: folded.surface,
    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : -1,
    seen: timestamp,
    assistantMessages: folded.assistantMessages || 0,
    noUsageMessages: folded.noUsageMessages || 0,
    inherited: folded.inherited || 0,
    unattributedAttempts: folded.unattributedAttempts || 0,
    unattributedDays: { ...(folded.unattributedDays || {}) },
    unattributedUndated: folded.unattributedUndated || 0,
  }
}

export function createScanner(options = {}) {
  const state = options.state
  const endpoints = options.endpoints
  const ctx = options.ctx
  const persistence = options.persistence || ctx?.sessionPersistence
  const sessionsService = options.sessions || ctx?.sessions
  const projectionOf = options.projectionOf || (() => options.projectionHandle)
  const timers = options.timers || timersOf(ctx)
  const now = options.now || (() => Date.now())
  const notify = options.notify || (() => {})
  const onFinished = options.onFinished || (() => {})
  const resetProjection = options.resetProjection
  const logger = options.logger || ctx?.logger
  const retryDelays = Array.isArray(options.retryDelaysMs)
    ? options.retryDelaysMs.filter(delay => Number.isFinite(delay) && delay >= 0)
    : DEFAULT_RETRY_DELAYS_MS
  const sessionRetentionMs = Number(options.sessionRetentionMs) || 90 * 86_400_000
  const maxRetries = retryDelays.length

  let disposed = false
  let retryTimer = null
  let retryIndex = 0
  let rebuildPending = false
  let scanChain = Promise.resolve()

  function clearRetryTimer() {
    if (retryTimer) {
      const cancel = retryTimer
      retryTimer = null
      try {
        cancel()
      } catch {
        // Timer cancellation is best-effort during disposal.
      }
    }
  }

  function scheduleAutomaticRetry() {
    if (disposed) return
    if (retryIndex >= maxRetries) {
      state.scan.retryDelayMs = null
      state.scan.nextRetryAt = null
      state.scan.retryExhausted = true
      state.scan.retriesScheduled = retryIndex
      return
    }
    const delay = retryDelays[retryIndex]
    retryIndex += 1
    state.scan.retriesScheduled = retryIndex
    state.scan.retryDelayMs = delay
    state.scan.nextRetryAt = now() + delay
    state.scan.retryExhausted = false
    retryTimer = timers.timeout(() => {
      retryTimer = null
      if (disposed) return
      void enqueue({ reason: 'retry', automatic: true }).catch(error => {
        logger?.warn?.('token-usage: automatic retry failed:', safeReason(error))
      })
    }, delay)
  }

  function failureSnapshot() {
    return state.scan
  }

  function finishFailure(snapshotsFailedError) {
    state.scanning = false
    state.scan = {
      ...state.scan,
      status: 'failed',
      error: snapshotsFailedError.code,
      errors: [snapshotsFailedError],
      failed: 1,
      source: 'list',
      completedAt: now(),
      failedAt: now(),
    }
    state.failures = (state.failures || 0) + 1
    if (!disposed) scheduleAutomaticRetry()
    onFinished()
    notify()
    return failureSnapshot()
  }

  async function doScan(params = {}) {
    if (disposed) return state.scan
    clearRetryTimer()
    const startedAt = now()
    const startFingerprint = endpoints?.fingerprint?.() || ''
    const rebuild = params.rebuildRequested === true
      || rebuildPending
      || (state.remapNeeded === true && startFingerprint !== state.fingerprint)
    const previous = state.scan || initialScanState()
    state.scanning = true
    state.scan = {
      ...initialScanState(),
      attempts: (previous.attempts || 0) + 1,
      reason: params.reason || 'manual',
      rebuild,
      source: 'list',
      status: 'scanning',
      startedAt,
      retriesScheduled: retryIndex,
      retryDelayMs: retryIndex > 0 ? retryDelays[retryIndex - 1] : null,
    }
    notify()

    if (!persistence || typeof persistence.list !== 'function') {
      return finishFailure({ scope: 'list', code: 'list-failed', reason: 'unavailable' })
    }
    let snapshots
    try {
      snapshots = await persistence.list()
    } catch (error) {
      logger?.warn?.('token-usage: sessionPersistence.list failed:', safeReason(error))
      if (disposed) return state.scan
      return finishFailure({ scope: 'list', code: 'list-failed', reason: safeReason(error) })
    }
    if (disposed) return state.scan
    if (!Array.isArray(snapshots)) {
      return finishFailure({ scope: 'list', code: 'list-failed', reason: 'invalid-list' })
    }

    const errors = []
    const timestamp = now()
    const sizes = new Map()
    for (const snapshot of snapshots) {
      const id = snapshot && snapshot.header ? snapshot.header.id : undefined
      if (!id) continue
      sizes.set(id, Number.isFinite(snapshot.sizeBytes) ? snapshot.sizeBytes : -1)
    }

    let liveList
    let liveIds = new Set()
    try {
      liveList = sessionsService && typeof sessionsService.list === 'function' ? sessionsService.list() : []
      if (!Array.isArray(liveList)) liveList = []
    } catch (error) {
      errors.push({ scope: 'live-list', code: 'live-list-failed', reason: safeReason(error) })
      liveList = []
    }
    for (const session of liveList) {
      if (session && session.id !== undefined) liveIds.add(session.id)
    }

    async function readOne(id, sizeBytes) {
      const handle = await persistence.open(id, 'read')
      try {
        const result = await handle.read(0)
        const inherited = Number(handle.inheritedEventCount)
        const events = Array.isArray(result?.events) ? result.events : []
        return {
          events,
          inherited: Number.isFinite(inherited) && inherited > 0 ? inherited : 0,
          sizeBytes,
        }
      } finally {
        try {
          await handle.close()
        } catch {
          // Closing a read handle does not change already-decoded events.
        }
      }
    }

    if (rebuild) {
      // A mapping rebuild must not adopt already-folded live projection states:
      // their historical buckets still carry the old endpoint key. Read every
      // Session cold, transactionally replace the aggregate only when the whole
      // scan succeeds, then re-register the projection under the new mapping.
      const work = new Map()
      for (const snapshot of snapshots) {
        const id = snapshot && snapshot.header ? snapshot.header.id : undefined
        if (id) work.set(id, sizes.get(id) ?? -1)
      }
      for (const session of liveList) {
        if (session?.id !== undefined && !work.has(session.id)) work.set(session.id, -1)
      }
      const fresh = new Map()
      let failed = 0
      let live = 0
      let rescanned = 0
      let inheritedSessions = 0
      let inheritedEvents = 0
      for (const [id, sizeBytes] of work) {
        try {
          const read = await readOne(id, sizeBytes)
          if (disposed) return state.scan
          const folded = foldEvents(read.events, {
            usageFromSeq: read.inherited,
            endpointKeyOf: endpoints.keyOf,
          })
          fresh.set(id, entryFromFolded(folded, sizeBytes, timestamp))
          rescanned += 1
          if (read.inherited > 0) {
            inheritedSessions += 1
            inheritedEvents += read.inherited
          }
        } catch (error) {
          failed += 1
          errors.push({ scope: 'session', id, code: 'read-failed', reason: safeReason(error) })
          logger?.warn?.(`token-usage: rebuild read failed for ${id}:`, safeReason(error))
        }
      }
      state.scan.live = live
      state.scan.cached = 0
      state.scan.rescanned = rescanned
      state.scan.inheritedSessions = inheritedSessions
      state.scan.inheritedEvents = inheritedEvents

      if (failed === 0 && errors.length === 0) {
        if (resetProjection) {
          try {
            await resetProjection(startFingerprint)
            if (disposed) return state.scan
          } catch (error) {
            errors.push({ scope: 'projection', code: 'projection-failed', reason: safeReason(error) })
            logger?.warn?.('token-usage: projection reset failed:', safeReason(error))
          }
        }
        if (errors.length === 0 && resetProjection && projectionOf()) {
          let handle
          try {
            handle = projectionOf()
            for (const session of liveList) {
              if (!session || session.id === undefined) continue
              try {
                const projected = handle.stateOf(session)
                const projectedEntry = entryFromFolded(projected, sizes.get(session.id) ?? -1, timestamp)
                projectedEntry.projectionState = projected
                fresh.set(session.id, projectedEntry)
                live += 1
              } catch (error) {
                failed += 1
                errors.push({ scope: 'session', id: session.id, code: 'projection-failed', reason: safeReason(error) })
              }
            }
          } catch (error) {
            errors.push({ scope: 'projection', code: 'projection-failed', reason: safeReason(error) })
          }
          state.scan.live = live
        }
      }

      if (failed === 0 && errors.length === 0) {
        // Commit only after every read (and the projection reset) succeeded.
        state.sessions = fresh
        state.fingerprint = startFingerprint
        const liveNow = endpoints?.fingerprint?.() || startFingerprint
        state.remapNeeded = liveNow !== startFingerprint
        if (!state.remapNeeded) rebuildPending = false
        state.updatedAt = timestamp
        state.revision = (state.revision || 0) + 1
        retryIndex = 0
        state.scan = {
          ...state.scan,
          live,
          cached: 0,
          rescanned,
          failed: 0,
          inheritedSessions,
          inheritedEvents,
          status: 'ok',
          error: null,
          errors: [],
          retriesScheduled: 0,
          retryDelayMs: null,
          nextRetryAt: null,
          retryExhausted: false,
          failedAt: null,
          completedAt: timestamp,
        }
        state.scanning = false
        onFinished()
        notify()
        return state.scan
      }

      const first = errors[0]
      state.failures = (state.failures || 0) + failed + (errors.length > failed ? 1 : 0)
      state.scan = {
        ...state.scan,
        live,
        cached: 0,
        rescanned,
        failed: failed + errors.filter(item => item.scope !== 'session').length,
        inheritedSessions,
        inheritedEvents,
        status: 'partial',
        error: first?.code || 'read-failed',
        errors,
        failedAt: timestamp,
        completedAt: timestamp,
      }
      state.scanning = false
      if (!disposed) scheduleAutomaticRetry()
      onFinished()
      notify()
      return state.scan
    }

    // Incremental/warm path: live projection states are current under the
    // unchanged mapping; closed Sessions reuse a matching v12 cache entry.
    const handle = projectionOf()
    let failed = 0
    let live = 0
    let rescanned = 0
    let inheritedSessions = 0
    let inheritedEvents = 0
    for (const session of liveList) {
      if (!session || session.id === undefined) continue
      try {
        if (!handle) throw Object.assign(new Error('projection unavailable'), { code: 'projection-unavailable' })
        const projected = handle.stateOf(session)
        const entry = state.sessions.get(session.id) || {}
        entry.days = projected.days
        entry.surface = projected.surface
        entry.assistantMessages = projected.assistantMessages || 0
        entry.noUsageMessages = projected.noUsageMessages || 0
        entry.inherited = projected.inherited || 0
        entry.unattributedAttempts = projected.unattributedAttempts || 0
        entry.unattributedDays = { ...(projected.unattributedDays || {}) }
        entry.unattributedUndated = projected.unattributedUndated || 0
        entry.sizeBytes = sizes.has(session.id) ? sizes.get(session.id) : -1
        entry.seen = timestamp
        entry.projectionState = projected
        state.sessions.set(session.id, entry)
        live += 1
      } catch (error) {
        failed += 1
        errors.push({ scope: 'session', id: session.id, code: 'projection-failed', reason: safeReason(error) })
        logger?.warn?.(`token-usage: projection read failed for ${session.id}:`, safeReason(error))
      }
    }

    for (const snapshot of snapshots) {
      const id = snapshot && snapshot.header ? snapshot.header.id : undefined
      if (!id || liveIds.has(id)) continue
      const sizeBytes = sizes.get(id) ?? -1
      const cached = state.sessions.get(id)
      if (!params.force && cached && sizeBytes >= 0 && cached.sizeBytes === sizeBytes) {
        cached.seen = timestamp
        state.scan.cached += 1
        continue
      }
      try {
        const read = await readOne(id, sizeBytes)
        if (disposed) return state.scan
        const folded = foldEvents(read.events, {
          usageFromSeq: read.inherited,
          endpointKeyOf: endpoints.keyOf,
        })
        state.sessions.set(id, entryFromFolded(folded, sizeBytes, timestamp))
        rescanned += 1
        if (read.inherited > 0) {
          inheritedSessions += 1
          inheritedEvents += read.inherited
        }
      } catch (error) {
        failed += 1
        errors.push({ scope: 'session', id, code: 'read-failed', reason: safeReason(error) })
        logger?.warn?.(`token-usage: persisted read failed for ${id}:`, safeReason(error))
      }
    }

    for (const [id, entry] of state.sessions) {
      if (liveIds.has(id) || sizes.has(id)) continue
      if (timestamp - entry.seen > sessionRetentionMs) state.sessions.delete(id)
    }

    state.scan.live = live
    state.scan.rescanned = rescanned
    state.scan.inheritedSessions = inheritedSessions
    state.scan.inheritedEvents = inheritedEvents
    state.failures = (state.failures || 0) + failed + (errors.length > failed ? 1 : 0)

    const complete = failed === 0 && errors.length === 0
    if (complete) {
      const liveNow = endpoints?.fingerprint?.() || startFingerprint
      if (!state.remapNeeded) state.fingerprint = startFingerprint
      state.updatedAt = timestamp
      state.revision = (state.revision || 0) + 1
      retryIndex = 0
      state.scan = {
        ...state.scan,
        status: 'ok',
        error: null,
        errors: [],
        failed: 0,
        retriesScheduled: 0,
        retryDelayMs: null,
        nextRetryAt: null,
        retryExhausted: false,
        failedAt: null,
        completedAt: timestamp,
      }
      if (liveNow !== startFingerprint) state.remapNeeded = true
      state.scanning = false
      onFinished()
      notify()
      return state.scan
    }

    const first = errors[0]
    state.scan = {
      ...state.scan,
      status: 'partial',
      error: first?.code || 'read-failed',
      errors,
      failed: failed + errors.filter(item => item.scope !== 'session').length,
      failedAt: timestamp,
      completedAt: timestamp,
    }
    state.scanning = false
    if (!disposed) scheduleAutomaticRetry()
    onFinished()
    notify()
    return state.scan
  }

  function enqueue(params) {
    const task = scanChain.then(() => doScan(params), () => doScan(params))
    scanChain = task.catch(() => {})
    return task
  }

  function scanAll(params = {}) {
    return enqueue(params)
  }

  function requestRetry(params = {}) {
    if (params.automatic !== true) {
      clearRetryTimer()
      retryIndex = 0
    }
    return enqueue({ reason: params.automatic === true ? 'retry' : 'manual', automatic: params.automatic === true })
  }

  function requestRebuild() {
    clearRetryTimer()
    retryIndex = 0
    rebuildPending = true
    return enqueue({ reason: 'rebuild', rebuildRequested: true })
  }

  function dispose() {
    disposed = true
    clearRetryTimer()
    if (state.scanning) state.scanning = false
  }

  return {
    scanAll,
    requestRetry,
    requestRebuild,
    dispose,
    isDisposed: () => disposed,
    isRebuildPending: () => rebuildPending,
  }
}
