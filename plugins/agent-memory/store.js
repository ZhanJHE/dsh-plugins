/**
 * Host-side authoritative memory store.
 *
 * The only durable memory is `$DSH_HOME/ck-plugin-suite/memory.json`, a
 * versioned JSON document. Every read-modify-write takes a per-file,
 * cross-process lock from shared/file-store.js, reads the file inside that
 * lock, verifies the in-memory snapshot still agrees with disk, writes the
 * previous valid file to `memory.json.bak`, and atomically replaces the file.
 *
 * Prompt injection reads only the committed in-memory snapshot. External
 * edits win a conflict (409) and are observed after `refresh()` / activation;
 * they are never overwritten by a stale snapshot. A corrupt or invalid file
 * disables injection and all writes until it is repaired or explicitly
 * restored from a verified backup.
 *
 * AGENTS.md is no longer a runtime dependency of this store. It is read only
 * by the idempotent one-time migration implemented here and by the offline
 * exporter in scripts/export-legacy-memory.mjs.
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { STATUS_BY_CODE } from '../../shared/http.js'
import {
  StoreError,
  STORE_STATUS,
  assertUnchanged,
  atomicWriteFile,
  fileFingerprint,
  jsonText,
  sameFingerprint,
  withStoreLock,
} from '../../shared/file-store.js'
import {
  MAX_ENTRIES,
  MAX_SECTION_BYTES,
  MAX_TEXT_CHARS,
  MEMORY_DIR_NAME,
  MEMORY_FILE_NAME,
  STORE_VERSION,
  cloneEntries,
  cloneEntry,
  isPlainObject,
  isValidMemoryDate,
  isValidMemoryId,
  memoryDateStamp,
  nextEntryId,
  normalizeMemoryText,
  nowDate,
  sameEntry,
} from './model.js'
import { LegacyBlockError, parseManagedBlock, removeManagedBlock } from './legacy.js'
import { memorySectionBytes, renderMemorySection } from './prompt.js'

export {
  MAX_ENTRIES,
  MAX_SECTION_BYTES,
  MAX_TEXT_CHARS,
  MEMORY_DIR_NAME,
  MEMORY_FILE_NAME,
  STORE_VERSION,
  normalizeMemoryText,
  nextEntryId,
}

/** A memory operation failure with a stable HTTP/tool code and public message. */
export class MemoryError extends StoreError {
  constructor(status, code, message, details = {}) {
    super(status, code, message)
    this.name = 'MemoryError'
    for (const [key, value] of Object.entries(details)) this[key] = value
  }
}

const EMPTY_RECORD = Object.freeze({
  version: STORE_VERSION,
  revision: 0,
  updatedAt: null,
  entries: Object.freeze([]),
})

export function memoryDirectory(home = dshHome()) {
  return join(home, MEMORY_DIR_NAME)
}

export function memoryFilePath(home = dshHome()) {
  return join(memoryDirectory(home), MEMORY_FILE_NAME)
}

export function memoryBackupFilePath(file = memoryFilePath()) {
  return `${file}.bak`
}

/** Legacy 0.7.x authority; touched only by migration and the exporter. */
export function legacyAgentsFilePath(home = dshHome()) {
  return join(home, 'AGENTS.md')
}

export function migrationBackupFilePath(home = dshHome()) {
  return join(memoryDirectory(home), 'memory-backup', 'AGENTS.pre-0.8.0.md')
}

function failure(reason, message) {
  return { ok: false, reason, message }
}

/**
 * Validate a parsed memory.json value. Returns a normalized record or a
 * reason. Unknown extra top-level metadata is ignored; the migration metadata
 * this store writes (`migratedFrom`, `migration`) is preserved.
 * @param {unknown} value
 */
export function validateMemoryRecord(value) {
  if (!isPlainObject(value)) return failure('not-object', '顶层必须是 JSON 对象。')
  if (value.version !== STORE_VERSION) return failure('unsupported-version', `未知的存储版本：${String(value.version)}。`)
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) {
    return failure('invalid-revision', 'revision 必须是非负整数。')
  }
  if (typeof value.updatedAt !== 'string' || Number.isNaN(Date.parse(value.updatedAt))) {
    return failure('invalid-updated-at', 'updatedAt 必须是可解析的 ISO 时间字符串。')
  }
  if (!Array.isArray(value.entries)) return failure('invalid-entries', 'entries 必须是数组。')
  if (value.entries.length > MAX_ENTRIES) {
    return failure('too-many-entries', `entries 超过 ${MAX_ENTRIES} 条上限。`)
  }
  const entries = []
  const seen = new Set()
  for (let index = 0; index < value.entries.length; index += 1) {
    const entry = value.entries[index]
    if (!isPlainObject(entry)) return failure('invalid-entry', `entries[${index}] 必须是对象。`)
    if (!isValidMemoryId(entry.id)) return failure('invalid-entry-id', `entries[${index}].id 不合法。`)
    if (seen.has(entry.id)) return failure('duplicate-id', `entries 中存在重复 id：${entry.id}。`)
    seen.add(entry.id)
    if (!isValidMemoryDate(entry.date)) return failure('invalid-entry-date', `entries[${index}].date 不合法。`)
    if (typeof entry.text !== 'string') return failure('invalid-entry-text', `entries[${index}].text 必须是字符串。`)
    const text = normalizeMemoryText(entry.text)
    if (text === undefined || text !== entry.text) {
      return failure('invalid-entry-text', `entries[${index}].text 必须是 1 到 ${MAX_TEXT_CHARS} 个字符的单行文本。`)
    }
    entries.push({ id: entry.id, date: entry.date, text })
  }
  const record = {
    version: STORE_VERSION,
    revision: value.revision,
    updatedAt: value.updatedAt,
    entries,
  }
  if (value.migratedFrom !== undefined) {
    if (typeof value.migratedFrom !== 'string') return failure('invalid-migrated-from', 'migratedFrom 必须是字符串。')
    record.migratedFrom = value.migratedFrom
  }
  if (value.migration !== undefined) {
    if (!isPlainObject(value.migration)) return failure('invalid-migration', 'migration 必须是对象。')
    record.migration = JSON.parse(JSON.stringify(value.migration))
  }
  return { ok: true, record }
}

/** Public usage numbers: the rendered section is measured in UTF-8 bytes. */
export function usageFrom(entries, maxSectionBytes = MAX_SECTION_BYTES) {
  const limit = Number.isSafeInteger(maxSectionBytes) && maxSectionBytes > 0 ? maxSectionBytes : MAX_SECTION_BYTES
  const sectionBytes = Array.isArray(entries) ? memorySectionBytes(entries) : 0
  const entryCount = Array.isArray(entries) ? entries.length : 0
  return {
    entryCount,
    maxEntries: MAX_ENTRIES,
    maxEntryChars: MAX_TEXT_CHARS,
    sectionBytes,
    maxSectionBytes: limit,
    overBudget: sectionBytes > limit,
  }
}

function requireId(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new MemoryError(STATUS_BY_CODE.badRequest, 'invalid-memory-id', '记忆 id 必须是非空字符串。')
  }
  return value.trim()
}

function requireText(value) {
  const text = normalizeMemoryText(value)
  if (text === undefined) {
    throw new MemoryError(
      STATUS_BY_CODE.badRequest,
      'invalid-memory-text',
      `记忆内容必须是 1 到 ${MAX_TEXT_CHARS} 个字符的文本。`,
    )
  }
  return text
}

function budgetError(usage) {
  return new MemoryError(
    STATUS_BY_CODE.badRequest,
    'memory-budget-exceeded',
    `长期记忆段落超出独立上限：上限 ${usage.maxSectionBytes} UTF-8 字节，写入后 ${usage.sectionBytes} 字节。请先删减或缩短旧记忆；删除和缩短始终允许。`,
    { usage },
  )
}

function conflictError(message, details = {}) {
  return new MemoryError(STORE_STATUS.conflict, 'store-conflict', message, details)
}

function writeFailedError(message = '存储写入失败，原文件未改动，请重试。') {
  return new MemoryError(STORE_STATUS.writeFailed, 'store-write-failed', message)
}

function corruptedError(file, disk) {
  const message = `记忆文件 ${file} 无法解析或字段不合法（${disk.reasonMessage ?? disk.reason}），未注入任何记忆，也未修改该文件。请修复文件，或从备份恢复。`
  return new MemoryError(STORE_STATUS.corrupt, 'store-corrupt', message, {
    path: file,
    reason: disk.reason,
    diagnostic: {
      code: 'store-corrupt',
      reason: disk.reason,
      path: file,
      message,
    },
  })
}

function migrationBlockedError(reason, path, detail) {
  const message = `旧版记忆迁移已阻塞（${detail}），未修改旧版受管文件，也未注入任何记忆。请手工修复或移除相关受管块后刷新。`
  return new MemoryError(STATUS_BY_CODE.conflict, 'memory-migration-blocked', message, {
    reason,
    diagnostic: { code: 'memory-migration-blocked', reason, path, message },
    blockedPath: path,
  })
}

function verificationFailedError(path) {
  const message = `迁移写出的记忆文件 ${path} 未能通过重新解析校验，未移除旧版 AGENTS.md 受管块，也未注入记忆。请检查文件或从备份恢复。`
  return new MemoryError(STORE_STATUS.corrupt, 'store-corrupt', message, {
    path,
    reason: 'migration-verification-failed',
    diagnostic: { code: 'store-corrupt', reason: 'migration-verification-failed', path, message },
  })
}

/**
 * Atomically replace `file` with raw bytes, preserving an explicit mode. This
 * is the binary/exact-permission counterpart used for legacy AGENTS.md
 * rewrites and the original-file backup; JSON commits use the shared helper.
 */
export async function atomicWriteBuffer(file, data, options = {}) {
  const target = resolve(file)
  const dir = dirname(target)
  const mode = Number.isInteger(options.mode) && options.mode > 0 ? options.mode : 0o600
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeFile(temp, data, { mode })
    try { await chmod(temp, mode & 0o777) } catch { /* Windows inherits profile ACLs. */ }
    let lastError
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await rename(temp, target)
        lastError = undefined
        break
      } catch (error) {
        lastError = error
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(error?.code) || attempt === 3) break
        await new Promise(done => setTimeout(done, 20 * (attempt + 1)))
      }
    }
    if (lastError !== undefined) throw lastError
  } catch {
    try { await unlink(temp) } catch { /* the temporary file may already be gone */ }
    throw writeFailedError()
  }
}

function fingerprintOf(raw, info) {
  return {
    exists: true,
    size: raw.length,
    mtimeMs: info.mtimeMs,
    sha256: createHash('sha256').update(raw).digest('hex'),
  }
}

function metadataOf(record) {
  const metadata = {}
  if (record?.migratedFrom !== undefined) metadata.migratedFrom = record.migratedFrom
  if (record?.migration !== undefined) metadata.migration = JSON.parse(JSON.stringify(record.migration))
  return metadata
}

function buildRecord({ revision, updatedAt, entries, metadata = {} }) {
  return {
    version: STORE_VERSION,
    revision,
    updatedAt,
    entries,
    ...metadata,
  }
}

function entriesEqual(left, right) {
  return left.length === right.length && left.every((entry, index) => sameEntry(entry, right[index]))
}

function legacyCovered(entries, legacyEntries) {
  return legacyEntries.every(legacy => entries.some(entry => entry.text === legacy.text))
}

/**
 * Merge a surviving legacy block into the authoritative entries without ever
 * modifying an existing entry. Same id + same text (or same text under any
 * id) is one memory. A changed text for an occupied id is kept under a fresh
 * id so a rollback-period edit is not silently lost.
 */
function mergeLegacyEntries(existingEntries, legacyEntries) {
  const entries = cloneEntries(existingEntries)
  const reserved = new Set(legacyEntries.map(entry => entry.id))
  let added = 0
  for (const legacy of legacyEntries) {
    const byId = entries.find(entry => entry.id === legacy.id)
    const sameText = entries.some(entry => entry.text === legacy.text)
    if (byId !== undefined) {
      if (byId.text === legacy.text || sameText) continue
      if (entries.length >= MAX_ENTRIES) return { tooMany: true, entries, added }
      const id = nextEntryId([...entries, ...[...reserved].map(reservedId => ({ id: reservedId }))])
      entries.push({ id, date: legacy.date, text: legacy.text })
      added += 1
      continue
    }
    if (sameText) continue
    if (entries.length >= MAX_ENTRIES) return { tooMany: true, entries, added }
    entries.push({ id: legacy.id, date: legacy.date, text: legacy.text })
    added += 1
  }
  return { tooMany: false, entries, added }
}

/**
 * Create one long-term memory store. Operations serialize inside this
 * instance and take shared/file-store.js's cross-process lock for each disk
 * transaction. `now` is injectable for deterministic tests.
 */
export function createMemoryStore(options = {}) {
  const clock = typeof options.now === 'function' ? options.now : () => new Date()
  const explicitHome = typeof options.home === 'string' && options.home.trim() !== '' ? resolve(options.home) : undefined
  const file = options.file !== undefined ? resolve(options.file) : memoryFilePath(explicitHome ?? dshHome())
  let home = explicitHome
  if (home === undefined && options.file !== undefined) {
    // An injected file path in tests/custom callers must not accidentally
    // consult the real $DSH_HOME/AGENTS.md for migration.
    const parent = dirname(file)
    home = basename(parent) === MEMORY_DIR_NAME ? dirname(parent) : parent
  }
  const legacyFile = options.legacyFile !== undefined ? resolve(options.legacyFile) : legacyAgentsFilePath(home ?? dshHome())
  const backupFile = options.backupFile !== undefined ? resolve(options.backupFile) : memoryBackupFilePath(file)
  const migrationBackupFile = options.migrationBackupFile !== undefined
    ? resolve(options.migrationBackupFile)
    : join(dirname(file), 'memory-backup', 'AGENTS.pre-0.8.0.md')
  const maxSectionBytes = Number.isSafeInteger(options.maxSectionBytes) && options.maxSectionBytes > 0
    ? options.maxSectionBytes
    : MAX_SECTION_BYTES
  const lockOptions = options.lockOptions ?? {
    staleMs: 30_000,
    retries: 12,
    minTimeoutMs: 20,
    maxTimeoutMs: 250,
  }

  let current = null
  let health = { state: 'uninitialized', error: null }
  let lastKnownRevision = 0
  let lastBackup = { exists: false, valid: false, record: null, rawText: null, reason: null }
  let initPromise = null
  let queue = Promise.resolve()

  function usageOf(entries) {
    return usageFrom(entries, maxSectionBytes)
  }

  function publicStateOf(record) {
    const entries = cloneEntries(record?.entries ?? [])
    return {
      revision: record?.revision ?? 0,
      updatedAt: record?.updatedAt ?? null,
      entries,
      usage: usageOf(entries),
    }
  }

  function publishCommitted(committed) {
    current = {
      record: committed.record,
      fingerprint: committed.fingerprint,
      exists: true,
      rawText: committed.rawText,
    }
    health = { state: 'ok', error: null }
    lastKnownRevision = Math.max(lastKnownRevision, committed.record.revision)
  }

  function setCorrupt(error) {
    current = null
    health = { state: 'corrupt', error }
  }

  function setBlocked(error) {
    current = null
    health = { state: 'blocked', error }
  }

  function enqueue(task) {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  async function readDisk() {
    let raw
    let info
    try {
      const result = await Promise.all([readFile(file), stat(file)])
      raw = result[0]
      info = result[1]
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return { status: 'missing', exists: false, raw: null, text: null, fingerprint: null, mode: 0o600 }
      }
      throw new MemoryError(STATUS_BY_CODE.internal, 'memory-file-unreadable', `无法读取记忆文件 ${file}，未做任何写入。`)
    }
    if (!info.isFile()) {
      throw new MemoryError(STATUS_BY_CODE.internal, 'memory-file-unreadable', `记忆路径 ${file} 不是文件，未做任何写入。`)
    }
    const text = raw.toString('utf8')
    const fingerprint = fingerprintOf(raw, info)
    const mode = info.mode & 0o777
    let value
    try {
      value = JSON.parse(text)
    } catch {
      return {
        status: 'corrupt', exists: true, raw, text, fingerprint, mode,
        reason: 'invalid-json', reasonMessage: '不是合法的 JSON', revisionHint: 0,
      }
    }
    const hint = isPlainObject(value) && Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0
    const checked = validateMemoryRecord(value)
    if (!checked.ok) {
      return {
        status: 'corrupt', exists: true, raw, text, fingerprint, mode,
        reason: checked.reason, reasonMessage: checked.message, revisionHint: hint,
      }
    }
    return { status: 'ok', exists: true, raw, text, fingerprint, mode, record: checked.record }
  }

  async function probeBackup() {
    let raw
    try {
      raw = await readFile(backupFile)
    } catch (error) {
      if (error?.code === 'ENOENT') return { exists: false, valid: false, record: null, rawText: null, reason: null }
      return { exists: true, valid: false, record: null, rawText: null, reason: 'unreadable' }
    }
    const text = raw.toString('utf8')
    let value
    try {
      value = JSON.parse(text)
    } catch {
      return { exists: true, valid: false, record: null, rawText: text, reason: 'invalid-json' }
    }
    const checked = validateMemoryRecord(value)
    if (!checked.ok) return { exists: true, valid: false, record: null, rawText: text, reason: checked.reason }
    return { exists: true, valid: true, record: checked.record, rawText: text, reason: null }
  }

  async function readLegacy() {
    try {
      const result = await Promise.all([readFile(legacyFile), stat(legacyFile)])
      const raw = result[0]
      const info = result[1]
      if (!info.isFile()) return { exists: false, unreadable: true, raw: null }
      return { exists: true, raw, fingerprint: fingerprintOf(raw, info), mode: info.mode & 0o777 }
    } catch (error) {
      if (error?.code === 'ENOENT') return { exists: false, raw: null, fingerprint: null, mode: 0o600 }
      return { exists: false, unreadable: true, raw: null }
    }
  }

  function diskRep(disk) {
    if (disk.status === 'missing') {
      return { exists: false, fingerprint: null, record: EMPTY_RECORD, rawText: null, mode: 0o600 }
    }
    return { exists: true, fingerprint: disk.fingerprint, record: disk.record, rawText: disk.text, mode: disk.mode }
  }

  async function readDiskForWrite() {
    const disk = await readDisk()
    if (disk.status !== 'corrupt') return disk
    lastKnownRevision = Math.max(lastKnownRevision, disk.revisionHint ?? 0)
    lastBackup = await probeBackup()
    const error = corruptedError(file, disk)
    setCorrupt(error)
    throw error
  }

  async function writeMigrationBackup(legacy, overwrite) {
    if (!overwrite) {
      try {
        await stat(migrationBackupFile)
        return
      } catch (error) {
        if (error?.code !== 'ENOENT') throw writeFailedError('无法检查旧版 AGENTS.md 的迁移备份位置。')
      }
    }
    await atomicWriteBuffer(migrationBackupFile, legacy.raw, { mode: legacy.mode || 0o600 })
  }

  async function removeLegacyBlock(legacy, parsed) {
    await assertUnchanged(legacyFile, legacy.fingerprint)
    const next = removeManagedBlock(legacy.raw, parsed)
    await atomicWriteBuffer(legacyFile, next, { mode: legacy.mode || 0o600 })
  }

  /**
   * Verify disk still matches `base`, preserve the previous valid document in
   * `.bak`, then atomically write `record`. The caller holds the store lock.
   */
  async function writeRecord(base, record) {
    try {
      await assertUnchanged(file, base.fingerprint)
    } catch (error) {
      if (error?.code === 'store-conflict') {
        throw conflictError('记忆文件在提交前被其他操作修改，未写入本次更改；请刷新后重试。', {
          reason: 'precommit',
          currentRevision: base.record?.revision,
        })
      }
      throw error
    }
    if (base.exists) {
      const previous = base.rawText ?? ''
      try {
        await atomicWriteFile(backupFile, previous, { mode: 0o600 })
        try { await chmod(backupFile, 0o600) } catch { /* Windows inherits profile ACLs. */ }
      } catch (error) {
        if (error instanceof StoreError) throw error
        throw writeFailedError('无法保留上一份可用记忆备份，未修改记忆文件。')
      }
      lastBackup = { exists: true, valid: true, record: base.record, rawText: previous, reason: null }
    }
    const text = jsonText(record)
    await atomicWriteFile(file, text, { mode: 0o600 })
    try { await chmod(file, 0o600) } catch { /* Windows inherits profile ACLs. */ }
    const fingerprint = await fileFingerprint(file)
    if (fingerprint === null) throw writeFailedError('记忆文件写入后无法确认，请刷新后重试。')
    return { record, fingerprint, exists: true, rawText: text }
  }

  async function performSync() {
    const disk = await readDisk()
    lastBackup = await probeBackup()

    if (disk.status === 'corrupt') {
      lastKnownRevision = Math.max(lastKnownRevision, disk.revisionHint ?? 0)
      setCorrupt(corruptedError(file, disk))
      return
    }

    const legacy = await readLegacy()
    if (legacy.unreadable) {
      setBlocked(migrationBlockedError('legacy-unreadable', legacyFile, '无法读取旧版受管文件。'))
      return
    }
    let parsed = { present: false, entries: [], raw: legacy.raw ?? Buffer.alloc(0) }
    if (legacy.exists) {
      try {
        parsed = parseManagedBlock(legacy.raw)
      } catch (error) {
        if (error instanceof LegacyBlockError) {
          setBlocked(migrationBlockedError(error.reason, legacyFile, error.message))
          return
        }
        throw error
      }
    }

    if (disk.status === 'missing') {
      if (!parsed.present) {
        current = { record: EMPTY_RECORD, fingerprint: null, exists: false, rawText: null }
        health = { state: 'ok', error: null }
        return
      }
      // First activation: backup AGENTS.md, write memory.json, re-parse the
      // written bytes and verify complete identity before touching AGENTS.md.
      try {
        await writeMigrationBackup(legacy, true)
      } catch (error) {
        throw error
      }
      const at = nowDate(clock()).toISOString()
      const record = buildRecord({
        revision: 1,
        updatedAt: at,
        entries: cloneEntries(parsed.entries),
        metadata: {
          migratedFrom: 'AGENTS.md',
          migration: { source: 'AGENTS.md', at, importedEntries: parsed.entries.length },
        },
      })
      const committed = await writeRecord(diskRep(disk), record)
      const fresh = await readDisk()
      if (fresh.status !== 'ok'
        || fresh.record.revision !== 1
        || fresh.record.migratedFrom !== 'AGENTS.md'
        || !entriesEqual(fresh.record.entries, parsed.entries)) {
        setCorrupt(verificationFailedError(file))
        return
      }
      publishCommitted({ ...committed, record: fresh.record, fingerprint: fresh.fingerprint, rawText: fresh.text })
      try {
        await removeLegacyBlock(legacy, parsed)
      } catch (error) {
        if (error?.code === 'store-conflict') {
          setBlocked(migrationBlockedError('legacy-changed', legacyFile, '旧版受管文件在迁移期间被其他操作修改。'))
          return
        }
        if (error instanceof StoreError) {
          setBlocked(migrationBlockedError('legacy-write-failed', legacyFile, '无法从旧版受管文件移除受管块。'))
          return
        }
        throw error
      }
      return
    }

    // A valid memory.json exists.
    lastKnownRevision = Math.max(lastKnownRevision, disk.record.revision)
    if (!parsed.present) {
      current = { record: disk.record, fingerprint: disk.fingerprint, exists: true, rawText: disk.text }
      health = { state: 'ok', error: null }
      return
    }

    // Both exist: crash between phases or a 0.7.x rollback wrote the block
    // again. Merge only entries not already present, then remove the block.
    const merged = mergeLegacyEntries(disk.record.entries, parsed.entries)
    if (merged.tooMany) {
      setBlocked(migrationBlockedError(
        'too-many-entries',
        legacyFile,
        `合并旧版受管块后会超过 ${MAX_ENTRIES} 条上限。`,
      ))
      return
    }
    const needMemoryWrite = merged.added > 0
      || disk.record.migratedFrom !== 'AGENTS.md'
      || !isPlainObject(disk.record.migration)
    let committed = { record: disk.record, fingerprint: disk.fingerprint, exists: true, rawText: disk.text }
    if (needMemoryWrite) {
      const at = nowDate(clock()).toISOString()
      const previousMigration = isPlainObject(disk.record.migration) ? disk.record.migration : {}
      const metadata = {
        ...metadataOf(disk.record),
        migratedFrom: 'AGENTS.md',
        migration: {
          ...previousMigration,
          source: 'AGENTS.md',
          at: previousMigration.at ?? at,
          lastMergedAt: at,
          mergedEntries: merged.added,
        },
      }
      const record = buildRecord({
        revision: disk.record.revision + 1,
        updatedAt: at,
        entries: merged.entries,
        metadata,
      })
      await writeRecord(diskRep(disk), record)
      const fresh = await readDisk()
      if (fresh.status !== 'ok'
        || fresh.record.revision !== record.revision
        || !entriesEqual(fresh.record.entries, record.entries)) {
        setCorrupt(verificationFailedError(file))
        return
      }
      committed = { record: fresh.record, fingerprint: fresh.fingerprint, exists: true, rawText: fresh.text }
    }
    if (!legacyCovered(committed.record.entries, parsed.entries)) {
      setCorrupt(verificationFailedError(file))
      return
    }
    try {
      await writeMigrationBackup(legacy, false)
    } catch (error) {
      if (error instanceof StoreError) {
        setBlocked(migrationBlockedError('legacy-backup-failed', legacyFile, '无法保留旧版受管文件的迁移前备份。'))
        return
      }
      throw error
    }
    try {
      await removeLegacyBlock(legacy, parsed)
    } catch (error) {
      if (error?.code === 'store-conflict') {
        setBlocked(migrationBlockedError('legacy-changed', legacyFile, '旧版受管文件在迁移期间被其他操作修改。'))
        return
      }
      if (error instanceof StoreError) {
        setBlocked(migrationBlockedError('legacy-write-failed', legacyFile, '无法从旧版受管文件移除受管块。'))
        return
      }
      throw error
    }
    current = committed
    health = { state: 'ok', error: null }
    lastKnownRevision = Math.max(lastKnownRevision, committed.record.revision)
  }

  function ready() {
    if (initPromise !== null) return initPromise
    initPromise = enqueue(() => withStoreLock(file, () => performSync(), lockOptions))
    initPromise = initPromise.catch(error => {
      initPromise = null
      throw error
    })
    return initPromise
  }

  async function refresh() {
    await ready()
    await enqueue(() => withStoreLock(file, () => performSync(), lockOptions))
    if (health.state !== 'ok') throw health.error
    return publicStateOf(current.record)
  }

  function assertHealthy() {
    if (health.state !== 'ok' || current === null) {
      throw health.error ?? new MemoryError(STORE_STATUS.corrupt, 'store-corrupt', '记忆存储尚未就绪。')
    }
  }

  async function runWrite(attempt) {
    await ready()
    assertHealthy()
    return enqueue(async () => {
      assertHealthy()
      let retried = false
      for (;;) {
        try {
          return await withStoreLock(file, () => attempt(), lockOptions)
        } catch (error) {
          if (!retried && error?.code === 'store-conflict' && error?.reason === 'precommit') {
            retried = true
            assertHealthy()
            continue
          }
          throw error
        }
      }
    })
  }

  function parseExpectedRevision(options) {
    if (options === undefined || options === null) return undefined
    let raw
    if (typeof options === 'number') raw = options
    else if (typeof options === 'object' && !Array.isArray(options)) raw = options.expectedRevision
    else throw new MemoryError(STATUS_BY_CODE.badRequest, 'invalid-expected-revision', 'expectedRevision 必须是非负整数。')
    if (raw === undefined || raw === null) return undefined
    if (!Number.isSafeInteger(raw) || raw < 0) {
      throw new MemoryError(STATUS_BY_CODE.badRequest, 'invalid-expected-revision', 'expectedRevision 必须是非负整数。')
    }
    return raw
  }

  function canRebaseAppend(snapshotRecord, diskRecord) {
    if (diskRecord.revision <= snapshotRecord.revision) return false
    if (diskRecord.entries.length <= snapshotRecord.entries.length) return false
    return snapshotRecord.entries.every((entry, index) => sameEntry(entry, diskRecord.entries[index]))
  }

  /**
   * Compare the committed snapshot, the just-read disk document and any
   * caller-pinned revision. `append` (save) may rebase onto a strictly newer
   * append-only document so concurrent cooperative saves all land; mutations
   * by id require the exact snapshot and conflict otherwise.
   */
  function resolveBase(rep, mode, expectedRevision) {
    if (expectedRevision !== undefined && rep.record.revision !== expectedRevision) {
      throw conflictError(`记忆版本不匹配（期望 ${expectedRevision}，当前 ${rep.record.revision}）。请刷新后重试。`, {
        reason: 'revision',
        currentRevision: rep.record.revision,
        expectedRevision,
      })
    }
    if (sameFingerprint(current.fingerprint, rep.fingerprint)) return rep
    if (mode === 'append' && canRebaseAppend(current.record, rep.record)) return rep
    throw conflictError(
      `记忆文件与当前内存快照不一致（磁盘版本 ${rep.record.revision}）。请刷新后重试；本次未写入。`,
      { reason: 'external', currentRevision: rep.record.revision },
    )
  }

  async function save(text, options) {
    const value = requireText(text)
    const expectedRevision = parseExpectedRevision(options)
    return runWrite(async () => {
      const disk = await readDiskForWrite()
      const rep = diskRep(disk)
      const base = resolveBase(rep, 'append', expectedRevision)
      const entries = cloneEntries(base.record.entries)
      if (entries.length >= MAX_ENTRIES) {
        throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-list-full', `最多保存 ${MAX_ENTRIES} 条记忆，请先合并或删除旧条目。`)
      }
      const date = nowDate(clock())
      const entry = { id: nextEntryId(entries), date: memoryDateStamp(date), text: value }
      const nextEntries = [...entries, entry]
      const usage = usageOf(nextEntries)
      if (usage.sectionBytes > maxSectionBytes) throw budgetError(usage)
      const record = buildRecord({
        revision: base.record.revision + 1,
        updatedAt: date.toISOString(),
        entries: nextEntries,
        metadata: metadataOf(base.record),
      })
      const committed = await writeRecord(base, record)
      publishCommitted(committed)
      return { ...publicStateOf(committed.record), entry: cloneEntry(entry) }
    })
  }

  async function update(id, text, options) {
    const entryId = requireId(id)
    const value = requireText(text)
    const expectedRevision = parseExpectedRevision(options)
    return runWrite(async () => {
      const disk = await readDiskForWrite()
      const rep = diskRep(disk)
      const base = resolveBase(rep, 'mutate', expectedRevision)
      const entries = cloneEntries(base.record.entries)
      const index = entries.findIndex(entry => entry.id === entryId)
      if (index < 0) {
        throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-not-found', `记忆 ${entryId} 不存在，刷新后重试。`)
      }
      const before = entries[index]
      const updated = { id: before.id, date: before.date, text: value }
      const nextEntries = entries.slice()
      nextEntries[index] = updated
      const usage = usageOf(nextEntries)
      const previousBytes = usageOf(entries).sectionBytes
      if (usage.sectionBytes > maxSectionBytes && usage.sectionBytes > previousBytes) throw budgetError(usage)
      const date = nowDate(clock())
      const record = buildRecord({
        revision: base.record.revision + 1,
        updatedAt: date.toISOString(),
        entries: nextEntries,
        metadata: metadataOf(base.record),
      })
      const committed = await writeRecord(base, record)
      publishCommitted(committed)
      return { ...publicStateOf(committed.record), entry: cloneEntry(updated) }
    })
  }

  async function forget(id, options) {
    const entryId = requireId(id)
    const expectedRevision = parseExpectedRevision(options)
    return runWrite(async () => {
      const disk = await readDiskForWrite()
      const rep = diskRep(disk)
      const base = resolveBase(rep, 'mutate', expectedRevision)
      const entries = cloneEntries(base.record.entries)
      const index = entries.findIndex(entry => entry.id === entryId)
      if (index < 0) {
        throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-not-found', `记忆 ${entryId} 不存在，刷新后重试。`)
      }
      const nextEntries = entries.filter((_, entryIndex) => entryIndex !== index)
      const date = nowDate(clock())
      const record = buildRecord({
        revision: base.record.revision + 1,
        updatedAt: date.toISOString(),
        entries: nextEntries,
        metadata: metadataOf(base.record),
      })
      const committed = await writeRecord(base, record)
      publishCommitted(committed)
      return { ...publicStateOf(committed.record), id: entryId }
    })
  }

  async function clear(options) {
    const expectedRevision = parseExpectedRevision(options)
    return runWrite(async () => {
      const disk = await readDiskForWrite()
      const rep = diskRep(disk)
      const base = resolveBase(rep, 'mutate', expectedRevision)
      if (base.record.entries.length === 0) {
        return { ...publicStateOf(base.record), cleared: false }
      }
      const date = nowDate(clock())
      const record = buildRecord({
        revision: base.record.revision + 1,
        updatedAt: date.toISOString(),
        entries: [],
        metadata: metadataOf(base.record),
      })
      const committed = await writeRecord(base, record)
      publishCommitted(committed)
      return { ...publicStateOf(committed.record), cleared: true }
    })
  }

  /**
   * Explicit recovery, allowed only while memory.json is unparseable and a
   * valid `.bak` exists. Never automatic: normal reads/writes never fall back.
   * The restored document receives a fresh revision above every known one.
   */
  async function restoreBackup() {
    await ready()
    return enqueue(async () =>
      withStoreLock(file, async () => {
        const disk = await readDisk()
        if (disk.status !== 'corrupt') {
          throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-not-corrupt', '当前记忆文件可正常解析，无需从备份恢复；未做任何写入。')
        }
        const backup = await probeBackup()
        lastBackup = backup
        if (!backup.exists) {
          throw new MemoryError(STATUS_BY_CODE.notFound, 'memory-no-backup', `没有找到可用的记忆备份 ${backupFile}，未做任何写入。`)
        }
        if (!backup.valid) {
          throw new MemoryError(STORE_STATUS.corrupt, 'memory-backup-corrupt', `记忆备份 ${backupFile} 无法解析或字段不合法，未做任何写入。`)
        }
        try {
          await assertUnchanged(file, disk.fingerprint)
        } catch (error) {
          if (error?.code === 'store-conflict') {
            throw conflictError('记忆文件在恢复前被其他操作修改，未做任何写入；请刷新后重试。', { reason: 'precommit' })
          }
          throw error
        }
        const floor = Math.max(backup.record.revision, lastKnownRevision, disk.revisionHint ?? 0)
        const revision = floor + 1
        const at = nowDate(clock()).toISOString()
        const record = buildRecord({
          revision,
          updatedAt: at,
          entries: cloneEntries(backup.record.entries),
          metadata: metadataOf(backup.record),
        })
        const text = jsonText(record)
        await atomicWriteFile(file, text, { mode: 0o600 })
        try { await chmod(file, 0o600) } catch { /* Windows inherits profile ACLs. */ }
        const fingerprint = await fileFingerprint(file)
        if (fingerprint === null) throw writeFailedError('恢复后的记忆文件无法确认，请刷新后重试。')
        publishCommitted({ record, fingerprint, exists: true, rawText: text })
        // A surviving legacy block may still need merge/removal (or may be
        // corrupt and therefore keep injection disabled). Reconcile under the
        // same lock before reporting success.
        await performSync()
        if (health.state !== 'ok') throw health.error
        return {
          ...publicStateOf(current.record),
          restored: true,
          fromBackupRevision: backup.record.revision,
        }
      }, lockOptions))
  }

  return {
    file,
    backupFile,
    legacyFile,
    migrationBackupFile,
    maxSectionBytes,
    /** Run the idempotent activation migration/load. Corrupt state resolves. */
    ready,
    /** Explicitly re-read memory.json from disk and publish the new snapshot. */
    refresh,
    /** Committed snapshot for prompt assembly (synchronous, empty when unhealthy). */
    snapshot() {
      if (health.state !== 'ok' || current === null || current.record === null) return null
      return {
        revision: current.record.revision,
        updatedAt: current.record.updatedAt,
        entries: cloneEntries(current.record.entries),
      }
    },
    /** Rendered prompt section body; empty when unhealthy or no entries. */
    sectionText() {
      if (health.state !== 'ok' || current === null || current.record === null) return ''
      return renderMemorySection(current.record.entries)
    },
    /** Safe synchronous diagnostics for the route/panel. */
    status() {
      return {
        state: health.state,
        path: file,
        backupPath: backupFile,
        legacyPath: legacyFile,
        migrationBackupPath: migrationBackupFile,
        revision: health.state === 'ok' && current !== null
          ? current.record.revision
          : (lastKnownRevision > 0 ? lastKnownRevision : null),
        backupAvailable: lastBackup.valid === true,
        backupRevision: lastBackup.valid ? lastBackup.record.revision : null,
        diagnostic: health.error?.diagnostic ?? null,
        blockedPath: health.error?.blockedPath ?? null,
      }
    },
    async list() {
      await ready()
      assertHealthy()
      return publicStateOf(current.record)
    },
    save,
    update,
    forget,
    clear,
    restoreBackup,
  }
}
