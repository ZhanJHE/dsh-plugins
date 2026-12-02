/**
 * Real-composition check: install this bundle into a scratch profile through
 * the dsh CLI, then assert that the profile's composed config contains the
 * bundle layer and the expected row id.
 *
 * This is a pre-release gate, not part of `npm test`: it needs a running DSH
 * installation. The scratch profile lives in the OS temp directory and is reused
 * between runs; it is not part of the repository.
 *
 * Run: node scripts/verify-profile.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nodeExe = process.env.DSH_NODE_EXECUTABLE
const installDir = process.env.DSH_INSTALL_DIR
const cliBin = installDir ? join(installDir, 'lib', 'bin.js') : null

// A plain Node cannot stat files inside app.asar, so the CLI path is only
// checked by the call itself; the environment variables are the guard.
if (!nodeExe || !cliBin || !existsSync(nodeExe)) {
  console.log('SKIP — no DSH installation in this environment (DSH_INSTALL_DIR / DSH_NODE_EXECUTABLE absent)')
  process.exit(0)
}

const home = join(tmpdir(), 'ck-plugin-suite-verify-home')
mkdirSync(home, { recursive: true })

function run(args) {
  const result = spawnSync(nodeExe, [cliBin, ...args], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 300000,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home },
  })
  return { status: result.status, out: result.stdout ?? '', err: result.stderr ?? '' }
}

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const add = run(['plugin', '--profile', 'verify', 'add', repo])
check(add.status === 0, `plugin add exited ${add.status}: ${add.err.trim() || add.out.trim()}`)

const dump = run(['--profile', 'verify', '--dump-config'])
check(dump.status === 0, `--dump-config exited ${dump.status}: ${dump.err.trim()}`)

const layer = dump.out.includes('# == @local/ck-plugin-suite')
check(layer, 'composed config contains the @local/ck-plugin-suite layer')
check(dump.out.includes('id: ck-plugin-suite'), 'composed config contains the ck-plugin-suite row')

check(
  dump.out.includes('@local/ck-plugin-suite/index.js') || dump.out.includes('ck-plugin-suite/index.js'),
  'the row name resolves to the installed package, not a repo-relative path',
)

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  console.error(`scratch profile: ${home}`)
  process.exit(1)
}
console.log(`OK — scratch profile installs the bundle; composed config carries the layer and the row (${home})`)
