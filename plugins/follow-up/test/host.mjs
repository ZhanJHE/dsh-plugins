/**
 * Host integration checks for Follow-up Suggestions with deterministic fake LLM
 * and temporary local storage.
 * Run: node plugins/follow-up/test/host.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createFollowUpHandler, createFollowUpServices, ROUTE_PATH,
} from '../index.js'
import { createFollowUpStore } from '../store.js'

const root = mkdtempSync(join(tmpdir(), 'follow-up-host-'))
const failures = []
const warnings = []
const check = (ok, message) => {
  if (!ok) { failures.push(message); console.error(`FAIL ${message}`) }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const store = createFollowUpStore({ file: join(root, 'follow-up.json') })
let mode = 'ok'
let responseText = JSON.stringify({ questions: ['为什么这样修复？', '下一步怎么验证？'] })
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
            yield { type: 'usage', usage: { inputTokens: 123, outputTokens: 17, totalTokens: 140 } }
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'synthetic failure' } } }
            return
          }
          yield { type: 'text-delta', text: responseText }
          yield { type: 'usage', usage: { inputTokens: 123, outputTokens: 17, totalTokens: 140 } }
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
const services = createFollowUpServices({ store, llm, ctx })
const session = {
  id: 's1', header: { id: 's1', cwd: 'C:/project' },
  requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }),
}
const messages = [
  { seq: 10, role: 'user', text: '这个测试为什么失败？' },
  { seq: 11, role: 'assistant', text: '因为测试夹具没有在结束后清理临时目录。修复清理逻辑即可。' },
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

async function waitFor(state, predicate, label) {
  const deadline = Date.now() + 2500
  let current = state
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
  const handler = createFollowUpHandler({ store })
  const empty = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1&turn=1`)
  check(empty.status === 200 && empty.body.record === null && empty.body.usage.calls === 0,
    'empty store answers with no record and zero usage')

  emitTurn(session, 1)
  let state = await waitFor(await store.refresh(), snapshot => snapshot.usage.calls === 1
    && snapshot.records.some(record => record.turn === 1), 'completed turn did not produce a suggestion record')
  check(state.records.length === 1 && state.records[0].questions.length === 2
    && state.records[0].status === 'ready', 'completed turn stores the ready questions')
  check(state.records[0].usage.totalTokens === 140 && state.usage.totalTokens === 140,
    'the extra token cost is recorded per suggestion and in the ledger')
  check(captured.config.maxTokens === 300 && captured.config.temperature === 0,
    'auxiliary call uses bounded maxTokens and deterministic temperature')
  check(captured.options.system.includes('后续提问推荐器') && captured.options.purpose === 'follow-up.suggest'
    && !('tools' in captured.options), 'auxiliary call is tool-free and purpose-labelled')

  const exact = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1&turn=1`)
  check(exact.status === 200 && exact.body.record.questions[0] === '为什么这样修复？',
    'authenticated route handler returns the suggestion record')
  const latest = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1`)
  check(latest.status === 200 && latest.body.record.turn === 1, 'route without turn returns the latest session record')
  const noSession = await request(handler, 'GET', ROUTE_PATH)
  check(noSession.status === 200 && noSession.body.record === null && noSession.body.usage.calls === 1,
    'route exposes usage without a session')
  const invalidTurn = await request(handler, 'GET', `${ROUTE_PATH}?sessionId=s1&turn=bad`)
  check(invalidTurn.status === 200 && invalidTurn.body.record === null, 'invalid turn does not return an unrelated record')
  const wrongMethod = await request(handler, 'POST', ROUTE_PATH)
  check(wrongMethod.status === 405 && wrongMethod.body.code === 'method-not-allowed', 'route rejects non-GET methods')

  await services.suggest({ sessionId: 's1', session, turn: 1, seq: 20, messages })
  check((await store.refresh()).usage.calls === 1, 'duplicate turn/end does not trigger a second model call')

  const subagent = { ...session, id: 'sub', header: { id: 'sub', origin: 'subagent' } }
  emitTurn(subagent, 2)
  const abortedMessages = { ...session }
  services.track(abortedMessages, {
    type: 'user/message', seq: 30, data: { content: messages[0].text, source: { kind: 'user' } },
  })
  services.track(abortedMessages, { type: 'assistant/message', seq: 31, data: { message: { content: messages[1].text } } })
  services.track(abortedMessages, { type: 'turn/end', seq: 32, data: { turn: 2, reason: { kind: 'aborted' } } })
  await sleep(80)
  check((await store.refresh()).usage.calls === 1, 'subagent and aborted turns do not trigger suggestions')

  responseText = 'not valid JSON'
  emitTurn(session, 3, 'completed', 40)
  state = await waitFor(await store.refresh(), snapshot => snapshot.usage.calls === 2 && snapshot.usage.failedCalls === 1,
    'invalid suggestion JSON did not consume the ledger')
  const failedParse = state.records.find(record => record.turn === 3)
  check(failedParse?.status === 'failed' && failedParse.questions.length === 0,
    'invalid suggestion JSON creates a terminal failed record without questions')
  check(failedParse?.usage.totalTokens === 140, 'failed parse record still carries its known token usage')
  check(state.usage.totalTokens === 280, 'tokens from an unusable response are still disclosed')

  mode = 'fail'
  emitTurn(session, 4, 'completed', 50)
  state = await waitFor(await store.refresh(), snapshot => snapshot.usage.calls === 3 && snapshot.usage.failedCalls === 2,
    'failed auxiliary call did not record failed usage')
  const failedCall = state.records.find(record => record.turn === 4)
  check(failedCall?.status === 'failed' && failedCall.questions.length === 0 && failedCall.usage.totalTokens === 140,
    'failed auxiliary call stores a terminal failure record with its reported usage')

  mode = 'ok'
  responseText = JSON.stringify({ questions: ['最后怎么回归？'] })
  emitTurn(session, 5, 'completed', 60)
  state = await waitFor(await store.refresh(), snapshot => snapshot.usage.calls === 4
    && snapshot.records.some(record => record.turn === 5), 'recovered auxiliary call did not store suggestions')
  check(state.usage.failedCalls === 2 && state.usage.totalTokens === 560,
    'successful recovery updates tokens without losing prior failures')
  check(state.records.find(record => record.turn === 5)?.sessionId === 's1', 'record keeps session provenance')

  responseText = JSON.stringify({ questions: [] })
  emitTurn(session, 6, 'completed', 70)
  state = await waitFor(await store.refresh(), snapshot => snapshot.usage.calls === 5,
    'valid empty suggestion call did not reach the ledger')
  const emptyResult = state.records.find(record => record.turn === 6)
  check(emptyResult?.status === 'empty' && emptyResult.questions.length === 0 && emptyResult.usage.totalTokens === 140,
    'valid empty suggestions store a terminal empty record for polling and accounting')
  check(state.usage.failedCalls === 2 && state.usage.totalTokens === 700, 'empty suggestions remain non-failed calls')

  responseText = JSON.stringify({ questions: ['不应生成'] })
  services.track(session, {
    type: 'user/message', seq: 81, data: { content: '合成的目标续行，不是真人提问。', source: { kind: 'goal-continuation' } },
  })
  services.track(session, { type: 'assistant/message', seq: 82, data: { message: { content: messages[1].text } } })
  services.track(session, { type: 'turn/end', seq: 83, data: { turn: 7, reason: { kind: 'completed' } } })
  await sleep(80)
  state = await store.refresh()
  check(state.usage.calls === 5 && state.records.every(record => record.turn !== 7),
    'synthetic goal-continuation user messages do not trigger follow-up suggestions')

  mode = 'delay'
  prepareStarted = false
  const lateSession = {
    id: 's2', header: { id: 's2' },
    requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }),
  }
  emitTurn(lateSession, 1, 'completed', 90)
  const prepareDeadline = Date.now() + 1000
  while (!prepareStarted && Date.now() < prepareDeadline) await sleep(10)
  check(prepareStarted, 'delayed auxiliary call reached prepareCall before cleanup')
  services.dropSession('s2')
  await sleep(80)
  state = await store.refresh()
  check(state.usage.calls === 5 && state.records.every(record => record.sessionId !== 's2'),
    'session disposal aborts and mutes in-flight auxiliary work')
} catch (error) {
  check(false, `host test threw: ${error?.stack ?? error}`)
} finally {
  services.cleanup()
  const unexpected = warnings.filter(message => !message.includes('synthetic failure'))
  if (unexpected.length > 0) console.error(`warnings:\n${unexpected.join('\n')}`)
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — follow-up completed-turn trigger, dedupe, token ledger, errors and route checks passed')
