#!/usr/bin/env node
/**
 * Real-composition check: pack this bundle with `npm pack`, install the
 * tarball into a fresh scratch Web profile through the dsh CLI, then assert
 * that the composed config contains the web composition, the bundle layer,
 * every component row, preset row/id and the package-mounted skill directory
 * of presets that declare an entry skill.
 *
 * The scratch profile lives in a unique OS temp directory and is removed before
 * exit. This is a pre-release gate, not part of `npm test`: it needs a running
 * DSH installation. Pass `--require-dsh` or VERIFY_REQUIRE_DSH=1 to turn a
 * missing DSH installation from SKIP into FAIL.
 *
 * Run: node scripts/verify-profile.mjs
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  dshEnvironment,
  missingDshExitCode,
  packBundle,
  requireDshRequested,
} from './verify-common.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { PRESETS, SUBPACKAGES } = await import('../architecture/contract.mjs')
const required = requireDshRequested()
const { nodeExe, cliBin, available } = dshEnvironment()
if (!available) process.exit(missingDshExitCode(required, 'verify:profile'))

const scratch = mkdtempSync(join(tmpdir(), 'dsh-profile-verify-'))
const home = join(scratch, 'home')
mkdirSync(home, { recursive: true })

function run(args) {
  const result = spawnSync(nodeExe, [cliBin, ...args], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 300000,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home },
  })
  return { status: result.status, out: result.stdout ?? '', err: result.stderr ?? '' }
}

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

try {
  let tarball
  try {
    tarball = packBundle(repo, join(scratch, 'pack'))
  } catch (error) {
    failures.push(`npm pack failed: ${error.message}`)
  }

  const create = run(['--profile', 'web', '--dump-config'])
  check(create.status === 0, `--profile web --dump-config exited ${create.status}: ${create.err.trim() || create.out.trim()}`)

  if (tarball !== undefined) {
    const add = run(['plugin', '--profile', 'web', 'add', tarball])
    check(add.status === 0, `plugin add packed bundle exited ${add.status}: ${add.err.trim() || add.out.trim()}`)
  }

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
} finally {
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — scratch Web profile installs the packed bundle; composed config carries ${SUBPACKAGES.length} component rows plus ${PRESETS.map(preset => preset.id).join(', ')}`)
