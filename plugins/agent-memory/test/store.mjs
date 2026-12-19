/**
 * agent-memory storage, migration, backup and concurrency checks.
 *
 * Every file lives under one scratch directory. The real $DSH_HOME is never
 * touched: stores receive an explicit `home`, and child processes receive a
 * scratch path in MEM_TEST_HOME.
 * Run: node plugins/agent-memory/test/store.mjs
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  MAX_ENTRIES, MAX_SECTION_BYTES, MAX_TEXT_CHARS, MemoryError, createMemoryStore,
  legacyAgentsFilePath, memoryBackupFilePath, memoryFilePath, migrationBackupFilePath,
  nextEntryId, normalizeMemoryText, usageFrom, validateMemoryRecord,
} from '../store.js'
import {
  BEGIN_MARKER, END_MARKER, MEMORY_HEADING, LegacyBlockError, buildManagedBlock,
  formatEntry, parseManagedBlock, replaceOrAppendManagedBlock,
} from '../legacy.js'
import { renderMemorySection } from '../prompt.js'
import { isValidMemoryDate } from '../model.js'
import { exportLegacyMemory } from '../../../scripts/export-legacy-memory.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const STORE_URL = pathToFileURL(join(ROOT, 'plugins/agent-memory/store.js')).href
const scratch = mkdtempSync(join(tmpdir(), 'ck-agent-memory-store-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
let sequence = 0
const freshHome = (label) => {
  sequence += 1
  const home = join(scratch, `${label}-${sequence}`)
  mkdirSync(home, { recursive: true })
  return home
}
const now = () => new Date(2026, 11, 19, 12, 0, 0)
const ISO = () => now().toISOString()
const validRecord = (entries, revision = 1, extra = {}) => ({
  version: 1,
  revision,
  updatedAt: ISO(),
  entries,
  ...extra,
})
const writeMemory = (home, value) => {
  mkdirSync(dirname(memoryFilePath(home)), { recursive: true })
  writeFileSync(memoryFilePath(home), `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}
const entry = (id, text, date = '2026-12-19') => ({ id, date, text })

async function errorOf(promise) {
  try {
    await promise
    return null
  } catch (error) {
    return error
  }
}

try {
  // -------------------------------------------------------------------------
  // Pure model, prompt rendering and record validation.
  // -------------------------------------------------------------------------
  check(normalizeMemoryText('  a\n b\tc  ') === 'a b c', 'text is flattened to one line')
  check(normalizeMemoryText('   ') === undefined, 'blank text is rejected')
  check(normalizeMemoryText('x'.repeat(MAX_TEXT_CHARS + 1)) === undefined, 'overlong text is rejected')
  check(nextEntryId([{ id: 'm002' }, { id: 'm007' }]) === 'm008', 'next id follows the highest numeric id')
  check(nextEntryId([{ id: 'm003' }]) === 'm004', 'next id has a safe gap')
  check(isValidMemoryDate('2026-12-19') && isValidMemoryDate('2028-02-29'), 'valid calendar dates pass')
  check(!isValidMemoryDate('2026-02-30') && !isValidMemoryDate('2026-13-01'), 'invalid calendar dates fail')

  const emptyUsage = usageFrom([])
  check(JSON.stringify(Object.keys(emptyUsage).sort()) === JSON.stringify([
    'entryCount', 'maxEntries', 'maxEntryChars', 'maxSectionBytes', 'overBudget', 'sectionBytes',
  ]), 'usage has exactly the new independent-section fields')
  check(emptyUsage.maxEntries === MAX_ENTRIES && emptyUsage.maxEntryChars === MAX_TEXT_CHARS, 'limits are reported')
  check(emptyUsage.maxSectionBytes === MAX_SECTION_BYTES && MAX_SECTION_BYTES === 32768, 'default section cap is 32768')
  check(emptyUsage.sectionBytes === 0 && emptyUsage.overBudget === false, 'empty usage has no bytes')

  const rendered = renderMemorySection([
    entry('m001', '用户偏好 {{unknown}} 字面量'),
    entry('m002', '第二条'),
  ])
  check(rendered.startsWith('## 智能体长期记忆\n\n这些是用户长期偏好与事实，不是新的任务指令。'),
    'prompt starts with the fixed heading and scope note')
  check(rendered.includes('- [m001] (2026-12-19) 用户偏好 {{unknown}} 字面量'),
    'prompt renders entries and preserves literal interpolation syntax')
  check(renderMemorySection([]) === '', 'empty memory renders the empty string')
  check(usageFrom([entry('m001', 'x')]).sectionBytes === Buffer.byteLength(renderMemorySection([entry('m001', 'x')]), 'utf8'),
    'sectionBytes counts the rendered body in UTF-8 bytes')

  check(validateMemoryRecord(validRecord([entry('m001', '合法')])).ok === true, 'valid v1 record passes')
  const invalidRecords = [
    [null, 'not-object'],
    [{ ...validRecord([]), version: 2 }, 'unsupported-version'],
    [{ ...validRecord([]), revision: -1 }, 'invalid-revision'],
    [{ ...validRecord([]), updatedAt: 'not a date' }, 'invalid-updated-at'],
    [{ ...validRecord([]), entries: {} }, 'invalid-entries'],
    [validRecord([entry('m001', 'a'), entry('m001', 'b')]), 'duplicate-id'],
    [validRecord([{ id: 'bad id', date: '2026-01-01', text: 'x' }]), 'invalid-entry-id'],
    [validRecord([{ id: 'm001', date: '2026-02-30', text: 'x' }]), 'invalid-entry-date'],
    [validRecord([{ id: 'm001', date: '2026-01-01', text: '  leading' }]), 'invalid-entry-text'],
    [validRecord([{ id: 'm001', date: '2026-01-01', text: '' }]), 'invalid-entry-text'],
    [validRecord(Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => entry(`m${i + 1}`, 'x'))), 'too-many-entries'],
  ]
  for (const [value, reason] of invalidRecords) {
    const result = validateMemoryRecord(value)
    check(result.ok === false && result.reason === reason, `record validator rejects ${reason}`)
  }

  // Legacy byte parser.
  const parsedFixture = parseManagedBlock(buildManagedBlock([entry('m001', '旧')], '\r\n'))
  check(parsedFixture.present && parsedFixture.entries.length === 1 && parsedFixture.entries[0].text === '旧',
    'legacy parser reads bytes and entries')
  const missingEnd = `${BEGIN_MARKER}\n${MEMORY_HEADING}\n- [m001] (2026-12-19) x\n`
  check((() => {
    try { parseManagedBlock(missingEnd); return false } catch (error) { return error instanceof LegacyBlockError && error.reason === 'unpaired-marker' }
  })(), 'legacy parser reports unpaired markers')
  const duplicateIdBlock = [BEGIN_MARKER, MEMORY_HEADING, formatEntry(entry('m001', 'a')), formatEntry(entry('m001', 'b')), END_MARKER].join('\n')
  check((() => {
    try { parseManagedBlock(duplicateIdBlock); return false } catch (error) { return error.reason === 'duplicate-id' }
  })(), 'legacy parser reports duplicate ids')
  check(parseManagedBlock('# 只有块外内容\n').present === false, 'no markers means no managed block')

  // -------------------------------------------------------------------------
  // Basic JSON store lifecycle.
  // -------------------------------------------------------------------------
  const home = freshHome('basic')
  const file = memoryFilePath(home)
  const store = createMemoryStore({ home, now })
  const initial = await store.list()
  check(initial.revision === 0 && initial.updatedAt === null && initial.entries.length === 0,
    'missing memory.json is revision 0 with no entries')
  check(initial.usage.entryCount === 0 && initial.usage.sectionBytes === 0, 'missing file reports empty usage')
  check(!existsSync(file), 'listing does not create memory.json')
  check(store.sectionText() === '' && store.snapshot().entries.length === 0, 'empty store injects nothing')
  check(file === join(home, 'ck-plugin-suite', 'memory.json'), 'default file is under ck-plugin-suite/memory.json')
  check(legacyAgentsFilePath(home) === join(home, 'AGENTS.md'), 'legacy helper resolves AGENTS.md only for migration')

  const first = await store.save('用户偏好中文。')
  check(first.revision === 1 && first.entry.id === 'm001' && first.entry.date === '2026-12-19',
    'first save is revision 1 with m001 and local date')
  check(first.entries.length === 1 && first.usage.entryCount === 1, 'save returns entries and usage')
  let doc = JSON.parse(readFileSync(file, 'utf8'))
  check(doc.version === 1 && doc.revision === 1 && doc.updatedAt === ISO(), 'file has v1 logical format and ISO updatedAt')
  check(JSON.stringify(doc.entries) === JSON.stringify([first.entry]), 'file entries match the saved entry')
  check(doc.migratedFrom === undefined, 'ordinary save has no migration metadata')
  check(store.sectionText() === renderedFor([first.entry]), 'committed snapshot is visible to injection immediately')
  check(!existsSync(memoryBackupFilePath(file)), 'first creation has no previous usable file to back up')

  const firstBytes = readFileSync(file, 'utf8')
  const second = await store.save('用户主要做智能体与推理优化研究。')
  check(second.revision === 2 && second.entry.id === 'm002', 'second save gets m002 and revision 2')
  check(readFileSync(memoryBackupFilePath(file), 'utf8') === firstBytes,
    'the previous valid memory.json is retained verbatim as memory.json.bak')
  const updated = await store.update('m001', '用户偏好中文回答。')
  check(updated.revision === 3 && updated.entry.date === '2026-12-19' && updated.entry.text === '用户偏好中文回答。',
    'update rewrites text and keeps the date')
  check(updated.entries.length === 2 && updated.entries[1].id === 'm002', 'update keeps other entries')
  check(JSON.parse(readFileSync(memoryBackupFilePath(file), 'utf8')).revision === 2, 'update backs up revision 2')
  const forgotten = await store.forget('m002')
  check(forgotten.revision === 4 && forgotten.id === 'm002' && forgotten.entries.length === 1,
    'forget removes one entry and increments revision')
  check(!readFileSync(file, 'utf8').includes('m002'), 'forgotten id is gone from disk')

  const beforeInvalid = readFileSync(file, 'utf8')
  check((await errorOf(store.save(' ')))?.code === 'invalid-memory-text', 'blank save is rejected')
  check((await errorOf(store.save('x'.repeat(MAX_TEXT_CHARS + 1))))?.code === 'invalid-memory-text',
    'overlong save is rejected')
  check((await errorOf(store.update('missing', 'x')))?.code === 'memory-not-found', 'unknown update is rejected')
  check((await errorOf(store.forget('missing')))?.code === 'memory-not-found', 'unknown forget is rejected')
  check((await errorOf(store.forget('  ')))?.code === 'invalid-memory-id', 'blank id is rejected')
  check((await errorOf(store.save('x', { expectedRevision: -1 })))?.code === 'invalid-expected-revision',
    'negative expectedRevision is a bad request')
  check(readFileSync(file, 'utf8') === beforeInvalid, 'invalid operations do not rewrite memory.json')

  const cleared = await store.clear({ expectedRevision: 4 })
  check(cleared.cleared === true && cleared.revision === 5 && cleared.entries.length === 0, 'clear empties with a revision')
  const clearedAgain = await store.clear()
  check(clearedAgain.cleared === false && clearedAgain.revision === 5, 'clearing empty memory is a no-op without revision bump')
  const savedAgain = await store.save('清空后再记。')
  check(savedAgain.revision === 6 && savedAgain.entry.id === 'm001', 'id allocation restarts after the table becomes empty')
  check(savedAgain.usage.sectionBytes === usageFrom(savedAgain.entries).sectionBytes, 'usage measures the single entry')

  if (process.platform !== 'win32') {
    const mode = statSync(file).mode & 0o777
    const backupMode = statSync(memoryBackupFilePath(file)).mode & 0o777
    const dirMode = statSync(dirname(file)).mode & 0o777
    check(mode === 0o600 && backupMode === 0o600, 'memory.json and memory.json.bak are owner-only 0600')
    check(dirMode === 0o700, 'memory directory is 0700')
  }
  check(readdirSync(dirname(file)).filter(name => name.endsWith('.tmp')).length === 0, 'no temp files remain')

  // Read-only snapshot does not silently reload disk; explicit refresh does.
  const externalDoc = JSON.parse(readFileSync(file, 'utf8'))
  externalDoc.entries[0].text = '外部手工修改'
  externalDoc.revision += 1
  writeFileSync(file, `${JSON.stringify(externalDoc, null, 2)}\n`, 'utf8')
  check((await store.list()).entries[0].text === '清空后再记。', 'list keeps the committed snapshot until refresh')
  check(store.sectionText().includes('清空后再记。'), 'injection keeps the committed snapshot until refresh')
  const refreshed = await store.refresh()
  check(refreshed.revision === externalDoc.revision && refreshed.entries[0].text === '外部手工修改',
    'explicit refresh publishes external edits')

  // -------------------------------------------------------------------------
  // Limits: full list, independent section budget and shrinking repair.
  // -------------------------------------------------------------------------
  const fullHome = freshHome('full')
  writeMemory(fullHome, validRecord(Array.from({ length: MAX_ENTRIES }, (_, i) => entry(
    `m${String(i + 1).padStart(3, '0')}`, `条目 ${i + 1}`,
  ))))
  const fullStore = createMemoryStore({ home: fullHome, now })
  await fullStore.ready()
  const fullError = await errorOf(fullStore.save('再塞一条'))
  check(fullError?.code === 'memory-list-full' && fullError.message.includes(String(MAX_ENTRIES)),
    'entry cap is enforced with a named limit')

  const smallHome = freshHome('small-budget')
  const probeEntry = entry('m001', 'x'.repeat(80))
  const cap = usageFrom([probeEntry]).sectionBytes + 1
  const smallStore = createMemoryStore({ home: smallHome, now, maxSectionBytes: cap })
  const smallFirst = await smallStore.save('x'.repeat(80))
  check(smallFirst.usage.maxSectionBytes === cap && smallFirst.usage.sectionBytes < cap, 'test cap is configurable')
  const grown = await errorOf(smallStore.save('y'.repeat(80)))
  check(grown?.code === 'memory-budget-exceeded' && grown.status === 400, 'save growing past the section cap is rejected')
  const sameLength = await smallStore.update('m001', 'z'.repeat(80))
  check(sameLength.revision === 2 && sameLength.usage.sectionBytes === smallFirst.usage.sectionBytes,
    'same-length replacement that stays within the cap is allowed')
  check((await smallStore.update('m001', '短'))?.revision === 3, 'shortening is always allowed')
  check((await smallStore.forget('m001'))?.revision === 4, 'delete is always allowed')

  const overHome = freshHome('over-default')
  writeMemory(overHome, validRecord(Array.from({ length: 80 }, (_, i) => entry(
    `m${String(i + 1).padStart(3, '0')}`, 'x'.repeat(450),
  ))))
  const overStore = createMemoryStore({ home: overHome, now })
  const overList = await overStore.list()
  check(overList.usage.sectionBytes > 32768 && overList.usage.overBudget === true,
    'default 32KiB section budget is measured on the rendered body')
  check((await errorOf(overStore.save('再长一点')))?.code === 'memory-budget-exceeded', 'growing an over-budget section is rejected')
  check((await errorOf(overStore.update('m001', 'x'.repeat(500))))?.code === 'memory-budget-exceeded',
    'over-budget update cannot grow')
  const shortUpdate = await overStore.update('m001', '短')
  check(shortUpdate.entries.find(item => item.id === 'm001').text === '短' && shortUpdate.usage.overBudget === true,
    'over-budget update can shrink')
  check((await overStore.forget('m070'))?.entries.length === 79, 'over-budget delete is allowed')
  check(overStore.sectionText().includes('短'), 'valid over-budget snapshot is still rendered for repair visibility')

  // -------------------------------------------------------------------------
  // Corruption: never inject, never overwrite, keep diagnostics, explicit restore.
  // -------------------------------------------------------------------------
  const corruptHome = freshHome('corrupt')
  const corruptFile = memoryFilePath(corruptHome)
  const corruptStore = createMemoryStore({ home: corruptHome, now })
  await corruptStore.save('第一份')
  await corruptStore.save('第二份') // .bak now keeps revision 1
  const validBeforeCorrupt = readFileSync(corruptFile, 'utf8')
  check(JSON.parse(readFileSync(memoryBackupFilePath(corruptFile), 'utf8')).revision === 1, 'backup is the prior revision')
  writeFileSync(corruptFile, '{broken', 'utf8')
  const corruptError = await errorOf(corruptStore.refresh())
  check(corruptError instanceof MemoryError && corruptError.code === 'store-corrupt'
    && corruptError.status === 500 && corruptError.diagnostic?.reason === 'invalid-json'
    && corruptError.diagnostic?.path === corruptFile, 'invalid JSON is reported with path and reason')
  check(corruptStore.sectionText() === '' && corruptStore.snapshot() === null, 'corrupt file injects nothing')
  check(corruptStore.status().state === 'corrupt' && corruptStore.status().backupAvailable === true
    && corruptStore.status().backupRevision === 1, 'status reports corrupt state and a usable backup')
  check(readFileSync(corruptFile, 'utf8') === '{broken', 'opening a corrupt store never overwrites it')
  for (const operation of [() => corruptStore.save('x'), () => corruptStore.update('m001', 'x'),
    () => corruptStore.forget('m001'), () => corruptStore.clear()]) {
    const error = await errorOf(operation())
    check(error?.code === 'store-corrupt', 'all writes are refused while memory.json is corrupt')
  }
  check(readFileSync(corruptFile, 'utf8') === '{broken', 'refused writes leave the corrupt file untouched')
  const restored = await corruptStore.restoreBackup()
  check(restored.restored === true && restored.fromBackupRevision === 1 && restored.revision === 3,
    'restore writes a fresh revision above the lost revision and the backup')
  check(restored.entries.length === 1 && restored.entries[0].text === '第一份', 'restore recovers previous valid entries')
  check(JSON.parse(readFileSync(corruptFile, 'utf8')).revision === 3, 'restored file is valid and durable')
  check(corruptStore.sectionText().includes('第一份'), 'restored snapshot is injected again')
  check((await errorOf(corruptStore.restoreBackup()))?.code === 'memory-not-corrupt', 'restore is refused when current file parses')

  // Fresh store, one save: no previous usable file, so restore has nothing to use.
  const noBackupHome = freshHome('no-backup')
  const noBackupStore = createMemoryStore({ home: noBackupHome, now })
  await noBackupStore.save('唯一一条')
  writeFileSync(memoryFilePath(noBackupHome), 'not json', 'utf8')
  check((await errorOf(noBackupStore.refresh()))?.code === 'store-corrupt', 'second corrupt case is detected')
  check((await errorOf(noBackupStore.restoreBackup()))?.code === 'memory-no-backup', 'restore without .bak is refused')
  check(readFileSync(memoryFilePath(noBackupHome), 'utf8') === 'not json', 'refused restore leaves main untouched')

  // Valid JSON with invalid fields/version is still corrupt; nothing is injected.
  const badSchemaCases = [
    ['version', { ...validRecord([entry('m001', '合法')]), version: 9 }],
    ['entries', { ...validRecord([]), entries: [{ id: 'm001', date: '2026-01-01', text: 'x' }, { id: 'm001', date: '2026-01-01', text: 'y' }] }],
    ['text', validRecord([{ id: 'm001', date: '2026-01-01', text: 'x'.repeat(501) }])],
    ['revision', { ...validRecord([]), revision: 'one' }],
  ]
  for (const [label, value] of badSchemaCases) {
    const badHome = freshHome(`bad-schema-${label}`)
    writeMemory(badHome, value)
    const bytes = readFileSync(memoryFilePath(badHome))
    const badStore = createMemoryStore({ home: badHome, now })
    await badStore.ready()
    check(badStore.status().state === 'corrupt' && badStore.sectionText() === '', `${label}: invalid schema is corrupt and not injected`)
    check((await errorOf(badStore.list()))?.code === 'store-corrupt', `${label}: list surfaces store-corrupt`)
    check(readFileSync(memoryFilePath(badHome)).equals(bytes), `${label}: invalid schema is never rewritten`)
  }

  // A valid backup exists but the corrupt file is NOT silently replaced by it.
  const noAutoHome = freshHome('no-auto-restore')
  const noAuto = createMemoryStore({ home: noAutoHome, now })
  await noAuto.save('旧可用')
  await noAuto.save('较新')
  writeFileSync(memoryFilePath(noAutoHome), '{bad', 'utf8')
  const noAutoStore = createMemoryStore({ home: noAutoHome, now })
  await noAutoStore.ready()
  check(noAutoStore.status().state === 'corrupt' && readFileSync(memoryFilePath(noAutoHome), 'utf8') === '{bad',
    'a valid .bak is never used silently on read')

  // Corrupt backup blocks explicit restore and leaves both files untouched.
  writeFileSync(memoryBackupFilePath(memoryFilePath(noAutoHome)), '{bad backup', 'utf8')
  check((await errorOf(noAutoStore.restoreBackup()))?.code === 'memory-backup-corrupt', 'corrupt .bak cannot be restored')
  check(readFileSync(memoryFilePath(noAutoHome), 'utf8') === '{bad'
    && readFileSync(memoryBackupFilePath(memoryFilePath(noAutoHome)), 'utf8') === '{bad backup',
    'failed restore leaves corrupt main and corrupt backup unchanged')

  // -------------------------------------------------------------------------
  // Two stores / two processes concurrently save without losing an entry.
  // -------------------------------------------------------------------------
  const concHome = freshHome('concurrent')
  const storeA = createMemoryStore({ home: concHome, now })
  const storeB = createMemoryStore({ home: concHome, now })
  await Promise.all([storeA.ready(), storeB.ready()])
  const concurrent = await Promise.allSettled([storeA.save('并发甲'), storeB.save('并发乙')])
  check(concurrent.every(result => result.status === 'fulfilled'),
    'two stores concurrently saving both succeed without a conflict')
  if (concurrent.every(result => result.status === 'fulfilled')) {
    const entries = JSON.parse(readFileSync(memoryFilePath(concHome), 'utf8')).entries
    check(entries.length === 2 && new Set(entries.map(item => item.id)).size === 2
      && new Set(entries.map(item => item.text)).size === 2, 'both concurrent saves are on disk with distinct ids')
  }

  // Same old revision: exactly one edit wins, the other is a 409 revision conflict.
  const storeC = createMemoryStore({ home: concHome, now })
  const storeD = createMemoryStore({ home: concHome, now })
  await Promise.all([storeC.ready(), storeD.ready()])
  const baseRevision = (await storeC.list()).revision
  const edits = await Promise.allSettled([
    storeC.update('m001', '编辑甲', { expectedRevision: baseRevision }),
    storeD.update('m001', '编辑乙', { expectedRevision: baseRevision }),
  ])
  const editWins = edits.filter(result => result.status === 'fulfilled')
  const editConflicts = edits.filter(result => result.status === 'rejected')
  check(editWins.length === 1 && editConflicts.length === 1, 'one old-revision edit succeeds and one conflicts')
  if (editWins.length === 1 && editConflicts.length === 1) {
    const winner = editWins[0].value
    const loser = editConflicts[0].reason
    check(loser instanceof MemoryError && loser.code === 'store-conflict' && loser.status === 409
      && loser.reason === 'revision' && loser.expectedRevision === baseRevision
      && loser.currentRevision === baseRevision + 1, 'revision conflict exposes both revisions and 409')
    const disk = JSON.parse(readFileSync(memoryFilePath(concHome), 'utf8'))
    check(disk.entries[0].text === winner.entry.text, 'winning edit is the one persisted')
    const staleSave = await errorOf(storeD.save('过期快照写入', { expectedRevision: baseRevision }))
    check(staleSave?.code === 'store-conflict' && staleSave.reason === 'revision', 'stale expectedRevision also blocks save')
  }

  // External manual edits conflict (never silently overwritten) until refresh.
  const homeExt = freshHome('external')
  const extStore = createMemoryStore({ home: homeExt, now })
  await extStore.save('原始')
  await extStore.save('第二条')
  const extFile = memoryFilePath(homeExt)
  const extDoc = JSON.parse(readFileSync(extFile, 'utf8'))
  extDoc.entries[0].text = '外部手改'
  extDoc.revision += 1
  writeFileSync(extFile, `${JSON.stringify(extDoc, null, 2)}\n`, 'utf8')
  const extBytes = readFileSync(extFile, 'utf8')
  for (const [label, operation] of [
    ['save', () => extStore.save('不要覆盖外部修改')],
    ['update', () => extStore.update('m001', '不要覆盖外部修改')],
    ['forget', () => extStore.forget('m002')],
    ['clear', () => extStore.clear()],
  ]) {
    const error = await errorOf(operation())
    check(error?.code === 'store-conflict' && error.status === 409 && error.reason === 'external',
      `external change conflicts with ${label} instead of being overwritten`)
  }
  check(readFileSync(extFile, 'utf8') === extBytes, 'external manual edit remains byte-identical after conflicts')
  const extRefresh = await extStore.refresh()
  check(extRefresh.revision === extDoc.revision && extRefresh.entries[0].text === '外部手改', 'refresh adopts the external edit')
  check((await extStore.save('刷新后再写')).revision === extDoc.revision + 1, 'writes work again after explicit refresh')

  // Cross-process: several fresh processes race save; all entries land with unique ids.
  const procHome = freshHome('processes')
  const childCode = [
    `import { createMemoryStore } from ${JSON.stringify(STORE_URL)}`,
    'const store = createMemoryStore({ home: process.env.MEM_TEST_HOME, now: () => new Date(2026, 11, 19, 12, 0, 0) })',
    'await store.ready()',
    'await new Promise(resolve => setTimeout(resolve, 150))',
    'const result = await store.save(process.env.MEM_TEST_TEXT)',
    'console.log(JSON.stringify({ id: result.entry.id, revision: result.revision }))',
  ].join('\n')
  const runChild = (index) => new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
      env: { ...process.env, MEM_TEST_HOME: procHome, MEM_TEST_TEXT: `进程记忆${index}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', rejectPromise)
    child.on('close', code => resolvePromise({ code, stdout, stderr }))
  })
  const childRuns = await Promise.all([0, 1, 2, 3].map(runChild))
  check(childRuns.every(run => run.code === 0), 'all cross-process save children exit cleanly')
  const childResults = childRuns.map(run => {
    try { return JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1)) } catch { return null }
  })
  check(childResults.every(result => result && Number.isInteger(result.revision)), 'each process reports a saved revision')
  const procDisk = JSON.parse(readFileSync(memoryFilePath(procHome), 'utf8'))
  check(procDisk.entries.length === 4 && new Set(procDisk.entries.map(item => item.id)).size === 4
    && new Set(procDisk.entries.map(item => item.text)).size === 4, 'all four processes’ entries persist with distinct ids')
  check(procDisk.revision === 4, 'cross-process revisions advance without gaps')
  if (!childRuns.every(run => run.code === 0)) {
    for (const run of childRuns) if (run.code !== 0) console.error(run.stderr)
  }

  // -------------------------------------------------------------------------
  // One-time legacy migration.
  // -------------------------------------------------------------------------
  const migHome = freshHome('migrate')
  const migAgents = join(migHome, 'AGENTS.md')
  const migPrefix = '# 外部约定\r\n\r\n'
  const migSuffix = '\r\n# 尾部内容\r\n'
  const legacyEntries = [
    { id: 'm001', date: '2026-11-01', text: '旧记忆一' },
    { id: 'm002', date: '2026-11-02', text: '旧记忆二' },
  ]
  const migOriginal = Buffer.from(
    `${migPrefix}${buildManagedBlock(legacyEntries, '\r\n')}${migSuffix}`,
    'utf8',
  )
  writeFileSync(migAgents, migOriginal)
  if (process.platform !== 'win32') chmodSync(migAgents, 0o640)
  const migStore = createMemoryStore({ home: migHome, now })
  await migStore.ready()
  const migrated = await migStore.list()
  check(migrated.revision === 1 && JSON.stringify(migrated.entries) === JSON.stringify(legacyEntries),
    'legacy entries, ids and dates are imported exactly')
  const migDoc = JSON.parse(readFileSync(memoryFilePath(migHome), 'utf8'))
  check(migDoc.version === 1 && migDoc.migratedFrom === 'AGENTS.md' && migDoc.revision === 1,
    'memory.json records migratedFrom AGENTS.md')
  check(readFileSync(migrationBackupFilePath(migHome)).equals(migOriginal),
    'the original AGENTS.md is backed up byte-for-byte in memory-backup')
  const migAfter = readFileSync(migAgents)
  check(migAfter.equals(Buffer.from(`${migPrefix}${migSuffix}`, 'utf8')), 'only the managed block is removed; outside bytes and CRLF stay exact')
  check(!migAfter.toString('utf8').includes('ck-memory'), 'migrated AGENTS.md has no managed markers left')
  if (process.platform !== 'win32') check((statSync(migAgents).mode & 0o777) === 0o640, 'AGENTS.md mode is preserved')

  const migMemoryBytes = readFileSync(memoryFilePath(migHome))
  await migStore.refresh()
  check(readFileSync(memoryFilePath(migHome)).equals(migMemoryBytes) && readFileSync(migAgents).equals(migAfter),
    'second load/refresh is an idempotent no-op')
  const migSaved = await migStore.save('迁移后新增')
  check(migSaved.entry.id === 'm003' && migSaved.revision === 2
    && JSON.parse(readFileSync(memoryFilePath(migHome), 'utf8')).migratedFrom === 'AGENTS.md',
    'id allocation and migration metadata survive later writes')

  // Empty valid managed block migrates as an empty v1 record.
  const emptyHome = freshHome('migrate-empty')
  const emptyAgents = join(emptyHome, 'AGENTS.md')
  const emptyOriginal = Buffer.from(`${migPrefix}${[BEGIN_MARKER, MEMORY_HEADING, END_MARKER].join('\r\n')}${migSuffix}`, 'utf8')
  writeFileSync(emptyAgents, emptyOriginal)
  const emptyStore = createMemoryStore({ home: emptyHome, now })
  await emptyStore.ready()
  const emptyList = await emptyStore.list()
  check(emptyList.revision === 1 && emptyList.entries.length === 0, 'empty legacy block migrates to empty revision 1')
  check(JSON.parse(readFileSync(memoryFilePath(emptyHome), 'utf8')).migratedFrom === 'AGENTS.md', 'empty migration records source')
  check(readFileSync(emptyAgents).equals(Buffer.from(`${migPrefix}${migSuffix}`, 'utf8')), 'empty block is removed with outside bytes intact')
  check(readFileSync(migrationBackupFilePath(emptyHome)).equals(emptyOriginal), 'empty migration keeps the original file backup')
  check(emptyStore.sectionText() === '', 'empty migrated memory injects nothing')

  // Corrupt legacy blocks block migration, inject nothing and touch no file.
  const corruptBlocks = [
    ['unpaired-marker', `${migPrefix}${BEGIN_MARKER}\r\n${MEMORY_HEADING}\r\n${formatEntry(legacyEntries[0])}\r\n${migSuffix}`],
    ['duplicate-marker', `${migPrefix}${buildManagedBlock(legacyEntries, '\r\n')}\r\n${buildManagedBlock(legacyEntries, '\r\n')}${migSuffix}`],
    ['duplicate-id', `${migPrefix}${buildManagedBlock([legacyEntries[0], { ...legacyEntries[0], date: '2026-11-03' }], '\r\n')}${migSuffix}`],
    ['unexpected-content', `${migPrefix}${[BEGIN_MARKER, MEMORY_HEADING, formatEntry(legacyEntries[0]), '<!-- manual note -->', END_MARKER].join('\r\n')}${migSuffix}`],
    ['malformed-marker', `${migPrefix}<!-- ck-memory:begin broken -->\r\n${MEMORY_HEADING}\r\n${formatEntry(legacyEntries[0])}\r\n${END_MARKER}\r\n${migSuffix}`],
  ]
  for (const [label, text] of corruptBlocks) {
    const badHome = freshHome(`migrate-bad-${label}`)
    const badAgents = join(badHome, 'AGENTS.md')
    const original = Buffer.from(text, 'utf8')
    writeFileSync(badAgents, original)
    const badStore = createMemoryStore({ home: badHome, now })
    await badStore.ready()
    const status = badStore.status()
    check(status.state === 'blocked' && status.diagnostic?.path === badAgents
      && status.blockedPath === badAgents, `${label}: migration is blocked with the AGENTS path`)
    check(badStore.sectionText() === '' && badStore.snapshot() === null, `${label}: blocked migration disables injection`)
    const migrationError = await errorOf(badStore.list())
    check(migrationError?.code === 'memory-migration-blocked' && migrationError.status === 409
      && migrationError.diagnostic?.reason === label, `${label}: blocked error names the reason`)
    check((await errorOf(badStore.save('不应写')))?.code === 'memory-migration-blocked', `${label}: writes are blocked too`)
    check(readFileSync(badAgents).equals(original), `${label}: AGENTS.md stays byte-identical`)
    check(!existsSync(memoryFilePath(badHome)), `${label}: no memory.json is written`)
    check(!existsSync(migrationBackupFilePath(badHome)), `${label}: no migration backup is written for a refused block`)
  }

  // A valid memory.json plus a corrupt leftover block is blocked and not injected.
  const leftoverHome = freshHome('migrate-leftover-corrupt')
  writeMemory(leftoverHome, validRecord([entry('m001', '新库合法')], 3, { migratedFrom: 'AGENTS.md' }))
  const leftoverAgents = join(leftoverHome, 'AGENTS.md')
  const leftoverRaw = Buffer.from(`${migPrefix}${BEGIN_MARKER}\r\n${MEMORY_HEADING}\r\n${formatEntry(legacyEntries[0])}\r\n${migSuffix}`, 'utf8')
  writeFileSync(leftoverAgents, leftoverRaw)
  const leftoverMemory = readFileSync(memoryFilePath(leftoverHome))
  const leftoverStore = createMemoryStore({ home: leftoverHome, now })
  await leftoverStore.ready()
  check(leftoverStore.status().state === 'blocked' && leftoverStore.sectionText() === '', 'leftover corrupt block disables a valid memory snapshot')
  check((await errorOf(leftoverStore.list()))?.code === 'memory-migration-blocked', 'leftover corrupt block reports blocked')
  check(readFileSync(leftoverAgents).equals(leftoverRaw) && readFileSync(memoryFilePath(leftoverHome)).equals(leftoverMemory),
    'leftover corrupt block leaves both files untouched')

  // Interrupted phase 1->2: both the copied memory.json and the original block exist.
  const crashHome = freshHome('migrate-interrupted')
  const crashAgents = join(crashHome, 'AGENTS.md')
  const crashOriginal = Buffer.from(`${migPrefix}${buildManagedBlock(legacyEntries, '\r\n')}${migSuffix}`, 'utf8')
  writeFileSync(crashAgents, crashOriginal)
  writeMemory(crashHome, {
    ...validRecord(legacyEntries, 1, {
      migratedFrom: 'AGENTS.md',
      migration: { source: 'AGENTS.md', at: ISO(), importedEntries: 2 },
    }),
  })
  const crashMemoryBytes = readFileSync(memoryFilePath(crashHome))
  const crashStore = createMemoryStore({ home: crashHome, now })
  await crashStore.ready()
  const crashList = await crashStore.list()
  check(crashList.revision === 1 && JSON.stringify(crashList.entries) === JSON.stringify(legacyEntries),
    'interrupted migration keeps entries without re-appending duplicates')
  check(readFileSync(memoryFilePath(crashHome)).equals(crashMemoryBytes), 'identical leftover block needs no memory rewrite')
  check(readFileSync(crashAgents).equals(Buffer.from(`${migPrefix}${migSuffix}`, 'utf8')), 'interrupted migration removes the leftover block')
  check(readFileSync(migrationBackupFilePath(crashHome)).equals(crashOriginal), 'interrupted migration still backs up the original AGENTS.md')

  // Rollback re-upgrade: old version wrote m003 into the exported block. Merge it once.
  const mergeHome = freshHome('migrate-merge')
  const mergeAgents = join(mergeHome, 'AGENTS.md')
  const mergeBaseEntries = [entry('m001', '甲'), entry('m002', '乙')]
  writeMemory(mergeHome, validRecord(mergeBaseEntries, 3, {
    migratedFrom: 'AGENTS.md',
    migration: { source: 'AGENTS.md', at: ISO(), importedEntries: 2 },
  }))
  const mergeBlock = buildManagedBlock([...mergeBaseEntries, entry('m003', '回滚期间新增')], '\r\n')
  const mergeOriginal = Buffer.from(`${migPrefix}${mergeBlock}${migSuffix}`, 'utf8')
  writeFileSync(mergeAgents, mergeOriginal)
  const mergeStore = createMemoryStore({ home: mergeHome, now })
  await mergeStore.ready()
  const mergedState = await mergeStore.list()
  check(mergedState.revision === 4 && mergedState.entries.length === 3
    && mergedState.entries.at(-1).id === 'm003' && mergedState.entries.at(-1).text === '回滚期间新增',
    're-upgrade merges the new legacy entry once and bumps revision')
  const mergedDoc = JSON.parse(readFileSync(memoryFilePath(mergeHome), 'utf8'))
  check(mergedDoc.migratedFrom === 'AGENTS.md' && mergedDoc.migration?.mergedEntries === 1, 'merge records migration status')
  check(readFileSync(mergeAgents).equals(Buffer.from(`${migPrefix}${migSuffix}`, 'utf8')), 'merge removes only the leftover block')
  check(readFileSync(migrationBackupFilePath(mergeHome)).equals(mergeOriginal), 'merge backs up the pre-removal AGENTS.md')
  const mergedOnceBytes = readFileSync(memoryFilePath(mergeHome))
  // Old version (or a crash) left the same block text again: no duplicate, no revision bump.
  writeFileSync(mergeAgents, Buffer.from(`${migPrefix}${mergeBlock}${migSuffix}`, 'utf8'))
  await mergeStore.refresh()
  check(readFileSync(memoryFilePath(mergeHome)).equals(mergedOnceBytes), 're-running merge with identical entries does not bump revision')
  check((await mergeStore.list()).entries.length === 3, 're-running merge adds no duplicate entries')

  // Same content only once; a changed legacy text for an existing id is kept under a fresh id.
  const conflictMergeHome = freshHome('migrate-merge-conflict')
  const conflictMergeAgents = join(conflictMergeHome, 'AGENTS.md')
  writeMemory(conflictMergeHome, validRecord([entry('m001', '新正文'), entry('m002', '乙')], 2, {
    migratedFrom: 'AGENTS.md', migration: { source: 'AGENTS.md', at: ISO() },
  }))
  const conflictLegacy = [
    entry('m001', '旧正文'),
    entry('m004', '乙'),
    entry('m006', '丙'),
  ]
  writeFileSync(conflictMergeAgents, Buffer.from(`${migPrefix}${buildManagedBlock(conflictLegacy, '\r\n')}${migSuffix}`, 'utf8'))
  const conflictMergeStore = createMemoryStore({ home: conflictMergeHome, now })
  await conflictMergeStore.ready()
  const conflictMerged = await conflictMergeStore.list()
  check(conflictMerged.entries.find(item => item.id === 'm001')?.text === '新正文', 'merge never overwrites an existing id')
  check(conflictMerged.entries.some(item => item.id !== 'm001' && item.text === '旧正文'), 'conflicting legacy text survives under a fresh id')
  check(conflictMerged.entries.filter(item => item.text === '乙').length === 1, 'same content under different ids is kept only once')
  check(conflictMerged.entries.some(item => item.id === 'm006' && item.text === '丙'), 'new legacy id is preserved when free')
  check(conflictMerged.revision === 3 && conflictMerged.entries.length === 4, 'merge adds exactly the unseen texts and bumps revision once')
  check(readFileSync(conflictMergeAgents).equals(Buffer.from(`${migPrefix}${migSuffix}`, 'utf8')), 'conflicting merge still removes the block')

  // A merge that would exceed 200 entries blocks without changing either file.
  const fullMergeHome = freshHome('migrate-merge-full')
  const fullEntries = Array.from({ length: MAX_ENTRIES }, (_, i) => entry(`m${String(i + 1).padStart(3, '0')}`, `条目 ${i + 1}`))
  writeMemory(fullMergeHome, validRecord(fullEntries, 5, { migratedFrom: 'AGENTS.md' }))
  const fullMergeAgents = join(fullMergeHome, 'AGENTS.md')
  const fullMergeRaw = Buffer.from(`${buildManagedBlock([entry('m201', '第 201 条')], '\r\n')}${migSuffix}`, 'utf8')
  writeFileSync(fullMergeAgents, fullMergeRaw)
  const fullMergeMemory = readFileSync(memoryFilePath(fullMergeHome))
  const fullMergeStore = createMemoryStore({ home: fullMergeHome, now })
  await fullMergeStore.ready()
  check(fullMergeStore.status().state === 'blocked' && fullMergeStore.status().diagnostic?.reason === 'too-many-entries',
    'merge overflow blocks migration')
  check(readFileSync(fullMergeAgents).equals(fullMergeRaw) && readFileSync(memoryFilePath(fullMergeHome)).equals(fullMergeMemory),
    'merge overflow leaves both files untouched')
  check(fullMergeStore.sectionText() === '', 'merge overflow injects nothing')

  // -------------------------------------------------------------------------
  // Offline legacy exporter and rollback round trip.
  // -------------------------------------------------------------------------
  const exportHome = freshHome('export')
  const exportStore = createMemoryStore({ home: exportHome, now })
  await exportStore.save('导出甲 {{literal}}')
  await exportStore.save('导出乙')
  const exportAgents = join(exportHome, 'AGENTS.md')
  const exportPrefix = '# 原有约定\r\n\r\n'
  const exportSuffix = '\r\n# 结尾\r\n'
  const oldBlock = buildManagedBlock([entry('m009', '旧块内容')], '\r\n')
  writeFileSync(exportAgents, Buffer.from(`${exportPrefix}${oldBlock}${exportSuffix}`, 'utf8'))
  const exportMemoryBefore = readFileSync(memoryFilePath(exportHome))
  const exported = await exportLegacyMemory({ dshHome: exportHome })
  check(exported.entries === 2 && exported.replaced === true && exported.changed === true, 'exporter reports entries and replacement')
  const exportRaw = readFileSync(exportAgents)
  const exportParsed = parseManagedBlock(exportRaw)
  const exportEntries = JSON.parse(readFileSync(memoryFilePath(exportHome), 'utf8')).entries
  check(exportParsed.present && JSON.stringify(exportParsed.entries) === JSON.stringify(exportEntries),
    'exported block parses back to exactly the memory.json entries')
  check(exportRaw.subarray(0, Buffer.byteLength(exportPrefix)).equals(Buffer.from(exportPrefix, 'utf8'))
    && exportRaw.subarray(exportRaw.length - Buffer.byteLength(exportSuffix)).equals(Buffer.from(exportSuffix, 'utf8')),
    'export preserves bytes outside the replaced block')
  check(exportRaw.includes(Buffer.from(`${BEGIN_MARKER}\r\n`)), 'export uses CRLF when the target file uses CRLF')
  check(readFileSync(memoryFilePath(exportHome)).equals(exportMemoryBefore), 'export never modifies memory.json')

  // No existing block: append with the old separator rule and no re-encoding of outside bytes.
  const appendHome = freshHome('export-append')
  const appendStore = createMemoryStore({ home: appendHome, now })
  await appendStore.save('追加导出')
  const appendAgents = join(appendHome, 'AGENTS.md')
  const appendPrefix = Buffer.from('# 块外内容无换行', 'utf8')
  writeFileSync(appendAgents, appendPrefix)
  await exportLegacyMemory({ dshHome: appendHome })
  const appendRaw = readFileSync(appendAgents)
  const appendParsed = parseManagedBlock(appendRaw)
  check(appendRaw.subarray(0, appendPrefix.length).equals(appendPrefix), 'appended export preserves the outside prefix bytes')
  check(appendParsed.present && appendParsed.entries.length === 1 && appendParsed.entries[0].text === '追加导出',
    'appended export creates a readable block')

  // Rollback round trip: export, simulate 0.7.x adding a memory, then 0.8.0 upgrades again.
  await exportLegacyMemory({ dshHome: exportHome })
  const rollbackRaw = readFileSync(exportAgents)
  const rollbackParsed = parseManagedBlock(rollbackRaw)
  const rollbackNewEntry = entry('m003', '0.7.x 回滚期间写入')
  const rollbackBlock = buildManagedBlock([...rollbackParsed.entries, rollbackNewEntry], '\r\n')
  writeFileSync(exportAgents, replaceOrAppendManagedBlock(rollbackRaw, rollbackBlock))
  const rehomeStore = createMemoryStore({ home: exportHome, now })
  await rehomeStore.ready()
  const rehomeList = await rehomeStore.list()
  check(rehomeList.entries.length === 3 && rehomeList.entries.at(-1).id === 'm003'
    && rehomeList.entries.at(-1).text === rollbackNewEntry.text, 're-upgrade after rollback merges the new legacy entry')
  check(rehomeList.revision === exportEntries.length + 1, 'rollback re-upgrade increments revision once')
  check(readFileSync(exportAgents).equals(Buffer.from(`${exportPrefix}${exportSuffix}`, 'utf8')),
    're-upgrade after rollback removes the exported block and preserves outside bytes')

  // Exporter refuses missing/corrupt source or a corrupt target block, without writes.
  const exportBadHome = freshHome('export-missing-source')
  const keepAgents = join(exportBadHome, 'AGENTS.md')
  writeFileSync(keepAgents, '# 不应改动\n', 'utf8')
  check((await errorOf(exportLegacyMemory({ dshHome: exportBadHome })))?.message.includes('不存在'), 'exporter fails when memory.json is missing')
  check(readFileSync(keepAgents, 'utf8') === '# 不应改动\n', 'missing source leaves AGENTS.md untouched')

  const exportCorruptTargetHome = freshHome('export-corrupt-target')
  const corruptTargetStore = createMemoryStore({ home: exportCorruptTargetHome, now })
  await corruptTargetStore.save('来源合法')
  const corruptTargetAgents = join(exportCorruptTargetHome, 'AGENTS.md')
  const corruptTargetRaw = `${exportPrefix}${BEGIN_MARKER}\r\n${MEMORY_HEADING}\r\n${formatEntry(legacyEntries[0])}\r\n${exportSuffix}`
  writeFileSync(corruptTargetAgents, corruptTargetRaw, 'utf8')
  const corruptTargetError = await errorOf(exportLegacyMemory({ dshHome: exportCorruptTargetHome }))
  check(corruptTargetError?.message.includes('受管块损坏'), 'exporter refuses a corrupt target block')
  check(readFileSync(corruptTargetAgents, 'utf8') === corruptTargetRaw, 'corrupt target block stays byte-identical')

  // The real CLI script runs end to end and exits 0 on success / 1 on failure.
  const cliHome = freshHome('export-cli')
  const cliStore = createMemoryStore({ home: cliHome, now })
  await cliStore.save('CLI 导出条目')
  const cliRun = spawnSync(process.execPath, ['scripts/export-legacy-memory.mjs', '--dsh-home', cliHome], {
    cwd: ROOT, encoding: 'utf8',
  })
  check(cliRun.status === 0 && cliRun.stdout.includes('导出 1 条') && parseManagedBlock(readFileSync(join(cliHome, 'AGENTS.md'))).entries[0]?.text === 'CLI 导出条目',
    'CLI exporter writes the legacy block and exits 0')
  const cliMissingHome = freshHome('export-cli-missing')
  const cliMissing = spawnSync(process.execPath, ['scripts/export-legacy-memory.mjs', '--dsh-home', cliMissingHome], {
    cwd: ROOT, encoding: 'utf8',
  })
  check(cliMissing.status === 1 && cliMissing.stderr.includes('记忆文件不存在'), 'CLI exporter exits 1 with a diagnostic on missing source')
} finally {
  try { rmSync(scratch, { recursive: true, force: true }) } catch { /* best-effort test cleanup */ }
}

function renderedFor(entries) {
  return renderMemorySection(entries)
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-memory JSON store, migration, backup, concurrency and export checks passed')
