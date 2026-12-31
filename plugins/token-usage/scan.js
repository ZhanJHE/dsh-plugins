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
// v4: unattributed attempt counts are dated per local day so every query
// window can be answered without attributing legacy scalars to today. v2
// persisted projection states lack the source tracker; v3 lacks dated
// unattributed buckets; both must be rebuilt.
export const PROJECTION_VERSION = 4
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

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u

export function isDayKey(value) {
  return typeof value === 'string' && DAY_KEY_PATTERN.test(value)
}

/** A durable event contributes to a day only when its own time is reliable. */
export function dayKeyOfEvent(event) {
  const raw = event && event.time
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  const ms = Number(raw)
  if (!Number.isFinite(ms)) return null
  const key = dayKeyOf(ms)
  return isDayKey(key) ? key : null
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

/** Source fields carried by an event's own message, if any. */
export function eventSource(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return {}
  const message = data.message && typeof data.message === 'object' ? data.message : null
  const source = message && message.source && typeof message.source === 'object' ? message.source : null
  if (!source) return {}
  const replay = source.replayState && source.replayState.response
  return {
    provider: textOf(source.provider) || textOf(replay && replay.provider),
    model: textOf(source.model) || textOf(replay && replay.model)
      || textOf(replay && replay.responseModel),
  }
}

export function providerOfEvent(event) {
  return eventSource(event).provider || UNKNOWN_SOURCE
}

export function modelOfEvent(event) {
  return eventSource(event).model || UNKNOWN_MODEL
}

function normalizedSource(provider, model) {
  const nextProvider = textOf(provider)
  const nextModel = textOf(model)
  if (nextProvider === undefined && nextModel === undefined) return null
  return {
    ...(nextProvider === undefined ? {} : { provider: nextProvider }),
    ...(nextModel === undefined ? {} : { model: nextModel }),
  }
}

function slotOf(event) {
  const data = event && event.data
  return `${data?.turn ?? ''}\u0000${data?.step ?? ''}`
}

function createAttribution() {
  return {
    active: null,
    lastMessage: null,
    pending: [],
    nextPendingId: 1,
    unattributedAttempts: 0,
    unattributedDays: {},
    unattributedUndated: 0,
  }
}

function cleanUnattributedDays(raw) {
  const days = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return days
  for (const [day, rawCount] of Object.entries(raw)) {
    if (!isDayKey(day)) continue
    const count = Number(rawCount)
    if (!Number.isFinite(count) || count <= 0) continue
    days[day] = Math.floor(count)
  }
  return days
}

/**
 * Keep the scalar (diagnostics) and dated buckets in lockstep. An attempt
 * without a reliable event time is never folded into a made-up day; it is
 * counted separately as undated.
 */
function addUnattributed(attr, time, delta) {
  const key = dayKeyOfEvent({ time })
  if (key) {
    const next = (attr.unattributedDays[key] || 0) + delta
    if (next > 0) attr.unattributedDays[key] = next
    else delete attr.unattributedDays[key]
  } else {
    attr.unattributedUndated = Math.max(0, (attr.unattributedUndated || 0) + delta)
  }
}

function sameSource(left, right) {
  return Boolean(left && right && left.provider === right.provider && left.model === right.model)
}

/** Evidence that can establish the request source, without per-request guesses. */
function updateAttributionEvidence(attr, event) {
  const type = event && event.type
  if (type === 'request/header') {
    const config = event.data?.header?.config
    const source = normalizedSource(config?.provider, config?.model)
    if (source && !sameSource(attr.active, source)) attr.active = source
    return
  }
  if (type === 'model/selection') {
    const source = normalizedSource(event.data?.provider, event.data?.model)
    if (source && !sameSource(attr.active, source)) attr.active = source
    return
  }
  if (type === 'assistant/message') {
    const source = normalizedSource(eventSource(event).provider, eventSource(event).model)
    if (!source) return
    attr.lastMessage = { slot: slotOf(event), ...source }
  }
}

function resolvedUsageSource(attr, event) {
  const own = normalizedSource(eventSource(event).provider, eventSource(event).model)
  if (own && own.provider && own.model) return own
  const slot = slotOf(event)
  const fromMessage = attr.lastMessage && attr.lastMessage.slot === slot
    ? normalizedSource(attr.lastMessage.provider, attr.lastMessage.model)
    : null
  const active = normalizedSource(attr.active?.provider, attr.active?.model)
  // A message from this same turn/step is the closest durable evidence;
  // otherwise the latest request header / model selection is the active
  // request source. Partial evidence is filled field by field.
  return {
    ...(active || {}),
    ...(fromMessage || {}),
    ...(own || {}),
  }
}

function sourceKey(event, source, endpointKeyOf) {
  const provider = source.provider || UNKNOWN_SOURCE
  const model = source.model || UNKNOWN_MODEL
  return `${dayKeyOf(event.time)}${SEP}${endpointKeyOf(provider)}${SEP}${model}`
}

function isCompleteSource(source) {
  return Boolean(source && source.provider && source.model)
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

function sumsFor(days, key) {
  let sums = days.get(key)
  if (!sums) {
    sums = emptySums()
    days.set(key, sums)
  }
  return sums
}

function cloneAttribution(attr) {
  const source = attr || createAttribution()
  return {
    active: source.active ? { ...source.active } : null,
    lastMessage: source.lastMessage ? { ...source.lastMessage } : null,
    pending: (source.pending || []).map(record => ({ ...record, buckets: { ...record.buckets } })),
    nextPendingId: source.nextPendingId || 1,
    unattributedAttempts: source.unattributedAttempts || 0,
    unattributedDays: cleanUnattributedDays(source.unattributedDays),
    unattributedUndated: Math.max(0, Number(source.unattributedUndated) || 0),
  }
}

function removePending(attr, id) {
  const index = attr.pending.findIndex(record => record.id === id)
  if (index < 0) return
  const [record] = attr.pending.splice(index, 1)
  attr.unattributedAttempts = Math.max(0, attr.unattributedAttempts - 1)
  addUnattributed(attr, record.time, -1)
}

function subtractFrom(days, key, buckets, ic, oc) {
  const sums = sumsFor(days, key)
  adjust(sums, buckets, -1, ic, oc)
  if (totalOf(sums) === 0 && sums.n === 0 && sums.ic === 0 && sums.oc === 0) days.delete(key)
}

/**
 * A failed attempt may arrive before the final assistant/message carrying the
 * real source for the same (turn, step). When such a message appears, move
 * only the attempts that had no evidence of their own to the newly known
 * provider/model. Buckets already backed by a request header or selection are
 * left untouched.
 */
function reattributePending(days, attr, evidence, slot, endpointKeyOf, excludeId) {
  for (let index = 0; index < attr.pending.length; index += 1) {
    const record = attr.pending[index]
    if (record.slot !== slot || record.id === excludeId) continue
    const provider = record.provider || evidence.provider
    const model = record.model || evidence.model
    if (provider === record.provider && model === record.model) continue
    const nextKey = sourceKey({ time: record.time }, { provider, model }, endpointKeyOf)
    if (nextKey !== record.key) {
      subtractFrom(days, record.key, record.buckets, record.ic, record.oc)
      adjust(sumsFor(days, nextKey), record.buckets, 1, record.ic, record.oc)
    }
    if (provider && model) {
      const [removed] = attr.pending.splice(index, 1)
      index -= 1
      attr.unattributedAttempts = Math.max(0, attr.unattributedAttempts - 1)
      addUnattributed(attr, removed.time, -1)
    } else {
      attr.pending[index] = { ...record, provider, model, key: nextKey }
    }
  }
}

/**
 * Shared mutable step used by both folds. `days` is always a Map here;
 * the projection converts its plain object to a Map for this call and back.
 * Surfaces are advanced by callers after usage is measured at call time.
 */
function applyMutableUsage(days, surface, event, countUsage, endpointKeyOf, last, attr) {
  let counted = false
  let nextLast = last
  if (!event) return { counted, last: nextLast }
  updateAttributionEvidence(attr, event)
  if (countUsage && event.type === RETRY_EVENT && nextLast
    && nextLast.turn === event.data?.turn && nextLast.step === event.data?.step) {
    nextLast = null
  }
  if (event.type === 'assistant/message') {
    const evidence = normalizedSource(eventSource(event).provider, eventSource(event).model)
    if (evidence) {
      reattributePending(days, attr, evidence, slotOf(event), endpointKeyOf, nextLast?.pendingId)
    }
  }
  const usage = usageOfEvent(event)
  if (!countUsage || !usage) return { counted, last: nextLast }

  const buckets = bucketsOf(usage)
  const turn = event.data && event.data.turn
  const step = event.data && event.data.step
  const source = resolvedUsageSource(attr, event)
  const key = sourceKey(event, source, endpointKeyOf)
  const sameSlot = nextLast && nextLast.turn === turn && nextLast.step === step
  if (!(sameSlot && sameBuckets(nextLast.buckets, buckets) && nextLast.key === key)) {
    if (sameSlot) {
      subtractFrom(days, nextLast.key, nextLast.buckets, nextLast.ic, nextLast.oc)
      if (nextLast.pendingId !== undefined) removePending(attr, nextLast.pendingId)
    }
    const ic = surface.chars
    const oc = charsOfEvent(event)
    adjust(sumsFor(days, key), buckets, 1, ic, oc)
    nextLast = { turn, step, buckets, key, ic, oc }
    if (!isCompleteSource(source)) {
      const record = {
        id: attr.nextPendingId,
        slot: slotOf(event),
        turn,
        step,
        time: event.time,
        key,
        buckets: { ...buckets },
        ic,
        oc,
        provider: source.provider,
        model: source.model,
      }
      attr.nextPendingId += 1
      attr.pending.push(record)
      attr.unattributedAttempts += 1
      addUnattributed(attr, event.time, 1)
      nextLast.pendingId = record.id
    }
    counted = true
  }
  return { counted, last: nextLast }
}

/**
 * 把一个已解码事件折进 Map 形式的 day 桶，返回本次是否计入 usage 以及新的替换槽。
 * last 为同一 (turn, step) 的上一份 usage；llm/retry-started 会关闭它。
 * 独立调用只做单事件折叠；跨事件的来源跟踪由 foldEvents / 投影持有。
 */
export function foldEvent(days, surface, event, countUsage, endpointKeyOf = provider => provider, last = null) {
  const attr = createAttribution()
  const result = applyMutableUsage(days, surface, event, countUsage, endpointKeyOf, last, attr)
  if (event && SURFACE_TYPES.has(event.type)) applySurfaceNode(surface, event)
  return { counted: result.counted, last: result.last, unattributedAttempts: attr.unattributedAttempts }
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
  const attr = createAttribution()
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue
    if (event && event.type === 'assistant/message') {
      assistantMessages += 1
      if (!usageOfEvent(event)) noUsageMessages += 1
    }
    const result = applyMutableUsage(days, surface, event, Number(event.seq) >= usageFromSeq, endpointKeyOf, last, attr)
    last = result.last
    if (event && SURFACE_TYPES.has(event.type)) applySurfaceNode(surface, event)
  }
  return {
    days,
    surface,
    assistantMessages,
    noUsageMessages,
    last,
    inherited: usageFromSeq,
    unattributedAttempts: attr.unattributedAttempts,
    unattributedDays: { ...attr.unattributedDays },
    unattributedUndated: attr.unattributedUndated || 0,
  }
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
  if (value.unattributedDays !== undefined
    && (!value.unattributedDays || typeof value.unattributedDays !== 'object' || Array.isArray(value.unattributedDays))) {
    throw new Error('invalid tokenUsage unattributed days')
  }
  for (const [day, count] of Object.entries(value.unattributedDays || {})) {
    if (!isDayKey(day) || !Number.isFinite(Number(count)) || Number(count) < 0) {
      throw new Error('invalid tokenUsage unattributed day bucket')
    }
  }
  if (value.unattributedAttempts !== undefined
    && (!Number.isFinite(Number(value.unattributedAttempts)) || Number(value.unattributedAttempts) < 0)) {
    throw new Error('invalid tokenUsage unattributed count')
  }
  if (value.unattributedUndated !== undefined
    && (!Number.isFinite(Number(value.unattributedUndated)) || Number(value.unattributedUndated) < 0)) {
    throw new Error('invalid tokenUsage undated unattributed count')
  }
})
const viewSchema = plainSchema((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid tokenUsage view')
})

/**
 * 注册用投影定义：apply 纯同步，无关事件原样返回 state 引用。
 * endpointKeyOf 在注册时注入，因此 apply 内不做任何服务调用或 I/O。
 */
export function createTokenUsageProjection(endpointKeyOf = provider => provider, stateVersion = PROJECTION_VERSION) {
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
      unattributedAttempts: state.unattributedAttempts || 0,
      unattributedDays: cleanUnattributedDays(state.unattributedDays),
      unattributedUndated: Math.max(0, Number(state.unattributedUndated) || 0),
      endpoints: [...endpoints.entries()]
        .map(([key, row]) => ({ key, tokens: row.tokens, requests: row.requests }))
        .sort((left, right) => right.tokens - left.tokens),
    }
    viewCache.set(state, view)
    return view
  }

  return {
    key: PROJECTION_KEY,
    stateVersion,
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
        unattributedAttempts: 0,
        unattributedDays: {},
        unattributedUndated: 0,
        attribution: createAttribution(),
      }
    },
    apply: (state, event) => {
      if (!event || typeof event !== 'object') return state
      const type = event.type
      const relevant = SURFACE_TYPES.has(type) || type === 'assistant/message'
        || type === 'assistant/attempt' || type === RETRY_EVENT
        || type === 'request/header' || type === 'model/selection'
      if (!relevant) return state

      if (type === RETRY_EVENT && state.last
        && state.last.turn === event.data?.turn && state.last.step === event.data?.step) {
        return { ...state, last: null }
      }
      if (type === RETRY_EVENT) return state

      if (type === 'request/header' || type === 'model/selection') {
        const previous = state.attribution || createAttribution()
        const attr = cloneAttribution(previous)
        updateAttributionEvidence(attr, event)
        return sameSource(previous.active, attr.active)
          ? state
          : { ...state, attribution: attr }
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

      const needsUsage = type === 'assistant/message' || type === 'assistant/attempt'
      if (needsUsage) {
        const attr = cloneAttribution(state.attribution)
        const workingDays = new Map()
        for (const [key, sums] of Object.entries(state.days || {})) workingDays.set(key, { ...sums })
        const countUsage = Number(event.seq) >= next.inherited
        const result = applyMutableUsage(
          workingDays,
          state.surface,
          event,
          countUsage,
          endpointKeyOf,
          next.last,
          attr,
        )
        next = {
          ...next,
          days: Object.fromEntries(workingDays),
          last: result.last,
          attribution: attr,
          unattributedAttempts: attr.unattributedAttempts,
          unattributedDays: cleanUnattributedDays(attr.unattributedDays),
          unattributedUndated: attr.unattributedUndated || 0,
        }
      }

      if (SURFACE_TYPES.has(type)) {
        next = { ...next, surface: surfaceAfter(next.surface, event) }
      }
      return next
    },
    wire: { viewSchema, view: viewOf, summary: false },
  }
}
