/**
 * Shared release-gate helper checks: strict DSH selection, tarball packing and
 * the missing-DSH SKIP/FAIL behavior of the verify entry points.
 * Run: node test/verify-gates.mjs
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  dshEnvironment,
  missingDshExitCode,
  packBundle,
  requireDshRequested,
} from '../scripts/verify-common.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

check(requireDshRequested(['--require-dsh'], {}), '--require-dsh enables strict mode')
check(requireDshRequested([], { VERIFY_REQUIRE_DSH: '1' }), 'VERIFY_REQUIRE_DSH=1 enables strict mode')
check(requireDshRequested([], { VERIFY_REQUIRE_DSH: 'true' }), 'VERIFY_REQUIRE_DSH=true enables strict mode')
check(!requireDshRequested([], { VERIFY_REQUIRE_DSH: '0' }), 'VERIFY_REQUIRE_DSH=0 keeps optional mode')
check(!requireDshRequested([], {}), 'strict mode is off by default')
check(!dshEnvironment({}).available, 'an empty environment has no DSH installation')
check(!dshEnvironment({ DSH_INSTALL_DIR: 'missing' }).available, 'a missing DSH executable is unavailable')

const originalError = console.error
const originalLog = console.log
const errors = []
const logs = []
console.error = (...args) => { errors.push(args.join(' ')) }
console.log = (...args) => { logs.push(args.join(' ')) }
const missingStrict = missingDshExitCode(true, 'verify:test')
const missingOptional = missingDshExitCode(false, 'verify:test')
console.error = originalError
console.log = originalLog
check(missingStrict === 1 && errors.some(line => line.includes('requires a real DSH installation')),
  'required missing DSH exits 1 with an explicit FAIL')
check(missingOptional === 0 && logs.some(line => line.startsWith('SKIP —')),
  'optional missing DSH exits 0 with SKIP')

const scratch = mkdtempSync(join(tmpdir(), 'verify-gates-pack-'))
try {
  const tarball = packBundle(root, join(scratch, 'pack'))
  check(basenameIsTarball(tarball), `packed artifact is a tgz: ${tarball}`)
  check(statSync(tarball).size > 0, 'packed artifact is not empty')
} catch (error) {
  check(false, `packBundle failed: ${error.message}`)
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

const env = { ...process.env }
delete env.DSH_NODE_EXECUTABLE
delete env.DSH_INSTALL_DIR
delete env.VERIFY_REQUIRE_DSH
for (const [name, requireScript] of [
  ['profile', 'verify-profile.mjs'],
  ['runtime', 'verify-runtime.mjs'],
  ['browser', 'verify-browser.mjs'],
  ['parity', 'verify-parity.mjs'],
]) {
  const optional = spawnSync(process.execPath, [join(root, 'scripts', requireScript)], {
    cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true, env,
  })
  if (name !== 'parity') {
    check(optional.status === 0 && optional.stdout.includes('SKIP —'),
      `${name} optional missing DSH exits 0 with SKIP: status=${optional.status} stdout=${optional.stdout.trim().slice(0, 120)} stderr=${optional.stderr.trim().slice(0, 120)}`)
  }
  const strict = spawnSync(process.execPath, [join(root, 'scripts', requireScript), '--require-dsh'], {
    cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true, env,
  })
  check(strict.status === 1 && strict.stderr.includes('requires a real DSH installation'),
    `${name} strict missing DSH exits 1 with FAIL: status=${strict.status} stderr=${strict.stderr.trim().slice(0, 160)}`)
}

function basenameIsTarball(file) {
  return /^[^/\\]+\.tgz$/u.test(file.replace(/^.*[\\/]/u, ''))
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — strict DSH gates, tarball packing and SKIP/FAIL behavior passed')
