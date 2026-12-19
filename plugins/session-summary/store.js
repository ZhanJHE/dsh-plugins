/**
 * Durable storage for session-summary records and handoff Markdown files.
 *
 * The cache is one JSON document containing an array of records. Every write
 * is serialized in this activation, written to a same-directory temp file and
 * committed with rename. A file that cannot be parsed is reported and left
 * untouched; it is never silently rebuilt.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { STATUS_BY_CODE } from '../../shared/http.js'

export const CACHE_VERSION = 1
export const CACHE_NAME = 'session-summaries.json'
export const HANDOFF_SUBDIR = 'handoffs'
export const MAX_RECORDS = 200
export const MAX_SESSION_ID = 512
export const MAX_HANDOFFS = 100
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/** A request/storage failure with a stable public code and message. */
export class SessionSummaryError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
    this.publicMessage = message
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

function handoffPrefix(sessionId) {
  return `${safeStem(sessionId)}-`
}

function snapshotFile(sessionId, dir, at) {
  const stamp = new Date(at).toISOString().replace(/[-:.]/gu, '')
  return join(dir, `${safeStem(sessionId)}-${stamp}-${randomUUID().slice(0, 8)}.md`)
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
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: CACHE_VERSION, records: [] }
    throw unreadable()
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw corrupt()
  }
  return parseCache(value)
}

export async function writeCache(file, records) {
  const dir = dirname(file)
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
  } catch {
    throw unwritable()
  }
  const payload = `${JSON.stringify({ version: CACHE_VERSION, records }, null, 2)}\n`
  const temp = join(dir, `${CACHE_NAME}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, payload, { encoding: 'utf8', mode: 0o600 })
    await rename(temp, file)
  } catch {
    try { await unlink(temp) } catch { /* the temp file may already be gone */ }
    throw unwritable()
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

async function writeAtomicDocument(file, markdown) {
  const temp = join(dirname(file), `${basename(file)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(temp, markdown, { encoding: 'utf8', mode: 0o600 })
    await rename(temp, file)
  } catch (error) {
    try { await unlink(temp) } catch { /* the temp file may already be gone */ }
    throw error
  }
}

/**
 * One serialized store. `get` re-reads the shared cache each time; `save` and
 * `writeHandoff` serialize through a promise chain. A save re-reads before it
 * writes, so an external edit is validated and never overwritten if corrupt.
 */
export function createSummaryStore({
  cacheFile = cacheFilePath(),
  handoffDir = handoffDirectory(),
  now = () => Date.now(),
  retentionMs = RETENTION_MS,
  maxRecords = MAX_RECORDS,
  maxHandoffs = MAX_HANDOFFS,
} = {}) {
  let chain = Promise.resolve()
  const serialize = (operation) => {
    const run = chain.then(operation, operation)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  async function removeHandoffFiles(sessionId) {
    const direct = new Set([basename(handoffFile(sessionId, handoffDir))])
    const prefix = handoffPrefix(sessionId)
    let names = []
    try {
      names = await readdir(handoffDir)
    } catch (error) {
      if (error?.code === 'ENOENT') return 0
      throw new SessionSummaryError(STATUS_BY_CODE.internal, 'handoff-delete-failed', '会话交接文件清理失败。')
    }
    let removed = 0
    for (const name of names) {
      if (!direct.has(name) && !(name.startsWith(prefix) && name.endsWith('.md'))) continue
      await unlink(join(handoffDir, name))
      removed += 1
    }
    return removed
  }

  async function cleanupHandoffs() {
    let names = []
    try {
      names = (await readdir(handoffDir)).filter(name => name.endsWith('.md'))
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    const entries = []
    for (const name of names) {
      try {
        const info = await stat(join(handoffDir, name))
        entries.push({ name, mtimeMs: info.mtimeMs })
      } catch { /* a concurrent cleanup may already have removed it */ }
    }
    entries.sort((left, right) => right.mtimeMs - left.mtimeMs)
    const cutoff = now() - retentionMs
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      if (index >= maxHandoffs || entry.mtimeMs < cutoff) {
        try { await unlink(join(handoffDir, entry.name)) } catch { /* best effort cleanup */ }
      }
    }
  }

  return {
    cacheFile,
    handoffDir,
    async get(sessionId) {
      const cache = await readCache(cacheFile)
      return cache.records.find(record => record.sessionId === sessionId) ?? null
    },
    save(record) {
      if (!validRecord(record)) {
        return Promise.reject(new SessionSummaryError(
          STATUS_BY_CODE.badRequest,
          'invalid-record',
          '会话摘要结构无效，未做任何写入。',
        ))
      }
      return serialize(async () => {
        const cache = await readCache(cacheFile)
        const cutoff = now() - retentionMs
        const records = cache.records.filter(item => item.sessionId !== record.sessionId
          && Date.parse(item.createdAt) >= cutoff)
        records.push(record)
        await writeCache(cacheFile, trimRecords(records, maxRecords))
        return record
      })
    },
    writeHandoff(sessionId, markdown) {
      return serialize(async () => {
        const file = handoffFile(sessionId, handoffDir)
        const snapshot = snapshotFile(sessionId, handoffDir, now())
        try {
          await writeAtomicDocument(snapshot, markdown)
          await writeAtomicDocument(file, markdown)
        } catch (error) {
          if (error instanceof SessionSummaryError) throw error
          throw new SessionSummaryError(STATUS_BY_CODE.internal, 'handoff-write-failed', '交接 Markdown 保存失败，请重试。')
        }
        await cleanupHandoffs()
        return file
      })
    },
    remove(sessionId) {
      return serialize(async () => {
        const cache = await readCache(cacheFile)
        const records = cache.records.filter(item => item.sessionId !== sessionId)
        const removedRecord = records.length !== cache.records.length
        if (removedRecord) await writeCache(cacheFile, records)
        const removedFiles = await removeHandoffFiles(sessionId)
        return { removedRecord, removedFiles }
      })
    },
    clearAll() {
      return serialize(async () => {
        const cache = await readCache(cacheFile)
        const removedRecords = cache.records.length
        await writeCache(cacheFile, [])
        let removedFiles = 0
        try {
          for (const name of await readdir(handoffDir)) {
            if (!name.endsWith('.md')) continue
            await unlink(join(handoffDir, name))
            removedFiles += 1
          }
        } catch (error) {
          if (error?.code !== 'ENOENT') {
            throw new SessionSummaryError(STATUS_BY_CODE.internal, 'handoff-delete-failed', '会话交接文件清理失败。')
          }
        }
        return { removedRecords, removedFiles }
      })
    },
  }
}
