import { OllamaAdapter } from '../index.js'

const settings = {
  provider: 'ollama-local',
  displayName: 'Ollama (local)',
  baseURL: 'http://127.0.0.1:11434/v1',
  timeoutMs: 120000,
  listTimeoutMs: 5000,
  listTtlMs: 10000,
  defaultReasoningEffort: 'off',
  models: [
    { id: 'qwen3.5-local:4b', name: 'Qwen3.5 4B (local)', contextWindow: 65536, maxTokens: 8192, reasoning: true, reasoningEffort: 'low' }
  ]
}

const adapter = new OllamaAdapter(settings, console)
const provider = settings.provider
const models = await adapter.listModels(provider)
console.log('MODELS:', models.map(model => model.id).join(', '))
if (!models.some(model => model.id === 'qwen3.5-local:4b')) throw new Error('model missing from catalog')

const info = await adapter.resolveModel(provider, 'qwen3.5-local:4b')
console.log('MODEL INFO:', JSON.stringify(info))
if (info.reasoning?.defaultEffort !== 'low') throw new Error('default effort should be low')
if (info.context.contextWindow !== 65536) throw new Error('context window should be 65536')

async function ask(reasoningEffort) {
  let text = ''
  let hasReasoning = false
  for await (const chunk of adapter.stream({
    provider,
    model: 'qwen3.5-local:4b',
    messages: [{ role: 'user', content: [{ type: 'text', text: '只回复 OK' }] }],
    maxTokens: 512,
    ...reasoningEffort === undefined ? {} : { reasoningEffort }
  })) {
    if (chunk.type === 'text-delta') text += chunk.text
    if (chunk.type === 'reasoning-delta') hasReasoning = true
    if (chunk.type === 'finish') console.log(`FINISH(${reasoningEffort ?? 'default'}):`, JSON.stringify(chunk.reason))
  }
  return { text, hasReasoning }
}

const defaultRun = await ask(undefined)
console.log('DEFAULT:', JSON.stringify(defaultRun))
if (!defaultRun.text.trim() || !defaultRun.hasReasoning) throw new Error('default run must think and answer')

const offRun = await ask('off')
console.log('OFF:', JSON.stringify(offRun))
if (offRun.hasReasoning) throw new Error('off must disable thinking')

const tools = [{
  name: 'get_weather',
  description: 'Get the current weather for a city.',
  parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
}]
let toolBlock
for await (const chunk of adapter.stream({
  provider,
  model: 'qwen3.5-local:4b',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Use get_weather for 广州.' }] }],
  tools,
  maxTokens: 256
})) {
  if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') toolBlock = chunk.block
  if (chunk.type === 'finish') console.log('TOOL FINISH:', JSON.stringify(chunk.reason))
}
console.log('TOOL CALL:', JSON.stringify(toolBlock))
if (!toolBlock) throw new Error('no tool call')
