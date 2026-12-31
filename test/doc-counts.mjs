/**
 * Generated count blocks and description counts must follow the contract.
 * Run: node test/doc-counts.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DOC_COUNT_FILES,
  countBlock,
  extractCountBlock,
  syncDescriptionCounts,
} from '../scripts/doc-counts.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const expected = countBlock()
for (const file of DOC_COUNT_FILES) {
  const source = readFileSync(join(root, file), 'utf8')
  const found = extractCountBlock(source)
  check(found.ok, `${file}: generated block must exist once`)
  if (found.ok) check(found.content === expected, `${file}: generated count block is stale`)
}
check(!extractCountBlock('# no markers').ok, 'missing markers are rejected')
check(!extractCountBlock(`${expected}\n${expected}`).ok, 'duplicate markers are rejected')

for (const [file, kind] of [
  ['package.json', 'package'],
  ['locale/zh.json', 'zh'],
  ['locale/en.json', 'en'],
]) {
  const source = readFileSync(join(root, file), 'utf8')
  check(syncDescriptionCounts(source, { kind }) === source,
    `${file}: description counts already follow the contract`)
}

const checkRun = spawnSync(process.execPath, ['scripts/sync-doc-counts.mjs', '--check'], {
  cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true,
})
check(checkRun.status === 0, `docs:check exited ${checkRun.status}: ${checkRun.stderr.trim() || checkRun.stdout.trim()}`)

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — ${DOC_COUNT_FILES.length} generated doc blocks and package/locale description counts follow the contract`)
