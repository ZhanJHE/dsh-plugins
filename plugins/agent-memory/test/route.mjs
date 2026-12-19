/**
 * agent-memory route handler checks with real scratch stores.
 * Run: node plugins/agent-memory/test/route.mjs
 */
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createMemoryHandler, ROUTE_PATH } from '../index.js'
import { createMemoryStore, memoryBackupFilePath, memoryFilePath } from '../store.js'
import { BEGIN_MARKER, MEMORY_HEADING } from '../legacy.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-agent-memory-route-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const now = () => new Date(2026, 11, 14, 12, 0, 0)
let sequence = 0
const freshHome = (label) => {
  sequence += 1
  const home = join(scratch, `${label}-${sequence}`)
  mkdirSync(home, { recursive: true })
  return home
}

function makeReq(method, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = ROUTE_PATH
  req.headers = { 'content-type': 'application/json' }
  queueMicrotask(() => {
    if (body !== undefined) req.emit('data', typeof body === 'string' ? body : JSON.stringify(body))
    req.emit('end')
  })
  return req
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value ?? '' },
  }
}

function clientFor(handler) {
  return async function call(method, body, path = ROUTE_PATH) {
    const res = makeRes()
    await handler(makeReq(method, body), res)
    return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
  }
}

const usageKeys = ['entryCount', 'maxEntries', 'maxEntryChars', 'maxSectionBytes', 'overBudget', 'scope', 'sectionBytes']

try {
  const home = freshHome('route')
  const file = memoryFilePath(home)
  const store = createMemoryStore({ home, now })
  const call = clientFor(createMemoryHandler({ store }))

  const initial = await call('GET')
  check(initial.status === 200 && initial.data.ok === true, 'GET returns 200')
  check(initial.data.path === file, 'GET reports the new resolved memory.json path')
  check(initial.data.revision === 0 && Array.isArray(initial.data.entries) && initial.data.entries.length === 0,
    'GET starts at revision 0 with no entries')
  check(JSON.stringify(Object.keys(initial.data.usage).sort()) === JSON.stringify(usageKeys), 'GET usage has the new fields')
  check(initial.data.usage.entryCount === 0 && initial.data.usage.maxEntries === 200
    && initial.data.usage.maxEntryChars === 500 && initial.data.usage.sectionBytes === 0
    && initial.data.usage.maxSectionBytes === 32768 && initial.data.usage.overBudget === false,
    'GET usage values match the independent 32KiB section model')
  check(typeof initial.data.usage.scope === 'string' && initial.data.usage.scope.includes('子代理'),
    'GET usage.scope describes the injection/tool policy')
  for (const retired of ['blockBytes', 'availableBytes', 'outsideBytes', 'agentsBytes', 'instructionBudgetBytes', 'reserveBytes']) {
    check(!(retired in initial.data.usage), `GET removed legacy usage field ${retired}`)
  }
  check(!existsSync(file), 'GET of missing memory does not create memory.json')

  const listedEmpty = await call('POST', { action: 'list' })
  check(listedEmpty.status === 200 && listedEmpty.data.ok === true && listedEmpty.data.action === 'list'
    && listedEmpty.data.revision === 0 && listedEmpty.data.entries.length === 0, 'POST list is compatible and includes revision')

  const saved = await call('POST', { action: 'save', text: '用户偏好中文。', expectedRevision: 0 })
  check(saved.status === 200 && saved.data.ok === true && saved.data.action === 'save', 'save returns 200')
  check(saved.data.path === file && saved.data.revision === 1, 'save response has path and revision 1')
  check(saved.data.entry.id === 'm001' && saved.data.entry.text === '用户偏好中文。' && saved.data.entry.date === '2026-12-14',
    'save returns the new entry and stamps the local date')
  check(saved.data.entries.length === 1 && saved.data.usage.entryCount === 1 && saved.data.usage.sectionBytes > 0,
    'save response carries entries and updated usage')
  check(JSON.stringify(Object.keys(saved.data.usage).sort()) === JSON.stringify(usageKeys), 'write responses use the same usage shape')

  const staleSave = await call('POST', { action: 'save', text: '不应写入', expectedRevision: 0 })
  check(staleSave.status === 409 && staleSave.data.ok === false && staleSave.data.code === 'store-conflict'
    && staleSave.data.reason === 'revision' && staleSave.data.currentRevision === 1
    && staleSave.data.expectedRevision === 0 && staleSave.data.path === file,
    'stale expectedRevision save is a 409 revision conflict with both revisions')
  check(JSON.parse(readFileSync(file, 'utf8')).entries.length === 1, 'stale save did not overwrite memory.json')

  const second = await call('POST', { action: 'save', text: '第二条含 {{unknown}}。', expectedRevision: 1 })
  check(second.status === 200 && second.data.revision === 2 && second.data.entry.id === 'm002', 'second save increments revision')
  const nullRevisionSave = await call('POST', { action: 'save', text: '第三条', expectedRevision: null })
  check(nullRevisionSave.status === 200 && nullRevisionSave.data.revision === 3, 'expectedRevision null means optimistic-unpinned')

  const staleUpdate = await call('POST', { action: 'update', id: 'm001', text: '不应写入', expectedRevision: 2 })
  check(staleUpdate.status === 409 && staleUpdate.data.code === 'store-conflict' && staleUpdate.data.currentRevision === 3
    && staleUpdate.data.expectedRevision === 2, 'stale update is a 409 revision conflict')

  const updated = await call('POST', { action: 'update', id: 'm001', text: '用户偏好中文回答。', expectedRevision: 3 })
  check(updated.status === 200 && updated.data.ok === true && updated.data.revision === 4
    && updated.data.entry.text === '用户偏好中文回答。' && updated.data.entry.date === '2026-12-14',
    'update edits one entry, keeps its date and increments revision')

  const listed = await call('POST', { action: 'list' })
  check(listed.status === 200 && listed.data.action === 'list' && listed.data.entries.length === 3
    && listed.data.revision === 4, 'POST list returns entries and the latest revision')
  check(listed.data.usage.entryCount === 3 && listed.data.usage.sectionBytes > 0, 'POST list reports usage')

  const forgotten = await call('POST', { action: 'forget', id: 'm002', expectedRevision: 4 })
  check(forgotten.status === 200 && forgotten.data.ok === true && forgotten.data.id === 'm002'
    && forgotten.data.revision === 5 && forgotten.data.usage.entryCount === 2, 'forget removes the entry and reports revision')
  const cleared = await call('POST', { action: 'clear', expectedRevision: 5 })
  check(cleared.status === 200 && cleared.data.ok === true && cleared.data.cleared === true
    && cleared.data.revision === 6 && cleared.data.entries.length === 0, 'clear empties entries with a new revision')
  const clearedAgain = await call('POST', { action: 'clear' })
  check(clearedAgain.status === 200 && clearedAgain.data.cleared === false && clearedAgain.data.revision === 6,
    'clear on empty memory is an idempotent no-op')
  const savedAgain = await call('POST', { action: 'save', text: '再存一条。' })
  check(savedAgain.status === 200 && savedAgain.data.entry.id === 'm001' && savedAgain.data.revision === 7,
    'id allocation restarts after clear and continues the revision')

  const failed = await call('POST', { action: 'save' })
  check(failed.status === 400 && failed.data.code === 'invalid-memory-text' && failed.data.path === file,
    'missing text is a 400 invalid-memory-text with path')
  const badId = await call('POST', { action: 'update', id: '', text: 'x' })
  check(badId.status === 400 && badId.data.code === 'invalid-memory-id', 'blank id is a 400')
  const unknown = await call('POST', { action: 'forget', id: 'm999' })
  check(unknown.status === 400 && unknown.data.code === 'memory-not-found', 'unknown id is a 400')
  const badRevision = await call('POST', { action: 'save', text: 'x', expectedRevision: -2 })
  check(badRevision.status === 400 && badRevision.data.code === 'invalid-expected-revision', 'invalid expectedRevision is a 400')
  const badAction = await call('POST', { action: 'nope' })
  check(badAction.status === 400 && badAction.data.code === 'bad-action', 'unknown action is a 400')
  const badJson = await call('POST', '{oops')
  check(badJson.status === 400 && badJson.data.code === 'bad-request', 'unreadable body is a 400')
  const wrongMethod = await call('PUT')
  check(wrongMethod.status === 405 && wrongMethod.data.code === 'method-not-allowed', 'PUT is a 405')

  // GET refresh adopts external valid edits (and publishes them to injection).
  const extDoc = JSON.parse(readFileSync(file, 'utf8'))
  extDoc.entries[0].text = '外部编辑后的正文'
  extDoc.revision += 1
  writeFileSync(file, `${JSON.stringify(extDoc, null, 2)}\n`, 'utf8')
  const refreshedGet = await call('GET')
  check(refreshedGet.status === 200 && refreshedGet.data.revision === extDoc.revision
    && refreshedGet.data.entries[0].text === '外部编辑后的正文', 'GET refresh re-reads external edits')
  check(store.sectionText().includes('外部编辑后的正文'), 'refreshed snapshot is used by the injection callback')

  // Create two fresh revisions with a non-empty backup, then corrupt main.
  const afterRefresh = await call('POST', { action: 'update', id: 'm001', text: '刷新后编辑', expectedRevision: extDoc.revision })
  check(afterRefresh.status === 200 && afterRefresh.data.revision === extDoc.revision + 1, 'writes work after GET refresh')
  const secondFresh = await call('POST', { action: 'save', text: '备份中的前一份' })
  check(secondFresh.status === 200 && secondFresh.data.revision === extDoc.revision + 2, 'second save prepares a usable backup')
  const backupDoc = JSON.parse(readFileSync(memoryBackupFilePath(file), 'utf8'))
  check(backupDoc.revision === extDoc.revision + 1 && backupDoc.entries.length === 1, 'memory.json.bak is the previous valid revision')

  writeFileSync(file, '{broken json', 'utf8')
  const corrupt = await call('GET')
  check(corrupt.status === 500 && corrupt.data.ok === false && corrupt.data.code === 'store-corrupt'
    && corrupt.data.path === file && corrupt.data.reason === 'invalid-json'
    && corrupt.data.diagnostic?.path === file && corrupt.data.diagnostic?.reason === 'invalid-json',
    'corrupt memory GET is a diagnostic store-corrupt response naming path and reason')
  check(corrupt.data.backupAvailable === true && corrupt.data.backupRevision === backupDoc.revision,
    'corrupt GET offers the verified backup revision for restore')
  check(corrupt.data.entries === undefined, 'corrupt GET does not return injectable entries')
  const corruptSave = await call('POST', { action: 'save', text: '不能覆盖损坏文件' })
  check(corruptSave.status === 500 && corruptSave.data.code === 'store-corrupt'
    && corruptSave.data.backupAvailable === true, 'writes against corrupt memory are refused with diagnostics')
  check(readFileSync(file, 'utf8') === '{broken json', 'corrupt status GET/POST leave the file untouched')

  const restored = await call('POST', { action: 'restore-backup' })
  check(restored.status === 200 && restored.data.ok === true && restored.data.action === 'restore-backup'
    && restored.data.restored === true && restored.data.fromBackupRevision === backupDoc.revision
    && restored.data.revision > backupDoc.revision && restored.data.path === file,
    'restore-backup explicitly restores the verified .bak with a fresh revision')
  check(JSON.stringify(restored.data.entries) === JSON.stringify(backupDoc.entries)
    && restored.data.usage.entryCount === backupDoc.entries.length, 'restored entries and usage equal the backup')
  const restoredGet = await call('GET')
  check(restoredGet.status === 200 && restoredGet.data.ok === true
    && restoredGet.data.revision === restored.data.revision
    && restoredGet.data.entries[0].text === backupDoc.entries[0].text, 'GET after restore is healthy again')
  const restoreAgain = await call('POST', { action: 'restore-backup' })
  check(restoreAgain.status === 400 && restoreAgain.data.code === 'memory-not-corrupt',
    'restore is refused once the current file parses again')

  // Restore with no usable backup is a stable 404 and never touches the corrupt main.
  const noBackupHome = freshHome('route-no-backup')
  const noBackupFile = memoryFilePath(noBackupHome)
  const noBackupClient = clientFor(createMemoryHandler({ store: createMemoryStore({ home: noBackupHome, now }) }))
  check((await noBackupClient('POST', { action: 'save', text: '唯一' })).status === 200, 'no-backup fixture saved once')
  writeFileSync(noBackupFile, 'still not json', 'utf8')
  const noBackupGet = await noBackupClient('GET')
  check(noBackupGet.status === 500 && noBackupGet.data.code === 'store-corrupt' && noBackupGet.data.backupAvailable === false,
    'corrupt GET without backup reports backupAvailable false')
  const noBackupRestore = await noBackupClient('POST', { action: 'restore-backup' })
  check(noBackupRestore.status === 404 && noBackupRestore.data.code === 'memory-no-backup'
    && readFileSync(noBackupFile, 'utf8') === 'still not json', 'restore without .bak is 404 and leaves main untouched')

  // A corrupt legacy block routes to the migration diagnostic path, never writes/injects.
  const blockedHome = freshHome('route-blocked')
  const blockedAgents = join(blockedHome, 'AGENTS.md')
  const blockedOriginal = `${BEGIN_MARKER}\n${MEMORY_HEADING}\n- [m001] (2026-12-14) x\n`
  writeFileSync(blockedAgents, blockedOriginal, 'utf8')
  const blockedStore = createMemoryStore({ home: blockedHome, now })
  const blockedClient = clientFor(createMemoryHandler({ store: blockedStore }))
  const blockedGet = await blockedClient('GET')
  check(blockedGet.status === 409 && blockedGet.data.ok === false && blockedGet.data.code === 'memory-migration-blocked'
    && blockedGet.data.path === memoryFilePath(blockedHome) && blockedGet.data.blockedPath === blockedAgents
    && blockedGet.data.diagnostic?.path === blockedAgents && blockedGet.data.diagnostic?.reason === 'unpaired-marker'
    && blockedGet.data.legacyPath === blockedAgents, 'blocked migration GET exposes memory path and blocking AGENTS path')
  check(!blockedGet.data.message.includes('AGENTS.md'), 'blocked migration public message avoids the legacy filename')
  check(blockedGet.data.backupAvailable === false, 'blocked migration reports no usable memory backup')
  const blockedSave = await blockedClient('POST', { action: 'save', text: '不应写入' })
  check(blockedSave.status === 409 && blockedSave.data.code === 'memory-migration-blocked', 'blocked migration refuses writes')
  check(readFileSync(blockedAgents, 'utf8') === blockedOriginal && !existsSync(memoryFilePath(blockedHome)),
    'blocked migration route leaves AGENTS.md and memory.json untouched')
} finally {
  try { rmSync(scratch, { recursive: true, force: true }) } catch { /* best-effort test cleanup */ }
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-memory route API, revision, diagnostics, backup restore and blocked checks passed')