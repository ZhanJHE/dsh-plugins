/**
 * Pack check: the published file list must carry every file the runtime reads.
 * A missing locale, icon, detail document or patch silently breaks the Plugin
 * Manager display while installation still succeeds.
 *
 * Run: node scripts/verify-pack.mjs
 */
import { execSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Windows needs the shell for npm.cmd; the command string is fixed, no user input.
const raw = execSync('npm pack --dry-run --json', {
  cwd: repo,
  encoding: 'utf8',
  timeout: 120000,
})
const parsed = JSON.parse(raw)
const files = (parsed[0]?.files ?? []).map(entry => entry.path)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const required = [
  'package.json',
  'cordis.patch.yml',
  'index.js',
  'client.js',
  'icon.svg',
  'README.md',
]
for (const file of required) check(files.includes(file), `packed files include ${file}`)

const prefixes = ['locale/', 'docs/', 'plugins/', 'presets/', 'skills/', 'shared/', 'architecture/', 'audit/', 'test/', '开发文档/', 'scripts/']
for (const prefix of prefixes) {
  check(files.some(file => file.startsWith(prefix)), `packed files include ${prefix}`)
}

check(files.some(file => /^locale\/[^/]+\.json$/u.test(file)), 'packed files include a locale JSON')
check(files.some(file => entryPath(file, 'docs/DETAIL.md')), 'packed files include docs/DETAIL.md')
check(files.some(file => entryPath(file, 'docs/DETAIL.zh.md')), 'packed files include docs/DETAIL.zh.md')
check(files.some(file => entryPath(file, 'docs/preview.svg')), 'packed files include docs/preview.svg')

function entryPath(file, target) {
  return file === target
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — npm pack carries ${files.length} files including the runtime, display and audit assets`)
