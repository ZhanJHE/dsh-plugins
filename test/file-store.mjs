/**
 * Checks for the Host-only lock, transaction and atomic JSON store helper.
 * Run: node test/file-store.mjs
 */
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  NO_WRITE,
  STORE_STATUS,
  StoreError,
  assertUnchanged,
  atomicWriteFile,
  canonicalStorePath,
  fileFingerprint,
  jsonText,
  readJsonFile,
  readJsonSnapshot,
  readTextFile,
  restoreJsonBackup,
  sameFingerprint,
  storeError,
  updateJsonFile,
  withStoreLock,
} from '../shared/file-store.js'

const scratch = await mkdtemp(join(tmpdir(), 'ck-file-store-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function errorOf(operation) {
  try {
    await operation()
    return null
  } catch (error) {
    return error
  }
}

function hasCode(error, code) {
  return error instanceof StoreError && error.code === code
}

async function rejectsWithCode(operation, code) {
  return hasCode(await errorOf(operation), code)
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function tempFiles(dir) {
  try {
    return (await readdir(dir)).filter(name => name.endsWith('.tmp'))
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

const helperUrl = pathToFileURL(join(process.cwd(), 'shared', 'file-store.js')).href
const childExit = child => new Promise((resolvePromise, rejectPromise) => {
  child.on('error', rejectPromise)
  child.on('close', codeValue => resolvePromise(codeValue))
})

/** Hold a lock in this process until the returned release function is called. */
async function holdLock(file, options = {}) {
  let signalEntered
  let release
  const entered = new Promise(resolvePromise => { signalEntered = resolvePromise })
  const holding = withStoreLock(file, async () => {
    signalEntered()
    await new Promise(resolvePromise => { release = resolvePromise })
  }, options)
  await entered
  return {
    release: () => { release() },
    settle: () => holding,
  }
}

try {
  // -------------------------------------------------------------------------
  // 1. Existing helper behaviour and the original cross-process stress test.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'legacy')
    const file = join(dir, 'state.json')
    check((await fileFingerprint(file)) === null, 'missing file has no fingerprint')
    check((await readTextFile(file)).text === null, 'missing text file reads as null')
    await withStoreLock(file, async () => {
      await atomicWriteFile(file, jsonText({ count: 0 }), { mode: 0o600 })
    })
    check(await readFile(file, 'utf8') === jsonText({ count: 0 }), 'jsonText keeps the 0.8.0 file format')
    const read = await readJsonFile(file)
    check(read.value.count === 0 && read.text === jsonText({ count: 0 }), 'readJsonFile returns value and text')

    const code = [
      `import { withStoreLock, readJsonFile, atomicWriteFile, jsonText } from ${JSON.stringify(helperUrl)}`,
      `const file = ${JSON.stringify(file)}`,
      'for (let i = 0; i < 25; i += 1) {',
      '  await withStoreLock(file, async () => {',
      '    const { value } = await readJsonFile(file)',
      '    value.count += 1',
      '    await atomicWriteFile(file, jsonText(value))',
      '  })',
      '}',
    ].join('\n')
    const children = [0, 1, 2].map(() => spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' }))
    const codes = await Promise.all(children.map(childExit))
    check(codes.every(value => value === 0), 'three processes exit cleanly')
    const after = JSON.parse(await readFile(file, 'utf8'))
    check(after.count === 75, `concurrent increments are all retained (got ${after.count})`)

    const observed = await fileFingerprint(file)
    check((await fileFingerprint(file)).sha256 === observed.sha256, 'fingerprint is stable')
    await writeFile(file, jsonText({ count: -1 }), 'utf8')
    check(await rejectsWithCode(() => assertUnchanged(file, observed), 'store-conflict'),
      'changed file fails the optimistic pre-commit check')

    const corrupt = join(dir, 'corrupt.json')
    await writeFile(corrupt, '{ nope', 'utf8')
    check(await rejectsWithCode(() => withStoreLock(corrupt, () => readJsonFile(corrupt)), 'store-corrupt'),
      'invalid JSON is reported as store-corrupt')
    check(await readFile(corrupt, 'utf8') === '{ nope', 'corrupt file remains untouched')

    const holder = await holdLock(file)
    check(await rejectsWithCode(() => withStoreLock(file, async () => undefined, { retries: 0 }), 'store-locked'),
      'a held lock rejects a second writer without retries')
    holder.release()
    await holder.settle()
    await withStoreLock(file, async () => undefined, { retries: 0 })

    check(sameFingerprint(null, null) && !sameFingerprint(null, observed), 'sameFingerprint distinguishes missing states')
    check(sameFingerprint(observed, { ...observed, mtimeMs: observed.mtimeMs + 10 }), 'sameFingerprint relies on content, not mtime')
    check((await assertUnchanged(join(dir, 'still-missing.json'), null)) === null, 'assertUnchanged accepts an observed missing file')
  }

  // -------------------------------------------------------------------------
  // 2. Canonical path identity: relative segments, junctions/symlinks, casing.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'canonical')
    const realDir = join(dir, 'real')
    await mkdir(realDir, { recursive: true })
    const realFile = join(realDir, 'state.json')
    await withStoreLock(realFile, async () => atomicWriteFile(realFile, jsonText({ n: 1 })))
    const linkDir = join(dir, 'link')
    await symlink(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
    const linkFile = join(linkDir, 'state.json')
    const canonicalReal = await canonicalStorePath(realFile)
    check(await canonicalStorePath(linkFile) === canonicalReal, 'directory symlink/junction resolves to the same canonical path')
    const tricky = join(realDir, 'not-there', '..', 'state.json')
    check(await canonicalStorePath(tricky) === canonicalReal, 'relative and dot segments resolve to the same canonical path')
    if (process.platform === 'win32') {
      check(await canonicalStorePath(realFile.toUpperCase()) === canonicalReal, 'Windows case variants resolve to the same canonical path')
    }

    const holder = await holdLock(realFile)
    check(await rejectsWithCode(() => withStoreLock(linkFile, async () => undefined, { retries: 0 }), 'store-locked'),
      'a lock taken through the real path blocks a writer through the alias')
    holder.release()
    await holder.settle()

    await withStoreLock(linkFile, async () => {
      await atomicWriteFile(linkFile, jsonText({ via: 'alias' }))
    })
    check(JSON.parse(await readFile(realFile, 'utf8')).via === 'alias', 'writing through the alias replaces the real target')
  }

  // -------------------------------------------------------------------------
  // 3. Two independent stores in one process and a real multi-process merge.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'instances')
    await mkdir(dir, { recursive: true })
    const options = { retries: 500, minTimeoutMs: 5, maxTimeoutMs: 40 }
    function createStore(file) {
      return {
        increment: () => updateJsonFile(file, tx => ({ count: (tx.value?.count ?? 0) + 1 }), options),
        add: key => updateJsonFile(file, tx => {
          const items = { ...(tx.value?.items ?? {}), [key]: true }
          return { version: 1, items }
        }, options),
      }
    }
    const counterFile = join(dir, 'counter.json')
    const first = createStore(counterFile)
    const second = createStore(counterFile)
    await Promise.all(Array.from({ length: 24 }, (_, index) => (index % 2 === 0 ? first : second).increment()))
    check(JSON.parse(await readFile(counterFile, 'utf8')).count === 24,
      'two store instances in one process retain all 24 increments')

    const itemsFile = join(dir, 'items.json')
    const itemsA = createStore(itemsFile)
    const itemsB = createStore(itemsFile)
    await Promise.all([itemsA.add('alpha'), itemsB.add('beta')])
    const items = JSON.parse(await readFile(itemsFile, 'utf8'))
    check(items.version === 1 && items.items.alpha === true && items.items.beta === true,
      'two store instances merge distinct records instead of losing one')

    const multiFile = join(dir, 'multi.json')
    await writeFile(multiFile, jsonText({ version: 1, count: 0, writers: {} }), 'utf8')
    const codeFor = worker => [
      `import { updateJsonFile } from ${JSON.stringify(helperUrl)}`,
      `const file = ${JSON.stringify(multiFile)}`,
      `const writer = ${JSON.stringify(worker)}`,
      'for (let i = 0; i < 20; i += 1) {',
      '  await updateJsonFile(file, (tx) => {',
      '    const doc = tx.value ?? { version: 1, count: 0, writers: {} }',
      '    doc.count = (doc.count ?? 0) + 1',
      '    doc.writers = { ...(doc.writers ?? {}), [writer]: true }',
      '    return doc',
      '  }, { retries: 400, minTimeoutMs: 5, maxTimeoutMs: 40 })',
      '}',
    ].join('\n')
    const processes = ['w0', 'w1', 'w2'].map(worker => spawn(
      process.execPath,
      ['--input-type=module', '-e', codeFor(worker)],
      { stdio: 'inherit' },
    ))
    const exits = await Promise.all(processes.map(childExit))
    check(exits.every(value => value === 0), 'three updateJsonFile processes exit cleanly')
    const merged = JSON.parse(await readFile(multiFile, 'utf8'))
    check(merged.count === 60, `updateJsonFile retains all cross-process increments (got ${merged.count})`)
    check(merged.writers.w0 && merged.writers.w1 && merged.writers.w2,
      'updateJsonFile retains every writer marker across processes')
  }

  // -------------------------------------------------------------------------
  // 4. Lock timeout, waiting abort, reentrancy and inspectable context.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'locks')
    const file = join(dir, 'guarded.json')
    await withStoreLock(file, async () => atomicWriteFile(file, jsonText({ ok: true })))
    const initial = await readFile(file, 'utf8')

    const holder = await holdLock(file)
    const started = Date.now()
    const timeoutError = await errorOf(() => withStoreLock(file, async () => 'never', {
      timeoutMs: 80,
      minTimeoutMs: 10,
      maxTimeoutMs: 1000,
    }))
    check(hasCode(timeoutError, 'store-locked') && timeoutError.details?.reason === 'timeout',
      'a full wait budget reports store-locked with reason timeout')
    check(Date.now() - started >= 60, 'lock timeout waited for the configured budget')
    check(await readFile(file, 'utf8') === initial, 'a timed-out waiter does not touch the file')

    const controller = new AbortController()
    const abortTimer = setTimeout(() => controller.abort(), 40)
    const abortError = await errorOf(() => withStoreLock(file, async () => 'never', {
      signal: controller.signal,
      timeoutMs: 5_000,
      minTimeoutMs: 20,
      maxTimeoutMs: 60,
    }))
    clearTimeout(abortTimer)
    check(hasCode(abortError, 'store-aborted'), 'aborting a waiting lock throws store-aborted')
    check(abortError?.details?.phase === 'acquire', 'the abort error identifies the acquire phase')

    const preAborted = new AbortController()
    preAborted.abort()
    check(await rejectsWithCode(() => withStoreLock(file, async () => undefined, { signal: preAborted.signal }), 'store-aborted'),
      'an already aborted signal refuses to acquire')

    holder.release()
    await holder.settle()
    check(!(await pathExists(`${await canonicalStorePath(file)}.lock`)), 'the lock directory is removed after release')

    const reentrant = await withStoreLock(file, async () =>
      errorOf(() => withStoreLock(file, async () => undefined, { retries: 0 })))
    check(hasCode(reentrant, 'store-reentrant-lock'), 'nested acquisition of the same lock is refused without deadlock')

    const fileA = join(dir, 'a.json')
    const fileB = join(dir, 'b.json')
    const nested = await withStoreLock(fileA, () =>
      withStoreLock(fileB, async () => 'nested-ok', { retries: 0 }))
    check(nested === 'nested-ok', 'nested acquisition of a different lock still works')

    let seen
    await withStoreLock(file, async (lock) => {
      seen = lock
      check(lock.held === true && lock.check() === true, 'held context reports itself as held inside the operation')
      check(lock.file === await canonicalStorePath(file) && lock.lockfile === `${lock.file}.lock`,
        'context names the canonical target and lock directory')
      const diagnosis = lock.diagnostics()
      check(diagnosis.held === true && diagnosis.lost === false && diagnosis.released === false,
        'diagnostics are inspectable while held')
    })
    check(seen.held === false && seen.released === true, 'context is marked released after the scope')
    check(await rejectsWithCode(() => seen.assertHeld('late'), 'store-lock-lost'),
      'a context outside its lock scope refuses checks')
    check(JSON.stringify(seen.diagnostics()).includes('"released":true'), 'released state is visible in diagnostics')
  }

  // -------------------------------------------------------------------------
  // 5. updateJsonFile: creation, validation, versioning, conflicts and skip.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'transaction')
    await mkdir(dir, { recursive: true })
    const file = join(dir, 'doc.json')
    let missingShape = false
    const created = await updateJsonFile(file, (tx) => {
      missingShape = tx.exists === false && tx.value === undefined && tx.text === null && tx.fingerprint === null
      return { version: 1, count: 0 }
    })
    check(missingShape, 'missing file is presented to mutate as absent, not as a default document')
    check(created.written === true && created.committed === true && created.value.count === 0,
      'updateJsonFile creates a missing file from the returned value')
    check(await readFile(file, 'utf8') === jsonText({ version: 1, count: 0 }), 'updateJsonFile writes the 0.8.0 jsonText format')
    check(created.fingerprint.sha256 === (await fileFingerprint(file)).sha256, 'result fingerprint matches the committed bytes')

    const bumped = await updateJsonFile(file, tx => ({ ...tx.value, count: tx.value.count + 1 }), {
      version: 1,
      validate: value => {
        if (typeof value.count !== 'number') throw storeError(STORE_STATUS.corrupt, 'store-corrupt', 'invalid count')
        return value
      },
    })
    check(bumped.value.count === 1, 'version check and validator run inside the locked transaction')

    const snapshot = await readJsonSnapshot(file, { version: 1 })
    check(snapshot.exists === true && snapshot.value.count === 1
      && snapshot.fingerprint.sha256 === (await fileFingerprint(file)).sha256,
    'readJsonSnapshot returns parsed content and its matching fingerprint')
    const missingSnapshot = await readJsonSnapshot(join(dir, 'snapshot-missing.json'))
    check(missingSnapshot.exists === false && missingSnapshot.value === undefined && missingSnapshot.fingerprint === null,
      'readJsonSnapshot reports a missing file without creating it')

    const normalized = await updateJsonFile(file, tx => ({ ...tx.value, count: tx.value.tag === 'normalized' ? 2 : 0 }), {
      validate: value => ({ ...value, tag: 'normalized' }),
    })
    check(normalized.value.count === 2 && normalized.value.tag === 'normalized',
      'validate may normalize the value seen by mutate')

    const beforeValidationError = await readFile(file, 'utf8')
    const validationError = await errorOf(() => updateJsonFile(file, () => ({ version: 1, count: 99 }), {
      validate: () => { throw storeError(STORE_STATUS.corrupt, 'store-corrupt', 'schema rejected') },
    }))
    check(hasCode(validationError, 'store-corrupt') && await readFile(file, 'utf8') === beforeValidationError,
      'a validator rejection leaves the original bytes intact')

    const beforeRevision = await readFile(file, 'utf8')
    const revisionError = await errorOf(() => updateJsonFile(file, tx => {
      if (tx.value.count !== 999) {
        throw storeError(STORE_STATUS.conflict, 'store-conflict', 'expectedRevision 不匹配，未写入。')
      }
      return tx.value
    }))
    check(hasCode(revisionError, 'store-conflict') && await readFile(file, 'utf8') === beforeRevision,
      'mutate can enforce an expectedRevision and refuse the commit with store-conflict')

    const skipped = await updateJsonFile(file, () => NO_WRITE)
    check(skipped.written === false && skipped.committed === false && await readFile(file, 'utf8') === beforeRevision,
      'NO_WRITE leaves an existing file untouched')
    const missingSkip = join(dir, 'never-created.json')
    const skipMissing = await updateJsonFile(missingSkip, () => NO_WRITE)
    check(skipMissing.written === false && !(await pathExists(missingSkip)),
      'NO_WRITE on a missing file does not create it')

    const versioned = join(dir, 'versioned.json')
    await writeFile(versioned, jsonText({ version: 2, count: 1 }), 'utf8')
    const unsupported = await errorOf(() => updateJsonFile(versioned, () => ({ version: 1 }), { version: 1 }))
    check(hasCode(unsupported, 'store-version-unsupported')
      && unsupported.details?.expectedVersion === 1 && unsupported.details?.actualVersion === 2,
      'an unsupported document version is classified separately from corrupt JSON')
    check(await readFile(versioned, 'utf8') === jsonText({ version: 2, count: 1 }),
      'an unsupported version is never overwritten')
    check(await rejectsWithCode(() => readJsonFile(versioned, { version: 1 }), 'store-version-unsupported'),
      'readJsonFile reports an unsupported version when asked to check one')
    check((await readJsonFile(versioned, { version: 2 })).value.count === 1,
      'readJsonFile accepts the expected version')

    const corrupt = join(dir, 'corrupt.json')
    await writeFile(corrupt, '{ nope', 'utf8')
    let mutated = false
    const corruptError = await errorOf(() => updateJsonFile(corrupt, () => {
      mutated = true
      return { version: 1 }
    }))
    check(hasCode(corruptError, 'store-corrupt') && mutated === false,
      'corrupt JSON rejects before mutate and never resets the file')
    check(await readFile(corrupt, 'utf8') === '{ nope' && (await readTextFile(corrupt)).text === '{ nope',
      'corrupt bytes remain readable/unchanged after a refused update')

    const directoryTarget = join(dir, 'directory.json')
    await mkdir(directoryTarget)
    check(await rejectsWithCode(() => readJsonFile(directoryTarget), 'store-unreadable'),
      'a directory target is classified as unreadable, not missing')
    check(await rejectsWithCode(() => updateJsonFile(directoryTarget, () => ({})), 'store-unreadable'),
      'an unreadable target is never replaced')

    const external = join(dir, 'external.json')
    await writeFile(external, jsonText({ count: 0 }), 'utf8')
    const editError = await errorOf(() => updateJsonFile(external, async (tx) => {
      await writeFile(external, jsonText({ count: 42 }), 'utf8')
      return { count: tx.value.count + 1 }
    }))
    check(hasCode(editError, 'store-conflict'), 'a non-cooperative edit after read is refused')
    check(await readFile(external, 'utf8') === jsonText({ count: 42 }), 'the non-cooperative edit is not overwritten')
    check((await tempFiles(dir)).length === 0, 'a read-after-write conflict leaves no temporary file')

    const lateConflict = join(dir, 'late-conflict.json')
    await writeFile(lateConflict, jsonText({ count: 0 }), 'utf8')
    const lateError = await errorOf(() => updateJsonFile(lateConflict, tx => ({ count: tx.value.count + 1 }), {
      hooks: {
        beforeRename: async ({ target }) => {
          await writeFile(target, jsonText({ count: 7 }), 'utf8')
        },
      },
    }))
    check(hasCode(lateError, 'store-conflict'), 'an edit after the temporary is written is caught before rename')
    check(await readFile(lateConflict, 'utf8') === jsonText({ count: 7 }), 'the late external edit wins and is preserved')
    check((await tempFiles(dir)).length === 0, 'the late-conflict temporary file is cleaned up')
  }

  // -------------------------------------------------------------------------
  // 6. Fault injection, lost/expired locks and post-rename reporting.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'faults')
    await mkdir(dir, { recursive: true })
    const original = jsonText({ original: true })

    const writeFail = join(dir, 'write-fail.json')
    await writeFile(writeFail, original, 'utf8')
    const writeError = await errorOf(() => withStoreLock(writeFail, () => atomicWriteFile(writeFail, jsonText({ new: true }), {
      hooks: {
        writeTemp: async ({ temp }) => {
          await writeFile(temp, 'partial', 'utf8')
          throw Object.assign(new Error('simulated write failure'), { code: 'EIO' })
        },
      },
    })))
    check(hasCode(writeError, 'store-write-failed'), 'a temporary-write failure is reported as store-write-failed')
    check(await readFile(writeFail, 'utf8') === original, 'a temporary-write failure keeps the original bytes')
    check((await tempFiles(dir)).length === 0, 'a partial temporary file is removed after a write failure')

    const renameFail = join(dir, 'rename-fail.json')
    await writeFile(renameFail, original, 'utf8')
    let renameCalls = 0
    const renameError = await errorOf(() => withStoreLock(renameFail, () => atomicWriteFile(renameFail, jsonText({ new: true }), {
      hooks: {
        rename: async () => {
          renameCalls += 1
          throw Object.assign(new Error('simulated rename failure'), { code: 'EPERM' })
        },
      },
    })))
    check(hasCode(renameError, 'store-write-failed') && renameCalls === 4,
      'a persistent rename failure is retried and classified as store-write-failed')
    check(await readFile(renameFail, 'utf8') === original, 'a rename failure keeps the original bytes')
    check((await tempFiles(dir)).length === 0, 'the temporary file is removed after a rename failure')

    const renameRetry = join(dir, 'rename-retry.json')
    await writeFile(renameRetry, original, 'utf8')
    let retryCalls = 0
    const retried = await withStoreLock(renameRetry, () => atomicWriteFile(renameRetry, jsonText({ retried: true }), {
      hooks: {
        rename: async ({ temp, target }) => {
          retryCalls += 1
          if (retryCalls < 3) throw Object.assign(new Error('simulated busy'), { code: 'EPERM' })
          await rename(temp, target)
        },
      },
    }))
    check(retryCalls === 3 && retried.fingerprint.sha256 === (await fileFingerprint(renameRetry)).sha256,
      'a transient rename failure succeeds on a later attempt')
    check(JSON.parse(await readFile(renameRetry, 'utf8')).retried === true, 'the retried rename commits the new document')
    check((await tempFiles(dir)).length === 0, 'a successful retried rename leaves no temporary file')

    let observedTemp
    const tempName = join(dir, 'temp-name.json')
    await writeFile(tempName, original, 'utf8')
    await withStoreLock(tempName, () => atomicWriteFile(tempName, jsonText({ named: true }), {
      hooks: {
        beforeRename: ({ target, temp }) => {
          observedTemp = { target, temp }
        },
      },
    }))
    check(observedTemp !== undefined
      && dirname(observedTemp.temp) === dirname(observedTemp.target)
      && observedTemp.temp.endsWith('.tmp')
      && basename(observedTemp.temp).startsWith(`${basename(tempName)}.${process.pid}.`),
    'the temporary is a random same-directory file named after the target')

    const lostBeforeRename = join(dir, 'lost-before-rename.json')
    await writeFile(lostBeforeRename, original, 'utf8')
    const lostError = await errorOf(() => updateJsonFile(lostBeforeRename, () => ({ count: 1 }), {
      hooks: {
        beforeRename: async ({ lock }) => {
          await rm(lock.lockfile, { recursive: true, force: true })
        },
      },
    }))
    check(hasCode(lostError, 'store-lock-lost') && lostError.details?.reason === 'missing',
      'a lock lost before rename is detected and reported')
    check(await readFile(lostBeforeRename, 'utf8') === original, 'no rename happens after the lock is lost')
    check((await tempFiles(dir)).length === 0, 'the lost-lock temporary file is removed')
    check(!(await pathExists(`${await canonicalStorePath(lostBeforeRename)}.lock`)),
      'the lost-lock directory does not remain after cleanup')

    const expiredFile = join(dir, 'expired.json')
    await writeFile(expiredFile, original, 'utf8')
    const expiredError = await errorOf(() => updateJsonFile(expiredFile, () => ({ count: 9 }), {
      hooks: {
        beforeRename: async ({ lock }) => {
          const old = new Date(Date.now() - (lock.staleMs + 60_000))
          await utimes(lock.lockfile, old, old)
        },
      },
    }))
    check(hasCode(expiredError, 'store-lock-lost') && expiredError.details?.reason === 'expired',
      'an expired lock is detected at the commit point')
    check(await readFile(expiredFile, 'utf8') === original, 'an expired lock refuses the rename')
    check((await tempFiles(dir)).length === 0, 'an expired-lock temporary file is removed')

    const afterRename = join(dir, 'after-rename.json')
    await writeFile(afterRename, original, 'utf8')
    const afterError = await errorOf(() => withStoreLock(afterRename, () => atomicWriteFile(afterRename, jsonText({ committed: true }), {
      hooks: {
        afterRename: async ({ target }) => {
          await rm(`${target}.lock`, { recursive: true, force: true })
        },
      },
    })))
    check(hasCode(afterError, 'store-lock-lost') && afterError.details?.committed === true,
      'losing the lock after rename is reported with committed:true')
    check(JSON.parse(await readFile(afterRename, 'utf8')).committed === true,
      'the post-rename lock loss does not roll back the committed rename')

    const abortedAfterRename = join(dir, 'aborted-after-rename.json')
    await writeFile(abortedAfterRename, original, 'utf8')
    const afterAbort = new AbortController()
    const abortAfterError = await errorOf(() => updateJsonFile(abortedAfterRename, () => ({ committed: true }), {
      signal: afterAbort.signal,
      hooks: {
        afterRename: () => {
          afterAbort.abort()
        },
      },
    }))
    check(hasCode(abortAfterError, 'store-aborted') && abortAfterError.details?.committed === true,
      'an abort after rename is reported as store-aborted with committed:true')
    check(JSON.parse(await readFile(abortedAfterRename, 'utf8')).committed === true,
      'the post-rename abort does not roll back the committed rename')

    const domainLock = join(dir, 'domain.lock-target')
    const sidecar = join(dir, 'sidecar.json')
    await writeFile(sidecar, original, 'utf8')
    const sidecarHeld = await withStoreLock(domainLock, async (lock) => {
      const expectedSidecar = await fileFingerprint(sidecar)
      await atomicWriteFile(sidecar, jsonText({ via: 'designated-lock' }), { lock, expected: expectedSidecar })
      return lock.diagnostics().held
    })
    check(sidecarHeld === true && JSON.parse(await readFile(sidecar, 'utf8')).via === 'designated-lock',
      'an explicit lock context guards a write to another managed file')

    const sidecarLost = join(dir, 'sidecar-lost.json')
    await writeFile(sidecarLost, original, 'utf8')
    const sidecarLostError = await errorOf(() => withStoreLock(domainLock, async (lock) => {
      await atomicWriteFile(sidecarLost, jsonText({ lost: true }), {
        lock,
        hooks: {
          beforeRename: async () => {
            await rm(lock.lockfile, { recursive: true, force: true })
          },
        },
      })
    }))
    check(hasCode(sidecarLostError, 'store-lock-lost') && await readFile(sidecarLost, 'utf8') === original,
      'a lost designated lock also refuses a write to a secondary managed file')
    check((await tempFiles(dir)).length === 0, 'the secondary-file lost-lock temporary is removed')

    const staleContextFile = join(dir, 'stale-context.json')
    await writeFile(staleContextFile, original, 'utf8')
    let releasedContext
    await withStoreLock(staleContextFile, async (lock) => {
      releasedContext = lock
    })
    const staleContextError = await errorOf(() => atomicWriteFile(staleContextFile, jsonText({ late: true }), {
      lock: releasedContext,
    }))
    check(hasCode(staleContextError, 'store-lock-lost') && staleContextError.details?.reason === 'not-held',
      'a lock context reused outside its scope is refused')
    check(await readFile(staleContextFile, 'utf8') === original, 'a refused late context does not write')

    const compromisedFile = join(dir, 'compromised.json')
    await writeFile(compromisedFile, original, 'utf8')
    let compromisedSeen
    const compromisedError = await errorOf(() => withStoreLock(compromisedFile, async (lock) => {
      await rm(lock.lockfile, { recursive: true, force: true })
      const aborted = await new Promise(resolvePromise => {
        if (lock.signal.aborted) {
          resolvePromise(true)
          return
        }
        const timer = setTimeout(() => resolvePromise(false), 4_000)
        lock.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolvePromise(true)
        }, { once: true })
      })
      compromisedSeen = {
        aborted,
        lost: lock.lost,
        compromised: lock.compromised !== null,
        held: lock.held,
        reason: lock.lostReason,
      }
      return 'operation-finished'
    }, { staleMs: 5_000, updateMs: 1_000, retries: 0 }))
    check(hasCode(compromisedError, 'store-lock-lost')
      && compromisedSeen?.aborted === true
      && compromisedSeen.lost === true
      && compromisedSeen.compromised === true
      && compromisedSeen.held === false
      && compromisedSeen.reason === 'compromised',
    'a removed lock triggers onCompromised, aborts the context signal and fails the scope')
    check(await readFile(compromisedFile, 'utf8') === original, 'the compromised operation leaves the file untouched')

    const lockedMissing = join(dir, 'locked-missing.json')
    const missingHolder = await holdLock(lockedMissing)
    const busyMissing = await errorOf(() => updateJsonFile(lockedMissing, () => ({ created: true }), { retries: 0 }))
    check(hasCode(busyMissing, 'store-locked') && !(await pathExists(lockedMissing)),
      'a busy lock does not create the missing target')
    missingHolder.release()
    await missingHolder.settle()

    const lockedCorrupt = join(dir, 'locked-corrupt.json')
    await writeFile(lockedCorrupt, '{ nope', 'utf8')
    const corruptHolder = await holdLock(lockedCorrupt)
    const busyCorrupt = await errorOf(() => updateJsonFile(lockedCorrupt, () => ({ ok: true }), { retries: 0 }))
    check(hasCode(busyCorrupt, 'store-locked') && await readFile(lockedCorrupt, 'utf8') === '{ nope',
      'a busy lock does not overwrite a corrupt file')
    corruptHolder.release()
    await corruptHolder.settle()
  }

  // -------------------------------------------------------------------------
  // 7. Explicit backup recovery: evidence, refusal and no automatic fallback.
  // -------------------------------------------------------------------------
  {
    const dir = join(scratch, 'restore')
    await mkdir(dir, { recursive: true })
    const backupDoc = { version: 1, revision: 4, entries: ['kept'] }
    const validate = value => {
      if (value?.version !== 1 || !Array.isArray(value.entries)) {
        throw storeError(STORE_STATUS.corrupt, 'store-corrupt', 'backup schema rejected')
      }
      return value
    }

    const target = join(dir, 'memory.json')
    const backup = join(dir, 'memory.json.bak')
    await writeFile(backup, jsonText(backupDoc), 'utf8')
    await writeFile(target, '{ broken', 'utf8')
    const expected = await fileFingerprint(target)
    const restored = await restoreJsonBackup(target, backup, { expected, validate })
    check(restored.committed === true && restored.written === true && restored.value.revision === 4,
      'explicit restore commits a validated backup')
    check(JSON.stringify(JSON.parse(await readFile(target, 'utf8'))) === JSON.stringify(backupDoc),
      'the restored target contains the backup document')
    check(restored.backupFingerprint.sha256 === (await fileFingerprint(backup)).sha256,
      'restore reports the verified backup fingerprint')

    const staleTarget = join(dir, 'stale.json')
    const staleBackup = join(dir, 'stale.json.bak')
    await writeFile(staleBackup, jsonText(backupDoc), 'utf8')
    await writeFile(staleTarget, '{ first broken', 'utf8')
    const staleExpected = await fileFingerprint(staleTarget)
    await writeFile(staleTarget, '{ second broken', 'utf8')
    const staleError = await errorOf(() => restoreJsonBackup(staleTarget, staleBackup, { expected: staleExpected, validate }))
    check(hasCode(staleError, 'store-conflict') && await readFile(staleTarget, 'utf8') === '{ second broken',
      'restore refuses when the damaged target changed after diagnosis')

    const healthyTarget = join(dir, 'healthy.json')
    await writeFile(healthyTarget, jsonText({ version: 1, entries: ['current'] }), 'utf8')
    const healthyExpected = await fileFingerprint(healthyTarget)
    const healthyError = await errorOf(() => restoreJsonBackup(healthyTarget, backup, { expected: healthyExpected, validate }))
    check(hasCode(healthyError, 'store-restore-refused'),
      'restore refuses a target that still parses without explicit damage evidence')
    check(await readFile(healthyTarget, 'utf8') === jsonText({ version: 1, entries: ['current'] }),
      'a refused restore leaves the healthy target untouched')

    const schemaTarget = join(dir, 'schema.json')
    await writeFile(schemaTarget, jsonText({ version: 99, entries: ['unknown'] }), 'utf8')
    const schemaExpected = await fileFingerprint(schemaTarget)
    const schemaRestored = await restoreJsonBackup(schemaTarget, backup, {
      expected: schemaExpected,
      validate,
      isDamaged: value => value?.version !== 1,
    })
    check(schemaRestored.value.revision === 4,
      'a documented isDamaged predicate allows explicit recovery of schema-invalid JSON')

    const badBackupTarget = join(dir, 'bad-backup.json')
    const badBackup = join(dir, 'bad-backup.json.bak')
    await writeFile(badBackupTarget, '{ broken', 'utf8')
    await writeFile(badBackup, '{ also broken', 'utf8')
    const badBackupExpected = await fileFingerprint(badBackupTarget)
    const badBackupError = await errorOf(() => restoreJsonBackup(badBackupTarget, badBackup, {
      expected: badBackupExpected,
      validate,
    }))
    check(hasCode(badBackupError, 'store-corrupt') && await readFile(badBackupTarget, 'utf8') === '{ broken',
      'an unparseable backup is refused and the damaged target stays untouched')

    const rejectedTarget = join(dir, 'rejected-backup.json')
    const rejectedBackup = join(dir, 'rejected-backup.json.bak')
    await writeFile(rejectedTarget, '{ broken', 'utf8')
    await writeFile(rejectedBackup, jsonText({ version: 1, entries: 'not-an-array' }), 'utf8')
    const rejectedExpected = await fileFingerprint(rejectedTarget)
    const rejectedError = await errorOf(() => restoreJsonBackup(rejectedTarget, rejectedBackup, {
      expected: rejectedExpected,
      validate,
    }))
    check(hasCode(rejectedError, 'store-corrupt') && await readFile(rejectedTarget, 'utf8') === '{ broken',
      'a backup rejected by validate is never written')

    const missingBackupTarget = join(dir, 'missing-backup.json')
    await writeFile(missingBackupTarget, '{ broken', 'utf8')
    const missingBackupExpected = await fileFingerprint(missingBackupTarget)
    const missingBackupError = await errorOf(() => restoreJsonBackup(missingBackupTarget, join(dir, 'none.json.bak'), {
      expected: missingBackupExpected,
      validate,
    }))
    check(hasCode(missingBackupError, 'store-unreadable') && await readFile(missingBackupTarget, 'utf8') === '{ broken',
      'a missing backup is refused without touching the target')

    const changedBackupTarget = join(dir, 'changed-backup.json')
    const changedBackup = join(dir, 'changed-backup.json.bak')
    await writeFile(changedBackupTarget, '{ broken', 'utf8')
    await writeFile(changedBackup, jsonText(backupDoc), 'utf8')
    const oldBackupFingerprint = await fileFingerprint(changedBackup)
    await writeFile(changedBackup, jsonText({ version: 1, revision: 5, entries: [] }), 'utf8')
    const changedTargetExpected = await fileFingerprint(changedBackupTarget)
    const changedBackupError = await errorOf(() => restoreJsonBackup(changedBackupTarget, changedBackup, {
      expected: changedTargetExpected,
      expectedBackup: oldBackupFingerprint,
      validate,
    }))
    check(hasCode(changedBackupError, 'store-conflict') && await readFile(changedBackupTarget, 'utf8') === '{ broken',
      'restore refuses when the backup changed after diagnosis')

    const autoTarget = join(dir, 'auto.json')
    const autoBackup = join(dir, 'auto.json.bak')
    await writeFile(autoTarget, '{ broken', 'utf8')
    await writeFile(autoBackup, jsonText(backupDoc), 'utf8')
    check(await rejectsWithCode(() => readJsonFile(autoTarget), 'store-corrupt'),
      'a read never falls back to the backup')
    check(await rejectsWithCode(() => updateJsonFile(autoTarget, () => backupDoc), 'store-corrupt'),
      'an update never falls back to the backup')
    check(await readFile(autoTarget, 'utf8') === '{ broken',
      'the damaged file stays in place until restore is explicitly requested')
    const autoExpected = await fileFingerprint(autoTarget)
    const autoHolder = await holdLock(autoTarget)
    const busyRestore = await errorOf(() => restoreJsonBackup(autoTarget, autoBackup, {
      expected: autoExpected,
      validate,
      retries: 0,
    }))
    check(hasCode(busyRestore, 'store-locked') && await readFile(autoTarget, 'utf8') === '{ broken',
      'restore waits for the same canonical lock and refuses when it is busy')
    autoHolder.release()
    await autoHolder.settle()
    const explicit = await restoreJsonBackup(autoTarget, autoBackup, { expected: autoExpected, validate })
    check(explicit.value.revision === 4, 'the same explicit restore succeeds once the lock is available')

    const fromMissingTarget = join(dir, 'from-missing.json')
    const fromMissing = await restoreJsonBackup(fromMissingTarget, backup, { expected: null, validate })
    check(fromMissing.value.revision === 4 && await pathExists(fromMissingTarget),
      'an explicit restore may recreate an observed-missing target from a validated backup')
  }

  // -------------------------------------------------------------------------
  // 8. Global cleanup check: no temporary files or lock directories survive.
  // -------------------------------------------------------------------------
  {
    const leftovers = []
    async function walk(dir) {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch (error) {
        if (error?.code === 'ENOENT') return
        throw error
      }
      for (const entry of entries) {
        if (entry.name.endsWith('.tmp') || entry.name.endsWith('.lock')) {
          leftovers.push(relative(scratch, join(dir, entry.name)))
        }
        if (entry.isDirectory()) await walk(join(dir, entry.name))
      }
    }
    await walk(scratch)
    check(leftovers.length === 0, `no temporary files or lock directories remain after the suite (${leftovers.join(', ')})`)
  }
} finally {
  await rm(scratch, { recursive: true, force: true })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — file store locks, transactions, conflicts, fault injection and recovery passed')
