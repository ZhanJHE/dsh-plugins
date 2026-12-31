#!/usr/bin/env node
/**
 * Sequential test runner with concise PASS/FAIL lines, failure output capture,
 * optional group/id filters and a JSON report. Zero dependencies.
 *
 * Run: node scripts/run-tests.mjs [--group core|plugins|audit] [--only id,id]
 *      [--filter text] [--list] [--json] [--report path] [--bail]
 *      [--timeout-ms 300000]
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TESTS, TEST_GROUPS } from './test-manifest.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const values = []
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--group' || arg === '--only' || arg === '--filter' || arg === '--report' || arg === '--timeout-ms') {
    values.push([arg, args[++index]])
  }
}
const hasFlag = flag => args.includes(flag)
const valueOf = flag => values.find(([name]) => name === flag)?.[1]
const groups = new Set(values.filter(([name]) => name === '--group').map(([, value]) => String(value)))
const only = new Set(values.filter(([name]) => name === '--only').flatMap(([, value]) => String(value).split(',')).filter(Boolean))
const filter = valueOf('--filter')
const timeoutMs = Number(valueOf('--timeout-ms')) || 300_000
const listOnly = hasFlag('--list')
const jsonMode = hasFlag('--json')
const reportPath = valueOf('--report')
const bail = hasFlag('--bail')

for (const group of groups) {
  if (!TEST_GROUPS.includes(group)) {
    console.error(`FAIL — unknown test group: ${group}`)
    process.exit(2)
  }
}
const selected = TESTS.filter(test =>
  (groups.size === 0 || groups.has(test.group))
  && (only.size === 0 || only.has(test.id))
  && (!filter || test.id.includes(filter) || test.script.includes(filter)))

if (selected.length === 0) {
  console.error('FAIL — no tests matched the selection')
  process.exit(2)
}
if (listOnly) {
  if (jsonMode) console.log(JSON.stringify(selected, null, 2))
  else for (const test of selected) console.log(`${test.group}\t${test.id}\t${test.script}`)
  process.exit(0)
}

/** @typedef {{ id: string, group: string, script: string, ok: boolean, exitCode: number | null,
 *   signal: string | null, ms: number, finalLine: string }} TestResult */

/** @type {TestResult[]} */
const results = []
const started = Date.now()
for (let index = 0; index < selected.length; index += 1) {
  const test = selected[index]
  const begin = Date.now()
  const result = spawnSync(process.execPath, [test.script], {
    cwd: repo,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  })
  const ms = Date.now() - begin
  const stdout = String(result.stdout ?? '')
  const stderr = String(result.stderr ?? '')
  const ok = result.status === 0 && result.signal === null
  const finalLine = stdout.split(/\r?\n/u).map(line => line.trim()).filter(Boolean).at(-1) ?? ''
  results.push({ ...test, ok, exitCode: result.status, signal: result.signal, ms, finalLine })
  const prefix = `[${String(index + 1).padStart(2)}/${selected.length}]`
  const label = `${test.group}/${test.id}`
  if (result.error || !ok) {
    console.log(`${prefix} FAIL ${label} (${ms}ms)`)
    if (result.error) console.error(`  spawn error: ${result.error.message}`)
    if (stdout !== '') console.log(`  --- stdout (tail) ---\n${tailText(stdout, 16_000)}`)
    if (stderr !== '') console.error(`  --- stderr (tail) ---\n${tailText(stderr, 8_000)}`)
    if (bail) break
  } else {
    console.log(`${prefix} PASS ${label} (${ms}ms)${finalLine ? ` — ${finalLine}` : ''}`)
  }
}

const passed = results.filter(result => result.ok).length
const failed = results.length - passed
const totalMs = Date.now() - started
const summary = {
  ok: failed === 0,
  total: selected.length,
  run: results.length,
  passed,
  failed,
  totalMs,
  results,
}
if (reportPath) writeFileSync(resolve(repo, reportPath), `${JSON.stringify(summary, null, 2)}\n`)
if (jsonMode) console.log(JSON.stringify(summary, null, 2))
else if (failed > 0) console.log(`FAIL — ${passed}/${results.length} passed, ${failed} failed (${selected.length - results.length} not run) in ${totalMs}ms`)
else console.log(`OK — ${passed}/${results.length} tests passed across ${[...new Set(results.map(result => result.group))].join(', ')} in ${totalMs}ms`)
process.exit(failed > 0 || results.length !== selected.length ? 1 : 0)

function tailText(value, max) {
  return value.length <= max ? value.trimEnd() : `…${value.slice(-max).trimEnd()}`
}
