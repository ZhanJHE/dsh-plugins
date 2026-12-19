/** Loopback endpoint discovery and HTTP helpers shared by the CLI and tests. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'

export const ENDPOINT_FILE = 'remote-relay-endpoint.json'

export function endpointPath() {
  return join(dshHome(), 'ck-plugin-suite', ENDPOINT_FILE)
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
  return { url: value.url.replace(/\/$/u, ''), token: value.token }
}

export function readEndpoint(path = endpointPath()) {
  if (!existsSync(path)) throw new Error('endpoint-missing')
  return parseEndpoint(readFileSync(path, 'utf8'))
}

export async function bridgeFetch(endpoint, pathname, options = {}) {
  const response = await fetch(`${endpoint.url}${pathname}`, {
    ...options,
    headers: {
      authorization: `Bearer ${endpoint.token}`,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
  })
  let body
  try {
    body = await response.json()
  } catch {
    throw new Error(`HTTP ${response.status}`)
  }
  if (!response.ok || body?.ok !== true) {
    const error = new Error(typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`)
    error.status = response.status
    if (typeof body?.code === 'string') error.code = body.code
    throw error
  }
  return body
}

/**
 * Read bridge status. With `{ epoch, cursor }` the host also returns the feed
 * handshake for that previous client cursor (reset/gap/events).
 */
export function getStatus(endpoint, handshake) {
  if (handshake === undefined) return bridgeFetch(endpoint, '/v1/status')
  const query = new URLSearchParams()
  if (handshake.epoch !== undefined) query.set('epoch', String(handshake.epoch))
  if (handshake.cursor !== undefined) query.set('after', String(handshake.cursor))
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return bridgeFetch(endpoint, `/v1/status${suffix}`)
}

export function getUpdates(endpoint, after, epoch) {
  const query = new URLSearchParams({ after: String(after) })
  if (epoch !== undefined) query.set('epoch', String(epoch))
  return bridgeFetch(endpoint, `/v1/updates?${query.toString()}`)
}

export function sendMessage(endpoint, text) {
  return bridgeFetch(endpoint, '/v1/messages', {
    method: 'POST',
    body: JSON.stringify({ text }),
  })
}
