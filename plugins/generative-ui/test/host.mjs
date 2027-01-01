/**
 * Host integration checks for Generative UI with deterministic fake LLM.
 * Run: node plugins/generative-ui/test/host.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createGenerativeUiHandler, createGenerativeUiServices, PURPOSE, ROUTE_PATH,
} from '../index.js'
import { createGenerativeUiStore } from '../store.js'

const root = mkdtempSync(join(tmpdir(), 'generative-ui-host-'))
const failures = []
const warnings = []
const check = (ok, message) => {
  if (!ok) { failures.push(message); console.error(`FAIL ${message}`) }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const store = createGenerativeUiStore({ file: join(root, 'generative-ui.json') })
const simpleSpec = {
  schema: 'genui/v1', title: '比较', layout: 'grid', components: [
    { type: 'card', title: '结论', body: 'A 最快，B 最稳。' },
    { type: 'bar-chart', title: '速度', data: [{ label: 'A', value: 95 }, { label: 'B', value: 80 }], unit: 'ms' },
  ],
}
let mode = 'ready'
let responseText = JSON.stringify({ useUi: true, summary: '比较摘要', spec: simpleSpec })
let captured = null
let prepareStarted
const llm = {
  async prepareCall(config, signal) {
    captured = { config }
    if (mode === 'delay') {
      prepareStarted = true
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })
    }
    return {
      config,
      stream(options) {
        captured.options = options
        return (async function* stream() {
          if (mode === 'fail') {
            yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 20, totalTokens: 140 } }
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'synthetic UI failure' } } }
            return
          }
          yield { type: 'text-delta', text: responseText }
          yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 20, totalTokens: 140 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
  },
}
const ctx = {
  get: () => undefined,
  logger: { warn(...args) { warnings.push(args.join(' ')) } },
}
const services = createGenerativeUiServices({ store, llm, ctx })
const session = {
  id: 's1', header: { id: 's1', cwd: 'C:/project' },
  requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }),
}
const messages = [
  { seq: 10, role: 'user', text: '比较方案 A 和 B。' },
  { seq: 11, role: 'assistant', text: '方案 A 最快，方案 B 最稳。可以用图表直观比较。' },
]

function emitTurn(targetSession, turn, reason = 'completed', seqBase = 10) {
  services.track(targetSession, {
    type: 'user/message', seq: seqBase, data: { content: messages[0].text, source: { kind: 'user' } },
  })
  services.track(targetSession, {
    type: 'assistant/message', seq: seqBase + 1, data: { message: { content: messages[1].text } },
  })
  services.track(targetSession, {
    type: 'turn/end', seq: seqBase + 2, data: { turn, reason: { kind: reason } },
  })
}

async function waitFor(predicate, label) {
  const deadline = Date.now() + 2500
  let current = await store.refresh()
  while (Date.now() < deadline) {
    current = await store.refresh()
    if (predicate(current)) return current
    await sleep(20)
  }
  check(false, label)
  return current
}

function request(handler, method, url) {
  const req = { method, url }
  const res = {
    statusCode: 0, headers: {}, writableEnded: false,
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value; this.writableEnded = true },
  }
  return Promise.resolve(handler(req, res)).then(() => ({
    status: res.statusCode, body: JSON.parse(res.body || '{}'),
  }))
}

try {
  const handler = createGenerativeUiHandler({ store })
  const empty = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1&turn=1`)
  check(empty.status === 200 && empty.body.record === null && empty.body.usage.calls === 0,
    'empty store answers with no UI record and zero usage')

  emitTurn(session, 1)
  let state = await waitFor(snapshot => snapshot.usage.calls === 1
    && snapshot.records.some(record => record.turn === 1), 'completed turn did not produce a UI record')
  let record = state.records.find(item => item.turn === 1)
  check(record?.status === 'ready' && record.spec.components.length === 2 && record.fallbackText === '比较摘要',
    'ready record keeps the validated spec and summary')
  check(record?.usage.totalTokens === 140 && state.usage.totalTokens === 140,
    'the extra UI token cost is recorded per record and in the ledger')
  check(captured.config.maxTokens === 800 && captured.config.temperature === 0,
    'auxiliary UI call uses bounded maxTokens and deterministic temperature')
  check(captured.options.system.includes('genui/v1') && captured.options.purpose === PURPOSE
    && !('tools' in captured.options), 'auxiliary UI call is tool-free and purpose-labelled')

  const exact = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1&turn=1`)
  check(exact.status === 200 && exact.body.record.status === 'ready' && exact.body.record.spec.title === '比较',
    'authenticated route handler returns the normalized UI record')
  const latest = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1`)
  check(latest.status === 200 && latest.body.record.turn === 1, 'route without turn returns the latest session record')
  const noSession = await request(handler, 'GET', ROUTE_PATH)
  check(noSession.status === 200 && noSession.body.record === null && noSession.body.usage.calls === 1,
    'route exposes usage without a session')
  const badTurn = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1&turn=bad`)
  check(badTurn.status === 200 && badTurn.body.record === null, 'invalid turn does not return an unrelated record')
  const wrongMethod = await request(handler, 'POST', ROUTE_PATH)
  check(wrongMethod.status === 405 && wrongMethod.body.code === 'method-not-allowed', 'route rejects non-GET methods')

  await services.generate({ sessionId: 's1', session, turn: 1, seq: 20, messages })
  check((await store.refresh()).usage.calls === 1, 'duplicate generate for the same turn is ignored')

  const subagent = { ...session, id: 'sub', header: { id: 'sub', origin: 'subagent' } }
  emitTurn(subagent, 2)
  services.track(session, {
    type: 'user/message', seq: 30, data: { content: messages[0].text, source: { kind: 'user' } },
  })
  services.track(session, { type: 'assistant/message', seq: 31, data: { message: { content: messages[1].text } } })
  services.track(session, { type: 'turn/end', seq: 32, data: { turn: 2, reason: { kind: 'aborted' } } })
  await sleep(80)
  check((await store.refresh()).usage.calls === 1, 'subagent and aborted turns do not generate UI')

  responseText = JSON.stringify({ useUi: false, summary: '无需界面' })
  emitTurn(session, 3, 'completed', 40)
  state = await waitFor(snapshot => snapshot.usage.calls === 2, 'useUi:false call did not reach the ledger')
  const noUiRecord = state.records.find(item => item.turn === 3)
  check(noUiRecord?.status === 'none' && noUiRecord.spec === null && noUiRecord.usage.totalTokens === 140
    && state.usage.failedCalls === 0,
  'useUi:false stores a terminal none record for polling and token accounting')
  await services.generate({ sessionId: 's1', session, turn: 3, seq: 42, messages })
  check((await store.refresh()).usage.calls === 2, 'handled no-UI turn is not called again')

  responseText = JSON.stringify({
    useUi: true, summary: '短文本回退',
    spec: { schema: 'genui/v1', components: [{ type: 'html', html: '<script>bad</script>' }] },
  })
  emitTurn(session, 4, 'completed', 50)
  state = await waitFor(snapshot => snapshot.usage.calls === 3 && snapshot.usage.failedCalls === 1,
    'invalid UI spec did not consume the ledger')
  record = state.records.find(item => item.turn === 4)
  check(record?.status === 'fallback' && record.spec === null && record.fallbackText === '短文本回退',
    'invalid spec becomes a plain-text fallback record')

  responseText = 'not valid JSON'
  emitTurn(session, 5, 'completed', 60)
  state = await waitFor(snapshot => snapshot.usage.calls === 4 && snapshot.usage.failedCalls === 2,
    'invalid UI JSON did not reach the ledger')
  record = state.records.find(item => item.turn === 5)
  check(record?.status === 'fallback' && record.fallbackText.includes('普通文本回答'),
    'invalid JSON stores a graceful text fallback')
  check(state.usage.totalTokens === 560, 'tokens from invalid outputs are still recorded')

  mode = 'fail'
  emitTurn(session, 6, 'completed', 70)
  state = await waitFor(snapshot => snapshot.usage.calls === 5 && snapshot.usage.failedCalls === 3,
    'failed UI call did not record failed usage')
  const failedRecord = state.records.find(item => item.turn === 6)
  check(failedRecord?.status === 'fallback' && failedRecord.spec === null
    && failedRecord.fallbackText.includes('生成失败')
    && failedRecord.usage.totalTokens === 140 && state.usage.totalTokens === 700,
  'failed generation stores a text fallback with the usage reported before the error')

  mode = 'ready'
  responseText = JSON.stringify({ useUi: true, summary: '恢复', spec: { ...simpleSpec, title: '恢复界面' } })
  emitTurn(session, 7, 'completed', 80)
  state = await waitFor(snapshot => snapshot.usage.calls === 6
    && snapshot.records.some(item => item.turn === 7), 'recovered UI call did not store a record')
  record = state.records.find(item => item.turn === 7)
  check(record?.status === 'ready' && record.spec.title === '恢复界面' && state.usage.failedCalls === 3,
    'recovery stores a ready record without losing prior failure counts')
  check(state.usage.totalTokens === 840, 'recovery adds only its own tokens')

  responseText = JSON.stringify({ useUi: true, summary: '不应生成', spec: simpleSpec })
  services.track(session, {
    type: 'user/message', seq: 81, data: { content: '合成的目标续行，不是真人提问。', source: { kind: 'goal-continuation' } },
  })
  services.track(session, { type: 'assistant/message', seq: 82, data: { message: { content: messages[1].text } } })
  services.track(session, { type: 'turn/end', seq: 83, data: { turn: 8, reason: { kind: 'completed' } } })
  await sleep(80)
  state = await store.refresh()
  check(state.usage.calls === 6 && state.records.every(item => item.turn !== 8),
    'synthetic goal-continuation user messages do not generate UI')

  mode = 'delay'
  prepareStarted = false
  const lateSession = {
    id: 's2', header: { id: 's2' },
    requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }),
  }
  emitTurn(lateSession, 1, 'completed', 90)
  const prepareDeadline = Date.now() + 1000
  while (!prepareStarted && Date.now() < prepareDeadline) await sleep(10)
  check(prepareStarted, 'delayed UI call reached prepareCall before cleanup')
  services.dropSession('s2')
  await sleep(80)
  state = await store.refresh()
  check(state.usage.calls === 6 && state.records.every(item => item.sessionId !== 's2'),
    'session disposal aborts and mutes in-flight UI generation')
} catch (error) {
  check(false, `host test threw: ${error?.stack ?? error}`)
} finally {
  services.cleanup()
  const unexpected = warnings.filter(message => !message.includes('synthetic UI failure'))
  if (unexpected.length > 0) console.error(`warnings:\n${unexpected.join('\n')}`)
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — generative-ui trigger, whitelist validation, fallback, token ledger and route checks passed')
