/**
 * Host half of `mcp-pack`.
 *
 * The repository's `mcp/servers.json` is the single source of truth for the
 * user's MCP servers. Every enabled entry is contributed to DSH's own
 * `mcpManager` as a registration, which lives exactly as long as this plugin:
 * turning `mcpPack` off unmounts the servers and withdraws their tools, and no
 * profile patch or settings document is rewritten.
 *
 * A name that the profile already configures is skipped, never overridden, so
 * an unfinished migration degrades to a warning instead of a failed fiber.
 *
 * Migration order matters: remove a server from the profile's `mcp-manager`
 * first only when this pack is disabled, or reload this module afterwards —
 * the entries are read once per activation, not watched.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadCatalog } from './catalog.js'

export const inject = ['mcpManager']

/** Repository catalog: `mcp/servers.json` next to the package directory. */
export const CATALOG_FILE = fileURLToPath(new URL('../../mcp/servers.json', import.meta.url))
/** Machine overlay: kept out of git, replaces one entry at a time. */
export const OVERLAY_FILE = fileURLToPath(new URL('../../mcp/servers.local.json', import.meta.url))

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - context carrying `mcpManager`.
 * @param {{ catalogPath?: string, overlayPath?: string }} [config] - path overrides.
 */
export function apply(ctx, config = {}) {
  const catalogPath = typeof config?.catalogPath === 'string' && config.catalogPath.length > 0
    ? config.catalogPath
    : CATALOG_FILE
  const overlayPath = typeof config?.overlayPath === 'string' && config.overlayPath.length > 0
    ? config.overlayPath
    : OVERLAY_FILE

  let catalog
  try {
    catalog = loadCatalog({ catalogPath, overlayPath, readFileSync })
  } catch (error) {
    // A missing or broken catalog must not take the rest of the suite down.
    ctx.logger?.warn?.(`[mcp-pack] catalog unavailable: ${String(error?.message ?? error)}`)
    return
  }
  for (const failure of catalog.errors) ctx.logger?.warn?.(`[mcp-pack] ${failure}`)

  // Registered names must not collide with a server the profile configures.
  const configured = new Set()
  try {
    const listed = ctx.mcpManager.list()
    for (const item of Array.isArray(listed) ? listed : []) {
      if (item && typeof item.name === 'string') configured.add(item.name)
    }
  } catch {
    // A manager whose list is unavailable still validates names on register.
  }

  const disposers = []
  for (const [name, entry] of Object.entries(catalog.servers)) {
    if (configured.has(name)) {
      ctx.logger?.info?.(`[mcp-pack] ${name} is already configured in the profile; skipping the catalog copy`)
      continue
    }
    try {
      disposers.push(ctx.mcpManager.register(name, entry))
    } catch (error) {
      ctx.logger?.warn?.(`[mcp-pack] ${name} was not registered: ${String(error?.message ?? error)}`)
    }
  }

  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch (error) {
        ctx.logger?.warn?.(`[mcp-pack] cleanup failed: ${String(error?.message ?? error)}`)
      }
    }
  })
}
