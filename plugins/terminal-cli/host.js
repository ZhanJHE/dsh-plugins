/**
 * Host half of terminal-cli: an authenticated loopback bridge for the
 * dsh-tui process, authenticated DSH routes for the desktop Client, and the
 * shared in-memory lease coordinator. All session state and configuration
 * remain owned by DSH services.
 */
import { createServer } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshHome } from '../../shared/compat.js'
import { readJsonBody, registerSecureRoute, sendFailure, sendJson, STATUS_BY_CODE } from '../../shared/http.js'
import { LeaseError, LeaseManager } from './leases.js'
import { modelList } from './render.js'

export const UI_PATH = '/ck-suite/terminal-cli'
export const ENDPOINT_FILE = 'terminal-cli-endpoint.json'
const BODY_LIMIT = 1024 * 1024
const IMAGE_BODY_LIMIT = 16 * 1024 * 1024
const HEARTBEAT_MS = 10000
export const UI_DISCONNECT_GRACE_MS = 3000
const MAX_TEXT = 200000
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const CLIENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u
const RESUME_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.publicMessage = message
  }
}

function fail(status, code, message) {
  throw new HttpError(status, code, message)
}

function clip(value, limit) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`
}

function tokenMatches(header, token) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false
  const given = Buffer.from(header.slice(7), 'utf8')
  const expected = Buffer.from(token, 'utf8')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function contentText(content) {
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('')
}

function writeLine(res, value) {
  if (res.writableEnded || res.destroyed) return false
  res.write(`${JSON.stringify(value)}\n`)
  return true
}

function writeSse(res, value) {
  if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(value)}\n\n`)
}

export function pathsFor(home = dshHome()) {
  const base = join(home, 'ck-plugin-suite')
  return {
    base,
    endpoint: join(base, ENDPOINT_FILE),
    bin: join(base, 'bin'),
  }
}

function writePrivate(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, file)
  try { chmodSync(file, 0o600) } catch { /* Windows uses inherited profile ACLs. */ }
}

export function writeLaunchers(bin, cliPath, node = process.env.DSH_NODE_EXECUTABLE || process.execPath, platform = process.platform) {
  mkdirSync(bin, { recursive: true })
  const cmd = [
    '@echo off',
    'setlocal',
    'set "ELECTRON_RUN_AS_NODE=1"',
    `"${node}" "${cliPath}" %*`,
    '',
  ].join('\r\n')
  writeFileSync(join(bin, 'dsh-tui.cmd'), cmd, 'utf8')
  const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`
  const shellFile = join(bin, 'dsh-tui')
  writeFileSync(shellFile, [
    '#!/bin/sh',
    `ELECTRON_RUN_AS_NODE=1 exec ${quote(node)} ${quote(cliPath)} "$@"`,
    '',
  ].join('\n'), 'utf8')
  try { chmodSync(shellFile, 0o755) } catch { /* irrelevant on Windows */ }
  return {
    cmd: join(bin, 'dsh-tui.cmd'),
    posix: shellFile,
    current: platform === 'win32' ? join(bin, 'dsh-tui.cmd') : shellFile,
  }
}

export function endpointFor(url, token, epoch, pid = process.pid) {
  return { version: 1, url, token, epoch, pid, at: new Date().toISOString() }
}

export class TerminalHost {
  constructor(ctx, options = {}) {
    this.ctx = ctx
    this.home = options.home ?? dshHome()
    this.paths = pathsFor(this.home)
    this.log = options.logger ?? console
    this.manager = new LeaseManager(options.leaseOptions)
    this.watchers = new Map()
    this.uiStreams = new Map()
    this.followers = new Map()
    this.interactions = new Map()
    this.accepted = new Map()
    this.epoch = randomBytes(8).toString('hex')
    this.token = randomBytes(32).toString('hex')
    this.server = null
    this.port = 0
    this.url = ''
    this.timer = null
    this.stopped = false
    this.offLease = null
    this.uiDisposers = []
    this.cleanupListeners = []
    this.uiGraceMs = Number.isFinite(options.uiGraceMs) && options.uiGraceMs >= 0
      ? options.uiGraceMs
      : UI_DISCONNECT_GRACE_MS
    this.uiGraceTimers = new Map()
  }

  service(name) {
    return typeof this.ctx.get === 'function' ? this.ctx.get(name) : undefined
  }

  async start() {
    this.offLease = this.manager.subscribe(lease => this.onLease(lease))
    this.installInteractionListeners()
    await new Promise((resolveListen, reject) => {
      const server = createServer((req, res) => { void this.onRequest(req, res) })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        this.server = server
        const address = server.address()
        this.port = typeof address === 'object' && address ? address.port : 0
        this.url = `http://127.0.0.1:${this.port}`
        this.server = server
        resolveListen()
      })
    })
    if (this.stopped) {
      await new Promise(resolveClose => {
        this.server?.close(() => resolveClose())
        this.server?.closeAllConnections?.()
      })
      this.server = null
      return
    }
    mkdirSync(this.paths.base, { recursive: true })
    writePrivate(this.paths.endpoint, `${JSON.stringify(endpointFor(this.url, this.token, this.epoch), null, 2)}\n`)
    writeLaunchers(this.paths.bin, fileURLToPath(new URL('./cli.mjs', import.meta.url)))
    this.timer = setInterval(() => this.tick(), HEARTBEAT_MS)
    this.timer.unref?.()
  }

  installInteractionListeners() {
    const delegate = async (sessionId, next, fallback) => {
      if (typeof sessionId !== 'string' || sessionId === '') {
        return typeof next === 'function' ? next() : fallback
      }
      // The desktop's official answerers are not routed through askClient, but
      // their unresolved request still blocks an exclusive handoff.
      this.manager.pending(sessionId, 1)
      try {
        return typeof next === 'function' ? await next() : fallback
      } finally {
        this.manager.pending(sessionId, -1)
      }
    }
    const onApproval = async (request, next) => {
      const sessionId = request?.agent?.id ?? request?.sessionId
      const owner = sessionId ? this.manager.ownerOf(sessionId) : null
      if (!owner || owner.kind !== 'cli' || [...owner.ids].length !== 1) {
        return await delegate(sessionId, next, 'unavailable')
      }
      const clientId = [...owner.ids][0]
      if (!this.watchers.has(clientId)) return await delegate(sessionId, next, 'unavailable')
      return this.askClient({
        kind: 'approval', sessionId, clientId,
        toolName: String(request.toolName ?? ''),
        reason: typeof request.reason === 'string' ? clip(request.reason, 4000) : '',
        callId: typeof request.callId === 'string' ? request.callId : undefined,
        displayReason: request.displayReason,
        signal: request.signal,
      })
    }
    const onQuestion = async (request, next) => {
      const sessionId = request?.agent?.id ?? request?.sessionId
      const owner = sessionId ? this.manager.ownerOf(sessionId) : null
      if (!owner || owner.kind !== 'cli' || [...owner.ids].length !== 1) {
        return await delegate(sessionId, next, this.abortedQuestion())
      }
      const clientId = [...owner.ids][0]
      if (!this.watchers.has(clientId)) return await delegate(sessionId, next, this.abortedQuestion())
      return this.askClient({
        kind: 'question', sessionId, clientId,
        questions: request.questions,
        wait: request.wait,
        signal: request.signal,
      })
    }
    for (const [name, handler] of [['approval/request', onApproval], ['user-questions/request', onQuestion]]) {
      try {
        const off = this.ctx.on(name, handler)
        if (typeof off === 'function') this.cleanupListeners.push(off)
      } catch (error) {
        this.log.warn?.(`[terminal-cli] could not listen for ${name}:`, error?.message ?? error)
      }
    }
  }

  abortedQuestion() {
    const error = new Error('The terminal disconnected before answering.')
    error.name = 'UserQuestionError'
    error.code = 'ASK_ABORTED'
    return error
  }

  /** Ask the terminal that currently owns the Session and await its reply. */
  askClient(request) {
    const watcher = this.watchers.get(request.clientId)
    if (!watcher) return Promise.reject(this.abortedQuestion())
    const id = `ix-${randomUUID()}`
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.interactions.delete(id)
        if (request.signal) request.signal.removeEventListener?.('abort', onAbort)
        this.manager.pending(request.sessionId, -1)
      }
      const onAbort = () => {
        cleanup()
        if (request.kind === 'approval') resolve('cancelled')
        else reject(this.abortedQuestion())
      }
      this.interactions.set(id, {
        id, kind: request.kind, sessionId: request.sessionId, clientId: request.clientId,
        ...(request.kind === 'question' ? { questions: request.questions } : {}),
        cleanup, resolve, reject,
      })
      this.manager.pending(request.sessionId, 1)
      if (request.signal?.aborted) {
        onAbort()
        return
      }
      request.signal?.addEventListener?.('abort', onAbort, { once: true })
      const { signal: _signal, clientId: _clientId, ...visible } = request
      const delivered = writeLine(watcher.res, { type: 'interaction', interaction: { id, ...visible } })
      if (delivered === false) onAbort()
    })
  }

  answerInteraction(id, body, clientId) {
    const pending = this.interactions.get(id)
    if (!pending) fail(404, 'interaction-not-found', '该审批或提问已经结束。')
    if (pending.clientId !== clientId) fail(403, 'not-owner', '只有当前占用者可以回答。')
    if (pending.kind === 'approval') {
      if (!['allowed-once', 'rejected', 'cancelled'].includes(body.decision)) {
        fail(400, 'bad-decision', 'decision 只能是 allowed-once、rejected 或 cancelled。')
      }
      pending.cleanup()
      pending.resolve(body.decision)
      return { accepted: true, decision: body.decision }
    }
    if (body.decision === 'cancelled' || body.cancel === true) {
      pending.cleanup()
      pending.reject(this.abortedQuestion())
      return { accepted: true, cancelled: true }
    }
    const expected = (pending.questions ?? []).map(item => item?.id)
    const answers = Array.isArray(body.answers) ? body.answers : []
    if (answers.length !== expected.length || expected.some(key => answers.filter(item => item?.id === key).length !== 1)) {
      fail(400, 'bad-answer', 'answers 必须与提问一一对应。')
    }
    for (const item of answers) {
      if (!Array.isArray(item.selected) || item.selected.some(label => typeof label !== 'string')) {
        fail(400, 'bad-answer', 'selected 必须是字符串数组。')
      }
      if (item.custom !== undefined && typeof item.custom !== 'string') {
        fail(400, 'bad-answer', 'custom 必须是字符串。')
      }
    }
    pending.cleanup()
    pending.resolve({ answers: answers.map(item => ({
      id: item.id, selected: [...item.selected], ...(item.custom ? { custom: item.custom } : {}),
    })) })
    return { accepted: true }
  }

  cancelClientInteractions(kind, id) {
    for (const pending of [...this.interactions.values()]) {
      if (kind !== 'cli' || pending.clientId !== id) continue
      pending.cleanup()
      if (pending.kind === 'approval') pending.resolve('cancelled')
      else pending.reject(this.abortedQuestion())
    }
  }

  broadcast(kind, value) {
    if (kind === 'cli') {
      for (const watcher of this.watchers.values()) writeLine(watcher.res, value)
    } else if (kind === 'ui') {
      for (const stream of this.uiStreams.values()) writeSse(stream.res, value)
    } else {
      this.broadcast('cli', value)
      this.broadcast('ui', value)
    }
  }

  onLease(lease) {
    this.broadcast('all', { type: 'lease', lease, at: Date.now() })
    const active = new Set(lease.ownerIds ?? [])
    const followers = this.followers.get(lease.sessionId)
    if (!followers) return
    for (const follower of [...followers]) {
      if (lease.ownerKind === follower.kind && active.has(follower.clientId)) continue
      follower.abort.abort()
      followers.delete(follower)
    }
    if (followers.size === 0) this.followers.delete(lease.sessionId)
  }

  tick() {
    for (const [id, watcher] of this.watchers) {
      this.manager.touch('cli', id)
      writeLine(watcher.res, { type: 'heartbeat', at: Date.now(), epoch: this.epoch })
    }
    for (const [id, stream] of this.uiStreams) {
      this.manager.touch('ui', id)
      writeSse(stream.res, { type: 'heartbeat', at: Date.now() })
    }
    try { this.manager.sweep() } catch { /* keep the heartbeat alive */ }
  }

  async onRequest(req, res) {
    try {
      const remote = req.socket?.remoteAddress
      if (!LOOPBACK.has(remote)) fail(403, 'forbidden', 'Loopback only.')
      if (req.headers.origin !== undefined || req.headers.referer !== undefined) {
        fail(403, 'forbidden', 'Browser origins are not accepted.')
      }
      let host
      try { host = new URL(`http://${req.headers.host}`) } catch { fail(403, 'bad-host', 'Bad Host header.') }
      if (host.hostname !== '127.0.0.1' || Number(host.port) !== this.port) fail(403, 'bad-host', 'Bad Host header.')
      if (!tokenMatches(req.headers.authorization, this.token)) fail(401, 'unauthorized', 'Unauthorized.')
      const url = new URL(req.url || '/', this.url)
      const route = `${req.method} ${url.pathname}`
      if (route === 'GET /v1/status') {
        sendJson(res, 200, {
          ok: true, version: 1, pid: process.pid, epoch: this.epoch,
          active: [...this.manager.records.values()].filter(item => item.owner).length,
        })
        return
      }
      if (route === 'GET /v1/watch') return this.openWatch(req, res, url)
      if (route === 'GET /v1/sessions') {
        sendJson(res, 200, { ok: true, sessions: await this.listSessions() })
        return
      }
      if (route === 'GET /v1/catalog') {
        sendJson(res, 200, { ok: true, ...(await this.catalog()) })
        return
      }
      if (req.method === 'GET' && /^\/v1\/sessions\/[^/]+\/follow$/u.test(url.pathname)) {
        await this.follow(req, res, url)
        return
      }
      if (req.method === 'GET' && /^\/v1\/sessions\/[^/]+\/(commands|mcp)$/u.test(url.pathname)) {
        const match = /^\/v1\/sessions\/([^/]+)\/(commands|mcp)$/u.exec(url.pathname)
        const clientId = this.requireClient(url.searchParams.get('clientId'))
        const sessionId = decodeURIComponent(match[1])
        this.requireOwner(sessionId, clientId)
        if (match[2] === 'commands') sendJson(res, 200, { ok: true, commands: await this.sessionCommands(sessionId) })
        else sendJson(res, 200, { ok: true, ...(await this.mcpList()) })
        return
      }
      if (req.method === 'POST') {
        if (!String(req.headers['content-type'] ?? '').toLowerCase().includes('application/json')) {
          fail(415, 'unsupported-media-type', 'Expected application/json.')
        }
        if (url.pathname === '/v1/open') {
          const body = await readJsonBody(req, BODY_LIMIT)
          sendJson(res, 200, { ok: true, ...(await this.open(body)) })
          return
        }
        let match = /^\/v1\/interactions\/([^/]+)$/u.exec(url.pathname)
        if (match) {
          const body = await readJsonBody(req, BODY_LIMIT)
          const result = this.answerInteraction(decodeURIComponent(match[1]), body, this.requireClient(body.clientId))
          sendJson(res, 200, { ok: true, ...result })
          return
        }
        match = /^\/v1\/sessions\/([^/]+)\/(prompt|cancel|rename|fork|model|permissions|approval|command|release|mcp)$/u.exec(url.pathname)
        if (match) {
          const body = await readJsonBody(req, url.pathname.endsWith('/prompt') ? IMAGE_BODY_LIMIT : BODY_LIMIT)
          const clientId = this.requireClient(body.clientId)
          const sessionId = decodeURIComponent(match[1])
          if (match[2] === 'release') {
            sendJson(res, 200, { ok: true, lease: this.manager.release(sessionId, { kind: 'cli', id: clientId }) })
            return
          }
          this.requireOwner(sessionId, clientId)
          sendJson(res, 200, { ok: true, ...(await this.sessionAction(match[2], sessionId, clientId, body)) })
          return
        }
      }
      const known = ['/v1/status', '/v1/watch', '/v1/sessions', '/v1/catalog', '/v1/open']
      if (known.includes(url.pathname) || url.pathname.startsWith('/v1/sessions/') || url.pathname.startsWith('/v1/interactions/')) {
        fail(405, 'method-not-allowed', 'Method not allowed.')
      }
      fail(404, 'not-found', 'Not found.')
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500
      const code = typeof error?.code === 'string' ? error.code : 'internal'
      const message = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Internal error.'
      if (status >= 500) this.log.error?.(`[terminal-cli] ${req.method} request failed:`, error?.message ?? error)
      if (status === STATUS_BY_CODE.payloadTooLarge && !res.headersSent) res.setHeader('connection', 'close')
      if (!res.headersSent) sendFailure(res, status, code, message)
      else if (!res.writableEnded) res.end()
    }
  }

  requireClient(clientId) {
    if (typeof clientId !== 'string' || !CLIENT_ID.test(clientId)) fail(400, 'bad-client', 'Invalid clientId.')
    if (!this.watchers.has(clientId)) fail(409, 'not-connected', '终端连接尚未建立，请重试。')
    this.manager.touch('cli', clientId)
    return clientId
  }

  requireOwner(sessionId, clientId) {
    if (!this.manager.isOwner(sessionId, 'cli', clientId)) {
      const lease = this.manager.snapshot(sessionId)
      fail(423, 'session-locked', lease.ownerKind === 'ui'
        ? '该会话正在桌面端使用，终端已禁用；请先显式接管。'
        : '当前终端没有该会话的控制权。')
    }
  }

  /** Serialize a mutation against explicit takeover until its promises settle. */
  beginOperation(sessionId, clientId) {
    const operation = this.manager.beginOperation(sessionId, { kind: 'cli', id: clientId })
    if (operation === null) this.requireOwner(sessionId, clientId)
    return operation
  }

  openWatch(req, res, url) {
    const clientId = url.searchParams.get('clientId') ?? ''
    if (!CLIENT_ID.test(clientId)) fail(400, 'bad-client', 'Invalid clientId.')
    const old = this.watchers.get(clientId)
    if (old) {
      try { old.res.end() } catch { /* replaced */ }
    }
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    })
    this.watchers.set(clientId, { res, at: Date.now() })
    this.manager.touch('cli', clientId)
    writeLine(res, { type: 'snapshot', epoch: this.epoch, leases: this.manager.snapshotAll() })
    for (const pending of this.interactions.values()) {
      if (pending.clientId === clientId) {
        const internal = pending
        writeLine(res, { type: 'interaction-pending', id: internal.id, kind: internal.kind })
      }
    }
    const cleanup = () => {
      if (this.watchers.get(clientId)?.res !== res) return
      this.watchers.delete(clientId)
      this.cancelClientInteractions('cli', clientId)
      this.manager.disconnect('cli', clientId)
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
  }

  async listSessions() {
    const listed = await this.ctx.sessionController.list({}, new AbortController().signal)
    const archived = this.archivedIds()
    const items = Array.isArray(listed?.items) ? listed.items : []
    const output = []
    for (const item of items) {
      if (!item || typeof item.sessionId !== 'string') continue
      if (item.origin === 'subagent' || item.origin === 'side' || archived.has(item.sessionId)) continue
      let title = ''
      try {
        const value = await this.ctx.sessionQuery.readTitle(item.sessionId)
        title = typeof value === 'string' ? value : value?.title ?? ''
      } catch { /* a cold or migrating title is optional */ }
      const lease = this.manager.snapshot(item.sessionId)
      output.push({
        sessionId: item.sessionId,
        title: clip(title.trim() || '未命名会话', 200),
        running: item.running === true,
        updatedAt: Number(item.updatedAt ?? 0),
        cwd: typeof item.cwd === 'string' ? item.cwd : '',
        agentPreset: typeof item.agentPreset === 'string' ? item.agentPreset : '',
        ownerKind: lease.ownerKind,
        locked: lease.pending > 0,
      })
    }
    output.sort((a, b) => b.updatedAt - a.updatedAt)
    return output
  }

  archivedIds() {
    try {
      const values = this.ctx.workspaceRegistry?.archivedSessionIds
      return new Set(Array.isArray(values) ? values : [])
    } catch {
      return new Set()
    }
  }

  async ensureWorkspace(cwd) {
    let directory
    try { directory = resolve(cwd) } catch { fail(400, 'bad-cwd', '工作目录无效。') }
    if (!isAbsolute(directory)) fail(400, 'bad-cwd', '工作目录必须是绝对路径。')
    let workspace
    try { workspace = await this.ctx.workspaceRegistry.resolveByPath?.(directory) } catch { /* optional lookup */ }
    if (!workspace && typeof this.ctx.workspaceRegistry.create === 'function') {
      try { workspace = await this.ctx.workspaceRegistry.create(directory) } catch { /* sessionController may still accept cwd */ }
    }
    return { cwd: directory, workspace }
  }

  async open(body) {
    const clientId = this.requireClient(body.clientId)
    let sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    let created = false
    let warnings = []
    if (sessionId === '') {
      const cwdInput = typeof body.cwd === 'string' && body.cwd.trim() !== '' ? body.cwd : process.cwd()
      const { cwd, workspace } = await this.ensureWorkspace(cwdInput)
      // DSH accepts either the registered workspace or a raw cwd, never both.
      const request = workspace?.id ? { workspaceId: workspace.id } : { cwd }
      if (typeof body.preset === 'string' && body.preset.trim() !== '') request.agentPreset = body.preset.trim()
      let result
      try { result = await this.ctx.sessionController.create(request) } catch (error) {
        fail(400, 'create-failed', error?.publicMessage ?? error?.message ?? '创建会话失败。')
      }
      sessionId = result?.sessionId
      if (typeof sessionId !== 'string' || sessionId === '') fail(500, 'create-failed', 'DSH 没有返回会话 ID。')
      created = true
    } else {
      if (!RESUME_ID.test(sessionId)) fail(400, 'bad-session', '无效的会话 ID。')
      const sessions = await this.listSessions()
      if (!sessions.some(item => item.sessionId === sessionId)) {
        fail(404, 'session-not-found', '找不到该会话，或它是归档/子代理会话。')
      }
    }
    // The bridge protocol is fail-closed: only an explicit boolean true may
    // displace the current holder. A missing or non-boolean value queues.
    const takeover = body.takeover === true
    const lease = this.manager.acquire(sessionId, { kind: 'cli', id: clientId, takeover })
    if (!lease.granted) {
      return { granted: false, lease, session: await this.sessionInfo(sessionId) }
    }
    const operation = this.beginOperation(sessionId, clientId)
    const checkOwnership = () => {
      if (!operation.isValid()) fail(423, 'session-lost', '会话控制权已转移，操作未完成。')
    }
    try {
      if (typeof body.title === 'string' && body.title.trim() !== '') {
        checkOwnership()
        await this.ctx.sessionController.rename({ sessionId, title: body.title.trim().slice(0, 200) })
        checkOwnership()
      }
      if (body.model) {
        checkOwnership()
        await this.applyModel(sessionId, body.model)
        checkOwnership()
      }
      if (body.permission) {
        checkOwnership()
        warnings.push(...await this.applyPermission(sessionId, body.permission))
        checkOwnership()
      }
      if (body.approval) {
        checkOwnership()
        warnings.push(...await this.applyApproval(sessionId, body.approval))
        checkOwnership()
      }
      if (Array.isArray(body.addDirs) && body.addDirs.length > 0) {
        checkOwnership()
        warnings.push(...await this.addDirs(sessionId, body.addDirs))
        checkOwnership()
      }
      if (body.worktree === true) {
        checkOwnership()
        warnings.push(...await this.createWorktree(sessionId))
        checkOwnership()
      }
    } catch (error) {
      if (lease.granted) this.manager.release(sessionId, { kind: 'cli', id: clientId })
      if (error instanceof HttpError) throw error
      fail(400, 'session-option-failed', error?.publicMessage ?? error?.message ?? '应用会话选项失败。')
    } finally {
      operation.end()
    }
    return {
      granted: true,
      lease: this.manager.snapshot(sessionId),
      session: await this.sessionInfo(sessionId),
      warnings,
      created,
    }
  }

  async sessionInfo(sessionId) {
    let title = ''
    let cwd = ''
    let agentPreset = ''
    try {
      const value = await this.ctx.sessionQuery.readTitle(sessionId)
      title = typeof value === 'string' ? value : value?.title ?? ''
    } catch { /* optional */ }
    const sessions = await this.listSessions()
    const listed = sessions.find(item => item.sessionId === sessionId)
    if (listed) {
      cwd = listed.cwd
      agentPreset = listed.agentPreset
      title ||= listed.title
    }
    let header
    try {
      const log = await this.ctx.sessionQuery.readSession(sessionId)
      header = log?.session ?? log?.header
      if (!cwd && typeof header?.cwd === 'string') cwd = header.cwd
      if (!agentPreset && typeof header?.agentPreset === 'string') agentPreset = header.agentPreset
    } catch { /* optional history read */ }
    return { sessionId, title: title || '未命名会话', cwd, agentPreset, lease: this.manager.snapshot(sessionId) }
  }

  async liveAgent(sessionId) {
    let resolved
    try { resolved = await this.ctx.sessionController.resolveAgent(sessionId) } catch (error) {
      fail(409, 'agent-unavailable', error?.publicMessage ?? error?.message ?? '会话代理不可用。')
    }
    if (!resolved || resolved.error || !resolved.agent) {
      const message = resolved?.error?.message ?? '会话代理不可用。'
      fail(409, 'agent-unavailable', message)
    }
    return resolved.agent
  }

  async catalog() {
    let models = null
    let permissions = null
    let commands = null
    let skills = null
    const modelController = this.service('modelController')
    if (modelController?.catalog) {
      try { models = modelList(await modelController.catalog()) } catch { models = null }
    }
    const presets = this.service('permissionPresets')
    if (presets?.catalog) {
      try {
        const raw = presets.catalog()
        const options = Array.isArray(raw?.options) ? raw.options : []
        permissions = {
          options: options.map(item => {
            const value = typeof item?.value === 'string' ? item.value : typeof item?.id === 'string' ? item.id : ''
            return {
              value,
              name: typeof item?.name === 'string' ? item.name : value,
              ...(typeof item?.description === 'string' ? { description: item.description } : {}),
            }
          }).filter(item => item.value !== ''),
        }
      } catch { permissions = null }
    }
    const skillService = this.service('skills')
    if (skillService?.list) {
      try {
        const listed = await skillService.list()
        skills = (Array.isArray(listed) ? listed : listed?.skills ?? []).map(item => ({
          id: item?.name ?? item?.id ?? '', name: item?.title ?? item?.name ?? item?.id ?? '',
          description: clip(item?.description ?? '', 300), source: item?.source ?? item?.provider ?? '',
        })).filter(item => item.id)
      } catch { skills = null }
    }
    return { models, permissions, skills, approvalPolicies: ['ask', 'never'], commands }
  }

  async sessionCommands(sessionId) {
    const agent = await this.liveAgent(sessionId)
    const list = await this.ctx.commands.list(agent)
    return Array.isArray(list) ? list.map(item => ({ name: item.name, description: item.description, input: item.input })) : []
  }

  async mcpList() {
    try {
      const state = await this.mcpState()
      if (!state.available) return { available: false, servers: [] }
      return {
        available: true,
        revision: state.revision ?? '',
        servers: (state.servers ?? []).map(server => ({
          id: server.id, name: server.name, state: server.state, error: server.error ?? '',
          transport: server.raw?.transport ?? server.raw?.type ?? '',
        })),
      }
    } catch (error) {
      if (error instanceof HttpError) throw error
      fail(503, 'mcp-unavailable', error?.message ?? '无法读取 Connectors 配置。')
    }
  }

  async mcpState() {
    const connectors = this.service('connectors')
    if (!connectors?.watchServers) return { available: false, servers: [] }
    const controller = new AbortController()
    try {
      for await (const listed of connectors.watchServers(controller.signal)) {
        controller.abort()
        if (listed?.available === false) return { available: false, servers: [] }
        return { available: true, revision: listed?.revision ?? '', servers: listed?.servers ?? [] }
      }
      return { available: false, servers: [] }
    } finally {
      controller.abort()
    }
  }

  async mcpAction(body) {
    const connectors = this.service('connectors')
    if (!connectors?.watchServers) fail(409, 'mcp-unavailable', '当前 DSH profile 未启用 Connectors 配置。')
    const state = await this.mcpState()
    if (!state.available) fail(409, 'mcp-unavailable', '当前 DSH profile 未启用 Connectors 配置。')
    const action = typeof body.action === 'string' ? body.action : 'list'
    if (action === 'list') return this.mcpList()
    const id = typeof body.id === 'string' ? body.id : ''
    try {
      if (action === 'enable' || action === 'disable') {
        if (id === '') fail(400, 'bad-mcp-id', '需要 MCP 服务器 ID。')
        await connectors.setServerEnabled(id, action === 'enable', state.revision)
        return { message: `已${action === 'enable' ? '启用' : '停用'} ${id}；与桌面 Connectors 设置同步。`, ...(await this.mcpList()) }
      }
      if (action === 'remove') {
        if (id === '') fail(400, 'bad-mcp-id', '需要 MCP 服务器 ID。')
        await connectors.removeServer(id, state.revision)
        return { message: `已移除 ${id}。`, ...(await this.mcpList()) }
      }
      if (action === 'add') {
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(name)) fail(400, 'bad-mcp-name', 'MCP 服务器名称只能包含字母、数字、点、下划线和连字符。')
        const remote = body.transport === 'streamable-http'
        if (remote) {
          let parsed
          try { parsed = new URL(body.url) } catch { fail(400, 'bad-mcp-url', 'MCP URL 无效。') }
          if (!['http:', 'https:'].includes(parsed.protocol)) fail(400, 'bad-mcp-url', 'MCP URL 必须是 http 或 https。')
        } else {
          if (typeof body.command !== 'string' || body.command.trim() === '') fail(400, 'bad-mcp-command', 'stdio MCP 需要命令。')
        }
        const draft = {
          name,
          transport: remote ? 'streamable-http' : 'stdio',
          url: remote ? String(body.url).trim() : '',
          headers: [],
          command: remote ? '' : body.command.trim(),
          args: remote ? [] : (Array.isArray(body.args) ? body.args.map(String) : []),
          env: [],
          cwd: '',
          auth: 'none',
          token: '',
          clientId: '',
          scope: '',
        }
        await connectors.saveServer(draft, state.revision)
        return { message: `已添加 MCP 服务器 ${name}；带凭据/OAuth 的配置请在桌面 Connectors 页完成。`, ...(await this.mcpList()) }
      }
      fail(400, 'bad-mcp-action', '未知的 MCP 操作。')
    } catch (error) {
      if (error instanceof HttpError) throw error
      fail(409, 'mcp-failed', error?.publicMessage ?? error?.message ?? 'MCP 配置操作失败。')
    }
  }

  async applyModel(sessionId, selection) {
    const provider = typeof selection?.provider === 'string' ? selection.provider.trim() : ''
    const model = typeof selection?.model === 'string' ? selection.model.trim() : ''
    if (provider === '' || model === '') fail(400, 'bad-model', '模型需要 provider 和 model。')
    const request = { sessionId, provider, model }
    if (typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== '') {
      request.reasoningEffort = selection.reasoningEffort
    }
    try { return await this.ctx.sessionController.selectModel(request) } catch (error) {
      fail(400, 'bad-model', error?.publicMessage ?? error?.message ?? '无法选择该模型。')
    }
  }

  sessionOf(agent) {
    return agent?.session ?? agent?.ctx?.session
  }

  async applyPermission(sessionId, name) {
    const presets = this.service('permissionPresets')
    if (!presets?.set) return ['当前 DSH 未提供权限预设服务，未应用权限选项。']
    const agent = await this.liveAgent(sessionId)
    const session = this.sessionOf(agent)
    if (!session) return ['当前 DSH 会话对象不可用，未应用权限选项。']
    try {
      if (presets.catalog) {
      const catalog = presets.catalog()
      const options = Array.isArray(catalog?.options) ? catalog.options : Array.isArray(catalog?.presets) ? catalog.presets : []
      if (options.length > 0 && !options.some(item => (item?.value ?? item?.id ?? item?.name) === name)) {
          fail(400, 'bad-permission', `未知权限预设：${name}。`)
        }
      }
      presets.set(session, String(name))
      return []
    } catch (error) {
      if (error instanceof HttpError) throw error
      fail(400, 'bad-permission', error?.publicMessage ?? error?.message ?? '无法应用该权限预设。')
    }
  }

  async applyApproval(sessionId, policy) {
    if (!['ask', 'never'].includes(policy)) fail(400, 'bad-approval', '审批策略只能是 ask 或 never。')
    const agent = await this.liveAgent(sessionId)
    try { this.ctx.approval.setPolicy(agent, policy); return [] } catch (error) {
      fail(400, 'bad-approval', error?.publicMessage ?? error?.message ?? '无法切换审批策略。')
    }
  }

  async addDirs(sessionId, dirs) {
    const policy = this.service('sandboxPolicy')
    if (!policy?.registerWritableRoot) return ['当前 DSH 未提供沙箱目录授权服务，未添加额外目录。']
    const agent = await this.liveAgent(sessionId)
    const session = this.sessionOf(agent)
    if (!session) return ['当前 DSH 会话对象不可用，未添加额外目录。']
    const warnings = []
    for (const raw of Array.isArray(dirs) ? dirs : []) {
      if (typeof raw !== 'string' || raw.trim() === '') continue
      try { policy.registerWritableRoot(session, resolve(raw)); } catch (error) {
        warnings.push(`无法授权目录 ${raw}: ${error?.message ?? error}`)
      }
    }
    return warnings
  }

  async createWorktree(sessionId) {
    const worktrees = this.service('worktrees')
    if (!worktrees?.create) return ['当前 DSH 未提供工作树服务，未创建工作树。']
    try {
      const agent = await this.liveAgent(sessionId)
      const created = await worktrees.create(agent, {}, new AbortController().signal)
      const path = created?.path ?? created?.cwd ?? created?.directory
      if (typeof path !== 'string' || path === '') return ['工作树已创建，但 DSH 没有返回路径。']
      return [`已创建工作树：${path}`]
    } catch (error) {
      return [`无法创建工作树：${error?.message ?? error}`]
    }
  }

  async existingRequest(sessionId, requestId) {
    if (this.accepted.has(`${sessionId}:${requestId}`)) return true
    try {
      const log = await this.ctx.sessionQuery.readSession(sessionId)
      const events = Array.isArray(log?.events) ? log.events : Array.isArray(log) ? log : []
      return events.some(event => {
        if (event?.type !== 'user/message') return false
        const source = event.data?.message?.source ?? event.data?.source
        return source?.rpcId === requestId
      })
    } catch {
      return false
    }
  }

  async saveImages(images) {
    if (!Array.isArray(images) || images.length === 0) return []
    if (images.length > 8) fail(400, 'too-many-images', '每次最多附带 8 张图片。')
    const attachments = this.service('attachments')
    if (!attachments?.saveImages) fail(409, 'attachments-unavailable', '当前 DSH 未提供附件服务。')
    const inputs = []
    for (const image of images) {
      const mediaType = image?.mediaType
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mediaType)) {
        fail(400, 'bad-image', '仅支持 PNG、JPEG、WebP、GIF 图片。')
      }
      if (typeof image.data !== 'string' || image.data.length === 0) fail(400, 'bad-image', '图片数据为空。')
      const data = Buffer.from(image.data, 'base64')
      if (data.length === 0 || data.length > 10 * 1024 * 1024) fail(400, 'bad-image', '图片为空或超过 10MB。')
      inputs.push({ mediaType, data, name: typeof image.name === 'string' ? image.name.slice(0, 200) : undefined })
    }
    try {
      const refs = await attachments.saveImages(inputs)
      return (Array.isArray(refs) ? refs : []).map(ref => ({ type: 'image', attachment: ref }))
    } catch (error) {
      fail(400, 'bad-image', error?.publicMessage ?? error?.message ?? '无法保存图片附件。')
    }
  }

  async sessionAction(action, sessionId, clientId, body) {
    const operation = this.beginOperation(sessionId, clientId)
    const checkOwnership = () => {
      if (!operation.isValid()) fail(423, 'session-lost', '会话控制权已转移，操作未完成。')
    }
    try {
    if (action === 'prompt') {
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      const images = await this.saveImages(body.images)
      checkOwnership()
      if (text === '' && images.length === 0) fail(400, 'empty-prompt', '消息不能为空。')
      if (text.length > MAX_TEXT) fail(413, 'message-too-large', '消息过长。')
      const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9._:-]{8,100}$/u.test(body.requestId)
        ? body.requestId : `tui-${randomUUID()}`
      const duplicate = await this.existingRequest(sessionId, requestId)
      checkOwnership()
      if (duplicate) {
        return { accepted: true, duplicate: true, requestId, sessionId }
      }
      const mode = body.mode === 'steer' ? 'steer' : 'queue'
      const content = [...(text !== '' ? [{ type: 'text', text }] : []), ...images]
      try {
        await this.ctx.sessionController.prompt({ requestId, sessionId, mode, content }, operation.signal)
      } catch (error) {
        checkOwnership()
        fail(409, 'prompt-failed', error?.publicMessage ?? error?.message ?? '消息未被会话接受。')
      }
      checkOwnership()
      this.accepted.set(`${sessionId}:${requestId}`, Date.now())
      if (this.accepted.size > 500) this.accepted.delete(this.accepted.keys().next().value)
      return { accepted: true, requestId, sessionId, mode }
    }
    if (action === 'cancel') {
      try { return await (this.ctx.sessionController.cancel({ sessionId }) ?? { accepted: true }) } catch (error) {
        fail(409, 'cancel-failed', error?.publicMessage ?? error?.message ?? '无法取消回合。')
      }
    }
    if (action === 'rename') {
      const title = typeof body.title === 'string' ? body.title.trim() : ''
      if (title === '' || title.length > 200) fail(400, 'bad-title', '标题长度应为 1–200。')
      try { return await this.ctx.sessionController.rename({ sessionId, title }) } catch (error) {
        fail(409, 'rename-failed', error?.publicMessage ?? error?.message ?? '重命名失败。')
      }
    }
    if (action === 'fork') {
      const request = { sessionId }
      if (Number.isInteger(body.atSeq)) request.atSeq = body.atSeq
      if (body.origin === 'side') request.origin = 'side'
      try { return await this.ctx.sessionController.fork(request) } catch (error) {
        fail(409, 'fork-failed', error?.publicMessage ?? error?.message ?? '分叉失败。')
      }
    }
    if (action === 'model') return await this.applyModel(sessionId, body)
    if (action === 'permissions') return { warnings: await this.applyPermission(sessionId, String(body.name ?? '')) }
    if (action === 'approval') return { warnings: await this.applyApproval(sessionId, String(body.policy ?? body.approval ?? '')) }
    if (action === 'command') {
      const line = typeof body.line === 'string' ? body.line.trim() : ''
      if (line === '' || line.length > 8000) fail(400, 'bad-command', '命令不能为空且不能超过 8000 字符。')
      const agent = await this.liveAgent(sessionId)
      checkOwnership()
      let execution
      try { execution = await this.ctx.commands.execute(agent, line, [], operation.signal) } catch (error) {
        checkOwnership()
        fail(409, 'command-failed', error?.publicMessage ?? error?.message ?? '命令执行失败。')
      }
      if (!execution) fail(404, 'unknown-command', 'DSH 没有这个原生命令。')
      return { execution }
    }
    if (action === 'mcp') return await this.mcpAction(body)
    fail(404, 'not-found', 'Not found.')
    } finally {
      operation.end()
    }
  }

  async follow(req, res, url) {
    const match = /^\/v1\/sessions\/([^/]+)\/follow$/u.exec(url.pathname)
    if (!match) fail(404, 'not-found', 'Not found.')
    const sessionId = decodeURIComponent(match[1])
    const clientId = this.requireClient(url.searchParams.get('clientId'))
    this.requireOwner(sessionId, clientId)
    const controller = new AbortController()
    const follower = { clientId, kind: 'cli', abort: controller }
    if (!this.followers.has(sessionId)) this.followers.set(sessionId, new Set())
    this.followers.get(sessionId).add(follower)
    const cleanup = () => {
      this.followers.get(sessionId)?.delete(follower)
      if (this.followers.get(sessionId)?.size === 0) this.followers.delete(sessionId)
    }
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    })
    req.on('close', () => { controller.abort(); cleanup() })
    res.on('close', () => { controller.abort(); cleanup() })
    const maxMessages = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('maxMessages') ?? '80', 10) || 80))
    try {
      const stream = this.ctx.sessionController.follow({
        address: { kind: 'session', sessionId }, assistantStream: true, maxMessages,
      }, controller.signal)
      for await (const frame of stream) {
        if (res.writableEnded || res.destroyed) break
        writeLine(res, frame)
      }
    } catch (error) {
      if (!controller.signal.aborted && !res.writableEnded) {
        writeLine(res, { type: 'error', code: error?.code ?? 'follow-failed', message: error?.publicMessage ?? error?.message ?? '会话流已中断。' })
      }
    } finally {
      cleanup()
      if (!res.writableEnded) res.end()
    }
  }

  async openUi(req, res, url) {
    try {
      if (req.method === 'GET' && url.pathname === `${UI_PATH}/stream`) {
        const clientId = url.searchParams.get('clientId') ?? ''
        if (!CLIENT_ID.test(clientId)) {
          sendFailure(res, 400, 'bad-client', 'Invalid clientId.')
          return
        }
        const previous = this.uiStreams.get(clientId)
        this.cancelUiGrace(clientId)
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        res.write(': connected\n\n')
        this.uiStreams.set(clientId, { res })
        this.manager.touch('ui', clientId)
        writeSse(res, { type: 'snapshot', leases: this.manager.snapshotAll() })
        if (previous && previous.res !== res) {
          try { previous.res.end() } catch { /* replaced stream already closed */ }
        }
        const cleanup = () => {
          if (this.uiStreams.get(clientId)?.res !== res) return
          this.uiStreams.delete(clientId)
          this.scheduleUiDisconnect(clientId)
        }
        req.on('close', cleanup)
        res.on('close', cleanup)
        return
      }
      if (req.method === 'POST' && url.pathname === `${UI_PATH}/lease`) {
        const body = await readJsonBody(req, 8192)
        const clientId = body.clientId
        if (typeof clientId !== 'string' || !CLIENT_ID.test(clientId)) {
          sendFailure(res, 400, 'bad-client', 'Invalid clientId.')
          return
        }
        const action = typeof body.action === 'string' ? body.action : 'acquire'
        if (action === 'release') {
          const lease = body.sessionId ? this.manager.release(String(body.sessionId), { kind: 'ui', id: clientId }) : null
          sendJson(res, 200, { ok: true, lease })
          return
        }
        if (action === 'heartbeat') {
          this.manager.touch('ui', clientId)
          sendJson(res, 200, { ok: true })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (!RESUME_ID.test(sessionId)) {
          sendFailure(res, 400, 'bad-session', 'Invalid sessionId.')
          return
        }
        const sessions = await this.listSessions()
        if (!sessions.some(item => item.sessionId === sessionId)) {
          sendFailure(res, 404, 'session-not-found', 'Session is not openable.')
          return
        }
        const lease = this.manager.acquire(sessionId, { kind: 'ui', id: clientId, takeover: true })
        sendJson(res, 200, { ok: true, lease, granted: lease.granted, pending: lease.pending })
        return
      }
      if (req.method === 'POST' && url.pathname === `${UI_PATH}/takeover`) {
        const body = await readJsonBody(req, 8192)
        const clientId = typeof body.clientId === 'string' ? body.clientId : ''
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (!CLIENT_ID.test(clientId) || !RESUME_ID.test(sessionId)) {
          sendFailure(res, 400, 'bad-request', 'Invalid clientId or sessionId.')
          return
        }
        const lease = this.manager.acquire(sessionId, { kind: 'ui', id: clientId, takeover: true })
        sendJson(res, 200, { ok: true, lease, granted: lease.granted, pending: lease.pending })
        return
      }
      sendFailure(res, STATUS_BY_CODE.notFound, 'not-found', 'Not found.')
    } catch (error) {
      if (!res.writableEnded) {
        const status = Number.isInteger(error?.status) ? error.status : 500
        if (status === STATUS_BY_CODE.payloadTooLarge && !res.headersSent) res.setHeader('connection', 'close')
        sendFailure(res, status, typeof error?.code === 'string' ? error.code : 'internal',
          typeof error?.publicMessage === 'string' ? error.publicMessage : 'Internal error.')
      }
    }
  }

  cancelUiGrace(clientId) {
    const timer = this.uiGraceTimers.get(clientId)
    if (timer === undefined) return
    clearTimeout(timer)
    this.uiGraceTimers.delete(clientId)
  }

  scheduleUiDisconnect(clientId) {
    if (this.stopped) return
    this.cancelUiGrace(clientId)
    const timer = setTimeout(() => {
      if (this.uiGraceTimers.get(clientId) !== timer) return
      this.uiGraceTimers.delete(clientId)
      if (this.stopped || this.uiStreams.has(clientId)) return
      this.cancelClientInteractions('ui', clientId)
      this.manager.disconnect('ui', clientId)
    }, this.uiGraceMs)
    timer.unref?.()
    this.uiGraceTimers.set(clientId, timer)
  }

  registerUi() {
    for (const suffix of ['/stream', '/lease', '/takeover']) {
      const path = `${UI_PATH}${suffix}`
      this.uiDisposers.push(registerSecureRoute(this.ctx, {
        path,
        handler: (req, res) => this.openUi(req, res, new URL(req.url || path, 'http://localhost')),
      }, { label: `terminal-cli: desktop ${suffix}`, jsonMethods: suffix === '/stream' ? [] : ['POST'] }))
    }
  }

  async stop() {
    if (this.stopped) return
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    for (const timer of this.uiGraceTimers.values()) clearTimeout(timer)
    this.uiGraceTimers.clear()
    this.offLease?.()
    this.offLease = null
    for (const dispose of this.uiDisposers.splice(0)) {
      try { dispose?.() } catch { /* teardown is best effort */ }
    }
    for (const off of this.cleanupListeners.splice(0)) {
      try { off() } catch { /* teardown is best effort */ }
    }
    for (const pending of [...this.interactions.values()]) {
      try {
        pending.cleanup()
        if (pending.kind === 'approval') pending.resolve('cancelled')
        else pending.reject(this.abortedQuestion())
      } catch { /* already settled */ }
    }
    for (const followers of this.followers.values()) {
      for (const follower of [...followers]) follower.abort.abort()
    }
    this.followers.clear()
    for (const watcher of this.watchers.values()) {
      try { watcher.res.end() } catch { /* closed */ }
    }
    for (const stream of this.uiStreams.values()) {
      try { stream.res.end() } catch { /* closed */ }
    }
    this.watchers.clear()
    this.uiStreams.clear()
    for (const record of this.manager.records.values()) {
      for (const id of record.owner?.kind === 'ui' ? [...record.owner.ids] : []) {
        try { this.manager.disconnect('ui', id) } catch { /* ignore */ }
      }
    }
    if (this.server) {
      await new Promise(resolveClose => {
        this.server.close(() => resolveClose())
        this.server.closeAllConnections?.()
      })
      this.server = null
    }
    try {
      const current = JSON.parse(readFileSync(this.paths.endpoint, 'utf8'))
      if (current?.token === this.token) rmSync(this.paths.endpoint, { force: true })
    } catch { /* absent or replaced */ }
    this.manager.reset()
  }
}

export function applyTerminalCli(ctx) {
  const runtime = new TerminalHost(ctx)
  runtime.registerUi()
  ctx.effect(() => {
    void runtime.start().catch(error => {
      if (!runtime.stopped) console.error('[terminal-cli] startup failed:', error?.message ?? error)
    })
    return () => runtime.stop().catch(error => {
      console.error('[terminal-cli] shutdown failed:', error?.message ?? error)
    })
  }, 'terminal-cli: lifecycle')
  return runtime
}
