/**
 * Host half of `@local/dsh-token-usage` — assembly only.
 *
 * Folding is pure in scan.js, cache durability in cache.js, endpoint mapping
 * and its fingerprint in endpoints.js, scan/retry state in scanner.js, and all
 * authenticated routes in routes.js. The Client receives aggregate revision
 * updates through an authenticated SSE route; no browser timer polls state.
 */
import { createHash } from 'node:crypto'
import { createCache, clientErrorFile } from './cache.js'
import { createEndpoints } from './endpoints.js'
import { createRevisionHub } from './revision.js'
import { createRoutes } from './routes.js'
import { createScanner, initialScanState } from './scanner.js'
import { createTokenUsageProjection, PROJECTION_KEY, PROJECTION_VERSION } from './scan.js'

// Timer is optional: DSH 0.3 exposes `timer`, DSH 0.4 exposes `std:timer`.
// cache.js/scanner.js resolve whichever service ctx.get() provides so this row
// is never parked on one version-specific service name.
export const inject = ['webServer', 'configEditor', 'sessionPersistence', 'sessionQuery', 'sessions', 'sessionProjections']

const DEFAULTS = Object.freeze({
  retentionDays: 400,
  historyDays: 400,
  sessionRetentionMs: 90 * 86_400_000,
  cacheTickMs: 30_000,
  saveDelayMs: 5_000,
  retryDelaysMs: Object.freeze([1_000, 5_000, 30_000, 120_000]),
})

function projectionStateVersion(fingerprint) {
  const digest = createHash('sha256').update(String(fingerprint || '')).digest()
  return PROJECTION_VERSION * 1_000_000_000 + (digest.readUInt32BE(0) & 0x7fffffff)
}

export function apply(ctx, options = {}) {
  // One injectable system clock drives cache retention, scan timestamps,
  // live Session freshness and every route's local-day boundary. Production
  // (DSH calls apply(ctx) with one argument) keeps the real system time.
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const state = {
    sessions: new Map(),
    dirtyIds: new Set(),
    scanning: false,
    failures: 0,
    updatedAt: 0,
    revision: 0,
    signal: 0,
    dirty: false,
    remapNeeded: false,
    fingerprint: '',
    scan: initialScanState(),
  }

  const endpoints = createEndpoints(undefined, ctx)
  const keyOf = provider => endpoints.keyOf(provider)
  const hub = createRevisionHub()
  const cache = createCache(ctx, {
    state,
    retentionDays: DEFAULTS.retentionDays,
    sessionRetentionMs: DEFAULTS.sessionRetentionMs,
    fingerprint: () => endpoints.fingerprint(),
    buildEndpoints: () => endpoints.entries(),
    now,
    statSize: async (id) => {
      const info = await ctx.sessionPersistence.stat(id)
      return info && Number.isFinite(info.sizeBytes) ? info.sizeBytes : -1
    },
  })

  let projectionHandle
  let disposed = false
  let officialFeedActive = false
  let stopOfficialFeed = null

  function revisionPayload() {
    return {
      revision: state.revision || 0,
      updatedAt: state.updatedAt || 0,
      signal: state.signal || 0,
      scanning: Boolean(state.scanning),
      remapNeeded: Boolean(state.remapNeeded),
      scan: state.scan,
    }
  }

  function publishSignal() {
    state.signal = (state.signal || 0) + 1
    hub.publish(revisionPayload())
  }

  function sessionEntry(id) {
    let entry = state.sessions.get(id)
    if (!entry) {
      entry = {
        days: new Map(),
        surface: undefined,
        sizeBytes: -1,
        seen: now(),
        assistantMessages: 0,
        noUsageMessages: 0,
        inherited: 0,
        unattributedAttempts: 0,
        unattributedDays: {},
        unattributedUndated: 0,
      }
      state.sessions.set(id, entry)
    }
    return entry
  }

  function applyLoaded(loaded) {
    const live = endpoints.fingerprint()
    if (!loaded) {
      state.fingerprint = live
      return
    }
    endpoints.adoptLoaded(loaded.endpoints)
    for (const [id, stored] of loaded.sessions || []) {
      state.sessions.set(id, stored)
    }
    state.fingerprint = typeof loaded.fingerprint === 'string' ? loaded.fingerprint : live
    if (loaded.migrated) {
      ctx.logger?.info?.(`token-usage: cache migrated from v${loaded.fromVersion ?? 'legacy'}; session buckets require a full rescan`)
    } else if (loaded.invalidated === 'fingerprint') {
      ctx.logger?.info?.('token-usage: endpoint mapping fingerprint changed; discarding cached session buckets for a full rescan')
    } else if (loaded.invalidated === 'unattributed-schema') {
      ctx.logger?.info?.(`token-usage: ${loaded.rejectedSessions || 0} cached Session(s) lacked dated unattributed buckets; they require a full rescan`)
    }
  }

  function disposeProjection(handle) {
    if (!handle) return Promise.resolve()
    try {
      if (typeof handle.dispose === 'function') return Promise.resolve(handle.dispose())
      if (typeof handle === 'function') return Promise.resolve(handle())
    } catch (error) {
      return Promise.reject(error)
    }
    return Promise.resolve()
  }

  async function registerProjectionFor(fingerprint) {
    const handle = await ctx.sessionProjections.register(
      createTokenUsageProjection(keyOf, projectionStateVersion(fingerprint)),
    )
    if (disposed) {
      await disposeProjection(handle).catch(() => {})
      return undefined
    }
    return handle
  }

  async function resetProjection(fingerprint) {
    const previous = projectionHandle
    projectionHandle = undefined
    if (previous) await disposeProjection(previous).catch(() => {})
    if (disposed) return
    projectionHandle = await registerProjectionFor(fingerprint || endpoints.fingerprint())
  }

  const scanner = createScanner({
    state,
    endpoints,
    ctx,
    projectionOf: () => projectionHandle,
    resetProjection: fingerprint => resetProjection(fingerprint),
    retryDelaysMs: DEFAULTS.retryDelaysMs,
    sessionRetentionMs: DEFAULTS.sessionRetentionMs,
    now,
    notify: publishSignal,
    onFinished: () => {
      state.dirty = true
      cache.scheduleSave(0)
    },
  })

  const routes = createRoutes(ctx, {
    state,
    endpoints,
    scanner,
    hub,
    sessionQuery: ctx.sessionQuery,
    maxHistoryDays: DEFAULTS.historyDays,
    clientErrorFile: clientErrorFile(),
    now,
  })
  routes.registerAll()

  ctx.effect(() => {
    let stage = 'endpoints.refresh'
    void (async () => {
      try {
        await endpoints.refresh()
        if (disposed) return
        stage = 'endpoints.configure'
        endpoints.configure(ctx.configEditor)
        if (disposed) return
        stage = 'cache.load'
        const loaded = await cache.load()
        if (disposed) return
        applyLoaded(loaded)
        // Adopt the registry before re-applying live labels, so a display-only
        // change made while the plugin was inactive is visible immediately.
        endpoints.configure(ctx.configEditor)
        stage = 'sessionProjections.register'
        projectionHandle = await registerProjectionFor(endpoints.fingerprint())
        if (disposed) return
        stage = 'scanAll'
        await scanner.scanAll({ reason: 'initial' })
        if (disposed) return
        cache.startTicker(DEFAULTS.cacheTickMs)
      } catch (error) {
        state.failures += 1
        ctx.logger?.warn?.(`token-usage initialization failed at ${stage}:`, error?.code || error?.message || error)
        if (state.scan?.status === 'idle' || state.scan?.status === 'scanning') {
          const at = now()
          state.scanning = false
          state.scan = {
            ...initialScanState(),
            attempts: (state.scan?.attempts || 0) + 1,
            reason: stage,
            status: 'failed',
            error: 'init-failed',
            failed: 1,
            errors: [{
              scope: 'init',
              code: 'init-failed',
              reason: typeof error?.code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/u.test(error.code) ? error.code : 'error',
            }],
            failedAt: at,
            completedAt: at,
          }
          state.dirty = true
          cache.scheduleSave(0)
          if (!disposed) publishSignal()
        }
      }
    })()
    return () => {
      disposed = true
      scanner.dispose()
      routes.closeStreams()
      const work = []
      if (projectionHandle) {
        const handle = projectionHandle
        projectionHandle = undefined
        work.push(Promise.resolve().then(() => disposeProjection(handle)))
      }
      work.push(Promise.resolve().then(() => cache.dispose()))
      return Promise.allSettled(work).then(() => undefined)
    }
  })

  // Prefer DSH's own sessionProjections publication feed for live aggregate
  // revisions when the installed Host provides it. The session/event handler
  // below remains a fallback for Host builds without that feed.
  ctx.effect(() => {
    try {
      if (typeof ctx.sessionProjections.onEventChanged !== 'function') return undefined
      const disposeFeed = ctx.sessionProjections.onEventChanged((session, changes) => {
        if (disposed || !session) return
        if (!Array.isArray(changes) || !changes.some(change => change && change.key === PROJECTION_KEY)) return
        const entry = sessionEntry(session.id)
        let changed = false
        if (projectionHandle) {
          try {
            const projected = projectionHandle.stateOf(session)
            if (projected !== undefined && projected !== entry.projectionState) {
              entry.days = projected.days
              entry.surface = projected.surface
              entry.assistantMessages = projected.assistantMessages || 0
              entry.noUsageMessages = projected.noUsageMessages || 0
              entry.inherited = projected.inherited || 0
              entry.unattributedAttempts = projected.unattributedAttempts || 0
              entry.unattributedDays = { ...(projected.unattributedDays || {}) }
              entry.unattributedUndated = projected.unattributedUndated || 0
              entry.projectionState = projected
              changed = true
            }
          } catch {
            // A failed read is repaired by the next scan; never break the feed.
          }
        }
        entry.seen = now()
        if (!changed) return
        state.dirtyIds.add(session.id)
        state.dirty = true
        state.revision = (state.revision || 0) + 1
        publishSignal()
        cache.scheduleSave(DEFAULTS.saveDelayMs)
      })
      if (typeof disposeFeed === 'function') {
        officialFeedActive = true
        stopOfficialFeed = disposeFeed
      }
    } catch {
      officialFeedActive = false
      stopOfficialFeed = null
    }
    return () => {
      officialFeedActive = false
      if (typeof stopOfficialFeed === 'function') {
        const stop = stopOfficialFeed
        stopOfficialFeed = null
        try { stop() } catch { /* disposal is best effort */ }
      }
    }
  })

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (!session || !event) return
    const entry = sessionEntry(session.id)
    let changed = false
    if (projectionHandle && !officialFeedActive) {
      try {
        const projected = projectionHandle.stateOf(session)
        if (projected !== undefined && projected !== entry.projectionState) {
          entry.days = projected.days
          entry.surface = projected.surface
          entry.assistantMessages = projected.assistantMessages || 0
          entry.noUsageMessages = projected.noUsageMessages || 0
          entry.inherited = projected.inherited || 0
          entry.unattributedAttempts = projected.unattributedAttempts || 0
          entry.unattributedDays = { ...(projected.unattributedDays || {}) }
          entry.unattributedUndated = projected.unattributedUndated || 0
          entry.projectionState = projected
          changed = true
        }
      } catch {
        // The projection may not be ready during registration; the scan path
        // will catch up from durable events.
      }
    }
    entry.seen = now()
    if (!changed) return
    state.dirtyIds.add(session.id)
    state.dirty = true
    state.revision = (state.revision || 0) + 1
    publishSignal()
    cache.scheduleSave(DEFAULTS.saveDelayMs)
  }))

  ctx.effect(() => ctx.on('session/disposed', (session) => {
    const entry = session && state.sessions.get(session.id)
    if (entry) {
      entry.surface = undefined
      entry.projectionState = undefined
    }
  }))

  // Runtime mapping edits never rewrite already-folded history. A fingerprint
  // change sets remapNeeded and keeps the old bucket fingerprint in the cache
  // payload; the explicit rebuild action (or a reload, which invalidates the
  // v12 cache by fingerprint) performs the full rescan. Label-only edits just
  // update the registry and signal a display refresh.
  let remapChain = Promise.resolve()
  function remapEndpoints() {
    remapChain = remapChain.then(async () => {
      if (disposed) return
      await endpoints.refresh()
      endpoints.configure(ctx.configEditor)
      const live = endpoints.fingerprint()
      const mappingChanged = live !== state.fingerprint
      if (state.remapNeeded !== mappingChanged) state.remapNeeded = mappingChanged
      state.dirty = true
      cache.scheduleSave(0)
      publishSignal()
    }).catch((error) => {
      ctx.logger?.warn?.('token-usage: endpoint remap refresh failed:', error?.code || error?.message || error)
    })
    return remapChain
  }

  ctx.effect(() => {
    const stopSettings = ctx.on('settings/document-updated', () => { void remapEndpoints() })
    const stopAdapters = ctx.on('llm/adapters-updated', () => { void remapEndpoints() })
    return () => {
      stopSettings()
      stopAdapters()
    }
  })
}
