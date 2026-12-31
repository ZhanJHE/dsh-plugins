/**
 * Host-only helpers for small JSON and text stores shared by multiple plugin
 * activations or processes.
 *
 * Locking and path identity
 * -------------------------
 * `withStoreLock`, `updateJsonFile`, `atomicWriteFile`, `readJsonFile` and the
 * fingerprint helpers all canonicalize the target first (`canonicalStorePath`).
 * The canonical path is the real path of the target when it exists; for a
 * missing target it is the real path of the nearest existing ancestor plus the
 * remaining components. Relative paths, `.`/`..`, directory symlinks/junctions
 * and file symlinks therefore resolve to the same canonical path and the same
 * `${canonical}.lock` directory. Symlinks are followed (a write replaces the
 * real target, not the link). Hard links cannot be detected by path and remain
 * separate locks. Paths are not case-folded: on a case-insensitive filesystem
 * the OS resolves case variants of the lock directory to the same object, while
 * on a case-sensitive filesystem distinct casings are distinct files and get
 * distinct locks. A break/rename of the target itself while a transaction is
 * running can change what a later canonicalization resolves to; commits also
 * compare content fingerprints so such edits surface as conflicts.
 *
 * Transaction model
 * -----------------
 * `updateJsonFile` is the preferred entry point for one-file read-validate-
 * mutate-commit transactions: read, mutation, pre-commit fingerprint checks and
 * the final rename all run inside one cooperative cross-process lock. The
 * callback must stay short. Do not perform long DSH/model/network calls while
 * holding a lock; prepare such data before acquiring it, then commit the
 * resulting decision. For multi-file transactions use one designated lock
 * target for the whole logical domain and acquire multiple locks, when
 * unavoidable, in canonical-path lexicographic order. Re-acquiring a lock
 * already held by the current async call chain throws `store-reentrant-lock`
 * instead of deadlocking. Lock ordering is the caller's responsibility.
 *
 * Failure model
 * -------------
 * A missing file is a normal state (`undefined`/`null`), but unreadable files,
 * invalid JSON and unsupported versions never cause a write or a reset: they
 * throw before the mutation callback runs. Recovery from a backup is a
 * separate, explicit call (`restoreJsonBackup`) that requires the fingerprint
 * observed on the damaged target and a validator for the backup.
 * `atomicWriteFile` writes a random same-directory temporary and renames it
 * over the destination. A failed write or rename keeps the previously
 * confirmed target bytes and removes its temporary. Mode 0600/0700 is passed
 * to the OS; on Windows it does not provide the same ACL semantics as POSIX.
 *
 * What a cooperative lock can and cannot do
 * -----------------------------------------
 * Writers that use this module are serialized by the lock. A non-cooperative
 * editor that writes the file directly is detected by content fingerprint
 * (SHA-256 + size) at the start, after mutation, after the temporary is ready
 * and immediately before rename; a mismatch throws `store-conflict` and never
 * overwrites that change. The last check and the rename are separate OS calls,
 * so an external writer can still write in that final window and then lose its
 * bytes to our rename. Windows and POSIX offer no portable atomic
 * compare-and-swap for files. This residual TOCTOU window cannot be removed by
 * a normal rename; callers must treat a conflict as "refresh and retry" and
 * must not claim absolute atomicity for uncooperative writers.
 *
 * The lock context passed to the operation exposes `held`, `lost`, `expired`,
 * `compromised`, `released`, `aborted`, `signal`, `check()`, `assertHeld()`
 * and `diagnostics()`. Commit points (before writing the temporary, before
 * rename, after rename, and at the end of the lock scope) check it. A lock that
 * disappeared, was replaced, went stale or was aborted refuses the rename.
 * Content churn after the last check is the documented residual boundary.
 */
import lockfile from 'proper-lockfile'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

export const STORE_STATUS = Object.freeze({
  conflict: 409,
  locked: 423,
  corrupt: 500,
  writeFailed: 500,
  unsupportedVersion: 500,
  aborted: 499,
  reentrant: 500,
  restoreRefused: 409,
})

export class StoreError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.name = 'StoreError'
    this.status = status
    this.code = code
    this.publicMessage = message
    if (details !== undefined) this.details = details
  }
}

export function storeError(status, code, message, details) {
  return new StoreError(status, code, message, details)
}

function isLockedError(error) {
  if (error?.code === 'ELOCKED') return true
  // On Windows, mkdir/rmdir of the lock directory can briefly return EPERM,
  // EACCES or EBUSY while another process is releasing or probing it. Treat
  // these as contention and retry within the configured lock budget.
  return process.platform === 'win32'
    && (error?.code === 'EPERM' || error?.code === 'EACCES' || error?.code === 'EBUSY')
}

function conflictError(message = '文件已被其他操作修改，请刷新后重试。', details) {
  return storeError(STORE_STATUS.conflict, 'store-conflict', message, details)
}

function lockLostError(reason = 'lost', phase = 'commit', committed) {
  return storeError(STORE_STATUS.writeFailed, 'store-lock-lost', '存储写入期间锁已失效，结果未确认，请刷新后重试。', {
    reason,
    phase,
    ...(committed === undefined ? {} : { committed }),
  })
}

function abortedError(phase) {
  return storeError(STORE_STATUS.aborted, 'store-aborted', '存储操作已取消，未做任何写入。', { phase })
}

/** Resolve the canonical path used for locking and I/O. Never creates files. */
export async function canonicalStorePath(file) {
  if (typeof file !== 'string' || file.trim() === '') {
    throw storeError(STORE_STATUS.writeFailed, 'store-invalid-path', '存储路径必须是有效路径。')
  }
  let absolute = resolve(file)
  const missing = []
  for (;;) {
    try {
      const actual = await realpath(absolute)
      return missing.length === 0 ? actual : join(actual, ...missing.reverse())
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw storeError(STORE_STATUS.writeFailed, 'store-invalid-path', '无法解析存储路径。')
      }
      const parent = dirname(absolute)
      if (parent === absolute) {
        throw storeError(STORE_STATUS.writeFailed, 'store-invalid-path', '无法解析存储路径。')
      }
      missing.push(basename(absolute))
      absolute = parent
    }
  }
}

function fingerprintOfBytes(bytes, info) {
  return {
    exists: true,
    size: bytes.length,
    mtimeMs: info.mtimeMs,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

/**
 * Read the content and metadata from one open handle so the fingerprint is
 * computed from exactly the bytes observed. A missing target is not an error.
 */
async function readSnapshot(target) {
  let handle
  try {
    handle = await open(target, 'r')
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, text: null, mode: 0o600, fingerprint: null }
    throw storeError(STORE_STATUS.writeFailed, 'store-unreadable', '无法读取该存储文件。')
  }
  try {
    const info = await handle.stat()
    if (!info.isFile()) {
      throw storeError(STORE_STATUS.writeFailed, 'store-unreadable', '无法读取该存储文件。')
    }
    const bytes = await handle.readFile()
    return {
      exists: true,
      text: bytes.toString('utf8'),
      mode: info.mode & 0o777,
      fingerprint: fingerprintOfBytes(bytes, info),
    }
  } catch (error) {
    if (error instanceof StoreError) throw error
    throw storeError(STORE_STATUS.writeFailed, 'store-unreadable', '无法读取该存储文件。')
  } finally {
    try { await handle.close() } catch { /* the read result is already decided */ }
  }
}

function parseJsonDocument(text, options = {}) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw storeError(STORE_STATUS.corrupt, 'store-corrupt', '存储文件无法解析，未做任何写入。')
  }
  if (options.version !== undefined) {
    const field = options.versionField ?? 'version'
    const actual = value !== null && typeof value === 'object' ? value[field] : undefined
    if (actual !== options.version) {
      throw storeError(STORE_STATUS.unsupportedVersion, 'store-version-unsupported', '存储文件版本不受支持，未做任何写入。', {
        expectedVersion: options.version,
        actualVersion: actual,
      })
    }
  }
  if (typeof options.validate === 'function') {
    const validated = options.validate(value)
    if (validated !== undefined) value = validated
  }
  return value
}

/** One async-call-tree-local map of canonical path -> held lock context. */
const heldLocks = new AsyncLocalStorage()

function lockContextFor(target) {
  return heldLocks.getStore()?.get(target) ?? null
}

/**
 * Resolve the lock context that guards a write. Without an explicit context
 * the context held for the same canonical target (AsyncLocalStorage) applies.
 * A multi-file transaction may pass the context of its designated lock so a
 * write to another managed file still checks that lock at commit points. The
 * explicit context must be the one currently held by this async call chain.
 */
function resolveLockContext(target, explicit) {
  if (explicit === undefined || explicit === null) return lockContextFor(target)
  if (typeof explicit !== 'object' || typeof explicit.assertHeld !== 'function' || typeof explicit.file !== 'string') {
    throw new TypeError('lock 必须是 withStoreLock 提供的锁上下文。')
  }
  const active = heldLocks.getStore()?.get(explicit.file)
  if (active !== explicit) {
    throw storeError(STORE_STATUS.writeFailed, 'store-lock-lost', '传入的存储锁上下文不在当前调用链的持锁范围内。', {
      reason: 'not-held',
      phase: 'attach',
    })
  }
  return explicit
}

function normalizeLockOptions(options = {}) {
  const staleMs = Math.max(5_000, Number(options.staleMs) || 30_000)
  const updateMs = Math.min(staleMs / 2, Math.max(1_000, Number(options.updateMs) || 1_000))
  const minTimeoutMs = Number(options.minTimeoutMs) > 0 ? Number(options.minTimeoutMs) : 25
  const maxTimeoutMs = Math.max(minTimeoutMs, Number(options.maxTimeoutMs) > 0 ? Number(options.maxTimeoutMs) : 500)
  const rawTimeout = options.timeoutMs
  const timeoutMs = rawTimeout === undefined || rawTimeout === null || rawTimeout === ''
    ? null
    : (Number.isFinite(Number(rawTimeout)) && Number(rawTimeout) >= 0 ? Number(rawTimeout) : null)
  const retriesSpecified = Number.isInteger(options.retries) && options.retries >= 0
  const retries = retriesSpecified ? options.retries : (timeoutMs === null ? 8 : 1_000_000)
  const signal = options.signal && typeof options.signal.aborted === 'boolean' ? options.signal : undefined
  return { staleMs, updateMs, minTimeoutMs, maxTimeoutMs, timeoutMs, retries, signal }
}

function abortableDelay(ms, signal, makeError) {
  if (ms <= 0) return signal?.aborted ? Promise.reject(makeError()) : Promise.resolve()
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(makeError())
      return
    }
    let timer
    const onAbort = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      rejectPromise(makeError())
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function lockIdentity(lockfilePath) {
  const info = await stat(lockfilePath)
  if (!info.isDirectory()) {
    throw Object.assign(new Error('lock path is not a directory'), { code: 'ELOCKINVALID' })
  }
  return { dev: info.dev, ino: info.ino, birthtimeMs: info.birthtimeMs, mtimeMs: info.mtimeMs }
}

function sameLockIdentity(expected, info) {
  if (!info.isDirectory()) return false
  if (expected.ino !== 0 && expected.ino !== undefined && info.ino !== expected.ino) return false
  if (expected.dev !== undefined && info.dev !== expected.dev) return false
  if (expected.birthtimeMs > 0 && info.birthtimeMs > 0 && info.birthtimeMs !== expected.birthtimeMs) return false
  return true
}

/**
 * Run one read-modify-write while holding the canonical target path's lock.
 * The target does not need to exist yet. The operation receives a lock context
 * (see the file header). The lock is released on success and failure; a lock
 * that was lost, replaced, expired or aborted is reported instead of a result.
 *
 * Options: staleMs, updateMs, retries, minTimeoutMs, maxTimeoutMs (existing
 * retry semantics), timeoutMs (total wait budget; when given without `retries`
 * the operation waits until the budget is spent), and signal (AbortSignal;
 * cancels waiting and marks the held context aborted).
 * @template T
 * @param {string} file destination path (canonicalized before locking)
 * @param {(lock: object) => Promise<T>} operation
 * @param {{staleMs?: number, updateMs?: number, retries?: number, minTimeoutMs?: number, maxTimeoutMs?: number, timeoutMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<T>}
 */
export async function withStoreLock(file, operation, options = {}) {
  if (typeof operation !== 'function') throw new TypeError('operation 必须是函数。')
  const target = await canonicalStorePath(file)
  const parentScope = heldLocks.getStore()
  if (parentScope?.has(target)) {
    throw storeError(STORE_STATUS.reentrant, 'store-reentrant-lock', '同一存储锁已在当前调用链中持有；请复用外层锁，不要嵌套获取。', { file: target })
  }
  const config = normalizeLockOptions(options)
  const signal = config.signal
  const clock = () => Date.now()
  if (signal?.aborted) throw abortedError('acquire')
  try {
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  } catch {
    throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '无法创建存储目录。')
  }
  const lockfilePath = `${target}.lock`
  const startedAt = clock()
  const deadline = config.timeoutMs === null ? null : startedAt + config.timeoutMs
  const state = {
    compromised: null,
    lost: false,
    lostReason: null,
    lostError: null,
    expired: false,
    externalAborted: false,
    released: false,
    releaseFailed: false,
  }
  const abortController = new AbortController()
  function markLost(reason, cause) {
    if (state.lost) return
    state.lost = true
    state.lostReason = reason
    state.lostError = cause ?? null
    if (!abortController.signal.aborted) abortController.abort(lockLostError(reason, 'operation'))
  }

  let release
  let attempts = 0
  let delayMs = config.minTimeoutMs
  for (;;) {
    if (signal?.aborted) throw abortedError('acquire')
    attempts += 1
    try {
      release = await lockfile.lock(target, {
        realpath: false,
        lockfilePath,
        stale: config.staleMs,
        update: config.updateMs,
        retries: 0,
        onCompromised(error) {
          state.compromised = error
          markLost('compromised', error)
        },
      })
      break
    } catch (error) {
      if (!isLockedError(error)) {
        throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '无法取得存储写入锁。', {
          phase: 'acquire',
          attempts,
          waitedMs: clock() - startedAt,
          causeCode: error?.code,
        })
      }
      const waitedMs = clock() - startedAt
      const remaining = deadline === null ? null : deadline - clock()
      const retriesLeft = attempts <= config.retries
      if (!retriesLeft || (remaining !== null && remaining <= 0)) {
        throw storeError(STORE_STATUS.locked, 'store-locked', '该存储正由另一个操作写入，请稍后重试。', {
          reason: remaining !== null && remaining <= 0 ? 'timeout' : 'busy',
          attempts,
          waitedMs,
          timeoutMs: config.timeoutMs,
        })
      }
      const waitMs = remaining === null ? delayMs : Math.max(1, Math.min(delayMs, remaining))
      await abortableDelay(waitMs, signal, () => abortedError('acquire'))
      delayMs = Math.min(config.maxTimeoutMs, Math.max(1, Math.round(delayMs * 1.5)))
    }
  }

  let identity
  try {
    identity = await lockIdentity(lockfilePath)
  } catch (error) {
    state.lost = true
    state.lostReason = 'unverifiable'
    state.lostError = error
    try { await release() } catch { /* the lock is already unusable */ }
    throw lockLostError('unverifiable', 'acquire')
  }

  const acquiredAt = clock()
  const onExternalAbort = () => {
    state.externalAborted = true
    if (!abortController.signal.aborted) abortController.abort(abortedError('operation'))
  }
  if (signal) {
    if (signal.aborted) onExternalAbort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  /**
   * @type {{file: string, lockfile: string, acquiredAt: number, staleMs: number, updateMs: number, signal: AbortSignal,
   *   readonly held: boolean, readonly released: boolean, readonly lost: boolean, readonly lostReason: string | null,
   *   readonly compromised: unknown, readonly expired: boolean, readonly aborted: boolean,
   *   check(): boolean, assertHeld(phase?: string): Promise<true>, diagnostics(): object}}
   */
  const context = {
    file: target,
    lockfile: lockfilePath,
    acquiredAt,
    staleMs: config.staleMs,
    updateMs: config.updateMs,
    signal: abortController.signal,
    get held() {
      return !state.released && !state.lost && !state.externalAborted && !abortController.signal.aborted
    },
    get released() { return state.released },
    get lost() { return state.lost },
    get lostReason() { return state.lostReason },
    get compromised() { return state.lostReason === 'compromised' ? (state.compromised ?? true) : null },
    get expired() { return state.expired },
    get aborted() { return state.externalAborted },
    check() { return this.held },
    /**
     * Check in-memory loss plus the lock directory's identity, existence and
     * mtime freshness. Marks the context lost and throws on failure.
     */
    async assertHeld(phase = 'commit') {
      if (state.externalAborted) throw abortedError(phase)
      if (state.lost || state.released) throw lockLostError(state.lostReason ?? 'released', phase)
      let info
      try {
        info = await stat(lockfilePath)
      } catch (error) {
        markLost('missing', error)
        throw lockLostError('missing', phase)
      }
      if (!sameLockIdentity(identity, info)) {
        markLost('replaced')
        throw lockLostError('replaced', phase)
      }
      if (clock() - info.mtimeMs > config.staleMs) {
        state.expired = true
        markLost('expired')
        throw lockLostError('expired', phase)
      }
      return true
    },
    diagnostics() {
      return {
        file: target,
        lockfile: lockfilePath,
        held: this.held,
        released: state.released,
        lost: state.lost,
        lostReason: state.lostReason,
        compromised: this.compromised !== null,
        expired: state.expired,
        aborted: state.externalAborted,
        acquiredAt,
        staleMs: config.staleMs,
        updateMs: config.updateMs,
        releaseFailed: state.releaseFailed,
      }
    },
  }

  const removeAbortListener = () => {
    if (signal) signal.removeEventListener('abort', onExternalAbort)
  }
  if (state.externalAborted || state.lost) {
    removeAbortListener()
    try { await release() } catch { /* the lock is already unusable */ }
    state.released = true
    throw state.externalAborted ? abortedError('operation') : lockLostError(state.lostReason ?? 'lost', 'operation')
  }

  const scope = new Map(parentScope ?? [])
  scope.set(target, context)
  let result
  let failure
  try {
    result = await heldLocks.run(scope, () => operation(context))
  } catch (error) {
    failure = error
  }
  if (failure === undefined) {
    // A late loss (missing/replaced/stale lock directory, abort) must not be
    // reported as success even if the operation itself performed no commit.
    try {
      await context.assertHeld('finish')
    } catch (error) {
      failure = error
    }
  }
  removeAbortListener()
  let releaseError = null
  try {
    await release()
  } catch (error) {
    releaseError = error
  }
  state.released = true
  if (failure === undefined) {
    if (state.externalAborted) {
      failure = abortedError('finish')
    } else if (state.lost) {
      failure = lockLostError(state.lostReason ?? 'lost', 'finish')
    } else if (releaseError !== null) {
      state.releaseFailed = true
      failure = storeError(STORE_STATUS.writeFailed, 'store-lock-release-failed', '存储写入锁释放失败，请重试。', {
        causeCode: releaseError?.code,
      })
    }
  }
  if (failure !== undefined) throw failure
  return result
}

/**
 * Read the current bytes and mode of a file. A missing file is represented by
 * `text: null`; other read failures are reported without leaking the OS error.
 * @param {string} file
 * @returns {Promise<{text: string | null, mode: number}>}
 */
export async function readTextFile(file) {
  const target = await canonicalStorePath(file)
  const snapshot = await readSnapshot(target)
  return { text: snapshot.text, mode: snapshot.mode }
}

/**
 * Parse JSON from a file without writing anything. Missing files return
 * `value: undefined`. Invalid JSON throws `store-corrupt`; with `options.version`
 * a parsed document whose `versionField` differs throws
 * `store-version-unsupported`; `options.validate(value)` may normalize or
 * throw (its error propagates). This helper never creates or repairs a file.
 * @param {string} file
 * @param {{version?: unknown, versionField?: string, validate?: (value: unknown) => unknown}} [options]
 * @returns {Promise<{value: unknown, text: string | null, mode: number}>}
 */
export async function readJsonFile(file, options = {}) {
  const { value, text, mode } = await readJsonSnapshot(file, options)
  return { value, text, mode }
}

/**
 * Like `readJsonFile`, but also returns the existence flag and the content
 * fingerprint tied to exactly the bytes parsed by this read. Useful inside a
 * multi-file `withStoreLock` transaction: pass `fingerprint` as `expected` to
 * `atomicWriteFile`. This read itself is not locked; a non-cooperative edit
 * after it still becomes `store-conflict` at the commit check.
 * @param {string} file
 * @param {{version?: unknown, versionField?: string, validate?: (value: unknown) => unknown}} [options]
 * @returns {Promise<{value: unknown, text: string | null, exists: boolean, mode: number, fingerprint: object | null}>}
 */
export async function readJsonSnapshot(file, options = {}) {
  const target = await canonicalStorePath(file)
  const snapshot = await readSnapshot(target)
  if (!snapshot.exists) {
    return { value: undefined, text: null, exists: false, mode: snapshot.mode, fingerprint: null }
  }
  return {
    value: parseJsonDocument(snapshot.text, options),
    text: snapshot.text,
    exists: true,
    mode: snapshot.mode,
    fingerprint: snapshot.fingerprint,
  }
}

/**
 * Compute a stable fingerprint of the complete file. Used for optimistic
 * checks after an unlocked read and immediately before an atomic replace.
 * @param {string} file
 * @returns {Promise<{exists: boolean, size: number, mtimeMs: number, sha256: string} | null>}
 */
export async function fileFingerprint(file) {
  const target = await canonicalStorePath(file)
  const snapshot = await readSnapshot(target)
  return snapshot.fingerprint
}

/** Whether two fingerprints prove the same observed file state. */
export function sameFingerprint(left, right) {
  if (left === null || right === null) return left === right
  if (left === undefined || right === undefined) return false
  return left.size === right.size && left.sha256 === right.sha256
}

/**
 * Throw a stable conflict when the file no longer matches an observation made
 * earlier in the same operation. `expected` must be a fingerprint or `null`
 * (observed missing); the current fingerprint is returned for chaining.
 * @param {string} file
 * @param {Awaited<ReturnType<typeof fileFingerprint>>} expected
 * @param {{phase?: string}} [options]
 */
export async function assertUnchanged(file, expected, options = {}) {
  if (expected === undefined) throw new TypeError('expected 不能为 undefined；缺失文件请传 null。')
  const current = await fileFingerprint(file)
  if (!sameFingerprint(expected, current)) {
    throw conflictError('文件已被其他操作修改，请刷新后重试。', {
      phase: options.phase,
      expected: expected === null ? null : expected.sha256,
      current: current === null ? null : current.sha256,
    })
  }
  return current
}

function retryableRename(error) {
  return error?.code === 'EBUSY' || error?.code === 'EPERM' || error?.code === 'EACCES'
}

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

async function invokeHook(hooks, name, payload) {
  const hook = hooks?.[name]
  if (typeof hook === 'function') await hook(payload)
}

/**
 * Replace one file through a random same-directory temporary and rename.
 * When called inside a `withStoreLock` scope for the same canonical target (or
 * when `options.expected` is supplied) every commit point re-checks the lock
 * context and the observed fingerprint. The temporary is always removed on
 * failure; a rename failure leaves the previously confirmed target intact.
 *
 * `options.hooks` are controlled injection points for tests and diagnostics:
 * observation hooks `beforeWrite`, `afterTempWrite`, `beforeRename`,
 * `afterRename`, and replacement hooks `writeTemp` / `rename` that stand in
 * for the OS calls so failures can be injected deterministically. Hooks run
 * before the lock/fingerprint check of their stage, so a hook that tampers
 * with the lock or the target is observed by that check. Hooks are awaited.
 *
 * @param {string} file
 * @param {string} text
 * @param {{mode?: number, expected?: object | null, signal?: AbortSignal, hooks?: object, lock?: object, targetResolved?: boolean}} [options]
 * @returns {Promise<{target: string, mode: number, fingerprint: object}>}
 */
export async function atomicWriteFile(file, text, options = {}) {
  if (typeof text !== 'string') throw new TypeError('text 必须是字符串。')
  const target = options.targetResolved === true ? resolve(file) : await canonicalStorePath(file)
  const lock = resolveLockContext(target, options.lock)
  const hooks = options.hooks ?? null
  const signal = options.signal
  async function checkHeld(phase) {
    if (signal?.aborted) throw abortedError(phase)
    if (lock !== null) await lock.assertHeld(phase)
  }
  await checkHeld('write')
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
  try {
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  } catch {
    throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '无法创建存储目录，未做任何写入。')
  }
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`
  let committed = false
  let tempMayExist = false
  try {
    await invokeHook(hooks, 'beforeWrite', { target, temp, text, mode, lock })
    await checkHeld('before-write')
    tempMayExist = true
    if (typeof hooks?.writeTemp === 'function') {
      await hooks.writeTemp({ temp, target, text, mode, lock })
    } else {
      await writeFile(temp, text, { encoding: 'utf8', mode, flag: 'wx' })
    }
    await invokeHook(hooks, 'afterTempWrite', { target, temp, text, mode, lock })
    if (options.expected !== undefined) {
      await assertUnchanged(target, options.expected, { phase: 'before-rename' })
    }
    await checkHeld('before-rename')
    let lastError
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await invokeHook(hooks, 'beforeRename', { target, temp, text, mode, lock, attempt })
      if (options.expected !== undefined) {
        await assertUnchanged(target, options.expected, { phase: 'before-rename' })
      }
      await checkHeld('before-rename')
      try {
        if (typeof hooks?.rename === 'function') {
          await hooks.rename({ temp, target, text, mode, lock, attempt })
        } else {
          await rename(temp, target)
        }
        lastError = undefined
        break
      } catch (error) {
        lastError = error
        if (!retryableRename(error) || attempt === 3) break
        await delay(20 * (attempt + 1))
      }
    }
    if (lastError !== undefined) throw lastError
    committed = true
    tempMayExist = false
    await invokeHook(hooks, 'afterRename', { target, temp, text, mode, lock })
    try {
      await checkHeld('after-rename')
    } catch (error) {
      if (error instanceof StoreError && error.code === 'store-lock-lost') {
        error.details = { ...(error.details ?? {}), committed: true }
      }
      throw error
    }
  } catch (error) {
    let cleanupFailed = false
    if (tempMayExist) {
      try {
        await unlink(temp)
      } catch (cleanupError) {
        if (cleanupError?.code !== 'ENOENT') cleanupFailed = true
      }
    }
    if (error instanceof StoreError) {
      if (committed || cleanupFailed) {
        error.details = {
          ...(error.details ?? {}),
          ...(committed ? { committed: true } : {}),
          ...(cleanupFailed ? { tempCleanupFailed: true } : {}),
        }
      }
      throw error
    }
    throw storeError(STORE_STATUS.writeFailed, 'store-write-failed', '存储写入失败，原文件未改动，请重试。', {
      ...(committed ? { committed: true } : {}),
      ...(cleanupFailed ? { tempCleanupFailed: true } : {}),
      causeCode: error?.code,
    })
  }
  let mtimeMs = 0
  try { mtimeMs = (await stat(target)).mtimeMs } catch { /* recorded fingerprint still proves the written bytes */ }
  const bytes = Buffer.from(text, 'utf8')
  return {
    target,
    mode,
    fingerprint: {
      exists: true,
      size: bytes.length,
      mtimeMs,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  }
}

/** Serialize one JSON document with a trailing newline. */
export function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

/** Return value of an `updateJsonFile` mutation that intentionally commits nothing. */
export const NO_WRITE = Symbol('store.no-write')

const LOCK_OPTION_KEYS = ['staleMs', 'updateMs', 'retries', 'minTimeoutMs', 'maxTimeoutMs', 'timeoutMs', 'signal']

function lockOptionsFrom(options) {
  const picked = {}
  for (const key of LOCK_OPTION_KEYS) {
    if (options[key] !== undefined) picked[key] = options[key]
  }
  if (options.lock === undefined) return picked
  if (options.lock === null || typeof options.lock !== 'object') throw new TypeError('lock 选项必须是对象。')
  return { ...picked, ...options.lock }
}

function assertSerializable(value) {
  if (value === undefined || JSON.stringify(value) === undefined) {
    throw new TypeError('要写入的值必须是可序列化的 JSON 值；跳过写入请返回 NO_WRITE。')
  }
}

/**
 * One locked JSON read-validate-mutate-commit transaction on a canonical path.
 *
 * `mutate` receives `{ value, text, exists, mode, fingerprint, file, lock,
 * signal, assertHeld }` (`value` is `undefined` when the file is missing).
 * It returns the JSON value to write, or `NO_WRITE` to leave the file alone.
 * Missing files may be created by returning a value; corrupt JSON, an
 * unsupported version or a failing validator throw before `mutate` runs and
 * never reset the file. The operation releases the lock and returns
 * `{ value, text, exists, mode, fingerprint, written, committed }`; `value`
 * is the parsed/normalized stored value and `fingerprint` is the post-commit
 * fingerprint (or the observed one when `NO_WRITE`).
 *
 * Options: `mode`, `version` + `versionField` (strict equality check),
 * `validate(value)` (sync; throw to reject, return a value to normalize),
 * `hooks` (see `atomicWriteFile`; additionally `afterRead` runs before mutate
 * and `afterMutate` runs before the pre-commit checks), and lock options either
 * flat (`staleMs`, `retries`, `timeoutMs`, `signal`, ...) or under `lock`.
 * Keep `mutate`, `validate` and hooks short; long work belongs before the call.
 *
 * @param {string} file
 * @param {(tx: object) => unknown | Promise<unknown>} mutate
 * @param {object} [options]
 */
export async function updateJsonFile(file, mutate, options = {}) {
  if (typeof mutate !== 'function') throw new TypeError('mutate 必须是函数。')
  const target = await canonicalStorePath(file)
  const lockOptions = lockOptionsFrom(options)
  const hooks = options.hooks ?? null
  let committed = false
  try {
    return await withStoreLock(target, async (lock) => {
      await lock.assertHeld('read')
      const snapshot = await readSnapshot(target)
      const value = snapshot.exists ? parseJsonDocument(snapshot.text, {
        version: options.version,
        versionField: options.versionField,
        validate: options.validate,
      }) : undefined
      const tx = {
        file: target,
        lock,
        value,
        text: snapshot.text,
        exists: snapshot.exists,
        mode: snapshot.mode,
        fingerprint: snapshot.fingerprint,
        signal: lock.signal,
        assertHeld: phase => lock.assertHeld(phase ?? 'mutate'),
      }
      await invokeHook(hooks, 'afterRead', { tx, target, lock })
      await lock.assertHeld('after-read')
      const next = await mutate(tx)
      if (next === NO_WRITE) {
        return {
          value,
          text: snapshot.text,
          exists: snapshot.exists,
          mode: snapshot.mode,
          fingerprint: snapshot.fingerprint,
          written: false,
          committed: false,
        }
      }
      assertSerializable(next)
      await invokeHook(hooks, 'afterMutate', { tx, target, lock, value: next })
      await lock.assertHeld('before-commit')
      await assertUnchanged(target, snapshot.fingerprint, { phase: 'before-commit' })
      const text = jsonText(next)
      const written = await atomicWriteFile(target, text, {
        mode: options.mode,
        expected: snapshot.fingerprint,
        lock,
        hooks,
        targetResolved: true,
      })
      committed = true
      return {
        value: next,
        text,
        exists: true,
        mode: written.mode,
        fingerprint: written.fingerprint,
        written: true,
        committed: true,
      }
    }, lockOptions)
  } catch (error) {
    if (committed && error instanceof StoreError
      && (error.code === 'store-lock-lost' || error.code === 'store-aborted')) {
      error.details = { ...(error.details ?? {}), committed: true }
    }
    throw error
  }
}

/**
 * Explicit recovery of a damaged JSON store from a backup file. This is never
 * called by read or update helpers and is not automatic recovery on corruption.
 *
 * Preconditions, all checked under the target's lock: `options.expected` (the
 * fingerprint observed on the damaged target, or `null` if it was missing)
 * must still match the target; the target must be missing, unparseable, or
 * explicitly recognized by `options.isDamaged(parsedValue)`; the backup must
 * exist, parse as JSON and pass the required `options.validate`; an optional
 * `options.expectedBackup` fingerprint must still match the backup. A target
 * that parses as healthy JSON is refused unless `isDamaged` says otherwise or
 * `allowHealthyTarget: true` is passed. The recovered document is committed
 * atomically with the same pre-commit fingerprint and lock checks as an update.
 *
 * `options.transform(backupValue, info)` may derive the new document; its
 * result must be serializable. Returns `{ value, text, exists: true, mode,
 * fingerprint, backupFingerprint, written: true, committed: true }`.
 *
 * @param {string} file damaged target
 * @param {string} backupFile explicitly chosen backup
 * @param {object} options
 */
export async function restoreJsonBackup(file, backupFile, options = {}) {
  if (options.expected === undefined) {
    throw new TypeError('恢复备份必须提供 expected 指纹；观测到目标缺失时请传 null。')
  }
  if (typeof options.validate !== 'function') {
    throw new TypeError('恢复备份必须提供 validate 校验函数，以证明备份内容可用。')
  }
  const target = await canonicalStorePath(file)
  const backupTarget = await canonicalStorePath(backupFile)
  const lockOptions = lockOptionsFrom(options)
  const hooks = options.hooks ?? null
  let committed = false
  try {
    return await withStoreLock(target, async (lock) => {
      await lock.assertHeld('restore')
      const damaged = await readSnapshot(target)
      if (!sameFingerprint(options.expected, damaged.fingerprint)) {
        throw conflictError('目标文件在诊断后被修改，拒绝恢复备份；请刷新后重试。', { phase: 'restore-precondition' })
      }
      if (damaged.exists) {
        let parsed
        let parses = true
        try {
          parsed = JSON.parse(damaged.text)
        } catch {
          parses = false
        }
        if (parses) {
          const expectedDamaged = typeof options.isDamaged === 'function' && options.isDamaged(parsed) === true
          if (!expectedDamaged && options.allowHealthyTarget !== true) {
            throw storeError(STORE_STATUS.restoreRefused, 'store-restore-refused', '目标文件当前可正常解析，拒绝覆盖；请显式确认恢复依据。', {
              phase: 'restore-precondition',
            })
          }
        }
      }
      const backup = await readSnapshot(backupTarget)
      if (!backup.exists) {
        throw storeError(STORE_STATUS.writeFailed, 'store-unreadable', '备份文件不存在，未做任何写入。', { phase: 'restore-backup' })
      }
      if (options.expectedBackup !== undefined && !sameFingerprint(options.expectedBackup, backup.fingerprint)) {
        throw conflictError('备份文件在诊断后被修改，拒绝恢复；请重新检查备份。', { phase: 'restore-backup' })
      }
      const backupValue = parseJsonDocument(backup.text, {
        version: options.version,
        versionField: options.versionField,
        validate: options.validate,
      })
      const next = typeof options.transform === 'function'
        ? await options.transform(backupValue, { lock, target, backupFile: backupTarget, damaged, backup })
        : backupValue
      assertSerializable(next)
      await lock.assertHeld('before-restore-commit')
      const text = jsonText(next)
      const written = await atomicWriteFile(target, text, {
        mode: options.mode ?? (damaged.exists ? damaged.mode : 0o600),
        expected: damaged.fingerprint,
        lock,
        hooks,
        targetResolved: true,
      })
      committed = true
      return {
        value: next,
        text,
        exists: true,
        mode: written.mode,
        fingerprint: written.fingerprint,
        backupFingerprint: backup.fingerprint,
        written: true,
        committed: true,
      }
    }, lockOptions)
  } catch (error) {
    if (committed && error instanceof StoreError
      && (error.code === 'store-lock-lost' || error.code === 'store-aborted')) {
      error.details = { ...(error.details ?? {}), committed: true }
    }
    throw error
  }
}
