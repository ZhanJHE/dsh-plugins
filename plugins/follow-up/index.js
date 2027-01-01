/**
 * Host half of Follow-up Suggestions.
 *
 * After a normal main-Session turn completes, this plugin makes one bounded,
 * tool-free call with the current Session model to produce a few follow-up
 * questions. The call's own tokens go into a dedicated ledger; the main
 * answer and Session log are never modified.
 */
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { StoreError } from '../../shared/file-store.js'
import {
  registerSecureRoute, sendFailure, sendJson, STATUS_BY_CODE,
} from '../../shared/http.js'
import {
  applyUsage, callModelText, isDirectUserMessage, normalizeTokenUsage, resolveCurrentModel,
} from '../../shared/llm.js'
import {
  buildFollowUpPrompt, FOLLOW_UP_MAX_TOKENS, FOLLOW_UP_SYSTEM_PROMPT, parseFollowUpJson,
} from './suggest.js'
import {
  createFollowUpStore, findRecord, putRecord, STORE_FILE_NAME,
} from './store.js'

export const inject = ['webServer', 'llm', 'agentDefaultModel']
export const ROUTE_PATH = '/follow-up/api'

function isEligibleHeader(header) {
  if (!header || typeof header !== 'object') return false
  if (header.origin === 'subagent' || header.origin === 'side') return false
  if (Number.isInteger(header.delegationDepth) && header.delegationDepth > 0) return false
  return true
}

function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

function dataDirectory() {
  return join(dshHome(), 'ck-plugin-suite')
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createFollowUpHandler({ store }) {
  return async function handle(req, res) {
    if (req.method !== 'GET') {
      sendFailure(res, STATUS_BY_CODE.methodNotAllowed, 'method-not-allowed', 'Use GET.')
      return
    }
    try {
      const url = new URL(req.url ?? '', 'http://localhost')
      const sessionId = url.searchParams.get('sessionId') ?? ''
      const turnRaw = url.searchParams.get('turn')
      const turn = turnRaw === null || turnRaw === '' ? undefined : Number(turnRaw)
      const usableTurn = Number.isInteger(turn) && turn >= 0 ? turn : undefined
      const state = await store.refresh()
      const record = sessionId === '' || (turnRaw !== null && usableTurn === undefined)
        ? null
        : findRecord(state, sessionId, usableTurn)
      sendJson(res, 200, { ok: true, usage: state.usage, record })
    } catch (error) {
      if (error instanceof StoreError) {
        sendFailure(res, error.status, error.code, error.publicMessage)
        return
      }
      throw error
    }
  }
}

export function createFollowUpServices({ store, llm, ctx = {} }) {
  const trackers = new Map()
  const inFlight = new Set()
  const handled = new Set()
  const controllers = new Map()
  const cancelledSessions = new Set()
  let disposed = false

  function warn(message, error) {
    ctx.logger?.warn?.(message, error?.message ?? error)
  }

  function remember(key) {
    handled.add(key)
    while (handled.size > 10000) handled.delete(handled.values().next().value)
  }

  function trackController(sessionId, controller) {
    let set = controllers.get(sessionId)
    if (!set) {
      set = new Set()
      controllers.set(sessionId, set)
    }
    set.add(controller)
  }

  function releaseController(sessionId, controller) {
    const set = controllers.get(sessionId)
    if (!set) return
    set.delete(controller)
    if (set.size === 0) controllers.delete(sessionId)
  }

  function abortSession(sessionId) {
    cancelledSessions.add(sessionId)
    while (cancelledSessions.size > 10000) cancelledSessions.delete(cancelledSessions.values().next().value)
    const set = controllers.get(sessionId)
    if (!set) return
    for (const controller of set) controller.abort()
    controllers.delete(sessionId)
  }

  async function commitStore(mutator) {
    let lastError
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await store.mutate(mutator)
      } catch (error) {
        lastError = error
        if (attempt < 2) await sleep(150 * (attempt + 1))
      }
    }
    throw lastError
  }

  async function recordFailure(sessionId, turn, seq, model, tokenUsage) {
    if (disposed) return
    try {
      const usage = normalizeTokenUsage(tokenUsage)
      await commitStore(state => {
        const now = Date.now()
        state.usage = applyUsage(state.usage, { usage, failed: true, now })
        if (!findRecord(state, sessionId, turn)) {
          putRecord(state, {
            sessionId,
            turn,
            seq: Number.isSafeInteger(seq) && seq >= 0 ? seq : 0,
            status: 'failed',
            questions: [],
            model,
            usage,
            createdAt: now,
          })
        }
        return state
      })
    } catch (error) {
      warn('[follow-up] failed to record usage:', error)
    }
  }

  async function suggest({ sessionId, session, turn, seq, messages }) {
    if (!Number.isInteger(turn) || turn < 0 || !Array.isArray(messages) || messages.length === 0) return
    const key = `${sessionId}:${turn}`
    if (inFlight.has(key) || handled.has(key)) return
    inFlight.add(key)
    let paid = false
    try {
      if (disposed || cancelledSessions.has(sessionId)) return
      const state = await store.refresh().catch(() => null)
      if (!state || findRecord(state, sessionId, turn)) return
      const model = resolveCurrentModel(ctx, session)
      if (!model) {
        await recordFailure(sessionId, turn, seq, model)
        remember(key)
        return
      }
      const prompt = buildFollowUpPrompt({ messages })
      if (prompt === '') return
      const controller = new AbortController()
      trackController(sessionId, controller)
      const cancelled = () => disposed || cancelledSessions.has(sessionId) || controller.signal.aborted
      if (cancelled()) {
        releaseController(sessionId, controller)
        return
      }
      let result
      try {
        result = await callModelText(llm, {
          model,
          system: FOLLOW_UP_SYSTEM_PROMPT,
          prompt,
          maxTokens: FOLLOW_UP_MAX_TOKENS,
          temperature: 0,
          purpose: 'follow-up.suggest',
          signal: controller.signal,
        })
      } catch (error) {
        releaseController(sessionId, controller)
        if (!(error?.code === 'aborted' || cancelled())) {
          warn('[follow-up] suggestion call failed:', error)
          await recordFailure(sessionId, turn, seq, model, error?.usage)
          remember(key)
        }
        return
      }
      releaseController(sessionId, controller)
      if (cancelled()) return
      paid = true
      const parsed = parseFollowUpJson(result.text)
      const now = Date.now()
      try {
        await commitStore(next => {
          const existing = findRecord(next, sessionId, turn)
          next.usage = applyUsage(next.usage, { usage: result.usage, failed: !parsed.ok, now })
          if (!existing) {
            putRecord(next, {
              sessionId,
              turn,
              seq: Number.isSafeInteger(seq) && seq >= 0 ? seq : 0,
              status: !parsed.ok ? 'failed' : (parsed.questions.length > 0 ? 'ready' : 'empty'),
              questions: parsed.ok ? parsed.questions : [],
              model,
              usage: result.usage,
              createdAt: now,
            })
          }
          return next
        })
      } catch (error) {
        warn('[follow-up] suggestion commit failed:', error)
      }
      remember(key)
    } catch (error) {
      warn('[follow-up] suggestion commit failed:', error)
      if (paid) remember(key)
    } finally {
      inFlight.delete(key)
    }
  }

  function track(session, event) {
    if (!session || !event || !isEligibleHeader(session.header)) return
    const sessionId = session.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (event.type === 'user/message' || event.type === 'assistant/message') {
      if (event.type === 'user/message' && !isDirectUserMessage(event.data)) return
      const text = event.type === 'user/message'
        ? contentText(event.data?.content)
        : contentText(event.data?.message?.content)
      if (text.trim() === '') return
      let tracker = trackers.get(sessionId)
      if (!tracker) {
        tracker = { messages: [] }
        trackers.set(sessionId, tracker)
      }
      tracker.messages.push({
        seq: Number.isSafeInteger(event.seq) ? event.seq : undefined,
        role: event.type === 'user/message' ? 'user' : 'assistant',
        text: text.trim(),
      })
      while (tracker.messages.length > 20) tracker.messages.shift()
      return
    }
    if (event.type !== 'turn/end') return
    const tracker = trackers.get(sessionId)
    if (!tracker) return
    trackers.delete(sessionId)
    const reason = typeof event.data?.reason === 'string' ? event.data.reason : event.data?.reason?.kind
    if (reason !== 'completed') return
    const turn = Number(event.data?.turn)
    if (!Number.isInteger(turn) || turn < 0) return
    const messages = tracker.messages
    if (!messages.some(message => message.role === 'user')
      || !messages.some(message => message.role === 'assistant')) return
    void suggest({ sessionId, session, turn, seq: event.seq, messages }).catch(error => {
      warn('[follow-up] suggestion error:', error)
    })
  }

  return {
    track,
    suggest,
    dropSession(sessionId) {
      trackers.delete(sessionId)
      for (const key of [...handled]) {
        if (key.startsWith(`${sessionId}:`)) handled.delete(key)
      }
      abortSession(sessionId)
    },
    cleanup() {
      disposed = true
      for (const set of controllers.values()) {
        for (const controller of set) controller.abort()
      }
      controllers.clear()
      cancelledSessions.clear()
      trackers.clear()
      inFlight.clear()
      handled.clear()
    },
  }
}

export function apply(ctx) {
  const store = createFollowUpStore({ file: join(dataDirectory(), STORE_FILE_NAME) })
  const llm = ctx.get('llm')
  const services = createFollowUpServices({ store, llm, ctx })
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler: createFollowUpHandler({ store }),
  }, { label: 'follow-up: route' })

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    services.track(session, event)
  }), 'follow-up: session events')

  ctx.effect(() => ctx.on('session/disposed', session => {
    services.dropSession(session?.id)
  }), 'follow-up: session cleanup')

  ctx.effect(() => () => services.cleanup(), 'follow-up: cleanup')
}
