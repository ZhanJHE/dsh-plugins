/**
 * Global subagent models: one blocking selection, global setting, live policy.
 * Run: node test/subagent-gate.mjs
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const settle = async () => { for (let index = 0; index < 6; index += 1) await new Promise(done => setImmediate(done)) }

class MockReq {
  constructor(body, method = 'POST') {
    this.headers = { 'content-type': 'application/json' }
    this.method = method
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

const agentFor = (origin = 'human') => ({ session: { id: 'current', header: { origin } } })
const execFor = (name, agent) => ({ name, agent, arguments: {}, signal: new AbortController().signal })
const next = () => async () => ({ kind: 'allow' })

async function fixture({ settingsValue = { enabled: false, allowedModels: [] }, selected = ['alpha/fast'], sessions, ask } = {}) {
  const routes = []
  const listeners = new Map()
  const settingsWrites = []
  let revision = 1
  let value = settingsValue
  const liveSessions = sessions ?? [{
    id: 'current',
    header: { origin: 'human' },
    appended: [],
    append(type, data) { this.appended.push([type, data]) },
  }]
  const webServer = {
    register(route) { routes.push(route); return () => {} },
    getOrigin: () => 'http://127.0.0.1:2360',
  }
  const services = {
    llm: {
      listProviders: () => [{ id: 'alpha' }, { id: 'beta' }],
      listModels: async id => id === 'alpha' ? [{ id: 'fast' }, { id: 'slow' }] : [{ id: 'tiny' }],
      resolveModelInfo: async () => ({}),
    },
  }
  const ctx = {
    get: name => name === 'webServer' ? webServer
      : name === 'connection' ? { requestRejection: () => undefined }
        : services[name],
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    on(name, handler) {
      listeners.set(name, [...(listeners.get(name) ?? []), handler])
      return () => {}
    },
    settings: {
      describe: () => [{ ns: 'subagent-model-selection-settings', revision, value }],
      async update(ns, patch, expected) {
        settingsWrites.push([ns, patch, expected])
        if (expected !== revision) {
          const error = new Error('conflict')
          error.code = 'SETTINGS_CONFLICT'
          throw error
        }
        revision += 1
        value = patch
      },
    },
    sessions: { list: () => liveSessions },
    userQuestions: { ask: ask ?? (async request => ({ answers: [{ id: request.questions[0].id, selected }] })) },
    webServer,
    connection: { requestRejection: () => undefined },
    logger: { warn() {}, error() {} },
  }
  const { apply } = await import(`${asUrl('plugins/session-subagent-models/index.js')}?global-gate=${Date.now()}-${Math.random()}`)
  apply(ctx)
  await settle()
  const gate = listeners.get('tools/pre-execute')[0]
  const route = path => routes.find(item => item.path === path)
  async function post(entry, path) {
    const req = new MockReq(JSON.stringify(entry))
    const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text ?? '' } }
    const pending = route(path).handler(req, res)
    req.emit('data', req.body)
    req.emit('end')
    await pending
    return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
  }
  return { gate, post, settingsWrites, liveSessions, get value() { return value } }
}

// First delegation asks once, writes global setting and records the live policy.
const first = await fixture()
const firstDecision = await first.gate(execFor('subagent', agentFor()), next())
check(firstDecision.kind === 'allow', 'delegation resumes after global selection')
check(first.value.enabled === true && first.value.allowedModels[0].model === 'fast', 'global setting is written')
check(first.liveSessions[0].appended.some(([type]) => type === 'subagent/model-selection-policy'), 'current session receives the policy event')
const secondDecision = await first.gate(execFor('subagent', agentFor()), next())
check(secondDecision.kind === 'allow' && first.settingsWrites.length === 1, 'configured allowlist is reused')

// Empty selection cancels the call.
const empty = await fixture({ selected: [] })
const blocked = await empty.gate(execFor('subagent', agentFor()), next())
check(blocked.kind === 'deny' && blocked.info.code === 'no_routes', 'empty selection denies the call')

// Subagents never trigger the question.
const child = await fixture()
await child.gate(execFor('subagent', agentFor('subagent')), next())
check(child.settingsWrites.length === 0, 'subagent delegation is not gated')

// Panel save writes the global setting and applies to live sessions.
const panel = await fixture()
const saved = await panel.post({ enabled: true, routes: [{ provider: 'beta', model: 'tiny' }] }, '/subagent-models/global')
check(saved.status === 200 && saved.data.ok, 'panel save succeeds')
check(panel.value.allowedModels[0].model === 'tiny', 'panel save updates the global setting')
check(panel.liveSessions[0].appended.length === 1, 'panel save appends the live policy')
const badSave = await panel.post({ enabled: true }, '/subagent-models/global')
check(badSave.status === 400, 'panel save rejects an empty route list')

// Concurrent delegations share one global question; the first caller's abort is not contagious.
let answerQuestion
const sharedQuestion = new Promise(done => { answerQuestion = done })
const askRequests = []
const concurrent = await fixture({ ask: request => { askRequests.push(request); return sharedQuestion } })
const firstController = new AbortController()
const firstExec = execFor('subagent', agentFor())
firstExec.signal = firstController.signal
const secondPending = concurrent.gate(execFor('subagent', agentFor()), next())
const firstPending = concurrent.gate(firstExec, next())
await settle()
check(askRequests.length === 1, 'concurrent delegations share one question')
const askRequest = askRequests[0]
check(askRequest.agent === undefined, 'the question is not pinned to the first caller agent')
check(askRequest.signal !== firstExec.signal && !askRequest.signal.aborted, 'the gate owns the question signal')
firstController.abort()
await settle()
check(!askRequest.signal.aborted, 'the first caller abort does not cancel the shared question')
answerQuestion({ answers: [{ id: 'global-subagent-models', selected: ['alpha/fast'] }] })
const abortedDecision = await firstPending
check(abortedDecision.kind === 'cancel', 'the aborted caller is cancelled')
const survivorDecision = await secondPending
check(survivorDecision.kind === 'allow', 'the other delegation is not denied by the first abort')
check(concurrent.settingsWrites.length === 1, 'the shared answer is written once')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — global subagent models gate and panel save passed')
