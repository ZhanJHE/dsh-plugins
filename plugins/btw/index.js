/**
 * Host half of `btw`: registers `/btw [question]`.
 *
 * The command forks the receiving conversation into a durable DSH side
 * conversation and, when the user supplied a question, submits that question
 * to the child. The executing browser's Client half opens the new Session in
 * the right Sidebar after reading the child id from this result text.
 */
import { randomUUID } from 'node:crypto'

export const inject = ['commands', 'sessionController']

export const RESULT_PREFIX = 'Side conversation '
const RESULT_SUFFIX = ' opened.'
const MAX_ERROR_TEXT = 500

/** Build the stable result text the Client half uses to locate the new Session. */
export function openedResult(sessionId) {
  return `${RESULT_PREFIX}${sessionId}${RESULT_SUFFIX}`
}

function errorDetail(error) {
  let detail = ''
  try {
    if (error !== null && typeof error === 'object') {
      if (typeof error.publicMessage === 'string') detail = error.publicMessage
      else if (typeof error.message === 'string') detail = error.message
    }
    if (detail.trim() === '') detail = String(error ?? '')
  } catch {
    detail = ''
  }
  const trimmed = detail.trim()
  return trimmed === '' ? 'Unknown error.' : trimmed.slice(0, MAX_ERROR_TEXT)
}

/**
 * Execute `/btw` for one exact receiving Agent.
 * Exported for focused Host tests without importing a DSH runtime.
 */
export async function executeBtw(ctx, invocation, sidechat) {
  const agent = invocation?.agent
  if (agent === undefined || agent === null || typeof agent.id !== 'string' || agent.id === '') {
    return { kind: 'error', text: 'Cannot open a side conversation without an active conversation.' }
  }

  const origin = agent.session?.header?.origin
  if (origin === 'side' || origin === 'subagent') {
    return {
      kind: 'error',
      text: '/btw is only available in a main conversation. Open a main conversation first.',
    }
  }

  let forked
  try {
    if (sidechat !== undefined && sidechat !== null && typeof sidechat.fork === 'function') {
      forked = await sidechat.fork({ sessionId: agent.id })
    } else if (typeof ctx.sessionController?.forkSession === 'function') {
      // DSH 0.4: fork() ignores origin. Classify the child explicitly through
      // the planner while keeping the latest-completed-turn cut.
      forked = await ctx.sessionController.forkSession(agent.id, () => ({
        cut: { kind: 'latest-completed-turn' },
        meta: { origin: 'side' },
      }))
    } else {
      // DSH 0.3: fork() still accepts the side origin directly.
      forked = await ctx.sessionController.fork({ sessionId: agent.id, origin: 'side' })
    }
  } catch (error) {
    return {
      kind: 'error',
      text: `Cannot open a side conversation: ${errorDetail(error)}`,
    }
  }

  const sideId = forked?.sessionId
  if (typeof sideId !== 'string' || sideId === '') {
    return {
      kind: 'error',
      text: 'Cannot open a side conversation: the Host returned no side-conversation id.',
    }
  }

  const opened = openedResult(sideId)
  const question = typeof invocation.rawInput === 'string' ? invocation.rawInput.trim() : ''
  if (question === '') return { kind: 'success', text: opened }

  try {
    await ctx.sessionController.prompt({
      requestId: `btw-${randomUUID()}`,
      sessionId: sideId,
      mode: 'queue',
      content: [{ type: 'text', text: question }],
    }, invocation.signal ?? new AbortController().signal)
  } catch (error) {
    return {
      kind: 'error',
      text: `${opened} The question was not accepted: ${errorDetail(error)}`,
    }
  }

  return { kind: 'success', text: opened }
}

export function apply(ctx) {
  const optional = { sidechat: undefined }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['sidechat'], (scope) => {
      const service = scope.sidechat
      optional.sidechat = service
      scope.effect(() => () => {
        if (optional.sidechat === service) optional.sidechat = undefined
      }, 'btw: release optional sidechat')
    })
  }
  ctx.effect(() => ctx.commands.register({
    name: 'btw',
    description: 'Open a side conversation continuing this chat for a quick question or explanation',
    input: { hint: '[question]' },
    handler: invocation => executeBtw(ctx, invocation, optional.sidechat),
  }), 'btw: /btw command')
}
