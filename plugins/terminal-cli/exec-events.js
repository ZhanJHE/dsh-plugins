/**
 * Correlates one exec prompt request with the durable DSH Session events that
 * admit it into a turn.
 *
 * A prompt enters the agent inbox before it owns a turn. The tracker follows
 * that pending message through `agent/inbox/spliced` mutations until its
 * `user/message` appears in an open turn. Only the bound turn belongs to the
 * request. A cancellation, removal or pre-step rejection that drops the
 * message before admission is terminal so a caller never waits forever.
 */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function messageRpcId(message) {
  return isObject(message?.source) && typeof message.source.rpcId === 'string' ? message.source.rpcId : null
}

function userEventRpcId(event) {
  const data = event?.data
  const source = isObject(data?.source) ? data.source : data?.message?.source
  return isObject(source) && typeof source.rpcId === 'string' ? source.rpcId : null
}

function turnOf(event) {
  return Number.isInteger(event?.data?.turn) ? event.data.turn : null
}

/** Durable TurnEndReason kind for a `turn/end` event. */
export function turnEndKind(event) {
  const reason = event?.data?.reason
  if (typeof reason === 'string') return reason
  if (isObject(reason) && typeof reason.kind === 'string') return reason.kind
  return 'unknown'
}

/**
 * Durable-request state machine for one `requestId`.
 *
 * States: `awaiting` (no inbox insertion observed), `queued` (pending at a
 * known inbox position), `claimed` (removed by a non-cancel splice, awaiting
 * its `user/message`), `admitted` (bound to `ownTurn`), `done` and `failed`.
 */
export class RequestTracker {
  constructor(requestId) {
    this.requestId = requestId
    this.state = 'awaiting'
    this.messageId = null
    this.target = null
    this.position = null
    this.ownTurn = null
    this.claimedTurn = null
    this.openTurn = null
    this.turnStarts = new Map()
    this.failure = null
    this.turnEnd = null
  }

  get bound() {
    return this.ownTurn !== null && this.state !== 'failed'
  }

  get failed() {
    return this.failure !== null
  }

  fail(code, message, event) {
    this.state = 'failed'
    this.failure = { code, message, seq: Number.isInteger(event?.seq) ? event.seq : null }
    return { type: 'failed', ...this.failure }
  }

  observe(event) {
    if (!isObject(event) || this.state === 'failed' || this.state === 'done') return null
    if (event.type === 'turn/start') {
      const turn = turnOf(event)
      if (turn !== null) {
        this.openTurn = turn
        this.turnStarts.set(turn, Number.isInteger(event.seq) ? event.seq : null)
      }
      return null
    }
    if (event.type === 'agent/inbox/spliced') return this.observeSplice(event)
    if (event.type === 'user/message') return this.observeUserMessage(event)
    if (event.type === 'turn/end') return this.observeTurnEnd(event)
    return null
  }

  observeSplice(event) {
    const data = event.data
    if (!isObject(data)) return null
    const target = data.target
    if (target !== 'next-turn' && target !== 'next-step') return null
    const start = Number.isInteger(data.start) && data.start >= 0 ? data.start : 0
    const removedCount = Number.isInteger(data.removedCount) && data.removedCount > 0 ? data.removedCount : 0
    const inserted = Array.isArray(data.inserted) ? data.inserted : []
    const matches = []
    for (let index = 0; index < inserted.length; index += 1) {
      if (messageRpcId(inserted[index]) === this.requestId) matches.push({ index, message: inserted[index] })
    }

    if (this.state === 'awaiting' || this.state === 'claimed') {
      if (matches.length === 0) return null
      this.state = 'queued'
      this.target = target
      this.position = start + matches[0].index
      this.claimedTurn = null
      if (typeof matches[0].message?.id === 'string') this.messageId = matches[0].message.id
      return null
    }
    if (this.state !== 'queued' || target !== this.target || this.position === null) return null

    const position = this.position
    const removed = position >= start && position < start + removedCount
    if (removed) {
      if (matches.length > 0) {
        // An in-place edit replaces the pending message but keeps the request.
        this.position = start + matches[0].index
        if (typeof matches[0].message?.id === 'string') this.messageId = matches[0].message.id
        return null
      }
      if (data.outcome === 'canceled') {
        return this.fail('inbox-canceled', '排队的请求已被取消或移出队列，未进入回合。', event)
      }
      // A removal without a canceled outcome is a step claim; the claimed
      // message now enters the currently open turn (or its pre-step rejection).
      this.state = 'claimed'
      this.claimedTurn = this.openTurn
      this.position = null
      this.target = null
      return null
    }
    if (position >= start + removedCount) this.position = position + inserted.length - removedCount
    return null
  }

  observeUserMessage(event) {
    if (userEventRpcId(event) !== this.requestId) return null
    if (this.state !== 'awaiting' && this.state !== 'queued' && this.state !== 'claimed') return null
    let turn = this.state === 'claimed' ? this.claimedTurn ?? this.openTurn : this.openTurn
    if (turn === null || turn === undefined) {
      // Some wire fixtures carry the turn on the user event itself.
      if (Number.isInteger(event.data?.turn)) turn = event.data.turn
    }
    if (turn === null || turn === undefined) {
      return this.fail('unbound-user-message', '无法把请求的用户消息对应到所属回合。', event)
    }
    this.ownTurn = turn
    this.claimedTurn = null
    this.state = 'admitted'
    const startSeq = this.turnStarts.get(turn)
    return {
      type: 'bound',
      turn,
      turnStartSeq: Number.isInteger(startSeq) ? startSeq : null,
      seq: Number.isInteger(event.seq) ? event.seq : null,
    }
  }

  observeTurnEnd(event) {
    const turn = turnOf(event)
    if (turn === null) return null
    if (this.state === 'admitted') {
      if (turn !== this.ownTurn) return null
      this.state = 'done'
      this.turnEnd = event
      return {
        type: 'completed',
        turn,
        kind: turnEndKind(event),
        reason: event.data?.reason,
        seq: Number.isInteger(event.seq) ? event.seq : null,
      }
    }
    if (this.state === 'claimed' && (this.claimedTurn === turn || this.claimedTurn === null)) {
      return this.fail(
        'not-admitted',
        `请求在进入回合前被取消或阻断（${turnEndKind(event)}），未进入回合。`,
        event,
      )
    }
    if (this.openTurn === turn) this.openTurn = null
    return null
  }
}

export function createRequestTracker(requestId) {
  return new RequestTracker(requestId)
}
