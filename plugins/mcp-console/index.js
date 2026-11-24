/**
 * Host half of `@local/mcp-console`.
 *
 * GET  /mcp-console/api — merge the live mcpManager view with the configured
 *                        server table from settings.
 * POST /mcp-console/api — { action, ... } refresh | save | delete | toggle |
 *                        restart | probe. Writes always re-read the settings
 *                        row immediately before updating, so a concurrent
 *                        edit is not silently overwritten.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const inject = ['webServer', 'mcpManager', 'settings', 'pluginManager']

const PATH = '/mcp-console/api'

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function bad(message) {
  throw new HttpError(400, message)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function sameOrigin(req, ctx) {
  const origin = req.headers.origin
  return origin === undefined || origin === ctx.webServer.getOrigin()
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = ''
    req.on('data', chunk => {
      text += chunk
      if (text.length > 65536) reject(new Error('Request body too large'))
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(text || '{}'))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('Request aborted')))
  })
}

function hasOwn(object, key) {
  return !!object && Object.prototype.hasOwnProperty.call(object, key)
}

/** Row of settings.describe() that owns the MCP `servers` table. */
function configSource(ctx) {
  let rows = []
  try {
    const described = ctx.settings?.describe?.()
    if (described && typeof described[Symbol.iterator] === 'function') rows = [...described]
  } catch {
    // The live status view still works when settings are unavailable.
  }

  const serversOf = row => {
    const value = row?.value
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const servers = value.servers
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return null
    return servers
  }
  const isMcp = row => typeof row?.ns === 'string' && row.ns.toLowerCase().includes('mcp')
  const withServers = rows.filter(row => serversOf(row))
  const source = withServers.find(isMcp)
    ?? withServers[0]
    ?? rows.find(row => isMcp(row) && typeof row.ns === 'string' && row.ns.includes('mcp-manager'))
    ?? rows.find(isMcp)
    ?? null

  return {
    ns: typeof source?.ns === 'string' ? source.ns : null,
    configured: source ? (serversOf(source) ?? {}) : {},
  }
}

function statusText(status) {
  if (status === undefined || status === null) return ''
  if (typeof status === 'string') return status
  if (typeof status !== 'object') return String(status)
  const state = typeof status.state === 'string' ? status.state : ''
  const detail = typeof status.reason === 'string' && status.reason
    ? status.reason
    : typeof status.lastError === 'string' && status.lastError ? status.lastError : ''
  return detail ? `${state}:${detail}` : state
}

function statusDetail(status) {
  if (!status || typeof status !== 'object') return ''
  const parts = []
  if (typeof status.reason === 'string' && status.reason) parts.push(`reason: ${status.reason}`)
  if (typeof status.lastError === 'string' && status.lastError) parts.push(`lastError: ${status.lastError}`)
  return parts.join('; ')
}

/**
 * Static mcp-client rows keep their config in the profile patch, which Settings
 * does not project. Read that one file directly for display only; the manager
 * never writes it.
 */
function staticPatchConfig(name) {
  try {
    const profileDir = process.env.DSH_PROFILE_DIR
      || join(homedir(), '.dsh', 'profiles', process.env.DSH_PROFILE || 'desktop')
    const lines = readFileSync(join(profileDir, 'cordis.patch.yml'), 'utf8').split(/\r?\n/u)
    let start = -1
    let indent = 0
    for (let index = 0; index < lines.length; index += 1) {
      const match = /^(\s*)- id:\s*(\S+)\s*$/u.exec(lines[index])
      if (match && match[2] === name) {
        start = index
        indent = match[1].length
        break
      }
    }
    if (start < 0) return null
    let end = lines.length
    for (let index = start + 1; index < lines.length; index += 1) {
      const line = lines[index]
      const leading = line.length - line.trimStart().length
      if (leading <= indent && /^\s*-\s/u.test(line)) { end = index; break }
    }
    const block = lines.slice(start, end)
    const field = key => {
      const pattern = new RegExp(`^\\s+${key}:\\s*(.*?)\\s*$`, 'u')
      const line = block.find(item => pattern.test(item))
      if (!line) return ''
      return line.slice(line.indexOf(':') + 1).trim().replace(/^['"]|['"]$/gu, '')
    }
    const args = []
    let inArgs = false
    for (const item of block) {
      if (/^\s+args:\s*$/u.test(item)) { inArgs = true; continue }
      if (!inArgs) continue
      const entry = /^\s+- (.*?)\s*$/u.exec(item)
      if (entry) {
        args.push(entry[1].replace(/^['"]|['"]$/gu, ''))
        continue
      }
      if (/^\s+\S/u.test(item)) inArgs = false
    }
    return { transport: field('transport'), command: field('command'), url: field('url'), cwd: field('cwd'), args }
  } catch {
    return null
  }
}

async function listServers(ctx) {
  const { ns, configured } = configSource(ctx)
  let live = []
  try {
    const listed = await ctx.mcpManager.list()
    if (Array.isArray(listed)) live = listed
  } catch {
    // Status is best-effort; the configuration table still renders.
  }

  const byName = new Map()
  for (const item of live) {
    if (item && typeof item.name === 'string') byName.set(item.name, item)
  }
  const names = new Set([...Object.keys(configured), ...byName.keys()])
  const rows = [...names].map(name => {
    const entry = configured[name] && typeof configured[name] === 'object' ? configured[name] : {}
    const view = byName.get(name)
    return {
      name,
      configured: hasOwn(configured, name) || view?.configured === true,
      status: statusText(view?.status),
      statusDetail: statusDetail(view?.status),
      transport: typeof entry.transport === 'string' ? entry.transport : '',
      command: typeof entry.command === 'string' ? entry.command : '',
      args: Array.isArray(entry.args) ? entry.args.map(item => String(item)) : [],
      cwd: typeof entry.cwd === 'string' ? entry.cwd : '',
      url: typeof entry.url === 'string' ? entry.url : '',
      headers: entry.headers && typeof entry.headers === 'object' && !Array.isArray(entry.headers) ? entry.headers : {},
      env: entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env) ? entry.env : {},
      startupTimeoutMs: timeoutOf(entry.startupTimeoutMs),
      toolCallTimeoutMs: timeoutOf(entry.toolCallTimeoutMs),
      closeTimeoutMs: timeoutOf(entry.closeTimeoutMs),
      reconnect: entry.reconnect && typeof entry.reconnect === 'object' && !Array.isArray(entry.reconnect) ? entry.reconnect : {},
      enabled: hasOwn(configured, name)
        ? (typeof entry.enabled === 'boolean' ? entry.enabled : true)
        : false,
    }
  })
  // Static dsh-mcp-client rows in the profile patch are outside the manager's
  // configured table, but they are still the user's MCP servers. List them so
  // the panel can show and enable/disable them through plugin-manager.
  const described = (() => {
    try {
      const rows = ctx.settings?.describe?.()
      return rows && typeof rows[Symbol.iterator] === 'function' ? [...rows] : []
    } catch {
      return []
    }
  })()
  let plugins = []
  try {
    const listed = await ctx.pluginManager?.listPlugins?.()
    if (Array.isArray(listed)) plugins = listed
  } catch {
    // Static rows are optional; the managed table still works.
  }
  const staticRows = []
  for (const row of plugins) {
    if (!row || typeof row.moduleName !== 'string' || !row.moduleName.includes('dsh-mcp-client')) continue
    const name = typeof row.patchId === 'string' && row.patchId
      ? row.patchId
      : String(row.entryId || '').replace(/^include:/u, '')
    if (!name || names.has(name)) continue
    const setting = described.find(item => item && (
      item.ns === row.entryId
      || item.ns === String(row.entryId || '').replace(/^include:/u, '')
      || item.ns === name
    ))
    const value = setting && setting.value && typeof setting.value === 'object' ? setting.value : {}
    const patch = staticPatchConfig(name)
    const config = {
      transport: patch && patch.transport ? patch.transport : (typeof value.transport === 'string' ? value.transport : ''),
      command: patch && patch.command ? patch.command : (typeof value.command === 'string' ? value.command : ''),
      args: patch && patch.args.length ? patch.args : (Array.isArray(value.args) ? value.args.map(item => String(item)) : []),
      cwd: patch && patch.cwd ? patch.cwd : (typeof value.cwd === 'string' ? value.cwd : ''),
      url: patch && patch.url ? patch.url : (typeof value.url === 'string' ? value.url : ''),
      startupTimeoutMs: timeoutOf(value.startupTimeoutMs),
      toolCallTimeoutMs: timeoutOf(value.toolCallTimeoutMs),
      closeTimeoutMs: timeoutOf(value.closeTimeoutMs),
      reconnect: value.reconnect && typeof value.reconnect === 'object' && !Array.isArray(value.reconnect) ? value.reconnect : {},
    }
    staticRows.push({
      name,
      configured: false,
      source: 'profile',
      rowId: row.entryId,
      status: row.enabled ? 'profile:enabled' : 'profile:disabled',
      statusDetail: '',
      transport: config.transport || (config.url ? 'streamable-http' : 'stdio'),
      command: config.command,
      args: config.args,
      cwd: config.cwd,
      url: config.url,
      headers: value.headers && typeof value.headers === 'object' && !Array.isArray(value.headers) ? value.headers : {},
      env: value.env && typeof value.env === 'object' && !Array.isArray(value.env) ? value.env : {},
      startupTimeoutMs: config.startupTimeoutMs,
      toolCallTimeoutMs: config.toolCallTimeoutMs,
      closeTimeoutMs: config.closeTimeoutMs,
      reconnect: config.reconnect,
      enabled: row.enabled === true,
    })
    names.add(name)
  }

  const all = [...rows, ...staticRows]
  all.sort((a, b) => a.name.localeCompare(b.name))
  return { rows: all, ns }
}

function nameOf(value) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) bad('Invalid server name')
  return name
}

function objectOf(value, field) {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) bad(`${field} must be a JSON object`)
      return parsed
    } catch (error) {
      if (error instanceof HttpError) throw error
      bad(`${field} must be a JSON object`)
    }
  }
  bad(`${field} must be a JSON object`)
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function timeoutOf(value) {
  if (value === undefined || value === null || value === '') return 0
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0
}

async function saveServer(ctx, body) {
  const name = nameOf(body.name)
  const transport = body.transport === 'streamable-http' ? 'streamable-http' : 'stdio'
  if (transport === 'stdio' && !nonEmpty(body.command)) bad('stdio requires command')
  if (transport === 'streamable-http' && !nonEmpty(body.url)) bad('streamable-http requires url')

  let args = body.args ?? []
  if (!Array.isArray(args) || args.some(item => typeof item !== 'string')) bad('args must be an array of strings')
  args = args.map(item => item.trim()).filter(Boolean)

  const headers = objectOf(body.headers, 'headers')
  const env = objectOf(body.env, 'env')
  const reconnect = objectOf(body.reconnect, 'reconnect')

  const entry = { transport }
  if (nonEmpty(body.command)) entry.command = body.command.trim()
  if (args.length) entry.args = args
  if (nonEmpty(body.cwd)) entry.cwd = body.cwd.trim()
  if (nonEmpty(body.url)) entry.url = body.url.trim()
  if (Object.keys(headers).length) entry.headers = headers
  if (Object.keys(env).length) entry.env = env
  for (const key of ['startupTimeoutMs', 'toolCallTimeoutMs', 'closeTimeoutMs']) {
    const value = timeoutOf(body[key])
    if (value > 0) entry[key] = value
  }
  if (Object.keys(reconnect).length) entry.reconnect = reconnect
  entry.enabled = typeof body.enabled === 'boolean' ? body.enabled : true

  const latest = configSource(ctx)
  if (!latest.ns) throw new HttpError(500, 'MCP settings namespace not found')
  await ctx.settings.update(latest.ns, { servers: { ...latest.configured, [name]: entry } })
  return name
}

async function deleteServer(ctx, body) {
  const name = nameOf(body.name)
  const latest = configSource(ctx)
  if (!hasOwn(latest.configured, name)) bad(`Server ${name} is not from configuration and cannot be deleted`)
  if (!latest.ns) throw new HttpError(500, 'MCP settings namespace not found')
  const servers = { ...latest.configured }
  delete servers[name]
  await ctx.settings.update(latest.ns, { servers })
  return name
}

async function toggleServer(ctx, body) {
  const name = nameOf(body.name)
  if (typeof body.enabled !== 'boolean') bad('enabled must be a boolean')
  const latest = configSource(ctx)
  if (!hasOwn(latest.configured, name)) bad(`Server ${name} is not from configuration`)
  if (!latest.ns) throw new HttpError(500, 'MCP settings namespace not found')
  const servers = { ...latest.configured }
  const current = servers[name] && typeof servers[name] === 'object' ? servers[name] : {}
  servers[name] = { ...current, enabled: body.enabled }
  await ctx.settings.update(latest.ns, { servers })
  return { name, enabled: body.enabled }
}

function safeString(value) {
  let text = ''
  try {
    text = typeof value === 'string' ? value : (value === undefined ? '' : JSON.stringify(value, null, 2) ?? '')
  } catch {
    text = String(value)
  }
  if (typeof text !== 'string') text = String(text)
  return text.length > 4000 ? `${text.slice(0, 4000)}\n… (truncated)` : text
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PATH,
    handler: async (req, res) => {
      if (!sameOrigin(req, ctx)) {
        sendJson(res, 403, { ok: false, error: 'Origin mismatch' })
        return
      }

      if (req.method === 'GET') {
        try {
          const { rows, ns } = await listServers(ctx)
          sendJson(res, 200, { ok: true, servers: rows, ns })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: messageOf(error) })
        }
        return
      }

      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' })
        return
      }

      let body
      try {
        body = await readBody(req)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: messageOf(error) })
        return
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: 'Invalid body' })
        return
      }

      try {
        switch (body.action) {
          case 'refresh':
            sendJson(res, 200, { ok: true })
            return
          case 'save': {
            const name = await saveServer(ctx, body)
            sendJson(res, 200, { ok: true, name })
            return
          }
          case 'delete': {
            const name = await deleteServer(ctx, body)
            sendJson(res, 200, { ok: true, name })
            return
          }
          case 'toggle': {
            const result = await toggleServer(ctx, body)
            sendJson(res, 200, { ok: true, ...result })
            return
          }
          case 'setRowEnabled': {
            const rowId = typeof body.rowId === 'string' ? body.rowId : ''
            if (!rowId.startsWith('include:')) bad('Invalid rowId')
            if (typeof body.enabled !== 'boolean') bad('enabled must be a boolean')
            const result = await ctx.pluginManager.setPluginEnabled(rowId, body.enabled)
            sendJson(res, 200, { ok: result.application === 'applied', rowId, enabled: body.enabled, application: result.application })
            return
          }
          case 'restart': {
            const name = nameOf(body.name)
            await ctx.mcpManager.restart(name)
            sendJson(res, 200, { ok: true, name })
            return
          }
          case 'probe': {
            const name = nameOf(body.name)
            const result = await ctx.mcpManager.probe(name)
            sendJson(res, 200, { ok: true, name, result: safeString(result) })
            return
          }
          default:
            bad(`Unknown action: ${typeof body.action === 'string' ? body.action : ''}`)
        }
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500
        sendJson(res, status, { ok: false, error: messageOf(error) })
      }
    },
  }))
}
