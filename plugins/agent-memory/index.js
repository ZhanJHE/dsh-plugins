/**
 * Host half of `agent-memory`.
 *
 * One memory store under `$DSH_HOME/ck-plugin-suite/memory.json` feeds the
 * authenticated `/ck-suite/memory` route, the global `memory` tool and the
 * per-Agent `agent-memory:long-term` system-prompt section. Memory is never
 * read from AGENTS.md at runtime; the only legacy access is the idempotent
 * activation migration inside store.js. The feature's switch lives in the
 * root bundle config: disabling/unloading this module disposes every Agent
 * registration (DSH then emits its retirement notice to sessions that saw
 * the section) and removes the tool and route, while the memory file stays.
 */
import { readJsonBody, registerSecureRoute, sendJson, STATUS_BY_CODE } from '../../shared/http.js'
import { StoreError } from '../../shared/file-store.js'
import { createMemoryStore } from './store.js'
import { createMemoryTool, guardMemoryExecution } from './tool.js'
import {
  MEMORY_SCOPE_SUMMARY,
  memoryScopeOf,
} from './scope.js'
import {
  MEMORY_REPLACEMENT_NOTICE,
  MEMORY_RETIREMENT_NOTICE,
  MEMORY_SECTION_NAME,
  MEMORY_SECTION_ORDER,
} from './prompt.js'

export { MEMORY_SCOPE_SUMMARY, memoryAccessDenial, memoryAccessOf, memoryScopeOf } from './scope.js'

export const inject = ['webServer', 'tools', 'agents', 'systemPrompt']
export const ROUTE_PATH = '/ck-suite/memory'
const BODY_LIMIT = 8192
const POST_ACTIONS = new Set(['save', 'update', 'forget', 'list', 'clear', 'restore-backup', 'restore'])

function routeUsage(usage) {
  return { ...usage, scope: MEMORY_SCOPE_SUMMARY }
}

function successBody(store, state, extra = {}) {
  return {
    ok: true,
    path: store.file,
    ...state,
    ...extra,
    usage: routeUsage(state.usage),
  }
}

function failureFrom(store, error) {
  const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal
  const body = {
    ok: false,
    path: store.file,
    code: typeof error?.code === 'string' ? error.code : 'memory-error',
    message: typeof error?.publicMessage === 'string'
      ? error.publicMessage
      : (typeof error?.message === 'string' ? error.message : '记忆操作失败。'),
  }
  for (const key of ['currentRevision', 'expectedRevision', 'reason', 'blockedPath', 'usage']) {
    if (error?.[key] !== undefined) body[key] = error[key]
  }
  const info = typeof store.status === 'function' ? store.status() : {}
  if (error?.diagnostic !== undefined) body.diagnostic = error.diagnostic
  else if (info.diagnostic !== undefined && info.diagnostic !== null) body.diagnostic = info.diagnostic
  if (body.blockedPath === undefined && typeof info.blockedPath === 'string') body.blockedPath = info.blockedPath
  if (typeof info.backupAvailable === 'boolean') body.backupAvailable = info.backupAvailable
  if (info.backupAvailable === true && Number.isInteger(info.backupRevision)) body.backupRevision = info.backupRevision
  if (error?.code === 'memory-migration-blocked' && typeof info.legacyPath === 'string') body.legacyPath = info.legacyPath
  return { status, body }
}

/**
 * Build the memory route handler. Exported for focused tests that do not mount
 * a real web server.
 *
 * GET (and POST action `list`) explicitly re-read memory.json so the panel's
 * refresh can observe cooperative edits. Other POST actions write through the
 * store and may carry `expectedRevision` for optimistic concurrency.
 */
export function createMemoryHandler({ store }) {
  return async function handle(req, res) {
    const fail = (status, code, message) => {
      sendJson(res, status, { ok: false, code, message, path: store.file })
    }
    try {
      if (req.method === 'GET') {
        const state = await store.refresh()
        sendJson(res, 200, successBody(store, state))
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
        if (status === STATUS_BY_CODE.payloadTooLarge && !res.headersSent) res.setHeader('connection', 'close')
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
        const state = await store.refresh()
        sendJson(res, 200, successBody(store, state, { action }))
        return
      }
      const options = body.expectedRevision !== undefined ? { expectedRevision: body.expectedRevision } : undefined
      if (action === 'save') {
        const result = await store.save(body.text, options)
        sendJson(res, 200, successBody(store, result, { action }))
        return
      }
      if (action === 'update') {
        const result = await store.update(body.id, body.text, options)
        sendJson(res, 200, successBody(store, result, { action }))
        return
      }
      if (action === 'forget') {
        const result = await store.forget(body.id, options)
        sendJson(res, 200, successBody(store, result, { action }))
        return
      }
      if (action === 'clear') {
        const result = await store.clear(options)
        sendJson(res, 200, successBody(store, result, { action }))
        return
      }
      const result = await store.restoreBackup()
      sendJson(res, 200, successBody(store, result, { action }))
    } catch (error) {
      if (error instanceof StoreError) {
        const { status, body } = failureFrom(store, error)
        sendJson(res, status, body)
        return
      }
      throw error
    }
  }
}

export function apply(ctx) {
  const store = createMemoryStore()
  const handler = createMemoryHandler({ store })
  // Activation performs the idempotent one-time migration behind the lock.
  // Registration stays synchronous so every resource is owned by this fiber.
  void store.ready().catch(error => {
    ctx.logger?.warn?.('[agent-memory] initialization failed:', error?.message ?? error)
  })

  ctx.effect(() => ctx.tools.register(createMemoryTool(store)), 'agent-memory: tool')
  ctx.effect(() => ctx.tools.guard(guardMemoryExecution), 'agent-memory: agent scope policy')

  // Agent -> disposer returned by `agent.ctx.effect(...)`. The section lives
  // in that Agent's scope only; no global systemPrompt section is registered.
  const installed = new Map()

  function release(agent) {
    const dispose = installed.get(agent)
    if (dispose === undefined) return
    installed.delete(agent)
    try {
      const result = typeof dispose === 'function' ? dispose() : undefined
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch (error) {
      ctx.logger?.warn?.('[agent-memory] could not release Agent registration:', error?.message ?? error)
    }
  }

  function installAgent(agent) {
    if (agent === null || typeof agent !== 'object' || installed.has(agent)) return
    const scope = memoryScopeOf(agent)
    if (!scope.known) return
    const agentCtx = agent.ctx
    if (agentCtx === null || typeof agentCtx !== 'object' || typeof agentCtx.effect !== 'function') return
    if (scope.preset === 'wisher') {
      if (typeof agentCtx.tools?.restrict !== 'function') return
      try {
        const dispose = agentCtx.effect(
          () => agentCtx.tools.restrict({ deny: ['memory'] }),
          'agent-memory: hide from wisher',
        )
        if (typeof dispose === 'function') installed.set(agent, dispose)
      } catch (error) {
        ctx.logger?.warn?.('[agent-memory] could not hide memory from wisher:', error?.message ?? error)
      }
      return
    }
    if (!scope.inject) return
    if (typeof agentCtx.systemPrompt?.section !== 'function') return
    try {
      const dispose = agentCtx.effect(
        () => agentCtx.systemPrompt.section({
          name: MEMORY_SECTION_NAME,
          order: MEMORY_SECTION_ORDER,
          interpolate: false,
          replacement: MEMORY_REPLACEMENT_NOTICE,
          retirement: MEMORY_RETIREMENT_NOTICE,
          // Evaluated on every DSH assembly; always the last committed
          // snapshot, never disk I/O and never a per-turn cached copy.
          text: () => store.sectionText(),
        }),
        'agent-memory: long-term memory section',
      )
      if (typeof dispose === 'function') installed.set(agent, dispose)
    } catch (error) {
      ctx.logger?.warn?.('[agent-memory] could not install long-term memory section:', error?.message ?? error)
    }
  }

  // A hot-reloaded/re-enabled plugin finds already-live Agents here; no new
  // agent/created fires for them.
  try {
    const agents = ctx.agents?.list?.()
    if (Array.isArray(agents)) for (const agent of agents) installAgent(agent)
  } catch (error) {
    ctx.logger?.warn?.('[agent-memory] could not enumerate live Agents:', error?.message ?? error)
  }

  ctx.effect(() => ctx.on('agent/created', payload => {
    installAgent(payload?.agent)
  }), 'agent-memory: agent/created')

  // Agent disposal unwinds its own scoped effects first; releasing again is
  // idempotent and also drops our map entry so a long-lived plugin does not
  // retain dead Agents (nor rely on that ordering in tests/older DSH).
  ctx.effect(() => ctx.on('agent/disposed', payload => {
    release(payload?.agent)
  }), 'agent-memory: agent/disposed')

  // Plugin unload/disable: release every Agent registration immediately.
  // DSH notices the missing section at the next assembly and appends the
  // retirement notice to sessions that previously admitted it.
  ctx.effect(() => () => {
    for (const agent of [...installed.keys()]) release(agent)
  }, 'agent-memory: release Agent registrations')

  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler,
  }, { label: 'agent-memory: route' })
}
