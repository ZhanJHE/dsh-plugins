/**
 * 所有 Web 路由集中在此：统一走 shared/http.js 的安全包装。
 * 错误不回传 error.message，客户端异常日志在写入前剥离换行并限频限量。
 */
import { registerSecureRoute, sendFailure, sendJson } from '../../shared/http.js'
import {
  SEP,
  UNKNOWN_MODEL,
  UNKNOWN_SOURCE,
  addSums,
  dayKeyList,
  dayKeyOf,
  emptySums,
  entriesOf,
  foldEvents,
  isDayKey,
  splitBucket,
  toCount,
  totalOf,
} from './scan.js'
import {
  addToAggregate,
  emptyAggregate,
  emptyPoint,
  modelRow,
  sourceRow,
} from './aggregate.js'
import { createClientErrorHandler } from './client-error.js'
import { createRevisionHub } from './revision.js'

const OK = 200
export const EVENTS_PATH = '/dsh-token-usage/events'
export const RETRY_PATH = '/dsh-token-usage/retry'
export const REBUILD_PATH = '/dsh-token-usage/rebuild'

export function createRoutes(ctx, options = {}) {
  const state = options.state
  const endpoints = options.endpoints
  const sessionQuery = options.sessionQuery
  const maxHistoryDays = Number(options.maxHistoryDays) || 400
  const clientError = createClientErrorHandler(options)
  const scanner = options.scanner
  const hub = options.hub || createRevisionHub()
  // One injectable clock as the source of every local-day boundary used by
  // the snapshots. Production defaults to the real system clock.
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const streams = new Set()

  function scanSnapshot() {
    return state.scan && typeof state.scan === 'object' ? state.scan : {}
  }

  function revisionSnapshot() {
    return {
      revision: state.revision || 0,
      updatedAt: state.updatedAt || 0,
      signal: state.signal || 0,
      scanning: Boolean(state.scanning),
      remapNeeded: Boolean(state.remapNeeded),
      scan: scanSnapshot(),
    }
  }

  /**
   * Dated unattributed attempts only. A legacy Session with a nonzero scalar
   * and no dated buckets is reported as unavailable, never as today's count.
   */
  function unattributedOf(entry) {
    const scalar = toCount(entry && entry.unattributedAttempts)
    const rawDays = entry && entry.unattributedDays
    let days = null
    if (rawDays && typeof rawDays === 'object' && !Array.isArray(rawDays)) {
      days = {}
      for (const [day, rawCount] of Object.entries(rawDays)) {
        const count = Number(rawCount)
        if (!isDayKey(day) || !Number.isFinite(count) || count < 0 || !Number.isInteger(count)) {
          days = null
          break
        }
        if (count > 0) days[day] = count
      }
    }
    if (!days) {
      return scalar > 0
        ? { days: {}, undated: 0, unavailable: scalar }
        : { days: {}, undated: 0, unavailable: 0 }
    }
    const undated = toCount(entry.unattributedUndated)
    const dated = Object.values(days).reduce((sum, count) => sum + count, 0)
    // The scalar and dated buckets must conserve each other. A mismatched
    // in-memory/cached entry is not silently attributed to any window.
    if (scalar !== dated + undated) {
      return { days: {}, undated: 0, unavailable: scalar || dated + undated }
    }
    return { days, undated, unavailable: 0 }
  }

  /** Sum dated unattributed attempts for the requested days (or every day). */
  function unattributedSummary(keys) {
    const wanted = Array.isArray(keys) ? new Set(keys) : null
    let total = 0
    let undated = 0
    let unavailable = 0
    for (const entry of state.sessions.values()) {
      const info = unattributedOf(entry)
      for (const [day, count] of Object.entries(info.days)) {
        if (!wanted || wanted.has(day)) total += count
      }
      undated += info.undated
      unavailable += info.unavailable
    }
    return { total, undated, unavailable }
  }

  function snapshotToday() {
    const day = dayKeyOf(now())
    const unknownEndpoint = typeof endpoints.keyOf === 'function' ? endpoints.keyOf(UNKNOWN_SOURCE) : UNKNOWN_SOURCE
    const totals = emptySums()
    const perSource = new Map()
    const perModel = new Map()
    let contributing = 0
    let unattributedTokens = 0
    let unattributedRequests = 0
    for (const entry of state.sessions.values()) {
      let contributed = false
      for (const [bucket, sums] of entriesOf(entry.days)) {
        const parts = splitBucket(bucket)
        if (parts.day !== day) continue
        addSums(totals, sums)
        if (parts.endpoint !== UNKNOWN_SOURCE && parts.endpoint !== unknownEndpoint) {
          let sourceSums = perSource.get(parts.endpoint)
          if (!sourceSums) {
            sourceSums = emptySums()
            perSource.set(parts.endpoint, sourceSums)
          }
          addSums(sourceSums, sums)
        }
        const model = parts.model
        if (model === UNKNOWN_MODEL) {
          unattributedTokens += totalOf(sums)
          unattributedRequests += sums.n
        } else {
          let modelSums = perModel.get(model)
          if (!modelSums) {
            modelSums = emptySums()
            perModel.set(model, modelSums)
          }
          addSums(modelSums, sums)
        }
        if (sums.m || sums.h || sums.o || sums.cw) contributed = true
      }
      if (contributed) contributing += 1
    }
    const total = totalOf(totals)
    const chars = totals.ic + totals.oc
    const unattributed = unattributedSummary([day])
    return {
      day,
      inputMiss: totals.m,
      inputHit: totals.h,
      output: totals.o,
      cacheWrite: totals.cw,
      total,
      inputChars: totals.ic,
      outputChars: totals.oc,
      chars,
      tokensPerChar: chars > 0 ? total / chars : 0,
      sessions: contributing,
      sources: [...perSource.entries()]
        .map(([key, sums]) => sourceRow(endpoints, key, sums, null))
        .sort((left, right) => right.total - left.total)
        .slice(0, 8),
      models: [...perModel.entries()]
        .map(([model, sums]) => ({ ...modelRow(model, '*', sums, null), selectKey: `g:${model}` }))
        .sort((left, right) => right.total - left.total)
        .slice(0, 8),
      scanning: state.scanning,
      updatedAt: state.updatedAt,
      remapNeeded: state.remapNeeded,
      revision: state.revision || 0,
      scan: state.scan,
      unattributedAttempts: unattributed.total,
      unattributedUndated: unattributed.undated,
      unattributedUnavailable: unattributed.unavailable,
      unattributedScope: 'today',
      unattributed: {
        tokens: unattributedTokens,
        requests: unattributedRequests,
      },
    }
  }

  function windowKeys(count) {
    const keys = dayKeyList(dayKeyOf(now()), count)
    return { keys, index: new Map(keys.map((key, position) => [key, position])) }
  }

  function snapshotHistory(count) {
    const { keys, index } = windowKeys(count)
    const points = keys.map(emptyPoint)
    const totals = { inputMiss: 0, inputHit: 0, output: 0, cacheWrite: 0, total: 0, inputChars: 0, outputChars: 0, requests: 0 }
    for (const entry of state.sessions.values()) {
      for (const [bucket, sums] of entriesOf(entry.days)) {
        const tab = String(bucket).indexOf(SEP)
        if (tab < 0) continue
        const position = index.get(String(bucket).slice(0, tab))
        if (position === undefined) continue
        const point = points[position]
        point.inputMiss += sums.m
        point.inputHit += sums.h
        point.output += sums.o
        point.cacheWrite += sums.cw
        point.total += totalOf(sums)
        point.inputChars += sums.ic
        point.outputChars += sums.oc
        point.requests += sums.n
      }
    }
    for (const point of points) {
      for (const field of Object.keys(totals)) totals[field] += point[field]
    }
    const chars = totals.inputChars + totals.outputChars
    const unattributed = unattributedSummary(keys)
    return {
      from: keys[0],
      to: keys[keys.length - 1],
      days: keys.length,
      points,
      totals: {
        ...totals,
        chars,
        tokensPerChar: chars > 0 ? totals.total / chars : 0,
        dailyAverage: points.length > 0 ? totals.total / points.length : 0,
      },
      scanning: state.scanning,
      updatedAt: state.updatedAt,
      remapNeeded: state.remapNeeded,
      revision: state.revision || 0,
      scan: state.scan,
      unattributedAttempts: unattributed.total,
      unattributedUndated: unattributed.undated,
      unattributedUnavailable: unattributed.unavailable,
      unattributedScope: 'window',
    }
  }

  function snapshotSources(count) {
    const { keys, index } = windowKeys(count)
    const unknownEndpoint = typeof endpoints.keyOf === 'function' ? endpoints.keyOf(UNKNOWN_SOURCE) : UNKNOWN_SOURCE
    const points = keys.map(emptyPoint)
    const totals = { inputMiss: 0, inputHit: 0, output: 0, cacheWrite: 0, total: 0, inputChars: 0, outputChars: 0, requests: 0 }
    const perSource = new Map()
    const perModel = new Map()
    let unattributedTokens = 0
    let unattributedRequests = 0
    for (const entry of state.sessions.values()) {
      for (const [bucket, sums] of entriesOf(entry.days)) {
        const parts = splitBucket(bucket)
        const position = index.get(parts.day)
        if (position === undefined) continue
        if (parts.endpoint !== UNKNOWN_SOURCE && parts.endpoint !== unknownEndpoint) {
          let source = perSource.get(parts.endpoint)
          if (!source) {
            source = emptyAggregate(keys)
            source.models = new Map()
            perSource.set(parts.endpoint, source)
          }
          addToAggregate(source, parts.day, position, sums)
          if (parts.model !== UNKNOWN_MODEL) {
            let model = source.models.get(parts.model)
            if (!model) {
              model = emptyAggregate(keys)
              source.models.set(parts.model, model)
            }
            addToAggregate(model, parts.day, position, sums)
          }
        }
        if (parts.model === UNKNOWN_MODEL) {
          unattributedTokens += totalOf(sums)
          unattributedRequests += sums.n
        } else {
          let global = perModel.get(parts.model)
          if (!global) {
            global = emptyAggregate(keys)
            perModel.set(parts.model, global)
          }
          addToAggregate(global, parts.day, position, sums)
        }
        const point = points[position]
        point.inputMiss += sums.m
        point.inputHit += sums.h
        point.output += sums.o
        point.cacheWrite += sums.cw
        point.total += totalOf(sums)
        point.inputChars += sums.ic
        point.outputChars += sums.oc
        point.requests += sums.n
      }
    }
    for (const point of points) {
      totals.inputMiss += point.inputMiss
      totals.inputHit += point.inputHit
      totals.output += point.output
      totals.cacheWrite += point.cacheWrite
      totals.total += point.total
      totals.inputChars += point.inputChars
      totals.outputChars += point.outputChars
      totals.requests += point.requests
    }
    const chars = totals.inputChars + totals.outputChars
    const unattributed = unattributedSummary(keys)
    return {
      from: keys[0],
      to: keys[keys.length - 1],
      days: keys.length,
      points,
      endpoints: [...perSource.entries()]
        .map(([key, aggregate]) => ({
          ...sourceRow(endpoints, key, aggregate.sums, aggregate),
          models: [...aggregate.models.entries()]
            .map(([model, detail]) => modelRow(model, key, detail.sums, detail))
            .sort((left, right) => right.total - left.total),
        }))
        .sort((left, right) => right.total - left.total),
      models: [...perModel.entries()]
        .map(([model, aggregate]) => ({ ...modelRow(model, '*', aggregate.sums, aggregate), selectKey: `g:${model}` }))
        .sort((left, right) => right.total - left.total),
      totals: {
        ...totals,
        chars,
        tokensPerChar: chars > 0 ? totals.total / chars : 0,
        dailyAverage: points.length > 0 ? totals.total / points.length : 0,
      },
      scanning: state.scanning,
      updatedAt: state.updatedAt,
      remapNeeded: state.remapNeeded,
      revision: state.revision || 0,
      scan: state.scan,
      unattributedAttempts: unattributed.total,
      unattributedUndated: unattributed.undated,
      unattributedUnavailable: unattributed.unavailable,
      unattributedScope: 'window',
      unattributed: {
        tokens: unattributedTokens,
        requests: unattributedRequests,
      },
    }
  }

  function snapshotAudit() {
    const rows = []
    for (const [id, entry] of state.sessions) {
      let tokens = 0
      let requests = 0
      let chars = 0
      let first = ''
      let last = ''
      for (const [bucket, sums] of entriesOf(entry.days)) {
        const text = String(bucket)
        const tab = text.indexOf(SEP)
        const day = tab < 0 ? text : text.slice(0, tab)
        tokens += totalOf(sums)
        requests += sums.n
        chars += sums.ic + sums.oc
        if (!first || day < first) first = day
        if (!last || day > last) last = day
      }
      if (!tokens && !requests) continue
      rows.push({
        id,
        tokens,
        requests,
        chars,
        unattributedAttempts: entry.unattributedAttempts || 0,
        first,
        last,
        tokensPerRequest: requests > 0 ? Math.round(tokens / requests) : 0,
        tokensPerChar: chars > 0 ? Number((tokens / chars).toFixed(3)) : 0,
      })
    }
    rows.sort((left, right) => right.tokens - left.tokens)
    const unattributed = unattributedSummary(null)
    const unattributedAttempts = rows.reduce((sum, row) => sum + row.unattributedAttempts, 0)
    return {
      scan: state.scan,
      revision: state.revision || 0,
      updatedAt: state.updatedAt || 0,
      sessions: rows.length,
      totalTokens: rows.reduce((sum, row) => sum + row.tokens, 0),
      totalRequests: rows.reduce((sum, row) => sum + row.requests, 0),
      unattributedAttempts,
      unattributedAttemptsAllTime: unattributedAttempts,
      unattributedAttemptsScope: 'all-time',
      unattributedUndated: unattributed.undated,
      unattributedUnavailable: unattributed.unavailable,
      top: rows.slice(0, 15),
    }
  }

  /**
   * 独立读路径复核：除请求数外，还按 m/h/o/cw 逐项重算 token 并比对。
   * 两侧都使用 scan.js 的同一套折叠，继承边界取会话自己的 inherited cut。
   */
  async function verifyAudit() {
    const rows = []
    for (const [id, entry] of state.sessions) {
      let tokens = 0
      let requests = 0
      for (const [, sums] of entriesOf(entry.days)) {
        tokens += totalOf(sums)
        requests += sums.n
      }
      if (tokens > 0 || requests > 0) rows.push({ id, tokens, requests, unattributedAttempts: entry.unattributedAttempts || 0 })
    }
    rows.sort((left, right) => right.tokens - left.tokens)
    const checks = []
    for (const row of rows.slice(0, 5)) {
      try {
        // `listEvents` returns lightweight records without `data`. Read the
        // full snapshot for this independent recomputation instead.
        const log = await sessionQuery.readSession(row.id)
        const events = Array.isArray(log?.events) ? log.events : []
        const inherited = Number.isFinite(Number(log?.inheritedEventCount))
          ? Math.max(0, Number(log.inheritedEventCount))
          : state.sessions.get(row.id)?.inherited || 0
        const folded = foldEvents(events, { usageFromSeq: inherited, endpointKeyOf: endpoints.keyOf })
        let withUsage = 0
        let withoutUsage = 0
        let recomputedTokens = 0
        let recomputedRequests = 0
        for (const [, sums] of entriesOf(folded.days)) {
          recomputedTokens += totalOf(sums)
          recomputedRequests += sums.n
        }
        for (const event of events) {
          if (!event || event.type !== 'assistant/message') continue
          if (Number.isFinite(Number(event.seq)) && Number(event.seq) < inherited) continue
          if (event.data && event.data.usage) withUsage += 1
          else withoutUsage += 1
        }
        checks.push({
          id: row.id,
          counted: row.requests,
          countedTokens: row.tokens,
          recomputed: recomputedRequests,
          recomputedTokens,
          tokenDiff: recomputedTokens - row.tokens,
          countedUnattributedAttempts: row.unattributedAttempts,
          recomputedUnattributedAttempts: folded.unattributedAttempts || 0,
          assistantMessagesWithUsage: withUsage,
          assistantMessagesWithoutUsage: withoutUsage,
        })
      } catch (error) {
        checks.push({ id: row.id, counted: row.requests, error: 'read-failed', reason: error?.code || 'error' })
      }
    }
    return checks
  }

  function requestedDays(req, fallback, path) {
    try {
      const url = new URL(req.url || path, 'http://localhost')
      const raw = Number(url.searchParams.get('days'))
      if (Number.isFinite(raw) && raw > 0) return Math.min(maxHistoryDays, Math.max(1, Math.round(raw)))
    } catch {
      // 参数坏掉时用默认值。
    }
    return fallback
  }

  function openRevisionStream(req, res) {
    res.statusCode = OK
    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    res.setHeader('cache-control', 'no-store, no-cache, must-revalidate')
    res.setHeader('connection', 'keep-alive')
    res.setHeader('x-accel-buffering', 'no')
    if (typeof res.flushHeaders === 'function') res.flushHeaders()

    let closed = false
    let unsubscribe = () => {}
    const cleanup = () => {
      if (closed) return
      closed = true
      unsubscribe()
      streams.delete(closeStream)
      try {
        if (!res.writableEnded) res.end()
      } catch {
        // The client may already have dropped the connection.
      }
    }
    const closeStream = () => cleanup()
    const send = (payload) => {
      if (closed || res.writableEnded) return
      try {
        res.write(`event: revision\ndata: ${JSON.stringify(payload)}\n\n`)
      } catch {
        cleanup()
      }
    }

    streams.add(closeStream)
    unsubscribe = hub.subscribe(send)
    if (typeof req.on === 'function') req.on('close', cleanup)
    if (typeof res.on === 'function') {
      res.on('close', cleanup)
      res.on('error', cleanup)
    }
    // EventSource retries on its own; the snapshot carries the current signal so
    // a reconnect that missed a transition still refreshes the two consumers.
    send(revisionSnapshot())
  }

  function closeStreams() {
    for (const close of [...streams]) close()
  }

  function registerAll() {
    registerSecureRoute(ctx, {
      path: '/dsh-token-usage/today',
      handler: (_req, res) => sendJson(res, OK, snapshotToday()),
    }, 'token-usage:today')

    registerSecureRoute(ctx, {
      path: '/dsh-token-usage/history',
      handler: (req, res) => sendJson(res, OK, snapshotHistory(requestedDays(req, 30, '/dsh-token-usage/history'))),
    }, 'token-usage:history')

    registerSecureRoute(ctx, {
      path: '/dsh-token-usage/sources',
      handler: (req, res) => sendJson(res, OK, snapshotSources(requestedDays(req, 30, '/dsh-token-usage/sources'))),
    }, 'token-usage:sources')

    registerSecureRoute(ctx, {
      path: '/dsh-token-usage/revision',
      handler: (_req, res) => sendJson(res, OK, revisionSnapshot()),
    }, 'token-usage:revision')

    registerSecureRoute(ctx, {
      path: EVENTS_PATH,
      handler: (req, res) => {
        if (req.method && req.method !== 'GET') {
          sendFailure(res, 405, 'method-not-allowed', 'Method not allowed.')
          return
        }
        openRevisionStream(req, res)
      },
    }, 'token-usage:events')

    registerSecureRoute(ctx, {
      path: RETRY_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendFailure(res, 405, 'method-not-allowed', 'Method not allowed.')
          return
        }
        if (!scanner) {
          sendFailure(res, 503, 'scan-unavailable', 'Scan controller is unavailable.')
          return
        }
        await scanner.requestRetry()
        sendJson(res, OK, { ok: true, ...revisionSnapshot() })
      },
    }, 'token-usage:retry')

    registerSecureRoute(ctx, {
      path: REBUILD_PATH,
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendFailure(res, 405, 'method-not-allowed', 'Method not allowed.')
          return
        }
        if (!scanner) {
          sendFailure(res, 503, 'scan-unavailable', 'Scan controller is unavailable.')
          return
        }
        await scanner.requestRebuild()
        sendJson(res, OK, { ok: true, ...revisionSnapshot() })
      },
    }, 'token-usage:rebuild')

    registerSecureRoute(ctx, {
      path: '/dsh-token-usage/audit',
      handler: async (req, res) => {
        const body = snapshotAudit()
        try {
          const url = new URL(req.url || '/dsh-token-usage/audit', 'http://localhost')
          if (url.searchParams.get('verify') === '1') body.verify = await verifyAudit()
        } catch {
          // 逐 Session 的失败已经写在 verify 行里。
        }
        sendJson(res, OK, body)
      },
    }, 'token-usage:audit')

    registerSecureRoute(ctx, {
      path: '/dsh-token-usage/client-error',
      handler: clientError,
    }, 'token-usage:client-error')
  }

  return {
    registerAll,
    snapshotToday,
    snapshotHistory,
    snapshotSources,
    snapshotAudit,
    verifyAudit,
    revisionSnapshot,
    closeStreams,
    hub,
  }
}
