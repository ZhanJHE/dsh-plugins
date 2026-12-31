/**
 * ZhanJH的插件包 — Host-side compatibility helpers.
 *
 * Import with a relative path from a subpackage, e.g.
 *   import { dshHome, readJson } from '../../shared/compat.js'
 *
 * Do NOT import this from a client.js bundle: the browser module graph only
 * allows `react` and externals declared in the subpackage manifest.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Resolve DSH home without walking up from the package directory. */
export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** Resolve the shared agents home exactly like DSH's agent-instructions chain. */
export function agentsHome() {
  return process.env.DSH_AGENTS_HOME || join(homedir(), '.agents')
}

function versionFromFile(file) {
  try {
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    const version = manifest && typeof manifest.version === 'string' ? manifest.version.trim() : ''
    return version === '' ? null : version
  } catch {
    return null
  }
}

/**
 * Read the running DSH package version. The launcher publishes profileContext
 * inside the host process; DSH_INSTALL_DIR is only a per-shell-tool env overlay,
 * so it is a fallback for contexts that do not expose profileContext.
 * The manifest does not declare engines.dsh: the comparison only drives
 * advisory UI labels, never installation or activation.
 */
export function installedDshVersion(ctx) {
  try {
    const anchor = ctx?.get?.('profileContext', false)?.installAnchor
    if (typeof anchor === 'string' && anchor.trim() !== '') {
      const direct = versionFromFile(anchor)
      if (direct !== null) return direct
      const nested = versionFromFile(join(anchor, 'package.json'))
      if (nested !== null) return nested
    }
  } catch {
    // Fall through to the shell environment fallback.
  }
  const dir = process.env.DSH_INSTALL_DIR
  if (typeof dir === 'string' && dir.trim() !== '') return versionFromFile(join(dir, 'package.json'))
  return null
}

/** Compare the running DSH with the recommended/tested version. Advisory only. */
export function dshVersionStatus(recommended, ctx) {
  const current = installedDshVersion(ctx)
  const matchesRecommended = current === null ? null : current === recommended
  return {
    current,
    recommended,
    matchesRecommended,
    // Compatibility aliases for callers written against the old gate.
    required: recommended,
    compatible: matchesRecommended,
  }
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

/**
 * Read a legacy policy sidecar as a map of session key to record object.
 * Array/primitive entries are dropped; the file itself is never mutated here.
 */
export function readPolicyRecords(file) {
  const raw = readJson(file)
  // Legacy sidecar keys are user data; keep literal "__proto__"/"constructor"
  // entries as own properties instead of invoking Object.prototype setters.
  const records = Object.create(null)
  for (const [key, value] of Object.entries(raw)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      records[key] = value
    }
  }
  return records
}

/** Read the keys still pending from a previous partial migration, if any. */
function readRetryKeys(marker) {
  if (!existsSync(marker)) return null
  try {
    const parsed = JSON.parse(readFileSync(marker, 'utf8'))
    const keys = Array.isArray(parsed?.pending) ? parsed.pending.filter(key => typeof key === 'string') : []
    return keys.length > 0 ? keys : null
  } catch {
    return null
  }
}

/** Record which keys still need a retry; the sidecar itself stays untouched. */
function writeRetryMarker(marker, keys) {
  try {
    writeFileSync(marker, `${JSON.stringify({ pending: keys, at: new Date().toISOString() })}\n`, 'utf8')
  } catch (error) {
    console.error(`[compat] ${marker}: failed to write retry marker:`, error)
  }
}

function clearRetryMarker(marker) {
  try {
    unlinkSync(marker)
  } catch (error) {
    if (error?.code !== 'ENOENT') console.error(`[compat] ${marker}: failed to clear retry marker:`, error)
  }
}

/**
 * One-time migration of a legacy JSON sidecar into a declared storageDomain
 * table. It runs when the sidecar exists and the table has no records, or when
 * a `<file>.retry` marker left by a previous partial run asks for another pass.
 * Records failing `isValid` are skipped with a console.error. A retry marker
 * lists every key that still needs work, and the sidecar is archived only when
 * all records migrated successfully. Archival renames it to `<file>.imported`;
 * the old file is kept, never deleted. The rename goes through a randomUUID
 * temp name so concurrent or repeated starts cannot collide.
 *
 * @returns {{ imported: number, skipped: number, archived: boolean }}
 */
export async function importLegacySidecar({ file, domain, table, isValid = () => true, label = file }) {
  const target = domain.table(table)
  const marker = `${file}.retry`
  if (!existsSync(file)) return { imported: 0, skipped: 0, archived: false }
  const retryKeys = readRetryKeys(marker)
  // With no marker, a populated table means this migration already ran.
  if (retryKeys === null && target.size > 0) return { imported: 0, skipped: 0, archived: false }

  let imported = 0
  let skipped = 0
  let failed = 0
  const pendingKeys = []
  for (const [key, value] of Object.entries(readPolicyRecords(file))) {
    const retrying = retryKeys !== null && retryKeys.includes(key)
    // On a retry, skip records already committed by an earlier pass.
    if (!retrying && retryKeys !== null && typeof target.get === 'function' && target.get(key) !== undefined) continue
    if (!isValid(value)) {
      skipped += 1
      pendingKeys.push(key)
      console.error(`[compat] ${label}: skipped invalid record "${key}" during domain import`)
      continue
    }
    try {
      await target.put(key, value)
      imported += 1
    } catch (error) {
      failed += 1
      pendingKeys.push(key)
      console.error(`[compat] ${label}: failed to import record "${key}":`, error)
    }
  }

  // Keep the legacy file for audit. A skip or a failed write means the
  // migration is not complete: write the retry marker and do not archive.
  if (skipped > 0 || failed > 0) {
    writeRetryMarker(marker, pendingKeys)
    return { imported, skipped, archived: false }
  }

  clearRetryMarker(marker)
  const archive = `${file}.imported`
  const final = existsSync(archive) ? `${archive}.${randomUUID()}` : archive
  const temp = `${final}.${randomUUID()}.tmp`
  try {
    renameSync(file, temp)
    renameSync(temp, final)
  } catch (error) {
    console.error(`[compat] ${label}: failed to archive sidecar:`, error)
    return { imported, skipped, archived: false }
  }
  return { imported, skipped, archived: true }
}

/** Optional service lookup with a message that names the missing capability. */
export function requireService(ctx, name) {
  const service = ctx.get(name)
  if (service === undefined) throw new Error(`Service "${name}" is not mounted in this profile`)
  return service
}
