/**
 * agent-memory AGENTS.md block store checks. All files live under one scratch
 * directory; the real $DSH_HOME is never touched.
 * Run: node plugins/agent-memory/test/store.mjs
 */
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BEGIN_MARKER,
  END_MARKER,
  ENTRY_PATTERN,
  formatEntry,
  MAX_ENTRIES,
  MAX_TEXT_CHARS,
  MEMORY_HEADING,
  MemoryError,
  createMemoryStore,
  nextEntryId,
  normalizeMemoryText,
  parseManagedBlock,
  usageFrom,
} from '../store.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-agent-memory-'))
const file = join(scratch, 'AGENTS.md')
const sharedFile = join(scratch, 'shared-AGENTS.md')
const now = () => new Date(2026, 11, 14, 12, 0, 0)
const store = createMemoryStore({ file, sharedFile, now })
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function errorOf(promise) {
  try {
    await promise
    return null
  } catch (error) {
    return error
  }
}

function recordBlock(entries) {
  return [BEGIN_MARKER, MEMORY_HEADING, ...entries.map(formatEntry), END_MARKER].join('\n')
}

// Pure helpers.
check(normalizeMemoryText('  a\n b\tc  ') === 'a b c', 'text is flattened to one line')
check(normalizeMemoryText('   ') === undefined, 'blank text is rejected')
check(normalizeMemoryText('x'.repeat(MAX_TEXT_CHARS + 1)) === undefined, 'overlong text is rejected')
check(nextEntryId([{ id: 'm002' }, { id: 'm007' }]) === 'm008', 'next id follows the highest numeric id')
check(nextEntryId([{ id: 'm003' }]) === 'm004', 'next id has a safe gap')
const parsedFixture = parseManagedBlock(recordBlock([{ id: 'm001', date: '2026-12-14', text: 'x' }]))
check(parsedFixture.present && parsedFixture.entries.length === 1, 'pure block parser finds one entry')
check(parsedFixture.entries[0].text === 'x', 'pure block parser reads entry text')

// Initial state does not create the file.
const initial = await store.list()
check(initial.entries.length === 0, 'missing AGENTS.md has no memories')
check(!existsSync(file), 'listing does not create AGENTS.md')
check(initial.usage.availableBytes === 65536 - 2048, 'empty chain reports the full memory budget')

// Save, update, forget, and id allocation.
const first = await store.save('用户偏好中文。')
check(first.entry.id === 'm001', 'first entry gets m001')
check(first.entry.date === '2026-12-14', 'entry date comes from the clock')
check(first.entries.length === 1, 'save returns the new entry list')
let text = readFileSync(file, 'utf8')
check(text.includes(BEGIN_MARKER) && text.includes(END_MARKER) && text.includes(MEMORY_HEADING),
  'new block has both markers and the heading')
check(text.includes('- [m001] (2026-12-14) 用户偏好中文。'), 'new entry is written as one bullet')
check(first.usage.blockBytes > 0 && first.usage.entryCount === 1, 'save reports byte and entry usage')
const second = await store.save('用户主要做智能体与推理优化研究。')
check(second.entries.map(entry => entry.id).join(',') === 'm001,m002', 'second save allocates m002')
const updated = await store.update('m001', '用户偏好中文回答。')
check(updated.entry.date === '2026-12-14', 'update keeps the original date')
check(updated.entry.text === '用户偏好中文回答。', 'update replaces text')
check(updated.entries.length === 2, 'update keeps other entries')
const forgotten = await store.forget('m002')
check(forgotten.id === 'm002' && forgotten.entries.length === 1, 'forget removes one entry')
text = readFileSync(file, 'utf8')
check(!text.includes('m002'), 'forgotten id is removed from AGENTS.md')
check(ENTRY_PATTERN.test('- [m001] (2026-12-14) 用户偏好中文回答。'), 'stored bullet matches the public shape')

// Validation and failure paths.
check((await errorOf(store.save(' ')))?.code === 'invalid-memory-text', 'blank save is rejected')
check((await errorOf(store.save('x'.repeat(MAX_TEXT_CHARS + 1))))?.code === 'invalid-memory-text', 'overlong save is rejected')
check((await errorOf(store.update('missing', 'x')))?.code === 'memory-not-found', 'unknown update is rejected')
check((await errorOf(store.forget('missing')))?.code === 'memory-not-found', 'unknown forget is rejected')
check((await errorOf(store.forget('  ')))?.code === 'invalid-memory-id', 'blank id is rejected')
const beforeInvalid = readFileSync(file, 'utf8')
await errorOf(store.save(' '))
check(readFileSync(file, 'utf8') === beforeInvalid, 'invalid save does not rewrite AGENTS.md')

// Outside bytes, CRLF, and manual lines inside the block are preserved.
const crlfFile = join(scratch, 'AGENTS-crlf.md')
const crlfPrefix = '# 用户约定\r\n- 保持中文\r\n\r\n'
writeFileSync(crlfFile, crlfPrefix, 'utf8')
const crlfStore = createMemoryStore({ file: crlfFile, sharedFile, now })
const crlfSaved = await crlfStore.save('CRLF 记忆')
let crlfText = readFileSync(crlfFile, 'utf8')
check(crlfText.startsWith(crlfPrefix), 'outside bytes before the block stay exact')
check(crlfText.includes(`${BEGIN_MARKER}\r\n`), 'new block uses CRLF in a CRLF file')
check(crlfSaved.usage.outsideBytes === Buffer.byteLength(crlfPrefix, 'utf8'), 'outside byte usage excludes the block')
check(crlfText.includes(MEMORY_HEADING), 'CRLF block contains the heading')

const manualFile = join(scratch, 'AGENTS-manual.md')
const manualPrefix = '# 用户约定\n\n'
const manualSuffix = '\n# 尾部内容\n'
const manualBlock = [
  BEGIN_MARKER,
  MEMORY_HEADING,
  '- [m002] (2026-01-01) 旧记忆',
  '<!-- 用户在块内写的说明，不要覆盖 -->',
  '- [m007] (2026-01-02) 另一条',
  END_MARKER,
].join('\n')
writeFileSync(manualFile, `${manualPrefix}${manualBlock}${manualSuffix}`, 'utf8')
const manualStore = createMemoryStore({ file: manualFile, sharedFile, now })
const manualSaved = await manualStore.save('新增记忆')
check(manualSaved.entry.id === 'm008', 'new id skips existing non-sequential ids')
let manualText = readFileSync(manualFile, 'utf8')
check(manualText.startsWith(manualPrefix) && manualText.endsWith(manualSuffix), 'outside bytes around a block stay exact')
check(manualText.includes('<!-- 用户在块内写的说明，不要覆盖 -->'), 'non-entry lines inside the block are preserved')
await manualStore.update('m002', '旧记忆已更新')
manualText = readFileSync(manualFile, 'utf8')
check(manualText.includes('- [m002] (2026-01-01) 旧记忆已更新'), 'update keeps date and rewrites only that bullet')
await manualStore.forget('m008')
manualText = readFileSync(manualFile, 'utf8')
check(!manualText.includes('m008'), 'forget removes the intended bullet')
check(manualText.startsWith(manualPrefix) && manualText.endsWith(manualSuffix), 'outside bytes stay exact after edit and delete')

// Clear removes the whole managed block and leaves outside content.
const clearFile = join(scratch, 'AGENTS-clear.md')
const clearPrefix = '# 只保留约定\n\n'
writeFileSync(clearFile, clearPrefix, 'utf8')
const clearStore = createMemoryStore({ file: clearFile, sharedFile, now })
await clearStore.save('将被清空')
const cleared = await clearStore.clear()
check(cleared.cleared === true && cleared.entries.length === 0, 'clear removes all entries')
check(readFileSync(clearFile, 'utf8') === clearPrefix, 'clear leaves bytes outside the block exact')
const noBlockClear = await clearStore.clear()
check(noBlockClear.cleared === false, 'clearing without a block is a no-op')

// Corrupt marker pairs are reported and never rewritten.
const badFile = join(scratch, 'AGENTS-bad.md')
const badText = `# 约定\n${BEGIN_MARKER}\n- [m001] (2026-12-14) x\n`
writeFileSync(badFile, badText, 'utf8')
const badStore = createMemoryStore({ file: badFile, sharedFile, now })
const badGet = await errorOf(badStore.list())
check(badGet instanceof MemoryError && badGet.code === 'memory-block-corrupt', 'unpaired marker is reported')
check((await errorOf(badStore.save('x')))?.code === 'memory-block-corrupt', 'corrupt block blocks writes')
check(readFileSync(badFile, 'utf8') === badText, 'corrupt block stays byte-identical')

// Full list cap.
const fullFile = join(scratch, 'AGENTS-full.md')
const fullEntries = Array.from({ length: MAX_ENTRIES }, (_, index) => ({
  id: `m${String(index + 1).padStart(3, '0')}`,
  date: '2026-01-01',
  text: `条目 ${index + 1}`,
}))
writeFileSync(fullFile, recordBlock(fullEntries), 'utf8')
const fullStore = createMemoryStore({ file: fullFile, sharedFile, now })
check((await errorOf(fullStore.save('再塞一条')))?.code === 'memory-list-full', 'entry cap is enforced')
check((await errorOf(fullStore.save('再塞一条')))?.message.includes(String(MAX_ENTRIES)), 'entry cap error names the limit')

// Byte budget checks: outside content and the sibling AGENTS chain both count.
const overFile = join(scratch, 'AGENTS-over.md')
writeFileSync(overFile, 'x'.repeat(65536), 'utf8')
const overStore = createMemoryStore({ file: overFile, sharedFile, now })
check((await errorOf(overStore.save('x')))?.code === 'memory-budget-exceeded', 'outside content consumes the 64KB budget')
check(!readFileSync(overFile, 'utf8').includes('ck-memory'), 'failed budget write adds no block')
const sharedBig = join(scratch, 'shared-big.md')
writeFileSync(sharedBig, Buffer.alloc(65536), { mode: 0o600 })
const sharedStore = createMemoryStore({ file: join(scratch, 'AGENTS-empty.md'), sharedFile: sharedBig, now })
check((await errorOf(sharedStore.save('x')))?.code === 'memory-budget-exceeded', 'sibling AGENTS chain consumes the budget')

// An existing over-budget block can still be repaired by shrinking or deleting.
const repairFile = join(scratch, 'AGENTS-repair.md')
const repairPrefix = 'x'.repeat(65536 - 2048 - 1000)
writeFileSync(repairFile, `${repairPrefix}\n${recordBlock([
  { id: 'm001', date: '2026-01-01', text: '甲'.repeat(300) },
  { id: 'm002', date: '2026-01-01', text: '乙'.repeat(300) },
])}`, 'utf8')
const repairStore = createMemoryStore({ file: repairFile, sharedFile, now })
check((await repairStore.list()).usage.overBudget === true, 'existing over-budget block is reported')
check((await errorOf(repairStore.update('m001', '甲'.repeat(MAX_TEXT_CHARS))))?.code === 'memory-budget-exceeded',
  'over-budget update cannot grow the block')
check((await errorOf(repairStore.update('m001', '短'))) === null, 'over-budget update can shrink the block')
check((await errorOf(repairStore.forget('m002'))) === null, 'over-budget delete is allowed')
check((await repairStore.list()).entries.find(entry => entry.id === 'm001')?.text === '短',
  'shrunken entry is persisted')

// Concurrent saves serialize and do not lose one entry.
const concurrentFile = join(scratch, 'AGENTS-concurrent.md')
const concurrentStore = createMemoryStore({ file: concurrentFile, sharedFile, now })
await Promise.all([concurrentStore.save('并发一'), concurrentStore.save('并发二')])
const concurrent = await concurrentStore.list()
check(concurrent.entries.length === 2, 'concurrent saves both persist')
check(new Set(concurrent.entries.map(entry => entry.id)).size === 2, 'concurrent saves get distinct ids')
check(parseManagedBlock(readFileSync(concurrentFile, 'utf8')).present, 'concurrent result is one valid block')

// No temporary files remain and the newly created AGENTS.md is owner-only on POSIX.
check(readdirSync(scratch).filter(name => name.endsWith('.tmp')).length === 0, 'no temp files remain')
if (process.platform !== 'win32') {
  check((statSync(concurrentFile).mode & 0o777) === 0o600, 'new AGENTS.md mode is 0600')
  const modeFile = join(scratch, 'AGENTS-mode.md')
  writeFileSync(modeFile, '# keep\n', { mode: 0o644 })
  const modeStore = createMemoryStore({ file: modeFile, sharedFile, now })
  await modeStore.save('x')
  check((statSync(modeFile).mode & 0o777) === 0o644, 'existing AGENTS.md mode is preserved')
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — agent-memory AGENTS.md block store checks passed')
