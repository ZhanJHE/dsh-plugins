import { OllamaAdapter } from '../index.js'

const settings = {
  provider: 'ollama-local',
  displayName: 'Ollama 本地',
  baseURL: 'http://127.0.0.1:11434/v1',
  timeoutMs: 120000,
  listTimeoutMs: 5000,
  listTtlMs: 10000,
  defaultReasoningEffort: 'off',
  models: [
    { id: 'qwen3:8b', name: 'Qwen3 8B（本地）', contextWindow: 40960, maxTokens: 8192, reasoning: true },
    { id: 'zhtrans8b:latest', name: '中文翻译 8B（本地）', contextWindow: 40960, maxTokens: 8192 },
    { id: 'zhtrans:latest', name: '中文翻译 4B（本地）', contextWindow: 8192, maxTokens: 2048 }
  ]
}

const adapter = new OllamaAdapter(settings, console)
const provider = settings.provider
const models = await adapter.listModels(provider)
console.log('MODELS:', models.map(model => `${model.id} | ${model.name}`).join(', '))
if (!models.some(model => model.id === 'qwen3:8b')) throw new Error('qwen3:8b missing from catalog')

const info = await adapter.resolveModel(provider, 'qwen3:8b')
console.log('MODEL INFO:', JSON.stringify(info))

let text = ''
let chunkTypes = new Set()
for await (const chunk of adapter.stream({
  provider,
  model: 'qwen3:8b',
  messages: [{ role: 'user', content: [{ type: 'text', text: '只回复 OK 两个字母，不要其他内容。' }] }],
  maxTokens: 32
})) {
  chunkTypes.add(chunk.type)
  if (chunk.type === 'text-delta') text += chunk.text
  if (chunk.type === 'finish') console.log('FINISH:', JSON.stringify(chunk.reason))
}
console.log('CHUNK TYPES:', [...chunkTypes].join(', '))
console.log('TEXT:', JSON.stringify(text.slice(0, 300)))
if (!text.trim()) throw new Error('empty model output')
if (!chunkTypes.has('finish')) throw new Error('no terminal finish chunk')
