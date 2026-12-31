/**
 * Prompt-preset store and route checks. Runs against a scratch file under the
 * OS temp directory and never touches the real DSH_HOME sidecar.
 * Run: node plugins/prompt-quickfill/test/store.mjs
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyAction, createPresetStore, handleRequest, MAX_NAME, MAX_PRESETS, MAX_TEXT } from '../index.js'
import { withStoreLock } from '../../../shared/file-store.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-quickfill-'))
const file = join(scratch, 'prompt-presets.json')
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

/** Hold the real shared lock in this process until release() is called. */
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

function seed(presets) {
  writeFileSync(file, `${JSON.stringify({ version: 1, presets }, null, 2)}\n`, 'utf8')
}

const store = createPresetStore(file)
check((await store.list()).length === 0, 'missing file lists an empty store')
check(!existsSync(file), 'listing does not create the file')

// create: name derived from the first line, body preserved, id unique.
const first = await store.mutate({ action: 'create', text: '  第一行  \n第二行\n' })
check(first.length === 1, 'create appends one preset')
check(first[0].name === '第一行', `derived name is 第一行 (got ${first[0].name})`)
check(first[0].text === '  第一行  \n第二行\n', 'create keeps the body text verbatim')
check(first[0].id.length > 0, 'create assigns an id')
const second = await store.mutate({ action: 'create', name: '自有名称', text: 'x' })
check(second[1].name === '自有名称', 'explicit name is kept')
check(second[0].id !== second[1].id, 'ids are unique')

// validation: empty and oversized bodies, oversized names.
check(await errorCode(store.mutate({ action: 'create', text: '   ' })) === 'invalid-text', 'blank body rejected')
check(await errorCode(store.mutate({ action: 'create', text: 'x'.repeat(MAX_TEXT + 1) })) === 'invalid-text',
  'oversized body rejected')
check(await errorCode(store.mutate({ action: 'create', name: 'n'.repeat(61), text: 'x' })) === 'invalid-name',
  'oversized name rejected')
check(await errorCode(store.mutate({ action: 'update', id: 'missing', text: 'x' })) === 'unknown-preset',
  'unknown update id rejected')
check(await errorCode(store.mutate({ action: 'move', id: second[0].id, direction: 'sideways' })) === 'bad-request',
  'invalid move direction rejected')
check(await errorCode(store.mutate({ action: 'nope', text: 'x' })) === 'bad-request', 'unknown action rejected')

// CRLF is normalized to LF on the way in and on the way out.
const crlf = await store.mutate({ action: 'create', text: 'a\r\nb' })
check(crlf[2].text === 'a\nb', 'CRLF body normalized to LF')

// move swaps neighbours and is a no-op at the edges.
await store.mutate({ action: 'move', id: second[1].id, direction: 'up' })
const moved = await store.list()
check(moved[0].id === second[1].id, 'move up swaps with the previous preset')
await store.mutate({ action: 'move', id: moved[0].id, direction: 'up' })
check((await store.list())[0].id === moved[0].id, 'move up at the top is a no-op')

// delete removes exactly one preset.
const beforeDelete = await store.list()
await store.mutate({ action: 'delete', id: beforeDelete[1].id })
check((await store.list()).length === beforeDelete.length - 1, 'delete removes one preset')

// list cap is enforced against the persisted file.
seed(Array.from({ length: MAX_PRESETS }, (_, index) => ({ id: `id-${index}`, name: `n${index}`, text: `t${index}` })))
check(await errorCode(store.mutate({ action: 'create', text: 'x' })) === 'list-full', 'list cap enforced')
seed([])

// A malformed file is reported and never rewritten.
writeFileSync(file, '{not json', 'utf8')
const corruptText = readFileSync(file, 'utf8')
check(await errorCode(store.list()) === 'store-corrupt', 'corrupt file fails the list read')
check(await errorCode(store.mutate({ action: 'create', text: 'x' })) === 'store-corrupt', 'corrupt file blocks writes')
check(readFileSync(file, 'utf8') === corruptText, 'corrupt file stays byte-identical')
seed([])

// Two concurrent creates serialize instead of losing one.
await Promise.all([
  store.mutate({ action: 'create', text: 'concurrent A' }),
  store.mutate({ action: 'create', text: 'concurrent B' }),
])
const concurrent = await store.list()
check(concurrent.length === 2, `concurrent creates both persist (got ${concurrent.length})`)

// No temporary file is left behind and the sidecar is owner-only on POSIX.
const stray = readdirSync(scratch).filter(name => name.endsWith('.tmp'))
check(stray.length === 0, `no temporary files remain (${stray.join(', ')})`)
if (process.platform !== 'win32') {
  check((statSync(file).mode & 0o777) === 0o600, 'sidecar mode is 0600')
}

// applyAction never mutates its input.
const base = [{ id: 'a', name: 'A', text: 'x' }]
const next = applyAction(base, { action: 'create', text: 'new' })
check(base.length === 1 && next.length === 2, 'applyAction copies instead of mutating')

// Route behaviour with mocked request/response objects.
class MockReq {
  constructor(body, method = 'GET', headers = {}) {
    this.headers = headers
    this.method = method
    this.body = body
    this.handlers = new Map()
  }
  on(event, callback) {
    if (!this.handlers.has(event)) this.handlers.set(event, [])
    this.handlers.get(event).push(callback)
    return this
  }
  emit(event, ...args) {
    for (const callback of this.handlers.get(event) ?? []) callback(...args)
  }
  destroy() {}
  resume() {}
}

class MockRes {
  constructor() {
    this.statusCode = 0
    this.headers = {}
    this.body = ''
  }
  setHeader(key, value) { this.headers[key] = value }
  end(body) { this.body = body ?? '' }
}

async function call(body, method = 'GET', storeForCall = routeStore) {
  const req = new MockReq(body, method)
  const res = new MockRes()
  const pending = handleRequest(req, res, storeForCall)
  if (method === 'POST') {
    req.emit('data', body)
    req.emit('end')
  }
  await pending
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const routeFile = join(scratch, 'route.json')
const routeStore = createPresetStore(routeFile)
const get = await call()
check(get.status === 200 && get.data.ok === true && Array.isArray(get.data.presets), 'GET returns the list')
const post = await call(JSON.stringify({ action: 'create', text: 'route' }), 'POST')
check(post.status === 200 && post.data.presets.length === 1, 'POST create returns the full list')
const badAction = await call(JSON.stringify({ action: 'nope' }), 'POST')
check(badAction.status === 400 && badAction.data.code === 'bad-request', 'unknown action is a 400')
const badJson = await call('{oops', 'POST')
check(badJson.status === 400 && badJson.data.code === 'bad-request', 'unreadable body is a 400')
const wrongMethod = await call(undefined, 'PUT')
check(wrongMethod.status === 405 && wrongMethod.data.code === 'method-not-allowed', 'PUT is a 405')
writeFileSync(routeFile, '{broken', 'utf8')
const routeCorrupt = await call(JSON.stringify({ action: 'create', text: 'x' }), 'POST')
check(routeCorrupt.status === 500 && routeCorrupt.data.code === 'store-corrupt', 'corrupt store is a 500')
check(readFileSync(routeFile, 'utf8') === '{broken', 'corrupt route store is not rewritten')

// ---------------------------------------------------------------------------
// Unified transactional store: compatibility, limits, instances, conflicts,
// cross-process contention, failure injection and lock timeout.
// ---------------------------------------------------------------------------

// 0.8.0 files may omit `version`; they stay readable and are upgraded in place
// only when a valid mutation commits.
const legacyFile = join(scratch, 'legacy.json')
writeFileSync(legacyFile, `${JSON.stringify({ presets: [{ id: 'legacy-1', name: '旧', text: 'old' }] }, null, 2)}\n`, 'utf8')
const legacyStore = createPresetStore(legacyFile)
const legacyList = await legacyStore.list()
check(legacyList.length === 1 && legacyList[0].id === 'legacy-1', 'legacy preset file without version stays readable')
await legacyStore.mutate({ action: 'create', name: '新', text: 'new' })
const legacyDoc = JSON.parse(readFileSync(legacyFile, 'utf8'))
check(legacyDoc.version === 1 && legacyDoc.presets.length === 2 && legacyDoc.presets[0].id === 'legacy-1',
  'mutating a legacy file keeps the old record and writes version 1')

// Exact schema/limit boundaries: 50 records, 60-char name, 8000-char text.
const edgeFile = join(scratch, 'edges.json')
const edgeStore = createPresetStore(edgeFile)
const edge = await edgeStore.mutate({ action: 'create', name: 'n'.repeat(MAX_NAME), text: 't'.repeat(MAX_TEXT) })
check(edge.length === 1 && edge[0].name.length === MAX_NAME && edge[0].text.length === MAX_TEXT,
  'exact name and body limits are accepted')
const fullFile = join(scratch, 'full.json')
const fullSeed = Array.from({ length: MAX_PRESETS }, (_, index) => ({ id: `full-${index}`, name: `n${index}`, text: `t${index}` }))
writeFileSync(fullFile, `${JSON.stringify({ version: 1, presets: fullSeed }, null, 2)}\n`, 'utf8')
const fullStore = createPresetStore(fullFile)
const fullBefore = readFileSync(fullFile, 'utf8')
const fullError = await errorOf(fullStore.mutate({ action: 'create', text: 'overflow' }))
check(fullError?.code === 'list-full', 'creating at exactly 50 records is rejected with list-full')
check(readFileSync(fullFile, 'utf8') === fullBefore, 'a full-store rejection does not rewrite the file')

// Two stores creating concurrently from 49 records: the cap is re-checked
// inside the shared lock, so exactly one succeeds and the file never exceeds 50.
const capRaceFile = join(scratch, 'cap-race.json')
writeFileSync(capRaceFile, `${JSON.stringify({
  version: 1,
  presets: fullSeed.slice(0, MAX_PRESETS - 1),
}, null, 2)}\n`, 'utf8')
const capRaceA = createPresetStore(capRaceFile)
const capRaceB = createPresetStore(capRaceFile)
const capRaceOutcomes = await Promise.allSettled([
  capRaceA.mutate({ action: 'create', name: 'A', text: 'from A' }),
  capRaceB.mutate({ action: 'create', name: 'B', text: 'from B' }),
])
check(capRaceOutcomes.filter(outcome => outcome.status === 'fulfilled').length === 1,
  'only one concurrent create can claim the last preset slot')
const capRaceRejected = capRaceOutcomes.find(outcome => outcome.status === 'rejected')
check(capRaceRejected?.reason?.code === 'list-full', 'the losing concurrent create reports list-full')
check((await capRaceA.list()).length === MAX_PRESETS, 'concurrent creates never exceed the 50-record cap')

// Unknown format versions and unreadable paths fail closed with the existing
// prompt-quickfill code and never replace the original bytes/entry.
const versionFile = join(scratch, 'version.json')
writeFileSync(versionFile, '{"version":2,"presets":[]}\n', 'utf8')
const versionStore = createPresetStore(versionFile)
check(await errorCode(versionStore.list()) === 'store-corrupt', 'unknown version fails list as store-corrupt')
check(await errorCode(versionStore.mutate({ action: 'create', text: 'x' })) === 'store-corrupt',
  'unknown version fails mutation as store-corrupt')
check(readFileSync(versionFile, 'utf8') === '{"version":2,"presets":[]}\n', 'unknown version file stays byte-identical')
const unreadableFile = join(scratch, 'unreadable-as-directory.json')
mkdirSync(unreadableFile)
const unreadableStore = createPresetStore(unreadableFile)
check(await errorCode(unreadableStore.list()) === 'store-corrupt', 'unreadable path maps store-unreadable to store-corrupt')
check(await errorCode(unreadableStore.mutate({ action: 'create', text: 'x' })) === 'store-corrupt',
  'unreadable path blocks mutation with store-corrupt')
check(statSync(unreadableFile).isDirectory(), 'unreadable path is not replaced by a preset file')
rmSync(unreadableFile, { recursive: true, force: true })

// Two independent store instances merge different records.
const instancesFile = join(scratch, 'instances.json')
const instanceA = createPresetStore(instancesFile)
const instanceB = createPresetStore(instancesFile)
await Promise.all([
  instanceA.mutate({ action: 'create', name: 'A', text: 'from A' }),
  instanceB.mutate({ action: 'create', name: 'B', text: 'from B' }),
])
const instanceList = await instanceA.list()
check(instanceList.length === 2
  && instanceList.some(item => item.name === 'A')
  && instanceList.some(item => item.name === 'B'),
  'two independent stores retain both concurrent creates')

// Same-record updates serialize: both succeed and one complete update wins.
const sameUpdateFile = join(scratch, 'same-update.json')
const sameUpdateA = createPresetStore(sameUpdateFile)
const sameUpdateB = createPresetStore(sameUpdateFile)
const sameSeed = await sameUpdateA.mutate({ action: 'create', name: 'base', text: 'base' })
const sameId = sameSeed[0].id
await Promise.all([
  sameUpdateA.mutate({ action: 'update', id: sameId, name: 'one', text: 'one text' }),
  sameUpdateB.mutate({ action: 'update', id: sameId, name: 'two', text: 'two text' }),
])
const sameAfterUpdate = await sameUpdateA.list()
check(sameAfterUpdate.length === 1 && sameAfterUpdate[0].id === sameId
  && ((sameAfterUpdate[0].name === 'one' && sameAfterUpdate[0].text === 'one text')
    || (sameAfterUpdate[0].name === 'two' && sameAfterUpdate[0].text === 'two text')),
  'concurrent updates of one record serialize to one complete update')

// Two concurrent move-up operations both apply in serial order (the record
// moves from index 2 to index 0), which only holds when each mutation re-reads
// inside the shared lock.
const moveFile = join(scratch, 'move.json')
writeFileSync(moveFile, `${JSON.stringify({
  version: 1,
  presets: [
    { id: 'p0', name: 'n0', text: 't0' },
    { id: 'p1', name: 'n1', text: 't1' },
    { id: 'p2', name: 'n2', text: 't2' },
  ],
}, null, 2)}\n`, 'utf8')
const moveA = createPresetStore(moveFile)
const moveB = createPresetStore(moveFile)
await Promise.all([
  moveA.mutate({ action: 'move', id: 'p2', direction: 'up' }),
  moveB.mutate({ action: 'move', id: 'p2', direction: 'up' }),
])
const movedOrder = (await moveA.list()).map(item => item.id)
check(movedOrder[0] === 'p2', 'two concurrent move-up mutations serialize instead of collapsing')

// Two concurrent deletes of one record: exactly one succeeds, the other sees
// unknown-preset, and the record is gone.
const deleteRaceFile = join(scratch, 'delete-race.json')
writeFileSync(deleteRaceFile, `${JSON.stringify({ version: 1, presets: [{ id: 'd1', name: 'n', text: 't' }] }, null, 2)}\n`, 'utf8')
const deleteRaceA = createPresetStore(deleteRaceFile)
const deleteRaceB = createPresetStore(deleteRaceFile)
const deleteOutcomes = await Promise.allSettled([
  deleteRaceA.mutate({ action: 'delete', id: 'd1' }),
  deleteRaceB.mutate({ action: 'delete', id: 'd1' }),
])
check(deleteOutcomes.filter(outcome => outcome.status === 'fulfilled').length === 1,
  'only one concurrent delete of the same record succeeds')
const deleteRejected = deleteOutcomes.find(outcome => outcome.status === 'rejected')
check(deleteRejected?.reason?.code === 'unknown-preset', 'the losing concurrent delete reports unknown-preset')
check((await deleteRaceA.list()).length === 0, 'the record is gone after concurrent deletes')

// Update racing delete: the update either commits before the delete or fails
// with unknown-preset; it can never report success while leaving the record.
const deleteUpdateFile = join(scratch, 'delete-update.json')
writeFileSync(deleteUpdateFile, `${JSON.stringify({ version: 1, presets: [{ id: 'du', name: 'n', text: 't' }] }, null, 2)}\n`, 'utf8')
const deleteUpdateA = createPresetStore(deleteUpdateFile)
const deleteUpdateB = createPresetStore(deleteUpdateFile)
const deleteUpdateOutcomes = await Promise.allSettled([
  deleteUpdateA.mutate({ action: 'delete', id: 'du' }),
  deleteUpdateB.mutate({ action: 'update', id: 'du', name: 'up', text: 'updated' }),
])
check(deleteUpdateOutcomes[0].status === 'fulfilled', 'the delete in a delete/update race succeeds')
const updateOutcome = deleteUpdateOutcomes[1]
check(updateOutcome.status === 'fulfilled'
  || (updateOutcome.status === 'rejected' && updateOutcome.reason?.code === 'unknown-preset'),
  'the racing update either commits before the delete or fails with unknown-preset')
check(!(await deleteUpdateA.list()).some(item => item.id === 'du'),
  'a delete/update race never leaves the deleted record behind')

// Real independent Node processes: every successful create survives. Each
// round uses fresh processes and a fresh shared file; contention is real, not
// timing-based.
const indexUrl = new URL('../index.js', import.meta.url).href
const raceWorkers = 4
const racePerWorker = 8
for (let round = 0; round < 3; round += 1) {
  const raceFile = join(scratch, `cross-process-${round}.json`)
  const childCodeFor = worker => [
    `import { createPresetStore } from ${JSON.stringify(indexUrl)}`,
    `const store = createPresetStore(${JSON.stringify(raceFile)}, {`,
    '  lockOptions: { retries: 800, minTimeoutMs: 5, maxTimeoutMs: 25 },',
    '})',
    `const worker = ${JSON.stringify(`w${worker}`)}`,
    `for (let i = 0; i < ${racePerWorker}; i += 1) {`,
    '  await store.mutate({ action: "create", name: "p-" + worker + "-" + i, text: "body-" + worker + "-" + i })',
    '}',
  ].join('\n')
  const children = Array.from({ length: raceWorkers }, (_, worker) => spawn(
    process.execPath,
    ['--input-type=module', '-e', childCodeFor(worker)],
    { stdio: 'inherit' },
  ))
  const exits = await Promise.all(children.map(childExit))
  check(exits.every(code => code === 0), `quickfill cross-process round ${round} exits cleanly`)
  const raceList = await createPresetStore(raceFile).list()
  check(raceList.length === raceWorkers * racePerWorker,
    `quickfill cross-process round ${round} retains all creates (got ${raceList.length})`)
  const raceNames = new Set(raceList.map(item => item.name))
  check(raceNames.size === raceList.length && raceNames.has('p-w0-0') && raceNames.has('p-w3-7'),
    `quickfill cross-process round ${round} contains every worker's records`)
}

// Write/rename failure and external-edit conflict keep the original bytes.
const failureOriginal = `${JSON.stringify({ version: 1, presets: [{ id: 'keep', name: 'keep', text: 'keep' }] }, null, 2)}\n`
const writeFailFile = join(scratch, 'write-fail.json')
writeFileSync(writeFailFile, failureOriginal, 'utf8')
const writeFailStore = createPresetStore(writeFailFile, {
  hooks: {
    writeTemp: async () => {
      throw Object.assign(new Error('simulated temp write failure'), { code: 'EIO' })
    },
  },
})
const writeFailError = await errorOf(writeFailStore.mutate({ action: 'create', text: 'x' }))
check(writeFailError?.code === 'write-failed' && writeFailError.storeCode === 'store-write-failed',
  'temporary-write failure maps to write-failed')
check(readFileSync(writeFailFile, 'utf8') === failureOriginal, 'temporary-write failure keeps original bytes')

const renameFailFile = join(scratch, 'rename-fail.json')
writeFileSync(renameFailFile, failureOriginal, 'utf8')
const renameFailStore = createPresetStore(renameFailFile, {
  hooks: {
    rename: async () => {
      throw Object.assign(new Error('simulated rename failure'), { code: 'EPERM' })
    },
  },
})
const renameFailError = await errorOf(renameFailStore.mutate({ action: 'create', text: 'x' }))
check(renameFailError?.code === 'write-failed' && renameFailError.storeCode === 'store-write-failed',
  'rename failure maps to write-failed')
check(readFileSync(renameFailFile, 'utf8') === failureOriginal, 'rename failure keeps original bytes')

const externalBytes = `${JSON.stringify({ version: 1, presets: [{ id: 'external', name: 'ext', text: 'external edit' }] }, null, 2)}\n`
const externalFile = join(scratch, 'external-conflict.json')
writeFileSync(externalFile, failureOriginal, 'utf8')
const externalStore = createPresetStore(externalFile, {
  hooks: {
    beforeRename: () => { writeFileSync(externalFile, externalBytes, 'utf8') },
  },
})
const externalError = await errorOf(externalStore.mutate({ action: 'create', text: 'x' }))
check(externalError?.code === 'write-failed' && externalError.storeCode === 'store-conflict',
  'external edit before rename is reported as a conflict mapped to write-failed')
check(readFileSync(externalFile, 'utf8') === externalBytes,
  'a conflicting external edit is never overwritten')

// Lock timeout: wait for the configured budget, report the existing error code,
// keep the file untouched, then succeed after the holder releases.
const timeoutFile = join(scratch, 'lock-timeout.json')
writeFileSync(timeoutFile, failureOriginal, 'utf8')
const holder = await holdLock(timeoutFile)
const timeoutStore = createPresetStore(timeoutFile, {
  lockOptions: { timeoutMs: 90, minTimeoutMs: 10, maxTimeoutMs: 50 },
})
const timeoutStarted = Date.now()
const timeoutError = await errorOf(timeoutStore.mutate({ action: 'create', text: 'after timeout' }))
check(timeoutError?.code === 'write-failed' && timeoutError.storeCode === 'store-locked',
  'lock timeout maps to write-failed')
check(Date.now() - timeoutStarted >= 50, 'the timed-out mutation waited for its lock budget')
check(readFileSync(timeoutFile, 'utf8') === failureOriginal, 'a lock timeout leaves the original bytes untouched')
holder.release()
await holder.settle()
const recovered = await timeoutStore.mutate({ action: 'create', text: 'after timeout' })
check(recovered.length === 2, 'mutation succeeds after the lock holder releases')

// No temporary file and no lock directory survives the injected failures.
const leftoverTemp = readdirSync(scratch).filter(name => name.endsWith('.tmp'))
check(leftoverTemp.length === 0, `no temporary files remain after failure tests (${leftoverTemp.join(', ')})`)
check(readdirSync(scratch).filter(name => name.endsWith('.lock')).length === 0,
  'no lock directory remains after release')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — prompt-preset store and route checks passed')
