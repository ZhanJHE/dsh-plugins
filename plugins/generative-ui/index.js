/**
 * Host half of Generative UI.
 *
 * After a completed main-Session turn, one bounded tool-free call asks the
 * current Session model for a genui/v1 description. The Host parses and
 * validates that description; only normalized component data reaches the
 * Client, which renders it with a fixed React library. No generated code is
 * ever executed.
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
  buildUiPrompt, GENUI_MAX_TOKENS, GENUI_SYSTEM_PROMPT, parseUiResponse,
} from './schema.js'
import {
  createGenerativeUiStore, findRecord, putRecord, STORE_FILE_NAME,
} from './store.js'

export const inject = ['webServer', 'llm', 'agentDefaultModel']
export const ROUTE_PATH = '/generative-ui/api'
export const PURPOSE = 'generative-ui.generate'
const FALLBACK_TEXT = '生成式界面描述无效，已保留普通文本回答。'
const FAILED_TEXT = '生成式界面生成失败，已保留普通文本回答。'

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

export function createGenerativeUiHandler({ store }) {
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

export function createGenerativeUiServices({ store, llm, ctx = {} }) {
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
            status: 'fallback',
            spec: null,
            fallbackText: FAILED_TEXT,
            model,
            usage,
            createdAt: now,
          })
        }
        return state
      })
    } catch (error) {
      warn('[generative-ui] failed to record usage:', error)
    }
  }

  async function generate({ sessionId, session, turn, seq, messages }) {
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
      const prompt = buildUiPrompt({ messages })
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
          system: GENUI_SYSTEM_PROMPT,
          prompt,
          maxTokens: GENUI_MAX_TOKENS,
          temperature: 0,
          purpose: PURPOSE,
          signal: controller.signal,
        })
      } catch (error) {
        releaseController(sessionId, controller)
        if (!(error?.code === 'aborted' || cancelled())) {
          warn('[generative-ui] generation call failed:', error)
          await recordFailure(sessionId, turn, seq, model, error?.usage)
          remember(key)
        }
        return
      }
      releaseController(sessionId, controller)
      if (cancelled()) return
      paid = true
      const parsed = parseUiResponse(result.text)
      const now = Date.now()
      try {
        await commitStore(next => {
          const existing = findRecord(next, sessionId, turn)
          next.usage = applyUsage(next.usage, { usage: result.usage, failed: !parsed.ok, now })
          if (!existing) {
            if (parsed.ok && parsed.useUi && parsed.spec) {
              putRecord(next, {
                sessionId,
                turn,
                seq: Number.isSafeInteger(seq) && seq >= 0 ? seq : 0,
                status: 'ready',
                spec: parsed.spec,
                fallbackText: parsed.summary || parsed.spec.fallbackText || '',
                model,
                usage: result.usage,
                createdAt: now,
              })
            } else if (!parsed.ok) {
              putRecord(next, {
                sessionId,
                turn,
                seq: Number.isSafeInteger(seq) && seq >= 0 ? seq : 0,
                status: 'fallback',
                spec: null,
                fallbackText: parsed.summary || FALLBACK_TEXT,
                model,
                usage: result.usage,
                createdAt: now,
              })
            } else {
              putRecord(next, {
                sessionId,
                turn,
                seq: Number.isSafeInteger(seq) && seq >= 0 ? seq : 0,
                status: 'none',
                spec: null,
                fallbackText: parsed.summary || '',
                model,
                usage: result.usage,
                createdAt: now,
              })
            }
          }
          return next
        })
      } catch (error) {
        warn('[generative-ui] generation commit failed:', error)
      }
      remember(key)
    } catch (error) {
      warn('[generative-ui] generation commit failed:', error)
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
    void generate({ sessionId, session, turn, seq: event.seq, messages }).catch(error => {
      warn('[generative-ui] generation error:', error)
    })
  }

  return {
    track,
    generate,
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
  const store = createGenerativeUiStore({ file: join(dataDirectory(), STORE_FILE_NAME) })
  const llm = ctx.get('llm')
  const services = createGenerativeUiServices({ store, llm, ctx })
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler: createGenerativeUiHandler({ store }),
  }, { label: 'generative-ui: route' })

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    services.track(session, event)
  }), 'generative-ui: session events')

  ctx.effect(() => ctx.on('session/disposed', session => {
    services.dropSession(session?.id)
  }), 'generative-ui: session cleanup')

  ctx.effect(() => () => services.cleanup(), 'generative-ui: cleanup')
}
