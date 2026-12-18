/**
 * Host-only helpers for exact webServer routes.
 *
 * Client bundles cannot import this module. Every browser-facing route in the
 * suite registers through registerSecureRoute so DSH's route authentication,
 * body limits and error redaction stay in one place.
 */
import { requireService } from './compat.js'

export const STATUS_BY_CODE = Object.freeze({
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  unsupportedMediaType: 415,
  payloadTooLarge: 413,
  conflict: 409,
  serviceUnavailable: 503,
  internal: 500,
})

export function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

export function sendFailure(res, status, code, message) {
  sendJson(res, status, { ok: false, code, message })
}

/**
 * Read a JSON object body with a hard size cap. Rejects once the cap is
 * crossed instead of accumulating the rest of an oversized request.
 */
export function readJsonBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    let chunks = []
    let bytes = 0
    let closed = false
    const fail = code => {
      if (closed) return
      closed = true
      const error = new Error(code)
      error.code = code
      error.status = code === 'body-too-large'
        ? STATUS_BY_CODE.payloadTooLarge
        : STATUS_BY_CODE.badRequest
      error.publicMessage = code === 'body-too-large'
        ? 'Request body too large.'
        : code === 'aborted'
          ? 'Request aborted.'
          : 'Unreadable request body.'
      reject(error)
    }
    const onData = chunk => {
      if (closed) {
        return
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > limit) {
        fail('body-too-large')
        // Stop retaining the rest of the body, but leave the socket writable so
        // the route can still send its 413 response. The caller closes the
        // connection after that response because the upload was not consumed.
        req.removeListener('data', onData)
        req.resume?.()
        return
      }
      chunks.push(buffer)
    }
    req.on('data', onData)
    req.on('end', () => {
      if (closed) return
      let value
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        chunks = []
        value = JSON.parse(text || '{}')
      } catch {
        fail('bad-request')
        return
      }
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        fail('bad-request')
        return
      }
      closed = true
      resolve(value)
    })
    req.on('error', () => fail('bad-request'))
    req.on('aborted', () => fail('aborted'))
  })
}

/**
 * Answer a failed request-body read. Oversized uploads were not consumed, so
 * that response closes the connection after the JSON error instead of trying
 * to reuse the unread stream. Both `message` and `error` are present because
 * the existing routes use both field names.
 */
export function sendRequestBodyFailure(res, error, fallback = 'Invalid JSON body') {
  const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest
  if (status === STATUS_BY_CODE.payloadTooLarge && !res.headersSent) {
    res.setHeader('connection', 'close')
  }
  const code = typeof error?.code === 'string' ? error.code : 'bad-request'
  const message = typeof error?.publicMessage === 'string' ? error.publicMessage : fallback
  sendJson(res, status, { ok: false, code, error: message, message })
}

function acceptsJson(req) {
  const value = req.headers?.['content-type']
  if (typeof value !== 'string') return false
  return value.split(';', 1)[0].trim().toLowerCase() === 'application/json'
}

/**
 * Register an authenticated exact route as an owned effect.
 *
 * DSH 0.3 WebServer resolves every route's auth policy and Connection supplies
 * the browser source checks and credential verification before the handler
 * runs. `auth: 'required'` here is intentional: these routes must never become
 * anonymous by accident. The old pre-0.3 `connection.requestRejection` seam is
 * gone; calling it made every plugin route answer 503 on DSH 0.3.
 * Handlers keep their own response bodies; this wrapper only adds the
 * method-level media check and stable 500 responses.
 */
export function registerSecureRoute(ctx, route, options = {}) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) return () => {}
  const { jsonMethods = ['POST', 'PUT', 'PATCH'], label } = options
  return ctx.effect(() => webServer.register({
    kind: 'exact',
    ...route,
    auth: 'required',
    handler: async (req, res) => {
      if (jsonMethods.includes(req.method) && !acceptsJson(req)) {
        sendFailure(res, STATUS_BY_CODE.unsupportedMediaType, 'unsupported-media-type', 'Expected application/json.')
        return
      }
      try {
        await route.handler(req, res)
      } catch (error) {
        console.error(`[${route.path}]`, error)
        if (!res.writableEnded) {
          const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal
          if (status === STATUS_BY_CODE.payloadTooLarge && !res.headersSent) res.setHeader('connection', 'close')
          const code = typeof error?.code === 'string' ? error.code : 'internal'
          const message = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Internal error.'
          sendFailure(res, status, code, message)
        }
      }
    },
  }), label ?? `secure-route:${route.path}`)
}

/** Fail-closed route registration for non-browser clients that keep their own token. */
export function registerTokenRoute(ctx, route) {
  const webServer = requireService(ctx, 'webServer')
  return ctx.effect(() => webServer.register({
    kind: 'exact',
    ...route,
    handler: async (req, res) => {
      try {
        await route.handler(req, res)
      } catch (error) {
        console.error(`[${route.path}]`, error)
        if (!res.writableEnded) {
          const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal
          if (status === STATUS_BY_CODE.payloadTooLarge && !res.headersSent) res.setHeader('connection', 'close')
          const code = typeof error?.code === 'string' ? error.code : 'internal'
          const message = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Internal error.'
          sendFailure(res, status, code, message)
        }
      }
    },
  }), `token-route:${route.path}`)
}
