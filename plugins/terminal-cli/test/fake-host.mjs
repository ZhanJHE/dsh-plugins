/** Minimal in-process DSH services used by terminal-cli integration tests. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalHost } from '../host.js'
import { newClientId } from '../cli-lib.js'

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('')
}

export async function createFakeHost(options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-terminal-cli-'))
  const sessions = new Map()
  const prompts = []
  const cancels = []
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
  const newRow = (sessionId, fields = {}) => ({
    sessionId, title: '', updatedAt: Date.now() + sessions.size, running: false, cwd: '', agentPreset: 'standard', origin: 'user',
    events: [], listeners: new Set(), seq: 0, inbox: { 'next-turn': [], 'next-step': [] }, turn: 0, current: null,
    messageSeq: 0, ...fields,
  })
  const splice = (sessionId, target, start, removedCount, inserted, outcome) => {
    const data = { target, start, inserted }
    if (removedCount > 0) data.removedCount = removedCount
    if (outcome !== undefined) data.outcome = outcome
    emit(sessionId, 'agent/inbox/spliced', data)
  }
  const enqueue = (sessionId, message, target = 'next-turn') => {
    const row = sessions.get(sessionId)
    const queue = row.inbox[target]
    const start = queue.length
    queue.push(message)
    splice(sessionId, target, start, 0, [message])
  }
  function dropQueued(sessionId, requestId) {
    const row = sessions.get(sessionId)
    if (!row) return false
    for (const target of ['next-step', 'next-turn']) {
      const queue = row.inbox[target]
      const index = queue.findIndex(message => message?.source?.rpcId === requestId)
      if (index < 0) continue
      queue.splice(index, 1)
      splice(sessionId, target, index, 1, [], 'canceled')
      return true
    }
    return false
  }
  function finishTurn(sessionId) {
    const row = sessions.get(sessionId)
    const current = row?.current
    if (!current) return false
    row.current = null
    row.finishTurn = null
    const text = current.messages.map(message => textOf(message.content)).join(' ')
    emit(sessionId, 'assistant/message', { turn: current.turn, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: `echo: ${text}` }] } })
    emit(sessionId, 'turn/end', { turn: current.turn, reason: { kind: 'completed' } })
    row.running = false
    drive(sessionId)
    return true
  }
  function startTurn(sessionId) {
    const row = sessions.get(sessionId)
    if (!row || row.running) return null
    const nextTurn = row.inbox['next-turn']
    const nextStep = row.inbox['next-step']
    if (nextTurn.length === 0 && nextStep.length === 0) return null
    const turn = ++row.turn
    row.running = true
    emit(sessionId, 'turn/start', { turn })
    const claimed = []
    if (nextStep.length > 0) {
      const removed = nextStep.splice(0, nextStep.length)
      splice(sessionId, 'next-step', 0, removed.length, [])
      claimed.push(...removed)
    }
    if (nextTurn.length > 0) {
      const removed = nextTurn.splice(0, 1)
      splice(sessionId, 'next-turn', 0, 1, [])
      claimed.push(...removed)
    }
    if (typeof options.preStep === 'function' && options.preStep({ sessionId, turn, messages: claimed })) {
      row.running = false
      emit(sessionId, 'turn/end', { turn, reason: { kind: 'blocked' } })
      drive(sessionId)
      return null
    }
    row.current = { turn, messages: claimed }
    emit(sessionId, 'step/start', { turn, step: 1 })
    for (const message of claimed) emit(sessionId, 'user/message', message)
    return row.current
  }
  function drive(sessionId) {
    const row = sessions.get(sessionId)
    if (!row || row.running) return
    const current = startTurn(sessionId)
    if (!current) return
    if (options.holdPrompt) {
      row.finishTurn = () => finishTurn(sessionId)
      return
    }
    if (options.promptDelay) {
      const timer = setTimeout(() => {
        if (row.current?.turn === current.turn) finishTurn(sessionId)
      }, options.promptDelay)
      timer.unref?.()
      return
    }
    finishTurn(sessionId)
  }

  const fake = {
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    on(name, fn) { handlers.set(name, fn); return () => handlers.delete(name) },
    get(name) { return this[name] },
    sessionController: {
      async list() {
        return {
          items: [...sessions.values()].map(({ title, events, listeners, seq, inbox, current, messageSeq, finishTurn, ...row }) => row),
        }
      },
      async create(request) {
        if (request.cwd && request.workspaceId) throw new Error('session.create accepts workspaceId or cwd, not both')
        const sessionId = `session-${sessions.size + 1}`
        sessions.set(sessionId, newRow(sessionId, { cwd: request.cwd, agentPreset: request.agentPreset ?? 'standard' }))
        return { sessionId, agentPreset: request.agentPreset ?? 'standard' }
      },
      async resolveAgent(sessionId) { return sessions.has(sessionId) ? { agent: agent(sessionId) } : { error: { message: 'missing' } } },
      async prompt(request) {
        prompts.push(request)
        const sessionId = request.sessionId
        const row = sessions.get(sessionId)
        if (row) {
          const message = {
            id: `msg-${sessionId}-${++row.messageSeq}`, role: 'user', content: request.content,
            source: { kind: 'user', rpcId: request.requestId },
          }
          enqueue(sessionId, message, request.mode === 'steer' ? 'next-step' : 'next-turn')
          drive(sessionId)
        }
        return { accepted: true }
      },
      async cancel(request) {
        cancels.push(request.sessionId)
        const row = sessions.get(request.sessionId)
        if (!row) return { accepted: true }
        for (const target of ['next-step', 'next-turn']) {
          const queue = row.inbox[target]
          const count = queue.length
          if (count === 0) continue
          queue.splice(0, count)
          splice(request.sessionId, target, 0, count, [], 'canceled')
        }
        if (row.current) {
          const current = row.current
          row.current = null
          row.finishTurn = null
          row.running = false
          emit(request.sessionId, 'turn/end', { turn: current.turn, reason: { kind: 'aborted' } })
        }
        return { accepted: true }
      },
      async rename(request) { const row = sessions.get(request.sessionId); row.title = request.title; return { title: request.title, seq: 1 } },
      async fork(request) {
        const sessionId = `fork-${sessions.size + 1}`
        const parent = sessions.get(request.sessionId)
        sessions.set(sessionId, newRow(sessionId, { title: 'fork', cwd: parent?.cwd ?? '', agentPreset: parent?.agentPreset ?? 'standard' }))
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
          if (options.holdSnapshotMs > 0) {
            await new Promise(resolveDelay => {
              const timer = setTimeout(resolveDelay, options.holdSnapshotMs)
              timer.unref?.()
              signal.addEventListener('abort', () => { clearTimeout(timer); resolveDelay() }, { once: true })
            })
          }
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
  return {
    home, host, fake, sessions, prompts, handlers, routes, sessionId, cancels, emit, dropQueued, finishTurn,
    async close() {
      await host.stop()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export { newClientId }
