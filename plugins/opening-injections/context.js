/**
 * Host-only context analysis for the opening-injection inspector.
 *
 * Reads one Session's durable events and derives a per-step view of what the
 * model received: the rendered system prompt, the tool schemas, the message
 * history, tool results, injections, attachments and compaction events.
 *
 * Token counts are estimates. The provider-reported prompt usage is the actual
 * total; per-category weights are normalized onto that total so the categories
 * always add up to the actual prompt size. When usage is missing the report is
 * marked `estimated` and uses a character-based fallback.
 *
 * This module is pure: it never reads files, services or the Session object.
 */
import {
  applyLegacySystemPrompt,
  applySystemMessage,
  createSystemPromptState,
  systemPromptOrigin,
  systemPromptText,
} from './system-prompt.js'

/** Returned steps are capped so one huge Session cannot flood the panel. */
export const MAX_STEPS = 200
/** Items returned for one step detail. */
export const MAX_ITEMS = 120
/** Preview characters kept for one item. */
export const PREVIEW_CHARS = 500

/** Categories in display order. */
export const CATEGORY_KEYS = Object.freeze([
  'system',
  'instructions',
  'runtime',
  'skills',
  'tools',
  'history',
  'toolResults',
  'injections',
  'compaction',
  'attachments',
  'unattributed',
])

/** Message source kinds that map to the same category. */
const KIND_CATEGORY = Object.freeze({
  'agent-instructions': 'instructions',
  'runtime-context': 'runtime',
  'skill-catalog': 'skills',
  'skill-invocation': 'skills',
  'compaction': 'compaction',
  'subagent-report': 'injections',
  'subagent-settled': 'injections',
  'tool-jobs': 'injections',
  'time-context': 'injections',
  'model-selection': 'injections',
  'user-question-reply': 'injections',
  'user-approval': 'injections',
})

/** Empty category accumulator. */
function emptyCategories() {
  const out = {}
  for (const key of CATEGORY_KEYS) out[key] = 0
  return out
}

/** Safe string. */
function text(value) {
  return typeof value === 'string' ? value : ''
}

/** Cap a preview string. */
function preview(value, limit = PREVIEW_CHARS) {
  const source = text(value)
  if (source.length <= limit) return { text: source, truncated: false }
  return { text: `${source.slice(0, limit)}…`, truncated: true }
}

/**
 * Extract the human-readable text of a message content array, ignoring
 * reasoning blocks and counting tool-call arguments as JSON text.
 * @param content - message content blocks.
 * @returns the joined text and whether anything was truncated by the caller.
 */
export function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block.type === 'tool-call') {
      try { parts.push(JSON.stringify(block.arguments ?? block.input ?? block)) } catch { /* ignore */ }
    } else if (block.type === 'tool-result') parts.push(textOfContent(block.content))
  }
  return parts.join('\n')
}

/** Message content of a durable message payload. */
function contentOf(message) {
  return message && Array.isArray(message.content) ? message.content : []
}

/** Source kind of a durable message. */
function kindOf(message) {
  const kind = message && message.source && message.source.kind
  return typeof kind === 'string' && kind !== '' ? kind : 'unknown'
}

/** One-line preview of a message content array. */
function previewOf(message) {
  const content = contentOf(message)
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    if (parts.join('\n').length >= PREVIEW_CHARS) break
  }
  return preview(parts.join('\n'))
}

/**
 * Measure one message content array.
 * @param content - message content blocks.
 * @param includeReasoning - assistant history normally excludes reasoning.
 * @returns character weight and attachment records.
 */
function measureContent(content, includeReasoning = false) {
  let chars = 0
  const attachments = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') chars += block.text.length
    else if (block.type === 'reasoning') {
      if (includeReasoning && typeof block.text === 'string') chars += block.text.length
    } else if (block.type === 'tool-call') {
      try { chars += JSON.stringify(block.arguments ?? block.input ?? block).length } catch { /* ignore */ }
    } else if (block.type === 'tool-result') {
      chars += textOfContent(block.content).length
    } else if (block.type === 'image' || block.type === 'file') {
      const size = Number(block.size ?? block.bytes ?? block.byteLength ?? 0)
      const label = text(block.name ?? block.filename ?? block.path ?? block.type)
      attachments.push({ label, chars: Number.isFinite(size) && size > 0 ? Math.ceil(size / 4) : 1 })
    }
  }
  return { chars, attachments }
}

/** Category for one message. */
function categoryOf(role, kind) {
  if (role === 'assistant') return 'history'
  if (role === 'tool') return 'toolResults'
  if (role === 'developer') return 'instructions'
  if (kind === 'user' || kind === 'unknown') return 'history'
  return KIND_CATEGORY[kind] ?? 'injections'
}

/** Actual prompt tokens carried by one assistant usage record. */
export function promptTokensOf(usage) {
  if (!usage || typeof usage !== 'object') return { actual: undefined, cacheRead: 0, cacheWrite: 0 }
  const input = Number(usage.inputTokens)
  const cacheRead = Number(usage.cacheReadTokens)
  const cacheWrite = Number(usage.cacheWriteTokens)
  const output = Number(usage.outputTokens)
  const total = Number(usage.totalTokens)
  const parts = [input, cacheRead, cacheWrite].filter(value => Number.isFinite(value) && value >= 0)
  let actual = parts.length > 0 ? parts.reduce((sum, value) => sum + value, 0) : undefined
  if ((actual === undefined || actual === 0) && Number.isFinite(total) && Number.isFinite(output)) {
    actual = Math.max(0, total - output)
  }
  return {
    actual: Number.isFinite(actual) && actual > 0 ? actual : undefined,
    cacheRead: Number.isFinite(cacheRead) && cacheRead > 0 ? cacheRead : 0,
    cacheWrite: Number.isFinite(cacheWrite) && cacheWrite > 0 ? cacheWrite : 0,
  }
}

/** Header tools as normalized records with their serialized size. */
function toolRecords(header) {
  const tools = header && Array.isArray(header.tools) ? header.tools : []
  const records = []
  for (const tool of tools) {
    if (!tool || typeof tool !== 'object') continue
    const name = text(tool.name) || 'tool'
    let size = 0
    try { size = JSON.stringify(tool).length } catch { size = 0 }
    records.push({ name, size, description: text(tool.description) })
  }
  return records
}

/** Stable model key. */
function modelKey(model) {
  if (!model) return ''
  return `${text(model.provider)}\u0000${text(model.model)}`
}

/** Read one model record out of an event. */
function modelOf(event) {
  if (event.type === 'request/header') {
    const config = event.data?.header?.config ?? {}
    return { provider: text(config.provider), model: text(config.model) }
  }
  if (event.type === 'request/context' || event.type === 'model/selection') {
    const data = event.data ?? {}
    return { provider: text(data.provider), model: text(data.model) }
  }
  return undefined
}

/** Add one weighted message to the current state. */
function pushMessage(state, message, seq, turn, step, role, seenIds, labelOf) {
  const id = message && typeof message.id === 'string' ? message.id : undefined
  if (id !== undefined) {
    if (seenIds.has(id)) return false
    seenIds.add(id)
  }
  const content = contentOf(message)
  const measured = measureContent(content, role === 'assistant')
  const kind = kindOf(message)
  const category = categoryOf(role, kind)
  const previewText = previewOf(message)
  const record = {
    seq,
    id,
    turn,
    step,
    role,
    kind,
    category,
    chars: measured.chars,
    weight: measured.chars,
    label: labelOf !== undefined ? labelOf : kind === 'unknown' ? role : kind,
    preview: previewText.text,
    truncated: previewText.truncated,
    attachments: measured.attachments,
  }
  if (measured.chars > 0) state.messages.push({ ...record, category })
  for (const attachment of measured.attachments) {
    state.messages.push({
      seq,
      id: id === undefined ? undefined : `${id}#${attachment.label}`,
      turn,
      step,
      role,
      kind,
      category: 'attachments',
      chars: attachment.chars,
      weight: attachment.chars,
      label: attachment.label || 'attachment',
      preview: '',
      truncated: false,
      attachments: [],
    })
  }
  return true
}

/**
 * Fold one event list into steps and categories.
 * @param events - durable Session events.
 * @param options - limits and detail selection.
 * @returns the analysis result.
 */
export function analyzeContext(events, options = {}) {
  const maxSteps = Number.isInteger(options.maxSteps) && options.maxSteps > 0 ? options.maxSteps : MAX_STEPS
  const maxItems = Number.isInteger(options.maxItems) && options.maxItems > 0 ? options.maxItems : MAX_ITEMS
  const collectItems = options.collectItems === true
  const targetSeq = Number.isInteger(options.targetSeq) ? options.targetSeq : undefined

  const state = {
    messages: [],
    seenIds: new Set(),
    pruned: new Set(),
    toolNames: new Map(),
    steps: [],
    stepByKey: new Map(),
    compactions: [],
    pendingMarkers: [],
    header: { tools: [], seq: 0 },
    system: createSystemPromptState(),
    systemSeen: false,
    systemChanged: false,
    toolsChanged: false,
    model: { provider: '', model: '' },
    lastModelKey: '',
    contextWindow: undefined,
    turn: 0,
    step: 0,
    truncatedItems: false,
  }

  const currentSystem = () => systemPromptText(state.system)
  const currentTools = () => state.header.tools

  const applyPrune = (data) => {
    const seqs = Array.isArray(data?.shadowedSeqs) ? data.shadowedSeqs : []
    for (const value of seqs) if (Number.isFinite(Number(value))) state.pruned.add(Number(value))
    const range = data?.shadowedRange
    if (range && Number.isFinite(Number(range.start))) {
      const start = Number(range.start)
      const end = Number(range.end)
      if (Number.isFinite(end) && end > start) {
        for (let value = start; value < end; value += 1) state.pruned.add(value)
      } else {
        state.pruned.add(start)
      }
    }
  }

  const snapshot = (step) => {
    const wantsItems = collectItems && (targetSeq === undefined || step.seq === targetSeq)
    const categories = emptyCategories()
    const detailItems = wantsItems ? [] : undefined
    const grouped = wantsItems ? [] : undefined

    const system = currentSystem()
    if (system.length > 0) {
      categories.system += system.length
      if (wantsItems) grouped.push({ category: 'system', weight: system.length, label: 'system', source: systemPromptOrigin(state.system), preview: preview(system).text, meta: {} })
    }
    for (const tool of currentTools()) {
      categories.tools += tool.size
      if (wantsItems) grouped.push({ category: 'tools', weight: tool.size, label: tool.name, source: 'request/header', preview: preview(tool.description).text, meta: { tool: tool.name } })
    }
    for (const message of state.messages) {
      if (state.pruned.has(message.seq)) continue
      categories[message.category] += message.weight
      if (wantsItems) {
        grouped.push({
          category: message.category,
          weight: message.weight,
          label: message.label,
          source: message.kind,
          preview: message.preview,
          meta: { seq: message.seq, turn: message.turn, step: message.step, id: message.id ?? '' },
        })
      }
    }

    const totalWeight = CATEGORY_KEYS.reduce((sum, key) => sum + categories[key], 0)
    const actual = step.promptTokens
    const target = actual !== undefined ? actual : Math.max(0, Math.ceil(totalWeight / 3))
    if (totalWeight > 0) {
      for (const key of CATEGORY_KEYS) {
        categories[key] = Math.round((categories[key] / totalWeight) * target)
      }
    }
    const assigned = CATEGORY_KEYS.reduce((sum, key) => sum + categories[key], 0)
    const diff = target - assigned
    if (diff !== 0) {
      const key = CATEGORY_KEYS.reduce((best, candidate) => categories[candidate] > categories[best] ? candidate : best, 'unattributed')
      categories[key] += diff
    }

    if (wantsItems) {
      let selected = grouped
      if (grouped.length > maxItems) {
        state.truncatedItems = true
        selected = [...grouped].sort((left, right) => right.weight - left.weight).slice(0, maxItems)
      }
      for (const group of selected) {
        const tokens = totalWeight > 0 ? Math.max(0, Math.round((group.weight / totalWeight) * target)) : 0
        detailItems.push({ ...group, tokens })
      }
      const itemTotal = detailItems.reduce((sum, item) => sum + item.tokens, 0)
      if (detailItems.length > 0 && itemTotal !== target) {
        detailItems[detailItems.length - 1].tokens += target - itemTotal
      }
    }

    step.categories = categories
    step.items = detailItems ?? []
  }

  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const seq = Number(event.seq)
    if (!Number.isFinite(seq)) continue

    if (event.type === 'turn/start') {
      state.turn = Number(event.data?.turn) || state.turn
    } else if (event.type === 'step/start') {
      state.turn = Number(event.data?.turn) || state.turn
      state.step = Number(event.data?.step) || state.step
    } else if (event.type === 'request/header') {
      const header = event.data?.header ?? {}
      const nextTools = toolRecords(header)
      if (typeof header.system === 'string' || Array.isArray(header.system)) {
        const changed = applyLegacySystemPrompt(state.system, header.system)
        if (state.systemSeen && changed) state.systemChanged = true
        state.systemSeen = true
      }
      if (state.header.seq !== 0 && JSON.stringify(nextTools) !== JSON.stringify(state.header.tools)) state.toolsChanged = true
      state.header = { tools: nextTools, seq }
      const model = modelOf(event)
      if (model !== undefined) state.model = model
    } else if (event.type === 'request/context') {
      const contextWindow = Number(event.data?.contextWindow)
      if (Number.isFinite(contextWindow) && contextWindow > 0) state.contextWindow = contextWindow
      const model = modelOf(event)
      if (model !== undefined) state.model = model
    } else if (event.type === 'model/selection') {
      const model = modelOf(event)
      if (model !== undefined) state.model = model
    } else if (event.type === 'user/message') {
      pushMessage(state, event.data, seq, state.turn, state.step, 'user', state.seenIds)
    } else if (event.type === 'developer/message') {
      pushMessage(state, event.data?.message, seq, state.turn, state.step, 'developer', state.seenIds)
    } else if (event.type === 'system/message') {
      const message = event.data?.message
      if (message !== null && typeof message === 'object') {
        const changed = applySystemMessage(state.system, message)
        if (state.systemSeen && changed) state.systemChanged = true
        state.systemSeen = true
      }
    } else if (event.type === 'agent/inbox/spliced') {
      const inserted = event.data?.inserted
      const list = Array.isArray(inserted) ? inserted : inserted === undefined ? [] : [inserted]
      for (const message of list) {
        pushMessage(state, message, seq, state.turn, state.step, message?.role === 'developer' ? 'developer' : 'user', state.seenIds)
      }
    } else if (event.type === 'tool/call') {
      const callId = text(event.data?.callId)
      const name = text(event.data?.name)
      if (callId !== '' && name !== '') state.toolNames.set(callId, name)
    } else if (event.type === 'tool/result') {
      const message = event.data?.message
      const blocks = contentOf(message)
      const toolBlock = blocks.find(block => block && block.type === 'tool-result')
      const callId = toolBlock ? text(toolBlock.toolCallId) : ''
      const toolName = callId !== '' ? state.toolNames.get(callId) : undefined
      pushMessage(state, message, seq, state.turn, state.step, 'tool', state.seenIds, toolName)
    } else if (event.type === 'assistant/message') {
      const usage = promptTokensOf(event.data?.usage)
      const eventTurn = Number(event.data?.turn)
      const eventStep = Number(event.data?.step)
      if (Number.isFinite(eventTurn) && eventTurn > 0) state.turn = eventTurn
      if (Number.isFinite(eventStep) && eventStep > 0) state.step = eventStep
      const key = `${state.turn}/${state.step}`
      let step = state.stepByKey.get(key)
      const model = state.model
      const modelChanged = state.lastModelKey !== '' && modelKey(model) !== state.lastModelKey
      if (step === undefined) {
        step = {
          seq,
          turn: state.turn,
          step: state.step,
          time: Number(event.time) || 0,
          model: { ...model },
          promptTokens: usage.actual,
          cacheReadTokens: usage.cacheRead,
          cacheWriteTokens: usage.cacheWrite,
          estimated: usage.actual === undefined,
          attempts: 1,
          categories: emptyCategories(),
          items: [],
          markers: [],
        }
        state.stepByKey.set(key, step)
        state.steps.push(step)
      } else {
        step.attempts += 1
        step.promptTokens = usage.actual ?? step.promptTokens
        step.cacheReadTokens = usage.cacheRead
        step.cacheWriteTokens = usage.cacheWrite
        step.estimated = usage.actual === undefined
      }
      if (state.systemChanged) { step.markers.push('system-change'); state.systemChanged = false }
      if (state.toolsChanged) { step.markers.push('tools-change'); state.toolsChanged = false }
      if (modelChanged) { step.markers.push('model-change'); state.lastModelKey = modelKey(model) }
      if (state.lastModelKey === '') state.lastModelKey = modelKey(model)
      if (state.pendingMarkers.length > 0) {
        step.markers.push(...state.pendingMarkers)
        state.pendingMarkers = []
      }
      snapshot(step)
      // The assistant message joins the history for the next step only.
      pushMessage(state, event.data?.message, seq, state.turn, state.step, 'assistant', state.seenIds)
    } else if (event.type === 'compaction/prune') {
      const data = event.data ?? {}
      applyPrune(data)
      state.compactions.push({
        seq,
        turn: state.turn,
        kind: 'prune',
        removedTokens: Number(data.shadowedTokenCount) || 0,
        summaryChars: 0,
      })
      state.pendingMarkers.push('compaction/prune')
    } else if (event.type === 'compaction/summary') {
      const data = event.data ?? {}
      applyPrune(data)
      const summary = data.summary
      const summaryText = Array.isArray(summary) ? textOfContent(summary) : text(summary)
      if (summaryText.length > 0) {
        state.messages.push({
          seq,
          id: undefined,
          turn: state.turn,
          step: state.step,
          role: 'user',
          kind: 'compaction',
          category: 'compaction',
          chars: summaryText.length,
          weight: summaryText.length,
          label: 'compaction',
          preview: preview(summaryText).text,
          truncated: summaryText.length > PREVIEW_CHARS,
          attachments: [],
        })
      }
      state.compactions.push({
        seq,
        turn: state.turn,
        kind: 'summary',
        removedTokens: Number(data.shadowedTokenCount) || 0,
        summaryChars: summaryText.length,
      })
      state.pendingMarkers.push('compaction/summary')
    } else if (event.type === 'compaction/start' || event.type === 'compaction/end') {
      state.compactions.push({
        seq,
        turn: state.turn,
        kind: event.type === 'compaction/start' ? 'start' : 'end',
        removedTokens: 0,
        summaryChars: 0,
      })
    }
  }

  const allSteps = targetSeq !== undefined ? state.steps : state.steps.slice(-maxSteps)
  const promptTokens = state.steps.reduce((sum, step) => sum + (step.promptTokens ?? 0), 0)
  const cacheReadTokens = state.steps.reduce((sum, step) => sum + step.cacheReadTokens, 0)
  const cacheWriteTokens = state.steps.reduce((sum, step) => sum + step.cacheWriteTokens, 0)
  const compactionStarts = state.compactions.filter(item => item.kind === 'start').length
  const compactionSummaries = state.compactions.filter(item => item.kind === 'summary').length
  const compactionPrunes = state.compactions.filter(item => item.kind === 'prune').length
  return {
    steps: allSteps,
    compactions: state.compactions,
    window: {
      contextWindow: state.contextWindow,
      model: { ...state.model },
    },
    totals: {
      promptTokens,
      cacheReadTokens,
      cacheWriteTokens,
      steps: state.steps.length,
      compactions: compactionStarts || compactionSummaries || compactionPrunes,
      truncatedSteps: Math.max(0, state.steps.length - allSteps.length),
      contextWindow: state.contextWindow,
      cacheReadRate: promptTokens > 0 ? cacheReadTokens / promptTokens : 0,
    },
    truncatedItems: state.truncatedItems,
  }
}

/**
 * Summary report consumed by the timeline tab.
 * @param events - durable Session events.
 * @param options - analysis limits.
 * @returns the summary report.
 */
export function buildContextReport(events, options = {}) {
  const analysis = analyzeContext(events, { ...options, collectItems: false })
  return {
    steps: analysis.steps.map(step => ({
      seq: step.seq,
      turn: step.turn,
      step: step.step,
      time: step.time,
      model: step.model,
      promptTokens: step.promptTokens ?? null,
      cacheReadTokens: step.cacheReadTokens,
      cacheWriteTokens: step.cacheWriteTokens,
      estimated: step.estimated,
      attempts: step.attempts,
      categories: step.categories,
      markers: step.markers,
    })),
    compactions: analysis.compactions,
    window: analysis.window,
    totals: analysis.totals,
  }
}

/**
 * Detail report for one step, used by the detail tab.
 * @param events - durable Session events.
 * @param seq - assistant message seq identifying the step.
 * @param options - analysis limits.
 * @returns the detail report, or null when the step is not found.
 */
export function buildStepDetail(events, seq, options = {}) {
  const analysis = analyzeContext(events, { ...options, collectItems: true, targetSeq: seq })
  const step = analysis.steps.find(item => item.seq === seq)
  if (step === undefined) return null
  const items = step.items ?? []
  const categories = CATEGORY_KEYS.map(key => ({
    key,
    tokens: step.categories[key] ?? 0,
    items: items.filter(item => item.category === key).map(item => ({
      label: item.label,
      source: item.source,
      chars: item.chars ?? item.weight ?? 0,
      tokens: item.tokens,
      preview: item.preview,
      meta: item.meta ?? {},
    })),
  })).filter(category => category.tokens > 0 || category.items.length > 0)
  return {
    step: {
      seq: step.seq,
      turn: step.turn,
      step: step.step,
      time: step.time,
      model: step.model,
      promptTokens: step.promptTokens ?? null,
      cacheReadTokens: step.cacheReadTokens,
      cacheWriteTokens: step.cacheWriteTokens,
      estimated: step.estimated,
      attempts: step.attempts,
      markers: step.markers,
    },
    categories,
    truncated: { items: analysis.truncatedItems },
  }
}
