/**
 * Host half of `@local/local-cli-bridge`.
 *
 * The Desktop window talks to its Host over Electron IPC, and the browser
 * client's `/api` route needs a per-process launch token that only the GUI
 * receives. Neither channel is reachable from a plain command line, so this
 * plugin registers two loopback HTTP routes on the Host's own web server and
 * drives the live Sessions in-process through `ctx.sessionController`:
 *
 * - `GET  /local-cli/sessions`  list the Sessions this Host knows about.
 * - `POST /local-cli/prompt`    admit one text prompt into a Session and wait
 *                              for the turn to settle, then return the answer.
 *
 * Both routes require the `x-local-cli-token` header, whose value this plugin
 * generates into `$DSH_HOME/.local-cli-token` on first activation. The token
 * keeps other local accounts out of the routes; the connection is the same
 * loopback listener the GUI already serves.
 *
 * Nothing here is a second Agent: `prompt` and `wait` are the same Host
 * commands the browser client uses, so a message typed in a terminal appears
 * in the GUI window and vice versa.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { registerTokenRoute } from '../../shared/http.js'

export const name = 'local-cli-bridge'

export const inject = ['webServer', 'sessionController']

const TOKEN_HEADER = 'x-local-cli-token'
const MAX_BODY_BYTES = 64 * 1024
const DEFAULT_WAIT_MS = 180_000
const MAX_WAIT_MS = 600_000

/** The DSH home this Host uses. */
function dshHome() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return home
}

/** Absolute path of the token file: `$DSH_HOME/.local-cli-token` unless overridden. */
function tokenFile() {
  const override = process.env.DSH_LOCAL_CLI_TOKEN_FILE
  if (typeof override === 'string' && override.trim() !== '') return override.trim()
  return join(dshHome(), '.local-cli-token')
}

/** Absolute path of the endpoint file, which carries this launch's listening origin. */
function endpointFile() {
  return join(dshHome(), '.local-cli-endpoint')
}

/**
 * Publish the listening origin so a command line can find the port this launch
 * picked. The port is per-launch, so the file is rewritten on every activation.
 */
function publishEndpoint(webServer) {
  try {
    const origin = webServer.getOrigin()
    if (typeof origin === 'string' && origin !== '') writeFileSync(endpointFile(), `${origin}\n`)
  } catch {
    // Not listening yet; the next activation publishes it.
  }
}

/** Read the token, creating a fresh one when the file is absent. */
function ensureToken() {
  const file = tokenFile()
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}\n`, { mode: 0o600 })
  }
  return readFileSync(file, 'utf8').trim()
}

/** Whether one request reached this Host over a loopback address. */
function isLoopback(request) {
  const address = request.socket?.remoteAddress
  if (typeof address !== 'string') return false
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalized === '::1' || normalized.startsWith('127.')
}

/** Timing-safe comparison so the header cannot be probed byte by byte. */
function sameToken(provided) {
  const expected = Buffer.from(ensureToken(), 'utf8')
  const actual = Buffer.from(provided ?? '', 'utf8')
  if (expected.length === 0 || actual.length !== expected.length) return false
  return timingSafeEqual(expected, actual)
}

/** Answer one request with JSON, no caching. */
function sendJson(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

/** Parse a bounded JSON request body. */
async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`)
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  return JSON.parse(text)
}

/**
 * Fold the assistant text out of one batch of Session records: the last
 * `assistant/message` event that still carries text wins.
 */
function assistantText(records) {
  if (!Array.isArray(records)) return ''
  let text = ''
  for (const record of records) {
    const event = record?.event
    if (event?.type !== 'assistant/message') continue
    const message = event.data?.message ?? event.data
    const content = message?.content
    if (Array.isArray(content)) {
      const parts = content
        .filter(part => part && part.type === 'text' && typeof part.text === 'string')
        .map(part => part.text)
      const joined = parts.join('')
      if (joined.trim() !== '') text = joined
      continue
    }
    if (typeof message?.text === 'string' && message.text.trim() !== '') text = message.text
  }
  return text
}

/** Reject with a stable JSON error instead of letting the web carrier answer 400. */
function guard(response, run) {
  Promise.resolve()
    .then(run)
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      const code = error?.code === 'session/not-found' ? 404 : 400
      if (!response.headersSent) sendJson(response, code, { ok: false, error: message })
      else response.end()
    })
}

/**
 * Register the bridge routes.
 * @param ctx - the plugin context carrying `webServer` and `sessionController`.
 */
export function apply(ctx) {
  publishEndpoint(ctx.webServer)
  // Create the secret now, so a command line can start using the bridge
  // without first provoking a 401.
  ensureToken()

  const authorize = (request, response) => {
    if (!isLoopback(request)) {
      sendJson(response, 403, { ok: false, error: 'the local CLI bridge only answers loopback clients' })
      return false
    }
    if (!sameToken(request.headers[TOKEN_HEADER])) {
      sendJson(response, 401, { ok: false, error: `missing or wrong ${TOKEN_HEADER} header` })
      return false
    }
    return true
  }

  registerTokenRoute(ctx, {
    kind: 'exact',
    path: '/local-cli/sessions',
    handler: (request, response) => {
      if (request.method !== 'GET') {
        sendJson(response, 405, { ok: false, error: 'use GET' })
        return
      }
      if (!authorize(request, response)) return
      guard(response, async () => {
        const listed = await ctx.sessionController.list({}, AbortSignal.timeout(30_000))
        const items = (listed?.items ?? [])
          .filter(item => item.origin !== 'subagent')
          .map(item => ({
            sessionId: item.sessionId,
            cwd: item.cwd ?? null,
            running: Boolean(item.running),
            blank: Boolean(item.blank),
            updatedAt: item.updatedAt,
          }))
        sendJson(response, 200, { ok: true, items })
      })
    },
  })

  registerTokenRoute(ctx, {
    kind: 'exact',
    path: '/local-cli/prompt',
    handler: (request, response) => {
      if (request.method !== 'POST') {
        sendJson(response, 405, { ok: false, error: 'use POST' })
        return
      }
      if (!authorize(request, response)) return
      guard(response, async () => {
        const body = await readBody(request)
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
        const text = typeof body.text === 'string' ? body.text : ''
        if (sessionId === '') throw new Error('sessionId is required')
        if (text.trim() === '') throw new Error('text is required')

        const mode = body.mode === 'steer' ? 'steer' : 'queue'
        const requestedWait = Number(body.timeoutMs)
        const timeoutMs = Number.isFinite(requestedWait) && requestedWait > 0
          ? Math.min(requestedWait, MAX_WAIT_MS)
          : DEFAULT_WAIT_MS
        const signal = AbortSignal.timeout(timeoutMs + 60_000)

        // The cursor before admission bounds the answer to this prompt only.
        const before = await ctx.sessionController.state({ sessionId }, signal)
        const afterSeq = before?.cursor ?? 0

        await ctx.sessionController.prompt({
          requestId: randomUUID(),
          sessionId,
          mode,
          content: [{ type: 'text', text }],
          ...(typeof body.clientTimeZone === 'string' && body.clientTimeZone !== ''
            ? { clientTimeZone: body.clientTimeZone }
            : {}),
        }, signal)

        const settled = await ctx.sessionController.wait({
          sessionId,
          timeoutMs,
          afterSeq,
          maxMessages: 400,
        }, signal)

        sendJson(response, 200, {
          ok: true,
          sessionId,
          reason: settled?.reason ?? 'unknown',
          answer: assistantText(settled?.output?.records),
          truncated: Boolean(settled?.output?.truncated),
        })
      })
    },
  })
}
