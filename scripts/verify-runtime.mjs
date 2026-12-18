#!/usr/bin/env node
/**
 * Runtime verification against an installed DSH (recommended 0.3.0-rc.4+).
 *
 * Unlike verify-profile.mjs (which only prints the composed config), this boots
 * a fresh scratch Web Host in a temporary DSH_HOME and checks live activation:
 * every contract Loader row and preset is mounted, the Client boot graph holds
 * the independent component packages, and the terminal/relay loopback bridges
 * answer authenticated status probes.
 *
 * Run: npm run verify:runtime    (needs DSH_NODE_EXECUTABLE / DSH_INSTALL_DIR)
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { PRESETS, SUBPACKAGES, CLIENT_SUBPACKAGES, TOGGLABLE_IDS, packageNameOf, ROOT } = await import('../architecture/contract.mjs')
const nodeExe = process.env.DSH_NODE_EXECUTABLE
const installDir = process.env.DSH_INSTALL_DIR
const cliBin = installDir ? join(installDir, 'lib', 'bin.js') : null
if (!nodeExe || !cliBin || !existsSync(nodeExe)) {
  console.log('SKIP — no DSH installation in this environment (DSH_INSTALL_DIR / DSH_NODE_EXECUTABLE absent)')
  process.exit(0)
}

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

const scratch = mkdtempSync(join(tmpdir(), 'dsh-runtime-verify-'))
const home = join(scratch, 'home')
const busHome = join(scratch, 'agent-bus')
const probeDir = join(scratch, 'probe-bundle')
const probeOut = join(scratch, 'probe.json')
mkdirSync(home, { recursive: true })
mkdirSync(busHome, { recursive: true })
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
    AGENT_BUS_HOME: busHome,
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
let timedOutKill = false
try {
  const init = run(['--profile', 'web', '--dump-config'])
  check(init.status === 0, `init scratch profile exited ${init.status}: ${(init.stderr || init.stdout || '').trim().slice(-500)}`)
  const add = run(['plugin', '--profile', 'web', 'add', repo])
  check(add.status === 0, `plugin add bundle exited ${add.status}: ${(add.stderr || add.stdout || '').trim().slice(-800)}`)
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
          check(row !== undefined, `live Loader row missing: ${entry.rowId}`)
          if (row === undefined) continue
          check(row.enabled === true, `live Loader row disabled: ${entry.rowId}`)
          check(row.diagnostic == null, `live Loader row has a failure diagnostic: ${entry.rowId}: ${row.diagnostic ?? ''}`)
          check(row.fiberPhase !== 'failed', `live Loader row fiber failed: ${entry.rowId}`)
        }
        for (const preset of PRESETS) {
          const row = rows.find(item => item.patchId === preset.rowId)
          check(row !== undefined, `live preset row missing: ${preset.rowId}`)
          if (row !== undefined) {
            check(row.diagnostic == null && row.fiberPhase !== 'failed', `live preset row failed: ${preset.rowId}: ${row.diagnostic ?? row.fiberPhase ?? ''}`)
          }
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

    // Auth-free file checks in the scratch home.
    const suiteDir = join(home, 'ck-plugin-suite')
    const tuiEndpoint = join(suiteDir, 'terminal-cli-endpoint.json')
    const relayEndpoint = join(suiteDir, 'remote-relay-endpoint.json')
    check(existsSync(tuiEndpoint), 'terminal-cli endpoint file was not written')
    check(existsSync(relayEndpoint), 'remote-relay endpoint file was not written')
    for (const name of ['dsh-tui.cmd', 'dsh-tui', 'dsh-remote.cmd', 'dsh-remote']) {
      check(existsSync(join(suiteDir, 'bin', name)), `launcher missing: bin/${name}`)
    }
    for (const [label, file] of [['terminal-cli', tuiEndpoint], ['remote-relay', relayEndpoint]]) {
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
    // Use that cookie for one real authenticated product route.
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
          const api = await fetch(new URL('/ck-suite/modules', launch.origin), {
            headers: { accept: 'application/json', cookie },
          })
          const apiBody = await api.json().catch(() => null)
          check(api.status === 200 && apiBody?.ok === true && Array.isArray(apiBody?.modules),
            `authenticated /ck-suite/modules answered ${api.status}`)
          if (api.status === 200 && Array.isArray(apiBody?.modules)) {
            check(apiBody.modules.length === TOGGLABLE_IDS.length, `/ck-suite/modules lists ${apiBody.modules.length} modules, expected ${TOGGLABLE_IDS.length}`)
            check(apiBody.modules.every(item => item.enabled === true && item.loadError == null), 'control API reports a disabled or failed module')
          }
          const noCookie = await fetch(new URL('/ck-suite/modules', launch.origin), { headers: { accept: 'application/json' } })
          check(noCookie.status === 401 || noCookie.status === 403, `unauthenticated /ck-suite/modules answered ${noCookie.status}`)
        }
      } catch (error) {
        failures.push(`authenticated Web route check failed: ${error.message}`)
      }
    }
    if (stderr.trim() !== '') {
      // Host diagnostics on stderr are worth surfacing; fail only on activation errors we can identify.
      const errors = stderr.split(/\r?\n/u).filter(line => /\[ck-control\]|startup failed|unhandled|Uncaught|TypeError|ReferenceError/u.test(line))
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
  process.exit(1)
}
console.log(`OK — scratch Web Host activated ${SUBPACKAGES.length} feature rows plus ${PRESETS.map(preset => preset.id).join(', ')}; ${CLIENT_SUBPACKAGES.length} independent Client packages; authenticated Web and loopback routes answered`)
