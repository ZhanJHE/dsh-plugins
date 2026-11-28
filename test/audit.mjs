/**
 * Architecture audit and baseline invariants.
 * Run: node test/audit.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const baseline = JSON.parse(readFileSync(join(root, 'architecture/baseline.json'), 'utf8'))
const keys = []
for (const item of baseline) {
  check(typeof item.message === 'string' && item.message.trim() !== '', `baseline entry has a message: ${item.rule}|${item.file}`)
  check(typeof item.reason === 'string' && item.reason.trim() !== '', `baseline entry has a reason: ${item.rule}|${item.file}`)
  check(Number.isFinite(Date.parse(item.expires)), `baseline entry has an expiry: ${item.rule}|${item.file}`)
  keys.push(`${item.rule}|${item.file}|${item.message}`)
}
check(new Set(keys).size === keys.length, 'baseline keys are unique')

const auditSource = readFileSync(join(root, 'audit/run.mjs'), 'utf8')
check(auditSource.includes('finding.message ??'), 'waiver key includes the finding message')
check(auditSource.includes("z-index\\s*:"), 'UI-01 also detects CSS z-index')

const run = args => {
  const result = spawnSync(process.execPath, ['audit/run.mjs', ...args], { cwd: root, encoding: 'utf8' })
  check(result.status === 0 || (args.includes('--strict') && result.status === 1), `audit ${args.join(' ')} exits as expected`)
  return JSON.parse(result.stdout)
}
const normal = run(['--json'])
const strict = run(['--strict', '--json'])
check(normal.counts.errors === 0 && normal.counts.warnings === 0, 'normal audit has no active findings')
check(strict.findings.length === strict.counts.errors + strict.counts.warnings, 'strict audit lists every finding')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — audit baseline and waiver key checks passed')
