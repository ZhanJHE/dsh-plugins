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
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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

/**
 * Read a legacy policy sidecar as a map of session key to record object.
 * Array/primitive entries are dropped; the file itself is never mutated here.
 */
export function readPolicyRecords(file) {
  const raw = readJson(file)
  const records = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      records[key] = value
    }
  }
  return records
}

/**
 * One-time migration of a legacy JSON sidecar into a declared storageDomain
 * table. It only runs when the sidecar exists and the table has no records.
 * Records failing `isValid` are skipped with a console.error. A successful
 * import archives the sidecar by renaming it to `<file>.imported`; the old
 * file is kept, never deleted. The rename goes through a randomUUID temp name
 * so concurrent or repeated starts cannot collide.
 *
 * @returns {{ imported: number, skipped: number, archived: boolean }}
 */
export async function importLegacySidecar({ file, domain, table, isValid = () => true, label = file }) {
  const target = domain.table(table)
  if (!existsSync(file)) return { imported: 0, skipped: 0, archived: false }
  if (target.size > 0) return { imported: 0, skipped: 0, archived: false }

  let imported = 0
  let skipped = 0
  let failed = 0
  for (const [key, value] of Object.entries(readPolicyRecords(file))) {
    if (!isValid(value)) {
      skipped += 1
      console.error(`[compat] ${label}: skipped invalid record "${key}" during domain import`)
      continue
    }
    try {
      await target.put(key, value)
      imported += 1
    } catch (error) {
      failed += 1
      console.error(`[compat] ${label}: failed to import record "${key}":`, error)
    }
  }

  // Keep the legacy file for audit; do not delete it. If a write failed or a
  // record was skipped, leave the sidecar in place so a later start can retry.
  if (failed > 0) return { imported, skipped, archived: false }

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
