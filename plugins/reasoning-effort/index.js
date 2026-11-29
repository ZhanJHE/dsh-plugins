/**
 * Host half of `@local/dsh-reasoning-effort`.
 *
 * This control is a shortcut for the same Session model selection the composer's
 * model seat performs: it reads the exact model's declared reasoning efforts
 * through `ctx.llm.resolveModelInfo()`, and it records the choice through
 * `sessionController.selectModel()`, which validates the effort against the
 * adapter and appends the durable `model/selection` event.
 *
 * The `agent/request` waterfall is deliberately NOT used: the agent loop throws
 * when a request proposal changes the reasoning effort after step preparation
 * fixed the selection ("use agent.model.select() before step preparation"), so
 * overriding it there fails the request instead of changing the level.
 *
 * An unsupported effort is rejected before anything is recorded, so a chip never
 * claims a level the next request would drop.
 */

import { readJsonBody, registerSecureRoute, sendJson } from '../../shared/http.js'

export const inject = [
  'webServer', 'llm', 'connection',
  'sessionController', 'agents', 'sessions', 'agentDefaultModel',
]

const ROUTE_STATE = '/dsh-reasoning/state'
const ROUTE_SET = '/dsh-reasoning/set'
const ROUTE_PROBE = '/dsh-reasoning/probe'
const EFFORT_TTL_MS = 5 * 60_000
const PROJECTION_TIMEOUT_MS = 5_000

/**
 * A projection read is a remote call that can hang. Abort it and, when the
 * carrier ignores the signal, still settle the caller so the fallback chain
 * below keeps the chip responsive.
 */
async function readProjection(controller, sessionId) {
  const abort = new AbortController()
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      abort.abort()
      reject(Object.assign(new Error('Projection read timed out.'), {
        publicMessage: 'Projection read timed out.',
      }))
    }, PROJECTION_TIMEOUT_MS)
    timer.unref?.()
  })
  try {
    return await Promise.race([controller.projections({ sessionId }, abort.signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function apply(ctx) {
  /** `${provider}|${model}` -> { at, efforts, ids, defaultEffort, modelName, failure } */
  const modelCache = new Map()
  /**
   * `${sessionId}` -> the selection this plugin just recorded but whose request
   * header has not been logged yet. The chip reads it so a pick registers
   * immediately even when exact projections are not readable in this profile.
   */
  const pending = new Map()

  /** Remove a shadow entry and cancel its expiry timer. */
  function clearPending(sessionId) {
    const held = pending.get(sessionId)
    if (held === undefined) return
    if (held.timer !== undefined) clearTimeout(held.timer)
    pending.delete(sessionId)
  }

  /** Record a shadow entry with a bounded lifetime of its own. */
  function setPending(sessionId, entry) {
    clearPending(sessionId)
    const timer = setTimeout(() => {
      // Timer cleanup: a shadow must not survive indefinitely without a read.
      pending.delete(sessionId)
    }, EFFORT_TTL_MS)
    timer.unref?.()
    pending.set(sessionId, { ...entry, timer })
  }

  /** Cached effort catalogue of one exact route. */
  async function effortsOf(provider, model) {
    const key = `${provider}|${model}`
    const cached = modelCache.get(key)
    if (cached && Date.now() - cached.at < EFFORT_TTL_MS) return cached
    let info
    let failure
    try {
      info = await ctx.llm.resolveModelInfo(provider, model)
    } catch (error) {
      info = undefined
      failure = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Model info is unavailable.'
    }
    const reasoning = info && info.reasoning ? info.reasoning : undefined
    const efforts = reasoning && Array.isArray(reasoning.efforts) ? reasoning.efforts : []
    const entry = {
      at: Date.now(),
      efforts: efforts.map((effort) => ({
        id: String(effort.id),
        name: String(effort.name || effort.id),
        ...effort.description === undefined || effort.description === null
          ? {} : { description: String(effort.description) },
      })),
      ids: new Set(efforts.map((effort) => String(effort.id))),
      // `null` means "no default"; never turn it into the literal id 'null'.
      defaultEffort: reasoning && reasoning.defaultEffort !== undefined && reasoning.defaultEffort !== null
        ? String(reasoning.defaultEffort)
        : undefined,
      modelName: info && info.name ? String(info.name) : `${provider} · ${model}`,
      failure,
    }
    modelCache.set(key, entry)
    return entry
  }

  /**
   * The model selection that applies to the next model step, with the source it
   * came from. Best-effort across deployment shapes: the exact projections are
   * authoritative and work for a cold Session, the live Agent carries the same
   * fold, and a Session's last request header is the practical fallback.
   */
  async function selectionOf(sessionId, diag = {}) {
    const controller = ctx.get('sessionController')
    diag.hasController = controller !== undefined && controller !== null
    if (controller && typeof controller.projections === 'function') {
      try {
        // The Remote carrier takes a cancellation signal as its second argument.
        const value = await readProjection(controller, sessionId)
        diag.projectionKind = value === null ? 'null' : String(value && value.kind)
        const state = value && value.kind === 'sequenced' ? value.values && value.values.modelSelection : undefined
        diag.projectionState = state === undefined ? 'absent' : JSON.stringify(state)
        // Exact projections carry the fold's raw state (`pending`); the live
        // Agent exposes the wire view (`next`). Accept both spellings.
        const picked = state && (state.next || state.pending || state.lastUsed)
        if (picked && picked.provider && picked.model) {
          return {
            provider: String(picked.provider),
            model: String(picked.model),
            effort: picked.reasoningEffort === undefined || picked.reasoningEffort === null
              ? undefined : String(picked.reasoningEffort),
            source: state.next || state.pending ? 'next' : 'lastUsed',
          }
        }
      } catch (error) {
        diag.projectionError = typeof error?.publicMessage === 'string' ? error.publicMessage : 'Projection read failed.'
        // Fall through to the live-Agent and header reads.
      }
    }

    const agents = ctx.get('agents')
    const live = agents && typeof agents.get === 'function' ? agents.get(sessionId) : undefined
    if (live) {
      const projection = typeof live.modelSelection === 'function' ? live.modelSelection() : live.modelSelection
      const picked = projection && (projection.next || projection.lastUsed)
      if (picked && picked.provider && picked.model) {
        return {
          provider: String(picked.provider),
          model: String(picked.model),
          effort: picked.reasoningEffort === undefined ? undefined : String(picked.reasoningEffort),
          source: projection.next ? 'next' : 'lastUsed',
        }
      }
    }

    const sessions = ctx.get('sessions')
    const session = sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined
    if (session && typeof session.requestHeader === 'function') {
      const header = session.requestHeader()
      const config = header && header.config
      if (config && config.provider && config.model) {
        return {
          provider: String(config.provider),
          model: String(config.model),
          effort: config.reasoningEffort === undefined || config.reasoningEffort === null
            ? undefined : String(config.reasoningEffort),
          source: 'header',
        }
      }
    }

    const defaultModel = ctx.get('agentDefaultModel')
    const fallback = defaultModel && typeof defaultModel.currentSelection === 'function'
      ? defaultModel.currentSelection()
      : undefined
    if (fallback && fallback.provider && fallback.model) {
      return {
        provider: String(fallback.provider),
        model: String(fallback.model),
        effort: fallback.reasoningEffort === undefined || fallback.reasoningEffort === null
          ? undefined : String(fallback.reasoningEffort),
        source: 'default',
      }
    }
    return undefined
  }

  async function describe(sessionId, diag) {
    const selection = await selectionOf(sessionId, diag ?? {})
    if (!selection) return { session: sessionId, supported: false, efforts: [] }
    let effort = selection.effort
    let source = selection.source
    const held = pending.get(sessionId)
    if (held) {
      if (held.provider !== selection.provider || held.model !== selection.model) {
        clearPending(sessionId)
      } else if (held.effort === selection.effort) {
        // The next request logged the recorded selection: stop shadowing it.
        clearPending(sessionId)
      } else {
        effort = held.effort
        source = 'pending'
      }
    }
    const catalogue = await effortsOf(selection.provider, selection.model)
    return {
      session: sessionId,
      provider: selection.provider,
      model: selection.model,
      modelName: catalogue.modelName,
      source,
      supported: catalogue.ids.size > 0,
      efforts: catalogue.efforts,
      defaultEffort: catalogue.defaultEffort,
      current: effort,
      failure: catalogue.failure,
    }
  }

  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_STATE,
    handler: async (req, res) => {
      let sessionId = ''
      let diag
      try {
        const url = new URL(req.url || ROUTE_STATE, 'http://localhost')
        sessionId = url.searchParams.get('session') || ''
        if (url.searchParams.get('debug') === '1') diag = {}
      } catch {
        sessionId = ''
      }
      if (!sessionId) {
        sendJson(res, 400, { error: 'missing session' })
        return
      }
      try {
        const body = await describe(sessionId, diag)
        sendJson(res, 200, diag === undefined ? body : { ...body, diag })
      } catch (error) {
        console.error(`[${ROUTE_STATE}]`, error)
        sendJson(res, 500, { error: 'Unable to read the model state.' })
      }
    },
  })

  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_SET,
    handler: async (req, res) => {
      let parsed
      try {
        parsed = await readJsonBody(req, 10000)
      } catch {
        sendJson(res, 400, { error: 'invalid request' })
        return
      }
      const sessionId = typeof parsed.session === 'string' ? parsed.session : ''
      const raw = parsed.effort
      if (!sessionId) {
        sendJson(res, 400, { error: 'missing session' })
        return
      }
      if (raw !== null && raw !== undefined && typeof raw !== 'string') {
        sendJson(res, 400, { error: 'invalid effort' })
        return
      }
      const controller = ctx.get('sessionController')
      if (!controller || typeof controller.selectModel !== 'function') {
        sendJson(res, 503, { error: 'this deployment cannot change a Session model selection' })
        return
      }
      try {
        const selection = await selectionOf(sessionId)
        if (!selection) {
          sendJson(res, 409, { error: 'no model selection for this Session yet' })
          return
        }
        const catalogue = await effortsOf(selection.provider, selection.model)
        const effort = raw === undefined || raw === null || raw === '' ? undefined : raw
        if (effort !== undefined && !catalogue.ids.has(effort)) {
          sendJson(res, 400, { error: 'unsupported effort', efforts: [...catalogue.ids] })
          return
        }
        // selectModel validates the effort against the adapter and records
        // the durable `model/selection` event; it also refreshes the default.
        await controller.selectModel({
          sessionId,
          provider: selection.provider,
          model: selection.model,
          ...effort === undefined ? {} : { reasoningEffort: effort },
        })
        setPending(sessionId, { provider: selection.provider, model: selection.model, effort })
        sendJson(res, 200, await describe(sessionId))
      } catch (error) {
        // The pick never became a durable selection: drop the shadow too.
        clearPending(sessionId)
        console.error(`[${ROUTE_SET}]`, error)
        sendJson(res, 400, { error: 'Could not change the reasoning effort.' })
      }
    },
  })

  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PROBE,
    handler: async (req, res) => {
      let provider = ''
      let model = ''
      try {
        const url = new URL(req.url || ROUTE_PROBE, 'http://localhost')
        provider = url.searchParams.get('provider') || ''
        model = url.searchParams.get('model') || ''
      } catch {
        provider = ''
      }
      if (!provider || !model) {
        sendJson(res, 400, { error: 'missing provider/model' })
        return
      }
      const catalogue = await effortsOf(provider, model)
      sendJson(res, 200, {
        provider,
        model,
        modelName: catalogue.modelName,
        supported: catalogue.ids.size > 0,
        efforts: catalogue.efforts,
        defaultEffort: catalogue.defaultEffort,
        failure: catalogue.failure,
      })
    },
  })

  // The shadow is not cleaned only by the next describe(): a closed session,
  // a failed step or a failed model request all retire it immediately.
  ctx.effect(() => ctx.on('session/disposed', (session) => {
    const id = session && (session.id ?? session.sessionId)
    if (typeof id === 'string') clearPending(id)
  }), 'reasoning-effort: clear pending on session disposal')

  ctx.effect(() => ctx.on('agent/error', (payload) => {
    const id = payload?.agent?.session?.id ?? payload?.agent?.session?.sessionId
    if (typeof id === 'string') clearPending(id)
  }), 'reasoning-effort: clear pending on agent error')

  ctx.effect(() => ctx.on('agent/request-error', (payload, next) => {
    const id = payload?.agent?.session?.id ?? payload?.agent?.session?.sessionId
    if (typeof id === 'string') clearPending(id)
    // Waterfall listener: observe only, never change the retry decision.
    return next()
  }), 'reasoning-effort: clear pending on request error')

  // A cached effort catalogue must not outlive the adapter metadata it came
  // from: a hand-declared route may gain reasoningEfforts after this plugin
  // has already cached an empty list for it.
  ctx.effect(() => ctx.on('llm/models-updated', (provider) => {
    if (typeof provider !== 'string') {
      modelCache.clear()
      return
    }
    const prefix = `${provider}|`
    for (const key of modelCache.keys()) {
      if (key.startsWith(prefix)) modelCache.delete(key)
    }
  }), 'reasoning-effort: drop cached efforts on model catalog update')

  ctx.effect(() => ctx.on('llm/adapters-updated', () => {
    modelCache.clear()
  }), 'reasoning-effort: drop cached efforts on adapter update')
}
