/**
 * Host-only helpers for auxiliary model calls and their separate token ledger.
 *
 * The helpers never register tools or append session events. Callers choose a
 * bounded prompt and pass the current-session model or configured default.
 * Token usage returned here is the model call's own usage, kept separate from
 * the main answer so features can disclose their extra cost independently.
 */

/** @param {unknown} value */
function count(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0
}

/** @param {unknown} value */
export function normalizeTokenUsage(value) {
  const source = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const inputTokens = count(source.inputTokens)
  const outputTokens = count(source.outputTokens)
  const cacheReadTokens = count(source.cacheReadTokens)
  const cacheWriteTokens = count(source.cacheWriteTokens)
  const reportedTotal = Number(source.totalTokens)
  return {
    inputTokens,
    outputTokens,
    totalTokens: Number.isFinite(reportedTotal) && reportedTotal >= 0
      ? Math.floor(reportedTotal)
      : inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens: count(source.reasoningTokens),
  }
}

/**
 * Direct human prompts have source kind `user` (or no source in legacy logs).
 * Synthetic user-role context from agent.inject/goal continuation carries its
 * producer's kind and must not be mistaken for the user's own question.
 * @param {any} message
 */
export function isDirectUserMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return false
  return message.source === undefined || message.source?.kind === 'user'
}

function oneLine(value, max) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  if (text.length <= max) return text
  const head = Math.floor(max * 0.55)
  const tail = Math.max(0, max - head - 1)
  return `${text.slice(0, head)}…${tail > 0 ? text.slice(-tail) : ''}`
}

/**
 * Select and format a bounded dialogue with recency priority. The latest user
 * message and the final assistant message are included first; long messages
 * keep both their opening and their conclusion.
 * @param {ReadonlyArray<{ role?: string, seq?: number, text?: string }>} messages
 * @param {{ maxChars?: number, maxMessageChars?: number }} [options]
 */
export function recentDialogue(messages, { maxChars = 6000, maxMessageChars = 2200 } = {}) {
  const usable = (Array.isArray(messages) ? messages : []).filter(message =>
    message && (message.role === 'user' || message.role === 'assistant')
    && String(message.text ?? '').trim() !== '')
  if (usable.length === 0) return ''
  const budget = Math.max(200, Number(maxChars) || 6000)
  const perMessage = Math.min(budget, Math.max(100, Number(maxMessageChars) || 2200))
  const lines = usable.map(message =>
    `[${message.role}${Number.isSafeInteger(message.seq) ? ` seq=${message.seq}` : ''}] ${oneLine(message.text, perMessage)}`)
  const chosen = new Set()
  let used = 0
  const include = index => {
    if (index < 0 || index >= lines.length || chosen.has(index)) return
    const cost = lines[index].length + (chosen.size > 0 ? 1 : 0)
    if (used + cost > budget) return
    chosen.add(index)
    used += cost
  }
  let lastUser = -1
  for (let index = usable.length - 1; index >= 0; index -= 1) {
    if (usable[index].role === 'user') { lastUser = index; break }
  }
  include(lastUser)
  include(usable.length - 1)
  for (let index = usable.length - 1; index >= 0; index -= 1) include(index)
  return [...chosen].sort((left, right) => left - right).map(index => lines[index]).join('\n')
}

export function emptyUsage() {
  return {
    calls: 0,
    failedCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    lastAt: null,
  }
}

/** @param {unknown} value */
export function normalizeUsage(value) {
  const source = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const lastAt = source.lastAt === null || source.lastAt === undefined ? null : Number(source.lastAt)
  return {
    calls: count(source.calls),
    failedCalls: count(source.failedCalls),
    inputTokens: count(source.inputTokens),
    outputTokens: count(source.outputTokens),
    totalTokens: count(source.totalTokens),
    lastAt: Number.isFinite(lastAt) && lastAt > 0 ? Math.floor(lastAt) : null,
  }
}

/**
 * Apply one successful or failed auxiliary call to a usage ledger.
 * @param {ReturnType<typeof emptyUsage>} usage
 * @param {{ usage?: unknown, failed?: boolean, now?: number }} entry
 */
export function applyUsage(usage, { usage: tokens, failed = false, now = Date.now() } = {}) {
  const next = normalizeUsage(usage)
  next.calls += 1
  if (failed) next.failedCalls += 1
  const normalized = normalizeTokenUsage(tokens)
  next.inputTokens += normalized.inputTokens
  next.outputTokens += normalized.outputTokens
  next.totalTokens += normalized.totalTokens
  if (Number.isFinite(now) && now > 0) next.lastAt = Math.floor(now)
  return next
}

/**
 * Resolve the model used by the current Session, falling back to DSH's
 * configured Agent default when the Session has no request header yet.
 * @param {any} ctx
 * @param {any} session
 */
export function resolveCurrentModel(ctx, session) {
  try {
    const header = session?.requestHeader?.()
    const config = header?.config
    if (config && typeof config.provider === 'string' && config.provider !== ''
      && typeof config.model === 'string' && config.model !== '') {
      return { provider: config.provider, model: config.model }
    }
  } catch {
    // Fall through to the configured default.
  }
  try {
    const selection = ctx?.get?.('agentDefaultModel')?.currentSelection?.()
    if (selection && typeof selection.provider === 'string' && selection.provider !== ''
      && typeof selection.model === 'string' && selection.model !== '') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    // No model is available.
  }
  return null
}

/**
 * Run one bounded, tool-free text call through DSH's LLM service.
 * @param {any} llmService
 * @param {{
 *   model: { provider: string, model: string },
 *   system: string,
 *   prompt: string,
 *   maxTokens: number,
 *   temperature?: number,
 *   purpose: string,
 *   signal?: AbortSignal,
 * }} options
 */
export async function callModelText(llmService, options) {
  const {
    model, system, prompt, maxTokens, temperature = 0, purpose, signal,
  } = options
  if (!llmService || typeof llmService.prepareCall !== 'function') {
    throw new Error('LLM service unavailable')
  }
  let prepared
  try {
    prepared = await llmService.prepareCall({
      provider: model.provider,
      model: model.model,
      maxTokens,
      temperature,
    }, signal)
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'aborted'
      || error?.code === 'ABORT_ERR') {
      const aborted = new Error('model call aborted')
      aborted.name = 'AbortError'
      aborted.code = 'aborted'
      aborted.usage = normalizeTokenUsage(null)
      aborted.cause = error
      throw aborted
    }
    throw error
  }
  const config = prepared.config ?? {}
  const stream = prepared.stream({
    ...config,
    provider: config.provider ?? model.provider,
    model: config.model ?? model.model,
    maxTokens: Math.min(Number(config.maxTokens) || maxTokens, maxTokens),
    temperature: config.temperature ?? temperature,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    purpose,
    signal,
  })
  let text = ''
  let usage = null
  for await (const chunk of stream) {
    if (chunk?.type === 'text-delta') text += chunk.text ?? ''
    else if (chunk?.type === 'usage') usage = chunk.usage ?? usage
    else if (chunk?.type === 'finish') {
      const kind = chunk.reason?.kind
      if (kind === 'error' || kind === 'aborted') {
        const normalized = normalizeTokenUsage(usage)
        const error = new Error(kind === 'aborted'
          ? 'model call aborted'
          : (chunk.reason?.failure?.message ?? 'model call failed'))
        error.code = kind
        error.usage = normalized
        throw error
      }
    }
  }
  return { text, usage: normalizeTokenUsage(usage) }
}
