/**
 * Host half of `session-export`.
 *
 * GET /ck-suite/session-export?session=<id>
 *      Read the complete logical Session log through sessionQuery and return a
 *      compact document of the visible conversation (direct human messages,
 *      Assistant text, turn status metadata and changed-files event seqs).
 *
 * The browser half owns the "导出会话" header button, Markdown / long-image
 * generation and clipboard writes. The route never writes Session data and is
 * protected by the shared required-auth exact route helper.
 */
import { registerSecureRoute, sendFailure, sendJson, STATUS_BY_CODE } from '../../shared/http.js'
import { buildExportDocument, MAX_SESSION_ID } from './extract.js'

export const inject = ['webServer', 'sessionQuery']

export const ROUTE_PATH = '/ck-suite/session-export'

async function titleOf(sessionQuery, sessionId) {
  try {
    const snapshot = await sessionQuery.readTitle(sessionId)
    const title = typeof snapshot?.title === 'string' ? snapshot.title.trim() : ''
    return title === '' ? undefined : title.slice(0, 300)
  } catch {
    // A title is optional metadata; the log's own session/title events remain a fallback.
    return undefined
  }
}

/**
 * Build the session-export request handler. Exported so route behavior can be
 * tested with a scratch sessionQuery service and without a real DSH Host.
 */
export function createExportHandler({ sessionQuery }) {
  return async function handle(req, res) {
    const url = new URL(req.url || ROUTE_PATH, 'http://localhost')
    const sessionId = (url.searchParams.get('session') ?? '').trim()
    if (sessionId === '') {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'missing-session', 'Session id is required.')
      return
    }
    if (sessionId.length > MAX_SESSION_ID) {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'invalid-session', 'Session id is too long.')
      return
    }
    if (req.method !== 'GET') {
      sendFailure(res, STATUS_BY_CODE.methodNotAllowed, 'method-not-allowed', 'Use GET.')
      return
    }

    let log
    try {
      log = await sessionQuery.readSession(sessionId)
    } catch (error) {
      if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        sendFailure(res, STATUS_BY_CODE.notFound, 'session-not-found', 'Session does not exist.')
        return
      }
      throw error
    }

    const title = await titleOf(sessionQuery, sessionId)
    // `readSession` returns the complete raw log, including messages that were
    // later replaced (for example by compaction). Export only messages on the
    // current surface; fail closed on older/malformed services instead of
    // falling back to the raw log.
    if (typeof sessionQuery.readSurface !== 'function') {
      throw new Error('sessionQuery.readSurface is unavailable')
    }
    const surface = await sessionQuery.readSurface(sessionId)
    if (!Array.isArray(surface?.events)) throw new Error('session surface is unavailable')
    const visibleSeqs = new Set(
      surface.events
        .filter(event => event?.type === 'user/message' || event?.type === 'assistant/message')
        .map(event => event.seq)
        .filter(seq => Number.isSafeInteger(seq)),
    )
    const document = buildExportDocument(log, { sessionId, title, visibleSeqs })
    sendJson(res, 200, { ok: true, document })
  }
}

export function apply(ctx) {
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler: createExportHandler({ sessionQuery: ctx.sessionQuery }),
  }, { label: 'session-export: route' })
}
