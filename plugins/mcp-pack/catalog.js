/**
 * MCP catalog loading and validation.
 *
 * Kept free of DSH imports so the rules can be unit-tested without a profile.
 * The catalog is plain JSON: `{ version, servers: { <name>: entry } }`. The
 * optional overlay file may add entries or replace one entry wholesale, which
 * is how a different machine keeps its own command paths without editing the
 * tracked catalog.
 */
import { existsSync, readFileSync as readFileSyncNode } from 'node:fs'

const NAME = /^[A-Za-z0-9_-]{1,32}$/u
const TRANSPORTS = new Set(['stdio', 'streamable-http'])
const NUMBER_FIELDS = ['startupTimeoutMs', 'toolCallTimeoutMs', 'closeTimeoutMs']

function stringMap(value, field, name, errors) {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${name}: ${field} must be an object`)
    return null
  }
  const result = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') {
      errors.push(`${name}: ${field}.${key} must be a string`)
      return null
    }
    result[key] = item
  }
  return result
}

function stringList(value, name, errors) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    errors.push(`${name}: args must be an array of strings`)
    return null
  }
  const result = []
  for (const item of value) {
    if (typeof item !== 'string') {
      errors.push(`${name}: args must be an array of strings`)
      return null
    }
    result.push(item)
  }
  return result
}

/**
 * Normalize one entry to the fields `mcpManager.register()` accepts.
 * @param {string} name - server name and tool namespace.
 * @param {unknown} raw - catalog entry.
 * @param {string[]} errors - collected diagnostics; execution continues.
 * @returns {object|null} the normalized registration, or null when invalid.
 */
export function normalizeEntry(name, raw, errors) {
  if (!NAME.test(name)) {
    errors.push(`${name}: invalid server name`)
    return null
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push(`${name}: entry must be an object`)
    return null
  }
  const transport = raw.transport
  if (!TRANSPORTS.has(transport)) {
    errors.push(`${name}: transport must be stdio or streamable-http`)
    return null
  }
  const entry = { transport }
  if (transport === 'stdio') {
    if (typeof raw.command !== 'string' || raw.command.trim().length === 0) {
      errors.push(`${name}: stdio requires command`)
      return null
    }
    const args = stringList(raw.args, name, errors)
    const env = stringMap(raw.env, 'env', name, errors)
    if (args === null || env === null) return null
    entry.command = raw.command.trim()
    entry.args = args
    entry.env = env
    if (typeof raw.cwd === 'string' && raw.cwd.trim().length > 0) entry.cwd = raw.cwd.trim()
  } else {
    if (typeof raw.url !== 'string' || raw.url.trim().length === 0) {
      errors.push(`${name}: streamable-http requires url`)
      return null
    }
    const headers = stringMap(raw.headers, 'headers', name, errors)
    if (headers === null) return null
    entry.url = raw.url.trim()
    entry.headers = headers
  }
  for (const field of NUMBER_FIELDS) {
    const value = raw[field]
    if (value === undefined || value === null) continue
    if (!Number.isSafeInteger(value) || value <= 0) {
      errors.push(`${name}: ${field} must be a positive integer`)
      continue
    }
    entry[field] = value
  }
  if (raw.reconnect !== undefined) {
    if (raw.reconnect === null || typeof raw.reconnect !== 'object' || Array.isArray(raw.reconnect)) {
      errors.push(`${name}: reconnect must be an object`)
    } else {
      entry.reconnect = raw.reconnect
    }
  }
  return entry
}

function readServers(file, readFileSync) {
  if (!existsSync(file)) return null
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file}: expected a JSON object`)
  }
  const servers = parsed.servers
  if (servers === undefined) return {}
  if (servers === null || typeof servers !== 'object' || Array.isArray(servers)) {
    throw new Error(`${file}: servers must be an object`)
  }
  return servers
}

/**
 * Load the tracked catalog, apply the machine overlay, and drop disabled or
 * invalid entries.
 * @param {{ catalogPath: string, overlayPath?: string, readFileSync?: Function }} options - paths.
 * @returns {{ servers: Record<string, object>, errors: string[] }} registrable entries.
 * @throws when the tracked catalog is missing or is not a JSON object.
 */
export function loadCatalog(options) {
  const readFileSync = options.readFileSync ?? readFileSyncNode
  const tracked = readServers(options.catalogPath, readFileSync)
  if (tracked === null) throw new Error(`catalog not found: ${options.catalogPath}`)
  const overlay = options.overlayPath === undefined ? {} : readServers(options.overlayPath, readFileSync) ?? {}
  const merged = { ...tracked, ...overlay }

  const errors = []
  const servers = {}
  for (const [name, raw] of Object.entries(merged)) {
    if (raw && typeof raw === 'object' && raw.enabled === false) continue
    const entry = normalizeEntry(name, raw, errors)
    if (entry !== null) servers[name] = entry
  }
  return { servers, errors }
}
