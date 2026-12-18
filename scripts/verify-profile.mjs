/**
 * Real-composition check: install this bundle into a scratch Web profile
 * through the dsh CLI, then assert that the profile's composed config contains
 * the web composition, the bundle layer, every component row, preset row/id and
 * the package-mounted skill directory of presets that declare an entry skill.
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
const { PRESETS, SUBPACKAGES } = await import('../architecture/contract.mjs')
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

const create = run(['--profile', 'web', '--dump-config'])
check(create.status === 0, `--profile web --dump-config exited ${create.status}: ${create.err.trim() || create.out.trim()}`)

const add = run(['plugin', '--profile', 'web', 'add', repo])
check(add.status === 0, `plugin add exited ${add.status}: ${add.err.trim() || add.out.trim()}`)

const dump = run(['--profile', 'web', '--dump-config'])
check(dump.status === 0, `--dump-config exited ${dump.status}: ${dump.err.trim()}`)

const layer = dump.out.includes('# == @zhanjhe/dsh-plugins')
check(dump.out.includes('@deepseek-ai/dsh-web-app'), 'composed config contains the Web application bundle')
check(layer, 'composed config contains the @zhanjhe/dsh-plugins layer')
for (const entry of SUBPACKAGES) {
  check(dump.out.includes(`id: ${entry.rowId}`), `composed config contains the ${entry.rowId} component row`)
  check(dump.out.includes(`plugins/${entry.dir}/index.js`), `${entry.rowId} points to its nested package entry`)
}
check(dump.out.includes('@deepseek-ai/dsh-agent-preset'), 'composed config contains the preset declaration package')
const rowBlocks = new Map()
for (const block of dump.out.split(/^- id: /mu).slice(1)) {
  const rowId = block.split(/\r?\n/u)[0].trim()
  rowBlocks.set(rowId, `${rowBlocks.get(rowId) ?? ''}\n${block}`)
}
for (const preset of PRESETS) {
  const block = rowBlocks.get(preset.rowId) ?? ''
  check(block !== '', `composed config contains the ${preset.rowId} row`)
  check(new RegExp(`^\\s+id:\\s*${preset.id}\\s*$`, 'mu').test(block), `composed config contains the ${preset.id} preset id`)
  if (preset.skillFile !== undefined) {
    const parts = preset.skillFile.split('/')
    const skillsRoot = parts.slice(0, parts.indexOf('skills') + 1)
    const expression = skillsRoot.map(part => `'${part}'`).join(', ')
    check(skillsRoot.length > 1 && block.includes(expression),
      `composed config mounts the ${preset.id} skill directory inside ${preset.rowId}`)
    if (preset.inherits === 'standard') {
      check(block.includes('@deepseek-ai/dsh-agent-preset/package.json'),
        `composed config keeps the built-in skill directory alongside ${preset.id}`)
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  console.error(`scratch profile: ${home}`)
  process.exit(1)
}
console.log(`OK — scratch Web profile installs the bundle; composed config carries ${SUBPACKAGES.length} component rows plus ${PRESETS.map(preset => preset.id).join(', ')} (${home})`)
