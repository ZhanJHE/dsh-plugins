#!/usr/bin/env node
/**
 * Internal per-user broker for agent-bus. It is spawned lazily by the CLI;
 * agents never talk to it directly and never poll it. One local IPC endpoint
 * carries one request per connection (listen keeps its connection until one
 * message arrives or its bounded timeout expires).
 */
import { appendFileSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import {
  BusError, IDLE_SHUTDOWN_MS, MAX_FRAME_BYTES, MAX_MESSAGES, PROTOCOL_VERSION,
  RETENTION_MS, busHome, endpointFor, ensureBusHome, ensureToken, logPath, messageId, normalizeFrom,
  parseAfter, pidPath, statePath, tokensEqual, validateChannel,
  validateMessageText, validateTimeoutMs,
} from './common.mjs'

const home = busHome()
const endpoint = endpointFor(home)
const stateFile = statePath(home)
const pidFile = pidPath(home)
const logFile = logPath(home)
let token = null
let state = loadState()
let server = null
let idleTimer = null
let stopping = false
const connections = new Set()
const waiters = new Set()

function log(message) {
  try {
    ensureBusHome(home)
    appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`, { encoding: 'utf8', mode: 0o600 })
  } catch {}
}

function emptyState() {
  return { version: PROTOCOL_VERSION, channels: {} }
}

function validStoredMessage(message) {
  return message !== null && typeof message === 'object'
    && typeof message.id === 'string'
    && Number.isSafeInteger(message.seq) && message.seq >= 1
    && typeof message.text === 'string'
    && typeof message.from === 'string'
    && typeof message.sentAt === 'string'
    && (message.replyTo === null || typeof message.replyTo === 'string')
}

function loadState() {
  if (!existsSync(stateFile)) return emptyState()
  try {
    const parsed = JSON.parse(readFileSync(stateFile, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || parsed.channels === null
      || typeof parsed.channels !== 'object' || Array.isArray(parsed.channels)) {
      throw new Error('state.json has an invalid shape')
    }
    const next = emptyState()
    for (const [name, raw] of Object.entries(parsed.channels)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(name) || raw === null || typeof raw !== 'object') continue
      let messages = Array.isArray(raw.messages) ? raw.messages.filter(validStoredMessage) : []
      messages.sort((left, right) => left.seq - right.seq)
      const seen = new Set()
      messages = messages.filter(message => {
        if (seen.has(message.seq)) return false
        seen.add(message.seq)
        return true
      })
      let nextSeq = Number.isSafeInteger(raw.nextSeq) && raw.nextSeq >= 1 ? raw.nextSeq : 1
      if (messages.length > 0) nextSeq = Math.max(nextSeq, messages[messages.length - 1].seq + 1)
      next.channels[name] = { nextSeq, messages }
    }
    return next
  } catch (error) {
    try { renameSync(stateFile, `${stateFile}.corrupt-${Date.now()}`) } catch {}
    log(`state load failed: ${error?.stack ?? error}`)
    return emptyState()
  }
}

function saveState() {
  ensureBusHome(home)
  const temporary = `${stateFile}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(temporary, stateFile)
}

function getChannel(name) {
  let channel = state.channels[name]
  if (channel === undefined) {
    channel = { nextSeq: 1, messages: [] }
    state.channels[name] = channel
  }
  if (!Array.isArray(channel.messages)) channel.messages = []
  return channel
}

function pruneChannel(name, now) {
  const channel = getChannel(name)
  const cutoff = now - RETENTION_MS
  let messages = channel.messages.filter(message => {
    const at = Date.parse(message.sentAt)
    return !Number.isFinite(at) || at >= cutoff
  })
  if (messages.length > MAX_MESSAGES) messages = messages.slice(messages.length - MAX_MESSAGES)
  if (messages.length !== channel.messages.length) channel.messages = messages
  return channel
}

function pruneAll(now) {
  for (const name of Object.keys(state.channels)) pruneChannel(name, now)
}

function findMessage(id) {
  if (typeof id !== 'string') return undefined
  for (const channel of Object.values(state.channels)) {
    const found = channel.messages.find(message => message.id === id)
    if (found !== undefined) return found
  }
  return undefined
}

function sendResponse(socket, response) {
  if (socket.destroyed) return
  try { socket.end(`${JSON.stringify(response)}\n`) } catch {}
}

function finishWaiter(waiter, response) {
  if (waiter.done) return
  waiter.done = true
  clearTimeout(waiter.timer)
  waiters.delete(waiter)
  sendResponse(waiter.socket, response)
  scheduleIdle()
}

function removeWaiterBySocket(socket) {
  for (const waiter of waiters) {
    if (waiter.socket === socket) {
      waiter.done = true
      clearTimeout(waiter.timer)
      waiters.delete(waiter)
    }
  }
}

function deliverWaiters(message) {
  let delivered = 0
  for (const waiter of [...waiters]) {
    if (waiter.channel !== message.channel || message.seq <= waiter.after) continue
    finishWaiter(waiter, { ok: true, message })
    delivered += 1
  }
  return delivered
}

function appendMessage({ channel, from, text, replyTo = null }) {
  const name = validateChannel(channel)
  const sender = normalizeFrom(from)
  const body = validateMessageText(text)
  const now = Date.now()
  const target = pruneChannel(name, now)
  const before = { nextSeq: target.nextSeq, messages: target.messages.slice() }
  const message = {
    type: 'message',
    id: messageId(),
    seq: target.nextSeq,
    channel: name,
    from: sender,
    text: body,
    replyTo,
    sentAt: new Date(now).toISOString(),
  }
  target.nextSeq += 1
  target.messages.push(message)
  pruneChannel(name, now)
  try {
    saveState()
  } catch (error) {
    target.nextSeq = before.nextSeq
    target.messages = before.messages
    throw error
  }
  const listeners = deliverWaiters(message)
  const receipt = { ok: true, id: message.id, seq: message.seq, channel: name, listeners }
  if (replyTo !== null) receipt.replyTo = replyTo
  return receipt
}

function pendingMessage(channel, after) {
  const tailSeq = channel.nextSeq - 1
  if (after > tailSeq) {
    throw new BusError('INVALID_CURSOR', `cursor ${after} is ahead of channel tail ${tailSeq}`, { after, latestSeq: tailSeq })
  }
  if (after === tailSeq) return null
  const next = channel.messages.find(message => message.seq > after)
  if (next === undefined || next.seq > after + 1) {
    throw new BusError('CURSOR_EXPIRED', `messages after cursor ${after} are no longer retained`, {
      after,
      oldestSeq: next?.seq ?? null,
      latestSeq: tailSeq,
    })
  }
  return next
}

function beginListen(request, socket) {
  const channelName = validateChannel(request.channel)
  const timeoutMs = validateTimeoutMs(request.timeoutMs)
  const requestedAfter = parseAfter(request.after)
  const now = Date.now()
  const channel = pruneChannel(channelName, now)
  const after = requestedAfter === undefined ? channel.nextSeq - 1 : requestedAfter
  const immediate = pendingMessage(channel, after)
  if (immediate !== null) return { ok: true, message: immediate }

  const waiter = { socket, channel: channelName, after, done: false, timer: null }
  waiter.timer = setTimeout(() => {
    finishWaiter(waiter, {
      ok: false,
      error: { code: 'TIMEOUT', message: `no message within ${timeoutMs}ms` },
    })
  }, timeoutMs)
  waiters.add(waiter)
  socket.once('close', () => {
    if (!waiter.done) {
      waiter.done = true
      clearTimeout(waiter.timer)
      waiters.delete(waiter)
      scheduleIdle()
    }
  })
  return undefined
}

function handleRequest(request, socket) {
  try {
    if (request === null || typeof request !== 'object' || Array.isArray(request)) {
      throw new BusError('INVALID_REQUEST', 'request must be a JSON object')
    }
    if (!tokensEqual(token, request.token)) {
      sendResponse(socket, { ok: false, error: { code: 'UNAUTHORIZED', message: 'invalid agent-bus token' } })
      return
    }
    if (request.v !== PROTOCOL_VERSION) throw new BusError('UNSUPPORTED_PROTOCOL', `unsupported agent-bus protocol version`)
    const now = Date.now()
    pruneAll(now)
    switch (request.op) {
      case 'send': {
        let channel = validateChannel(request.channel)
        let replyTo = request.replyTo ?? null
        if (replyTo !== null) {
          const original = findMessage(replyTo)
          if (original === undefined) throw new BusError('MESSAGE_EXPIRED', `message ${replyTo} is no longer available`)
          if (request.channel !== undefined && validateChannel(request.channel) !== original.channel) {
            throw new BusError('INVALID_ARGUMENT', `replyTo belongs to channel ${original.channel}`)
          }
          channel = original.channel
        }
        sendResponse(socket, appendMessage({ channel, from: request.from, text: request.text, replyTo }))
        return
      }
      case 'reply': {
        const original = findMessage(request.messageId)
        if (original === undefined) throw new BusError('MESSAGE_EXPIRED', `message ${String(request.messageId)} is no longer available`)
        sendResponse(socket, appendMessage({ channel: original.channel, from: request.from, text: request.text, replyTo: original.id }))
        return
      }
      case 'listen': {
        const response = beginListen(request, socket)
        if (response !== undefined) sendResponse(socket, response)
        return
      }
      default:
        throw new BusError('INVALID_REQUEST', 'unknown agent-bus operation')
    }
  } catch (error) {
    if (error instanceof BusError) {
      sendResponse(socket, { ok: false, error: { code: error.code, message: error.message, ...(error.details ?? {}) } })
    } else {
      log(`request failed: ${error?.stack ?? error}`)
      sendResponse(socket, { ok: false, error: { code: 'INTERNAL', message: 'internal agent-bus broker error' } })
    }
  }
}

function scheduleIdle() {
  if (stopping || idleTimer !== null || connections.size > 0) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (connections.size === 0) shutdown()
  }, IDLE_SHUTDOWN_MS)
  idleTimer.unref()
}

function markActive() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

function cleanupFiles() {
  try {
    if (existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() === String(process.pid)) unlinkSync(pidFile)
  } catch {}
  if (process.platform !== 'win32') {
    try { if (existsSync(endpoint)) unlinkSync(endpoint) } catch {}
  }
}

function shutdown() {
  if (stopping) return
  stopping = true
  if (idleTimer !== null) clearTimeout(idleTimer)
  for (const waiter of [...waiters]) {
    finishWaiter(waiter, { ok: false, error: { code: 'BROKER_SHUTDOWN', message: 'agent-bus broker is stopping' } })
  }
  try { server?.close() } catch {}
  for (const socket of connections) {
    try { socket.destroy() } catch {}
  }
  cleanupFiles()
  setTimeout(() => process.exit(0), 20).unref()
}

function attachSocket(socket) {
  connections.add(socket)
  markActive()
  let buffer = ''
  let handled = false
  socket.setEncoding('utf8')
  socket.on('error', () => {})
  socket.on('data', chunk => {
    if (handled) return
    buffer += chunk
    if (Buffer.byteLength(buffer, 'utf8') > MAX_FRAME_BYTES) {
      handled = true
      sendResponse(socket, { ok: false, error: { code: 'REQUEST_TOO_LARGE', message: 'request exceeds frame limit' } })
      return
    }
    const newline = buffer.indexOf('\n')
    if (newline < 0) return
    handled = true
    const line = buffer.slice(0, newline).trim()
    buffer = ''
    let request
    try {
      request = JSON.parse(line)
    } catch {
      sendResponse(socket, { ok: false, error: { code: 'INVALID_REQUEST', message: 'request is not valid JSON' } })
      return
    }
    handleRequest(request, socket)
  })
  socket.on('close', () => {
    connections.delete(socket)
    removeWaiterBySocket(socket)
    scheduleIdle()
  })
}

function probeExisting() {
  return new Promise(resolve => {
    const probe = net.createConnection(endpoint)
    const timer = setTimeout(() => { probe.destroy(); resolve(false) }, 250)
    probe.once('connect', () => { clearTimeout(timer); probe.destroy(); resolve(true) })
    probe.once('error', () => { clearTimeout(timer); resolve(false) })
  })
}

async function start() {
  ensureBusHome(home)
  token = ensureToken(home)
  if (process.platform !== 'win32' && existsSync(endpoint)) {
    if (await probeExisting()) process.exit(0)
    try { unlinkSync(endpoint) } catch {}
  }
  server = net.createServer(attachSocket)
  server.on('error', error => {
    if (error?.code === 'EADDRINUSE') { process.exit(0) }
    log(`broker listen failed: ${error?.stack ?? error}`)
    process.exitCode = 1
  })
  server.listen(endpoint, () => {
    try { writeFileSync(pidFile, `${process.pid}\n`, { encoding: 'utf8', mode: 0o600 }) } catch {}
    scheduleIdle()
  })
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  process.on('uncaughtException', error => { log(`uncaught: ${error?.stack ?? error}`) })
  process.on('unhandledRejection', error => { log(`unhandled: ${error?.stack ?? error}`) })
}

start().catch(error => { log(`broker start failed: ${error?.stack ?? error}`); process.exit(1) })
