/**
 * Test manifest consistency: unique ids, existing files, all runnable plugin
 * tests and top-level tests covered, and the runner can list a subset as JSON.
 * Run: node test/test-runner.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TESTS, TEST_GROUPS } from '../scripts/test-manifest.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const ids = new Set()
check(TEST_GROUPS.length === 3 && TEST_GROUPS.includes('core') && TEST_GROUPS.includes('plugins') && TEST_GROUPS.includes('audit'),
  'runner groups are core, plugins and audit')
for (const test of TESTS) {
  check(!ids.has(test.id), `duplicate test id: ${test.id}`)
  ids.add(test.id)
  check(TEST_GROUPS.includes(test.group), `unknown group for ${test.id}`)
  check(existsSync(join(root, test.script)), `manifest test file missing: ${test.script}`)
}
check(TESTS.at(-1)?.id === 'architecture-audit', 'architecture audit is the final test')

const listed = new Set(TESTS.map(test => test.script.replaceAll('\\', '/')))
for (const name of readdirSync(join(root, 'test'))) {
  if (name.endsWith('.mjs')) check(listed.has(`test/${name}`), `top-level test missing from manifest: test/${name}`)
}
for (const entry of readdirSync(join(root, 'plugins'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const testDir = join(root, 'plugins', entry.name, 'test')
  if (!existsSync(testDir)) continue
  for (const name of readdirSync(testDir)) {
    if (!name.endsWith('.mjs')) continue
    const relative = `plugins/${entry.name}/test/${name}`
    // The DSH parity gate and its probe/fixture helpers are not ordinary tests.
    if (relative.startsWith('plugins/token-usage/test/parity')) continue
    check(listed.has(relative), `plugin test missing from manifest: ${relative}`)
  }
}

const list = spawnSync(process.execPath, ['scripts/run-tests.mjs', '--list', '--json', '--group', 'audit'], {
  cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true,
})
check(list.status === 0, `runner --list exited ${list.status}`)
try {
  const entries = JSON.parse(list.stdout)
  check(entries.length === 1 && entries[0].id === 'architecture-audit', 'runner --list --json honors --group audit')
} catch (error) {
  check(false, `runner --list --json returned invalid JSON: ${error.message}`)
}
check(TEST_GROUPS.every(group => TESTS.some(test => test.group === group)), 'every group has at least one test')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — test manifest covers ${TESTS.length} tests with unique ids and runnable groups`)
