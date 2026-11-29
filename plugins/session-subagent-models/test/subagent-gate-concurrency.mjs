/**
 * Subpackage-level coverage for the fixes that are not exercised by the root
 * gate test: duplicate-route collapse, write-once projection awareness, and
 * a shared question that survives the first caller's abort.
 * Run: node plugins/session-subagent-models/test/subagent-gate-concurrency.mjs
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const settle = async () => { for (let index = 0; index < 6; index += 1) await new Promise(done => setImmediate(done)) }

class MockReq {
  constructor(body) {
    this.headers = { 'content-type': 'application/json' }
    this.method = 'POST'
    this.body = body
    this.handlers = new Map()
  }
  on(event, callback) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), callback])
    return this
  }
  emit(event, ...args) { for (const callback of this.handlers.get(event) ?? []) callback(...args) }
  resume() {}
}

async function fixture({ ask, policyFor } = {}) {
  const routes = []
  const listeners = new Map()
  const writes = []
  let revision = 1
  let value = { enabled: false, allowedModels: [] }
  const sessions = ['pre', 'fresh'].map(id => ({
    id,
    header: { origin: 'human' },
    appended: [],
    append(type, data) { this.appended.push([type, data]) },
  }))
  const ctx = {
    get: name => name === 'webServer'
      ? { register(route) { routes.push(route); return () => {} }, getOrigin: () => 'http://127.0.0.1:2360' }
      : name === 'connection' ? { requestRejection: () => undefined }
        : name === 'llm' ? {
          listProviders: () => [{ id: 'alpha' }],
          listModels: async () => [{ id: 'fast' }],
          resolveModelInfo: async () => ({}),
        } : undefined,
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    on(name, handler) {
      listeners.set(name, [...(listeners.get(name) ?? []), handler])
      return () => {}
    },
    settings: {
      describe: () => [{ ns: 'subagent-model-selection-settings', revision, value }],
      async update(ns, patch, expected) {
        writes.push({ ns, patch, expected })
        if (expected !== revision) throw Object.assign(new Error('conflict'), { code: 'SETTINGS_CONFLICT' })
        revision += 1
        value = patch
      },
    },
    sessions: { list: () => sessions },
    sessionProjections: {
      checkpoint: session => ({ subagentModelSelectionPolicy: { ver: 1, seq: 0, val: policyFor?.(session) ?? null } }),
    },
    userQuestions: { ask: ask ?? (async request => ({ answers: [{ id: request.questions[0].id, selected: ['alpha/fast'] }] })) },
    webServer: { register(route) { routes.push(route); return () => {} } },
    connection: { requestRejection: () => undefined },
  }
  const { apply } = await import(`${pathToFileURL(resolve(root, 'plugins/session-subagent-models/index.js')).href}?concurrency=${Date.now()}-${Math.random()}`)
  apply(ctx)
  await settle()
  return {
    gate: listeners.get('tools/pre-execute')[0],
    writes,
    sessions,
    get value() { return value },
    async post(entry) {
      const req = new MockReq(JSON.stringify(entry))
      const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text ?? '' } }
      const pending = routes.find(item => item.path === '/subagent-models/global').handler(req, res)
      req.emit('data', req.body)
      req.emit('end')
      await pending
      return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
    },
  }
}

const agent = () => ({ session: { id: 'fresh', header: { origin: 'human' } } })
const execFor = signal => ({ name: 'subagent', agent: agent(), arguments: {}, signal })
const allow = () => async () => ({ kind: 'allow' })

// Duplicate routes are collapsed before the write; a session with an existing policy is left alone.
const saved = await fixture({ policyFor: session => session.id === 'pre' ? [{ provider: 'alpha', model: 'fast' }] : null })
const response = await saved.post({ enabled: true, routes: [{ provider: 'alpha', model: 'fast' }, { provider: 'alpha', model: 'fast' }] })
check(response.status === 200 && response.data.ok, 'panel save with duplicate routes succeeds')
check(saved.value.allowedModels.length === 1, 'duplicate routes are collapsed before the settings write')
check(saved.sessions.find(item => item.id === 'pre').appended.length === 0, 'a session with a recorded policy gets no duplicate event')
check(saved.sessions.find(item => item.id === 'fresh').appended.length === 1, 'a session without a policy gets the event')

// Concurrent delegations share one global question; aborting the first caller cannot deny the rest.
let answerQuestion
const pendingQuestion = new Promise(done => { answerQuestion = done })
const askRequests = []
const concurrent = await fixture({ ask: request => { askRequests.push(request); return pendingQuestion } })
const firstController = new AbortController()
const firstExec = execFor(firstController.signal)
const survivorPending = concurrent.gate(execFor(new AbortController().signal), allow())
const abortedPending = concurrent.gate(firstExec, allow())
await settle()
check(askRequests.length === 1, 'concurrent delegations ask once')
check(askRequests[0].agent === undefined, 'the question is global rather than pinned to the first agent')
firstController.abort()
await settle()
check(!askRequests[0].signal.aborted, 'the shared question keeps its own signal after caller abort')
answerQuestion({ answers: [{ id: 'global-subagent-models', selected: ['alpha/fast'] }] })
check((await abortedPending).kind === 'cancel', 'the aborted caller is cancelled')
check((await survivorPending).kind === 'allow', 'the survivor is allowed')
check(concurrent.writes.length === 1, 'the shared answer is written once')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — dedupe, projection-aware sync and shared-question cancellation passed')
