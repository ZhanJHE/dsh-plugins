/**
 * Host wiring check: real bridge/file startup, secret handoff, closure-scoped
 * relay tools, request correlation and completion notification fan-out.
 * Run: node plugins/remote-relay/test/host.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, REMOTE_UI_PATH } from '../index.js'
import { endpointPath, getStatus, getUpdates, readEndpoint, sendMessage } from '../cli-lib.js'
import { FEED_FILE, LEDGER_FILE } from '../store.js'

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

  const ledgerOnDisk = JSON.parse(readFileSync(join(home, 'ck-plugin-suite', LEDGER_FILE), 'utf8'))
  assert.equal(ledgerOnDisk.version, 1)
  assert.equal(ledgerOnDisk.records.length, 200, 'the durable ledger stays capped at 200 records')
  assert.equal(JSON.stringify(ledgerOnDisk).includes('批量任务'), false, 'the ledger never stores prompt text')
  assert.equal(JSON.stringify(ledgerOnDisk).includes('唤醒结果'), false, 'the ledger never stores result text')

  for (const dispose of disposers.reverse()) await dispose()
  assert.equal(existsSync(endpointPath()), false, 'teardown removes the endpoint descriptor')
  console.log('OK — remote-relay host bridge, scoped tools, request tracking and completion fan-out passed')
} finally {
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  rmSync(home, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// Recovery, feed epoch/cursor/gap and live inbox-terminal scenarios.
// ---------------------------------------------------------------------------

function createRelayHost(shared) {
  const { logs, items, titles, onPrompt } = shared
  const listeners = new Map()
  const disposers = []
  const prompts = []
  let relayRoute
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
    async prompt(request) {
      if (onPrompt) await onPrompt(request)
      prompts.push(request)
      return { accepted: true }
    },
  }
  const sessionQuery = {
    async readTitle(id) { return titles[id] ?? '' },
    async readSession(id) {
      if (shared.readErrorFor === id) {
        const error = new Error('storage busy')
        error.code = 'EBUSY'
        throw error
      }
      if (!logs.has(id)) {
        const error = new Error(`session "${id}" not found`)
        error.code = 'session/not-found'
        throw error
      }
      return { events: logs.get(id) ?? [] }
    },
  }
  const ctx = {
    sessionController,
    sessionQuery,
    workspaceRegistry: { archivedSessionIds: [] },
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
  return {
    ctx,
    relayRoute,
    prompts,
    listeners,
    disposers,
    emit(name, payload) {
      for (const listener of listeners.get(name) ?? []) listener(payload)
    },
    emitSession(sessionId, event) {
      for (const listener of listeners.get('session/event') ?? []) listener({ id: sessionId }, event)
    },
    registerRelayAgent() {
      const registered = new Map()
      let root = null
      const scopedDisposers = []
      const agentCtx = {
        effect(fn) {
          const disposer = fn()
          if (typeof disposer === 'function') scopedDisposers.push(disposer)
          return disposer
        },
        tools: {
          restrict() { return () => {} },
          register(definition) {
            registered.set(definition.name, definition)
            return () => {}
          },
          guard() { return () => {} },
          setRoot(registry) {
            root = registry
            for (const tool of registry.getAll()) registered.set(tool.name, tool)
            return () => { root = null; registered.clear() }
          },
        },
        systemPrompt: { section() { return () => {} } },
      }
      for (const listener of listeners.get('agent/created') ?? []) {
        listener({ agent: { id: 'relay', ctx: agentCtx } })
      }
      return registered
    },
    async dispose() {
      for (const dispose of disposers.reverse()) await dispose()
      disposers.length = 0
    },
  }
}

async function activateRelayHost(shared) {
  const host = createRelayHost(shared)
  await waitFor(() => existsSync(endpointPath()), 5000)
  host.endpoint = readEndpoint()
  const status = await getStatus(host.endpoint)
  host.relaySessionId = status.relaySessionId
  host.tools = host.registerRelayAgent()
  await sleep(20)
  return host
}

const readLedgerFile = homeDir => JSON.parse(readFileSync(join(homeDir, 'ck-plugin-suite', LEDGER_FILE), 'utf8'))
const readFeedFile = homeDir => JSON.parse(readFileSync(join(homeDir, 'ck-plugin-suite', FEED_FILE), 'utf8'))
const ledgerRecord = (homeDir, requestId) => readLedgerFile(homeDir).records.find(record => record.requestId === requestId)
const completionEvents = (homeDir, requestId) =>
  readFeedFile(homeDir).events.filter(event => event.kind === 'completion' && event.requestId === requestId)

// ---- Restart recovery, notification retry/idempotency, epoch reset ----
const recoveryHome = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-recovery-'))
process.env.DSH_HOME = recoveryHome
try {
  const shared = {
    logs: new Map([['alpha', []], ['beta', []], ['gamma', []], ['relay', []]]),
    items: [
      { sessionId: 'alpha', updatedAt: 30, running: false },
      { sessionId: 'beta', updatedAt: 20, running: false },
      { sessionId: 'gamma', updatedAt: 10, running: false },
    ],
    titles: { alpha: '任务甲', beta: '任务乙', gamma: '任务丙', relay: '远程中转助理' },
    phase: 'ok',
    rejectSession: null,
    noticeAttempts: [],
  }
  shared.onPrompt = request => {
    if (request.requestId.startsWith('relay-notice-')) {
      shared.noticeAttempts.push(request.requestId)
      if (shared.phase === 'fail-notice') {
        const error = new Error('notification transport down')
        error.code = 'test/rejected'
        throw error
      }
    }
    if (shared.rejectSession === request.sessionId) {
      const error = new Error('target prompt rejected by test')
      error.code = 'session/agent-busy'
      throw error
    }
  }
  const exec = { signal: new AbortController().signal }

  let host = await activateRelayHost(shared)
  const sentAlpha = await host.tools.get('relay_send_to_session').execute(
    { sessionId: 'alpha', message: '重启后完成的任务' }, exec,
  )
  const alphaId = sentAlpha.requestId
  assert.equal(ledgerRecord(recoveryHome, alphaId).status, 'queued', 'ledger is durable before prompt resolution')
  assert.equal(JSON.stringify(readLedgerFile(recoveryHome)).includes('重启后完成的任务'), false, 'ledger excludes prompt text')

  shared.logs.set('alpha', [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [{ id: 'alpha-msg', source: { kind: 'user', rpcId: alphaId }, content: [] }] } },
    { seq: 2, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { seq: 3, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 4, type: 'user/message', data: { source: { kind: 'user', rpcId: alphaId }, content: [] } },
  ])
  host.emitSession('alpha', { type: 'user/message', data: { source: { kind: 'user', rpcId: alphaId }, content: [] } })
  await waitFor(() => ledgerRecord(recoveryHome, alphaId).status === 'running')
  assert.equal(ledgerRecord(recoveryHome, alphaId).admitted, true)

  host.emitSession('relay', { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'host1 助理回复' }] } } })
  await sleep(30)
  const epoch1 = (await getStatus(host.endpoint)).epoch
  const incAll = await getUpdates(host.endpoint, 0, epoch1)
  assert.equal(incAll.reset, false)
  assert.equal(incAll.gap, false)
  assert.ok(incAll.events.some(event => event.kind === 'assistant' && event.text === 'host1 助理回复'))
  const incTail = await getUpdates(host.endpoint, incAll.cursor, epoch1)
  assert.deepEqual(incTail.events, [])
  assert.equal(incTail.reset, false)
  host.emitSession('relay', { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'host1 第二条回复' }] } } })
  const incNew = await getUpdates(host.endpoint, incAll.cursor, epoch1)
  assert.equal(incNew.reset, false)
  assert.equal(incNew.events.length, 1, 'same epoch returns only the increment after the cursor')
  assert.equal(incNew.events[0].text, 'host1 第二条回复')
  const cursorBeforeCrash = incNew.cursor
  await sleep(30)
  await host.dispose()

  // The target completes while DSH is down; the ledger still says running.
  shared.logs.set('alpha', [
    ...shared.logs.get('alpha'),
    { seq: 5, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '重启后的结果' }] } } },
    { seq: 6, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ])
  shared.phase = 'fail-notice'
  host = await activateRelayHost(shared)
  const recoveredRecord = ledgerRecord(recoveryHome, alphaId)
  assert.equal(recoveredRecord.status, 'completed')
  assert.equal(recoveredRecord.completed, true)
  assert.equal(recoveredRecord.notifiedCli, true)
  assert.equal(recoveredRecord.notifiedRelay, false, 'failed notification leaves notifiedRelay false for retry')
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${alphaId}`).length, 1)
  assert.equal(host.prompts.some(prompt => prompt.requestId === `relay-notice-${alphaId}`), false, 'failed notification prompt was not accepted')
  assert.equal(completionEvents(recoveryHome, alphaId).length, 1, 'recovery persists one CLI completion')
  assert.equal(completionEvents(recoveryHome, alphaId)[0].text, '重启后的结果')
  assert.equal(JSON.stringify(readLedgerFile(recoveryHome)).includes('重启后的结果'), false, 'ledger excludes recovered result text')

  // New activation has a new epoch. The old cursor gets a reset with all
  // retained events, including the completion recovered while it was offline.
  const handshake = await getStatus(host.endpoint, { epoch: epoch1, cursor: cursorBeforeCrash })
  assert.notEqual(handshake.epoch, epoch1)
  assert.equal(handshake.reset, true)
  assert.equal(handshake.gap, false)
  assert.ok(handshake.events.length > 0, 'epoch reset returns replayable events, not an empty jump to the new tail')
  assert.ok(handshake.events.some(event => event.kind === 'completion' && event.requestId === alphaId))
  assert.ok(handshake.events.some(event => event.kind === 'assistant' && event.text === 'host1 助理回复'))
  assert.equal(handshake.cursor, handshake.events.at(-1).id)
  const afterReset = await getUpdates(host.endpoint, handshake.cursor, handshake.epoch)
  assert.equal(afterReset.reset, false)
  assert.deepEqual(afterReset.events, [])
  await host.dispose()

  // Third activation retries the same relay-notice-${requestId} prompt once.
  shared.phase = 'ok'
  host = await activateRelayHost(shared)
  assert.equal(ledgerRecord(recoveryHome, alphaId).notifiedRelay, true)
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${alphaId}`).length, 2)
  const noticesOnRetry = host.prompts.filter(prompt => prompt.requestId === `relay-notice-${alphaId}`)
  assert.equal(noticesOnRetry.length, 1)
  assert.match(noticesOnRetry[0].content[0].text, /重启后的结果/u)
  assert.equal(completionEvents(recoveryHome, alphaId).length, 1, 'notification retry does not duplicate completion events')
  const waitedAfterRestart = await host.tools.get('relay_wait_session').execute({ requestId: alphaId, timeoutSeconds: 1 }, exec)
  assert.equal(waitedAfterRestart.ok, true)
  assert.equal(waitedAfterRestart.status, 'completed')
  assert.equal(waitedAfterRestart.text, '重启后的结果', 'wait after restart returns the reconstructed result')
  await host.dispose()

  // Fourth activation: already delivered notice and completion stay single.
  host = await activateRelayHost(shared)
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${alphaId}`).length, 2)
  assert.equal(completionEvents(recoveryHome, alphaId).length, 1)
  assert.equal(ledgerRecord(recoveryHome, alphaId).notifiedRelay, true)

  // Prompt refusal is recorded as rejected, wakes CLI once, and never schedules
  // a separate assistant notification (the send tool call itself observes it).
  shared.rejectSession = 'beta'
  let rejectedError
  try {
    await host.tools.get('relay_send_to_session').execute({ sessionId: 'beta', message: '被拒绝的任务' }, exec)
  } catch (error) { rejectedError = error }
  shared.rejectSession = null
  assert.equal(rejectedError?.code, 'target-rejected')
  const rejectedRecord = readLedgerFile(recoveryHome).records.find(record => record.status === 'rejected')
  assert.ok(rejectedRecord, 'prompt failure persists a rejected record')
  assert.equal(rejectedRecord.completed, true)
  assert.equal(rejectedRecord.targetSessionId, 'beta')
  assert.equal(rejectedRecord.observedByRelay, true)
  assert.equal(rejectedRecord.notifiedRelay, false)
  assert.equal(completionEvents(recoveryHome, rejectedRecord.requestId).length, 1)
  assert.equal(shared.noticeAttempts.some(id => id === `relay-notice-${rejectedRecord.requestId}`), false)
  assert.equal(JSON.stringify(readLedgerFile(recoveryHome)).includes('被拒绝的任务'), false)

  // A queued request whose target Session disappears becomes stable unknown.
  const sentGamma = await host.tools.get('relay_send_to_session').execute(
    { sessionId: 'gamma', message: '会话会消失' }, exec,
  )
  await host.dispose()
  shared.logs.delete('gamma')
  host = await activateRelayHost(shared)
  const missingRecord = ledgerRecord(recoveryHome, sentGamma.requestId)
  assert.equal(missingRecord.status, 'unknown')
  assert.equal(missingRecord.completed, true)
  assert.equal(missingRecord.reason, 'target-missing')
  const waitedMissing = await host.tools.get('relay_wait_session').execute(
    { requestId: sentGamma.requestId, timeoutSeconds: 1 }, exec,
  )
  assert.equal(waitedMissing.ok, false)
  assert.equal(waitedMissing.status, 'unknown')
  assert.equal(waitedMissing.reason, 'target-missing')
  assert.equal(completionEvents(recoveryHome, sentGamma.requestId).length, 1)
  await host.dispose()

  // A transient read failure during recovery must not terminalize a request
  // that may still complete. A confirmed missing target above still does.
  shared.items.push({ sessionId: 'delta', updatedAt: 5, running: false })
  shared.logs.set('delta', [])
  shared.titles.delta = '任务丁'
  host = await activateRelayHost(shared)
  const sentDelta = await host.tools.get('relay_send_to_session').execute(
    { sessionId: 'delta', message: '暂时读不到的目标' }, exec,
  )
  await host.dispose()
  shared.readErrorFor = 'delta'
  host = await activateRelayHost(shared)
  const stillPending = ledgerRecord(recoveryHome, sentDelta.requestId)
  assert.equal(stillPending.completed, false, 'transient recovery read error keeps the request pending')
  assert.notEqual(stillPending.status, 'unknown')
  assert.equal(completionEvents(recoveryHome, sentDelta.requestId).length, 0)
  await host.dispose()
  shared.readErrorFor = null
  shared.logs.set('delta', [
    { seq: 0, type: 'user/message', data: { source: { kind: 'user', rpcId: sentDelta.requestId }, content: [] } },
    { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'delta done' }] } } },
    { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ])
  host = await activateRelayHost(shared)
  const recoveredDelta = ledgerRecord(recoveryHome, sentDelta.requestId)
  assert.equal(recoveredDelta.status, 'completed', 'a later readable activation recovers the real result')
  assert.equal(completionEvents(recoveryHome, sentDelta.requestId).length, 1)

  // Already-delivered notifications stay single even when the completion was
  // evicted from the bounded feed window before restart.
  const feedBeforeEviction = readFeedFile(recoveryHome)
  feedBeforeEviction.events = feedBeforeEviction.events.filter(event =>
    !(event.kind === 'completion' && event.requestId === alphaId))
  writeFileSync(join(recoveryHome, 'ck-plugin-suite', FEED_FILE), JSON.stringify(feedBeforeEviction))
  assert.equal(ledgerRecord(recoveryHome, alphaId).notifiedCli, true)
  await host.dispose()
  host = await activateRelayHost(shared)
  assert.equal(completionEvents(recoveryHome, alphaId).length, 0,
    'restart does not re-mint an already delivered completion after feed eviction')
  await host.dispose()

  // Activation prunes terminal records older than 24h and keeps fresh ones.
  const now = Date.now()
  const ledgerBeforePrune = readLedgerFile(recoveryHome)
  ledgerBeforePrune.records.push(
    {
      requestId: 'retention-expired', targetSessionId: 'alpha', title: '过期记录',
      createdAt: now - 25 * 60 * 60 * 1000, status: 'completed', completed: true,
      completedAt: now - 25 * 60 * 60 * 1000, admitted: true, observedByRelay: true,
      notifiedCli: true, notifiedRelay: true,
    },
    {
      requestId: 'retention-fresh', targetSessionId: 'alpha', title: '未过期记录',
      createdAt: now - 1000, status: 'completed', completed: true, completedAt: now - 1000,
      admitted: true, observedByRelay: true, notifiedCli: true, notifiedRelay: true,
    },
  )
  writeFileSync(join(recoveryHome, 'ck-plugin-suite', LEDGER_FILE), JSON.stringify(ledgerBeforePrune))
  host = await activateRelayHost(shared)
  const ledgerAfterPrune = readLedgerFile(recoveryHome).records
  assert.equal(ledgerAfterPrune.some(record => record.requestId === 'retention-expired'), false, 'terminal records older than 24h are pruned on activation')
  assert.equal(ledgerAfterPrune.some(record => record.requestId === 'retention-fresh'), true, 'fresh terminal records survive activation')
  await host.dispose()
  console.log('OK — restart recovery, notification retry idempotency, rejected prompt and missing target passed')
} finally {
  rmSync(recoveryHome, { recursive: true, force: true })
}

// ---- Live queue cancel/clear/pre-step block wake and notify once ----
const liveHome = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-inbox-'))
process.env.DSH_HOME = liveHome
try {
  const shared = {
    logs: new Map([['work', []], ['relay', []]]),
    items: [{ sessionId: 'work', updatedAt: 30, running: false }],
    titles: { work: '工作会话', relay: '远程中转助理' },
    noticeAttempts: [],
  }
  shared.onPrompt = request => {
    if (request.requestId.startsWith('relay-notice-')) shared.noticeAttempts.push(request.requestId)
  }
  const exec = { signal: new AbortController().signal }
  const host = await activateRelayHost(shared)
  const send = host.tools.get('relay_send_to_session')
  const wait = host.tools.get('relay_wait_session')
  const inboxMessage = (id, requestId) => ({ id, source: { kind: 'user', rpcId: requestId }, content: [] })

  // (a) A live wait is woken by a queued cancellation instead of sleeping to timeout.
  const cancelWait = await send.execute({ sessionId: 'work', message: '等待被取消' }, exec)
  const cancelWaitId = cancelWait.requestId
  const waitStarted = Date.now()
  const waiting = wait.execute({ requestId: cancelWaitId, timeoutSeconds: 3 }, exec)
  await sleep(60)
  shared.logs.set('work', [
    { seq: 0, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [inboxMessage('cw-msg', cancelWaitId)] } },
    { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } },
  ])
  host.emitSession('work', shared.logs.get('work')[1])
  const wokeByCancel = await waiting
  assert.equal(wokeByCancel.status, 'cancelled')
  assert.equal(wokeByCancel.ok, false)
  assert.equal(wokeByCancel.reason, 'canceled')
  assert.ok(Date.now() - waitStarted < 1500, 'queued cancellation wakes relay_wait_session promptly')
  assert.equal(completionEvents(liveHome, cancelWaitId).length, 1)
  await sleep(60)
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${cancelWaitId}`).length, 1, 'observing the woken wait does not send a second notice')

  // (b) Unobserved queued cancel: a stampede of the same splice notifies once.
  const cancelNotify = await send.execute({ sessionId: 'work', message: '取消通知一次' }, exec)
  const cancelNotifyId = cancelNotify.requestId
  const cancelSplice = { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } }
  shared.logs.set('work', [
    { seq: 0, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [inboxMessage('cn-msg', cancelNotifyId)] } },
    cancelSplice,
  ])
  for (let index = 0; index < 6; index += 1) host.emitSession('work', cancelSplice)
  await waitFor(() => ledgerRecord(liveHome, cancelNotifyId).status === 'cancelled')
  await waitFor(() => shared.noticeAttempts.includes(`relay-notice-${cancelNotifyId}`))
  await sleep(80)
  assert.equal(ledgerRecord(liveHome, cancelNotifyId).reason, 'canceled')
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${cancelNotifyId}`).length, 1)
  assert.equal(host.prompts.filter(prompt => prompt.requestId === `relay-notice-${cancelNotifyId}`).length, 1)
  assert.equal(completionEvents(liveHome, cancelNotifyId).length, 1, 'completion fan-out is pushed once')

  // (c) Inbox clear (next-step then next-turn) terminalizes the queued request.
  const cleared = await send.execute({ sessionId: 'work', message: '清空通知一次' }, exec)
  const clearedId = cleared.requestId
  const clearStep = { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } }
  shared.logs.set('work', [
    { seq: 0, type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [inboxMessage('clear-msg', clearedId)] } },
    clearStep,
  ])
  host.emitSession('work', clearStep)
  await waitFor(() => ledgerRecord(liveHome, clearedId).status === 'cancelled')
  await waitFor(() => shared.noticeAttempts.includes(`relay-notice-${clearedId}`))
  await sleep(60)
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${clearedId}`).length, 1)
  assert.equal(completionEvents(liveHome, clearedId).length, 1)

  // (d) Claimed for a proposed step and rejected by pre-step => failed blocked.
  const blocked = await send.execute({ sessionId: 'work', message: '被阻断通知一次' }, exec)
  const blockedId = blocked.requestId
  const blockedLog = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [inboxMessage('blocked-msg', blockedId)] } },
    { seq: 2, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { seq: 3, type: 'request/context', data: { provider: 'mock', model: 'mock' } },
    { seq: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'blocked' } } },
  ]
  shared.logs.set('work', blockedLog)
  const blockedEnd = blockedLog.at(-1)
  for (let index = 0; index < 6; index += 1) host.emitSession('work', blockedEnd)
  await waitFor(() => ledgerRecord(liveHome, blockedId).status === 'failed')
  await waitFor(() => shared.noticeAttempts.includes(`relay-notice-${blockedId}`))
  await sleep(80)
  assert.equal(ledgerRecord(liveHome, blockedId).reason, 'blocked')
  assert.equal(ledgerRecord(liveHome, blockedId).completed, true)
  assert.equal(shared.noticeAttempts.filter(id => id === `relay-notice-${blockedId}`).length, 1)
  assert.equal(host.prompts.filter(prompt => prompt.requestId === `relay-notice-${blockedId}`).length, 1)
  assert.equal(completionEvents(liveHome, blockedId).length, 1)
  const waitedBlocked = await wait.execute({ requestId: blockedId, timeoutSeconds: 1 }, exec)
  assert.equal(waitedBlocked.ok, false)
  assert.equal(waitedBlocked.status, 'failed')
  assert.equal(waitedBlocked.reason, 'blocked')

  await host.dispose()
  console.log('OK — live queued cancel/clear/pre-step block wake and single-notification checks passed')
} finally {
  rmSync(liveHome, { recursive: true, force: true })
}

// ---- Retained-window gap over the real host bridge ----
const gapHome = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-gap-'))
process.env.DSH_HOME = gapHome
try {
  const suiteDir = join(gapHome, 'ck-plugin-suite')
  mkdirSync(suiteDir, { recursive: true })
  const history = Array.from({ length: 205 }, (_, index) => ({
    id: index + 1, at: new Date(1000 + index).toISOString(), kind: 'assistant', text: `历史 ${index + 1}`,
  }))
  writeFileSync(join(suiteDir, FEED_FILE), JSON.stringify({ version: 1, epoch: 'old-epoch', cursor: 205, events: history }))
  writeFileSync(join(suiteDir, 'remote-relay-state.json'), JSON.stringify({ version: 1, relaySessionId: 'relay' }))
  const shared = {
    logs: new Map([['relay', []]]),
    items: [{ sessionId: 'relay', updatedAt: 10, running: false }],
    titles: { relay: '远程中转助理' },
  }
  const host = await activateRelayHost(shared)
  const status = await getStatus(host.endpoint)
  const gap = await getUpdates(host.endpoint, 0, status.epoch)
  assert.equal(gap.reset, true, 'a cursor older than the retained window forces a reset to retained events')
  assert.equal(gap.gap, true)
  assert.equal(gap.oldestEventId, 6)
  assert.equal(gap.oldest, 6)
  assert.deepEqual(gap.lost, { from: 1, to: 5, count: 5 })
  assert.equal(gap.events.length, 200, 'only the retained 200 events are replayed')
  assert.equal(gap.events[0].id, 6)
  assert.equal(gap.cursor, 205)
  const gapHandshake = await getStatus(host.endpoint, { epoch: status.epoch, cursor: 0 })
  assert.equal(gapHandshake.gap, true)
  assert.equal(gapHandshake.oldestEventId, 6)
  assert.equal(gapHandshake.events.length, 200)
  const boundary = await getUpdates(host.endpoint, 5, status.epoch)
  assert.equal(boundary.gap, false, 'cursor immediately before the window has no gap')
  assert.equal(boundary.reset, false)
  assert.equal(boundary.events.length, 200)
  const atTail = await getUpdates(host.endpoint, gap.cursor, status.epoch)
  assert.equal(atTail.gap, false)
  assert.equal(atTail.reset, false)
  assert.deepEqual(atTail.events, [])
  await host.dispose()
  console.log('OK — retained-window gap protocol exposes oldest/lost range and replays retained events')
} finally {
  rmSync(gapHome, { recursive: true, force: true })
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
}
