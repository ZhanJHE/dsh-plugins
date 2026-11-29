/**
 * Host half of @local/dsh-ollama-local.
 *
 * Registers one provider route backed by the local Ollama OpenAI-compatible
 * endpoint. The model catalog is read from GET {baseURL}/models, so models
 * added to Ollama appear in DSH's model selector without editing this plugin.
 * Requests are streamed through POST {baseURL}/chat/completions and translated
 * into the harness StreamChunk protocol.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const inject = ['llm']

const DEFAULTS = {
  provider: 'ollama-local',
  displayName: 'Ollama (local)',
  baseURL: 'http://127.0.0.1:11434/v1',
  timeoutMs: 120000,
  listTimeoutMs: 5000,
  listTtlMs: 10000,
  defaultReasoningEffort: 'off',
  models: []
}

const REASONING_EFFORTS = [
  { id: 'off', name: '关闭' },
  { id: 'low', name: '低' },
  { id: 'high', name: '高' }
]

// Ollama's OpenAI-compatible endpoint maps these values to its `think` control.
const REASONING_WIRE = { off: 'none', low: 'low', high: 'high' }

function userAgent() {
  let version = 'unknown'
  try {
    const root = process.env.DSH_INSTALL_DIR
    if (root) version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  } catch { /* attribution must never fail a model request */ }
  const suffix = process.env.DSH_USER_AGENT_SUFFIX
  return `deepseek-harness/${version} (+https://github.com/deepseek-ai/deepseek-harness)`
    + (suffix ? ` ${suffix}` : '')
}

function newId(prefix) {
  return `${prefix}_${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}_${Math.random().toString(36).slice(2)}`}`
}

function textOf(content, skipToolCalls = false) {
  const parts = []
  for (const block of content ?? []) {
    if (block?.type === 'text') parts.push(String(block.text ?? ''))
    else if (block?.type === 'image') parts.push('[图片附件]')
    else if (block?.type === 'file') parts.push('[文件附件]')
    else if (block?.type === 'tool-call' && !skipToolCalls) parts.push(String(block.arguments ?? ''))
  }
  return parts.join('')
}

function toWireMessages(options) {
  const messages = []
  if (typeof options.system === 'string' && options.system.length > 0) {
    messages.push({ role: 'system', content: options.system })
  }
  for (const message of options.messages ?? []) {
    const role = message.role === 'developer' ? 'system' : message.role
    if (role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: String(message.toolCallId ?? message.source?.callId ?? ''),
        content: textOf(message.content)
      })
      continue
    }
    const calls = role === 'assistant'
      ? (message.content ?? []).filter(block => block?.type === 'tool-call').map(block => ({
        id: String(block.id ?? newId('call')),
        type: 'function',
        function: { name: String(block.name ?? ''), arguments: String(block.arguments ?? '{}') }
      }))
      : []
    const content = textOf(message.content, true)
    if (content.length === 0 && calls.length === 0) continue
    const wire = { role, content }
    if (calls.length > 0) wire.tool_calls = calls
    messages.push(wire)
  }
  return messages
}

function wireTools(tools) {
  return (tools ?? []).map(tool => ({
    type: 'function',
    function: {
      name: String(tool.name),
      description: String(tool.description ?? ''),
      parameters: tool.parameters ?? { type: 'object', properties: {} }
    }
  }))
}

function finishReason(reason) {
  if (reason === 'tool_calls' || reason === 'function_call') return { kind: 'tool-calls' }
  if (reason === 'length' || reason === 'max_tokens') return { kind: 'max-tokens' }
  return { kind: 'stop' }
}

function failureCode(status) {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status >= 500) return 'SERVER'
  return `HTTP_${status}`
}

class OllamaAdapter {
  constructor(settings, logger, ctx) {
    this.settings = settings
    this.logger = logger
    this.ctx = ctx
    this.metadata = new Map((settings.models ?? []).map(model => [String(model.id), model]))
    this.reasoningModels = new Set(
      (settings.models ?? []).filter(model => model.reasoning === true).map(model => String(model.id))
    )
    this.cachedModels = undefined
    this.cachedAt = 0
  }

  /** Per-model effort wins over the route default; unknown values fall back to off. */
  effortFor(model, requested) {
    const preferred = requested ?? this.metadata.get(model)?.reasoningEffort ?? this.settings.defaultReasoningEffort
    return REASONING_WIRE[preferred] ? preferred : 'off'
  }

  providerInfo(provider) {
    return { id: provider, name: this.settings.displayName }
  }

  providerRetryPolicy() { return undefined }
  imageRequestPricing() { return undefined }
  imageRequestTarget(_provider, _model, image) {
    return { width: image.width, height: image.height, maxBytes: image.bytes }
  }

  async listModels(provider) {
    const now = Date.now()
    if (this.cachedModels !== undefined && now - this.cachedAt < this.settings.listTtlMs) {
      return this.cachedModels.map(model => ({ ...model, provider }))
    }
    const url = `${this.settings.baseURL.replace(/\/$/, '')}/models`
    let ids
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': userAgent() },
        signal: AbortSignal.timeout(this.settings.listTimeoutMs)
      })
      if (!response.ok) throw new Error(`Ollama model listing HTTP ${response.status}`)
      const listing = await response.json()
      ids = (listing.data ?? []).map(item => String(item.id)).filter(id => id.length > 0)
      if (ids.length === 0) throw new Error('Ollama model listing is empty')
    } catch (error) {
      // Surface the failure in the model catalog instead of offering models
      // that Ollama may no longer serve; the runtime turns this into a
      // provider-level failure row without hiding other providers.
      throw new Error(`ollama-local: ${error?.message ?? error}`)
    }
    const models = ids.map(id => {
      const meta = this.metadata.get(id) ?? {}
      return {
        provider,
        id,
        name: String(meta.name ?? id),
        ...meta.description ? { description: String(meta.description) } : {},
        inputModalities: ['text']
      }
    })
    const previous = this.cachedModels === undefined
      ? []
      : this.cachedModels.map(model => model.id).join('\n')
    const current = models.map(model => model.id).join('\n')
    const changed = previous !== current
    this.cachedModels = models
    this.cachedAt = now
    if (changed && this.ctx?.emit) this.ctx.emit('llm/models-updated', provider)
    return models.map(model => ({ ...model, provider }))
  }

  async resolveModel(provider, model) {
    const meta = this.metadata.get(model) ?? {}
    const contextWindow = Number.isSafeInteger(meta.contextWindow) && meta.contextWindow > 0
      ? meta.contextWindow
      : 32768
    const maxTokens = Number.isSafeInteger(meta.maxTokens) && meta.maxTokens > 0
      ? meta.maxTokens
      : 8192
    return {
      provider,
      id: model,
      name: String(meta.name ?? model),
      inputModalities: ['text'],
      context: { contextWindow },
      defaultMaxTokens: Math.min(maxTokens, contextWindow),
      ...this.reasoningModels.has(model) ? {
        reasoning: {
          efforts: REASONING_EFFORTS,
          defaultEffort: this.effortFor(model)
        }
      } : {}
    }
  }

  async prepareCall(provider, model, signal) {
    const resolved = await this.resolveModel(provider, model, signal)
    return { model: resolved, stream: options => this.stream(options) }
  }

  async *stream(options) {
    const base = this.settings.baseURL.replace(/\/$/, '')
    const body = {
      model: options.model,
      stream: true,
      messages: toWireMessages(options),
      stream_options: { include_usage: true }
    }
    if (this.reasoningModels.has(options.model)) {
      body.reasoning_effort = REASONING_WIRE[this.effortFor(options.model, options.reasoningEffort)]
    }
    if (options.temperature !== undefined) body.temperature = options.temperature
    if (options.maxTokens !== undefined) body.max_tokens = options.maxTokens
    if (Array.isArray(options.stop) && options.stop.length > 0) body.stop = options.stop
    const tools = wireTools(options.tools)
    if (tools.length > 0) body.tools = tools

    const headers = { 'content-type': 'application/json', 'user-agent': userAgent() }
    const controller = new AbortController()
    let timedOut = false
    const timeout = setTimeout(() => { timedOut = true; controller.abort() }, this.settings.timeoutMs)
    const relay = () => controller.abort()
    options.signal?.addEventListener('abort', relay)
    // One lifetime guard covers fetch, the reader loop and every early return:
    // an abandoned generator must not leave a timer or an abort listener behind.
    try {
      if (options.signal?.aborted) {
        yield { type: 'finish', reason: {
          kind: 'aborted',
          failure: { message: 'Ollama request aborted by caller', code: 'ABORTED' }
        } }
        return
      }
      let response
      try {
        response = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal
        })
      } catch (error) {
        yield { type: 'finish', reason: {
          kind: options.signal?.aborted || timedOut ? 'aborted' : 'error',
          failure: {
            message: `Ollama request failed: ${error?.message ?? error}`,
            code: options.signal?.aborted ? 'ABORTED' : timedOut ? 'TIMEOUT' : 'TRANSPORT'
          }
        } }
        return
      }
      if (!response.ok) {
        let detail = ''
        try { detail = (await response.text()).slice(0, 1000) } catch { /* body is optional */ }
        yield { type: 'finish', reason: {
          kind: 'error',
          failure: {
            message: `Ollama HTTP ${response.status}: ${detail}`,
            code: failureCode(response.status),
            status: response.status
          }
        } }
        return
      }

      const blocks = new Map()
      let nextIndex = 0
      let usage
      let reason = { kind: 'stop' }
      let terminal
      const pending = []

      const openBlock = (key, blockType) => {
        if (blocks.has(key)) return
        const index = nextIndex++
        blocks.set(key, {
          index,
          blockType,
          text: '',
          // StreamChunk requires an id on every tool-call-delta. Allocate one
          // up front; an explicit provider id replaces it when it arrives.
          id: blockType === 'tool-call' ? newId('call') : undefined,
          name: undefined,
          args: ''
        })
        pending.push({ type: 'block-start', index, blockType })
      }

      const processLine = line => {
        if (!line.startsWith('data:')) return
        const payload = line.slice(5).trim()
        if (payload === '[DONE]' || payload.length === 0) return
        let chunk
        try { chunk = JSON.parse(payload) } catch { return }
        if (chunk.usage) {
          const u = chunk.usage
          usage = {
            inputTokens: Number(u.prompt_tokens ?? u.input_tokens ?? 0),
            outputTokens: Number(u.completion_tokens ?? u.output_tokens ?? 0),
            ...Number.isFinite(Number(u.total_tokens)) ? { totalTokens: Number(u.total_tokens) } : {}
          }
        }
        for (const choice of chunk.choices ?? []) {
          const delta = choice.delta ?? {}
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            openBlock('text', 'text')
            const block = blocks.get('text')
            block.text += delta.content
            pending.push({ type: 'text-delta', index: block.index, text: delta.content })
          }
          const thinking = delta.reasoning ?? delta.reasoning_content
          if (typeof thinking === 'string' && thinking.length > 0) {
            openBlock('reasoning', 'reasoning')
            const block = blocks.get('reasoning')
            block.text += thinking
            pending.push({ type: 'reasoning-delta', index: block.index, text: thinking })
          }
          for (const call of delta.tool_calls ?? []) {
            const key = `tool:${call.index ?? 0}`
            openBlock(key, 'tool-call')
            const block = blocks.get(key)
            if (call.id) block.id = String(call.id)
            if (call.function?.name) block.name = String(call.function.name)
            if (call.function?.arguments) {
              block.args += String(call.function.arguments)
              pending.push({
                type: 'tool-call-delta',
                index: block.index,
                id: block.id,
                ...block.name ? { name: block.name } : {},
                argumentsDelta: String(call.function.arguments)
              })
            }
          }
          if (choice.finish_reason) reason = finishReason(choice.finish_reason)
        }
      }

      try {
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let position
          while ((position = buffer.indexOf('\n')) >= 0) {
            processLine(buffer.slice(0, position).trim())
            buffer = buffer.slice(position + 1)
            while (pending.length > 0) yield pending.shift()
          }
        }
        if (buffer.trim().length > 0) processLine(buffer.trim())
      } catch (error) {
        terminal = {
          kind: options.signal?.aborted || timedOut ? 'aborted' : 'error',
          failure: {
            message: `Ollama stream interrupted: ${error?.message ?? error}`,
            code: options.signal?.aborted ? 'ABORTED' : timedOut ? 'TIMEOUT' : 'STREAM_CLOSED'
          }
        }
      }

      for (const block of blocks.values()) {
        let value
        if (block.blockType === 'text') value = { type: 'text', text: block.text }
        else if (block.blockType === 'reasoning') value = { type: 'reasoning', text: block.text }
        else value = { type: 'tool-call', id: block.id ?? newId('call'), name: block.name ?? '', arguments: block.args }
        pending.push({ type: 'block-end', index: block.index, block: value })
      }
      // A normal stop with no emitted block is a degenerate completion, not a
      // successful empty answer. dsh-llm-retry treats EMPTY_RESPONSE as retryable.
      const emptyCompletion = blocks.size === 0 && !terminal && reason.kind === 'stop'
      const finalReason = terminal ?? (emptyCompletion
        ? { kind: 'error', failure: { message: 'Ollama returned an empty completion', code: 'EMPTY_RESPONSE' } }
        : reason)
      if (usage && !terminal && !emptyCompletion) pending.push({ type: 'usage', usage })
      pending.push({ type: 'finish', reason: finalReason })
      while (pending.length > 0) yield pending.shift()
    } finally {
      clearTimeout(timeout)
      options.signal?.removeEventListener('abort', relay)
    }
  }
}

export { OllamaAdapter }

export function apply(ctx, config) {
  const settings = { ...DEFAULTS, ...(config ?? {}) }
  if (typeof settings.provider !== 'string' || settings.provider.length === 0) {
    throw new Error('ollama-local: provider must be a non-empty string')
  }
  if (typeof settings.displayName !== 'string' || settings.displayName.length === 0) {
    throw new Error('ollama-local: displayName must be a non-empty string')
  }
  if (typeof settings.baseURL !== 'string' || !/^https?:\/\//i.test(settings.baseURL)) {
    throw new Error('ollama-local: baseURL must be an http(s) URL')
  }
  for (const key of ['timeoutMs', 'listTimeoutMs', 'listTtlMs']) {
    const value = settings[key]
    if (!Number.isFinite(value) || value <= 0 || value > 2 ** 31 - 1) {
      throw new Error(`ollama-local: ${key} must be a positive finite number <= ${2 ** 31 - 1}`)
    }
  }
  if (!Array.isArray(settings.models)) {
    throw new Error('ollama-local: models must be an array')
  }
  for (const model of settings.models) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string' || model.id.length === 0) {
      throw new Error('ollama-local: every models entry needs a non-empty id')
    }
  }
  const adapter = new OllamaAdapter(settings, ctx.logger, ctx)
  const dispose = ctx.llm.registerAdapter([settings.provider], adapter)
  ctx.logger.info(`ollama-local: registered ${settings.provider} -> ${settings.baseURL}`)
  return dispose
}
