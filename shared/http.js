/**
 * Host-only helpers for exact webServer routes.
 *
 * Client bundles cannot import this module. Every browser-facing route in the
 * suite registers through registerSecureRoute so authentication, origin checks,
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
    let text = ''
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
    req.on('data', chunk => {
      if (closed) {
        req.destroy?.()
        return
      }
      text += chunk
      if (Buffer.byteLength(text, 'utf8') > limit) {
        fail('body-too-large')
        req.destroy?.()
      }
    })
    req.on('end', () => {
      if (closed) return
      let value
      try {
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
 * Return the status to reject with, or undefined when the request is admitted.
 * A missing connection service fails closed: an unauthenticated route is worse
 * than a route that temporarily answers 503.
 */
export function rejectionStatus(ctx, req) {
  const connection = ctx.get('connection')
  if (connection === undefined || typeof connection.requestRejection !== 'function') {
    return STATUS_BY_CODE.serviceUnavailable
  }
  const rejection = connection.requestRejection({ headers: req.headers })
  if (rejection !== undefined) return rejection
  const headers = req.headers || {}
  // A browser that declares a cross-site fetch is rejected even if its Origin
  // happens to string-match the local server origin.
  const site = headers['sec-fetch-site']
  if (typeof site === 'string' && site.trim().toLowerCase() === 'cross-site') {
    return STATUS_BY_CODE.forbidden
  }
  const origin = headers.origin
  if (typeof origin === 'string' && origin !== '') {
    let expected
    try {
      expected = ctx.get('webServer')?.getOrigin?.()
    } catch {
      expected = undefined
    }
    if (typeof expected === 'string' && expected !== '') {
      let normalizedOrigin
      let normalizedExpected
      try {
        // Compare origins, not raw strings: trailing slashes and default ports
        // are equivalent (`http://127.0.0.1:13143/` vs `http://127.0.0.1:13143`).
        normalizedOrigin = new URL(origin).origin
        normalizedExpected = new URL(expected).origin
      } catch {
        // An Origin that is not a URL cannot be admitted.
        return STATUS_BY_CODE.forbidden
      }
      if (normalizedOrigin !== normalizedExpected) return STATUS_BY_CODE.forbidden
    }
  }
  // No Origin: an ordinary direct connection, which stays allowed.
  return undefined
}

function acceptsJson(req) {
  const value = req.headers?.['content-type']
  return typeof value === 'string' && value.toLowerCase().includes('application/json')
}

/**
 * Register an authenticated exact route as an owned effect.
 * Handlers keep their own response bodies; this wrapper only adds admission,
 * method-level media checks and stable 500 responses.
 */
export function registerSecureRoute(ctx, route, options = {}) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) return () => {}
  const { jsonMethods = ['POST', 'PUT', 'PATCH'], label } = options
  return ctx.effect(() => webServer.register({
    kind: 'exact',
    ...route,
    handler: async (req, res) => {
      const status = rejectionStatus(ctx, req)
      if (status !== undefined) {
        sendFailure(res, status, 'unauthorized', 'This request is not authenticated.')
        return
      }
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
          const code = typeof error?.code === 'string' ? error.code : 'internal'
          const message = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Internal error.'
          sendFailure(res, status, code, message)
        }
      }
    },
  }), `token-route:${route.path}`)
}
