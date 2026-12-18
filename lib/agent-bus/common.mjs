/**
 * Shared protocol constants and validation for the standalone local agent bus.
 *
 * Nothing in this directory is a DSH plugin, a model tool, or a Skill: agents
 * invoke bin/agent-bus.mjs as an ordinary command-line program.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const PROTOCOL_VERSION = 1
export const DEFAULT_CHANNEL = 'default'
export const DEFAULT_TIMEOUT_MS = 30_000
export const MIN_TIMEOUT_MS = 50
export const MAX_TIMEOUT_MS = 5 * 60 * 1000
export const MAX_FROM_CHARS = 80
export const MAX_FRAME_BYTES = 256 * 1024

function positiveEnv(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

export const MAX_MESSAGE_BYTES = positiveEnv('AGENT_BUS_MAX_TEXT_BYTES', 16 * 1024)
export const MAX_MESSAGES = positiveEnv('AGENT_BUS_MAX_MESSAGES', 256)
export const RETENTION_MS = positiveEnv('AGENT_BUS_RETENTION_MS', 10 * 60 * 1000)
export const IDLE_SHUTDOWN_MS = positiveEnv('AGENT_BUS_IDLE_MS', 5 * 60 * 1000)

export class BusError extends Error {
  constructor(code, message, details = undefined) {
    super(message)
    this.name = 'BusError'
    this.code = code
    this.details = details
  }
}

/** Per-user runtime directory; all cooperating agents must share the same one. */
export function busHome() {
  const configured = process.env.AGENT_BUS_HOME
  return resolve(configured !== undefined && configured.trim() !== '' ? configured : join(homedir(), '.agent-bus'))
}

export function ensureBusHome(home = busHome()) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  try { chmodSync(home, 0o700) } catch {}
  return home
}

function hashFor(home) {
  return createHash('sha256').update(home).digest('hex').slice(0, 24)
}

/** Local-only IPC endpoint: a Windows named pipe, or a short POSIX socket path. */
export function endpointFor(home = busHome()) {
  const id = hashFor(home)
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\agent-bus-${id}`
    : join(tmpdir(), `agent-bus-${id}.sock`)
}

export const tokenPath = home => join(home, 'token')
export const statePath = home => join(home, 'state.json')
export const pidPath = home => join(home, 'broker.pid')
export const logPath = home => join(home, 'broker.log')

export function readToken(home) {
  try {
    const token = readFileSync(tokenPath(home), 'utf8').trim()
    return /^[a-f0-9]{64}$/u.test(token) ? token : null
  } catch {
    return null
  }
}

export function ensureToken(home = busHome()) {
  ensureBusHome(home)
  const existing = readToken(home)
  if (existing !== null) return existing
  const candidate = randomBytes(32).toString('hex')
  try {
    writeFileSync(tokenPath(home), candidate, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    return candidate
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    const raced = readToken(home)
    if (raced !== null) return raced
    throw new BusError('BROKER_UNAVAILABLE', 'agent-bus token file is unreadable')
  }
}

export function tokensEqual(expected, provided) {
  if (typeof provided !== 'string' || provided.length !== expected.length) return false
  // Both are validated as 64 lowercase hex characters before this call.
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(provided, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

export function validateChannel(value) {
  const channel = value === undefined ? DEFAULT_CHANNEL : value
  if (typeof channel !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(channel)) {
    throw new BusError('INVALID_ARGUMENT', 'channel must be 1-64 ASCII letters, digits, ".", "_" or "-" and start with a letter or digit')
  }
  return channel
}

export function normalizeFrom(value) {
  let from = value
  if (from === undefined) {
    const configured = process.env.AGENT_BUS_NAME
    from = configured !== undefined && configured.trim() !== '' ? configured : `agent-${process.pid}`
  }
  if (typeof from !== 'string') throw new BusError('INVALID_ARGUMENT', 'from must be a string')
  from = from.trim()
  if (from === '') throw new BusError('INVALID_ARGUMENT', 'from must not be empty')
  if ([...from].length > MAX_FROM_CHARS) throw new BusError('INVALID_ARGUMENT', `from must be at most ${MAX_FROM_CHARS} characters`)
  if (/[\u0000-\u001f\u007f]/u.test(from)) throw new BusError('INVALID_ARGUMENT', 'from must not contain control characters')
  return from
}

export function validateMessageText(value, maxBytes = MAX_MESSAGE_BYTES) {
  if (typeof value !== 'string') throw new BusError('INVALID_ARGUMENT', 'message text must be a string')
  if (value.trim() === '') throw new BusError('INVALID_ARGUMENT', 'message text must not be empty')
  if (value.includes('\0')) throw new BusError('INVALID_ARGUMENT', 'message text must not contain NUL')
  if (Buffer.byteLength(value, 'utf8') > maxBytes) {
    throw new BusError('MESSAGE_TOO_LONG', `message text exceeds ${maxBytes} UTF-8 bytes`)
  }
  return value
}

export function parseDurationMs(value) {
  if (typeof value !== 'string') throw new BusError('INVALID_ARGUMENT', 'timeout must look like 30s, 500ms or 2m')
  const match = /^(\d+)(ms|s|m)?$/u.exec(value.trim())
  if (match === null) throw new BusError('INVALID_ARGUMENT', 'timeout must look like 30s, 500ms or 2m')
  const multiplier = match[2] === 'm' ? 60_000 : match[2] === 'ms' ? 1 : 1000
  const ms = Number(match[1]) * multiplier
  if (!Number.isSafeInteger(ms) || ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
    throw new BusError('INVALID_ARGUMENT', `timeout must be between ${MIN_TIMEOUT_MS}ms and ${MAX_TIMEOUT_MS / 60_000}m`)
  }
  return ms
}

export function validateTimeoutMs(value) {
  if (value === undefined) return DEFAULT_TIMEOUT_MS
  if (!Number.isSafeInteger(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
    throw new BusError('INVALID_ARGUMENT', `timeout must be between ${MIN_TIMEOUT_MS}ms and ${MAX_TIMEOUT_MS / 60_000}m`)
  }
  return value
}

export function parseAfter(value) {
  if (value === undefined) return undefined
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value >= 0) return value
    throw new BusError('INVALID_ARGUMENT', 'after must be a non-negative integer sequence number')
  }
  if (typeof value !== 'string' || !/^\d+$/u.test(value.trim())) {
    throw new BusError('INVALID_ARGUMENT', 'after must be a non-negative integer sequence number')
  }
  const parsed = Number(value.trim())
  if (!Number.isSafeInteger(parsed)) throw new BusError('INVALID_ARGUMENT', 'after is too large')
  return parsed
}

export function messageId() {
  return `m_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`
}

export function formatError(error) {
  if (error instanceof BusError) {
    return { ok: false, error: { code: error.code, message: error.message, ...(error.details ?? {}) } }
  }
  if (error !== null && typeof error === 'object' && typeof error.code === 'string' && typeof error.message === 'string') {
    return { ok: false, error: { ...error } }
  }
  return { ok: false, error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } }
}
