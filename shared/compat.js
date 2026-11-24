/**
 * ZhanJH的插件包 — Host-side compatibility helpers.
 *
 * Import with a relative path from a subpackage, e.g.
 *   import { dshHome, readJson, writeJsonAtomic } from '../../shared/compat.js'
 *
 * Do NOT import this from a client.js bundle: the browser module graph only
 * allows `react` and externals declared in the subpackage manifest.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Resolve DSH home without walking up from the package directory. */
export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** Read a JSON sidecar. Missing or malformed files behave as an empty object. */
export function readJson(file, fallback = {}) {
  if (!existsSync(file)) return fallback
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback
  } catch {
    return fallback
  }
}

/** Durable write via temp file + rename, with private permissions. */
export function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, file)
}

/**
 * Register an exact webServer route inside the caller's effect so unmounting
 * the plugin removes it. Throws a clear error when the optional service is not
 * mounted in this profile.
 */
export function registerExactRoute(ctx, path, handler) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) throw new Error(`webServer is required for route ${path}`)
  return ctx.effect(() => webServer.register({ kind: 'exact', path, handler }))
}

/** Optional service lookup with a message that names the missing capability. */
export function requireService(ctx, name) {
  const service = ctx.get(name)
  if (service === undefined) throw new Error(`Service "${name}" is not mounted in this profile`)
  return service
}
