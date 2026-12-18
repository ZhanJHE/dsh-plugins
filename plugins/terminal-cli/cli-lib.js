/** Loopback endpoint discovery and streaming helpers shared by dsh-tui and tests. */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'

export const ENDPOINT_FILE = 'terminal-cli-endpoint.json'

export function endpointPath(home = dshHome()) {
  return join(home, 'ck-plugin-suite', ENDPOINT_FILE)
}

export function parseEndpoint(text) {
  const value = JSON.parse(text)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('bad endpoint')
  if (value.version !== 1 || typeof value.url !== 'string' || typeof value.token !== 'string' ||
      value.token.length < 32) throw new Error('bad endpoint')
  const url = new URL(value.url)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port === '') {
    throw new Error('endpoint is not loopback')
  }
  return { url: value.url.replace(/\/$/u, ''), token: value.token, epoch: value.epoch ?? '' }
}

export function readEndpoint(path = endpointPath()) {
  if (!existsSync(path)) throw new Error('endpoint-missing')
  return parseEndpoint(readFileSync(path, 'utf8'))
}

export function newClientId(prefix = 'cli') {
  return `${prefix}-${randomUUID()}`
}

export class BridgeHttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'BridgeHttpError'
    this.status = status
    this.code = code
  }
}

export class BridgeClient {
  constructor(endpoint) {
    this.endpoint = endpoint
  }

  refreshEndpoint(path = endpointPath()) {
    this.endpoint = readEndpoint(path)
    return this.endpoint
  }

  headers(extra = {}) {
    return { authorization: `Bearer ${this.endpoint.token}`, ...extra }
  }

  async request(pathname, options = {}) {
    const method = options.method ?? 'GET'
    const headers = this.headers(options.body === undefined ? {} : { 'content-type': 'application/json' })
    let response
    try {
      response = await fetch(`${this.endpoint.url}${pathname}`, {
        method, headers, signal: options.signal,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      throw new BridgeHttpError(0, 'offline', '无法连接 DSH 的命令行服务，请确认桌面端正在运行且「命令行模式」已启用。')
    }
    let body
    try { body = await response.json() } catch { throw new BridgeHttpError(response.status, 'bad-response', `HTTP ${response.status}`) }
    if (!response.ok || body?.ok !== true) {
      throw new BridgeHttpError(response.status, body?.code ?? 'request-failed', body?.message ?? `HTTP ${response.status}`)
    }
    return body
  }

  status() {
    return this.request('/v1/status')
  }

  sessions() {
    return this.request('/v1/sessions')
  }

  open(body) {
    return this.request('/v1/open', { method: 'POST', body })
  }

  prompt(sessionId, clientId, text, options = {}) {
    const requestId = options.requestId ?? newClientId('ask')
    return this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/prompt`, {
      method: 'POST',
      body: {
        clientId, requestId, text, mode: options.mode === 'steer' ? 'steer' : 'queue',
        ...(options.images?.length ? { images: options.images } : {}),
      },
    })
  }

  action(sessionId, action, clientId, body = {}) {
    return this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/${action}`, {
      method: 'POST', body: { clientId, ...body },
    })
  }

  answer(interactionId, clientId, body) {
    return this.request(`/v1/interactions/${encodeURIComponent(interactionId)}`, {
      method: 'POST', body: { clientId, ...body },
    })
  }

  catalog() {
    return this.request('/v1/catalog')
  }

  /**
   * Open the long-lived event channel. The server releases every lease of a
   * terminal when this TCP connection closes.
   */
  async watch(clientId, { onEvent, onClose, signal } = {}) {
    let response
    try {
      response = await fetch(`${this.endpoint.url}/v1/watch?clientId=${encodeURIComponent(clientId)}`, {
        headers: this.headers(), signal,
      })
    } catch (error) {
      if (error?.name === 'AbortError') return
      throw new BridgeHttpError(0, 'offline', '无法连接 DSH 的命令行服务。')
    }
    if (!response.ok) {
      let body
      try { body = await response.json() } catch { /* ignore */ }
      throw new BridgeHttpError(response.status, body?.code ?? 'watch-failed', body?.message ?? `HTTP ${response.status}`)
    }
    try {
      await readNdjson(response.body, value => onEvent?.(value), signal)
    } catch (error) {
      if (error?.name !== 'AbortError' && !signal?.aborted) onEvent?.({ type: 'transport-error', message: error?.message ?? String(error) })
    } finally {
      if (!signal?.aborted) onClose?.()
    }
  }

  async follow(sessionId, clientId, { onFrame, onClose, signal } = {}) {
    let response
    try {
      response = await fetch(`${this.endpoint.url}/v1/sessions/${encodeURIComponent(sessionId)}/follow?clientId=${encodeURIComponent(clientId)}`, {
        headers: this.headers(), signal,
      })
    } catch (error) {
      if (error?.name === 'AbortError') return
      throw new BridgeHttpError(0, 'offline', '无法连接会话事件流。')
    }
    if (!response.ok) {
      let body
      try { body = await response.json() } catch { /* ignore */ }
      throw new BridgeHttpError(response.status, body?.code ?? 'follow-failed', body?.message ?? `HTTP ${response.status}`)
    }
    try {
      await readNdjson(response.body, value => onFrame?.(value), signal)
    } catch (error) {
      if (error?.name !== 'AbortError' && !signal?.aborted) onFrame?.({ type: 'error', message: error?.message ?? String(error) })
    } finally {
      if (!signal?.aborted) onClose?.()
    }
  }
}

/** Incrementally decode a UTF-8 NDJSON response body. */
export async function readNdjson(body, onValue, signal) {
  if (!body) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      if (signal?.aborted) break
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      while (true) {
        const newline = buffer.indexOf('\n')
        if (newline < 0) break
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line === '') continue
        let parsed
        try { parsed = JSON.parse(line) } catch { continue }
        onValue(parsed)
      }
    }
    buffer += decoder.decode()
    const tail = buffer.trim()
    if (tail !== '') {
      try { onValue(JSON.parse(tail)) } catch { /* ignore truncated tail */ }
    }
  } finally {
    try { await reader.cancel() } catch { /* already closed */ }
  }
}

/**
 * Parse an SSE route used by the desktop Client. Kept browser-free for tests
 * and for command-line diagnostics.
 */
export async function readSse(body, onValue, signal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      while (true) {
        const boundary = buffer.indexOf('\n\n')
        if (boundary < 0) break
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const data = block.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n')
        if (!data) continue
        try { onValue(JSON.parse(data)) } catch { /* ignore malformed frame */ }
      }
    }
  } finally {
    try { await reader.cancel() } catch { /* already closed */ }
  }
}
