/** Minimal in-process DSH services used by terminal-cli integration tests. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalHost } from '../host.js'
import { newClientId } from '../cli-lib.js'

export async function createFakeHost(options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-terminal-cli-'))
  const sessions = new Map()
  const prompts = []
  const handlers = new Map()
  const routes = []
  const agent = id => ({ id, session: { id } })
  const emit = (sessionId, type, data) => {
    const row = sessions.get(sessionId)
    if (!row) return
    const event = { type, seq: ++row.seq, time: Date.now(), data }
    row.events.push(event)
    for (const listener of [...row.listeners]) listener(event)
  }

  const fake = {
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    on(name, fn) { handlers.set(name, fn); return () => handlers.delete(name) },
    get(name) { return this[name] },
    sessionController: {
      async list() { return { items: [...sessions.values()].map(({ title, events, listeners, seq, ...row }) => row) } },
      async create(request) {
        if (request.cwd && request.workspaceId) throw new Error('session.create accepts workspaceId or cwd, not both')
        const sessionId = `session-${sessions.size + 1}`
        sessions.set(sessionId, {
          sessionId, title: '', updatedAt: Date.now() + sessions.size, running: false, cwd: request.cwd,
          agentPreset: request.agentPreset ?? 'standard', origin: 'user', events: [], listeners: new Set(), seq: 0,
        })
        return { sessionId, agentPreset: request.agentPreset ?? 'standard' }
      },
      async resolveAgent(sessionId) { return sessions.has(sessionId) ? { agent: agent(sessionId) } : { error: { message: 'missing' } } },
      async prompt(request) {
        prompts.push(request)
        const sessionId = request.sessionId
        const current = sessions.get(sessionId)
        if (current) current.running = true
        const text = request.content.filter(block => block.type === 'text').map(block => block.text).join('')
        emit(sessionId, 'user/message', { message: { role: 'user', content: request.content, source: { kind: 'user', rpcId: request.requestId } } })
        const respond = () => {
          const row = sessions.get(sessionId)
          if (!row) return
          emit(sessionId, 'turn/start', { turn: 1 })
          if (options.holdPrompt) {
            row.finishTurn = () => {
              emit(sessionId, 'assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: `echo: ${text}` }] } })
              emit(sessionId, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
              row.running = false
            }
          } else {
            emit(sessionId, 'assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: `echo: ${text}` }] } })
            emit(sessionId, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
            row.running = false
          }
        }
        if (options.promptDelay) {
          const timer = setTimeout(respond, options.promptDelay)
          timer.unref?.()
        }
        else respond()
        return { accepted: true }
      },
      async cancel(request) { sessions.get(request.sessionId).finishTurn?.(); return { accepted: true } },
      async rename(request) { const row = sessions.get(request.sessionId); row.title = request.title; return { title: request.title, seq: 1 } },
      async fork(request) {
        const sessionId = `fork-${sessions.size + 1}`
        sessions.set(sessionId, { ...sessions.get(request.sessionId), sessionId, title: 'fork', events: [], listeners: new Set(), seq: 0 })
        return { sessionId }
      },
      async selectModel(request) { sessions.get(request.sessionId).model = request; return { selected: request } },
      async *follow(request, signal) {
        const row = sessions.get(request.address.sessionId)
        const queue = []
        let wake
        const listener = event => { queue.push(event); wake?.() }
        row.listeners.add(listener)
        try {
          yield { type: 'snapshot', records: row.events.map(event => ({ type: 'event', event })), cursor: row.seq }
          while (!signal.aborted) {
            if (queue.length === 0) await Promise.race([new Promise(resolveWait => { wake = resolveWait }), new Promise(resolveWait => signal.addEventListener('abort', resolveWait, { once: true }))])
            if (signal.aborted) break
            while (queue.length > 0) yield { type: 'event', event: queue.shift() }
          }
        } finally { row.listeners.delete(listener) }
      },
    },
    sessionQuery: {
      async readTitle(sessionId) { const title = sessions.get(sessionId)?.title; return title ? { title } : undefined },
      async readSession(sessionId) { const row = sessions.get(sessionId); return { session: { id: sessionId, cwd: row?.cwd }, events: row?.events ?? [] } },
    },
    workspaceRegistry: { archivedSessionIds: [], async resolveByPath(cwd) { return { id: 'workspace-1', cwd } } },
    commands: { async list() { return [{ name: 'plan', description: 'Plan' }] }, async execute(_agent, line) { return line.startsWith('/plan') ? { result: { kind: 'success', text: 'plan mode' } } : undefined } },
    approval: { setPolicy() {} }, userQuestions: {}, agents: {},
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
    permissionPresets: { catalog() { return { options: [{ value: 'workspace-write', name: 'Workspace write' }, { value: 'read-only', name: 'Read only' }] } }, set() {} },
    attachments: { async saveImages(inputs) { return inputs.map((item, index) => ({ attachmentId: `a${index}`, mediaType: item.mediaType, bytes: item.data.length, width: 1, height: 1, name: item.name })) } },
    skills: { async list() { return [{ name: 'demo', description: 'Demo skill', source: 'user' }] } },
    connectors: { async *watchServers() { yield { available: true, revision: 'r1', servers: [{ id: 'mcp-1', name: 'demo', state: 'on' }] } } },
    worktrees: {}, sandboxPolicy: { registerWritableRoot() { return () => {} } },
  }
  const logger = { warn() {}, error() {} }
  const host = new TerminalHost(fake, { home, logger })
  host.registerUi()
  await host.start()
  const sessionId = (await fake.sessionController.create({ cwd: home })).sessionId
  const names = { home, host, fake, sessions, prompts, handlers, routes, sessionId }
  return {
    ...names,
    async close() {
      await host.stop()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export { newClientId }
