/**
 * Host half of `agent-memory`.
 *
 * Registers the global `memory` tool and the authenticated panel route
 * `/ck-suite/memory`. Both use one serialized store over `$DSH_HOME/AGENTS.md`;
 * no separate memory database is created. The feature's switch lives in the
 * root bundle config, so disabling it removes the tool and route while the
 * managed block stays in AGENTS.md for the user to keep or clear.
 */
import { readJsonBody, registerSecureRoute, sendJson, STATUS_BY_CODE } from '../../shared/http.js'
import { createMemoryStore, MemoryError } from './store.js'
import { createMemoryTool } from './tool.js'

export const inject = ['webServer', 'tools']
export const ROUTE_PATH = '/ck-suite/memory'
const BODY_LIMIT = 8192
const POST_ACTIONS = new Set(['save', 'update', 'forget', 'list', 'clear'])

/**
 * Build the memory route handler. Exported for focused tests that do not mount
 * a real web server.
 */
export function createMemoryHandler({ store }) {
  return async function handle(req, res) {
    const fail = (status, code, message) => {
      sendJson(res, status, { ok: false, code, message, path: store.file })
    }
    try {
      if (req.method === 'GET') {
        const state = await store.list()
        sendJson(res, 200, { ok: true, entries: state.entries, usage: state.usage, path: store.file })
        return
      }
      if (req.method !== 'POST') {
        fail(STATUS_BY_CODE.methodNotAllowed, 'method-not-allowed', 'Use GET or POST.')
        return
      }
      let body
      try {
        body = await readJsonBody(req, BODY_LIMIT)
      } catch (error) {
        const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest
        fail(status, typeof error?.code === 'string' ? error.code : 'bad-request',
          typeof error?.publicMessage === 'string' ? error.publicMessage : 'Unreadable request body.')
        return
      }
      const action = body.action
      if (!POST_ACTIONS.has(action)) {
        fail(STATUS_BY_CODE.badRequest, 'bad-action', 'Unsupported action.')
        return
      }
      if (action === 'list') {
        const state = await store.list()
        sendJson(res, 200, { ok: true, action, entries: state.entries, usage: state.usage, path: store.file })
        return
      }
      if (action === 'save') {
        const result = await store.save(body.text)
        sendJson(res, 200, { ok: true, action, ...result, path: store.file })
        return
      }
      if (action === 'update') {
        const result = await store.update(body.id, body.text)
        sendJson(res, 200, { ok: true, action, ...result, path: store.file })
        return
      }
      if (action === 'forget') {
        const result = await store.forget(body.id)
        sendJson(res, 200, { ok: true, action, ...result, path: store.file })
        return
      }
      const result = await store.clear()
      sendJson(res, 200, { ok: true, action, ...result, path: store.file })
    } catch (error) {
      if (error instanceof MemoryError) {
        fail(error.status, error.code, error.publicMessage)
        return
      }
      throw error
    }
  }
}

export function apply(ctx) {
  const store = createMemoryStore()
  const handler = createMemoryHandler({ store })
  ctx.effect(() => ctx.tools.register(createMemoryTool(store)), 'agent-memory: tool')
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler,
  }, { label: 'agent-memory: route' })
}
