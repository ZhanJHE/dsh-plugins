/**
 * ZhanJH的插件包 — single bundle entry.
 *
 * One Loader row mounts this file. Every feature is mounted as its own
 * sub-plugin through `ctx.plugin()`, so a feature that is missing a service or
 * throws in `apply` fails only its own fiber. The row itself waits for the
 * carriers every feature needs, not for the union of all optional services.
 *
 * A module is mounted when its flag in this row's config is true. Editing a flag
 * through configEditor triggers a normal Loader hot reload, so apply() runs
 * again with the new config.
 */
import { apply as applyTurnChime, inject as injectTurnChime } from './plugins/turn-chime/index.js'
import { apply as applyPromptQuickfill, inject as injectPromptQuickfill } from './plugins/prompt-quickfill/index.js'
import { apply as applyTokenUsage, inject as injectTokenUsage } from './plugins/token-usage/index.js'
import { apply as applySkillsManager, inject as injectSkillsManager } from './plugins/skills-manager/index.js'
import { apply as applyMcpConsole, inject as injectMcpConsole } from './plugins/mcp-console/index.js'
import { apply as applySkillPack, inject as injectSkillPack } from './plugins/skill-pack/index.js'
import { apply as applyMcpPack, inject as injectMcpPack } from './plugins/mcp-pack/index.js'
import { apply as applyPsInventory, inject as injectPsInventory } from './plugins/ps-inventory/index.js'
import { apply as applyOpeningInjections, inject as injectOpeningInjections } from './plugins/opening-injections/index.js'
import { apply as applySessionSummary, inject as injectSessionSummary } from './plugins/session-summary/index.js'
import { apply as applyAgentMemory, inject as injectAgentMemory } from './plugins/agent-memory/index.js'
import { apply as applyPanel, inject as injectPanel } from './plugins/ck-control/index.js'
import { dshVersionStatus } from './shared/compat.js'
import { DSH_VERSION_AT_CREATION } from './shared/catalog.js'

/**
 * Services this row waits for. Every feature needs the browser carrier; DSH's
 * WebServer owns route authentication and Connection supplies source checks
 * without plugin code calling the removed pre-0.3 rejection seam. Optional
 * capabilities such as `mcpManager`, `skills` or `sessionPersistence` stay on
 * the sub-plugin that needs them, so a profile without one of them does not
 * keep the whole suite pending.
 */
export const inject = ['webServer', 'profileContext']

/** Historical activation state; the patch row carries the user-facing values. */
const DEFAULTS = Object.freeze({
  turnChime: true,
  promptQuickfill: true,
  tokenUsage: true,
  skillsManager: true,
  mcpConsole: true,
  skillPack: true,
  mcpPack: true,
  psInventory: true,
  openingInjections: true,
  sessionSummary: true,
  agentMemory: true,
  ckControl: true,
})

/**
 * One entry per feature module: the config flag that gates it, the services its
 * own half needs, and the half itself. The order matches the historical apply
 * order; the control panel is mounted last because it owns the switches.
 */
const FEATURE_MODULES = Object.freeze([
  { id: 'turn-chime', flag: 'turnChime', inject: injectTurnChime, apply: applyTurnChime },
  { id: 'prompt-quickfill', flag: 'promptQuickfill', inject: injectPromptQuickfill, apply: applyPromptQuickfill },
  { id: 'token-usage', flag: 'tokenUsage', inject: injectTokenUsage, apply: applyTokenUsage },
  { id: 'skills-manager', flag: 'skillsManager', inject: injectSkillsManager, apply: applySkillsManager },
  { id: 'mcp-console', flag: 'mcpConsole', inject: injectMcpConsole, apply: applyMcpConsole },
  { id: 'skill-pack', flag: 'skillPack', inject: injectSkillPack, apply: applySkillPack },
  { id: 'mcp-pack', flag: 'mcpPack', inject: injectMcpPack, apply: applyMcpPack },
  { id: 'ps-inventory', flag: 'psInventory', inject: injectPsInventory, apply: applyPsInventory },
  { id: 'opening-injections', flag: 'openingInjections', inject: injectOpeningInjections, apply: applyOpeningInjections },
  { id: 'session-summary', flag: 'sessionSummary', inject: injectSessionSummary, apply: applySessionSummary },
  { id: 'agent-memory', flag: 'agentMemory', inject: injectAgentMemory, apply: applyAgentMemory },
  { id: 'ck-control', flag: 'ckControl', inject: injectPanel, apply: applyPanel },
])

function enabled(config, key) {
  const value = config?.[key]
  return typeof value === 'boolean' ? value : DEFAULTS[key]
}

/** Services absent from this profile, read without throwing. */
function missingServices(ctx, names) {
  return (Array.isArray(names) ? names : []).filter(name => ctx.get(name, false) === undefined)
}

export function apply(ctx, config = {}) {
  // The package supports exactly one DSH version. DSH already enforces this
  // through engines.dsh; this second guard also covers an explicit exemption
  // when the runtime version can be read from the install directory.
  const dsh = dshVersionStatus(DSH_VERSION_AT_CREATION, ctx)
  if (dsh.compatible === false) {
    throw new Error(`@local/ck-plugin-suite supports only DSH ${dsh.required}; running DSH is ${dsh.current}`)
  }
  // Shared with ck-control through a context value, never through `inject`:
  // a diagnostic must not change activation.
  const loadErrors = new Map()
  for (const feature of FEATURE_MODULES) {
    if (!enabled(config, feature.flag)) continue
    const missing = missingServices(ctx, feature.inject)
    if (missing.length > 0) {
      loadErrors.set(feature.id, { id: feature.id, reason: 'missing-service', detail: missing.join(', ') })
      continue
    }
    const fiber = ctx.plugin({
      name: feature.id,
      inject: feature.inject,
      apply: (child, childConfig) => feature.apply(child, childConfig),
    })
    // A sub-fiber that fails activation keeps the rest of the suite running.
    fiber.then(undefined, error => {
      loadErrors.set(feature.id, {
        id: feature.id,
        reason: 'apply-failed',
        detail: String(error?.message ?? error),
      })
    })
  }
  ctx.provide('ckSuiteLoadErrors', loadErrors)
}
