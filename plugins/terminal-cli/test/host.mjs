import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BridgeClient, endpointPath, newClientId, readEndpoint } from '../cli-lib.js'
import { TerminalHost, UI_DISCONNECT_GRACE_MS } from '../host.js'

function openUiStream(host, clientId) {
  const req = new EventEmitter()
  const res = new EventEmitter()
  const received = []
  req.method = 'GET'
  req.url = `/ck-suite/terminal-cli/stream?clientId=${encodeURIComponent(clientId)}`
  res.writableEnded = false
  res.destroyed = false
  res.statusCode = 0
  res.headers = {}
  res.setHeader = (name, value) => { res.headers[String(name).toLowerCase()] = value }
  res.writeHead = (status, headers) => { res.statusCode = status; res.headers = headers ?? {}; return res }
  res.write = chunk => { received.push(String(chunk)); return true }
  res.end = () => {
    if (res.writableEnded) return res
    res.writableEnded = true
    res.destroyed = true
    res.emit('close')
    return res
  }
  const ready = host.openUi(req, res, new URL(`http://localhost/ck-suite/terminal-cli/stream?clientId=${encodeURIComponent(clientId)}`))
  return { req, res, received, ready }
}

function disconnectUiStream(stream) {
  stream.res.destroyed = true
  stream.res.emit('close')
}

const temp = mkdtempSync(join(tmpdir(), 'dsh-terminal-cli-'))
const sessions = new Map()
const prompts = []
const handlers = new Map()
const routes = []
const mcpServers = [{ id: 'mcp-1', name: 'demo', state: 'on' }]
let mcpRevision = 'r1'
const agent = id => ({ id, session: { id } })

const fake = {
  sessions,
  webServer: { register(route) { routes.push(route); return () => {} } },
  effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  on(name, fn) { handlers.set(name, fn); return () => handlers.delete(name) },
  get(name) { return this[name] },
  sessionController: {
    async list() { return { items: [...sessions.values()].map(({ title, events, ...row }) => row) } },
    async create(request) {
      if (request.cwd && request.workspaceId) throw new Error('session.create accepts workspaceId or cwd, not both')
      const sessionId = `session-${sessions.size + 1}`
      sessions.set(sessionId, { sessionId, title: '', updatedAt: Date.now(), running: false, cwd: request.cwd, agentPreset: request.agentPreset ?? 'standard', origin: 'user', events: [] })
      return { sessionId, agentPreset: request.agentPreset ?? 'standard' }
    },
    async resolveAgent(sessionId) { return sessions.has(sessionId) ? { agent: agent(sessionId) } : { error: { message: 'missing' } } },
    async prompt(request) { prompts.push(request); return { accepted: true } },
    async cancel() { return { accepted: true } },
    async rename(request) { const row = sessions.get(request.sessionId); row.title = request.title; return { title: request.title, seq: 1 } },
    async fork(request) {
      const sessionId = `fork-${sessions.size + 1}`
      const parent = sessions.get(request.sessionId)
      sessions.set(sessionId, { ...parent, sessionId, title: `${parent.title} (fork)` })
      return { sessionId }
    },
    async selectModel(request) { const row = sessions.get(request.sessionId); row.model = request; return { selected: request } },
    async *follow(_request, signal) {
      yield { type: 'snapshot', records: [], cursor: 0 }
      await new Promise(resolveWait => signal.addEventListener('abort', resolveWait, { once: true }))
    },
  },
  sessionQuery: {
    async readTitle(sessionId) { const row = sessions.get(sessionId); return row?.title ? { title: row.title } : undefined },
    async readSession(sessionId) { const row = sessions.get(sessionId); return { session: { id: sessionId, cwd: row?.cwd }, events: row?.events ?? [] } },
  },
  workspaceRegistry: { archivedSessionIds: [], async resolveByPath(cwd) { return { id: 'workspace-1', cwd } } },
  commands: {
    async list() { return [{ name: 'plan', description: 'Plan' }] },
    async execute(_agent, line) { return line.startsWith('/plan') ? { commandId: 'c1', result: { kind: 'success', text: 'plan mode' } } : undefined },
  },
  approval: { setPolicy(_agent, policy) { fake.policy = policy } },
  userQuestions: {},
  agents: {},
  modelController: {
    async catalog() {
      return {
        default: { provider: 'deepseek', model: 'v4' },
        routableProviders: ['deepseek'],
        failures: [],
        groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'v4', name: 'DeepSeek V4', reasoning: { efforts: ['low', 'high'], defaultEffort: 'high' } }] }],
      }
    },
  },
  permissionPresets: {
    catalog() { return { options: [{ value: 'workspace-write', name: 'Workspace write' }, { value: 'read-only', name: 'Read only' }] } },
    set(session, name) { fake.permission = [session.id, name] },
  },
  attachments: { async saveImages(inputs) { return inputs.map((item, index) => ({ attachmentId: `a${index}`, mediaType: item.mediaType, bytes: item.data.length, width: 1, height: 1, name: item.name })) } },
  skills: { async list() { return [{ name: 'demo', description: 'Demo skill', source: 'user' }] } },
  connectors: {
    async *watchServers() { yield { available: true, revision: mcpRevision, servers: mcpServers.map(item => ({ ...item })) } },
    async setServerEnabled(id, enabled) { const item = mcpServers.find(server => server.id === id); if (!item) throw new Error('missing'); item.state = enabled ? 'on' : 'off'; mcpRevision += '+' },
    async saveServer(draft) { if (mcpServers.some(item => item.name === draft.name)) throw new Error('taken'); mcpServers.push({ id: `mcp-${mcpServers.length + 1}`, name: draft.name, state: 'on' }); mcpRevision += '+' },
    async removeServer(id) { const index = mcpServers.findIndex(item => item.id === id); if (index < 0) throw new Error('missing'); mcpServers.splice(index, 1); mcpRevision += '+' },
  },
  worktrees: {},
  sandboxPolicy: { roots: [], registerWritableRoot(_session, dir) { this.roots.push(dir); return () => {} } },
  logger: { warn() {}, error() {} },
}

const host = new TerminalHost(fake, { home: temp, logger: fake.logger, uiGraceMs: 60 })
assert.equal(UI_DISCONNECT_GRACE_MS, 3000)
assert.equal(host.uiGraceMs, 60)
const waiters = []
const events = []
const waitWake = []
function waitFor(predicate, timeout = 3000) {
  const existing = events.find(predicate)
  if (existing) return Promise.resolve(existing)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for event')), timeout)
    waiters.push({ predicate, resolve: value => { clearTimeout(timer); resolve(value) } })
  })
}

try {
  host.registerUi()
  assert.deepEqual(routes.map(route => route.path).sort(), [
    '/ck-suite/terminal-cli/lease', '/ck-suite/terminal-cli/stream', '/ck-suite/terminal-cli/takeover',
  ])
  await host.start()
  const endpoint = readEndpoint(endpointPath(temp))
  assert.equal(endpoint.url.startsWith('http://127.0.0.1:'), true)
  assert.equal(readFileSync(endpointPath(temp), 'utf8').includes(endpoint.token), true)
  const client = new BridgeClient(endpoint)
  assert.equal((await client.status()).version, 1)

  // Rejected credentials and browser-origin requests never reach a service.
  const noToken = await fetch(`${endpoint.url}/v1/status`)
  assert.equal(noToken.status, 401)
  const badOrigin = await fetch(`${endpoint.url}/v1/status`, {
    headers: { authorization: `Bearer ${endpoint.token}`, origin: 'https://evil.example' },
  })
  assert.equal(badOrigin.status, 403)
  const missingBodyType = await fetch(`${endpoint.url}/v1/open`, {
    method: 'POST', headers: { authorization: `Bearer ${endpoint.token}` }, body: '{}',
  })
  assert.equal(missingBodyType.status, 415)

  const cliId = newClientId('cli')
  const watchAbort = new AbortController()
  const watchDone = client.watch(cliId, {
    signal: watchAbort.signal,
    onEvent(event) {
      events.push(event)
      for (let index = waiters.length - 1; index >= 0; index -= 1) {
        if (waiters[index].predicate(event)) waiters.splice(index, 1)[0].resolve(event)
      }
    },
  })
  await waitFor(event => event.type === 'snapshot')

  const opened = await client.open({
    clientId: cliId, cwd: temp, preset: 'standard', model: { provider: 'deepseek', model: 'v4', reasoningEffort: 'high' },
    permission: 'workspace-write', approval: 'ask', addDirs: [temp],
  })
  assert.equal(opened.granted, true)
  const sessionId = opened.session.sessionId
  assert.equal(fake.policy, 'ask')
  assert.equal(fake.permission[1], 'workspace-write')
  assert.equal(fake.sandboxPolicy.roots.includes(temp), true)
  assert.equal(sessions.get(sessionId).model.reasoningEffort, 'high')

  // The desktop UI explicitly opens the same Session and pre-empts the CLI.
  const uiId = newClientId('ui')
  const uiTake = host.manager.acquire(sessionId, { kind: 'ui', id: uiId, takeover: true })
  assert.equal(uiTake.granted, true)
  await waitFor(event => event.type === 'lease' && event.lease.ownerKind === 'ui')
  await assert.rejects(() => client.prompt(sessionId, cliId, 'blocked'), error => error.status === 423 && error.code === 'session-locked')

  // The Host defaults a missing takeover to false: a desktop-owned session is
  // not pre-empted without an explicit boolean true.
  const denied = await client.open({ clientId: cliId, sessionId })
  assert.equal(denied.granted, false)
  assert.equal(host.manager.ownerOf(sessionId).kind, 'ui')
  const deniedExplicit = await client.open({ clientId: cliId, sessionId, takeover: false })
  assert.equal(deniedExplicit.granted, false)
  assert.equal(host.manager.ownerOf(sessionId).kind, 'ui')
  assert.equal(host.manager.isOwner(sessionId, 'ui', uiId), true)

  // Opening again from the terminal with explicit takeover takes control back;
  // the desktop tab waits.
  const retaken = await client.open({ clientId: cliId, sessionId, takeover: true })
  assert.equal(retaken.granted, true)
  assert.equal(retaken.lease.waiters.some(item => item.kind === 'ui'), true)
  const requestId = newClientId('ask')
  const accepted = await client.prompt(sessionId, cliId, 'hello', { requestId })
  assert.equal(accepted.accepted, true)
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].requestId, requestId)
  const duplicate = await client.prompt(sessionId, cliId, 'hello', { requestId })
  assert.equal(duplicate.duplicate, true)
  assert.equal(prompts.length, 1)
  sessions.get(sessionId).events.push({ type: 'user/message', data: { message: { source: { rpcId: requestId } } } })

  // CLI approval requests are routed to the terminal, never auto-approved.
  events.length = 0
  const approval = handlers.get('approval/request')({ agent: agent(sessionId), toolName: 'pwsh', reason: 'run tests' }, async () => 'unavailable')
  const asked = await waitFor(event => event.type === 'interaction' && event.interaction.kind === 'approval')
  assert.equal(host.manager.snapshot(sessionId).pending, 1)
  await client.answer(asked.interaction.id, cliId, { decision: 'allowed-once' })
  assert.equal(await approval, 'allowed-once')
  assert.equal(host.manager.snapshot(sessionId).pending, 0)

  // A pending decision blocks an explicit desktop takeover until it settles.
  events.length = 0
  const second = handlers.get('approval/request')({ agent: agent(sessionId), toolName: 'write', reason: 'edit' }, async () => 'unavailable')
  const askedAgain = await waitFor(event => event.type === 'interaction' && event.interaction.reason === 'edit')
  const queued = host.manager.acquire(sessionId, { kind: 'ui', id: uiId, takeover: true })
  assert.equal(queued.granted, false)
  assert.equal(queued.blockedByPending, true)
  await client.answer(askedAgain.interaction.id, cliId, { decision: 'rejected' })
  assert.equal(await second, 'rejected')
  assert.equal(host.manager.ownerOf(sessionId).kind, 'ui')

  // A desktop-owned interactive request is delegated untouched to the next answerer.
  let delegated = false
  const delegatedResult = await handlers.get('approval/request')({ agent: agent(sessionId), toolName: 'pwsh' }, async () => {
    delegated = true
    return 'allowed-once'
  })
  assert.equal(delegated, true)
  assert.equal(delegatedResult, 'allowed-once')

  // Catalog, commands and MCP status come from live Host services.
  const catalog = await client.catalog()
  assert.equal(catalog.skills[0].id, 'demo')
  assert.deepEqual(catalog.models, [{
    provider: 'deepseek', model: 'v4', name: 'DeepSeek V4', reasoningEfforts: ['low', 'high'],
  }])
  assert.deepEqual(catalog.permissions.options.map(item => item.value), ['workspace-write', 'read-only'])
  assert.equal(catalog.permissions.options[0].name, 'Workspace write')

  assert.equal((await client.action(sessionId, 'command', cliId, { line: '/plan' }).catch(error => error)).status, 423)
  host.manager.release(sessionId, { kind: 'ui', id: uiId })
  await waitFor(event => event.type === 'lease' && event.lease.ownerKind === 'cli')
  // A desktop-owned approval is also a pending barrier for an explicit CLI
  // takeover, and the queued terminal is promoted when that decision settles.
  assert.equal(host.manager.acquire(sessionId, { kind: 'ui', id: uiId, takeover: true }).granted, true)
  let releaseUiDecision
  const uiDecision = new Promise(resolve => { releaseUiDecision = resolve })
  events.length = 0
  const uiPendingHandler = handlers.get('approval/request')(
    { agent: agent(sessionId), toolName: 'write', reason: 'desktop decision' },
    () => uiDecision,
  )
  await Promise.resolve()
  assert.equal(host.manager.snapshot(sessionId).pending, 1, 'delegated desktop interaction is pending')
  const blockedByUi = host.manager.acquire(sessionId, { kind: 'cli', id: cliId, takeover: true })
  assert.equal(blockedByUi.granted, false)
  assert.equal(blockedByUi.blockedByPending, true)
  assert.equal(host.manager.ownerOf(sessionId).kind, 'ui')
  releaseUiDecision('allowed-once')
  assert.equal(await uiPendingHandler, 'allowed-once')
  await waitFor(event => event.type === 'lease' && event.lease.ownerKind === 'cli')
  assert.equal(host.manager.snapshot(sessionId).pending, 0)
  assert.equal((await client.action(sessionId, 'command', cliId, { line: '/plan' })).execution.result.text, 'plan mode')
  assert.equal((await client.request(`/v1/sessions/${sessionId}/mcp?clientId=${cliId}`)).servers[0].name, 'demo')
  assert.match((await client.action(sessionId, 'mcp', cliId, { action: 'add', name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp' })).message, /remote/u)
  assert.equal((await client.action(sessionId, 'mcp', cliId, { action: 'disable', id: 'mcp-1' })).servers.find(item => item.id === 'mcp-1').state, 'off')
  await assert.rejects(() => client.action(sessionId, 'mcp', cliId, { action: 'add', name: 'bad name', transport: 'streamable-http', url: 'ftp://example.test' }), error => error.status === 400)
  await assert.rejects(() => client.action(sessionId, 'mcp', cliId, { action: 'add', name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp' }), error => error.status === 409 && error.code === 'mcp-failed')
  assert.equal((await client.action(sessionId, 'mcp', cliId, { action: 'remove', id: 'mcp-2' })).servers.some(item => item.id === 'mcp-2'), false)

  // A preset's submission key is `value`; its display name is not accepted as one.
  const customPreset = fake.permissionPresets.catalog
  fake.permissionPresets.catalog = () => ({ options: [{ value: 'team-review', name: 'Team review' }] })
  try {
    const customCatalog = await client.catalog()
    assert.equal(customCatalog.permissions.options[0].value, 'team-review')
    assert.equal(customCatalog.permissions.options[0].name, 'Team review')
    const customSelected = await client.action(sessionId, 'permissions', cliId, { name: 'team-review' })
    assert.equal(customSelected.warnings.length, 0)
    assert.equal(fake.permission[1], 'team-review')
    await assert.rejects(() => client.action(sessionId, 'permissions', cliId, { name: 'Team review' }),
      error => error.status === 400 && error.code === 'bad-permission')
  } finally { fake.permissionPresets.catalog = customPreset }

  // Interactive questions reach the owning terminal and accept a structured answer.
  events.length = 0
  const questions = [{ id: 'q1', question: 'Which mode?', options: [{ label: 'A' }, { label: 'B' }] }]
  const askedQuestion = handlers.get('user-questions/request')({
    agent: agent(sessionId), questions, wait: 'blocking',
  }, async () => { throw new Error('delegated to another answerer') })
  const questionEvent = await waitFor(event => event.type === 'interaction' && event.interaction.kind === 'question')
  assert.equal(questionEvent.interaction.questions[0].id, 'q1')
  assert.equal(host.manager.snapshot(sessionId).pending, 1)
  await assert.rejects(() => client.answer(questionEvent.interaction.id, cliId, { answers: [{ id: 'q1', selected: ['A'] }, { id: 'extra', selected: ['B'] }] }),
    error => error.status === 400 && error.code === 'bad-answer')
  assert.equal(host.manager.snapshot(sessionId).pending, 1, 'a rejected answer keeps the question pending')
  await client.answer(questionEvent.interaction.id, cliId, { answers: [{ id: 'q1', selected: ['A'], custom: 'Prefer A' }] })
  assert.deepEqual(await askedQuestion, { answers: [{ id: 'q1', selected: ['A'], custom: 'Prefer A' }] })
  assert.equal(host.manager.snapshot(sessionId).pending, 0)

  // Missing optional services report unavailability instead of touching an uninjected ctx property.
  const savedConnectors = fake.connectors
  const savedWorktrees = fake.worktrees
  delete fake.connectors
  delete fake.worktrees
  try {
    const mcpBody = await client.request(`/v1/sessions/${sessionId}/mcp?clientId=${cliId}`)
    assert.equal(mcpBody.available, false)
    await assert.rejects(() => client.action(sessionId, 'mcp', cliId, { action: 'add', name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp' }),
      error => error.status === 409 && error.code === 'mcp-unavailable')
    assert.deepEqual(await host.createWorktree(sessionId), ['当前 DSH 未提供工作树服务，未创建工作树。'])
  } finally {
    fake.connectors = savedConnectors
    fake.worktrees = savedWorktrees
  }

  // A takeover arriving while a CLI mutation crosses an await waits for that
  // operation to settle. The old owner cannot write after control transfers.
  const originalReadSession = fake.sessionQuery.readSession
  let enteredRead
  let releaseRead
  const readEntered = new Promise(resolve => { enteredRead = resolve })
  const readGate = new Promise(resolve => { releaseRead = resolve })
  fake.sessionQuery.readSession = async id => {
    enteredRead()
    await readGate
    return await originalReadSession(id)
  }
  events.length = 0
  const latePrompt = host.sessionAction('prompt', sessionId, cliId, {
    text: 'only accepted while CLI still owns the session',
    requestId: 'ask-late-operation',
  })
  await readEntered
  const queuedForOperation = host.manager.acquire(sessionId, { kind: 'ui', id: uiId, takeover: true })
  assert.equal(queuedForOperation.granted, false)
  assert.equal(queuedForOperation.blockedByOperations, true, 'takeover waits for an in-flight CLI mutation')
  assert.equal(host.manager.ownerOf(sessionId).kind, 'cli')
  releaseRead()
  const lateResult = await latePrompt
  fake.sessionQuery.readSession = originalReadSession
  assert.equal(lateResult.accepted, true)
  await waitFor(event => event.type === 'lease' && event.lease.ownerKind === 'ui')
  assert.equal(host.manager.ownerOf(sessionId).kind, 'ui', 'desktop takes control after the mutation settles')
  assert.equal(prompts.some(request => request.requestId === 'ask-late-operation'), true,
    'the admitted prompt completed under the old lease before promotion')
  host.manager.release(sessionId, { kind: 'ui', id: uiId })
  assert.equal(host.manager.ownerOf(sessionId).kind, 'cli')

  // Closing the terminal stream releases its lease immediately.
  watchAbort.abort()
  await watchDone
  for (let attempt = 0; attempt < 20 && host.manager.ownerOf(sessionId); attempt += 1) await new Promise(resolveDelay => setTimeout(resolveDelay, 20))
  assert.equal(host.manager.ownerOf(sessionId), null)

  // A desktop stream disconnect grants ~3 seconds of reconnect grace: the
  // same clientId cancels the timer and keeps ownership, while the waiter is
  // only promoted after the grace expires.
  const graceUi = newClientId('ui')
  const graceWaiter = newClientId('cli')
  const graceStream = openUiStream(host, graceUi)
  await graceStream.ready
  assert.equal(host.manager.acquire(sessionId, { kind: 'ui', id: graceUi, takeover: true }).granted, true)
  assert.equal(host.manager.acquire(sessionId, { kind: 'cli', id: graceWaiter, takeover: false }).granted, false)
  disconnectUiStream(graceStream)
  assert.equal(host.uiStreams.has(graceUi), false)
  await new Promise(resolveDelay => setTimeout(resolveDelay, 20))
  assert.equal(host.manager.isOwner(sessionId, 'ui', graceUi), true, 'a short disconnect keeps the UI owner during grace')
  assert.equal(host.manager.isOwner(sessionId, 'cli', graceWaiter), false)
  const reconnected = openUiStream(host, graceUi)
  await reconnected.ready
  assert.equal(host.uiGraceTimers.has(graceUi), false, 'reconnecting the same clientId cancels the grace timer')
  await new Promise(resolveDelay => setTimeout(resolveDelay, 120))
  assert.equal(host.manager.isOwner(sessionId, 'ui', graceUi), true, 'the restored stream keeps the UI lease')
  assert.equal(reconnected.received.join('').includes('"type":"snapshot"'), true)
  disconnectUiStream(reconnected)
  assert.equal(host.uiGraceTimers.has(graceUi), true)
  await new Promise(resolveDelay => setTimeout(resolveDelay, 140))
  assert.equal(host.manager.isOwner(sessionId, 'ui', graceUi), false, 'an expired grace disconnects the UI')
  assert.equal(host.manager.isOwner(sessionId, 'cli', graceWaiter), true, 'the waiting terminal is promoted after grace')
  host.manager.release(sessionId, { kind: 'cli', id: graceWaiter })

  // A reconnect inside grace must not reclaim a lease that an explicit
  // terminal takeover already displaced.
  const stolenUi = newClientId('ui')
  const takerCli = newClientId('cli')
  const stolenStream = openUiStream(host, stolenUi)
  await stolenStream.ready
  assert.equal(host.manager.acquire(sessionId, { kind: 'ui', id: stolenUi, takeover: true }).granted, true)
  disconnectUiStream(stolenStream)
  assert.equal(host.uiGraceTimers.has(stolenUi), true)
  assert.equal(host.manager.acquire(sessionId, { kind: 'cli', id: takerCli, takeover: true }).granted, true)
  assert.equal(host.manager.ownerOf(sessionId).kind, 'cli')
  const back = openUiStream(host, stolenUi)
  await back.ready
  assert.equal(host.uiGraceTimers.has(stolenUi), false)
  assert.equal(host.manager.ownerOf(sessionId).kind, 'cli', 'reconnect does not steal back an explicitly displaced lease')
  assert.equal(host.manager.isOwner(sessionId, 'ui', stolenUi), false)
  await new Promise(resolveDelay => setTimeout(resolveDelay, 120))
  assert.equal(host.manager.ownerOf(sessionId).kind, 'cli')
  back.res.end()
  host.cancelUiGrace(stolenUi)
  host.manager.disconnect('ui', stolenUi)
  host.manager.release(sessionId, { kind: 'cli', id: takerCli })
  assert.equal(host.manager.ownerOf(sessionId), null)

  // stop() clears any grace timer that is still pending.
  const stopUi = newClientId('ui')
  const stopStream = openUiStream(host, stopUi)
  await stopStream.ready
  assert.equal(host.manager.acquire(sessionId, { kind: 'ui', id: stopUi, takeover: true }).granted, true)
  disconnectUiStream(stopStream)
  assert.equal(host.uiGraceTimers.has(stopUi), true)

  console.log('OK — terminal-cli Host bridge: auth, shared services, explicit takeover, approval barrier, UI grace, cleanup')
} finally {
  await host.stop()
  assert.equal(host.uiGraceTimers.size, 0, 'stop clears pending UI disconnect timers')
  rmSync(temp, { recursive: true, force: true })
}
