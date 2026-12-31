/**
 * Host half of `@local/ps-inventory`.
 *
 * Read-only inventory of the local PowerShell environment: commands, modules,
 * PATH entries, package managers and their installed packages. One exact route
 * serves a cached snapshot; POST forces a recollection.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { registerSecureRoute, sendFailure, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

export const inject = ['webServer']

const execFileAsync = promisify(execFile)
const PATH = '/ps-inventory/api'
const CACHE_MS = 5 * 60 * 1000

/** @param {string} [platform] */
export function platformSupported(platform = process.platform) {
  return platform === 'win32'
}

/**
 * Return an explicit unsupported payload on non-Windows hosts instead of
 * invoking powershell.exe and returning an opaque internal error.
 * @param {string} [platform]
 * @returns {{ supported: false, platform: string, requiredPlatform: 'win32' } | null}
 */
export function unsupportedPlatformPayload(platform = process.platform) {
  if (platformSupported(platform)) return null
  return { supported: false, platform, requiredPlatform: 'win32' }
}

const CORE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$cmds = @(Get-Command -CommandType All -ErrorAction SilentlyContinue)
$typeGroups = @{}
foreach ($c in $cmds) {
  $key = [string]$c.CommandType
  if (-not $typeGroups.ContainsKey($key)) { $typeGroups[$key] = @() }
  $typeGroups[$key] += [string]$c.Name
}
$mods = @(Get-Module -ListAvailable | Select-Object Name,
  @{n='Version';e={$_.Version.ToString()}}, ModuleType,
  @{n='Exported';e={@($_.ExportedCommands.Keys).Count}} | Sort-Object Name, Version -Unique)
$pathDirs = @($env:Path -split ';' | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)
$tools = @()
foreach ($name in @('python','py','pip','uv','uvx','node','npm.cmd','pnpm.cmd','winget','choco','scoop','dotnet','git','pwsh','powershell')) {
  $c = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { $tools += [pscustomobject]@{ name = $name; path = [string]$c.Source } }
}
$r = [ordered]@{
  collectedAt = (Get-Date).ToUniversalTime().ToString('o')
  psVersion = [string]$PSVersionTable.PSVersion
  psEdition = [string]$PSVersionTable.PSEdition
  os = [string][Environment]::OSVersion.VersionString
  machine = [string]$env:COMPUTERNAME
  commandTotal = $cmds.Count
  commandTypes = @{}
  commandSamples = @{}
  moduleTotal = $mods.Count
  modules = @($mods | Select-Object -First 400)
  pathDirectoryCount = $pathDirs.Count
  pathDirectories = @($pathDirs | Select-Object -First 200)
  tools = $tools
}
foreach ($key in @($typeGroups.Keys)) {
  $r.commandTypes[$key] = @($typeGroups[$key]).Count
  $r.commandSamples[$key] = @($typeGroups[$key] | Select-Object -First 150)
}
$r | ConvertTo-Json -Depth 5 -Compress
`

const EXEC_OPTS = {
  encoding: 'utf8',
  windowsHide: true,
  maxBuffer: 8 * 1024 * 1024,
}

function runPowerShell(script, timeoutMs = 15000) {
  return execFileAsync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { ...EXEC_OPTS, timeout: timeoutMs })
}

async function runTool(toolPath, args, timeoutMs = 12000) {
  if (!toolPath) return { ok: false, error: 'not found' }
  try {
    const { stdout } = await execFileAsync(toolPath, args, { ...EXEC_OPTS, timeout: timeoutMs })
    return { ok: true, stdout: String(stdout || '') }
  } catch (error) {
    return { ok: false, error: String(error?.message || error), stdout: String(error?.stdout || '') }
  }
}

function toolPath(tools, name) {
  const found = tools.find(item => String(item.name).toLowerCase() === name.toLowerCase())
  return found?.path || ''
}

async function collectPackages(tools) {
  const out = []

  const python = toolPath(tools, 'python')
  if (python) {
    const script = "import importlib.metadata as m, json; print(json.dumps([{'name': d.metadata['Name'], 'version': d.version} for d in m.distributions() if d.metadata.get('Name')]))"
    const result = await runTool(python, ['-c', script], 15000)
    if (!result.ok) out.push({ name: 'Python 包', error: result.error })
    else {
      try {
        const list = JSON.parse(result.stdout.trim())
        out.push({ name: 'Python 包', manager: 'pip', packageCount: list.length, packages: list.slice(0, 200) })
      } catch (error) {
        out.push({ name: 'Python 包', error: `解析失败：${error.message}` })
      }
    }
  }

  const npm = toolPath(tools, 'npm.cmd') || toolPath(tools, 'npm')
  if (npm) {
    const result = await runTool(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd list -g --depth=0 --json'], 15000)
    if (!result.ok) out.push({ name: 'npm 全局包', error: result.error })
    else {
      try {
        const deps = JSON.parse(result.stdout.trim()).dependencies || {}
        const list = Object.entries(deps).map(([name, value]) => ({ name, version: value?.version || '' }))
        out.push({ name: 'npm 全局包', manager: 'npm', packageCount: list.length, packages: list.slice(0, 200) })
      } catch (error) {
        out.push({ name: 'npm 全局包', error: `解析失败：${error.message}` })
      }
    }
  }

  const uv = toolPath(tools, 'uv')
  if (uv) {
    const result = await runTool(uv, ['tool', 'list'], 12000)
    if (!result.ok) out.push({ name: 'uv 工具', error: result.error })
    else {
      const list = []
      for (const line of result.stdout.split(/\r?\n/)) {
        const match = /^\s*(\S+)\s+(v?\S+)/.exec(line)
        if (match) list.push({ name: match[1], version: match[2] })
      }
      out.push({ name: 'uv 工具', manager: 'uv', packageCount: list.length, packages: list.slice(0, 200) })
    }
  }

  const dotnet = toolPath(tools, 'dotnet')
  if (dotnet) {
    const [sdks, runtimes] = await Promise.all([
      runTool(dotnet, ['--list-sdks'], 10000),
      runTool(dotnet, ['--list-runtimes'], 10000),
    ])
    const list = []
    if (sdks.ok) for (const line of sdks.stdout.split(/\r?\n/)) if (line.trim()) list.push({ name: `SDK ${line.trim()}` })
    if (runtimes.ok) for (const line of runtimes.stdout.split(/\r?\n/)) if (line.trim()) list.push({ name: line.trim() })
    out.push({
      name: '.NET',
      manager: 'dotnet',
      packageCount: list.length,
      packages: list.slice(0, 200),
      error: sdks.ok && runtimes.ok ? undefined : `${sdks.error || ''} ${runtimes.error || ''}`.trim() || undefined,
    })
  }

  const winget = toolPath(tools, 'winget')
  if (winget) {
    const result = await runTool(winget, ['list', '--disable-interactivity', '--accept-source-agreements'], 15000)
    if (!result.ok) out.push({ name: 'winget 应用', error: result.error })
    else {
      const lines = result.stdout.replace(/\r/g, '\n').split(/\n/)
        .filter(line => line.trim() && !/^-{3,}/.test(line) && !/^\s*(名称|Name)\s/.test(line))
      const list = lines.map(line => line.trim().split(/\s{2,}/)[0]).filter(Boolean)
      out.push({ name: 'winget 应用', manager: 'winget', packageCount: list.length, packages: list.slice(0, 200).map(name => ({ name })) })
    }
  }

  return out
}

async function collect() {
  const { stdout } = await runPowerShell(CORE_SCRIPT)
  const core = JSON.parse(String(stdout).replace(/^\uFEFF/u, '').trim())
  const pwsh = toolPath(core.tools || [], 'pwsh')
  if (pwsh) {
    const result = await runTool(pwsh, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], 8000)
    core.pwshVersion = result.ok ? result.stdout.trim() : ''
  }
  core.packages = await collectPackages(core.tools || [])
  return core
}

export function apply(ctx) {
  // Per-plugin state: every apply gets its own cache and in-flight collection.
  let cache = null
  let pending = null
  /** Guards the cache against an older, slower collection overwriting a newer one. */
  let generation = 0

  async function collectFresh() {
    const ticket = ++generation
    const data = await collect()
    if (ticket >= generation) cache = { at: Date.now(), data }
    return data
  }

  async function snapshot(force) {
    const now = Date.now()
    if (!force && cache && now - cache.at < CACHE_MS) return cache.data
    // A forced POST recollection never joins an in-flight GET collection: its
    // result must come from a fresh run instead of a stale in-flight promise.
    if (force) return collectFresh()
    if (!pending) {
      pending = collectFresh()
        .catch(error => { if (!cache) throw error; return cache.data })
        .finally(() => { pending = null })
    }
    return pending
  }

  return registerSecureRoute(ctx, {
    path: PATH,
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'POST') {
        sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
        return
      }
      const unsupported = unsupportedPlatformPayload()
      if (unsupported !== null) {
        sendJson(res, 200, { ok: true, ...unsupported })
        return
      }
      try {
        const data = await snapshot(req.method === 'POST')
        sendJson(res, 200, { ok: true, supported: true, ...data })
      } catch (error) {
        console.error(`[${PATH}]`, error)
        sendFailure(res, STATUS_BY_CODE.internal, 'inventory-unavailable', 'PowerShell inventory is unavailable.')
      }
    },
  })
}
