/**
 * Host half of `session-summary`.
 *
 * GET  /ck-suite/session-summary?session=<id>
 *      Read the last stored summary record for a session.
 * POST /ck-suite/session-summary?session=<id>
 *      { action: 'generate' }  build a deterministic summary from the durable log
 *      { action: 'handoff' }   build it and also write a handoff Markdown file
 *
 * The feature is a Host API only in this release. All browser access goes
 * through shared/http.js (session authentication, same-origin and JSON checks);
 * the persisted cache and handoff files stay under $DSH_HOME/ck-plugin-suite.
 */
import { readJsonBody, registerSecureRoute, sendFailure, sendJson, sendRequestBodyFailure, STATUS_BY_CODE } from '../../shared/http.js'
import { CACHE_VERSION, createSummaryStore, MAX_SESSION_ID } from './store.js'
import { summarizeSession, toMarkdown } from './summary.js'

export const inject = ['webServer', 'sessionQuery']

export const ROUTE_PATH = '/ck-suite/session-summary'
const BODY_LIMIT = 8192
const ACTIONS = new Set(['generate', 'handoff', 'delete', 'clearAll'])

async function titleOf(sessionQuery, sessionId) {
  try {
    const snapshot = await sessionQuery.readTitle(sessionId)
    const title = typeof snapshot?.title === 'string' ? snapshot.title.trim() : ''
    return title === '' ? undefined : title.slice(0, 300)
  } catch {
    // A title is enrichment; a missing title must not fail a summary.
    return undefined
  }
}

/**
 * Build the session-summary request handler. Exported so the route behavior
 * can be tested without mounting a real DSH host or web server.
 */
export function createSummaryHandler({ store, sessionQuery }) {
  return async function handle(req, res) {
    const url = new URL(req.url || ROUTE_PATH, 'http://localhost')
    const sessionId = (url.searchParams.get('session') ?? '').trim()

    if (req.method === 'GET') {
      if (sessionId === '') {
        sendFailure(res, STATUS_BY_CODE.badRequest, 'missing-session', 'Session id is required.')
        return
      }
      if (sessionId.length > MAX_SESSION_ID) {
        sendFailure(res, STATUS_BY_CODE.badRequest, 'invalid-session', 'Session id is too long.')
        return
      }
      const record = await store.get(sessionId)
      sendJson(res, 200, { ok: true, sessionId, record })
      return
    }

    if (req.method !== 'POST') {
      sendFailure(res, STATUS_BY_CODE.methodNotAllowed, 'method-not-allowed', 'Use GET or POST.')
      return
    }

    let body
    try {
      body = await readJsonBody(req, BODY_LIMIT)
    } catch (error) {
      sendRequestBodyFailure(res, error, 'Unreadable request body.')
      return
    }
    if (!ACTIONS.has(body.action)) {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'bad-action', 'Unsupported action.')
      return
    }
    if (body.action === 'clearAll') {
      if (body.confirm !== true) {
        sendFailure(res, STATUS_BY_CODE.badRequest, 'confirmation-required', 'Clearing all summaries requires confirm: true.')
        return
      }
      const result = await store.clearAll()
      sendJson(res, 200, { ok: true, action: 'clearAll', ...result })
      return
    }
    if (sessionId === '') {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'missing-session', 'Session id is required.')
      return
    }
    if (sessionId.length > MAX_SESSION_ID) {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'invalid-session', 'Session id is too long.')
      return
    }
    if (body.action === 'delete') {
      const result = await store.remove(sessionId)
      sendJson(res, 200, { ok: true, action: 'delete', sessionId, ...result })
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

    if (typeof sessionQuery.readSurface !== 'function') {
      throw new Error('sessionQuery.readSurface is unavailable')
    }
    const surface = await sessionQuery.readSurface(sessionId)
    if (!Array.isArray(surface?.events)) throw new Error('session surface is unavailable')
    const visibleSeqs = new Set(
      surface.events
        .map(event => event?.seq)
        .filter(seq => Number.isSafeInteger(seq)),
    )
    const includeInherited = body.includeInherited === true
    const summary = summarizeSession(log, { visibleSeqs, includeInherited })
    const title = await titleOf(sessionQuery, sessionId)
    const record = {
      version: CACHE_VERSION,
      sessionId,
      createdAt: new Date().toISOString(),
      ...(title === undefined ? {} : { title }),
      scope: includeInherited ? 'inherited' : 'current',
      summary,
    }
    const markdown = toMarkdown(summary, record)

    if (body.action === 'handoff') {
      // One domain transaction: the record, snapshot and latest file are
      // serialized against concurrent generate/delete/clearAll operations.
      const file = await store.saveHandoff(record, markdown)
      sendJson(res, 200, { ok: true, record, markdown, file })
      return
    }
    await store.save(record)
    sendJson(res, 200, { ok: true, record, markdown })
  }
}

export function apply(ctx) {
  const store = createSummaryStore()
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler: createSummaryHandler({ store, sessionQuery: ctx.sessionQuery }),
  }, { label: 'session-summary: route' })
}
