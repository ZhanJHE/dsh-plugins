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
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { registerSecureRoute, readJsonBody, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

export const inject = ['webServer', 'mcpManager', 'settings', 'pluginManager', 'credentials']

const PATH = '/mcp-console/api'
/**
 * Settings namespaces are profile entry ids. The active profile declares
 * `- id: mcp-manager` for `@deepseek-ai/dsh-mcp-manager`, so that id is the
 * stable owner of `servers`; no "any row with servers" inference is needed.
 */
const MCP_SETTINGS_NS = 'mcp-manager'
/** Placeholder shown instead of credential-bearing env/header values. */
const REDACTED_CREDENTIAL = '${credential:REDACTED}'
const CONFLICT_MESSAGE = '配置已被其他窗口修改，请刷新后重试。'
/**
 * Credential refs belong to this plugin. Generic env-var names can collide
 * with unrelated credentials, so every ref is derived from a namespace tag
 * plus a stable hash of the server/field/key triple.
 */
function credentialRefOf(name, field, key) {
  let hash = 2166136261
  for (const char of `${name}\u0000${field}\u0000${key}`) {
    hash = Math.imul(hash ^ char.codePointAt(0), 16777619)
  }
  return `mcpc_${(hash >>> 0).toString(36)}`
}

/** Re-read the revision immediately before writing; retry once on conflict. */
async function updateServers(ctx, ns, servers) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const source = configSource(ctx)
    if (source.ns === null || source.revision === undefined) throw new Error('MCP settings row is unavailable')
    try {
      // Settings.update() deep-merges ordinary objects: deleting a server or
      // clearing an optional field would keep the old value. Replace the
      // complete volatile section instead.
      await ctx.settings.replace(ns, { servers }, source.revision)
      return
    } catch (error) {
      if (!isSettingsConflict(error) || attempt === 1) throw error
    }
  }
}
const MIGRATION_FILE = join(dshHome(), 'dsh-mcp-console-credentials-migrated.json')

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
    this.code = status === STATUS_BY_CODE.badRequest ? 'badRequest' : 'internal'
    this.publicMessage = message
  }
}

function bad(message) {
  throw new HttpError(STATUS_BY_CODE.badRequest, message)
}

/** DSH settings rejects a stale describe revision with SettingsConflictError. */
function isSettingsConflict(error) {
  return error?.code === 'SETTINGS_CONFLICT'
    || error?.name === 'SettingsConflictError'
    || error?.status === STATUS_BY_CODE.conflict
}

/** Only publicMessage may reach the browser; the original error is logged. */
function fail(res, error, fallback) {
  if (isSettingsConflict(error)) {
    console.warn('[mcp-console] settings revision conflict')
    sendJson(res, STATUS_BY_CODE.conflict, { ok: false, error: CONFLICT_MESSAGE })
    return
  }
  console.error('[mcp-console]', error)
  sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal, {
    ok: false,
    error: typeof error?.publicMessage === 'string' ? error.publicMessage : fallback,
  })
}

function hasOwn(object, key) {
  return !!object && Object.prototype.hasOwnProperty.call(object, key)
}

function describedRows(ctx) {
  try {
    const described = ctx.settings?.describe?.()
    return described && typeof described[Symbol.iterator] === 'function' ? [...described] : []
  } catch {
    // The live status view still works when settings are unavailable.
    return []
  }
}

/** Exact row of settings.describe() that owns the MCP `servers` table. */
function configSource(ctx, rows = describedRows(ctx)) {
  const source = rows.find(row => row && row.ns === MCP_SETTINGS_NS)
  if (!source) return { ns: null, configured: {}, revision: undefined }
  const value = source.value && typeof source.value === 'object' && !Array.isArray(source.value) ? source.value : {}
  const servers = value.servers && typeof value.servers === 'object' && !Array.isArray(value.servers) ? value.servers : {}
  return { ns: MCP_SETTINGS_NS, configured: servers, revision: source.revision }
}

/** Keep only key names for credential-bearing values on the wire. */
function redactCredentialValues(map) {
  const result = {}
  if (!map || typeof map !== 'object' || Array.isArray(map)) return result
  for (const key of Object.keys(map)) result[key] = REDACTED_CREDENTIAL
  return result
}

/**
 * An edited form echoes REDACTED_CREDENTIAL for unchanged secrets. Preserve the
 * stored value for that key, or omit the key when there is no stored value; a
 * fresh `${credential:REF}` template is written verbatim.
 */
function mergeCredentialValues(incoming, previous) {
  const old = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}
  const merged = {}
  for (const [key, value] of Object.entries(incoming)) {
    if (value === REDACTED_CREDENTIAL) {
      if (hasOwn(old, key)) merged[key] = old[key]
      continue
    }
    merged[key] = value
  }
  return merged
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

async function listServers(ctx) {
  const described = describedRows(ctx)
  const { ns, configured } = configSource(ctx, described)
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
    const fromSettings = hasOwn(configured, name)
    return {
      name,
      // `configured` drives edit/remove in the panel. The live manager also
      // marks runtime registrations (mcp-pack etc.) as configured, but those
      // have no settings entry and must stay read-only here.
      configured: fromSettings,
      status: statusText(view?.status),
      statusDetail: statusDetail(view?.status),
      transport: typeof entry.transport === 'string' ? entry.transport : '',
      command: typeof entry.command === 'string' ? entry.command : '',
      args: Array.isArray(entry.args) ? entry.args.map(item => String(item)) : [],
      cwd: typeof entry.cwd === 'string' ? entry.cwd : '',
      url: typeof entry.url === 'string' ? entry.url : '',
      headers: redactCredentialValues(entry.headers),
      env: redactCredentialValues(entry.env),
      startupTimeoutMs: timeoutOf(entry.startupTimeoutMs),
      toolCallTimeoutMs: timeoutOf(entry.toolCallTimeoutMs),
      closeTimeoutMs: timeoutOf(entry.closeTimeoutMs),
      reconnect: entry.reconnect && typeof entry.reconnect === 'object' && !Array.isArray(entry.reconnect) ? entry.reconnect : {},
      enabled: fromSettings
        ? (typeof entry.enabled === 'boolean' ? entry.enabled : true)
        : false,
    }
  })
  // Static dsh-mcp-client rows are outside the manager's configured table, but
  // they are still the user's MCP servers. List them from plugin-manager so the
  // panel can show and enable/disable them; display fields come from the same
  // settings.describe() rows, never from the profile patch file.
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
    const value = setting && setting.value && typeof setting.value === 'object' && !Array.isArray(setting.value) ? setting.value : {}
    const config = {
      transport: typeof value.transport === 'string' ? value.transport : '',
      command: typeof value.command === 'string' ? value.command : '',
      args: Array.isArray(value.args) ? value.args.map(item => String(item)) : [],
      cwd: typeof value.cwd === 'string' ? value.cwd : '',
      url: typeof value.url === 'string' ? value.url : '',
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
      headers: redactCredentialValues(value.headers),
      env: redactCredentialValues(value.env),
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
  const previous = latest.configured[name] && typeof latest.configured[name] === 'object' && !Array.isArray(latest.configured[name])
    ? latest.configured[name] : {}
  for (const field of ['headers', 'env']) {
    if (!entry[field]) continue
    entry[field] = mergeCredentialValues(entry[field], previous[field])
    if (Object.keys(entry[field]).length === 0) delete entry[field]
  }
  await ctx.settings.replace(latest.ns, { servers: { ...latest.configured, [name]: entry } }, latest.revision)
  return name
}

async function deleteServer(ctx, body) {
  const name = nameOf(body.name)
  const latest = configSource(ctx)
  if (!hasOwn(latest.configured, name)) bad(`Server ${name} is not from configuration and cannot be deleted`)
  if (!latest.ns) throw new HttpError(500, 'MCP settings namespace not found')
  const servers = { ...latest.configured }
  delete servers[name]
  await ctx.settings.replace(latest.ns, { servers }, latest.revision)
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
  await ctx.settings.replace(latest.ns, { servers }, latest.revision)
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

/**
 * One-time migration of literal secret values in the MCP table. A value is
 * stored under the credential seam first, then replaced by a template only
 * after that write succeeded. Any failure keeps the table untouched and leaves
 * the marker absent, so a later activation retries.
 */
async function migrateCredentials(ctx) {
  const credentials = ctx.get('credentials')
  const settings = ctx.get('settings')
  if (credentials === undefined || settings === undefined) return
  if (typeof credentials.set !== 'function' || typeof credentials.describe !== 'function') return
  if (existsSync(MIGRATION_FILE)) return

  try {
    const { ns, configured, revision } = configSource(ctx)
    if (ns === null || revision === undefined) return

    const next = configured && typeof configured === 'object' ? JSON.parse(JSON.stringify(configured)) : {}
    let changed = false

    for (const [serverName, server] of Object.entries(next)) {
      if (!server || typeof server !== 'object') continue
      for (const field of ['env', 'headers']) {
        const map = server[field]
        if (!map || typeof map !== 'object' || Array.isArray(map)) continue
        for (const [key, value] of Object.entries(map)) {
          if (typeof value !== 'string' || value === '' || value.includes('${credential:')) continue
          const ref = credentialRefOf(serverName, field, key)
          // Always write our own ref. Reusing a bare env name could point at
          // an unrelated credential owned by another plugin or by the user.
          await credentials.set(ref, value)
          map[key] = '${credential:' + ref + '}'
          changed = true
        }
      }
    }

    if (changed) await updateServers(ctx, ns, next)
    mkdirSync(dshHome(), { recursive: true })
    writeFileSync(MIGRATION_FILE, `${JSON.stringify({ version: 1, at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
    console.info(`[mcp-console] migrated ${changed ? 'literal secrets' : 'no secrets'} to the credential seam`)
  } catch (error) {
    console.error('[mcp-console] credential migration failed; table left unchanged:', error)
  }
}

export function apply(ctx) {
  let migrated = Promise.resolve()
  const stopRoute = registerSecureRoute(ctx, {
    path: PATH,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        try {
          await migrated
          const { rows, ns } = await listServers(ctx)
          sendJson(res, 200, { ok: true, servers: rows, ns })
        } catch (error) {
          fail(res, error, 'Internal error.')
        }
        return
      }

      if (req.method !== 'POST') {
        sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
        return
      }

      let body
      try {
        body = await readJsonBody(req)
      } catch (error) {
        console.error('[mcp-console] body read failed', error)
        sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest, {
          ok: false,
          error: typeof error?.publicMessage === 'string' ? error.publicMessage : 'Invalid JSON body',
        })
        return
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Invalid body' })
        return
      }

      try {
        await migrated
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
            const application = result?.application
            const needsRestart = application === 'restart-required'
            if (application === 'applied' || needsRestart) {
              sendJson(res, 200, { ok: true, needsRestart, rowId, enabled: body.enabled, application })
              return
            }
            sendJson(res, 200, {
              ok: false,
              needsRestart: false,
              rowId,
              enabled: body.enabled,
              application,
              error: application === 'overridden'
                ? '该静态行被更高优先级的配置覆盖，本次修改未生效。'
                : '静态行修改未生效，请查看插件管理页的状态。',
            })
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
        fail(res, error, 'Internal error.')
      }
    },
  })

  const stopMigration = ctx.effect(() => {
    migrated = migrateCredentials(ctx)
    return () => {}
  })
  return () => {
    stopMigration()
    stopRoute()
  }
}
