/**
 * Durable request ledger and CLI event feed for remote-relay.
 *
 * The ledger stores only request metadata and delivery flags. Prompt text and
 * result summaries belong to the event feed, never to the ledger. Both files
 * live under `$DSH_HOME/ck-plugin-suite` and are written atomically under the
 * shared cross-process store lock.
 */
import { join } from 'node:path'
import { atomicWriteFile, jsonText, readJsonFile, withStoreLock } from '../../shared/file-store.js'

export const LEDGER_VERSION = 1
export const FEED_VERSION = 1
export const MAX_RELAY_RECORDS = 200
export const MAX_FEED_EVENTS = 200
export const TERMINAL_RETENTION_MS = 24 * 60 * 60 * 1000

export const LEDGER_FILE = 'remote-relay-requests.json'
export const FEED_FILE = 'remote-relay-feed.json'

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'rejected', 'unknown'])
const NON_TERMINAL_STATUSES = new Set(['queued', 'running'])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Whether one request status is terminal. */
export function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(status)
}

/**
 * Project one runtime or persisted request record onto the ledger fields.
 * Unknown fields, including any accidental result text, are dropped.
 */
export function normalizeRecord(value) {
  if (!isObject(value)) return null
  if (typeof value.requestId !== 'string' || value.requestId === '') return null
  const target = typeof value.targetSessionId === 'string'
    ? value.targetSessionId
    : typeof value.target === 'string' ? value.target : ''
  if (target === '') return null
  const status = TERMINAL_STATUSES.has(value.status)
    ? value.status
    : NON_TERMINAL_STATUSES.has(value.status) ? value.status : 'queued'
  const completed = value.completed === true || TERMINAL_STATUSES.has(status)
  const createdAt = finiteNumber(value.createdAt, 0)
  const completedAt = finiteNumber(value.completedAt, completed ? createdAt : 0)
  return {
    requestId: value.requestId,
    targetSessionId: target,
    title: typeof value.title === 'string' ? value.title : '',
    createdAt,
    status: completed && !TERMINAL_STATUSES.has(status) ? 'failed' : status,
    completed,
    admitted: value.admitted === true,
    observedByRelay: value.observedByRelay === true,
    notifiedCli: value.notifiedCli === true,
    notifiedRelay: value.notifiedRelay === true,
    ...(completed ? { completedAt } : {}),
    ...(typeof value.reason === 'string' && value.reason !== '' ? { reason: value.reason } : {}),
  }
}

/**
 * Drop terminal records older than the retention window and evict the oldest
 * terminal records until the table fits the 200-record cap. Active records are
 * never evicted; callers refuse new work when the table is full of them.
 */
export function pruneRecords(records, now = Date.now(), options = {}) {
  const retentionMs = Number.isFinite(options.retentionMs) ? options.retentionMs : TERMINAL_RETENTION_MS
  const max = Number.isSafeInteger(options.max) && options.max > 0 ? options.max : MAX_RELAY_RECORDS
  const kept = records.filter(record => {
    if (!record?.completed) return true
    const endedAt = finiteNumber(record.completedAt, finiteNumber(record.createdAt, 0))
    return now - endedAt <= retentionMs
  })
  while (kept.length > max) {
    let oldestIndex = -1
    let oldestAt = Infinity
    for (let index = 0; index < kept.length; index += 1) {
      const record = kept[index]
      if (!record?.completed) continue
      const endedAt = finiteNumber(record.completedAt, finiteNumber(record.createdAt, 0))
      if (endedAt < oldestAt) {
        oldestAt = endedAt
        oldestIndex = index
      }
    }
    if (oldestIndex < 0) break
    kept.splice(oldestIndex, 1)
  }
  return kept
}

/**
 * Compute one feed response for a client cursor.
 *
 * - Same epoch and an in-window cursor: only events after `after`.
 * - Changed epoch (including an empty client epoch): `reset:true` plus every
 *   retained event. The cursor in the response is informational; clients must
 *   deliver `events` before adopting it.
 * - Cursor older than the retained window: `gap:true` with `oldestEventId` and
 *   the lost id range in `lost`.
 *
 * A missing client epoch keeps the legacy same-epoch behavior; an absent
 * cursor is zero.
 */
export function feedHandshake(view, clientEpoch, rawAfter = 0) {
  const epoch = typeof view?.epoch === 'string' ? view.epoch : ''
  const cursor = Number.isSafeInteger(view?.cursor) && view.cursor >= 0 ? view.cursor : 0
  const events = Array.isArray(view?.events) ? view.events : []
  const after = Number.isSafeInteger(rawAfter) && rawAfter >= 0 ? rawAfter : 0
  const oldestEventId = events.length > 0 && Number.isSafeInteger(events[0]?.id)
    ? events[0].id
    : cursor + 1
  const epochChanged = typeof clientEpoch === 'string' && clientEpoch !== epoch
  const gap = after < oldestEventId - 1
  const ahead = after > cursor
  const reset = epochChanged || gap || ahead
  const lost = gap
    ? { from: after + 1, to: oldestEventId - 1, count: oldestEventId - 1 - after }
    : null
  return {
    epoch,
    cursor,
    oldestEventId,
    oldest: oldestEventId,
    reset,
    gap,
    ...(lost === null ? {} : { lost }),
    events: reset ? events.slice() : events.filter(event => Number.isInteger(event?.id) && event.id > after),
  }
}

function normalizeFeedEvent(value) {
  if (!isObject(value)) return null
  if (!Number.isSafeInteger(value.id) || value.id <= 0) return null
  return { ...value }
}

/**
 * Create the file-backed ledger/feed owner for one activation.
 * All writes are serialized; reads and writes use the shared store lock.
 */
export function createRelayStore({ dir, epoch, now = () => Date.now(), logger = console }) {
  const requestsFile = join(dir, LEDGER_FILE)
  const feedFile = join(dir, FEED_FILE)
  let chain = Promise.resolve()

  function enqueue(label, task) {
    const run = chain.then(task, task)
    chain = run.catch(error => {
      logger.error(`[remote-relay] ${label} failed:`, error?.message ?? error)
    })
    return run
  }

  async function readLocked(file, label) {
    return await withStoreLock(file, async () => {
      try {
        const { value } = await readJsonFile(file)
        return value
      } catch (error) {
        logger.error(`[remote-relay] ${label} is unreadable:`, error?.message ?? error)
        return undefined
      }
    })
  }

  async function load() {
    let ledgerValue
    try {
      ledgerValue = await readLocked(requestsFile, 'request ledger')
    } catch (error) {
      logger.error('[remote-relay] request ledger could not be locked:', error?.message ?? error)
      ledgerValue = undefined
    }
    let records = []
    if (isObject(ledgerValue) && ledgerValue.version === LEDGER_VERSION && Array.isArray(ledgerValue.records)) {
      const seen = new Set()
      for (const raw of ledgerValue.records) {
        const record = normalizeRecord(raw)
        if (record === null || seen.has(record.requestId)) continue
        seen.add(record.requestId)
        records.push(record)
      }
    } else if (ledgerValue !== undefined) {
      logger.error('[remote-relay] request ledger has an unsupported format.')
    }

    let feedValue
    try {
      feedValue = await readLocked(feedFile, 'event feed')
    } catch (error) {
      logger.error('[remote-relay] event feed could not be locked:', error?.message ?? error)
      feedValue = undefined
    }
    let events = []
    let cursor = 0
    if (isObject(feedValue) && feedValue.version === FEED_VERSION && Array.isArray(feedValue.events)) {
      const seenIds = new Set()
      for (const raw of feedValue.events) {
        const event = normalizeFeedEvent(raw)
        if (event === null || seenIds.has(event.id)) continue
        seenIds.add(event.id)
        events.push(event)
      }
      events.sort((left, right) => left.id - right.id)
      if (events.length > MAX_FEED_EVENTS) events = events.slice(-MAX_FEED_EVENTS)
      const storedCursor = Number.isSafeInteger(feedValue.cursor) && feedValue.cursor >= 0 ? feedValue.cursor : 0
      const largestId = events.length > 0 ? events.at(-1).id : 0
      cursor = Math.max(storedCursor, largestId)
    } else if (feedValue !== undefined) {
      logger.error('[remote-relay] event feed has an unsupported format.')
    }
    return { records: records.map(record => ({ ...record })), events, cursor }
  }

  function saveLedger(records) {
    return enqueue('ledger save', async () => {
      const snapshot = records.map(normalizeRecord).filter(Boolean)
      await withStoreLock(requestsFile, async () => {
        await atomicWriteFile(requestsFile, jsonText({ version: LEDGER_VERSION, records: snapshot }), { mode: 0o600 })
      })
    })
  }

  function saveFeed(events, cursor) {
    return enqueue('feed save', async () => {
      const snapshot = events.map(event => ({ ...event }))
      await withStoreLock(feedFile, async () => {
        await atomicWriteFile(feedFile, jsonText({
          version: FEED_VERSION, epoch, cursor, events: snapshot,
        }), { mode: 0o600 })
      })
    })
  }

  async function flush() {
    await chain
  }

  return { requestsFile, feedFile, now, load, saveLedger, saveFeed, flush }
}