/**
 * Client error reports: bounded, newline-stripped, rate-limited append.
 * Error messages are never echoed back to the browser except as stable codes.
 */
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { readJsonBody, sendJson, sendFailure, STATUS_BY_CODE } from '../../shared/http.js'
import { clientErrorFile } from './cache.js'

const OK = 200
const RATE_LIMITED = 429
const ERROR_BODY_LIMIT = 16_384
const ERROR_LINE_LIMIT = 8_000
const ERROR_MIN_GAP_MS = 1_000
const ERROR_WINDOW_MS = 60_000
const ERROR_WINDOW_MAX = 12

function cleanText(value, limit) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\r\n\u2028\u2029]+/gu, ' ')
    .slice(0, limit)
}

function errorLine(body) {
  const record = {
    at: new Date().toISOString(),
    message: cleanText(body.message || body.error || '', 1_000),
    stack: cleanText(body.stack || '', 4_000),
    componentStack: cleanText(body.componentStack || '', 2_000),
  }
  const json = JSON.stringify(record).replace(/[\r\n\u2028\u2029]+/gu, ' ')
  return `${json.slice(0, ERROR_LINE_LIMIT)}\n`
}

export function createClientErrorHandler(options = {}) {
  let lastErrorAt = 0
  let errorWindowStart = Date.now()
  let errorWindowCount = 0

  return async function clientError(req, res) {
    let body
    try {
      body = await readJsonBody(req, ERROR_BODY_LIMIT)
    } catch (error) {
      const tooLarge = error && error.code === 'body-too-large'
      if (tooLarge && !res.headersSent) res.setHeader('connection', 'close')
      sendFailure(
        res,
        tooLarge ? STATUS_BY_CODE.payloadTooLarge : STATUS_BY_CODE.badRequest,
        tooLarge ? 'body-too-large' : 'bad-request',
        tooLarge ? 'Report is too large.' : 'Invalid report.',
      )
      return
    }
    const now = Date.now()
    if (now - errorWindowStart >= ERROR_WINDOW_MS) {
      errorWindowStart = now
      errorWindowCount = 0
    }
    if (now - lastErrorAt < ERROR_MIN_GAP_MS || errorWindowCount >= ERROR_WINDOW_MAX) {
      sendFailure(res, RATE_LIMITED, 'rate-limited', 'Too many reports.')
      return
    }
    const file = options.clientErrorFile || clientErrorFile()
    try {
      await mkdir(dirname(file), { recursive: true })
      await appendFile(file, errorLine(body), 'utf8')
    } catch {
      sendFailure(res, STATUS_BY_CODE.serviceUnavailable, 'write-failed', 'Report could not be saved.')
      return
    }
    lastErrorAt = now
    errorWindowCount += 1
    sendJson(res, OK, { ok: true })
  }
}
