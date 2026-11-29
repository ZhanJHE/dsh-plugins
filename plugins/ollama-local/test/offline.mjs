/**
 * Offline regression for @local/dsh-ollama-local.
 *
 * Every fetch is mocked: this suite never contacts a real Ollama daemon and is
 * safe to run while the plugin is disabled.
 */
import assert from 'node:assert/strict'
import { OllamaAdapter, apply } from '../index.js'

const provider = 'ollama-local'
const baseURL = 'http://127.0.0.1:1/v1' // unreachable on purpose; fetch is mocked
const originalFetch = globalThis.fetch

const settings = {
  provider,
  displayName: 'Ollama 本地（离线测试）',
  baseURL,
  timeoutMs: 1000,
  listTimeoutMs: 100,
  listTtlMs: 10000,
  defaultReasoningEffort: 'off',
  models: [{ id: 'qwen3:8b', name: 'Qwen3 8B', reasoning: true, contextWindow: 40960, maxTokens: 8192 }]
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function sseResponse(chunks) {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

function makeAdapter(emit = () => {}) {
  return new OllamaAdapter(settings, console, { emit })
}

try {
  // 1. catalog: fetched once inside TTL, change detection publishes models-updated.
  {
    const events = []
    const adapter = makeAdapter((name, route) => events.push([name, route]))
    let listing = [{ id: 'qwen3:8b' }, { id: 'zhtrans:latest' }]
    let calls = 0
    globalThis.fetch = async () => { calls += 1; return jsonResponse({ data: listing }) }

    const first = await adapter.listModels(provider)
    assert.deepEqual(first.map(model => model.id), ['qwen3:8b', 'zhtrans:latest'])
    assert.equal(first.every(model => model.provider === provider), true)
    assert.equal(first.find(model => model.id === 'qwen3:8b').name, 'Qwen3 8B')
    assert.equal(calls, 1)
    assert.deepEqual(events, [['llm/models-updated', provider]])

    await adapter.listModels(provider)
    assert.equal(calls, 1, 'TTL cache should prevent a second fetch')

    adapter.cachedAt = 0
    listing = [{ id: 'qwen3:8b' }]
    await adapter.listModels(provider)
    assert.equal(calls, 2)
    assert.equal(events.length, 2, 'a changed id list must publish another update')

    adapter.cachedAt = 0
    await adapter.listModels(provider)
    assert.equal(events.length, 2, 'an unchanged id list must stay silent')
    console.log('PASS catalog cache + models-updated')
  }

  // 2. catalog failure is surfaced as a throw (Host isolates it into a failure row).
  {
    const adapter = makeAdapter()
    globalThis.fetch = async () => jsonResponse({ data: [] })
    await assert.rejects(() => adapter.listModels(provider), /ollama-local/)
    console.log('PASS catalog failure')
  }

  // 3. full stream: text, reasoning, tool call, usage, finish ordering and chunk ids.
  {
    const adapter = makeAdapter()
    globalThis.fetch = async () => sseResponse([
      { choices: [{ index: 0, delta: { content: '你' } }] },
      { choices: [{ index: 0, delta: { reasoning: '想', content: '好' } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: 'get_weather', arguments: '{"city":' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', function: { arguments: '"广州"}' } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
    ])

    const chunks = await collect(adapter.stream({
      provider, model: 'qwen3:8b',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    }))
    const types = chunks.map(chunk => chunk.type)
    assert.ok(types.includes('text-delta'))
    assert.ok(types.includes('reasoning-delta'))
    assert.ok(types.filter(type => type === 'tool-call-delta').length === 2)
    for (const delta of chunks.filter(chunk => chunk.type === 'tool-call-delta')) {
      assert.equal(typeof delta.id, 'string')
      assert.ok(delta.id.length > 0, 'tool-call-delta.id is required by StreamChunk')
    }
    const toolBlock = chunks.find(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
    assert.equal(toolBlock.block.id, 'call_1')
    assert.equal(toolBlock.block.arguments, '{"city":"广州"}')
    const usageIndex = types.indexOf('usage')
    const finishIndex = types.indexOf('finish')
    assert.ok(usageIndex !== -1 && usageIndex < finishIndex, 'usage must precede finish')
    assert.equal(chunks[finishIndex].reason.kind, 'tool-calls')
    assert.equal(chunks.filter(chunk => chunk.type === 'finish').length, 1)
    console.log('PASS stream text/reasoning/tool-call/usage/finish')
  }

  // 4. empty completion is an error, not a silent successful answer.
  {
    const adapter = makeAdapter()
    globalThis.fetch = async () => sseResponse([
      { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 3, completion_tokens: 0 } }
    ])
    const chunks = await collect(adapter.stream({
      provider, model: 'qwen3:8b',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    }))
    const finish = chunks.find(chunk => chunk.type === 'finish')
    assert.equal(finish.reason.kind, 'error')
    assert.equal(finish.reason.failure.code, 'EMPTY_RESPONSE')
    assert.equal(chunks.some(chunk => chunk.type === 'usage'), false)
    console.log('PASS empty completion -> EMPTY_RESPONSE')
  }

  // 5. a stop with real content stays a normal success.
  {
    const adapter = makeAdapter()
    globalThis.fetch = async () => sseResponse([
      { choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }] }
    ])
    const chunks = await collect(adapter.stream({
      provider, model: 'qwen3:8b',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    }))
    assert.equal(chunks.find(chunk => chunk.type === 'finish').reason.kind, 'stop')
    console.log('PASS non-empty stop stays stop')
  }

  // 6. an already-aborted signal is honored without issuing any request.
  {
    const adapter = makeAdapter()
    let fetched = false
    globalThis.fetch = async () => { fetched = true; return sseResponse([]) }
    const controller = new AbortController()
    controller.abort()
    const chunks = await collect(adapter.stream({
      provider, model: 'qwen3:8b', signal: controller.signal,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    }))
    assert.equal(fetched, false)
    const finish = chunks.find(chunk => chunk.type === 'finish')
    assert.equal(finish.reason.kind, 'aborted')
    assert.equal(finish.reason.failure.code, 'ABORTED')
    console.log('PASS pre-aborted signal')
  }

  // 7. abandoning the generator mid-stream removes the abort listener.
  {
    const adapter = makeAdapter()
    let added = 0
    let removed = 0
    const signal = {
      aborted: false,
      addEventListener() { added += 1 },
      removeEventListener() { removed += 1 }
    }
    globalThis.fetch = async () => sseResponse([
      { choices: [{ index: 0, delta: { content: 'OK' } }] }
    ])
    const iterator = adapter.stream({
      provider, model: 'qwen3:8b', signal,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    })[Symbol.asyncIterator]()
    const first = await iterator.next()
    assert.equal(first.done, false)
    await iterator.return()
    assert.equal(added, 1)
    assert.equal(removed, 1, 'an abandoned generator must detach its abort listener')
    console.log('PASS abandoned-stream cleanup')
  }

  // 8. apply validates configuration and returns the registration disposer.
  {
    let registered
    const ctx = {
      logger: { info() {}, warn() {}, error() {} },
      llm: {
        registerAdapter(routes, adapter) {
          registered = { routes, adapter }
          return () => { registered = undefined }
        }
      }
    }
    assert.throws(() => apply(ctx, { provider: '', baseURL }), /provider/)
    assert.throws(() => apply(ctx, { provider, baseURL: 'not-a-url' }), /baseURL/)
    assert.throws(() => apply(ctx, { provider, baseURL, timeoutMs: 0 }), /timeoutMs/)
    assert.throws(() => apply(ctx, { provider, baseURL, models: [{}] }), /models/)
    const dispose = apply(ctx, { provider, baseURL })
    assert.deepEqual(registered.routes, [provider])
    dispose()
    assert.equal(registered, undefined)
    console.log('PASS apply validation + disposer')
  }

  console.log('OFFLINE TESTS: ALL PASS')
} finally {
  globalThis.fetch = originalFetch
}
