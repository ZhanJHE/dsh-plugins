/**
 * 纯折叠：已解码的 SessionEvent → 按接入点 + 模型的统计。
 *
 * 本模块不持有 Session 对象，不调用 eventAt / snapshotEvents / ownEvents。
 * 冷读由调用方通过 sessionPersistence.open(id,'read') 取得事件后传入；
 * 热路径由 sessionProjections 的纯同步 apply 调用同一套口径。
 */
export const SEP = '\t'
export const UNKNOWN_SOURCE = 'unknown'
export const UNKNOWN_MODEL = 'unknown'
// Must not collide with @deepseek-ai/dsh-token-meter's `tokenUsage` projection:
// sessionProjections refuses to share one key at two stateVersions.
export const PROJECTION_KEY = 'localTokenUsage'
export const PROJECTION_VERSION = 1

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

function sumsFor(days, key) {
  let sums = days.get(key)
  if (!sums) {
    sums = emptySums()
    days.set(key, sums)
  }
  return sums
}

function addUsage(sums, usage) {
  sums.m += toCount(usage.inputTokens)
  sums.h += toCount(usage.cacheReadTokens)
  sums.o += toCount(usage.outputTokens)
  sums.cw += toCount(usage.cacheWriteTokens)
  sums.n += 1
}

/** 把一个已解码事件折进 Map 形式的 day 桶；返回本次是否计入了 usage。 */
export function foldEvent(days, surface, event, countUsage, endpointKeyOf = provider => provider) {
  let counted = false
  if (countUsage && event && event.type === 'assistant/message' && event.data && event.data.usage) {
    const key = `${dayKeyOf(event.time)}${SEP}${endpointKeyOf(providerOfEvent(event))}${SEP}${modelOfEvent(event)}`
    const sums = sumsFor(days, key)
    addUsage(sums, event.data.usage)
    sums.ic += surface.chars
    sums.oc += charsOfEvent(event)
    counted = true
  }
  if (event && SURFACE_TYPES.has(event.type)) applySurfaceNode(surface, event)
  return counted
}

/** 冷读专用：事件数组 → day 桶、surface 与 usage 计数。 */
export function foldEvents(events, options = {}) {
  const usageFromSeq = Number(options.usageFromSeq) || 0
  const endpointKeyOf = options.endpointKeyOf || (provider => provider)
  const days = new Map()
  const surface = { nodes: [], chars: 0 }
  let assistantMessages = 0
  let noUsageMessages = 0
  for (const event of events) {
    if (event && event.type === 'assistant/message') {
      assistantMessages += 1
      if (!event.data || !event.data.usage) noUsageMessages += 1
    }
    foldEvent(days, surface, event, Number(event.seq) >= usageFromSeq, endpointKeyOf)
  }
  return { days, surface, assistantMessages, noUsageMessages }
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

/** wire.view 的引用缓存：同一 state 引用返回同一 view，抑制重复发布。 */
const viewCache = new WeakMap()

function viewOf(state) {
  const cached = viewCache.get(state)
  if (cached) return cached
  const totals = emptySums()
  const endpoints = new Map()
  for (const [, sums] of entriesOf(state.days)) {
    addSums(totals, sums)
    let row = endpoints.get(sums.endpoint)
    if (!row) {
      row = { tokens: 0, requests: 0 }
      endpoints.set(sums.endpoint, row)
    }
    row.tokens += sums.m + sums.h + sums.o
    row.requests += sums.n
  }
  const view = {
    requests: totals.n,
    tokens: totals.m + totals.h + totals.o,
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

/**
 * 注册用投影定义：apply 纯同步，无关事件原样返回 state 引用。
 * endpointKeyOf 在注册时注入，因此 apply 内不做任何服务调用或 I/O。
 */
export function createTokenUsageProjection(endpointKeyOf = provider => provider) {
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
      }
    },
    apply: (state, event) => {
      if (!event || typeof event !== 'object') return state
      const relevant = SURFACE_TYPES.has(event.type) || event.type === 'assistant/message'
      if (!relevant) return state

      let next = state
      if (event.type === 'assistant/message') {
        next = {
          ...next,
          assistantMessages: next.assistantMessages + 1,
          noUsageMessages: next.noUsageMessages + (event.data && event.data.usage ? 0 : 1),
        }
        if (event.data && event.data.usage && Number(event.seq) >= next.inherited) {
          const key = `${dayKeyOf(event.time)}${SEP}${endpointKeyOf(providerOfEvent(event))}${SEP}${modelOfEvent(event)}`
          const previous = Object.hasOwn(next.days, key) ? next.days[key] : emptySums()
          const sums = { ...previous }
          addUsage(sums, event.data.usage)
          // 字符数取本事件进入 surface 之前的上下文，和冷读口径一致。
          sums.ic += state.surface.chars
          sums.oc += charsOfEvent(event)
          next = { ...next, days: { ...next.days, [key]: sums } }
        }
      }
      if (SURFACE_TYPES.has(event.type)) {
        next = { ...next, surface: surfaceAfter(next.surface, event) }
      }
      return next
    },
    wire: { viewSchema, view: viewOf, summary: false },
  }
}
