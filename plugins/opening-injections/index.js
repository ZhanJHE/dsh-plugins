/**
 * Host half of the opening-injection inspector.
 *
 * Reads one Session's durable log through `ctx.sessionQuery` and reports what the
 * model received before its first request: the rendered system prompt, the
 * runtime-context snapshot (with its named contributions), the workspace
 * instruction baseline, and every other injected message together with the
 * `source.kind` that produced it.
 *
 * Three routes are served on the private local web server: the opening
 * inspection JSON, the context summary/detail JSON, and a read/write handle for
 * the user-global `$DSH_HOME/AGENTS.md`, which the Client half edits in place.
 * All are fixed to that one directory; no request may name another path.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { registerSecureRoute, sendJson } from '../../shared/http.js'
import { buildContextReport, buildStepDetail } from './context.js'
import {
  applyLegacySystemPrompt,
  applySystemMessage,
  createSystemPromptState,
  systemPromptText,
} from './system-prompt.js'

const ROUTE = '/dsh-opening-injections/inspect'
const CONTEXT_ROUTE = '/dsh-opening-injections/context'
const AGENTS_ROUTE = '/dsh-opening-injections/agent-instructions'

/** Longest system prompt body returned, in characters. */
const SYSTEM_LIMIT = 24000
/** Longest single injected body returned, in characters. */
const INJECTION_LIMIT = 8000
/** Longest preview kept for an injection that arrived after the opening. */
const PREVIEW_LIMIT = 240
/** How many post-opening injections are listed at all. */
const LATER_LIMIT = 60

/** Durable append length plus last sequence; changes whenever the log grows. */
function revisionOf(events) {
  let last = -1
  for (const event of events) {
    const seq = Number(event?.seq)
    if (Number.isSafeInteger(seq) && seq > last) last = seq
  }
  return `${events.length}:${last}`
}

/** Message sources that are not injections, so they stay out of the injection list. */
const INPUT_KINDS = new Set(['user', 'model', 'tool', 'system-prompt'])

/**
 * Join the text blocks of one message.
 * @param message - durable message payload.
 * @returns the joined text, or an empty string.
 */
function textOfMessage(message) {
  const content = message && Array.isArray(message.content) ? message.content : []
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Cap one long text and report whether it was cut.
 * @param text - raw text.
 * @param limit - character cap.
 * @returns the text plus its full length and truncation flag.
 */
function capText(text, limit) {
  const chars = text.length
  if (chars <= limit) return { text, chars, truncated: false }
  return { text: `${text.slice(0, limit)}\n…`, chars, truncated: true }
}

/**
 * Structural facts about one workspace-instruction injection.
 * @param source - message source.
 * @returns per-file change records, or undefined for other sources.
 */
function instructionDetail(source) {
  if (!source || source.kind !== 'agent-instructions') return undefined
  const changes = Array.isArray(source.changes) ? source.changes : []
  return {
    baseline: source.baseline === true,
    files: changes
      .filter(change => change && typeof change.path === 'string')
      .map(change => ({
        action: typeof change.action === 'string' ? change.action : 'set',
        path: change.path,
        scope: typeof change.scope === 'string' ? change.scope : '',
      })),
  }
}

/**
 * Build the opening-injection report for one Session.
 * @param ctx - plugin context carrying `sessionQuery`.
 * @param sessionId - target Session identity.
 * @returns the report.
 */
async function inspectSession(ctx, sessionId) {
  const log = await ctx.sessionQuery.readSession(sessionId)
  const events = Array.isArray(log.events) ? log.events : []
  const inheritedEventCount = Number(log.inheritedEventCount ?? 0)
  let lastSeq = -1

  let turn = 0
  let step = 0
  /** seq of the first request/header; null until this Session actually opens. */
  let openingBoundary = null
  const systemState = createSystemPromptState()
  let systemPrompt
  let headerSeen = false
  let model
  let tools = []
  let toolSchemaChars = 0
  let contextSnapshot
  const injections = []
  const later = []
  let laterContextUpdates = 0

  for (const event of events) {
    const seq = Number(event.seq)
    if (Number.isSafeInteger(seq) && seq > lastSeq) lastSeq = seq
    if (event.type === 'turn/start') {
      turn = Number(event.data && event.data.turn) || turn
    } else if (event.type === 'step/start') {
      step = Number(event.data && event.data.step) || step
    } else if (event.type === 'request/header') {
      const header = event.data && event.data.header
      if (openingBoundary === null) {
        openingBoundary = seq
        if (header && (typeof header.system === 'string' || Array.isArray(header.system))) {
          applyLegacySystemPrompt(systemState, header.system)
        }
        const text = systemPromptText(systemState)
        if (text.length > 0) systemPrompt = capText(text, SYSTEM_LIMIT)
      }
      if (!headerSeen) {
        headerSeen = true
        const config = header && header.config ? header.config : {}
        model = {
          provider: typeof config.provider === 'string' ? config.provider : '',
          model: typeof config.model === 'string' ? config.model : '',
          reason: typeof event.data.reason === 'string' ? event.data.reason : '',
        }
        const rawTools = header && Array.isArray(header.tools) ? header.tools : []
        tools = rawTools.map(tool => (tool && typeof tool.name === 'string' ? tool.name : '')).filter(Boolean)
        // Measure the complete schema before discarding it. Counting the name
        // array alone omits every description and parameter definition.
        for (const tool of rawTools) {
          if (!tool || typeof tool !== 'object') continue
          try {
            toolSchemaChars += JSON.stringify(tool).length
          } catch {
            // Values decoded from JSON are serializable; keep this defensive.
          }
        }
      }
    } else if (event.type === 'system/message') {
      const message = event.data && event.data.message
      if (message !== null && typeof message === 'object') applySystemMessage(systemState, message)
    }

    const message = event.type === 'developer/message'
      ? event.data && event.data.message
      : event.type === 'user/message'
        ? event.data
        : undefined
    if (message === undefined) continue

    const source = (message && message.source) || {}
    const kind = typeof source.kind === 'string' ? source.kind : 'unknown'
    if (INPUT_KINDS.has(kind)) continue

    if (kind === 'runtime-context' && source.form === 'snapshot') {
      const sections = Array.isArray(source.sections) ? source.sections : []
      if (contextSnapshot === undefined) {
        contextSnapshot = sections.map(section => ({
          name: typeof section.name === 'string' ? section.name : '',
          text: typeof section.text === 'string' ? section.text : '',
        }))
      } else {
        laterContextUpdates += 1
      }
      continue
    }

    const text = textOfMessage(message)
    const record = {
      kind,
      seq,
      time: Number(event.time) || 0,
      turn,
      step,
      inherited: seq < inheritedEventCount,
      detail: instructionDetail(source),
    }

    // Without a request/header there is no opening yet: never present current
    // injections as opening injections. The explicit status below tells the
    // client this Session has not opened, so its empty-state text applies.
    if (openingBoundary !== null && seq < openingBoundary) {
      const capped = capText(text, INJECTION_LIMIT)
      injections.push({ ...record, text: capped.text, chars: capped.chars, truncated: capped.truncated })
    } else if (later.length < LATER_LIMIT) {
      later.push({
        kind,
        seq,
        time: Number(event.time) || 0,
        turn,
        step,
        chars: text.length,
        preview: text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}…` : text,
      })
    }
  }

  const session = log.session || {}
  let title
  try {
    const snapshot = await ctx.sessionQuery.readTitle(sessionId)
    title = snapshot && typeof snapshot.title === 'string' ? snapshot.title : undefined
  } catch {
    title = undefined
  }

  const contextChars = contextSnapshot === undefined
    ? 0
    : contextSnapshot.reduce((total, section) => total + section.text.length, 0)
  const injectionChars = injections.reduce((total, item) => total + item.chars, 0)
  const toolChars = toolSchemaChars

  return {
    session: {
      id: String(session.id ?? sessionId),
      title,
      cwd: typeof session.cwd === 'string' ? session.cwd : undefined,
      createdAt: Number(session.createdAt) || undefined,
      agentPreset: typeof session.agentPreset === 'string' ? session.agentPreset : undefined,
      origin: typeof session.origin === 'string' ? session.origin : undefined,
      parentSession: typeof session.parentSession === 'string' ? session.parentSession : undefined,
      inheritedEventCount,
      events: events.length,
      live: typeof ctx.get === 'function' && ctx.get('sessions') !== undefined
        ? ctx.get('sessions').get(sessionId) !== undefined
        : false,
    },
    /** 'pending' means no request/header exists yet, so there is no opening. */
    openingState: openingBoundary === null ? 'pending' : 'captured',
    openingBoundary,
    revision: lastSeq,
    model,
    systemPrompt: systemPrompt === undefined
      ? undefined
      : { text: systemPrompt.text, chars: systemPrompt.chars, truncated: systemPrompt.truncated },
    runtimeContext: contextSnapshot,
    injections,
    later,
    laterContextUpdates,
    tools,
    totals: {
      systemChars: systemPrompt === undefined ? 0 : systemPrompt.chars,
      contextChars,
      injectionChars,
      toolChars,
      tools: tools.length,
      injections: injections.length,
      later: later.length,
    },
  }
}

/**
 * Serve the inspection route.
 * @param req - Node request.
 * @param res - Node response.
 */
async function handle(ctx, req, res) {
  try {
    const url = new URL(req.url || ROUTE, 'http://localhost')
    const sessionId = url.searchParams.get('session')
    if (sessionId === null || sessionId === '') {
      sendJson(res, 400, { error: 'missing session parameter' })
      return
    }
    sendJson(res, 200, await inspectSession(ctx, sessionId))
  } catch (error) {
    console.error(`[${ROUTE}]`, error)
    sendJson(res, 500, { error: 'Unable to inspect this Session.' })
  }
}

/** Session identity and live state shared by the summary and detail views. */
async function sessionInfo(ctx, sessionId, log, events) {
  const session = log.session || {}
  let title
  try {
    const snapshot = await ctx.sessionQuery.readTitle(sessionId)
    title = snapshot && typeof snapshot.title === 'string' ? snapshot.title : undefined
  } catch {
    title = undefined
  }
  let live = false
  try {
    const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
    live = sessions !== undefined && typeof sessions.get === 'function' && sessions.get(sessionId) !== undefined
  } catch {
    live = false
  }
  return {
    id: String(session.id ?? sessionId),
    title,
    cwd: typeof session.cwd === 'string' ? session.cwd : undefined,
    createdAt: Number(session.createdAt) || undefined,
    agentPreset: typeof session.agentPreset === 'string' ? session.agentPreset : undefined,
    origin: typeof session.origin === 'string' ? session.origin : undefined,
    inheritedEventCount: Number(log.inheritedEventCount ?? 0),
    events: events.length,
    live,
  }
}

/**
 * Serve the context summary or one step detail.
 * @param ctx - plugin context.
 * @param req - Node request.
 * @param res - Node response.
 * @param cache - bounded summary cache owned by this plugin activation.
 */
async function handleContext(ctx, req, res, cache) {
  try {
    const url = new URL(req.url || CONTEXT_ROUTE, 'http://localhost')
    const sessionId = url.searchParams.get('session')
    if (sessionId === null || sessionId === '') {
      sendJson(res, 400, { error: 'missing session parameter' })
      return
    }
    const view = url.searchParams.get('view') ?? 'summary'
    if (view !== 'summary' && view !== 'step') {
      sendJson(res, 400, { error: 'unknown view' })
      return
    }

    const log = await ctx.sessionQuery.readSession(sessionId)
    const events = Array.isArray(log.events) ? log.events : []
    const session = await sessionInfo(ctx, sessionId, log, events)

    if (view === 'step') {
      const seq = Number(url.searchParams.get('seq'))
      if (!Number.isInteger(seq) || seq < 0) {
        sendJson(res, 400, { error: 'invalid step sequence' })
        return
      }
      const detail = buildStepDetail(events, seq)
      if (detail === null) {
        sendJson(res, 404, { error: 'step not found' })
        return
      }
      sendJson(res, 200, { session, revision: revisionOf(events), ...detail })
      return
    }

    const cached = cache.get(sessionId)
    let report
    const revision = revisionOf(events)
    if (cached !== undefined && cached.revision === revision) {
      report = cached.report
    } else {
      report = buildContextReport(events)
      cache.set(sessionId, { revision, report })
      while (cache.size > 20) cache.delete(cache.keys().next().value)
    }
    sendJson(res, 200, { session, revision, ...report })
  } catch (error) {
    console.error(`[${CONTEXT_ROUTE}]`, error)
    sendJson(res, 500, { error: 'Unable to read this Session context.' })
  }
}
/**
 * The user-global instruction file this plugin may edit: `$DSH_HOME/AGENTS.md`.
 * @returns the absolute path, resolved from the process home like
 *   `dsh-agent-instructions` resolves it.
 */
function agentsFile() {
  return join(dshHome(), 'AGENTS.md')
}

/**
 * Serve the user-global instruction file: `GET` reads it, `POST` replaces it.
 * @param req - Node request.
 * @param res - Node response.
 */
async function handleAgents(req, res) {
  try {
    const path = agentsFile()
    if (req.method === 'GET') {
      try {
        const text = await readFile(path, 'utf8')
        sendJson(res, 200, { path, exists: true, text })
      } catch (error) {
        if (error && error.code === 'ENOENT') sendJson(res, 200, { path, exists: false, text: '' })
        else throw error
      }
      return
    }
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
  } catch (error) {
    console.error(`[${AGENTS_ROUTE}]`, error)
    sendJson(res, 500, { error: 'Unable to read the instruction file.' })
  }
}

export const inject = ['webServer', 'sessionQuery', 'sessions']

/**
 * Register the inspection, context and instruction-file routes on the composed
 * web server.
 * @param ctx - plugin context.
 */
export function apply(ctx) {
  const contextCache = new Map()
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE,
    handler: (req, res) => handle(ctx, req, res),
  })
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: CONTEXT_ROUTE,
    handler: (req, res) => handleContext(ctx, req, res, contextCache),
  })
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: AGENTS_ROUTE,
    handler: (req, res) => handleAgents(req, res),
  }, { jsonMethods: [] })
  ctx.effect(() => () => contextCache.clear(), 'opening-injections: clear context cache')
}
