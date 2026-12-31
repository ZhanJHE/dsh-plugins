/**
 * Durable storage for session-summary records and handoff Markdown files.
 *
 * Every operation that can touch the shared cache or the handoff directory
 * runs under one designated lock: the canonical path of `cacheFile`. The cache
 * document is updated with shared/file-store.js transactions; operations that
 * also write or delete handoff files hold the same lock across the whole
 * sequence. A single `save` is one optimistic transaction on the cache file
 * (read, validate, retention/limit mutation and atomic commit). Handoff
 * operations commit in this order: cache record (combined `saveHandoff` only),
 * new snapshot, latest file, then retention cleanup. A failed latest write
 * removes the just-created snapshot when possible and always reports failure;
 * a failure after the cache commit leaves the cache updated and is reported as
 * partial, never as success.
 *
 * Deletion only removes plugin-managed handoff Markdown names (safe session
 * stem + 10-hex hash, optionally followed by the timestamped snapshot suffix)
 * and never follows or deletes non-regular directory entries. Corrupt JSON,
 * unknown versions and unreadable paths are reported and left byte-identical.
 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readdir, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { STATUS_BY_CODE } from '../../shared/http.js'
import {
  StoreError,
  atomicWriteFile,
  fileFingerprint,
  jsonText,
  readJsonFile,
  readJsonSnapshot,
  updateJsonFile,
  withStoreLock,
} from '../../shared/file-store.js'

export const CACHE_VERSION = 1
export const CACHE_NAME = 'session-summaries.json'
export const HANDOFF_SUBDIR = 'handoffs'
export const MAX_RECORDS = 200
export const MAX_SESSION_ID = 512
export const MAX_HANDOFFS = 100
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/** A request/storage failure with a stable public code and message. */
export class SessionSummaryError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.name = 'SessionSummaryError'
    this.status = status
    this.code = code
    this.publicMessage = message
    if (details !== undefined) this.details = details
  }
}

const corrupt = () => new SessionSummaryError(
  STATUS_BY_CODE.internal,
  'store-corrupt',
  '会话摘要缓存无法解析，未做任何写入。修好或删除该文件后重试。',
)
const unreadable = () => new SessionSummaryError(
  STATUS_BY_CODE.internal,
  'store-unreadable',
  '会话摘要缓存无法读取，未做任何写入。',
)
const unwritable = () => new SessionSummaryError(
  STATUS_BY_CODE.internal,
  'store-write-failed',
  '会话摘要保存失败，请重试。',
)
const handoffWriteFailed = (message = '交接 Markdown 保存失败，请重试。', details) =>
  new SessionSummaryError(STATUS_BY_CODE.internal, 'handoff-write-failed', message, details)
const handoffDeleteFailed = (details) => new SessionSummaryError(
  STATUS_BY_CODE.internal,
  'handoff-delete-failed',
  '会话交接文件清理失败。',
  details,
)
const invalidRecord = () => new SessionSummaryError(
  STATUS_BY_CODE.badRequest,
  'invalid-record',
  '会话摘要结构无效，未做任何写入。',
)

function withStoreDiagnostics(mapped, error) {
  if (error instanceof StoreError) {
    mapped.storeCode = error.code
    if (error.details !== undefined) mapped.details = { ...(mapped.details ?? {}), ...error.details }
  }
  mapped.cause = error
  return mapped
}

/** Map a shared cache transaction failure onto the existing public codes. */
function mapCacheError(error) {
  if (error instanceof SessionSummaryError) return error
  if (!(error instanceof StoreError)) return error
  if (error.code === 'store-corrupt' || error.code === 'store-version-unsupported') {
    return withStoreDiagnostics(corrupt(), error)
  }
  if (error.code === 'store-unreadable') return withStoreDiagnostics(unreadable(), error)
  return withStoreDiagnostics(unwritable(), error)
}

function mapHandoffWriteError(error, message, details) {
  if (error instanceof SessionSummaryError) return error
  const mapped = handoffWriteFailed(message, details)
  if (error instanceof StoreError) return withStoreDiagnostics(mapped, error)
  mapped.cause = error
  return mapped
}

function mapHandoffDeleteError(error) {
  if (error instanceof SessionSummaryError) return error
  const mapped = handoffDeleteFailed()
  if (error instanceof StoreError) return withStoreDiagnostics(mapped, error)
  mapped.cause = error
  return mapped
}

export function cacheFilePath() {
  return join(dshHome(), 'ck-plugin-suite', CACHE_NAME)
}

export function handoffDirectory() {
  return join(dshHome(), 'ck-plugin-suite', HANDOFF_SUBDIR)
}

function safeStem(sessionId) {
  const stem = String(sessionId).replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 64) || 'session'
  const hash = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 10)
  return `${stem}-${hash}`
}

/** The path of a session's handoff file. The hash keeps distinct odd ids apart. */
export function handoffFile(sessionId, dir = handoffDirectory()) {
  return join(dir, `${safeStem(sessionId)}.md`)
}

function snapshotFile(sessionId, dir, at) {
  const stamp = new Date(at).toISOString().replace(/[-:.]/gu, '')
  return join(dir, `${safeStem(sessionId)}-${stamp}-${randomUUID().slice(0, 8)}.md`)
}

/** A handoff file name the plugin may have written (latest or snapshot). */
const MANAGED_HANDOFF_NAME = /^[A-Za-z0-9_-]{1,64}-[a-f0-9]{10}(?:-\d{8}T\d{9}Z-[a-f0-9]{8})?\.md$/u

function isManagedHandoffName(name) {
  return MANAGED_HANDOFF_NAME.test(name)
}

/** Exact names belonging to one session, including its timestamped snapshots. */
function sessionHandoffPattern(sessionId) {
  const stem = safeStem(sessionId)
  return new RegExp(`^${stem}(?:-\\d{8}T\\d{9}Z-[a-f0-9]{8})?\\.md$`, 'u')
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validRecord(record) {
  if (!isObject(record)) return false
  if (record.version !== CACHE_VERSION) return false
  if (typeof record.sessionId !== 'string' || record.sessionId.trim() === '') return false
  if (record.sessionId.length > MAX_SESSION_ID) return false
  if (typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))) return false
  if (record.title !== undefined && typeof record.title !== 'string') return false
  const summary = record.summary
  if (!isObject(summary)) return false
  for (const key of ['goal', 'recentReplies', 'tools', 'files', 'errors', 'unfinished']) {
    if (!Array.isArray(summary[key]) || summary[key].some(value => typeof value !== 'string')) return false
  }
  if (!isObject(summary.stats)) return false
  return true
}

/** Validate the whole cache document; throws store-corrupt on any doubt. */
export function parseCache(value) {
  if (!isObject(value) || value.version !== CACHE_VERSION || !Array.isArray(value.records)) throw corrupt()
  if (value.records.length > MAX_RECORDS) throw corrupt()
  const seen = new Set()
  const records = []
  for (const record of value.records) {
    if (!validRecord(record)) throw corrupt()
    if (seen.has(record.sessionId)) throw corrupt()
    seen.add(record.sessionId)
    records.push(record)
  }
  return { version: CACHE_VERSION, records }
}

export async function readCache(file) {
  try {
    const { value } = await readJsonFile(file, { validate: parseCache })
    return value ?? { version: CACHE_VERSION, records: [] }
  } catch (error) {
    throw mapCacheError(error)
  }
}

/** Locked low-level cache replacement kept for compatibility; stores use the methods below. */
export async function writeCache(file, records) {
  try {
    await updateJsonFile(file, () => parseCache({ version: CACHE_VERSION, records }), { validate: parseCache })
  } catch (error) {
    throw mapCacheError(error)
  }
}

/** Keep the newest records when the cache exceeds its bound. */
function trimRecords(records, maxRecords = MAX_RECORDS) {
  if (records.length <= maxRecords) return records
  return records
    .slice()
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .slice(0, maxRecords)
}

/**
 * One cross-process serialized store. `cacheFile` is the designated lock
 * target for the whole logical domain (cache plus `handoffDir`). Every writer
 * in a process or across processes therefore observes one total order.
 *
 * `lockOptions` is passed to shared/file-store.js; `hooks` and `unlinkFile`
 * are deterministic fault-injection seams for tests (the default unlink is the
 * real filesystem call). Production callers need none of them.
 */
export function createSummaryStore({
  cacheFile = cacheFilePath(),
  handoffDir = handoffDirectory(),
  now = () => Date.now(),
  retentionMs = RETENTION_MS,
  maxRecords = MAX_RECORDS,
  maxHandoffs = MAX_HANDOFFS,
  lockOptions = {},
  hooks,
  unlinkFile = unlink,
} = {}) {
  async function removeFile(path) {
    try {
      await unlinkFile(path)
      return true
    } catch (error) {
      if (error?.code === 'ENOENT') return false
      throw error
    }
  }

  function withDomainLock(operation) {
    return withStoreLock(cacheFile, operation, lockOptions)
  }

  async function readCacheSnapshot(lock) {
    try {
      await lock.assertHeld('read')
    } catch (error) {
      throw mapCacheError(error)
    }
    return readJsonSnapshot(cacheFile, { validate: parseCache })
  }

  async function writeCacheSnapshot(lock, snapshot, records) {
    return atomicWriteFile(cacheFile, jsonText({ version: CACHE_VERSION, records }), {
      expected: snapshot.fingerprint,
      lock,
      ...(hooks === undefined ? {} : { hooks }),
    })
  }

  function nextRecords(records, record) {
    const cutoff = now() - retentionMs
    const kept = records.filter(item => item.sessionId !== record.sessionId
      && Date.parse(item.createdAt) >= cutoff)
    kept.push(record)
    return trimRecords(kept, maxRecords)
  }

  async function managedEntries() {
    let names
    try {
      names = await readdir(handoffDir)
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
    const entries = []
    for (const name of names) {
      if (!isManagedHandoffName(name)) continue
      const path = join(handoffDir, name)
      try {
        const info = await lstat(path)
        if (!info.isFile()) continue
        entries.push({ name, path, mtimeMs: info.mtimeMs })
      } catch (error) {
        if (error?.code === 'ENOENT') continue
        throw error
      }
    }
    return entries
  }

  async function assertDeleteHeld(lock) {
    try {
      await lock.assertHeld('handoff-delete')
    } catch (error) {
      throw mapHandoffDeleteError(error)
    }
  }

  async function removeHandoffFiles(lock, sessionId) {
    await assertDeleteHeld(lock)
    let entries
    try {
      entries = await managedEntries()
    } catch {
      throw handoffDeleteFailed()
    }
    const pattern = sessionHandoffPattern(sessionId)
    let removed = 0
    let failed = false
    for (const entry of entries) {
      if (!pattern.test(entry.name)) continue
      await assertDeleteHeld(lock)
      try {
        if (await removeFile(entry.path)) removed += 1
      } catch {
        failed = true
      }
    }
    if (failed) throw handoffDeleteFailed({ removedFiles: removed })
    return removed
  }

  async function removeAllHandoffFiles(lock) {
    await assertDeleteHeld(lock)
    let entries
    try {
      entries = await managedEntries()
    } catch {
      throw handoffDeleteFailed()
    }
    let removed = 0
    let failed = false
    for (const entry of entries) {
      await assertDeleteHeld(lock)
      try {
        if (await removeFile(entry.path)) removed += 1
      } catch {
        failed = true
      }
    }
    if (failed) throw handoffDeleteFailed({ removedFiles: removed })
    return removed
  }

  async function cleanupHandoffs(lock, protectedNames = []) {
    await assertDeleteHeld(lock)
    let entries
    try {
      entries = await managedEntries()
    } catch {
      throw handoffDeleteFailed()
    }
    const protectedSet = new Set(protectedNames)
    entries.sort((left, right) => right.mtimeMs - left.mtimeMs)
    const cutoff = now() - retentionMs
    let removed = 0
    let failed = false
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      if (protectedSet.has(entry.name)) continue
      if (index >= maxHandoffs || entry.mtimeMs < cutoff) {
        await assertDeleteHeld(lock)
        try {
          if (await removeFile(entry.path)) removed += 1
        } catch {
          failed = true
        }
      }
    }
    if (failed) throw handoffDeleteFailed({ removedFiles: removed })
    return removed
  }

  /**
   * Write the snapshot, then the latest file, both under the domain lock and
   * with the latest's previously observed fingerprint. If the latest commit
   * fails before rename, the new snapshot is removed again (best effort); if
   * the latest was already renamed but the lock was lost, the error carries
   * `latestCommitted`/`committed` details and the snapshot is kept. Retention
   * cleanup runs last and its failure is reported as handoff-delete-failed.
   */
  async function writeHandoffFiles(lock, sessionId, markdown, {
    latestFingerprint,
    cacheCommitted = false,
  }) {
    const latest = handoffFile(sessionId, handoffDir)
    const snapshot = snapshotFile(sessionId, handoffDir, now())
    let stage = 'snapshot'
    let snapshotWritten = false
    try {
      await atomicWriteFile(snapshot, markdown, {
        lock,
        ...(hooks === undefined ? {} : { hooks }),
      })
      snapshotWritten = true
      stage = 'latest'
      await atomicWriteFile(latest, markdown, {
        expected: latestFingerprint,
        lock,
        ...(hooks === undefined ? {} : { hooks }),
      })
    } catch (error) {
      const latestCommitted = error instanceof StoreError && error.details?.committed === true
      let snapshotRemoved = !snapshotWritten
      let rollbackFailed = false
      if (snapshotWritten && !latestCommitted) {
        try {
          await removeFile(snapshot)
          snapshotRemoved = true
        } catch {
          rollbackFailed = true
        }
      }
      const cachePrefix = cacheCommitted ? '摘要记录已保存，但' : ''
      let message
      if (latestCommitted) {
        message = `${cachePrefix}最新交接文件可能已写入但结果未确认，请刷新后重试。`
      } else if (stage === 'latest' && rollbackFailed) {
        message = `${cachePrefix}最新交接文件保存失败，且新快照未能清理，请重试或清理旧快照。`
      } else if (stage === 'latest') {
        message = `${cachePrefix}最新交接文件保存失败，新快照已清理，请重试。`
      } else {
        message = `${cachePrefix}交接 Markdown 保存失败，请重试。`
      }
      throw mapHandoffWriteError(error, message, {
        stage,
        cacheCommitted,
        snapshotRemoved,
        rollbackFailed,
        latestCommitted,
        ...(error?.details === undefined ? {} : { storeDetails: error.details }),
      })
    }
    try {
      await cleanupHandoffs(lock, [basename(latest)])
    } catch (error) {
      throw mapHandoffDeleteError(error)
    }
    return latest
  }

  async function readLatestFingerprint(lock, sessionId, message) {
    try {
      await lock.assertHeld('read-handoff')
    } catch (error) {
      throw mapHandoffWriteError(error, message)
    }
    const latest = handoffFile(sessionId, handoffDir)
    try {
      return await fileFingerprint(latest)
    } catch (error) {
      throw mapHandoffWriteError(error, message)
    }
  }

  return {
    cacheFile,
    handoffDir,
    async get(sessionId) {
      try {
        const { value } = await readJsonFile(cacheFile, { validate: parseCache })
        if (value === undefined) return null
        return value.records.find(record => record.sessionId === sessionId) ?? null
      } catch (error) {
        throw mapCacheError(error)
      }
    },
    async save(record) {
      if (!validRecord(record)) throw invalidRecord()
      try {
        await updateJsonFile(cacheFile, tx => {
          const cache = tx.value ?? { version: CACHE_VERSION, records: [] }
          return { version: CACHE_VERSION, records: nextRecords(cache.records, record) }
        }, {
          validate: parseCache,
          lock: lockOptions,
          ...(hooks === undefined ? {} : { hooks }),
        })
        return record
      } catch (error) {
        throw mapCacheError(error)
      }
    },
    /**
     * Save the cache record and write the handoff files in one lock scope.
     * Order: cache commit, snapshot, latest, cleanup. A failure before the
     * latest rename removes the new snapshot; a handoff failure after the
     * cache commit is reported as a partial failure (cache remains updated).
     */
    async saveHandoff(record, markdown) {
      if (!validRecord(record)) throw invalidRecord()
      try {
        return await withDomainLock(async lock => {
          const snapshot = await readCacheSnapshot(lock)
          const cache = snapshot.value ?? { version: CACHE_VERSION, records: [] }
          const records = nextRecords(cache.records, record)
          const latestFingerprint = await readLatestFingerprint(
            lock,
            record.sessionId,
            '无法读取现有交接文件，未做任何写入，请重试。',
          )
          await writeCacheSnapshot(lock, snapshot, records)
          return await writeHandoffFiles(lock, record.sessionId, markdown, {
            latestFingerprint,
            cacheCommitted: true,
          })
        })
      } catch (error) {
        throw mapCacheError(error)
      }
    },
    async writeHandoff(sessionId, markdown) {
      try {
        return await withDomainLock(async lock => {
          const latestFingerprint = await readLatestFingerprint(
            lock,
            sessionId,
            '无法读取现有交接文件，未做任何写入，请重试。',
          )
          return await writeHandoffFiles(lock, sessionId, markdown, { latestFingerprint })
        })
      } catch (error) {
        throw mapHandoffWriteError(error, '交接 Markdown 保存失败，请重试。')
      }
    },
    async remove(sessionId) {
      try {
        return await withDomainLock(async lock => {
          const snapshot = await readCacheSnapshot(lock)
          const cache = snapshot.value ?? { version: CACHE_VERSION, records: [] }
          const records = cache.records.filter(item => item.sessionId !== sessionId)
          const removedRecord = records.length !== cache.records.length
          if (removedRecord) await writeCacheSnapshot(lock, snapshot, records)
          const removedFiles = await removeHandoffFiles(lock, sessionId)
          return { removedRecord, removedFiles }
        })
      } catch (error) {
        throw mapCacheError(error)
      }
    },
    async clearAll() {
      try {
        return await withDomainLock(async lock => {
          const snapshot = await readCacheSnapshot(lock)
          const cache = snapshot.value ?? { version: CACHE_VERSION, records: [] }
          const removedRecords = cache.records.length
          await writeCacheSnapshot(lock, snapshot, [])
          const removedFiles = await removeAllHandoffFiles(lock)
          return { removedRecords, removedFiles }
        })
      } catch (error) {
        throw mapCacheError(error)
      }
    },
    /** Apply the handoff retention/max limit under the same domain lock. */
    async cleanup() {
      try {
        return await withDomainLock(async lock => ({ removedFiles: await cleanupHandoffs(lock) }))
      } catch (error) {
        throw mapHandoffDeleteError(error)
      }
    },
  }
}
