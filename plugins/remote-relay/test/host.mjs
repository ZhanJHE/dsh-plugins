/**
 * Host wiring check: real bridge/file startup, secret handoff, closure-scoped
 * relay tools, request correlation and completion notification fan-out.
 * Run: node plugins/remote-relay/test/host.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, REMOTE_UI_PATH } from '../index.js'
import { endpointPath, getStatus, getUpdates, readEndpoint, sendMessage } from '../cli-lib.js'

const oldHome = process.env.DSH_HOME
const home = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-host-'))
process.env.DSH_HOME = home
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const waitFor = async (predicate, timeout = 3000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return
    await sleep(25)
  }
  throw new Error('timed out waiting for host wiring')
}

try {
  const listeners = new Map()
  const disposers = []
  const items = [
    { sessionId: 'target', updatedAt: 20, running: false },
    { sessionId: 'sub', origin: 'subagent', updatedAt: 30, running: false },
    { sessionId: 'side-chat', origin: 'side', updatedAt: 35, running: false },
    { sessionId: 'rewind-work', origin: 'rewind', updatedAt: 15, running: false },
    { sessionId: 'archived', updatedAt: 40, running: false },
  ]
  const logs = new Map()
  const prompts = []
  let relayRoute
  const titles = { target: '目标工作', relay: '远程中转助理' }
  const sessionController = {
    async list() { return { items: [...items] } },
    async create() {
      const sessionId = 'relay'
      if (!items.some(item => item.sessionId === sessionId)) {
        items.push({ sessionId, updatedAt: 10, running: false })
      }
      return { sessionId }
    },
    async rename(request) { return { sessionId: request.sessionId, title: request.title } },
    async prompt(request) { prompts.push(request); return { accepted: true } },
  }
  const sessionQuery = {
    async readTitle(id) { return titles[id] ?? '' },
    async readSession(id) { return { events: logs.get(id) ?? [] } },
  }
  const ctx = {
    sessionController,
    sessionQuery,
    workspaceRegistry: { archivedSessionIds: ['archived'] },
    get(name) {
      if (name !== 'webServer') return undefined
      return {
        register(route) {
          relayRoute = route
          return () => {}
        },
      }
    },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
      return disposer
    },
    on(name, listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener])
      return () => {}
    },
  }
  apply(ctx)
  assert.equal(relayRoute?.path, REMOTE_UI_PATH)
  assert.equal(relayRoute?.kind, 'exact')
  assert.equal(relayRoute?.auth, 'required')
  await waitFor(() => existsSync(endpointPath()))
  const endpoint = readEndpoint()
  const status = await getStatus(endpoint)
  assert.equal(status.relaySessionId, 'relay')
  assert.equal(items.filter(item => item.sessionId === 'relay').length, 1, 'relay session reused')

  // The bridge posts a user message into the relay session.
  const posted = await sendMessage(endpoint, '请检查目标会话')
  assert.equal(posted.sessionId, 'relay')
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].content[0].text, '请检查目标会话')
  assert.match(prompts[0].requestId, /^remote-relay-user-/u)
  assert.equal(prompts[0].requestId.length > 0, true)

  const invokeUi = async query => {
    let body
    const res = {
      statusCode: 0,
      writableEnded: false,
      setHeader() {},
      end(chunk) {
        body = JSON.parse(String(chunk))
        this.writableEnded = true
      },
    }
    await relayRoute.handler({ method: 'GET', url: `${REMOTE_UI_PATH}${query}`, headers: {} }, res)
    return { status: res.statusCode, body }
  }
  const initialUi = await invokeUi('?after=0')
  assert.equal(initialUi.status, 200)
  assert.equal(initialUi.body.ok, true)
  assert.equal(initialUi.body.connected, true, 'CLI polling marks the remote terminal connected')
  assert.equal(initialUi.body.relaySessionId, 'relay')
  assert.equal(typeof initialUi.body.epoch, 'string')
  assert.equal(JSON.stringify(initialUi.body).includes(endpoint.token), false)
  const statusUi = await invokeUi('?status=1')
  assert.equal(statusUi.body.events, undefined, 'status-only polling omits the transcript')

  // Trigger agent/created exactly as DSH does and inspect its agent-scoped world.
  const registered = new Map()
  const restrictions = []
  const guards = []
  let root = null
  const sections = []
  const scopedDisposers = []
  const agentCtx = {
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') scopedDisposers.push(disposer)
      return disposer
    },
    tools: {
      restrict(filter) { restrictions.push(filter); return () => {} },
      register(definition) { registered.set(definition.name, definition); return () => {} },
      guard(guard) { guards.push(guard); return () => {} },
      setRoot(registry) {
        root = registry
        for (const tool of registry.getAll()) registered.set(tool.name, tool)
        return () => { root = null; registered.clear() }
      },
    },
    systemPrompt: { section(section) { sections.push(section); return () => {} } },
  }
  for (const listener of listeners.get('agent/created') ?? []) {
    listener({ agent: { id: 'relay', ctx: agentCtx } })
  }
  assert.deepEqual([...registered.keys()].sort(), ['relay_list_sessions', 'relay_send_to_session', 'relay_wait_session'])
  assert.deepEqual(restrictions, [{ allow: [] }])
  assert.ok(root)
  assert.equal(root.get('cua_run_code'), undefined)
  assert.match(guards[0]({ name: 'cua_run_code' }), /拒绝/u)
  assert.equal(guards[0]({ name: 'relay_send_to_session' }), undefined)
  assert.equal(sections[0].name, 'remote-relay:role')

  const exec = { signal: new AbortController().signal }
  const listed = await registered.get('relay_list_sessions').execute({}, exec)
  assert.equal(listed.ok, true)
  assert.deepEqual(listed.sessions.map(item => item.sessionId), ['target', 'rewind-work'])
  assert.equal(listed.sessions[0].title, '目标工作')
  let sideRejected
  try {
    await registered.get('relay_send_to_session').execute({ sessionId: 'side-chat', message: '不应投递' }, exec)
  } catch (error) { sideRejected = error }
  assert.equal(sideRejected?.code, 'target-unavailable', 'side conversations are not relay targets')

  const sent = await registered.get('relay_send_to_session').execute(
    { sessionId: 'target', message: '执行测试任务' }, exec,
  )
  assert.equal(sent.ok, true)
  assert.equal(prompts.at(-1).sessionId, 'target')
  assert.equal(prompts.at(-1).content[0].text, '执行测试任务')
  const requestId = sent.requestId

  // While only the user message exists, waiting reports running rather than done.
  logs.set('target', [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', data: { source: { kind: 'user', rpcId: requestId }, content: [] } },
  ])
  const waiting = await registered.get('relay_wait_session').execute(
    { requestId, timeoutSeconds: 1 }, exec,
  )
  assert.equal(waiting.status, 'running')
  assert.equal(waiting.ok, false)

  // Complete the same turn; waiting sees only this request's reply.
  logs.set('target', [
    ...logs.get('target'),
    { seq: 2, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '工作结果' }] } } },
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ])
  const waited = await registered.get('relay_wait_session').execute({ requestId, timeoutSeconds: 1 }, exec)
  assert.equal(waited.status, 'completed')
  assert.equal(waited.text, '工作结果')
  assert.equal(prompts.length, 2, 'an observed wait does not enqueue a duplicate relay notification')

  // An unobserved completion pushes both the CLI completion event and a relay
  // system message. The relay's assistant message also reaches the feed.
  const sent2 = await registered.get('relay_send_to_session').execute(
    { sessionId: 'target', message: '第二个任务' }, exec,
  )
  const secondId = sent2.requestId
  logs.set('target', [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', data: { source: { kind: 'user', rpcId: secondId }, content: [] } },
    { seq: 2, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '第二轮结果' }] } } },
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ])
  for (const listener of listeners.get('session/event') ?? []) {
    listener({ id: 'target' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  }
  for (let attempt = 0; attempt < 40 && prompts.length < 4; attempt += 1) await sleep(25)
  assert.equal(prompts.length, 4, 'completion queues a relay notification prompt')
  assert.match(prompts.at(-1).requestId, /^relay-notice-/u)
  assert.match(prompts.at(-1).content[0].text, /第二轮结果/u)

  for (const listener of listeners.get('session/event') ?? []) {
    listener({ id: 'relay' }, {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: '我已向你转述结果。' }] } },
    })
  }
  const updates = await getUpdates(endpoint, 0)
  assert.ok(updates.events.some(event => event.kind === 'completion' && event.text === '第二轮结果'))
  assert.ok(updates.events.some(event => event.kind === 'assistant' && event.text === '我已向你转述结果。'))
  assert.equal(JSON.stringify(updates).includes(endpoint.token), false)
  const uiFeed = await invokeUi('?after=0')
  assert.ok(uiFeed.body.events.some(event => event.kind === 'user' && event.text === '请检查目标会话'))
  assert.ok(uiFeed.body.events.some(event => event.kind === 'assistant' && event.text === '我已向你转述结果。'))
  assert.ok(uiFeed.body.launcherPath.endsWith(process.platform === 'win32' ? 'dsh-remote.cmd' : 'dsh-remote'))

  // A waiting call is woken by the durable turn/end instead of polling the whole log.
  const sent3 = await registered.get('relay_send_to_session').execute(
    { sessionId: 'target', message: '等待唤醒' }, exec,
  )
  const thirdId = sent3.requestId
  logs.set('target', [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', data: { source: { kind: 'user', rpcId: thirdId }, content: [] } },
  ])
  const waitStarted = Date.now()
  const lateWait = registered.get('relay_wait_session').execute({ requestId: thirdId, timeoutSeconds: 3 }, exec)
  await sleep(80)
  logs.set('target', [
    ...logs.get('target'),
    { seq: 2, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '唤醒结果' }] } } },
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ])
  for (const listener of listeners.get('session/event') ?? []) {
    listener({ id: 'target' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  }
  const woken = await lateWait
  assert.equal(woken.status, 'completed')
  assert.equal(woken.text, '唤醒结果')
  assert.ok(Date.now() - waitStarted < 1500, 'the wait was woken promptly by turn/end rather than sleeping to timeout')

  // The pending table is bounded for live requests; older completed records are
  // evicted first, and a full table refuses new work instead of dropping live waits.
  for (let index = 0; index < 200; index += 1) {
    const bulk = await registered.get('relay_send_to_session').execute(
      { sessionId: 'target', message: `批量任务 ${index}` }, exec,
    )
    assert.equal(bulk.ok, true)
  }
  let limited
  try {
    await registered.get('relay_send_to_session').execute({ sessionId: 'target', message: '超出上限' }, exec)
  } catch (error) { limited = error }
  assert.equal(limited?.code, 'pending-limit', 'a full pending table refuses a new request')

  for (const dispose of disposers.reverse()) await dispose()
  assert.equal(existsSync(endpointPath()), false, 'teardown removes the endpoint descriptor')
  console.log('OK — remote-relay host bridge, scoped tools, request tracking and completion fan-out passed')
} finally {
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  rmSync(home, { recursive: true, force: true })
}
