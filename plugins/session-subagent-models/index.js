/**
 * Host half of the global subagent model selector.
 *
 * The authorization is a DSH-native user setting in the
 * `subagent-model-selection-settings` namespace: `{ enabled, allowedModels }`.
 * DSH records that policy into fresh top-level Sessions at agent creation; this
 * plugin also appends the same event to live Sessions that have no policy yet.
 * DSH folds the event once per Session, so later global edits affect only new
 * Sessions. There is no per-session policy store, command, or model tool.
 */
import { readJsonBody, registerSecureRoute, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

export const name = 'session-subagent-models-host'
export const inject = ['webServer', 'connection', 'settings', 'llm', 'userQuestions', 'tools', 'sessions', 'sessionProjections']

const PATH = '/subagent-models/global'
const SETTINGS_NS = 'subagent-model-selection-settings'
const POLICY_EVENT = 'subagent/model-selection-policy'
/** DSH folds this event once per Session; a later event is ignored. */
const POLICY_PROJECTION_KEY = 'subagentModelSelectionPolicy'
const DELEGATION_TOOL = /^subagent(?:[_-]|$)/u
const QUESTION_ID = 'global-subagent-models'
const BODY_LIMIT = 32_000

function isRoute(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && typeof value.provider === 'string' && value.provider !== ''
    && typeof value.model === 'string' && value.model !== ''
}

/** Display label for a route; also the answer value carried by user questions. */
const routeKey = route => `${route.provider}/${route.model}`

/** Identity key that cannot collide when a provider id or model id contains `/`. */
const routeId = route => `${route.provider}\0${route.model}`

/**
 * Collapse duplicate routes. DSH's settings owner asserts uniqueness on every
 * Agent creation, so a duplicate in the global setting breaks new Sessions.
 */
function uniqueRoutes(routes) {
  const seen = new Set()
  const result = []
  for (const route of routes) {
    const id = routeId(route)
    if (seen.has(id)) continue
    seen.add(id)
    result.push({ provider: route.provider, model: route.model })
  }
  return result
}

function normalizeGlobal(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const routes = Array.isArray(value.allowedModels)
    ? value.allowedModels.filter(isRoute).map(route => ({ provider: route.provider, model: route.model }))
    : []
  return {
    enabled: value.enabled === true,
    allowedModels: uniqueRoutes(routes),
  }
}

function readGlobal(ctx) {
  try {
    for (const row of ctx.settings?.describe?.() ?? []) {
      if (row?.ns === SETTINGS_NS) return normalizeGlobal(row.value) ?? { enabled: false, allowedModels: [] }
    }
  } catch {
    // The gate treats an unreadable setting as unconfigured.
  }
  return { enabled: false, allowedModels: [] }
}

function isSettingsConflict(error) {
  return error?.code === 'SETTINGS_CONFLICT'
    || error?.name === 'SettingsConflictError'
    || error?.status === STATUS_BY_CODE.conflict
}

async function writeGlobal(ctx, enabled, routes) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = (ctx.settings?.describe?.() ?? []).find(item => item?.ns === SETTINGS_NS)
    if (row === undefined) throw Object.assign(new Error('Settings namespace is unavailable'), { code: 'settings_unavailable' })
    try {
      await ctx.settings.update(SETTINGS_NS, { enabled, allowedModels: routes }, row.revision)
      return { enabled, allowedModels: routes }
    } catch (error) {
      if (!isSettingsConflict(error) || attempt === 1) throw error
    }
  }
  return { enabled, allowedModels: routes }
}

/** Live provider/model catalog, used by both the panel and the blocking question. */
async function availableRoutes(ctx, signal) {
  const llm = ctx.get('llm')
  if (llm === undefined) return []
  const routes = []
  for (const provider of llm.listProviders()) {
    if (signal?.aborted) return routes
    let models
    try {
      models = await llm.listModels(provider.id)
    } catch (error) {
      console.error(`[session-subagent-models] cannot list models for ${provider.id}:`, error)
      continue
    }
    for (const model of models ?? []) {
      if (model?.id) routes.push({ provider: provider.id, model: model.id })
    }
  }
  return routes
}

function publicError(message, status = STATUS_BY_CODE.badRequest, code = 'badRequest') {
  const error = new Error(message)
  error.publicMessage = message
  error.status = status
  error.code = code
  return error
}

async function validateRoutes(ctx, routes, signal) {
  const llm = ctx.get('llm')
  if (llm === undefined) return
  const providers = new Set(llm.listProviders().map(provider => provider.id))
  for (const route of routes) {
    if (!providers.has(route.provider)) {
      throw publicError(`未知的 provider：${route.provider}`, STATUS_BY_CODE.badRequest, 'unknown_provider')
    }
    try {
      await llm.resolveModelInfo(route.provider, route.model, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      throw publicError(`模型 ${routeKey(route)} 当前不可用，请重新选择。`, STATUS_BY_CODE.badRequest, 'model_unavailable')
    }
  }
}

export function apply(ctx) {
  /** Sessions that already received a live policy event in this activation. */
  const appliedTo = new Set()

  /**
   * DSH records the policy once per Session and ignores later events. Reading
   * the projection checkpoint avoids appending a second, ineffective event to
   * a Session that DSH already authorized at agent creation.
   */
  function hasRecordedPolicy(session) {
    const projections = ctx.sessionProjections
    if (projections === undefined || typeof projections.checkpoint !== 'function') return false
    try {
      const row = projections.checkpoint(session)?.[POLICY_PROJECTION_KEY]
      return row !== undefined && row.val !== null && row.val !== undefined
    } catch (error) {
      console.error('[session-subagent-models] cannot read the policy projection:', error)
      return false
    }
  }

  /** DSH records the policy for new Sessions; append it to live ones as well. */
  function applyLivePolicy(routes) {
    let sessions
    try {
      sessions = ctx.sessions?.list?.() ?? []
    } catch (error) {
      console.error('[session-subagent-models] cannot list live sessions:', error)
      return 0
    }
    let appended = 0
    for (const session of sessions) {
      if (session?.header?.origin === 'subagent' || typeof session?.id !== 'string') continue
      if (appliedTo.has(session.id)) continue
      if (hasRecordedPolicy(session)) {
        appliedTo.add(session.id)
        continue
      }
      try {
        session.append(POLICY_EVENT, { allowedModels: routes.map(route => ({ ...route })) })
        appliedTo.add(session.id)
        appended += 1
      } catch (error) {
        console.error(`[session-subagent-models] cannot record the live policy for ${session.id}:`, error)
      }
    }
    return appended
  }

  async function saveGlobal(enabled, routes, signal) {
    const unique = uniqueRoutes(routes)
    await validateRoutes(ctx, unique, signal)
    const saved = await writeGlobal(ctx, enabled, unique)
    if (enabled && saved.allowedModels.length > 0) applyLivePolicy(saved.allowedModels)
    return saved
  }

  const stopRoute = registerSecureRoute(ctx, {
    path: PATH,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        try {
          sendJson(res, 200, {
            ok: true,
            settings: readGlobal(ctx),
            available: await availableRoutes(ctx),
          })
        } catch (error) {
          console.error('[session-subagent-models] catalog read failed:', error)
          sendJson(res, STATUS_BY_CODE.internal, { ok: false, error: '无法读取模型目录。' })
        }
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
        return
      }
      let body
      try {
        body = await readJsonBody(req, BODY_LIMIT)
      } catch (error) {
        sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest, {
          ok: false,
          error: typeof error?.publicMessage === 'string' ? error.publicMessage : 'Invalid JSON body',
        })
        return
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Invalid body' })
        return
      }
      if (typeof body.enabled !== 'boolean' || !Array.isArray(body.routes) || body.routes.length === 0
        || !body.routes.every(isRoute)) {
        sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: '需要 enabled 和至少一条 provider/model 路由。' })
        return
      }
      try {
        const saved = await saveGlobal(body.enabled, body.routes.map(route => ({
          provider: route.provider, model: route.model,
        })))
        sendJson(res, 200, { ok: true, settings: saved })
      } catch (error) {
        console.error('[session-subagent-models] save failed:', error)
        sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal, {
          ok: false,
          error: error?.publicMessage ?? '保存失败，请重试。',
        })
      }
    },
  })

  /** One blocking question per activation; concurrent delegations share it. */
  let selectionInFlight = null
  /** Lifetime owned by the gate, never by one delegation's abort signal. */
  let selectionController = null

  function ensureSelection() {
    if (selectionInFlight !== null) return selectionInFlight
    const controller = new AbortController()
    selectionController = controller
    // No `agent`: this is a global choice, not a question pinned to the first caller's Session.
    selectionInFlight = requestGlobalSelection(controller.signal)
    void selectionInFlight.finally(() => {
      selectionInFlight = null
      if (selectionController === controller) selectionController = null
    }).catch(() => {})
    void selectionInFlight.catch(() => {})
    return selectionInFlight
  }

  async function requestGlobalSelection(signal) {
    const routes = await availableRoutes(ctx, signal)
    if (routes.length === 0) throw publicError('当前没有可用的模型路由。', STATUS_BY_CODE.badRequest, 'no_routes')
    const byLabel = new Map(routes.map(route => [routeKey(route), route]))
    const answer = await ctx.userQuestions.ask({
      signal,
      questions: [{
        id: QUESTION_ID,
        question: 'Agent 请求委派子代理。请选择全局允许的子代理模型（可多选）。',
        detail: '选择后写入全局配置，并同步给尚未授权的存活会话；不选则取消本次委派。',
        multiSelect: true,
        options: routes.map(route => ({ label: routeKey(route), description: `${route.provider} · ${route.model}` })),
      }],
    })
    const item = (answer?.answers ?? []).find(entry => entry?.id === QUESTION_ID)
    const chosen = []
    for (const label of item?.selected ?? []) {
      const route = byLabel.get(label)
      if (route !== undefined && !chosen.some(existing => routeId(existing) === routeId(route))) chosen.push(route)
    }
    if (chosen.length === 0) throw publicError('没有选择子代理模型，本次委派已取消。', STATUS_BY_CODE.badRequest, 'no_routes')
    return saveGlobal(true, chosen, signal)
  }

  const stopGate = ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
    const agent = exec.agent
    if (agent === undefined || !DELEGATION_TOOL.test(exec.name)) return next()
    if (agent.session?.header?.origin === 'subagent') return next()
    if (exec.signal?.aborted) return { kind: 'cancel' }
    const current = readGlobal(ctx)
    if (current.enabled && current.allowedModels.length > 0) return next()

    try {
      await ensureSelection()
    } catch (error) {
      return {
        kind: 'deny',
        reason: error?.publicMessage ?? '无法配置全局子代理模型，本次委派已取消。',
        info: { name: 'GlobalSubagentModels', code: error?.code ?? 'internal' },
      }
    }
    if (exec.signal?.aborted) return { kind: 'cancel' }
    return next()
  }))

  return () => {
    selectionController?.abort()
    stopGate()
    stopRoute()
  }
}
