#!/usr/bin/env node
/**
 * Runtime verification against an installed DSH (0.3 or 0.4 compatible).
 *
 * Unlike verify-profile.mjs (which only prints the composed config), this boots
 * a fresh scratch Web Host in a temporary DSH_HOME and checks live activation:
 * every contract Loader row and preset is mounted AND active, the Client boot
 * graph holds the independent component packages, and the terminal/relay
 * loopback bridges answer authenticated status probes.
 *
 * Run: npm run verify:runtime    (needs DSH_NODE_EXECUTABLE / DSH_INSTALL_DIR)
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const { PRESETS, SUBPACKAGES, CLIENT_SUBPACKAGES, packageNameOf, ROOT } = await import('../architecture/contract.mjs')

/** The stable PluginFiberPhase value reported by DSH for a running plugin. */
export const ACTIVE_FIBER_PHASE = 'active'

/**
 * Check one live Loader/inventory row. Missing, disabled, diagnosed, or any
 * non-active phase (pending/loading/unloading/failed/null) is a failure.
 * @param {object|undefined} row - row from PluginManager.listPlugins().
 * @param {string} label - name used in the diagnostic.
 * @param {{ requireEnabled?: boolean }} options - presets keep the old contract.
 * @returns {string|null} a failure message, or null when the row is active.
 */
export function rowActivationFailure(row, label = 'live Loader row', { requireEnabled = true } = {}) {
  if (!row) return `${label} missing`
  if (requireEnabled && row.enabled !== true) return `${label} disabled`
  if (row.diagnostic != null) return `${label} has a failure diagnostic: ${row.diagnostic}`
  if (row.fiberPhase !== ACTIVE_FIBER_PHASE) {
    return `${label} is not active (fiberPhase: ${row.fiberPhase == null ? 'missing' : String(row.fiberPhase)})`
  }
  return null
}

const ACTIVATION_WARNING_PATTERNS = [
  /did not activate/iu,
  /\bpending\b\s*\(waiting for services?/iu,
  /\bwaiting for services?:/iu,
  /is waiting for activation/iu,
  /\bis pending\b.*(?:service|inject|activation)/iu,
]

/**
 * Extract real Host stderr lines that mean a plugin did not activate (pending
 * on a service, failed, or waiting). Generic words such as "pending build
 * scripts" are deliberately not matched.
 * @param {string} stderr - captured stderr text.
 * @returns {string[]} matching lines.
 */
export function activationWarningLines(stderr) {
  return String(stderr ?? '').split(/\r?\n/u)
    .filter(line => ACTIVATION_WARNING_PATTERNS.some(pattern => pattern.test(line)))
}

function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  const invoked = resolve(entry)
  const current = fileURLToPath(import.meta.url)
  return process.platform === 'win32'
    ? invoked.toLowerCase() === current.toLowerCase()
    : invoked === current
}

async function main() {
  const required = requireDshRequested()
  const { nodeExe, cliBin, available } = dshEnvironment()
  if (!available) return missingDshExitCode(required, 'verify:runtime')

  const failures = []
  const check = (ok, message) => { if (!ok) failures.push(message) }
  const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

  const scratch = mkdtempSync(join(tmpdir(), 'dsh-runtime-verify-'))
  const home = join(scratch, 'home')
  const probeDir = join(scratch, 'probe-bundle')
  const probeOut = join(scratch, 'probe.json')
  mkdirSync(home, { recursive: true })
  mkdirSync(probeDir, { recursive: true })

  const baseEnv = { ...process.env }
  delete baseEnv.DSH_PROFILE
  delete baseEnv.DSH_PROFILE_DIR
  delete baseEnv.DSH_WEB_URL
  delete baseEnv.DSH_SESSION_ID

  function childEnv() {
    return {
      ...baseEnv,
      ELECTRON_RUN_AS_NODE: '1',
      DSH_HOME: home,
      DSH_RUNTIME_PROBE_OUT: probeOut,
    }
  }

  function run(args, timeout = 180_000) {
    return spawnSync(nodeExe, [cliBin, ...args], {
      cwd: repo,
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      env: childEnv(),
    })
  }

  // A disposable probe bundle reads the live Host state and writes one JSON file.
  const probeSource = [
    "import { writeFileSync } from 'node:fs'",
    "export const inject = ['pluginManager', 'agentPresets', 'clientModules']",
    'export function apply(ctx) {',
    '  const out = process.env.DSH_RUNTIME_PROBE_OUT',
    '  ctx.effect(() => {',
    '    let stopped = false',
    '    const collect = async () => {',
    '      await new Promise(resolve => setTimeout(resolve, 2500))',
    '      if (stopped) return',
    '      try {',
    '        const plugins = await ctx.pluginManager.listPlugins()',
    '        const rows = plugins.map(p => ({ entryId: p.entryId, patchId: p.patchId ?? null, moduleName: p.moduleName, enabled: p.enabled, fiberPhase: p.fiberPhase, diagnostic: p.diagnostic ?? null }))',
    '        const presets = await ctx.agentPresets.list()',
    '        const graph = ctx.clientModules.graph()',
    '        writeFileSync(out, JSON.stringify({ ok: true, rows, presets: presets.map(p => ({ id: p.id, broken: p.broken ?? null })), graph: graph.entries.map(e => ({ id: e.id, immediately: e.immediately === true })) }))',
    '      } catch (error) {',
    '        writeFileSync(out, JSON.stringify({ ok: false, error: String(error?.stack ?? error) }))',
    '      }',
    '    }',
    '    void collect()',
    '    return () => { stopped = true }',
    '  })',
    '}',
    '',
  ].join('\n')
  writeFileSync(join(probeDir, 'index.mjs'), probeSource)
  writeFileSync(join(probeDir, 'package.json'), `${JSON.stringify({
    name: '@local/dsh-runtime-probe', version: '1.0.0', private: true, type: 'module',
    exports: { '.': './index.mjs' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, null, 2)}\n`)
  writeFileSync(join(probeDir, 'cordis.patch.yml'), ['- insert:', '    - id: runtime-probe', "      name: './index.mjs'", ''].join('\n'))

  let child
  try {
    let tarball
    try {
      tarball = packBundle(repo, join(scratch, 'pack'))
    } catch (error) {
      failures.push(`npm pack failed: ${error.message}`)
    }
    const init = run(['--profile', 'web', '--dump-config'])
    check(init.status === 0, `init scratch profile exited ${init.status}: ${(init.stderr || init.stdout || '').trim().slice(-500)}`)
    if (tarball !== undefined) {
      const add = run(['plugin', '--profile', 'web', 'add', tarball])
      check(add.status === 0, `plugin add packed bundle exited ${add.status}: ${(add.stderr || add.stdout || '').trim().slice(-800)}`)
    }
    if (failures.length === 0) {
      const addProbe = run(['plugin', '--profile', 'web', 'add', probeDir])
      check(addProbe.status === 0, `plugin add probe exited ${addProbe.status}: ${(addProbe.stderr || addProbe.stdout || '').trim().slice(-800)}`)
    }

    if (failures.length === 0) {
      let stdout = ''
      let stderr = ''
      child = spawn(nodeExe, [cliBin, '--profile', 'web', '--no-open', '--port', '0'], {
        cwd: repo,
        env: childEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', error => { stderr += `\nspawn error: ${error.message}` })

      const deadline = Date.now() + 90_000
      while (!existsSync(probeOut) && Date.now() < deadline && child.exitCode === null) await sleep(250)
      if (process.env.DSH_VERIFY_DEBUG === '1') {
        console.error(`DSH_VERIFY_DEBUG host stderr:\n${stderr}`)
        console.error(`DSH_VERIFY_DEBUG host stdout:\n${stdout}`)
      }
      check(child.exitCode === null, `web host exited before the probe settled (${child.exitCode}); stderr: ${stderr.slice(-1500)}`)
      check(existsSync(probeOut), `probe result did not appear; stderr: ${stderr.slice(-1500)}; stdout: ${stdout.slice(-500)}`)

      if (existsSync(probeOut)) {
        let probe
        try { probe = JSON.parse(readFileSync(probeOut, 'utf8')) } catch (error) {
          probe = { ok: false, error: `unreadable probe JSON: ${error.message}` }
        }
        check(probe.ok === true, `probe reported failure: ${probe.error ?? ''}`)
        if (probe.ok === true) {
          const rows = Array.isArray(probe.rows) ? probe.rows : []
          const byPatchId = new Map(rows.filter(row => typeof row.patchId === 'string').map(row => [row.patchId, row]))
          for (const entry of SUBPACKAGES) {
            const row = byPatchId.get(entry.rowId)
            const failure = rowActivationFailure(row, `live Loader row ${entry.rowId}`)
            check(failure === null, failure ?? '')
          }
          for (const preset of PRESETS) {
            const row = rows.find(item => item.patchId === preset.rowId)
            const failure = rowActivationFailure(row, `live preset row ${preset.rowId}`, { requireEnabled: false })
            check(failure === null, failure ?? '')
            const found = (probe.presets ?? []).find(item => item.id === preset.id)
            check(found !== undefined, `agent preset not registered: ${preset.id}`)
            if (found !== undefined) check(found.broken == null, `agent preset is broken: ${preset.id}: ${found.broken ?? ''}`)
          }
          const graphIds = (probe.graph ?? []).map(item => item.id)
          for (const dir of CLIENT_SUBPACKAGES) {
            const id = packageNameOf(dir)
            check(graphIds.includes(id), `Client boot graph lacks ${id}`)
          }
          check(!graphIds.includes(ROOT.name), 'root bundle must not be a Client package')
          check(graphIds.filter(id => id.startsWith('@local/')).length >= CLIENT_SUBPACKAGES.length,
            `Client boot graph lists ${graphIds.filter(id => id.startsWith('@local/')).length} local packages, expected at least ${CLIENT_SUBPACKAGES.length}`)
        }
      }

      // Host stderr must not report a plugin that stayed pending/failed/waiting.
      const activationWarnings = activationWarningLines(stderr)
      check(activationWarnings.length === 0,
        `web host stderr reported activation warnings: ${activationWarnings.slice(0, 5).join(' | ')}`)

      // Auth-free file checks in the scratch home.
      const suiteDir = join(home, 'ck-plugin-suite')
      const relayEndpoint = join(suiteDir, 'remote-relay-endpoint.json')
      check(existsSync(relayEndpoint), 'remote-relay endpoint file was not written')
      for (const name of ['dsh-remote.cmd', 'dsh-remote']) {
        check(existsSync(join(suiteDir, 'bin', name)), `launcher missing: bin/${name}`)
      }
      for (const [label, file] of [['remote-relay', relayEndpoint]]) {
        if (!existsSync(file)) continue
        try {
          const endpoint = JSON.parse(readFileSync(file, 'utf8'))
          check(typeof endpoint.url === 'string' && endpoint.url.startsWith('http://127.0.0.1:'), `${label} endpoint is not loopback`)
          const answer = await fetch(`${endpoint.url}/v1/status`, {
            headers: { authorization: `Bearer ${endpoint.token}` },
          })
          const body = await answer.json()
          check(answer.status === 200 && body.ok === true, `${label} token-protected status route did not answer ok`)
          const unauthorized = await fetch(`${endpoint.url}/v1/status`)
          check(unauthorized.status === 401, `${label} token-protected status route accepted a missing token`)
        } catch (error) {
          failures.push(`${label} loopback status check failed: ${error.message}`)
        }
      }

      // The DSH Web carrier admits the launch token and issues the session cookie.
      // Use that cookie for real authenticated product routes.
      const match = /dsh web:\s*(https?:\/\/\S+)/u.exec(stdout)
      check(match !== null, `web host did not print its URL; stdout: ${stdout.slice(-500)}`)
      if (match !== null) {
        try {
          const launch = new URL(match[1])
          const page = await fetch(launch, { redirect: 'manual' })
          const rawCookies = typeof page.headers.getSetCookie === 'function'
            ? page.headers.getSetCookie()
            : (page.headers.get('set-cookie') ? [page.headers.get('set-cookie')] : [])
          const cookie = rawCookies.map(value => value.split(';', 1)[0]).join('; ')
          check(page.status >= 200 && page.status < 400, `launch URL answered ${page.status}`)
          check(cookie !== '', 'launch URL did not issue a session cookie')
          if (cookie !== '') {
            // Token usage Host must actually be active, not merely free of boot
            // console errors: its own authenticated route has to answer JSON.
            const tokenToday = await fetch(new URL('/dsh-token-usage/today', launch.origin), {
              headers: { accept: 'application/json', cookie },
            })
            const tokenBody = await tokenToday.json().catch(() => null)
            check(tokenToday.status === 200, `authenticated /dsh-token-usage/today answered ${tokenToday.status}`)
            check(tokenBody !== null && tokenBody.ok !== false && typeof tokenBody.day === 'string' && tokenBody.scan !== undefined,
              `authenticated /dsh-token-usage/today did not return a token snapshot: ${tokenToday.status}`)

            // The relay UI route also proves its Host half activated.
            const relay = await fetch(new URL('/ck-suite/remote-relay?status=1', launch.origin), {
              headers: { accept: 'application/json', cookie },
            })
            const relayBody = await relay.json().catch(() => null)
            check(relay.status === 200 && relayBody?.ok === true,
              `authenticated /ck-suite/remote-relay?status=1 answered ${relay.status}`)

            const noCookie = await fetch(new URL('/ck-suite/remote-relay?status=1', launch.origin), { headers: { accept: 'application/json' } })
            check(noCookie.status === 401 || noCookie.status === 403, `unauthenticated /ck-suite/remote-relay answered ${noCookie.status}`)

            // Project + Memory must answer its authenticated API, return the
            // normalized settings/project shape and reject missing credentials.
            const projectMemory = await fetch(new URL('/project-memory/api', launch.origin), {
              headers: { accept: 'application/json', cookie },
            })
            const projectMemoryBody = await projectMemory.json().catch(() => null)
            check(projectMemory.status === 200 && projectMemoryBody?.ok === true
              && typeof projectMemoryBody?.settings?.autoSaveProject === 'boolean'
              && Array.isArray(projectMemoryBody?.projects)
              && Array.isArray(projectMemoryBody?.memories),
              `authenticated /project-memory/api did not return the project-memory snapshot: ${projectMemory.status}`)
            const projectMemoryNoCookie = await fetch(new URL('/project-memory/api', launch.origin), {
              headers: { accept: 'application/json' },
            })
            check(projectMemoryNoCookie.status === 401 || projectMemoryNoCookie.status === 403,
              `unauthenticated /project-memory/api answered ${projectMemoryNoCookie.status}`)

            // Both new turn-tail features expose their own authenticated ledgers.
            for (const path of ['/follow-up/api', '/generative-ui/api']) {
              const ledger = await fetch(new URL(path, launch.origin), {
                headers: { accept: 'application/json', cookie },
              })
              const ledgerBody = await ledger.json().catch(() => null)
              check(ledger.status === 200 && ledgerBody?.ok === true
                && typeof ledgerBody?.usage?.totalTokens === 'number'
                && ledgerBody?.record === null,
                `authenticated ${path} did not return the auxiliary token ledger: ${ledger.status}`)
              const anonymous = await fetch(new URL(path, launch.origin), {
                headers: { accept: 'application/json' },
              })
              check(anonymous.status === 401 || anonymous.status === 403,
                `unauthenticated ${path} answered ${anonymous.status}`)
            }
          }
        } catch (error) {
          failures.push(`authenticated Web route check failed: ${error.message}`)
        }
      }
      if (stderr.trim() !== '') {
        // Host diagnostics on stderr are worth surfacing; fail only on activation errors we can identify.
        const errors = stderr.split(/\r?\n/u).filter(line => /startup failed|unhandled|Uncaught|TypeError|ReferenceError/u.test(line))
        check(errors.length === 0, `web host stderr reported errors: ${errors.slice(0, 5).join(' | ')}`)
      }
    }
  } finally {
    if (child !== undefined && child.exitCode === null) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      } else {
        child.kill('SIGTERM')
        await sleep(1000)
        if (child.exitCode === null) child.kill('SIGKILL')
      }
      for (let attempt = 0; attempt < 40 && child.exitCode === null; attempt += 1) await sleep(100)
    }
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`)
    return 1
  }
  console.log(`OK — scratch Web Host activated and confirmed active ${SUBPACKAGES.length} feature rows plus ${PRESETS.map(preset => preset.id).join(', ')}; ${CLIENT_SUBPACKAGES.length} independent Client packages; authenticated Web, token-usage, relay, project-memory, follow-up and generative-ui routes answered`)
  return 0
}

if (isMainModule()) {
  main().then(code => {
    if (code !== 0) process.exit(code)
  }, error => {
    console.error(`FAIL verify-runtime crashed: ${error?.stack || error}`)
    process.exit(1)
  })
}
