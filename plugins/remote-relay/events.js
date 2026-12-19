/**
 * Pure helpers for the remote-relay feature.
 *
 * A relay request is connected to durable work only through its prompt
 * identity: the `source.rpcId` on its user message and the same identity on
 * the inbox message that the Agent claims, returns, or discards. We never
 * invent a custom Session event type and never mutate the target Session.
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

function rpcIdOf(message) {
  if (!isObject(message) || !isObject(message.source)) return ''
  return typeof message.source.rpcId === 'string' ? message.source.rpcId : ''
}

function messageInData(data) {
  if (!isObject(data)) return null
  if (isObject(data.message) && isObject(data.message.source)) return data.message
  if (isObject(data.source)) return data
  return null
}

function turnEndKind(event) {
  const reason = event?.data?.reason
  if (typeof reason === 'string' && reason !== '') return reason
  if (isObject(reason) && typeof reason.kind === 'string' && reason.kind !== '') return reason.kind
  return 'unknown'
}

function newInboxState() {
  return {
    queues: { 'next-turn': [], 'next-step': [] },
    claim: { pending: [], interrupted: [] },
  }
}

/**
 * Apply the durable inbox splice projection rules from DSH `agent-loop`.
 * Returns `null` for a malformed splice so one bad historical event cannot
 * throw out of status analysis.
 */
function applyInboxSplice(state, data) {
  if (!isObject(data)) return null
  const target = data.target
  if (target !== 'next-turn' && target !== 'next-step') return null
  const removedCount = data.removedCount === undefined ? 0 : data.removedCount
  const inserted = data.inserted
  if (!Array.isArray(inserted)) return null
  if (!Number.isSafeInteger(data.start) || data.start < 0) return null
  if (!Number.isSafeInteger(removedCount) || removedCount < 0) return null
  const queue = state.queues[target]
  if (data.start > queue.length || data.start + removedCount > queue.length) return null
  const removed = queue.splice(data.start, removedCount, ...inserted)
  if (removed.length > 0) {
    if (data.outcome === 'canceled') {
      const discarded = new Set(removed.map(message => message?.id).filter(id => typeof id === 'string'))
      for (const message of inserted) {
        if (typeof message?.id === 'string') discarded.delete(message.id)
      }
      const keep = message => !(typeof message?.id === 'string' && discarded.has(message.id))
      state.claim.pending = state.claim.pending.filter(keep)
      state.claim.interrupted = state.claim.interrupted.filter(keep)
    } else {
      // A removal without an outcome is the loop's claim for an unopened step.
      state.claim.pending.push(...removed)
    }
  }
  return { removed, inserted, canceled: data.outcome === 'canceled' }
}

/**
 * Locate the request's user message, its turn and the matching turn/end.
 * Also fold durable inbox splices so queued input that is canceled/cleared or
 * claimed and then dropped by a pre-step decision reaches a terminal state.
 * Returns a UI-friendly status without waking or changing the Session.
 *
 * @param {unknown[]} events durable Session events, oldest first
 * @param {string} requestId prompt requestId persisted as source.rpcId
 */
export function analyzeRequest(events, requestId) {
  const list = Array.isArray(events) ? events : []
  const state = newInboxState()
  const ourIds = new Set()
  const ourRefs = new Set()
  const isOurs = message => isObject(message) &&
    (ourRefs.has(message) || (typeof message.id === 'string' && ourIds.has(message.id)))
  const remember = message => {
    if (!isObject(message)) return
    ourRefs.add(message)
    if (typeof message.id === 'string') ourIds.add(message.id)
  }

  let found = false
  let admitted = false
  let admittedTurn = null
  let admittedSeq = null
  let claimed = false
  let claimedTurn = null
  let claimedActive = false
  let awaitingAdmission = false
  let interruptedWaiting = false
  let canceled = null
  let dropped = null
  let ended = false
  let endEvent = null
  let currentTurn = null
  const replies = []

  for (let index = 0; index < list.length; index += 1) {
    const event = list[index]
    if (!isObject(event)) continue
    const type = event.type
    const data = isObject(event.data) ? event.data : {}
    const eventSeq = Number.isInteger(event.seq) ? event.seq : null

    if (type === 'turn/start') {
      currentTurn = Number.isInteger(data.turn) ? data.turn : (currentTurn === null ? 1 : currentTurn + 1)
      continue
    }

    if (type === 'agent/inbox/spliced') {
      const outcome = applyInboxSplice(state, data)
      if (outcome === null) continue
      for (const message of outcome.inserted) {
        if (isRequestMessage(message, requestId) || isOurs(message)) {
          found = true
          remember(message)
          if (!admitted) {
            // Reinsertion (a returned claim or an edit) puts the request back in the queue.
            claimedActive = false
            awaitingAdmission = false
            interruptedWaiting = false
          }
        }
      }
      for (const message of outcome.removed) {
        if (!isOurs(message)) continue
        const insertedSame = outcome.inserted.some(candidate =>
          candidate === message || (typeof message.id === 'string' && candidate?.id === message.id))
        if (outcome.canceled && !insertedSame) {
          if (!admitted && canceled === null) canceled = { seq: eventSeq, reason: 'canceled' }
        } else if (!outcome.canceled && !insertedSame && !admitted) {
          claimed = true
          claimedActive = true
          awaitingAdmission = true
          interruptedWaiting = false
          if (claimedTurn === null) claimedTurn = currentTurn
        }
      }
      // A canceled splice can also filter the unopened claim list directly.
      if (outcome.canceled && !admitted && canceled === null && !ourInQueues(state, isOurs)
          && !ourInList(state.claim.pending, isOurs) && !ourInList(state.claim.interrupted, isOurs)
          && (claimedActive || awaitingAdmission)) {
        canceled = { seq: eventSeq, reason: 'canceled' }
      }
      continue
    }

    if (type === 'agent/inbox/claimed') {
      const message = messageInData(data)
      if (isRequestMessage(message, requestId)) {
        found = true
        remember(message)
        claimed = true
        claimedActive = true
        awaitingAdmission = true
        interruptedWaiting = false
        if (Number.isInteger(data.turn)) claimedTurn = data.turn
      }
      continue
    }

    if (type === 'agent/inbox/discarded') {
      const message = messageInData(data)
      if (isRequestMessage(message, requestId) || isOurs(message)) {
        if (!admitted && canceled === null) canceled = { seq: eventSeq, reason: 'canceled' }
      }
      continue
    }

    if (type === 'step/start') {
      if (state.claim.pending.length > 0) state.claim.pending = []
      continue
    }

    if (type === 'user/message') {
      if (!admitted && rpcIdOf(data) === requestId) {
        found = true
        admitted = true
        admittedSeq = index
        admittedTurn = Number.isInteger(data.turn) ? data.turn : currentTurn
        if (admittedTurn === null && Number.isInteger(state.lastTurn)) admittedTurn = state.lastTurn
        awaitingAdmission = false
        claimedActive = false
        interruptedWaiting = false
      }
      continue
    }

    if (type === 'assistant/message') {
      if (!admitted || ended) continue
      const belongs = admittedTurn === null || !Number.isInteger(data.turn) || data.turn === admittedTurn
      if (!belongs) continue
      const text = assistantText(event)
      if (text !== '') replies.push(text)
      continue
    }

    if (type === 'turn/end') {
      const turn = Number.isInteger(data.turn) ? data.turn : currentTurn
      const kind = turnEndKind(event)

      if (!admitted && found && !canceled && !dropped) {
        const pendingClaim = ourInList(state.claim.pending, isOurs)
        const interruptedClaim = ourInList(state.claim.interrupted, isOurs)
        // A returned claim is reinserted into a queue while its old claim entry
        // still exists until this turn/end settles it; it was not lost.
        const inQueue = ourInQueues(state, isOurs)
        const claimLost = !inQueue && (awaitingAdmission || pendingClaim || interruptedClaim)
        if (claimLost && kind !== 'interrupted') {
          if (kind === 'blocked') {
            dropped = { seq: eventSeq, status: 'failed', reason: 'blocked' }
          } else if (kind === 'aborted') {
            dropped = { seq: eventSeq, status: 'cancelled', reason: 'aborted' }
          } else {
            dropped = {
              seq: eventSeq, status: 'failed',
              reason: kind === 'completed' ? 'not-admitted' : kind,
            }
          }
        }
      }

      if (state.claim.pending.length > 0 || state.claim.interrupted.length > 0) {
        state.claim.interrupted = kind === 'interrupted' ? state.claim.pending : []
        state.claim.pending = []
      }
      if (kind === 'interrupted' && !admitted && !canceled && !dropped) {
        if (ourInList(state.claim.interrupted, isOurs)) {
          awaitingAdmission = false
          claimedActive = false
          interruptedWaiting = true
        } else if (interruptedWaiting) {
          // A later turn boundary discarded the interrupted claim before it was restored.
          interruptedWaiting = false
          dropped = { seq: eventSeq, status: 'failed', reason: 'interrupted' }
        }
      } else if (!admitted && !canceled && !dropped && (awaitingAdmission || interruptedWaiting)) {
        // The claim was cleared by a later turn boundary without being returned.
        const remaining = ourInQueues(state, isOurs) || ourInList(state.claim.interrupted, isOurs)
        if (!remaining) {
          dropped = kind === 'aborted'
            ? { seq: eventSeq, status: 'cancelled', reason: 'aborted' }
            : { seq: eventSeq, status: 'failed', reason: kind === 'completed' ? 'not-admitted' : kind }
        }
      }

      if (admitted && !ended) {
        const belongs = admittedTurn === null || turn === null || turn === admittedTurn
        if (belongs) {
          ended = true
          endEvent = event
        }
      }
      currentTurn = Number.isInteger(data.turn) ? data.turn : currentTurn
      continue
    }
  }

  if (admitted) {
    const text = replies.join('\n\n').trim()
    if (!ended) {
      return {
        found: true, admitted: true, completed: false, status: 'running',
        turn: admittedTurn, replies, text,
      }
    }
    const reason = turnEndKind(endEvent)
    const ok = reason === 'completed'
    return {
      found: true,
      admitted: true,
      completed: true,
      status: ok ? 'completed' : 'failed',
      ok,
      turn: admittedTurn,
      endSeq: Number.isInteger(endEvent?.seq) ? endEvent.seq : null,
      reason,
      replies,
      text: text || (ok ? '（回合已结束，没有文本回复）' : `（回合已结束：${reason}）`),
    }
  }

  if (canceled !== null) {
    return {
      found: true, admitted: false, completed: true, status: 'cancelled', ok: false,
      turn: claimedTurn, endSeq: canceled.seq, reason: 'canceled', replies: [],
      text: '（请求已取消，未进入回合）',
    }
  }

  if (dropped !== null) {
    const text = dropped.reason === 'blocked'
      ? '（请求在进入回合前被 pre-step 阻断：blocked）'
      : dropped.status === 'cancelled'
        ? `（请求已取消，未进入回合：${dropped.reason}）`
        : `（请求未进入回合：${dropped.reason}）`
    return {
      found: true, admitted: false, completed: true, status: dropped.status, ok: false,
      turn: claimedTurn, endSeq: dropped.seq, reason: dropped.reason, replies: [], text,
    }
  }

  if (ourInQueues(state, isOurs)) {
    return {
      found: true, admitted: false, completed: false, status: 'queued', claimed,
      turn: null, replies: [], text: '',
    }
  }

  if (interruptedWaiting || ourInList(state.claim.interrupted, isOurs)) {
    return {
      found: true, admitted: false, completed: false, status: 'queued', claimed: true,
      turn: claimedTurn, replies: [], text: '',
    }
  }

  if (awaitingAdmission || claimedActive || ourInList(state.claim.pending, isOurs)) {
    return {
      found: true, admitted: false, completed: false, status: 'running', claimed: true,
      turn: claimedTurn, replies: [], text: '',
    }
  }

  if (found) {
    return {
      found: true, admitted: false, completed: true, status: 'failed', ok: false,
      turn: claimedTurn, endSeq: null, reason: 'missing', replies: [],
      text: '（请求未进入回合：missing）',
    }
  }

  return {
    found: false, admitted: false, completed: false, status: 'queued', ok: false,
    turn: null, replies: [], text: '',
  }
}

function isRequestMessage(message, requestId) {
  return rpcIdOf(message) === requestId
}

function ourInList(list, isOurs) {
  return list.some(isOurs)
}

function ourInQueues(state, isOurs) {
  return state.queues['next-turn'].some(isOurs) || state.queues['next-step'].some(isOurs)
}
