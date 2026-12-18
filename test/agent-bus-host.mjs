/**
 * Host-only lifecycle tests for agent-bus:
 * install a PATH shim on apply, remove it when the Cordis effect disposes,
 * preserve unowned files, and expose the concise CLI guide through the shim.
 * Run: node test/agent-bus-host.mjs
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { installAgentBus, SHIM_MARKER, shimContents } = await import(pathToFileURL(join(root, 'lib/agent-bus/host.mjs')).href)
const cliPath = join(root, 'bin', 'agent-bus.mjs')
const work = mkdtempSync(join(tmpdir(), 'agent-bus-host-test-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function fakeCtx() {
  const effects = []
  return {
    effects,
    effect(execute, label) {
      const disposer = execute()
      effects.push({ label, disposer })
      return disposer
    },
  }
}

try {
  const platform = process.platform
  const shimName = platform === 'win32' ? 'agent-bus.cmd' : 'agent-bus'
  const originalPath = platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin'
  const binDir = join(work, 'bin')
  const env = { PATH: originalPath }
  const ctx = fakeCtx()

  installAgentBus(ctx, { binDir, env, platform, nodePath: process.execPath, cliPath })
  const shim = join(binDir, shimName)
  check(ctx.effects.length === 1, 'apply registers one Cordis effect')
  check(ctx.effects[0]?.label === 'agent-bus: managed PATH command shim', 'effect carries an explanatory label')
  check(existsSync(shim), 'apply writes the PATH command shim')
  const first = readFileSync(shim, 'utf8')
  check(first.includes(SHIM_MARKER), 'shim carries ownership marker')
  check(first.includes(cliPath) && first.includes(process.execPath), 'shim points at the bundled CLI and running Node runtime')
  check(env.PATH.startsWith(`${binDir}${delimiter}`), 'apply makes the shim directory visible in this process PATH')

  const helpEnv = { ...process.env, AGENT_BUS_HOME: join(work, 'help-home'), AGENT_BUS_IDLE_MS: '100' }
  const viaShim = platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/c', 'call', shim, '--help'], {
      encoding: 'utf8', env: helpEnv, windowsHide: true,
    })
    : spawnSync(shim, ['--help'], { encoding: 'utf8', env: helpEnv })
  check(viaShim.status === 0 && viaShim.stdout?.includes('local command-line message bus for agents')
    && viaShim.stdout?.includes('agent-bus listen --channel build --timeout 30s'),
  'generated shim launches the CLI and prints the concise guide')
  check(viaShim.stderr === '', 'concise guide exits without stderr noise')

  ctx.effects[0].disposer()
  check(!existsSync(shim), 'effect disposer deletes the managed shim')
  check(env.PATH === originalPath, 'effect disposer restores the process PATH it modified')

  // Re-applying after a disable must work; a second cleanup call must be safe.
  const reopened = fakeCtx()
  installAgentBus(reopened, { binDir, env, platform, nodePath: process.execPath, cliPath })
  check(existsSync(shim), 're-enabling writes the shim again')
  reopened.effects[0].disposer()
  reopened.effects[0].disposer()
  check(!existsSync(shim), 'repeated disposal stays idempotent')
  check(env.PATH === originalPath, 'repeated disposal does not corrupt PATH')

  // If deleting the owned shim fails, the process PATH must still be restored.
  const failing = fakeCtx()
  installAgentBus(failing, { binDir, env, platform, nodePath: process.execPath, cliPath })
  rmSync(shim, { force: true })
  mkdirSync(shim)
  let cleanupThrew = false
  try { failing.effects[0].disposer() } catch { cleanupThrew = true }
  check(cleanupThrew, 'cleanup reports a shim deletion error instead of hiding it')
  check(env.PATH === originalPath, 'cleanup still restores PATH when removing the shim throws')
  rmSync(shim, { recursive: true, force: true })

  // A directory that is already on PATH is left alone after cleanup.
  const existingBin = join(work, 'already-on-path')
  const existingEnv = { PATH: `${existingBin}${delimiter}${originalPath}` }
  const existingCtx = fakeCtx()
  installAgentBus(existingCtx, {
    binDir: existingBin, env: existingEnv, platform, nodePath: process.execPath, cliPath,
  })
  existingCtx.effects[0].disposer()
  check(existingEnv.PATH === `${existingBin}${delimiter}${originalPath}`,
    'cleanup leaves a pre-existing PATH entry untouched')

  // Never overwrite or delete a shim that this plugin did not create.
  const foreignDir = join(work, 'foreign-bin')
  mkdirSync(foreignDir, { recursive: true })
  const foreignFile = join(foreignDir, shimName)
  const foreignContent = '@echo off\r\necho user-owned agent-bus shim\r\n'
  writeFileSync(foreignFile, foreignContent, 'utf8')
  if (platform !== 'win32') chmodSync(foreignFile, 0o755)
  const foreignEnv = { PATH: originalPath }
  let refused = false
  try {
    installAgentBus(fakeCtx(), {
      binDir: foreignDir, env: foreignEnv, platform, nodePath: process.execPath, cliPath,
    })
  } catch (error) {
    refused = /unmanaged shim/u.test(String(error?.message ?? error))
  }
  check(refused, 'apply refuses a same-name shim without the ownership marker')
  check(readFileSync(foreignFile, 'utf8') === foreignContent, 'foreign shim content remains byte-for-byte unchanged')
  check(foreignEnv.PATH === originalPath, 'failed apply does not change PATH')

  check(shimContents({ platform: 'linux', nodePath: '/n/óde', cliPath: "/c'li" }).includes(`'/c'\\''li'`),
    'POSIX shim shell-quotes paths safely')
} finally {
  try { rmSync(work, { recursive: true, force: true }) } catch {}
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-bus host shim apply/dispose, PATH ownership and quick help checks passed')
