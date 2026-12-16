/**
 * Pure helpers for the remote-relay feature.
 *
 * A relay request is connected to durable work only through the user message
 * source `rpcId` (the sessionController prompt requestId). We never invent a
 * custom Session event type.
 */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Extract text blocks from a DSH content array, or return a plain string. */
export function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (isObject(block) && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/** Text carried by one `assistant/message` event, without reasoning streams. */
export function assistantText(event) {
  if (!isObject(event) || event.type !== 'assistant/message') return ''
  return contentText(event.data?.message?.content).trim()
}

/**
 * Locate the request's user message, its turn and the matching turn/end.
 * Returns a UI-friendly status without waking or changing the Session.
 *
 * @param {unknown[]} events durable Session events, oldest first
 * @param {string} requestId prompt requestId persisted as source.rpcId
 */
export function analyzeRequest(events, requestId) {
  const list = Array.isArray(events) ? events : []
  let requestIndex = -1
  for (let index = 0; index < list.length; index += 1) {
    const event = list[index]
    if (isObject(event) && event.type === 'user/message' &&
        event.data?.source?.rpcId === requestId) {
      requestIndex = index
      break
    }
  }
  if (requestIndex < 0) {
    return { admitted: false, completed: false, status: 'queued', turn: null, replies: [], text: '' }
  }

  let turn = null
  for (let index = requestIndex; index >= 0; index -= 1) {
    const event = list[index]
    if (isObject(event) && event.type === 'turn/start') {
      if (Number.isInteger(event.data?.turn)) turn = event.data.turn
      break
    }
  }
  if (turn === null && Number.isInteger(list[requestIndex]?.data?.turn)) {
    turn = list[requestIndex].data.turn
  }

  let endIndex = -1
  let endEvent = null
  for (let index = requestIndex; index < list.length; index += 1) {
    const event = list[index]
    if (isObject(event) && event.type === 'turn/end' &&
        (turn === null || event.data?.turn === turn)) {
      endIndex = index
      endEvent = event
      break
    }
  }

  const replies = []
  const limit = endIndex < 0 ? list.length : endIndex + 1
  for (let index = requestIndex; index < limit; index += 1) {
    const event = list[index]
    if (isObject(event) && event.type === 'assistant/message' &&
        (turn === null || event.data?.turn === turn)) {
      const text = assistantText(event)
      if (text !== '') replies.push(text)
    }
  }
  const text = replies.join('\n\n').trim()

  if (endEvent === null) {
    return {
      admitted: true, completed: false, status: 'running', turn,
      replies, text,
    }
  }

  const reason = typeof endEvent.data?.reason === 'string'
    ? endEvent.data.reason
    : endEvent.data?.reason?.kind ?? 'unknown'
  const ok = reason === 'completed'
  return {
    admitted: true,
    completed: true,
    status: ok ? 'completed' : 'failed',
    ok,
    turn,
    endSeq: Number.isInteger(endEvent.seq) ? endEvent.seq : null,
    reason,
    replies,
    text: text || (ok ? '（回合已结束，没有文本回复）' : `（回合已结束：${reason}）`),
  }
}
