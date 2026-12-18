/**
 * 所有 Web 路由集中在此：统一走 shared/http.js 的安全包装。
 * 错误不回传 error.message，客户端异常日志在写入前剥离换行并限频限量。
 */
import { registerSecureRoute, sendJson } from '../../shared/http.js'
import {
  SEP,
  addSums,
  dayKeyList,
  dayKeyOf,
  emptySums,
  entriesOf,
  foldEvents,
  splitBucket,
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

const OK = 200

export function createRoutes(ctx, options = {}) {
  const state = options.state
  const endpoints = options.endpoints
  const sessionQuery = options.sessionQuery
  const maxHistoryDays = Number(options.maxHistoryDays) || 400
  const clientError = createClientErrorHandler(options)

  function snapshotToday() {
    const day = dayKeyOf(Date.now())
    const totals = emptySums()
    const perSource = new Map()
    const perModel = new Map()
    let contributing = 0
    for (const entry of state.sessions.values()) {
      let contributed = false
      for (const [bucket, sums] of entriesOf(entry.days)) {
        if (splitBucket(bucket).day !== day) continue
        addSums(totals, sums)
        let sourceSums = perSource.get(splitBucket(bucket).endpoint)
        if (!sourceSums) {
          sourceSums = emptySums()
          perSource.set(splitBucket(bucket).endpoint, sourceSums)
        }
        addSums(sourceSums, sums)
        const model = splitBucket(bucket).model
        let modelSums = perModel.get(model)
        if (!modelSums) {
          modelSums = emptySums()
          perModel.set(model, modelSums)
        }
        addSums(modelSums, sums)
        if (sums.m || sums.h || sums.o || sums.cw) contributed = true
      }
      if (contributed) contributing += 1
    }
    const total = totalOf(totals)
    const chars = totals.ic + totals.oc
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
      scan: state.scan,
    }
  }

  function windowKeys(count) {
    const keys = dayKeyList(dayKeyOf(Date.now()), count)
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
    }
  }

  function snapshotSources(count) {
    const { keys, index } = windowKeys(count)
    const points = keys.map(emptyPoint)
    const totals = { inputMiss: 0, inputHit: 0, output: 0, cacheWrite: 0, total: 0, inputChars: 0, outputChars: 0, requests: 0 }
    const perSource = new Map()
    const perModel = new Map()
    for (const entry of state.sessions.values()) {
      for (const [bucket, sums] of entriesOf(entry.days)) {
        const parts = splitBucket(bucket)
        const position = index.get(parts.day)
        if (position === undefined) continue
        let source = perSource.get(parts.endpoint)
        if (!source) {
          source = emptyAggregate(keys)
          source.models = new Map()
          perSource.set(parts.endpoint, source)
        }
        addToAggregate(source, parts.day, position, sums)
        let model = source.models.get(parts.model)
        if (!model) {
          model = emptyAggregate(keys)
          source.models.set(parts.model, model)
        }
        addToAggregate(model, parts.day, position, sums)
        let global = perModel.get(parts.model)
        if (!global) {
          global = emptyAggregate(keys)
          perModel.set(parts.model, global)
        }
        addToAggregate(global, parts.day, position, sums)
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
      if (!tokens) continue
      rows.push({
        id,
        tokens,
        requests,
        chars,
        first,
        last,
        tokensPerRequest: requests > 0 ? Math.round(tokens / requests) : 0,
        tokensPerChar: chars > 0 ? Number((tokens / chars).toFixed(3)) : 0,
      })
    }
    rows.sort((left, right) => right.tokens - left.tokens)
    return {
      scan: state.scan,
      sessions: rows.length,
      totalTokens: rows.reduce((sum, row) => sum + row.tokens, 0),
      totalRequests: rows.reduce((sum, row) => sum + row.requests, 0),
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
      if (tokens > 0) rows.push({ id, tokens, requests })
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
      handler: (_req, res) => sendJson(res, OK, {
        updatedAt: state.updatedAt,
        scanning: state.scanning,
        remapNeeded: state.remapNeeded,
      }),
    }, 'token-usage:revision')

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
  }
}
