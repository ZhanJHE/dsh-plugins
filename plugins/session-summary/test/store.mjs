/**
 * Session-summary cache and handoff-file checks. Runs against a scratch
 * directory under the OS temp directory.
 * Run: node plugins/session-summary/test/store.mjs
 */
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  CACHE_VERSION,
  createSummaryStore,
  handoffFile,
  MAX_RECORDS,
  parseCache,
  readCache,
  RETENTION_MS,
} from '../store.js'
import { withStoreLock } from '../../../shared/file-store.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-session-summary-'))
const cacheFile = join(scratch, 'session-summaries.json')
const handoffDir = join(scratch, 'handoffs')
let clock = Date.UTC(2026, 0, 2, 0, 0, 0)
const store = createSummaryStore({ cacheFile, handoffDir, now: () => clock })
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function errorCode(promise) {
  try {
    await promise
    return 'no-error'
  } catch (error) {
    return error?.code ?? error?.name ?? 'unknown'
  }
}

async function errorOf(promise) {
  try {
    await promise
    return null
  } catch (error) {
    return error
  }
}

const childExit = child => new Promise((resolvePromise, rejectPromise) => {
  child.on('error', rejectPromise)
  child.on('close', code => resolvePromise(code))
})

async function holdLock(target) {
  let enteredResolve
  let release
  const entered = new Promise(resolvePromise => { enteredResolve = resolvePromise })
  const holding = withStoreLock(target, async () => {
    enteredResolve()
    await new Promise(resolvePromise => { release = resolvePromise })
  })
  await entered
  return {
    release: () => { release() },
    settle: () => holding,
  }
}

function record(sessionId, index = 0) {
  return {
    version: CACHE_VERSION,
    sessionId,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    summary: {
      goal: ['goal'],
      recentReplies: [],
      tools: [],
      files: [],
      errors: [],
      unfinished: [],
      stats: { events: 0 },
    },
  }
}

function recordAt(sessionId, ms, title) {
  const base = record(sessionId, 0)
  return {
    ...base,
    createdAt: new Date(ms).toISOString(),
    ...(title === undefined ? {} : { title }),
  }
}

function makeStore(label, options = {}) {
  const dir = join(scratch, label)
  const cacheFile = join(dir, 'session-summaries.json')
  const handoffDir = join(dir, 'handoffs')
  const create = (extra = {}) => createSummaryStore({
    cacheFile,
    handoffDir,
    now: () => clock,
    ...options,
    ...extra,
  })
  return { dir, cacheFile, handoffDir, create, store: create() }
}

function seedCache(target, records) {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify({ version: CACHE_VERSION, records }, null, 2)}\n`, 'utf8')
}

check(await store.get('missing') === null, 'missing cache reads as null')
check(!existsSync(cacheFile), 'reading does not create the cache file')

await store.save(record('s1', 1))
check((await store.get('s1'))?.sessionId === 's1', 'saved record can be read')
await store.save(record('s1', 2))
check((await store.get('s1'))?.createdAt === record('s1', 2).createdAt, 'saving the same session replaces the record')

await Promise.all([store.save(record('s2', 3)), store.save(record('s3', 4))])
check((await store.get('s2'))?.sessionId === 's2' && (await store.get('s3'))?.sessionId === 's3',
  'concurrent saves both persist')

// Cache document validation.
check(parseCache({ version: CACHE_VERSION, records: [] }).records.length === 0, 'empty cache parses')
check(await errorCode(store.save({ ...record('bad'), version: 99 })) === 'invalid-record', 'invalid record is rejected')

// Bounded record count.
const seeded = Array.from({ length: MAX_RECORDS }, (_, index) => record(`seed-${index}`, index))
writeFileSync(cacheFile, `${JSON.stringify({ version: CACHE_VERSION, records: seeded }, null, 2)}\n`, 'utf8')
await store.save(record('newest', MAX_RECORDS + 10))
const bounded = await readCache(cacheFile)
check(bounded.records.length === MAX_RECORDS, `cache keeps ${MAX_RECORDS} records (got ${bounded.records.length})`)
check(!bounded.records.some(item => item.sessionId === 'seed-0'), 'oldest record is dropped')
check(bounded.records.some(item => item.sessionId === 'newest'), 'new record is retained')

// Corrupt cache is reported and never overwritten.
writeFileSync(cacheFile, '{broken', 'utf8')
check(await errorCode(store.get('s1')) === 'store-corrupt', 'corrupt cache fails reads')
check(await errorCode(store.save(record('s4', 20))) === 'store-corrupt', 'corrupt cache blocks writes')
check(readFileSync(cacheFile, 'utf8') === '{broken', 'corrupt cache stays byte-identical')
writeFileSync(cacheFile, `${JSON.stringify({ version: CACHE_VERSION, records: [] }, null, 2)}\n`, 'utf8')

// Handoff file names are safe and distinguish odd session ids.
const odd = handoffFile('../a:b*c', handoffDir)
check(!basename(odd).includes(':'), 'handoff file name has no reserved colon')
check(!basename(odd).includes('*'), 'handoff file name has no wildcard')
check(odd.endsWith('.md'), 'handoff file ends with .md')
check(handoffFile('a:b', handoffDir) !== handoffFile('a/b', handoffDir), 'hash separates distinct odd ids')

const first = await store.writeHandoff('session/one', '# first\n')
check(existsSync(first), 'handoff file is created')
check(readFileSync(first, 'utf8') === '# first\n', 'handoff content is exact')
check(first === handoffFile('session/one', handoffDir), 'returned handoff path is deterministic')
if (process.platform !== 'win32') {
  check((statSync(first).mode & 0o777) === 0o600, 'handoff file mode is 0600')
}
const second = await store.writeHandoff('session/one', '# second\n')
check(first === second && readFileSync(second, 'utf8') === '# second\n', 'same session handoff is replaced atomically')
check(readdirSync(handoffDir).filter(name => name.endsWith('.tmp')).length === 0, 'no handoff temp files remain')
check(readdirSync(handoffDir).filter(name => name.endsWith('.md')).length === 3,
  'each handoff keeps a timestamped snapshot beside the latest file')
const removed = await store.remove('session/one')
check(removed.removedFiles === 3, 'session removal deletes latest and snapshot handoffs')
check(readdirSync(handoffDir).filter(name => name.endsWith('.md')).length === 0,
  'no handoff for the removed session remains')
await store.save(record('to-clear', 30))
await store.writeHandoff('to-clear', '# clear me\n')
const cleared = await store.clearAll()
check(cleared.removedRecords === 1 && cleared.removedFiles === 2, 'clearAll removes summary records and handoff files')

if (process.platform !== 'win32') {
  check((statSync(cacheFile).mode & 0o777) === 0o600, 'cache file mode is 0600')
}

// ---------------------------------------------------------------------------
// Unified transactional store: independent instances/processes, conflicts,
// failure injection, multi-file commit boundaries and managed deletion.
// ---------------------------------------------------------------------------

// Two independent stores retain different concurrent saves.
const instances = makeStore('instances')
const instancesB = instances.create()
await Promise.all([
  instances.store.save(record('inst-a', 1)),
  instancesB.save(record('inst-b', 2)),
])
const instancesCache = await readCache(instances.cacheFile)
check(instancesCache.records.some(item => item.sessionId === 'inst-a')
  && instancesCache.records.some(item => item.sessionId === 'inst-b'),
  'two independent stores retain concurrent saves of different sessions')

// Same-record saves serialize to one complete record (no mixed fields).
const sameInstance = makeStore('same-instance')
const sameInstanceB = sameInstance.create()
const sameOne = { ...record('same-inst', 1), title: 'one' }
const sameTwo = { ...record('same-inst', 2), title: 'two' }
await Promise.all([sameInstance.store.save(sameOne), sameInstanceB.save(sameTwo)])
const sameFinal = (await readCache(sameInstance.cacheFile)).records.find(item => item.sessionId === 'same-inst')
check(sameFinal !== undefined
  && ((sameFinal.title === 'one' && sameFinal.createdAt === sameOne.createdAt)
    || (sameFinal.title === 'two' && sameFinal.createdAt === sameTwo.createdAt)),
  'concurrent same-record saves serialize to one complete record')

// Combined saveHandoff on two independent stores merges both sessions.
const handoffInstances = makeStore('handoff-instances')
const handoffInstancesB = handoffInstances.create()
await Promise.all([
  handoffInstances.store.saveHandoff(record('hand-a', 1), '# A\n'),
  handoffInstancesB.saveHandoff(record('hand-b', 2), '# B\n'),
])
const handoffInstancesCache = await readCache(handoffInstances.cacheFile)
check(handoffInstancesCache.records.some(item => item.sessionId === 'hand-a')
  && handoffInstancesCache.records.some(item => item.sessionId === 'hand-b'),
  'two independent stores retain concurrent combined saveHandoff records')
check(readFileSync(handoffFile('hand-a', handoffInstances.handoffDir), 'utf8') === '# A\n'
  && readFileSync(handoffFile('hand-b', handoffInstances.handoffDir), 'utf8') === '# B\n',
  'concurrent combined saveHandoff writes both latest handoff files')

// Real independent Node processes write records and handoffs through one lock.
const storeUrl = new URL('../store.js', import.meta.url).href
const cp = makeStore('cross-process')
const cpWorkers = 4
const cpPerWorker = 5
const cpCreatedAt = new Date(clock - 60_000).toISOString()
const cpCodeFor = worker => [
  `import { createSummaryStore } from ${JSON.stringify(storeUrl)}`,
  `const store = createSummaryStore({ cacheFile: ${JSON.stringify(cp.cacheFile)}, handoffDir: ${JSON.stringify(cp.handoffDir)},`,
  `  now: () => ${JSON.stringify(clock)}, lockOptions: { retries: 800, minTimeoutMs: 5, maxTimeoutMs: 25 } })`,
  `const worker = ${JSON.stringify(`w${worker}`)}`,
  `function makeRecord(sessionId) { return { version: 1, sessionId, createdAt: ${JSON.stringify(cpCreatedAt)}, title: worker,`,
  '  summary: { goal: ["goal"], recentReplies: [], tools: [], files: [], errors: [], unfinished: [], stats: { events: 0 } } } }',
  `for (let i = 0; i < ${cpPerWorker}; i += 1) {`,
  '  const id = "cp-" + worker + "-" + i',
  '  await store.saveHandoff(makeRecord(id), "# handoff " + id)',
  '}',
].join('\n')
const cpChildren = Array.from({ length: cpWorkers }, (_, worker) => spawn(
  process.execPath,
  ['--input-type=module', '-e', cpCodeFor(worker)],
  { stdio: 'inherit' },
))
const cpExits = await Promise.all(cpChildren.map(childExit))
check(cpExits.every(code => code === 0), 'session-summary cross-process workers exit cleanly')
const cpCache = await readCache(cp.cacheFile)
check(cpCache.records.length === cpWorkers * cpPerWorker,
  `session-summary cross-process saves all records (got ${cpCache.records.length})`)
let cpFilesOk = true
for (let worker = 0; worker < cpWorkers; worker += 1) {
  for (let index = 0; index < cpPerWorker; index += 1) {
    const id = `cp-w${worker}-${index}`
    const latest = handoffFile(id, cp.handoffDir)
    if (!existsSync(latest) || readFileSync(latest, 'utf8') !== `# handoff ${id}`) cpFilesOk = false
  }
}
check(cpFilesOk, 'session-summary cross-process combined saveHandoff writes every latest file')

// Two processes racing on the same session serialize their cache + handoff
// pair, so the surviving record and latest file belong to the same operation.
const cpSame = makeStore('cross-process-same')
const cpSameCodeFor = worker => [
  `import { createSummaryStore } from ${JSON.stringify(storeUrl)}`,
  `const store = createSummaryStore({ cacheFile: ${JSON.stringify(cpSame.cacheFile)}, handoffDir: ${JSON.stringify(cpSame.handoffDir)},`,
  `  now: () => ${JSON.stringify(clock)}, lockOptions: { retries: 800, minTimeoutMs: 5, maxTimeoutMs: 25 } })`,
  `const worker = ${JSON.stringify(`w${worker}`)}`,
  'const record = { version: 1, sessionId: "same", createdAt: ' + JSON.stringify(cpCreatedAt) + ', title: worker,',
  '  summary: { goal: ["goal"], recentReplies: [], tools: [], files: [], errors: [], unfinished: [], stats: { events: 0 } } }',
  'await store.saveHandoff(record, "# from " + worker)',
].join('\n')
const cpSameChildren = [0, 1].map(worker => spawn(
  process.execPath,
  ['--input-type=module', '-e', cpSameCodeFor(worker)],
  { stdio: 'inherit' },
))
const cpSameExits = await Promise.all(cpSameChildren.map(childExit))
check(cpSameExits.every(code => code === 0), 'same-session cross-process workers exit cleanly')
const cpSameRecord = (await readCache(cpSame.cacheFile)).records.find(item => item.sessionId === 'same')
const cpSameLatest = readFileSync(handoffFile('same', cpSame.handoffDir), 'utf8')
check(cpSameRecord !== undefined
  && ((cpSameRecord.title === 'w0' && cpSameLatest === '# from w0')
    || (cpSameRecord.title === 'w1' && cpSameLatest === '# from w1')),
  'same-session cross-process saveHandoff keeps record and latest from one serialized operation')

// Corrupt JSON, unknown versions and unreadable paths keep existing codes and
// original bytes/entries.
const corruptAgain = makeStore('corrupt-again')
mkdirSync(corruptAgain.dir, { recursive: true })
writeFileSync(corruptAgain.cacheFile, '{broken', 'utf8')
check(await errorCode(corruptAgain.store.get('x')) === 'store-corrupt', 'corrupt cache fails reads as store-corrupt')
check(await errorCode(corruptAgain.store.save(record('x', 1))) === 'store-corrupt',
  'corrupt cache blocks saves as store-corrupt')
check(readFileSync(corruptAgain.cacheFile, 'utf8') === '{broken', 'corrupt cache stays byte-identical')
const unknownVersion = makeStore('unknown-version')
mkdirSync(unknownVersion.dir, { recursive: true })
writeFileSync(unknownVersion.cacheFile, `${JSON.stringify({ version: 2, records: [] }, null, 2)}\n`, 'utf8')
const unknownVersionBytes = readFileSync(unknownVersion.cacheFile, 'utf8')
check(await errorCode(unknownVersion.store.get('x')) === 'store-corrupt', 'unknown cache version is store-corrupt')
check(await errorCode(unknownVersion.store.save(record('x', 1))) === 'store-corrupt',
  'unknown cache version blocks saves as store-corrupt')
check(readFileSync(unknownVersion.cacheFile, 'utf8') === unknownVersionBytes,
  'unknown cache version stays byte-identical')
const unreadableCache = makeStore('unreadable-cache')
mkdirSync(unreadableCache.cacheFile, { recursive: true })
check(await errorCode(unreadableCache.store.get('x')) === 'store-unreadable',
  'unreadable cache maps to store-unreadable on read')
check(await errorCode(unreadableCache.store.save(record('x', 1))) === 'store-unreadable',
  'unreadable cache maps to store-unreadable on save')
check(statSync(unreadableCache.cacheFile).isDirectory(), 'unreadable cache path is not replaced')

// Cache write/rename failure and external-edit conflict keep original bytes.
const cacheWriteFail = makeStore('cache-write-fail')
seedCache(cacheWriteFail.cacheFile, [record('keep', 1)])
const cacheWriteOriginal = readFileSync(cacheWriteFail.cacheFile, 'utf8')
const cacheWriteFailStore = cacheWriteFail.create({
  hooks: {
    writeTemp: async ({ target }) => {
      if (!basename(target).endsWith('session-summaries.json')) return
      throw Object.assign(new Error('simulated temp write failure'), { code: 'EIO' })
    },
  },
})
const cacheWriteError = await errorOf(cacheWriteFailStore.save(record('new', 2)))
check(cacheWriteError?.code === 'store-write-failed' && cacheWriteError.storeCode === 'store-write-failed',
  'cache temporary-write failure maps to store-write-failed')
check(readFileSync(cacheWriteFail.cacheFile, 'utf8') === cacheWriteOriginal,
  'cache temporary-write failure keeps original bytes')
const cacheWriteHandoffError = await errorOf(cacheWriteFailStore.saveHandoff(record('new-handoff', 3), '# never\n'))
check(cacheWriteHandoffError?.code === 'store-write-failed'
  && !existsSync(handoffFile('new-handoff', cacheWriteFail.handoffDir)),
  'a cache failure in saveHandoff prevents any handoff file from being written')

const cacheRenameFail = makeStore('cache-rename-fail')
seedCache(cacheRenameFail.cacheFile, [record('keep', 1)])
const cacheRenameOriginal = readFileSync(cacheRenameFail.cacheFile, 'utf8')
const cacheRenameFailStore = cacheRenameFail.create({
  hooks: {
    rename: async ({ target }) => {
      if (!basename(target).endsWith('session-summaries.json')) return
      throw Object.assign(new Error('simulated cache rename failure'), { code: 'EPERM' })
    },
  },
})
const cacheRenameError = await errorOf(cacheRenameFailStore.save(record('new', 2)))
check(cacheRenameError?.code === 'store-write-failed' && cacheRenameError.storeCode === 'store-write-failed',
  'cache rename failure maps to store-write-failed')
check(readFileSync(cacheRenameFail.cacheFile, 'utf8') === cacheRenameOriginal,
  'cache rename failure keeps original bytes')
check(readdirSync(cacheRenameFail.dir).filter(name => name.endsWith('.tmp')).length === 0,
  'cache rename failure removes its temporary file')

const externalBytes = `${JSON.stringify({ version: CACHE_VERSION, records: [record('external', 1)] }, null, 2)}\n`
const cacheConflict = makeStore('cache-conflict')
seedCache(cacheConflict.cacheFile, [record('keep', 1)])
const cacheConflictStore = cacheConflict.create({
  hooks: {
    beforeRename: ({ target }) => {
      if (basename(target).endsWith('session-summaries.json')) writeFileSync(cacheConflict.cacheFile, externalBytes, 'utf8')
    },
  },
})
const cacheConflictError = await errorOf(cacheConflictStore.save(record('new', 2)))
check(cacheConflictError?.code === 'store-write-failed' && cacheConflictError.storeCode === 'store-conflict',
  'external cache edit before rename maps to a store-write-failed conflict')
check(readFileSync(cacheConflict.cacheFile, 'utf8') === externalBytes,
  'a conflicting external cache edit is never overwritten')

// Lock timeout waits for the budget, maps to store-write-failed, leaves bytes
// untouched, and succeeds after release.
const timeoutStore = makeStore('lock-timeout', {
  lockOptions: { timeoutMs: 90, minTimeoutMs: 10, maxTimeoutMs: 50 },
})
seedCache(timeoutStore.cacheFile, [record('keep', 1)])
const timeoutOriginal = readFileSync(timeoutStore.cacheFile, 'utf8')
const timeoutHolder = await holdLock(timeoutStore.cacheFile)
const timeoutStarted = Date.now()
const timeoutError = await errorOf(timeoutStore.store.save(record('new', 2)))
check(timeoutError?.code === 'store-write-failed' && timeoutError.storeCode === 'store-locked',
  'summary lock timeout maps to store-write-failed')
check(Date.now() - timeoutStarted >= 50, 'the timed-out summary save waited for its lock budget')
check(readFileSync(timeoutStore.cacheFile, 'utf8') === timeoutOriginal,
  'a lock timeout leaves the cache bytes untouched')
timeoutHolder.release()
await timeoutHolder.settle()
await timeoutStore.store.save(record('new', 2))
check((await timeoutStore.store.get('new'))?.sessionId === 'new',
  'summary save succeeds after the lock holder releases')

// Handoff latest failure: snapshot is rolled back, previous latest intact,
// retry adds the snapshot and replaces latest.
const partialLatest = makeStore('partial-latest')
await partialLatest.store.save(record('same', 1))
await partialLatest.store.writeHandoff('same', '# old\n')
const partialLatestPath = handoffFile('same', partialLatest.handoffDir)
const partialOldLatest = readFileSync(partialLatestPath, 'utf8')
const partialMdCount = () => readdirSync(partialLatest.handoffDir).filter(name => name.endsWith('.md')).length
check(partialMdCount() === 2, 'handoff setup has one snapshot and one latest file')
const failLatestStore = partialLatest.create({
  hooks: {
    rename: async ({ temp, target }) => {
      if (basename(target) === basename(partialLatestPath)) {
        throw Object.assign(new Error('simulated latest rename failure'), { code: 'EPERM' })
      }
      renameSync(temp, target)
    },
  },
})
const latestError = await errorOf(failLatestStore.writeHandoff('same', '# new\n'))
check(latestError?.code === 'handoff-write-failed', 'latest handoff write failure maps to handoff-write-failed')
check(readFileSync(partialLatestPath, 'utf8') === partialOldLatest, 'latest handoff failure keeps previous latest bytes')
check(partialMdCount() === 2, 'latest handoff failure rolls back its new snapshot')
check(readdirSync(partialLatest.handoffDir).filter(name => name.endsWith('.tmp')).length === 0,
  'latest handoff failure removes its temporary file')
const retriedHandoff = await partialLatest.store.writeHandoff('same', '# new\n')
check(retriedHandoff === partialLatestPath && readFileSync(partialLatestPath, 'utf8') === '# new\n',
  'retrying writeHandoff after a latest failure succeeds')
check(partialMdCount() === 3, 'the retried handoff adds a snapshot and replaces latest')

// Combined saveHandoff: the cache commits first; a latest failure is reported
// as a partial failure with the new cache record kept and latest old.
const partialCombined = makeStore('partial-combined')
await partialCombined.store.save(record('same', 1))
await partialCombined.store.writeHandoff('same', '# old combined\n')
const partialCombinedPath = handoffFile('same', partialCombined.handoffDir)
const combinedOldLatest = readFileSync(partialCombinedPath, 'utf8')
const combinedMdCount = () => readdirSync(partialCombined.handoffDir).filter(name => name.endsWith('.md')).length
const failCombinedStore = partialCombined.create({
  hooks: {
    rename: async ({ temp, target }) => {
      if (basename(target) === basename(partialCombinedPath)) {
        throw Object.assign(new Error('simulated combined latest failure'), { code: 'EPERM' })
      }
      renameSync(temp, target)
    },
  },
})
const combinedError = await errorOf(failCombinedStore.saveHandoff(
  { ...record('same', 50), title: 'new' },
  '# new combined\n',
))
check(combinedError?.code === 'handoff-write-failed', 'combined handoff failure maps to handoff-write-failed')
check(combinedError?.details?.cacheCommitted === true && combinedError?.details?.stage === 'latest',
  'combined handoff failure records its partial commit boundary')
check((await partialCombined.store.get('same'))?.title === 'new',
  'combined handoff failure keeps the cache record committed before the handoff attempt')
check(readFileSync(partialCombinedPath, 'utf8') === combinedOldLatest,
  'combined handoff failure keeps the previous latest bytes')
check(combinedMdCount() === 2, 'combined handoff failure rolls back its new snapshot')
const combinedRecovered = await partialCombined.store.saveHandoff(
  { ...record('same', 51), title: 'recovered' },
  '# recovered\n',
)
check(combinedRecovered === partialCombinedPath
  && readFileSync(partialCombinedPath, 'utf8') === '# recovered\n'
  && (await partialCombined.store.get('same'))?.title === 'recovered',
  'retrying saveHandoff repairs the cache record and latest handoff')

// Snapshot failure after a cache commit: cache updated, latest old, no new
// snapshot, retry works.
const partialSnapshot = makeStore('partial-snapshot')
await partialSnapshot.store.save(record('same', 1))
await partialSnapshot.store.writeHandoff('same', '# old snapshot\n')
const partialSnapshotLatest = handoffFile('same', partialSnapshot.handoffDir)
const snapshotOldLatest = readFileSync(partialSnapshotLatest, 'utf8')
const snapshotStem = basename(partialSnapshotLatest).replace(/\.md$/u, '')
const snapshotMdCount = () => readdirSync(partialSnapshot.handoffDir).filter(name => name.endsWith('.md')).length
const failSnapshotStore = partialSnapshot.create({
  hooks: {
    rename: async ({ temp, target }) => {
      if (basename(target).startsWith(`${snapshotStem}-`)) {
        throw Object.assign(new Error('simulated snapshot rename failure'), { code: 'EPERM' })
      }
      renameSync(temp, target)
    },
  },
})
const snapshotError = await errorOf(failSnapshotStore.saveHandoff(record('same', 60), '# new snapshot\n'))
check(snapshotError?.code === 'handoff-write-failed' && snapshotError?.details?.stage === 'snapshot'
  && snapshotError?.details?.cacheCommitted === true,
  'snapshot failure after cache commit is reported as a partial handoff-write-failed')
check((await partialSnapshot.store.get('same'))?.createdAt === record('same', 60).createdAt,
  'snapshot failure after cache commit keeps the new cache record')
check(readFileSync(partialSnapshotLatest, 'utf8') === snapshotOldLatest,
  'snapshot failure keeps the previous latest handoff bytes')
check(snapshotMdCount() === 2, 'snapshot failure writes no snapshot or latest')
await partialSnapshot.store.saveHandoff(record('same', 61), '# snapshot retry\n')
check(readFileSync(partialSnapshotLatest, 'utf8') === '# snapshot retry\n',
  'retrying saveHandoff after a snapshot failure succeeds')

// Rollback failure leaves a managed orphan snapshot; a later remove cleans it.
const rollbackFail = makeStore('partial-rollback')
await rollbackFail.store.saveHandoff(record('same', 1), '# old rollback\n')
const rollbackLatest = handoffFile('same', rollbackFail.handoffDir)
const rollbackOldBytes = readFileSync(rollbackLatest, 'utf8')
const rollbackOldCount = readdirSync(rollbackFail.handoffDir).filter(name => name.endsWith('.md')).length
let injectedUnlink = false
const rollbackFailStore = rollbackFail.create({
  hooks: {
    rename: async ({ temp, target }) => {
      if (basename(target) === basename(rollbackLatest)) {
        throw Object.assign(new Error('simulated rollback latest failure'), { code: 'EPERM' })
      }
      renameSync(temp, target)
    },
  },
  unlinkFile: async path => {
    if (!injectedUnlink && basename(path).startsWith(`${basename(rollbackLatest).replace(/\.md$/u, '')}-`)) {
      injectedUnlink = true
      throw Object.assign(new Error('simulated rollback unlink failure'), { code: 'EPERM' })
    }
    unlinkSync(path)
  },
})
const rollbackError = await errorOf(rollbackFailStore.saveHandoff(record('same', 70), '# broken rollback\n'))
check(rollbackError?.code === 'handoff-write-failed' && rollbackError?.details?.rollbackFailed === true,
  'a failed snapshot rollback is reported explicitly')
check(readFileSync(rollbackLatest, 'utf8') === rollbackOldBytes,
  'a failed snapshot rollback still keeps the previous latest bytes')
check(readdirSync(rollbackFail.handoffDir).filter(name => name.endsWith('.md')).length === rollbackOldCount + 1,
  'a failed snapshot rollback leaves one managed orphan snapshot')
const cleanupOrphan = await rollbackFail.store.remove('same')
check(cleanupOrphan.removedRecord === true && cleanupOrphan.removedFiles === rollbackOldCount + 1,
  `remove cleans the record, latest and orphan snapshot (got ${cleanupOrphan.removedFiles})`)
check(readdirSync(rollbackFail.handoffDir).filter(name => name.endsWith('.md')).length === 0,
  'no managed handoff remains after removing the failed-rollback session')

// Cache retention boundary: exactly at the cutoff is kept, 1 ms older dropped.
const retention = makeStore('retention-boundary')
const cutoff = clock - RETENTION_MS
seedCache(retention.cacheFile, [
  recordAt('at-cutoff', cutoff),
  recordAt('just-old', cutoff - 1),
  recordAt('recent', clock),
])
await retention.store.save(recordAt('newer', clock, 'newer'))
const retentionCache = await readCache(retention.cacheFile)
const retentionIds = new Set(retentionCache.records.map(item => item.sessionId))
check(retentionIds.has('at-cutoff') && retentionIds.has('recent') && retentionIds.has('newer')
  && !retentionIds.has('just-old'),
  'cache retention keeps the exact cutoff record and drops only the older one')

// Concurrent save/delete of different sessions and concurrent saveHandoff /
// remove / clearAll keep cache and handoff files consistent (serialized order).
const concurrentDifferent = makeStore('concurrent-different')
await concurrentDifferent.store.save(record('keep-me', 1))
await concurrentDifferent.store.save(record('remove-me', 2))
const concurrentDifferentB = concurrentDifferent.create()
await Promise.all([
  concurrentDifferent.store.save(record('new-save', 3)),
  concurrentDifferentB.remove('remove-me'),
])
const concurrentDifferentCache = await readCache(concurrentDifferent.cacheFile)
check(concurrentDifferentCache.records.some(item => item.sessionId === 'keep-me')
  && concurrentDifferentCache.records.some(item => item.sessionId === 'new-save')
  && !concurrentDifferentCache.records.some(item => item.sessionId === 'remove-me'),
  'concurrent save and delete of different sessions both persist')

for (let round = 0; round < 4; round += 1) {
  const race = makeStore(`handoff-remove-race-${round}`)
  const raceB = race.create()
  const id = `race-remove-${round}`
  const [saveOutcome, removeOutcome] = await Promise.allSettled([
    race.store.saveHandoff(record(id, round + 1), `# ${id}\n`),
    raceB.remove(id),
  ])
  const latest = handoffFile(id, race.handoffDir)
  const cache = await readCache(race.cacheFile)
  const hasRecord = cache.records.some(item => item.sessionId === id)
  const hasLatest = existsSync(latest)
  check(saveOutcome.status === 'fulfilled' && removeOutcome.status === 'fulfilled',
    `saveHandoff/remove race ${round} settles both operations without a partial error`)
  check(hasRecord === hasLatest,
    `saveHandoff/remove race ${round} leaves cache record and latest handoff consistent`)
  if (hasLatest) {
    check(readFileSync(latest, 'utf8') === `# ${id}\n`,
      `saveHandoff/remove race ${round} latest content matches the surviving record`)
  }
}

for (let round = 0; round < 4; round += 1) {
  const race = makeStore(`handoff-clear-race-${round}`)
  const raceB = race.create()
  const id = `race-clear-${round}`
  const [saveOutcome, clearOutcome] = await Promise.allSettled([
    race.store.saveHandoff(record(id, round + 1), `# ${id}\n`),
    raceB.clearAll(),
  ])
  const latest = handoffFile(id, race.handoffDir)
  const cache = await readCache(race.cacheFile)
  const hasRecord = cache.records.some(item => item.sessionId === id)
  const hasLatest = existsSync(latest)
  check(saveOutcome.status === 'fulfilled' && clearOutcome.status === 'fulfilled',
    `saveHandoff/clearAll race ${round} settles both operations without a partial error`)
  check(hasRecord === hasLatest,
    `saveHandoff/clearAll race ${round} leaves cache record and latest handoff consistent`)
  if (!hasRecord) {
    check(readdirSync(race.handoffDir).filter(name => name.endsWith('.md')).length === 0,
      `saveHandoff/clearAll race ${round} leaves no managed handoff after clearAll`)
  }
}

// Deletion only touches plugin-managed regular files for the target session,
// ignores prefix-looking user files and non-regular entries, and repeated
// delete/clearAll are idempotent.
const managed = makeStore('managed-delete')
await managed.store.saveHandoff(record('victim', 1), '# victim one\n')
await managed.store.saveHandoff(record('victim', 2), '# victim two\n')
await managed.store.saveHandoff(record('other', 3), '# other\n')
const managedVictimLatest = handoffFile('victim', managed.handoffDir)
const managedOtherLatest = handoffFile('other', managed.handoffDir)
const victimStem = basename(managedVictimLatest).replace(/\.md$/u, '')
const candidateFile = join(managed.handoffDir, `${victimStem}-manual.md`)
const notesFile = join(managed.handoffDir, 'notes.md')
const readmeFile = join(managed.handoffDir, 'README.txt')
const managedLookingDir = join(managed.handoffDir, `${victimStem}-20260102T000000000Z-abcdef12.md`)
writeFileSync(candidateFile, 'keep candidate\n', 'utf8')
writeFileSync(notesFile, 'keep notes\n', 'utf8')
writeFileSync(readmeFile, 'keep readme\n', 'utf8')
mkdirSync(managedLookingDir, { recursive: true })
const removedManaged = await managed.store.remove('victim')
check(removedManaged.removedRecord === true && removedManaged.removedFiles === 3,
  `remove deletes the victim record, latest and two snapshots (got ${removedManaged.removedFiles})`)
check(!existsSync(managedVictimLatest) && existsSync(managedOtherLatest),
  'remove deletes the target session files and keeps another session handoff')
check(existsSync(candidateFile) && existsSync(notesFile) && existsSync(readmeFile),
  'remove keeps non-managed user files in the handoff directory')
check(statSync(managedLookingDir).isDirectory(),
  'remove never deletes a non-regular entry even with a managed-looking name')
const removedManagedAgain = await managed.store.remove('victim')
check(removedManagedAgain.removedRecord === false && removedManagedAgain.removedFiles === 0,
  'repeated remove is idempotent')

const [managedCleanup, managedClear] = await Promise.all([
  managed.store.cleanup(),
  managed.store.clearAll(),
])
check(managedCleanup.removedFiles === 0, 'cleanup under the handoff cap removes nothing')
check(managedClear.removedRecords === 1 && managedClear.removedFiles === 2,
  'clearAll removes the remaining record and its managed latest plus snapshot')
check(!existsSync(managedOtherLatest)
  && readdirSync(managed.handoffDir).filter(name => name.startsWith(`${basename(managedOtherLatest).replace(/\.md$/u, '')}-`)).length === 0,
  'clearAll removes all managed handoff files')
check(existsSync(candidateFile) && existsSync(notesFile) && existsSync(readmeFile)
  && existsSync(managedLookingDir),
  'clearAll keeps non-managed and non-regular entries in the handoff directory')
const clearedManagedAgain = await managed.store.clearAll()
check(clearedManagedAgain.removedRecords === 0 && clearedManagedAgain.removedFiles === 0,
  'repeated clearAll is idempotent')

// Handoff cleanup enforces max count and retention inside the domain lock;
// concurrent cleanup removes each expired/excess file once.
const cleanupScenario = makeStore('cleanup', { maxHandoffs: 3 })
mkdirSync(cleanupScenario.handoffDir, { recursive: true })
const cleanupBaseStem = basename(handoffFile('seed', cleanupScenario.handoffDir)).replace(/\.md$/u, '')
const cleanupBaseTime = Date.UTC(2026, 0, 1)
const cleanupSeedPaths = []
for (let index = 1; index <= 5; index += 1) {
  const stamp = `2026010${index}T000000000Z`
  const suffix = `0000000${index}`
  const path = join(cleanupScenario.handoffDir, `${cleanupBaseStem}-${stamp}-${suffix}.md`)
  writeFileSync(path, `# snapshot ${index}\n`, 'utf8')
  const at = new Date(cleanupBaseTime + index * 1000)
  utimesSync(path, at, at)
  cleanupSeedPaths.push(path)
}
const expiredStem = basename(handoffFile('old', cleanupScenario.handoffDir)).replace(/\.md$/u, '')
const expiredPath = join(cleanupScenario.handoffDir, `${expiredStem}-20251101T000000000Z-abcdef01.md`)
writeFileSync(expiredPath, '# expired\n', 'utf8')
const expiredAt = new Date(Date.UTC(2025, 10, 1))
utimesSync(expiredPath, expiredAt, expiredAt)
const cleanupNotes = join(cleanupScenario.handoffDir, 'notes.md')
writeFileSync(cleanupNotes, 'keep\n', 'utf8')
const cleanupScenarioB = cleanupScenario.create()
const [cleanupFirst, cleanupSecond] = await Promise.all([
  cleanupScenario.store.cleanup(),
  cleanupScenarioB.cleanup(),
])
check(cleanupFirst.removedFiles + cleanupSecond.removedFiles === 3,
  `concurrent cleanup removes each of the 3 excess/expired files once (got ${cleanupFirst.removedFiles + cleanupSecond.removedFiles})`)
const cleanupRemaining = readdirSync(cleanupScenario.handoffDir).filter(name => name.endsWith('.md') && name !== 'notes.md')
check(cleanupRemaining.length === 3, `cleanup keeps the newest 3 managed files (got ${cleanupRemaining.length})`)
check(!existsSync(expiredPath) && !existsSync(cleanupSeedPaths[0]) && !existsSync(cleanupSeedPaths[1])
  && existsSync(cleanupSeedPaths[4]) && existsSync(cleanupSeedPaths[2]),
  'cleanup keeps the newest handoffs and removes expired/excess ones')
check(existsSync(cleanupNotes), 'cleanup keeps non-managed markdown files')
check((await cleanupScenario.store.cleanup()).removedFiles === 0, 'repeated cleanup is a no-op')

// Concurrent cleanup and clearAll still leave no managed files and keep
// non-managed files.
const cleanupClear = makeStore('cleanup-clear-race', { maxHandoffs: 2 })
mkdirSync(cleanupClear.handoffDir, { recursive: true })
const cleanupClearStem = basename(handoffFile('seed', cleanupClear.handoffDir)).replace(/\.md$/u, '')
for (let index = 1; index <= 4; index += 1) {
  const path = join(cleanupClear.handoffDir, `${cleanupClearStem}-2026010${index}T000000000Z-0000000${index}.md`)
  writeFileSync(path, `# race ${index}\n`, 'utf8')
  const at = new Date(cleanupBaseTime + index * 1000)
  utimesSync(path, at, at)
}
const cleanupClearNotes = join(cleanupClear.handoffDir, 'notes.md')
writeFileSync(cleanupClearNotes, 'keep\n', 'utf8')
const cleanupClearB = cleanupClear.create()
const [cleanupRaceOutcome, clearRaceOutcome] = await Promise.allSettled([
  cleanupClear.store.cleanup(),
  cleanupClearB.clearAll(),
])
check(cleanupRaceOutcome.status === 'fulfilled' && clearRaceOutcome.status === 'fulfilled',
  'concurrent cleanup and clearAll both settle successfully')
check(readdirSync(cleanupClear.handoffDir).filter(name => name.endsWith('.md') && name !== 'notes.md').length === 0,
  'concurrent cleanup and clearAll leave no managed handoff files')
check(existsSync(cleanupClearNotes), 'concurrent cleanup and clearAll keep non-managed files')
check((await cleanupClear.store.clearAll()).removedRecords === 0
  && (await cleanupClear.store.clearAll()).removedFiles === 0,
  'clearAll after the cleanup race is idempotent')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — session summary store and handoff checks passed')
