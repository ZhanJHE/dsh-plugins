/**
 * 缓存 I/O：旧版本 → 12、单 promise 链串行保存、临时文件 + rename 原子落盘、
 * 落盘后复核快照，有更新则保留 dirty 续排，定时器统一由 ctx.timer 管理。
 *
 * v12 的会话桶同时绑定 endpoint mapping fingerprint（key/address/pin，不含显示名）。
 * v11 及更早版本的桶可能继承了 cw 裁剪和旧归因，不能安全复用：只保留端点注册表、
 * 丢弃会话桶并触发全量重扫。即使 sizeBytes 未变，缓存代际不同也必须重读。
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { dshHome as resolveDshHome } from '../../shared/compat.js'
import { SEP, dayKeyShift, dayKeyOf, entriesOf, toCount, totalOf } from './scan.js'

export const CACHE_VERSION = 12

export function dshHome() {
  return resolveDshHome()
}

export function cacheFile(home = dshHome()) {
  return join(home, 'cache', 'dsh-token-usage.json')
}

export function clientErrorFile(home = dshHome()) {
  return join(home, 'cache', 'dsh-token-usage-client.log')
}

function timersOf(ctx) {
  if (ctx && ctx.timer) return ctx.timer
  return {
    timeout(callback, delay) {
      const handle = setTimeout(callback, delay)
      return () => clearTimeout(handle)
    },
    interval(callback, delay) {
      const handle = setInterval(callback, delay)
      return () => clearInterval(handle)
    },
  }
}

function cleanSum(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    m: toCount(raw.m),
    h: toCount(raw.h),
    o: toCount(raw.o),
    cw: toCount(raw.cw),
    ic: toCount(raw.ic),
    oc: toCount(raw.oc),
    n: toCount(raw.n),
  }
}

/**
 * @param ctx - Cordis 上下文，只用来取 ctx.timer。
 * @param options - state 为共享状态对象；statSize / buildEndpoints 由装配层注入。
 */
export function createCache(ctx, options = {}) {
  const state = options.state
  const home = options.home || dshHome()
  const file = cacheFile(home)
  const timers = timersOf(ctx)
  const retentionDays = Number(options.retentionDays) || 400
  const sessionRetentionMs = Number(options.sessionRetentionMs) || 90 * 86_400_000
  const now = options.now || (() => Date.now())
  const statSize = options.statSize || (async () => -1)

  let saveChain = Promise.resolve()
  let pendingTimer = null
  let tickTimer = null
  let disposed = false

  function enqueue(task) {
    saveChain = saveChain.then(task, task)
    return saveChain
  }

  function liveFingerprint() {
    try {
      const value = options.fingerprint?.()
      return typeof value === 'string' ? value : ''
    } catch {
      return ''
    }
  }

  /**
   * v12 只有在 mapping fingerprint 一致时才可复用会话桶。
   * v7–v11 以及其它旧版本一律丢弃会话桶（可保留端点注册表），触发全量重扫；
   * 无法识别的非对象/未来版本返回 null，同样按无缓存处理。
   */
  async function load() {
    let parsed
    try {
      parsed = JSON.parse(await readFile(file, 'utf8'))
    } catch {
      return null
    }
    if (!parsed || typeof parsed !== 'object') return null
    const live = liveFingerprint()
    const endpoints = parsed.endpoints && typeof parsed.endpoints === 'object' ? parsed.endpoints : {}
    if (parsed.version !== CACHE_VERSION) {
      if (!Number.isInteger(parsed.version) || parsed.version <= 0 || parsed.version > CACHE_VERSION) return null
      return {
        version: CACHE_VERSION,
        fromVersion: parsed.version,
        migrated: true,
        invalidated: 'version',
        sessions: new Map(),
        endpoints,
        fingerprint: live,
      }
    }
    if (!parsed.sessions || typeof parsed.sessions !== 'object') return null
    if (typeof parsed.fingerprint !== 'string' || parsed.fingerprint !== live) {
      return {
        version: CACHE_VERSION,
        migrated: false,
        invalidated: 'fingerprint',
        sessions: new Map(),
        endpoints,
        fingerprint: live,
      }
    }
    const sessions = new Map()
    for (const [id, stored] of Object.entries(parsed.sessions)) {
      if (!stored || typeof stored !== 'object') continue
      const days = {}
      if (stored.d && typeof stored.d === 'object') {
        for (const [key, raw] of Object.entries(stored.d)) {
          const sums = cleanSum(raw)
          if (sums) days[key] = sums
        }
      }
      sessions.set(id, {
        days,
        sizeBytes: Number.isFinite(stored.z) ? stored.z : -1,
        seen: Number.isFinite(stored.s) ? stored.s : now(),
        surface: undefined,
        assistantMessages: Number.isFinite(stored.a) ? stored.a : 0,
        noUsageMessages: Number.isFinite(stored.u) ? stored.u : 0,
        inherited: Number.isFinite(stored.i) ? stored.i : 0,
        unattributedAttempts: Number.isFinite(stored.ua) ? stored.ua : 0,
      })
    }
    return { version: CACHE_VERSION, migrated: false, sessions, endpoints, fingerprint: live }
  }

  function payloadOf() {
    const cutoffDay = dayKeyShift(dayKeyOf(now()), -retentionDays)
    const sessions = {}
    for (const [id, entry] of state.sessions) {
      if (now() - entry.seen > sessionRetentionMs) {
        state.sessions.delete(id)
        continue
      }
      const days = {}
      for (const [key, sums] of entriesOf(entry.days)) {
        const text = String(key)
        const tab = text.indexOf(SEP)
        const day = tab < 0 ? text : text.slice(0, tab)
        // cw-only samples and zero-token requests with a positive request count
        // are real usage; dropping either makes a save/load round trip lossy.
        if (day < cutoffDay || (totalOf(sums) <= 0 && sums.n <= 0)) continue
        days[key] = { m: sums.m, h: sums.h, o: sums.o, cw: sums.cw, ic: sums.ic, oc: sums.oc, n: sums.n }
      }
      sessions[id] = {
        z: entry.sizeBytes,
        s: entry.seen,
        a: entry.assistantMessages || 0,
        u: entry.noUsageMessages || 0,
        i: entry.inherited || 0,
        ua: entry.unattributedAttempts || 0,
        d: days,
      }
    }
    return {
      version: CACHE_VERSION,
      fingerprint: typeof state.fingerprint === 'string' && state.fingerprint.length > 0
        ? state.fingerprint
        : liveFingerprint(),
      sessions,
      endpoints: options.buildEndpoints ? options.buildEndpoints() : {},
    }
  }

  async function writeOnce() {
    if (!state.dirty) return false
    const touched = [...state.dirtyIds]
    state.dirtyIds.clear()
    for (const id of touched) {
      const entry = state.sessions.get(id)
      if (!entry) continue
      try {
        const size = await statSize(id)
        if (Number.isFinite(size)) entry.sizeBytes = size
      } catch {
        // 保留旧 token，最多多读一次日志。
      }
    }
    const snapshot = JSON.stringify(payloadOf())
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`
    try {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(tmp, snapshot, 'utf8')
      await rename(tmp, file)
      // 落盘期间到达的新事件不在快照里：保留 dirty 并续排一次保存。
      if (JSON.stringify(payloadOf()) === snapshot) {
        state.dirty = false
        // updatedAt belongs to successful scans only (scanner.js). A cache
        // flush after a failed scan or a label-only edit must not look like a
        // new successful aggregate revision.
        state.savedAt = now()
      } else {
        state.dirty = true
        void save().catch(() => {})
      }
      return true
    } catch (error) {
      for (const id of touched) state.dirtyIds.add(id)
      state.dirty = true
      state.failures += 1
      ctx?.logger?.warn?.('token-usage: cache save failed:', error?.code || error?.message || error)
      await unlink(tmp).catch(() => {})
      throw error
    }
  }

  function save() {
    return enqueue(writeOnce)
  }

  function scheduleSave(delay) {
    if (disposed || pendingTimer) return
    pendingTimer = timers.timeout(() => {
      pendingTimer = null
      void save().catch(() => {})
    }, delay)
  }

  function startTicker(interval) {
    if (disposed || tickTimer) return
    tickTimer = timers.interval(() => {
      void save().catch(() => {})
    }, interval)
  }

  function dispose() {
    const finalSave = state.dirty ? save() : saveChain
    disposed = true
    if (pendingTimer) {
      pendingTimer()
      pendingTimer = null
    }
    if (tickTimer) {
      tickTimer()
      tickTimer = null
    }
    return finalSave.catch(() => {})
  }

  return { load, save, scheduleSave, startTicker, dispose, file, version: CACHE_VERSION }
}
