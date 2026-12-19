/**
 * Token-protected loopback HTTP channel for the remote-relay CLI.
 *
 * It binds 127.0.0.1 with an operating-system assigned port. Every route
 * requires the per-activation random bearer token; remote addresses and
 * browser-origin requests are rejected before routing. This is not a DSH web
 * route and must never be exposed through port forwarding or a tunnel.
 */
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'

const BODY_LIMIT = 65536
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export class BridgeError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
    this.publicMessage = message
  }
}

function send(res, status, body) {
  const data = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(data)
}

function tokenMatches(header, token) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false
  const given = Buffer.from(header.slice(7), 'utf8')
  const expected = Buffer.from(token, 'utf8')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

async function readBody(req) {
  return await new Promise((resolve, reject) => {
    let total = 0
    const chunks = []
    let done = false
    const fail = error => {
      if (done) return
      done = true
      reject(error)
    }
    req.on('data', chunk => {
      if (done) return
      total += chunk.length
      if (total > BODY_LIMIT) {
        fail(new BridgeError(413, 'body-too-large', 'Request body too large.'))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        const value = JSON.parse(raw || '{}')
        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
          reject(new BridgeError(400, 'bad-request', 'Expected a JSON object.'))
        } else {
          resolve(value)
        }
      } catch {
        reject(new BridgeError(400, 'bad-request', 'Invalid JSON.'))
      }
    })
    req.on('error', () => fail(new BridgeError(400, 'bad-request', 'Unreadable request body.')))
  })
}

function readHandshake(url) {
  const handshake = {}
  if (url.searchParams.has('epoch')) {
    const epoch = url.searchParams.get('epoch') ?? ''
    if (epoch.length > 128) throw new BridgeError(400, 'bad-request', 'epoch is too long.')
    handshake.epoch = epoch
  }
  if (url.searchParams.has('after')) {
    const after = Number.parseInt(url.searchParams.get('after') ?? '', 10)
    if (!Number.isSafeInteger(after) || after < 0) {
      throw new BridgeError(400, 'bad-request', 'after must be a non-negative integer.')
    }
    handshake.after = after
  }
  return handshake
}

/**
 * Start the local bridge.
 * @param {{ getStatus: Function, sendMessage: Function, getUpdates: Function }} handlers
 *   `getStatus(handshake)` and `getUpdates(handshake)` receive `{ after?, epoch? }`.
 */
export async function startBridge(handlers) {
  const token = randomBytes(32).toString('hex')

  const server = createServer(async (req, res) => {
    try {
      const remote = req.socket?.remoteAddress
      if (!LOOPBACK.has(remote)) {
        send(res, 403, { ok: false, code: 'forbidden', message: 'Loopback only.' })
        return
      }
      if (req.headers.origin !== undefined) {
        send(res, 403, { ok: false, code: 'forbidden', message: 'Browser origins are not accepted.' })
        return
      }
      if (!tokenMatches(req.headers.authorization, token)) {
        send(res, 401, { ok: false, code: 'unauthorized', message: 'Unauthorized.' })
        return
      }

      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/v1/status') {
        send(res, 200, { ok: true, ...(await handlers.getStatus(readHandshake(url))) })
        return
      }
      if (req.method === 'GET' && url.pathname === '/v1/updates') {
        const handshake = readHandshake(url)
        send(res, 200, { ok: true, ...(await handlers.getUpdates({ after: handshake.after ?? 0, epoch: handshake.epoch })) })
        return
      }
      if (req.method === 'POST' && url.pathname === '/v1/messages') {
        if (!String(req.headers['content-type'] ?? '').toLowerCase().includes('application/json')) {
          send(res, 415, { ok: false, code: 'unsupported-media-type', message: 'Expected application/json.' })
          return
        }
        const body = await readBody(req)
        const text = typeof body.text === 'string' ? body.text.trim() : ''
        if (text === '') {
          send(res, 400, { ok: false, code: 'bad-request', message: 'Message text is required.' })
          return
        }
        send(res, 200, { ok: true, ...(await handlers.sendMessage(text)) })
        return
      }
      if (['/v1/status', '/v1/updates', '/v1/messages'].includes(url.pathname)) {
        send(res, 405, { ok: false, code: 'method-not-allowed', message: 'Method not allowed.' })
        return
      }
      send(res, 404, { ok: false, code: 'not-found', message: 'Not found.' })
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500
      const code = typeof error?.code === 'string' ? error.code : 'internal'
      const message = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Internal error.'
      if (status >= 500) console.error('[remote-relay] bridge request failed:', error?.message ?? error)
      if (!res.writableEnded) send(res, status, { ok: false, code, message })
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    token,
    port,
    url: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise(resolve => {
        server.close(resolve)
        server.closeAllConnections?.()
      })
    },
  }
}
