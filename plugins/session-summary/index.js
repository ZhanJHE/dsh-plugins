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
import { readJsonBody, registerSecureRoute, sendFailure, sendJson, STATUS_BY_CODE } from '../../shared/http.js'
import { CACHE_VERSION, createSummaryStore, MAX_SESSION_ID } from './store.js'
import { summarizeSession, toMarkdown } from './summary.js'

export const inject = ['webServer', 'sessionQuery']

export const ROUTE_PATH = '/ck-suite/session-summary'
const BODY_LIMIT = 8192
const ACTIONS = new Set(['generate', 'handoff'])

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
    if (sessionId === '') {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'missing-session', 'Session id is required.')
      return
    }
    if (sessionId.length > MAX_SESSION_ID) {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'invalid-session', 'Session id is too long.')
      return
    }

    if (req.method === 'GET') {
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
      const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest
      sendFailure(res, status, typeof error?.code === 'string' ? error.code : 'bad-request',
        typeof error?.publicMessage === 'string' ? error.publicMessage : 'Unreadable request body.')
      return
    }
    if (!ACTIONS.has(body.action)) {
      sendFailure(res, STATUS_BY_CODE.badRequest, 'bad-action', 'Unsupported action.')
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

    const summary = summarizeSession(log)
    const title = await titleOf(sessionQuery, sessionId)
    const record = {
      version: CACHE_VERSION,
      sessionId,
      createdAt: new Date().toISOString(),
      ...(title === undefined ? {} : { title }),
      summary,
    }
    await store.save(record)

    if (body.action === 'handoff') {
      const file = await store.writeHandoff(sessionId, toMarkdown(summary, record))
      sendJson(res, 200, { ok: true, record, file })
      return
    }
    sendJson(res, 200, { ok: true, record })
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
