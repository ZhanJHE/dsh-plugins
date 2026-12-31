/**
 * 缓存 I/O：旧版本 → 13、单 promise 链串行保存、临时文件 + rename 原子落盘、
 * 落盘后复核快照，有更新则保留 dirty 续排，定时器统一由 shared/timers.js 解析。
 *
 * v13 的会话桶同时绑定 endpoint mapping fingerprint（key/address/pin，不含显示名），
 * 并把未归因尝试按事件本地日期分桶。v12 及更早版本只有会话标量，无法按日还原，
 * 不能安全复用：只保留端点注册表、丢弃会话桶并触发全量重扫。即使 sizeBytes 未变，
 * 缓存代际不同也必须重读。同代际但按日桶缺失/与标量不守恒的会话同样丢弃重扫。
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { dshHome as resolveDshHome } from '../../shared/compat.js'
import { timersOf } from '../../shared/timers.js'
import { SEP, dayKeyShift, dayKeyOf, entriesOf, isDayKey, toCount, totalOf } from './scan.js'

export const CACHE_VERSION = 13

export function dshHome() {
  return resolveDshHome()
}

export function cacheFile(home = dshHome()) {
  return join(home, 'cache', 'dsh-token-usage.json')
}

export function clientErrorFile(home = dshHome()) {
  return join(home, 'cache', 'dsh-token-usage-client.log')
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

function positiveCount(value) {
  if (value === null || value === undefined || value === '') return null
  const count = Number(value)
  if (!Number.isFinite(count) || count < 0 || !Number.isInteger(count)) return null
  return count
}

/**
 * A cached unattributed scalar is usable only together with dated buckets
 * that add up to it. Missing/mismatched dated data is rejected so the Session
 * is reread from durable events instead of being attributed to today.
 */
function cleanUnattributed(stored) {
  const attempts = positiveCount(stored.ua)
  if (attempts === null) return null
  const days = {}
  let dated = 0
  if (stored.ud !== undefined) {
    if (!stored.ud || typeof stored.ud !== 'object' || Array.isArray(stored.ud)) return null
    for (const [day, raw] of Object.entries(stored.ud)) {
      if (!isDayKey(day)) return null
      const count = positiveCount(raw)
      if (count === null) return null
      if (count === 0) continue
      days[day] = count
      dated += count
    }
  } else if (attempts > 0) {
    return null
  }
  let undated = 0
  if (stored.uu !== undefined) {
    const value = positiveCount(stored.uu)
    if (value === null) return null
    undated = value
  }
  if (dated + undated !== attempts) return null
  return { attempts, days, undated }
}

/**
 * @param ctx - Cordis 上下文，只用来可选查寻 timer 服务。
 * @param options - state 为共享状态对象；statSize / buildEndpoints 由装配层注入。
 */
export function createCache(ctx, options = {}) {
  const state = options.state
  const home = options.home || dshHome()
  const file = cacheFile(home)
  const timers = options.timers || timersOf(ctx)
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
    let rejectedSessions = 0
    for (const [id, stored] of Object.entries(parsed.sessions)) {
      if (!stored || typeof stored !== 'object') continue
      const days = {}
      if (stored.d && typeof stored.d === 'object') {
        for (const [key, raw] of Object.entries(stored.d)) {
          const sums = cleanSum(raw)
          if (sums) days[key] = sums
        }
      }
      const unattributed = cleanUnattributed(stored)
      if (!unattributed) {
        rejectedSessions += 1
        continue
      }
      sessions.set(id, {
        days,
        sizeBytes: Number.isFinite(stored.z) ? stored.z : -1,
        seen: Number.isFinite(stored.s) ? stored.s : now(),
        surface: undefined,
        assistantMessages: Number.isFinite(stored.a) ? stored.a : 0,
        noUsageMessages: Number.isFinite(stored.u) ? stored.u : 0,
        inherited: Number.isFinite(stored.i) ? stored.i : 0,
        unattributedAttempts: unattributed.attempts,
        unattributedDays: unattributed.days,
        unattributedUndated: unattributed.undated,
      })
    }
    return {
      version: CACHE_VERSION,
      migrated: false,
      ...(rejectedSessions > 0 ? {
        invalidated: 'unattributed-schema',
        rejectedSessions,
      } : {}),
      sessions,
      endpoints,
      fingerprint: live,
    }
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
      const unattributedDays = {}
      let datedAttempts = 0
      for (const [day, raw] of entriesOf(entry.unattributedDays)) {
        if (!isDayKey(day) || day < cutoffDay) continue
        const count = positiveCount(raw)
        if (count === null || count === 0) continue
        unattributedDays[day] = count
        datedAttempts += count
      }
      const undatedAttempts = positiveCount(entry.unattributedUndated) || 0
      sessions[id] = {
        z: entry.sizeBytes,
        s: entry.seen,
        a: entry.assistantMessages || 0,
        u: entry.noUsageMessages || 0,
        i: entry.inherited || 0,
        // Never persist a legacy scalar without its dated buckets: an old
        // cache cannot reconstruct which days those attempts belonged to.
        ua: datedAttempts + undatedAttempts,
        ud: unattributedDays,
        uu: undatedAttempts,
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
