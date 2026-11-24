import { OllamaAdapter } from '../index.js'

const settings = {
  provider: 'ollama-local',
  displayName: 'Ollama 本地',
  baseURL: 'http://127.0.0.1:11434/v1',
  timeoutMs: 120000,
  listTimeoutMs: 5000,
  listTtlMs: 10000,
  defaultReasoningEffort: 'off',
  models: [{ id: 'qwen3:8b', name: 'Qwen3 8B', contextWindow: 40960, maxTokens: 8192, reasoning: true }]
}

const adapter = new OllamaAdapter(settings, console)
const tools = [{
  name: 'get_weather',
  description: 'Get the current weather for a city.',
  parameters: {
    type: 'object',
    properties: { city: { type: 'string', description: 'City name' } },
    required: ['city']
  }
}]
let sawToolCall = false
let argumentsText = ''
for await (const chunk of adapter.stream({
  provider: 'ollama-local',
  model: 'qwen3:8b',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Use the get_weather tool for city 广州.' }] }],
  tools,
  maxTokens: 256
})) {
  if (chunk.type === 'tool-call-delta') { sawToolCall = true; argumentsText += chunk.argumentsDelta }
  if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
    console.log('TOOL CALL:', JSON.stringify(chunk.block))
  }
  if (chunk.type === 'finish') console.log('FINISH:', JSON.stringify(chunk.reason))
}
console.log('SAW TOOL CALL:', sawToolCall, 'ARGS:', argumentsText)
