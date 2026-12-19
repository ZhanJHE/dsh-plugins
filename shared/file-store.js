/**
 * Host-only helpers for small JSON and text stores shared by multiple plugin
 * activations or processes.
 *
 * Locking is cooperative: writers must use `withStoreLock` for the whole
 * read-modify-write. `fileFingerprint` additionally detects non-cooperative
 * edits before a commit. Temporary files stay beside the destination so rename
 * is atomic on the same volume.
 */
import lockfile from 'proper-lockfile'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

export const STORE_STATUS = Object.freeze({
  conflict: 409,
  locked: 423,
  corrupt: 500,
  writeFailed: 500,
})

export class StoreError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'StoreError'
    this.status = status
    this.code = code
    this.publicMessage = message
  }
}

export function storeError(status, code, message) {
  return new StoreError(status, code, message)
}

function isLockedError(error) {
  return error?.code === 'ELOCKED'
}

/**
 * Run one read-modify-write while holding the target path's lock.
 * The target does not need to exist yet. The lock is released on both success
 * and failure; a failed release is reported only when the operation itself
 * succeeded.
 * @template T
 * @param {string} file destination path (resolved before locking)
 * @param {() => Promise<T>} operation
 * @param {{staleMs?: number, updateMs?: number, retries?: number, minTimeoutMs?: number, maxTimeoutMs?: number}} [options]
 * @returns {Promise<T>}
 */
export async function withStoreLock(file, operation, options = {}) {
  const target = resolve(file)
  try {
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  } catch {
    throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '无法创建存储目录。')
  }
  const staleMs = Math.max(5_000, Number(options.staleMs) || 30_000)
  const retries = Number.isInteger(options.retries) && options.retries >= 0 ? options.retries : 8
  let compromised = null
  let release
  try {
    release = await lockfile.lock(target, {
      realpath: false,
      lockfilePath: `${target}.lock`,
      stale: staleMs,
      update: Math.min(staleMs / 2, Math.max(1_000, Number(options.updateMs) || 1_000)),
      retries: {
        retries,
        factor: 1.5,
        minTimeout: Number(options.minTimeoutMs) || 25,
        maxTimeout: Number(options.maxTimeoutMs) || 500,
      },
      onCompromised(error) {
        compromised = error
      },
    })
  } catch (error) {
    if (isLockedError(error)) {
      throw storeError(STORE_STATUS.locked, 'store-locked', '该存储正由另一个操作写入，请稍后重试。')
    }
    throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '无法取得存储写入锁。')
  }

  let result
  let failure
  try {
    result = await operation()
  } catch (error) {
    failure = error
  }
  try {
    await release()
  } catch {
    if (failure === undefined) {
      failure = storeError(STORE_STATUS.writeFailed, 'store-lock-release-failed', '存储写入锁释放失败，请重试。')
    }
  }
  if (failure !== undefined) throw failure
  if (compromised !== null) {
    throw storeError(STORE_STATUS.writeFailed, 'store-lock-lost', '存储写入期间锁已失效，结果未确认，请刷新后重试。')
  }
  return result
}

/**
 * Read the current bytes and mode of a file. A missing file is represented by
 * `text: null`; other read failures are reported without leaking the OS error.
 * @param {string} file
 * @returns {Promise<{text: string | null, mode: number}>}
 */
export async function readTextFile(file) {
  try {
    const [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)])
    return { text, mode: info.mode & 0o777 }
  } catch (error) {
    if (error?.code === 'ENOENT') return { text: null, mode: 0o600 }
    throw storeError(STORE_STATUS.writeFailed, 'store-unreadable', '无法读取该存储文件。')
  }
}

/**
 * Parse JSON from an already locked file. Missing files return `undefined`.
 * @param {string} file
 * @returns {Promise<{value: unknown, text: string | null, mode: number}>}
 */
export async function readJsonFile(file) {
  const { text, mode } = await readTextFile(file)
  if (text === null) return { value: undefined, text: null, mode }
  try {
    return { value: JSON.parse(text), text, mode }
  } catch {
    throw storeError(STORE_STATUS.corrupt, 'store-corrupt', '存储文件无法解析，未做任何写入。')
  }
}

/**
 * Compute a stable fingerprint of the complete file. Used for optimistic
 * checks after an unlocked read and immediately before an atomic replace.
 * @param {string} file
 * @returns {Promise<{exists: boolean, size: number, mtimeMs: number, sha256: string} | null>}
 */
export async function fileFingerprint(file) {
  try {
    const [bytes, info] = await Promise.all([readFile(file), stat(file)])
    return {
      exists: true,
      size: info.size,
      mtimeMs: info.mtimeMs,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw storeError(STORE_STATUS.writeFailed, 'store-unreadable', '无法读取该存储文件。')
  }
}

/** Whether two fingerprints prove the same observed file state. */
export function sameFingerprint(left, right) {
  if (left === null || right === null) return left === right
  return left.size === right.size && left.sha256 === right.sha256
    && (left.mtimeMs === right.mtimeMs || left.sha256 === right.sha256)
}

/**
 * Throw a stable conflict when the file no longer matches an observation made
 * earlier in the same operation.
 * @param {string} file
 * @param {Awaited<ReturnType<typeof fileFingerprint>>} expected
 */
export async function assertUnchanged(file, expected) {
  const current = await fileFingerprint(file)
  if (!sameFingerprint(expected, current)) {
    throw storeError(STORE_STATUS.conflict, 'store-conflict', '文件已被其他操作修改，请刷新后重试。')
  }
}

function retryableRename(error) {
  return error?.code === 'EBUSY' || error?.code === 'EPERM' || error?.code === 'EACCES'
}

/**
 * Replace one file through a random same-directory temporary and rename.
 * The caller must hold `withStoreLock` when concurrent writers exist.
 * @param {string} file
 * @param {string} text
 * @param {{mode?: number}} [options]
 */
export async function atomicWriteFile(file, text, options = {}) {
  const target = resolve(file)
  const dir = dirname(target)
  let mode = options.mode
  if (!Number.isInteger(mode)) {
    try {
      mode = (await stat(target)).mode & 0o777
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '无法读取该文件权限，未做任何写入。')
      }
      mode = 0o600
    }
  }
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeFile(temp, text, { encoding: 'utf8', mode })
    let lastError
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await rename(temp, target)
        lastError = undefined
        break
      } catch (error) {
        lastError = error
        if (!retryableRename(error) || attempt === 3) break
        await new Promise(done => setTimeout(done, 20 * (attempt + 1)))
      }
    }
    if (lastError !== undefined) throw lastError
  } catch {
    try { await unlink(temp) } catch { /* the temp file may not exist */ }
    throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '存储写入失败，原文件未改动，请重试。')
  }
}

/** Serialize one JSON document with a trailing newline. */
export function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}
