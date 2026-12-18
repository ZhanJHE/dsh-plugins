/**
 * Host half of `@local/dsh-token-usage` — 只做装配。
 *
 * 折叠在 scan.js（纯函数），缓存在 cache.js，接入点在 endpoints.js，
 * Web 路由在 routes.js。历史日志统一从 sessionPersistence.open(id,'read')
 * 读取，后端会解码并迁移历史格式；不再直读 rawlog，也不调用已废弃的
 * session.eventAt / snapshotEvents / ownEvents。
 *
 * 说明：@deepseek-ai/schemastery 无法从本插件目录 import，因此不声明 Config；
 * 可调值保留为下方常量，由装配层传给各模块。
 */
import { createCache, clientErrorFile } from './cache.js'
import { createEndpoints } from './endpoints.js'
import { createRoutes } from './routes.js'
import { createTokenUsageProjection, foldEvents } from './scan.js'

export const inject = ['webServer', 'configEditor', 'sessionPersistence', 'sessionQuery', 'sessions', 'sessionProjections', 'timer']

const DEFAULTS = Object.freeze({
  retentionDays: 400,
  refreshIntervalMs: 30_000,
  historyDays: 400,
  sessionRetentionMs: 90 * 86_400_000,
  cacheTickMs: 30_000,
  saveDelayMs: 5_000,
})

export function apply(ctx) {
  const state = {
    sessions: new Map(),
    dirtyIds: new Set(),
    scanning: false,
    failures: 0,
    updatedAt: 0,
    dirty: false,
    remapNeeded: false,
    scan: { live: 0, cached: 0, rescanned: 0, failed: 0, source: 'none', inheritedSessions: 0, inheritedEvents: 0 },
  }

  const endpoints = createEndpoints(undefined, ctx)
  const keyOf = provider => endpoints.keyOf(provider)
  const cache = createCache(ctx, {
    state,
    retentionDays: DEFAULTS.retentionDays,
    sessionRetentionMs: DEFAULTS.sessionRetentionMs,
    buildEndpoints: () => endpoints.entries(),
    statSize: async (id) => {
      const info = await ctx.sessionPersistence.stat(id)
      return info && Number.isFinite(info.sizeBytes) ? info.sizeBytes : -1
    },
  })

  let projectionHandle

  function sessionEntry(id) {
    let entry = state.sessions.get(id)
    if (!entry) {
      entry = {
        days: new Map(),
        surface: undefined,
        sizeBytes: -1,
        seen: Date.now(),
        assistantMessages: 0,
        noUsageMessages: 0,
        inherited: 0,
      }
      state.sessions.set(id, entry)
    }
    return entry
  }

  function applyLoaded(loaded) {
    if (!loaded) return
    endpoints.adoptLoaded(loaded.endpoints)
    for (const [id, stored] of loaded.sessions) {
      state.sessions.set(id, stored)
    }
    if (loaded.migrated) ctx.logger?.info?.('token-usage: cache migrated from legacy version')
  }

  async function readPersisted(id) {
    const handle = await ctx.sessionPersistence.open(id, 'read')
    try {
      const result = await handle.read(0)
      const inherited = Number(handle.inheritedEventCount)
      return {
        events: Array.isArray(result?.events) ? result.events : [],
        inherited: Number.isFinite(inherited) && inherited > 0 ? inherited : 0,
      }
    } finally {
      try {
        await handle.close()
      } catch {
        // 关闭失败不改变已经折出的结果。
      }
    }
  }

  function adoptProjection(entry, projected, sizeBytes) {
    entry.days = projected.days
    entry.surface = projected.surface
    entry.assistantMessages = projected.assistantMessages || 0
    entry.noUsageMessages = projected.noUsageMessages || 0
    entry.inherited = projected.inherited || 0
    entry.sizeBytes = Number.isFinite(sizeBytes) ? sizeBytes : -1
    entry.seen = Date.now()
  }

  async function scanAll() {
    if (state.scanning) return
    state.scanning = true
    state.scan = { live: 0, cached: 0, rescanned: 0, failed: 0, source: 'list', inheritedSessions: 0, inheritedEvents: 0 }
    try {
      let snapshots
      try {
        snapshots = await ctx.sessionPersistence.list()
      } catch {
        snapshots = undefined
      }
      if (!Array.isArray(snapshots)) snapshots = []

      const sizes = new Map()
      for (const snapshot of snapshots) {
        const id = snapshot && snapshot.header ? snapshot.header.id : undefined
        if (!id) continue
        sizes.set(id, Number.isFinite(snapshot.sizeBytes) ? snapshot.sizeBytes : -1)
      }

      const liveIds = new Set()
      if (projectionHandle) {
        for (const session of ctx.sessions.list()) {
          liveIds.add(session.id)
          try {
            adoptProjection(sessionEntry(session.id), projectionHandle.stateOf(session), sizes.get(session.id))
            state.scan.live += 1
          } catch (error) {
            state.failures += 1
            state.scan.failed += 1
            ctx.logger?.warn?.(`token-usage: projection read failed for ${session.id}:`, error?.code || error?.message || error)
          }
        }
      }

      for (const snapshot of snapshots) {
        const id = snapshot && snapshot.header ? snapshot.header.id : undefined
        if (!id || liveIds.has(id)) continue
        const sizeBytes = sizes.get(id) ?? -1
        const cached = state.sessions.get(id)
        if (cached && sizeBytes >= 0 && cached.sizeBytes === sizeBytes) {
          cached.seen = Date.now()
          state.scan.cached += 1
          continue
        }
        try {
          const read = await readPersisted(id)
          const folded = foldEvents(read.events, { usageFromSeq: read.inherited, endpointKeyOf: keyOf })
          adoptProjection(sessionEntry(id), folded, sizeBytes)
          state.scan.rescanned += 1
          if (read.inherited > 0) {
            state.scan.inheritedSessions += 1
            state.scan.inheritedEvents += read.inherited
          }
        } catch (error) {
          state.failures += 1
          state.scan.failed += 1
          ctx.logger?.warn?.(`token-usage: persisted read failed for ${id}:`, error?.code || error?.message || error)
        }
      }

      for (const [id, entry] of state.sessions) {
        if (liveIds.has(id) || sizes.has(id)) continue
        if (Date.now() - entry.seen > DEFAULTS.sessionRetentionMs) state.sessions.delete(id)
      }
      state.updatedAt = Date.now()
    } finally {
      state.scanning = false
      state.dirty = true
      cache.scheduleSave(0)
    }
  }

  const routes = createRoutes(ctx, {
    state,
    endpoints,
    sessionQuery: ctx.sessionQuery,
    maxHistoryDays: DEFAULTS.historyDays,
    clientErrorFile: clientErrorFile(),
  })
  routes.registerAll()

  ctx.effect(() => {
    let disposed = false
    void (async () => {
      let stage = 'endpoints.refresh'
      try {
        await endpoints.refresh()
        if (disposed) return
        stage = 'cache.load'
        const loaded = await cache.load()
        if (disposed) return
        applyLoaded(loaded)
        stage = 'endpoints.fromConfig'
        endpoints.configure(ctx.configEditor)
        if (disposed) return
        stage = 'sessionProjections.register'
        projectionHandle = await ctx.sessionProjections.register(createTokenUsageProjection(keyOf))
        if (disposed) {
          await projectionHandle.dispose()
          return
        }
        stage = 'scanAll'
        await scanAll()
        if (disposed) return
        cache.startTicker(DEFAULTS.cacheTickMs)
      } catch (error) {
        state.failures += 1
        ctx.logger?.warn?.(`token-usage initialization failed at ${stage}:`, error)
      }
    })()
    return () => {
      disposed = true
      return Promise.allSettled([
        Promise.resolve().then(() => cache.dispose()),
        ...projectionHandle === undefined
          ? []
          : [Promise.resolve().then(() => projectionHandle.dispose())],
      ]).then(() => undefined)
    }
  })

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (!session || !event) return
    const entry = sessionEntry(session.id)
    if (projectionHandle) {
      try {
        const projected = projectionHandle.stateOf(session)
        entry.days = projected.days
        entry.surface = projected.surface
        entry.assistantMessages = projected.assistantMessages || 0
        entry.noUsageMessages = projected.noUsageMessages || 0
        entry.inherited = projected.inherited || 0
      } catch {
        // 投影还没就绪时只记录时间戳，下一次扫描会补齐。
      }
    }
    entry.seen = Date.now()
    state.dirtyIds.add(session.id)
    state.dirty = true
    cache.scheduleSave(DEFAULTS.saveDelayMs)
  }))

  ctx.effect(() => ctx.on('session/disposed', (session) => {
    const entry = session && state.sessions.get(session.id)
    if (entry) entry.surface = undefined
  }))

  // D1: both events are emitted by the installed DSH (verified against the Host
  // Event catalog). Re-read the live provider map, mark that historical buckets
  // still use the old mapping, and let the panel ask for a rescan. Never rewrite
  // already folded days here: changing user-visible history needs an explicit act.
  async function remapEndpoints() {
    try {
      await endpoints.refresh()
      endpoints.configure(ctx.configEditor)
      state.remapNeeded = true
      state.dirty = true
      cache.scheduleSave(0)
    } catch (error) {
      ctx.logger?.warn?.('token-usage: endpoint remap failed:', error?.code || error?.message || error)
    }
  }

  const onRemapEvent = () => { void remapEndpoints() }

  ctx.effect(() => {
    const stopSettings = ctx.on('settings/document-updated', onRemapEvent)
    const stopAdapters = ctx.on('llm/adapters-updated', onRemapEvent)
    return () => {
      stopSettings()
      stopAdapters()
    }
  })
}
