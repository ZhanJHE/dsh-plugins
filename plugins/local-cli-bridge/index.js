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
 * Both routes require the `x-local-cli-token` header. The token lives in the
 * credential store as record `local-cli-bridge/token`; a legacy
 * `$DSH_HOME/.local-cli-token` is imported once and archived as `.imported`.
 * The token keeps other local accounts out of the routes; the connection is
 * the same loopback listener the GUI already serves.
 *
 * Nothing here is a second Agent: `prompt` and `wait` are the same Host
 * commands the browser client uses, so a message typed in a terminal appears
 * in the GUI window and vice versa.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { registerTokenRoute, sendJson } from '../../shared/http.js'

export const name = 'local-cli-bridge'

export const inject = ['webServer', 'sessionController', 'credentials']

const TOKEN_HEADER = 'x-local-cli-token'
const MAX_BODY_BYTES = 64 * 1024
const DEFAULT_WAIT_MS = 180_000
const MAX_WAIT_MS = 600_000

/** Credential record that owns this Host's bridge token. */
const TOKEN_KEY = 'local-cli-bridge/token'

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
    if (typeof origin === 'string' && origin !== '') {
      const file = endpointFile()
      writeFileSync(file, `${origin}\n`)
      return { origin, mtimeMs: statSync(file).mtimeMs }
    }
  } catch {
    // Not listening yet; the next activation publishes it.
  }
  return undefined
}

/**
 * Archive the endpoint on unload so a stale origin cannot steer a later CLI
 * call into whatever process took over that port. Only a file this activation
 * wrote is archived; the archive is kept, never deleted.
 */
function archiveEndpoint(published) {
  if (published === undefined) return
  try {
    const file = endpointFile()
    if (statSync(file).mtimeMs !== published.mtimeMs) return
    if (readFileSync(file, 'utf8').trim() !== published.origin) return
    const base = `${file}.stale`
    const target = existsSync(base) ? `${base}.${randomUUID()}` : base
    renameSync(file, target)
  } catch {
    // Already archived, or DSH_HOME is gone; nothing else to do.
  }
}

/** Legacy token file path, read only once during migration. */
function legacyTokenFile() {
  const override = process.env.DSH_LOCAL_CLI_TOKEN_FILE
  if (typeof override === 'string' && override.trim() !== '') return override.trim()
  return join(dshHome(), '.local-cli-token')
}

/**
 * Read the token from the credential store. The first activation imports a
 * legacy token file, archives it, and generates a fresh token when neither
 * source exists. The promise is cached per plugin activation.
 */
function resolveToken(ctx) {
  const credentials = ctx.get('credentials')
  if (credentials === undefined || typeof credentials.modifyRecord !== 'function') {
    throw new Error('The local CLI bridge requires the credentials service')
  }
  return credentials.modifyRecord(TOKEN_KEY, async current => {
    if (current?.kind === 'api-key' && typeof current.key === 'string' && current.key !== '') return current
    const legacy = legacyTokenFile()
    let value = ''
    if (existsSync(legacy)) {
      value = readFileSync(legacy, 'utf8').trim()
      if (value === '') value = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '')
      const archive = `${legacy}.imported`
      const final = existsSync(archive) ? `${archive}.${randomUUID()}` : archive
      renameSync(legacy, final)
    } else {
      value = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '')
    }
    return { kind: 'api-key', key: value }
  }).then(record => {
    if (record?.kind !== 'api-key' || typeof record.key !== 'string' || record.key === '') {
      throw new Error('Credentials service returned no bridge token')
    }
    return record.key
  })
}

/** Whether one request reached this Host over a loopback address. */
function isLoopback(request) {
  const address = request.socket?.remoteAddress
  if (typeof address !== 'string') return false
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalized === '::1' || normalized.startsWith('127.')
}

/** Timing-safe comparison so the header cannot be probed byte by byte. */
function sameToken(expected, provided) {
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(provided ?? '', 'utf8')
  if (left.length === 0 || right.length !== left.length) return false
  return timingSafeEqual(left, right)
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
 * Fold the assistant text out of one batch of Session records. `wait()` returns
 * assistant records newest first, so the first non-empty message is the latest
 * answer. Scanning forward and overwriting would return the oldest one.
 */
function assistantText(records) {
  if (!Array.isArray(records)) return ''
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
      if (joined.trim() !== '') return joined
      continue
    }
    if (typeof message?.text === 'string' && message.text.trim() !== '') return message.text
  }
  return ''
}

/** Reject with a stable JSON error instead of letting the web carrier answer 400. */
export function guard(response, run) {
  Promise.resolve()
    .then(run)
    .catch((error) => {
      console.error('[local-cli-bridge] request failed:', error)
      const missing = error?.code === 'session/not-found'
      const status = missing ? 404 : 400
      const message = missing ? 'Session not found.' : 'Request could not be completed.'
      if (!response.headersSent) sendJson(response, status, { ok: false, error: message })
      else response.end()
    })
}

/**
 * Register the bridge routes.
 * @param ctx - the plugin context carrying `webServer` and `sessionController`.
 */
export function apply(ctx) {
  const published = publishEndpoint(ctx.webServer)
  if (published !== undefined) {
    ctx.effect(() => () => archiveEndpoint(published), 'local-cli-bridge:endpoint')
  }
  // Publish the secret before the first request so a command line can start
  // using the bridge without first provoking a 401.
  const token = resolveToken(ctx).catch(error => {
    console.error('[local-cli-bridge] cannot load the bridge token:', error)
    return null
  })

  const authorize = async (request, response) => {
    if (!isLoopback(request)) {
      sendJson(response, 403, { ok: false, error: 'the local CLI bridge only answers loopback clients' })
      return false
    }
    const expected = await token
    if (expected === null || !sameToken(expected, request.headers[TOKEN_HEADER])) {
      sendJson(response, 401, { ok: false, error: `missing or wrong ${TOKEN_HEADER} header` })
      return false
    }
    return true
  }

  registerTokenRoute(ctx, {
    kind: 'exact',
    path: '/local-cli/sessions',
    handler: async (request, response) => {
      if (request.method !== 'GET') {
        sendJson(response, 405, { ok: false, error: 'use GET' })
        return
      }
      if (!await authorize(request, response)) return
      guard(response, async () => {
        const listed = await ctx.sessionController.list({}, AbortSignal.timeout(30_000))
        const items = (listed?.items ?? [])
          .filter(item => item?.origin !== 'subagent')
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
    handler: async (request, response) => {
      if (request.method !== 'POST') {
        sendJson(response, 405, { ok: false, error: 'use POST' })
        return
      }
      if (!await authorize(request, response)) return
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

        await ctx.sessionController.prompt({
          requestId: randomUUID(),
          sessionId,
          mode,
          content: [{ type: 'text', text }],
          ...(typeof body.clientTimeZone === 'string' && body.clientTimeZone !== ''
            ? { clientTimeZone: body.clientTimeZone }
            : {}),
        }, signal)

        // Sample the cursor after admission. Assistant work already running
        // when this prompt arrived then stays outside the answer window. A
        // reply committed in the gap between admission and this read is the
        // narrow miss case documented in docs/DETAIL.md.
        const admitted = await ctx.sessionController.state({ sessionId }, signal)
        const afterSeq = admitted?.cursor ?? 0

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
