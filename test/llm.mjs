/**
 * Shared auxiliary-model helpers: model resolution, bounded text calls and a
 * separate usage ledger used by follow-up and generative-ui.
 * Run: node test/llm.mjs
 */
import {
  applyUsage, callModelText, emptyUsage, isDirectUserMessage, normalizeTokenUsage, normalizeUsage,
  recentDialogue, resolveCurrentModel,
} from '../shared/llm.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

check(normalizeTokenUsage({ inputTokens: 12, outputTokens: 8 }).totalTokens === 20, 'total falls back to input plus output')
check(normalizeTokenUsage({ inputTokens: 10, outputTokens: 20, cacheReadTokens: 100, cacheWriteTokens: 5 }).totalTokens === 135,
  'total fallback includes cache-read and cache-write input tokens')
check(normalizeTokenUsage({ inputTokens: 12, outputTokens: 8, totalTokens: 21 }).totalTokens === 21, 'reported total is retained')
check(normalizeTokenUsage({ inputTokens: -1, outputTokens: 'x' }).totalTokens === 0, 'invalid token counts become zero')

const usage = applyUsage(emptyUsage(), { usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 }, now: 1000 })
check(usage.calls === 1 && usage.inputTokens === 100 && usage.outputTokens === 40 && usage.totalTokens === 140,
  'successful helper call is counted in the separate usage ledger')
const failed = applyUsage(usage, { failed: true, now: 2000 })
check(failed.calls === 2 && failed.failedCalls === 1 && failed.totalTokens === 140,
  'failed call increments total and failed call counters')
check(normalizeUsage({ totalTokens: 5, lastAt: 1 }).lastAt === 1, 'usage normalization retains valid timestamps')

check(isDirectUserMessage({ role: 'user', source: { kind: 'user' } }), 'source kind user is a direct human message')
check(isDirectUserMessage({ role: 'user' }), 'legacy user messages without a source stay accepted')
check(!isDirectUserMessage({ role: 'user', source: { kind: 'agent-inject' } }), 'synthetic injected context is not a human prompt')
check(!isDirectUserMessage({ role: 'user', source: { kind: 'goal-continuation' } }), 'goal continuation is not a human prompt')

const longAnswer = `${'A'.repeat(2800)}TAIL_CONCLUSION`
const recent = recentDialogue([
  { seq: 1, role: 'user', text: '请分析这个长回答。' },
  { seq: 2, role: 'assistant', text: `旧回答 ${'B'.repeat(2200)}` },
  { seq: 3, role: 'assistant', text: longAnswer },
], { maxChars: 6000, maxMessageChars: 2200 })
check(recent.includes('TAIL_CONCLUSION') && recent.includes('seq=3'), 'recent dialogue keeps the conclusion of a long latest answer')
check(recent.length <= 6000, 'recent dialogue respects its total budget')
const priority = recentDialogue([
  { seq: 1, role: 'assistant', text: `early ${'C'.repeat(1800)}` },
  { seq: 2, role: 'user', text: 'LATEST_USER' },
  { seq: 3, role: 'assistant', text: `LATEST_ANSWER ${'D'.repeat(1800)}` },
], { maxChars: 2600, maxMessageChars: 2200 })
check(priority.includes('LATEST_USER') && priority.includes('LATEST_ANSWER'), 'latest user and assistant messages win the budget')
check(!priority.includes('early'), 'older overflow is dropped before recent messages')

const ctx = {
  get(name) {
    return name === 'agentDefaultModel'
      ? { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) }
      : undefined
  },
}
check(resolveCurrentModel(ctx, { requestHeader: () => ({ config: { provider: 'session-provider', model: 'session-model' } }) })
  ?.provider === 'session-provider', 'session request header wins over the configured default')
check(resolveCurrentModel(ctx, {})?.model === 'default-model', 'configured default is the fallback')
check(resolveCurrentModel({ get: () => undefined }, {}) === null, 'no model resolves to null')

let captured = null
const llm = {
  async prepareCall(config) {
    captured = { config }
    return {
      config: { provider: config.provider, model: config.model, maxTokens: config.maxTokens, temperature: config.temperature },
      stream(options) {
        captured.options = options
        return (async function* stream() {
          yield { type: 'text-delta', text: '{"questions":["A?"]}' }
          yield { type: 'usage', usage: { inputTokens: 13, outputTokens: 7, totalTokens: 20 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
  },
}
const result = await callModelText(llm, {
  model: { provider: 'p', model: 'm' }, system: 'system', prompt: 'prompt', maxTokens: 300,
  temperature: 0, purpose: 'test.purpose',
})
check(result.text.includes('questions') && result.usage.totalTokens === 20, 'text and usage are returned')
check(captured.config.provider === 'p' && captured.config.model === 'm' && captured.config.maxTokens === 300,
  'prepareCall receives the bounded model config')
check(captured.options.system === 'system' && captured.options.purpose === 'test.purpose'
  && !('tools' in captured.options) && captured.options.maxTokens === 300,
  'stream is tool-free and bounded')

let finishError = null
try {
  await callModelText({
    async prepareCall(config) {
      return {
        config,
        stream: () => (async function* stream() {
          yield { type: 'usage', usage: { inputTokens: 9, outputTokens: 1, totalTokens: 10 } }
          yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom' } } }
        })(),
      }
    },
  }, {
    model: { provider: 'p', model: 'm' }, system: 's', prompt: 'p', maxTokens: 10, purpose: 'test.error',
  })
} catch (error) {
  finishError = error
}
check(finishError?.code === 'error' && finishError.message === 'boom' && finishError.usage.totalTokens === 10,
  'terminal error finish rejects with usage collected before the failure')

let missingError = null
try {
  await callModelText(undefined, {
    model: { provider: 'p', model: 'm' }, system: 's', prompt: 'p', maxTokens: 10, purpose: 'test.missing',
  })
} catch (error) {
  missingError = error
}
check(missingError?.message === 'LLM service unavailable', 'missing LLM service rejects without throwing synchronously')

const abortController = new AbortController()
let cancelledError = null
const pending = callModelText({
  prepareCall(_config, signal) {
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      })
    })
  },
}, {
  model: { provider: 'p', model: 'm' }, system: 's', prompt: 'p', maxTokens: 10,
  purpose: 'test.cancel', signal: abortController.signal,
})
setTimeout(() => abortController.abort(), 10)
try { await pending } catch (error) { cancelledError = error }
check(cancelledError?.code === 'aborted' && cancelledError?.name === 'AbortError'
  && cancelledError.usage.totalTokens === 0, 'prepareCall cancellation normalizes to aborted with zero usage')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — shared LLM model resolution, tool-free bounded calls and separate usage ledger passed')
