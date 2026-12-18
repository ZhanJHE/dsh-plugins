/**
 * In-memory exclusive access leases for conversations.
 *
 * A Session belongs to either the desktop UI (one or more browser tabs) or
 * one terminal client. An explicit open may pre-empt the current holder; the
 * displaced holder becomes a passive waiter and is promoted automatically
 * when the new holder releases. A pending approval/question is a barrier:
 * an explicit takeover waits until that interaction settles. A disconnected
 * holder is released at once. Nothing here is persisted.
 */

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u

export class LeaseError extends Error {
  constructor(code, message, status = 409) {
    super(message)
    this.name = 'LeaseError'
    this.code = code
    this.status = status
    this.publicMessage = message
  }
}

export class LeaseManager {
  constructor(options = {}) {
    this.records = new Map()
    this.clients = new Map()
    this.listeners = new Set()
    this.generation = 0
    this.ttlMs = options.ttlMs ?? 45000
  }

  validateClient(kind, id) {
    if ((kind !== 'cli' && kind !== 'ui') || typeof id !== 'string' || !ID.test(id)) {
      throw new LeaseError('bad-client', 'Invalid client identity.', 400)
    }
  }

  record(sessionId) {
    let record = this.records.get(sessionId)
    if (!record) {
      record = {
        sessionId, owner: null, waiters: [], pending: 0, generation: 0, since: Date.now(),
        operations: 0, operationControllers: new Set(),
      }
      this.records.set(sessionId, record)
    }
    return record
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(record, reason) {
    const snapshot = this.snapshot(record.sessionId)
    for (const listener of [...this.listeners]) {
      try { listener(snapshot, reason) } catch { /* observers never own a lease */ }
    }
  }

  snapshot(sessionId) {
    const record = this.records.get(sessionId)
    if (!record) {
      return { sessionId, ownerKind: null, ownerIds: [], waiters: [], pending: 0, operations: 0, generation: 0, since: null }
    }
    return {
      sessionId,
      ownerKind: record.owner?.kind ?? null,
      ownerIds: record.owner ? [...record.owner.ids] : [],
      waiters: record.waiters.map(waiter => ({ kind: waiter.kind, id: waiter.id, seeking: waiter.seeking })),
      pending: record.pending,
      operations: record.operations,
      generation: record.generation,
      since: record.since,
    }
  }

  snapshotAll() {
    return [...this.records.keys()].map(sessionId => this.snapshot(sessionId))
  }

  ownerOf(sessionId) {
    return this.records.get(sessionId)?.owner ?? null
  }

  isOwner(sessionId, kind, id) {
    const owner = this.ownerOf(sessionId)
    return Boolean(owner && owner.kind === kind && owner.ids.has(id))
  }

  touch(kind, id) {
    this.validateClient(kind, id)
    const key = `${kind}:${id}`
    let client = this.clients.get(key)
    if (!client) {
      client = { kind, id, lastSeenAt: Date.now() }
      this.clients.set(key, client)
    }
    client.lastSeenAt = Date.now()
  }

  connected(kind, id) {
    return this.clients.has(`${kind}:${id}`)
  }

  hasWaiter(record, kind, id) {
    return record.waiters.find(waiter => waiter.kind === kind && waiter.id === id)
  }

  addWaiter(record, kind, id, seeking = false) {
    let waiter = this.hasWaiter(record, kind, id)
    if (!waiter) {
      waiter = { kind, id, seeking }
      record.waiters.push(waiter)
    } else if (seeking) {
      waiter.seeking = true
    }
    return waiter
  }

  removeWaiter(record, kind, id) {
    record.waiters = record.waiters.filter(waiter => waiter.kind !== kind || waiter.id !== id)
  }

  install(record, ownerKind, ids, reason) {
    record.owner = { kind: ownerKind, ids: new Set(ids) }
    record.generation = ++this.generation
    record.since = Date.now()
    this.emit(record, reason)
  }

  /**
   * Acquire or refresh access. `takeover` marks an explicit open and may
   * displace a different holder. Without it, a busy Session only queues the
   * caller until the holder releases.
   */
  acquire(sessionId, { kind, id, takeover = false }) {
    this.validateClient(kind, id)
    this.touch(kind, id)
    const record = this.record(sessionId)
    const owner = record.owner

    if (owner && owner.kind === kind && (kind === 'ui' || owner.ids.has(id))) {
      owner.ids.add(id)
      this.removeWaiter(record, kind, id)
      record.generation = ++this.generation
      record.since = Date.now()
      this.emit(record, 'shared')
      return { granted: true, pending: false, ...this.snapshot(sessionId) }
    }

    if (owner && !takeover) {
      this.addWaiter(record, kind, id, false)
      this.emit(record, 'waiting')
      return { granted: false, pending: false, ...this.snapshot(sessionId) }
    }

    // A takeover never crosses an unresolved decision or an in-flight mutation.
    // The request waits like an explicit seek and is promoted when both drain.
    if (record.pending > 0 || record.operations > 0) {
      this.addWaiter(record, kind, id, true)
      this.emit(record, record.pending > 0 ? 'pending-barrier' : 'operations-barrier')
      return {
        granted: false,
        blockedByPending: record.pending > 0,
        blockedByOperations: record.operations > 0,
        ...this.snapshot(sessionId),
      }
    }

    if (!owner) {
      this.removeWaiter(record, kind, id)
      this.install(record, kind, [id], 'acquired')
      return { granted: true, pending: false, ...this.snapshot(sessionId) }
    }

    const displaced = [...owner.ids].map(oldId => ({ kind: owner.kind, id: oldId }))
    this.removeWaiter(record, kind, id)
    record.waiters = [
      ...displaced.filter(old => !(old.kind === kind && old.id === id)),
      ...record.waiters,
    ]
    this.install(record, kind, [id], 'preempted')
    return { granted: true, pending: false, ...this.snapshot(sessionId) }
  }

  /**
   * Hold an owned session while one mutation crosses asynchronous service
   * calls. Takeover waits for the operation to settle; voluntary release or
   * disconnect aborts its signal and invalidates the handle immediately.
   */
  beginOperation(sessionId, { kind, id }) {
    this.validateClient(kind, id)
    const record = this.records.get(sessionId)
    const owner = record?.owner
    if (!record || !owner || owner.kind !== kind || !owner.ids.has(id)) return null
    const controller = new AbortController()
    record.operations += 1
    record.operationControllers.add(controller)
    let ended = false
    return {
      signal: controller.signal,
      isValid: () => !ended && !controller.signal.aborted && record.owner === owner && owner.ids.has(id),
      end: () => {
        if (ended) return
        ended = true
        record.operationControllers.delete(controller)
        record.operations = Math.max(0, record.operations - 1)
        if (record.operations === 0 && record.pending === 0) {
          if (record.owner) {
            if (record.waiters.some(waiter => waiter.seeking)) {
              this.promoteSeeking(record, 'operation-cleared')
            }
          } else {
            this.promote(record, 'operation-cleared')
          }
        }
      },
    }
  }

  /** Voluntarily give up access. Only removes the caller's participation. */
  release(sessionId, { kind, id }) {
    const record = this.records.get(sessionId)
    if (!record) return null
    this.removeWaiter(record, kind, id)
    if (record.owner && record.owner.kind === kind && record.owner.ids.has(id)) {
      if (record.operations > 0) {
        for (const controller of [...record.operationControllers]) controller.abort()
      }
      record.owner.ids.delete(id)
      if (record.owner.ids.size === 0) record.owner = null
      if (!record.owner) this.promote(record, 'released')
      else {
        record.generation = ++this.generation
        record.since = Date.now()
        this.emit(record, 'release')
      }
    } else {
      this.emit(record, 'waiting')
    }
    return this.snapshot(sessionId)
  }

  /**
   * Promote the first waiting surface. All waiting UI tabs form one desktop
   * holder; a terminal holder is a single connection.
   */
  promote(record, reason = 'promoted') {
    if (record.owner || record.operations > 0 || record.pending > 0 || record.waiters.length === 0) {
      if (!record.owner && record.operations === 0 && record.pending === 0) {
        record.generation = ++this.generation
        record.since = Date.now()
        this.emit(record, reason)
      }
      return
    }
    const first = record.waiters[0]
    if (first.kind === 'ui') {
      const ids = record.waiters.filter(waiter => waiter.kind === 'ui').map(waiter => waiter.id)
      record.waiters = record.waiters.filter(waiter => waiter.kind !== 'ui')
      this.install(record, 'ui', ids, 'promoted')
    } else {
      record.waiters.shift()
      this.install(record, first.kind, [first.id], 'promoted')
    }
  }

  /** An explicit takeover blocked by a pending interaction retries here. */
  promoteSeeking(record, reason) {
    if (record.pending > 0 || record.operations > 0) return false
    const waiter = record.waiters.find(item => item.seeking)
    if (!waiter) return false
    const previous = record.owner ? [...record.owner.ids].map(id => ({ kind: record.owner.kind, id })) : []
    if (waiter.kind === 'ui') {
      const ids = record.waiters.filter(item => item.kind === 'ui').map(item => item.id)
      record.waiters = record.waiters.filter(item => !(item.kind === 'ui' && ids.includes(item.id)))
      record.waiters = [...record.waiters, ...previous]
      this.install(record, 'ui', ids, reason)
    } else {
      record.waiters = record.waiters.filter(item => item !== waiter)
      record.waiters = [...record.waiters, ...previous]
      this.install(record, waiter.kind, [waiter.id], reason)
    }
    return true
  }

  /** Mark the beginning/end of an interactive decision owned by the holder. */
  pending(sessionId, delta) {
    const record = this.record(sessionId)
    const before = record.pending
    record.pending = Math.max(0, record.pending + delta)
    if (record.pending === 0 && before > 0) {
      if (!this.promoteSeeking(record, 'pending-cleared')) this.emit(record, 'pending-cleared')
    } else if (record.pending !== before) {
      this.emit(record, 'pending')
    }
  }

  clearPending(sessionId) {
    const record = this.records.get(sessionId)
    if (!record) return
    record.pending = 0
  }

  /** Remove every role held by a disconnected client. */
  disconnect(kind, id) {
    this.clients.delete(`${kind}:${id}`)
    let changed = false
    for (const record of this.records.values()) {
      const hadWaiter = Boolean(this.hasWaiter(record, kind, id))
      this.removeWaiter(record, kind, id)
      if (hadWaiter) changed = true
      if (record.owner?.kind === kind && record.owner.ids.has(id)) {
        if (record.operations > 0) {
          for (const controller of [...record.operationControllers]) controller.abort()
        }
        record.owner.ids.delete(id)
        changed = true
        if (record.owner.ids.size === 0) {
          record.owner = null
          this.promote(record, 'disconnected')
        }
      }
      if (changed && record.owner) this.emit(record, 'disconnected')
    }
  }

  /** Expire clients that stopped heartbeating. */
  sweep(now = Date.now()) {
    const expired = []
    for (const client of this.clients.values()) {
      if (now - client.lastSeenAt > this.ttlMs) expired.push(client)
    }
    for (const client of expired) this.disconnect(client.kind, client.id)
    return expired.map(client => `${client.kind}:${client.id}`)
  }

  reset() {
    for (const record of this.records.values()) {
      for (const controller of record.operationControllers ?? []) controller.abort()
    }
    this.records.clear()
    this.clients.clear()
    this.listeners.clear()
  }
}
