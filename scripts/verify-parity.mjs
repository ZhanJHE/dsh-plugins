#!/usr/bin/env node
/**
 * Release-gate entry for the real-host token-usage persistence parity check.
 *
 * `npm run test:parity` already maps to the same script. This wrapper is for
 * the suggested release-task script name `verify:parity` (add that mapping to
 * the root package.json with the release owner's approval).
 */
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshEnvironment, missingDshExitCode, requireDshRequested } from './verify-common.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(repo, 'plugins', 'token-usage', 'test', 'parity.mjs')
const args = process.argv.slice(2)
const required = requireDshRequested(args)
if (required && !dshEnvironment().available) {
  process.exit(missingDshExitCode(true, 'verify:parity'))
}
const forwarded = args.filter(arg => arg !== '--require-dsh')
const result = spawnSync(process.execPath, [script, '--fixture', ...forwarded], {
  cwd: repo,
  stdio: 'inherit',
  windowsHide: true,
})
if (result.error) {
  console.error(`FAIL verify:parity 无法启动: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
