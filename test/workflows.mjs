/**
 * CI policy checks without a YAML dependency: ordinary CI runs static checks,
 * the unified runner and artifact report; the real-host workflow covers both
 * supported DSH versions, requires a real installation and runs all four gates.
 * Run: node test/workflows.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const read = file => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')

const ci = read('.github/workflows/ci.yml')
check(ci.includes('npm run static'), 'ordinary CI runs lint, typecheck and docs check')
check(ci.includes('npm test -- --report test-report.json'), 'ordinary CI writes a structured test report')
check(ci.includes('actions/upload-artifact@v4'), 'ordinary CI uploads the test report')
check(ci.includes('ubuntu-latest') && ci.includes('windows-latest'), 'ordinary CI keeps the two-OS matrix')
check(ci.includes("node-version: '24.15.0'"), 'ordinary CI pins Node 24.15.0')
check(ci.includes('permissions:\n  contents: read'), 'ordinary CI uses read-only token permissions')

const real = read('.github/workflows/real-host.yml')
check(real.includes('schedule:') && real.includes('workflow_dispatch:'), 'real-host workflow is scheduled and manually triggerable')
check(real.includes('self-hosted') && real.includes('windows'), 'real-host workflow targets a Windows self-hosted runner')
check(real.includes('0.4.0-rc.2') && real.includes('0.3.0-rc.4'), 'real-host matrix covers both DSH versions')
check(real.includes('VERIFY_REQUIRE_DSH=1'), 'real-host workflow makes missing DSH fail')
for (const gate of ['verify:profile', 'verify:runtime', 'verify:browser', 'verify:parity']) {
  check(real.includes(`npm run ${gate}`), `real-host workflow runs ${gate}`)
}
check(existsSync(join(root, 'docs/REAL-HOST-CI.md')), 'real-host runner setup guide exists')
check(read('docs/REAL-HOST-CI.md').includes('DSH_0304_INSTALL_DIR') && read('docs/REAL-HOST-CI.md').includes('DSH_0402_INSTALL_DIR'),
  'real-host guide documents both runner variables')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — CI workflows cover static checks, structured reports, both real DSH versions and strict gates')
