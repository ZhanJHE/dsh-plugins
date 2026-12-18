/**
 * 纯折叠：已解码的 SessionEvent → 按接入点 + 模型的统计。
 *
 * 本模块不持有 Session 对象，不调用 eventAt / snapshotEvents / ownEvents。
 * 冷读由调用方通过 sessionPersistence.open(id,'read') 取得事件后传入；
 * 热路径由 sessionProjections 的纯同步 apply 调用同一套口径。
 *
 * 口径与官方 @deepseek-ai/dsh-token-meter 的 tokenUsage 投影对齐：
 * - assistant/message 的 data.usage 与 assistant/attempt 的最后一个 usage chunk 都计；
 * - llm/retry-started 关闭同一 (turn, step) 的替换槽，失败尝试与重试分别计；
 * - cacheWriteTokens 计入总数。
 */
export const SEP = '\t'
export const UNKNOWN_SOURCE = 'unknown'
export const UNKNOWN_MODEL = 'unknown'
// Must not collide with @deepseek-ai/dsh-token-meter's `tokenUsage` projection:
// sessionProjections refuses to share one key at two stateVersions.
export const PROJECTION_KEY = 'localTokenUsage'
// v2: retry slots + cacheWriteTokens changed the fold semantics.
export const PROJECTION_VERSION = 2
export const RETRY_EVENT = 'llm/retry-started'

export const SURFACE_TYPES = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

function textOf(value) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function pad2(value) {
  return value < 10 ? `0${value}` : String(value)
}

export function dayKeyOf(ms) {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function dayKeyShift(key, delta) {
  const [year, month, day] = String(key).split('-').map(Number)
  return dayKeyOf(new Date(year, month - 1, day + delta).getTime())
}

export function dayKeyList(endKey, count) {
  const keys = []
  let key = endKey
  for (let index = 0; index < count; index += 1) {
    keys.push(key)
    key = dayKeyShift(key, -1)
  }
  return keys.reverse()
}

export function splitBucket(key) {
  const first = String(key).indexOf(SEP)
  if (first < 0) return { day: key, endpoint: key, model: UNKNOWN_MODEL }
  const day = key.slice(0, first)
  const rest = key.slice(first + 1)
  const second = rest.indexOf(SEP)
  if (second < 0) return { day, endpoint: rest, model: UNKNOWN_MODEL }
  return { day, endpoint: rest.slice(0, second), model: rest.slice(second + 1) }
}

/** Map（冷读）和普通对象（投影状态、缓存）统一的 day 桶遍历。 */
export function entriesOf(days) {
  if (!days) return []
  if (days instanceof Map) return days.entries()
  return Object.entries(days)
}

export function toCount(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function emptySums() {
  return { m: 0, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 0 }
}

export function addSums(target, source) {
  target.m += source.m
  target.h += source.h
  target.o += source.o
  target.cw += source.cw
  target.ic += source.ic
  target.oc += source.oc
  target.n += source.n
  return target
}

export function totalOf(sums) {
  return sums.m + sums.h + sums.o + sums.cw
}

export function providerOfEvent(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return UNKNOWN_SOURCE
  const message = data.message && typeof data.message === 'object' ? data.message : null
  const source = message && message.source && typeof message.source === 'object' ? message.source : null
  if (!source) return UNKNOWN_SOURCE
  const replay = source.replayState && source.replayState.response
  return textOf(source.provider) || textOf(replay && replay.provider) || UNKNOWN_SOURCE
}

export function modelOfEvent(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return UNKNOWN_MODEL
  const message = data.message && typeof data.message === 'object' ? data.message : null
  const source = message && message.source && typeof message.source === 'object' ? message.source : null
  if (!source) return UNKNOWN_MODEL
  const replay = source.replayState && source.replayState.response
  return textOf(source.model) || textOf(replay && replay.model)
    || textOf(replay && replay.responseModel) || UNKNOWN_MODEL
}

function charsOfBlocks(blocks) {
  if (!Array.isArray(blocks)) return 0
  let total = 0
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    if (typeof block.text === 'string') total += block.text.length
    else if (typeof block.arguments === 'string') total += block.arguments.length
  }
  return total
}

export function charsOfEvent(event) {
  if (!event || !event.data || typeof event.data !== 'object') return 0
  const message = Array.isArray(event.data.content) ? event.data : event.data.message
  if (!message || typeof message !== 'object') return 0
  return charsOfBlocks(message.content)
}

/** 纯版本：返回新的 surface，不修改入参。 */
export function surfaceAfter(surface, event) {
  const chars = charsOfEvent(event)
  const op = event.surfaceOp
  if (op && typeof op === 'object' && op.op === 'replace') {
    const kept = []
    let total = 0
    for (const node of surface.nodes) {
      if (node.seq < op.startSeq || node.seq > op.endSeq) {
        kept.push(node)
        total += node.chars
      }
    }
    kept.push({ seq: event.seq, chars })
    return { nodes: kept, chars: total + chars }
  }
  return { nodes: [...surface.nodes, { seq: event.seq, chars }], chars: surface.chars + chars }
}

export function applySurfaceNode(surface, event) {
  const next = surfaceAfter(surface, event)
  surface.nodes = next.nodes
  surface.chars = next.chars
}

/**
 * 官方 usageOf 的等价实现：assistant/message 优先用 data.usage；
 * assistant/attempt 从 data.stream 里倒序找最后一个 type='usage' 的原始 chunk。
 */
export function usageOfEvent(event) {
  if (!event || typeof event !== 'object') return undefined
  if (event.type === 'assistant/message' && event.data && event.data.usage !== undefined) {
    return event.data.usage
  }
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return undefined
  const stream = event.data && Array.isArray(event.data.stream) ? event.data.stream : undefined
  if (!stream) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record && record.type === 'chunk' && record.chunk && record.chunk.type === 'usage') {
      return record.chunk.usage
    }
  }
  return undefined
}

function bucketsOf(usage) {
  return {
    m: toCount(usage.inputTokens),
    h: toCount(usage.cacheReadTokens),
    o: toCount(usage.outputTokens),
    cw: toCount(usage.cacheWriteTokens),
  }
}

function sameBuckets(left, right) {
  return left.m === right.m && left.h === right.h
    && left.o === right.o && left.cw === right.cw
}

function adjust(sums, buckets, sign, ic, oc) {
  sums.m += sign * buckets.m
  sums.h += sign * buckets.h
  sums.o += sign * buckets.o
  sums.cw += sign * buckets.cw
  sums.n += sign
  if (ic !== undefined) {
    sums.ic += sign * ic
    sums.oc += sign * oc
  }
  return sums
}

function keyOfEvent(event, endpointKeyOf) {
  return `${dayKeyOf(event.time)}${SEP}${endpointKeyOf(providerOfEvent(event))}${SEP}${modelOfEvent(event)}`
}

function sumsFor(days, key) {
  let sums = days.get(key)
  if (!sums) {
    sums = emptySums()
    days.set(key, sums)
  }
  return sums
}

/**
 * 把一个已解码事件折进 Map 形式的 day 桶，返回本次是否计入 usage 以及新的替换槽。
 * last 为同一 (turn, step) 的上一份 usage；llm/retry-started 会关闭它。
 */
export function foldEvent(days, surface, event, countUsage, endpointKeyOf = provider => provider, last = null) {
  let counted = false
  let nextLast = last
  if (countUsage && event) {
    if (event.type === RETRY_EVENT && nextLast
      && nextLast.turn === event.data?.turn && nextLast.step === event.data?.step) {
      nextLast = null
    }
    const usage = usageOfEvent(event)
    if (usage) {
      const buckets = bucketsOf(usage)
      const turn = event.data && event.data.turn
      const step = event.data && event.data.step
      const sameSlot = nextLast && nextLast.turn === turn && nextLast.step === step
      if (!(sameSlot && sameBuckets(nextLast.buckets, buckets))) {
        if (sameSlot) {
          adjust(sumsFor(days, nextLast.key), nextLast.buckets, -1, nextLast.ic, nextLast.oc)
        }
        const key = keyOfEvent(event, endpointKeyOf)
        const ic = surface.chars
        const oc = charsOfEvent(event)
        adjust(sumsFor(days, key), buckets, 1, ic, oc)
        nextLast = { turn, step, buckets, key, ic, oc }
        counted = true
      }
    }
  }
  if (event && SURFACE_TYPES.has(event.type)) applySurfaceNode(surface, event)
  return { counted, last: nextLast }
}

/** 冷读专用：事件数组 → day 桶、surface、usage 计数与继承边界。 */
export function foldEvents(events, options = {}) {
  const usageFromSeq = Number(options.usageFromSeq) || 0
  const endpointKeyOf = options.endpointKeyOf || (provider => provider)
  const days = new Map()
  const surface = { nodes: [], chars: 0 }
  let assistantMessages = 0
  let noUsageMessages = 0
  let last = null
  for (const event of events) {
    if (event && event.type === 'assistant/message') {
      assistantMessages += 1
      if (!usageOfEvent(event)) noUsageMessages += 1
    }
    const result = foldEvent(days, surface, event, Number(event.seq) >= usageFromSeq, endpointKeyOf, last)
    last = result.last
  }
  return { days, surface, assistantMessages, noUsageMessages, last, inherited: usageFromSeq }
}

/**
 * sessionProjections 的 wire.parse 只需同步的 { parse(value) }。
 * 插件目录无法 import zod / schemastery，这里给出最小兼容实现；
 * 视图和状态都由本模块自己构造，parse 做结构校验后原样返回。
 */
function plainSchema(validate) {
  return { parse(value) { validate(value); return value } }
}

const stateSchema = plainSchema((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid tokenUsage state')
})
const viewSchema = plainSchema((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid tokenUsage view')
})

/**
 * 注册用投影定义：apply 纯同步，无关事件原样返回 state 引用。
 * endpointKeyOf 在注册时注入，因此 apply 内不做任何服务调用或 I/O。
 */
export function createTokenUsageProjection(endpointKeyOf = provider => provider) {
  /**
   * wire.view 的引用缓存：同一 state 引用返回同一 view，抑制重复发布。
   * 缓存随这次投影实例创建与释放，不跨插件卸载存活。
   */
  const viewCache = new WeakMap()
  function viewOf(state) {
    const cached = viewCache.get(state)
    if (cached) return cached
    const totals = emptySums()
    const endpoints = new Map()
    for (const [key, sums] of entriesOf(state.days)) {
      addSums(totals, sums)
      const endpoint = splitBucket(key).endpoint
      let row = endpoints.get(endpoint)
      if (!row) {
        row = { tokens: 0, requests: 0 }
        endpoints.set(endpoint, row)
      }
      row.tokens += totalOf(sums)
      row.requests += sums.n
    }
    const view = {
      requests: totals.n,
      tokens: totalOf(totals),
      inputMiss: totals.m,
      inputHit: totals.h,
      output: totals.o,
      cacheWrite: totals.cw,
      inputChars: totals.ic,
      outputChars: totals.oc,
      assistantMessages: state.assistantMessages,
      assistantMessagesWithoutUsage: state.noUsageMessages,
      endpoints: [...endpoints.entries()]
        .map(([key, row]) => ({ key, tokens: row.tokens, requests: row.requests }))
        .sort((left, right) => right.tokens - left.tokens),
    }
    viewCache.set(state, view)
    return view
  }

  return {
    key: PROJECTION_KEY,
    stateVersion: PROJECTION_VERSION,
    stateSchema,
    init: (_header, inheritedEventCount) => {
      const inherited = Number(inheritedEventCount)
      return {
        inherited: Number.isFinite(inherited) && inherited > 0 ? inherited : 0,
        days: {},
        surface: { nodes: [], chars: 0 },
        assistantMessages: 0,
        noUsageMessages: 0,
        last: null,
      }
    },
    apply: (state, event) => {
      if (!event || typeof event !== 'object') return state
      const type = event.type
      const relevant = SURFACE_TYPES.has(type) || type === 'assistant/message'
        || type === 'assistant/attempt' || type === RETRY_EVENT
      if (!relevant) return state

      if (type === RETRY_EVENT && state.last
        && state.last.turn === event.data?.turn && state.last.step === event.data?.step) {
        return { ...state, last: null }
      }

      let next = state
      if (type === 'assistant/message') {
        const usage = usageOfEvent(event)
        next = {
          ...next,
          assistantMessages: next.assistantMessages + 1,
          noUsageMessages: next.noUsageMessages + (usage ? 0 : 1),
        }
      }

      const usage = usageOfEvent(event)
      let last = next.last
      let days = next.days
      if (usage && Number(event.seq) >= next.inherited) {
        const buckets = bucketsOf(usage)
        const turn = event.data && event.data.turn
        const step = event.data && event.data.step
        const sameSlot = last && last.turn === turn && last.step === step
        if (!(sameSlot && sameBuckets(last.buckets, buckets))) {
          days = { ...days }
          if (sameSlot) {
            const previous = days[last.key] ? { ...days[last.key] } : emptySums()
            days[last.key] = adjust(previous, last.buckets, -1, last.ic, last.oc)
          }
          const key = keyOfEvent(event, endpointKeyOf)
          const target = days[key] ? { ...days[key] } : emptySums()
          days[key] = adjust(target, buckets, 1, state.surface.chars, charsOfEvent(event))
          last = { turn, step, buckets, key, ic: state.surface.chars, oc: charsOfEvent(event) }
        }
      }
      if (days !== next.days || last !== next.last) next = { ...next, days, last }

      if (SURFACE_TYPES.has(type)) {
        next = { ...next, surface: surfaceAfter(next.surface, event) }
      }
      return next
    },
    wire: { viewSchema, view: viewOf, summary: false },
  }
}
