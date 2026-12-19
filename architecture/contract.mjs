/**
 * Single source of truth for the executable architecture audit.
 *
 * Every list that used to live in a doc, a smoke assertion or a test script
 * comes from here. A new subpackage must be registered here first; the audit
 * then fails until patch, modules.js, README, catalog and the checklist agree.
 *
 * Changing this file is a deliberate architecture decision. Add a CHANGELOG
 * entry in the same change: audit/run.mjs checks CONTRACT_CHANGELOG_MARKER.
 */

export const CONTRACT_VERSION = 33

/** Must be updated with a CHANGELOG line when CONTRACT_VERSION changes. */
export const CONTRACT_CHANGELOG_MARKER = '架构契约'

export const ROOT = Object.freeze({
  name: '@zhanjhe/dsh-plugins',
  patch: './cordis.patch.yml',
  localeTitle: { en: 'ZhanJH plugin suite', zh: 'ZhanJH的插件包' },
})

/**
 * Agent-preset declarations carried by the same bundle patch. Each preset is
 * a Loader row; its child plugin list is copied from `standard` and pruned or,
 * for a deliberately smaller mode such as wisher, built from an explicit
 * subset. `requiredPackages` and `excludedPackages` are enforced by the preset
 * structure tests so drifting from the intended composition is visible.
 * `skillName` and `skillFile` are optional: presets without a dedicated entry
 * skill omit both, while researcher and writer keep their package-mounted guides.
 */
export const PRESETS = Object.freeze([
  {
    id: 'researcher',
    rowId: 'preset-researcher',
    rowName: '@deepseek-ai/dsh-agent-preset',
    name: '研究员',
    order: 6,
    skillName: 'researcher-guide',
    skillFile: 'presets/researcher/skills/researcher-guide/SKILL.md',
    requiredPackages: [
      '@deepseek-ai/dsh-persona',
      '@deepseek-ai/dsh-agent-instructions',
      '@deepseek-ai/dsh-time-context',
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-tool-pwsh',
      '@deepseek-ai/dsh-tool-fs',
      '@deepseek-ai/dsh-tool-fs-search',
      '@deepseek-ai/dsh-tool-jobs',
      '@deepseek-ai/dsh-tool-web',
      '@deepseek-ai/dsh-skill-filesystem',
      '@deepseek-ai/dsh-tool-skill',
      '@deepseek-ai/dsh-tool-ask-user',
      '@deepseek-ai/dsh-tool-todo',
      '@deepseek-ai/dsh-tool-document',
      '@deepseek-ai/dsh-tool-present',
      '@deepseek-ai/dsh-compaction-basic',
      '@deepseek-ai/dsh-command-compact',
      '@deepseek-ai/dsh-tool-subagent-control',
      '@deepseek-ai/dsh-tool-subagent',
    ],
    excludedPackages: [
      '@deepseek-ai/dsh-tool-schedule',
      '@deepseek-ai/dsh-command-goal',
      '@deepseek-ai/dsh-tool-goal',
      '@deepseek-ai/dsh-workflow-ptc',
      '@deepseek-ai/dsh-tool-workflow',
      '@deepseek-ai/dsh-plan-mode',
      '@deepseek-ai/dsh-plugin-manager/tools',
      '@deepseek-ai/dsh-plugin-market/tools',
      '@deepseek-ai/dsh-tool-cordis',
      '@deepseek-ai/dsh-compaction-tool-result-pruner',
    ],
  },
  {
    id: 'writer',
    rowId: 'preset-writer',
    rowName: '@deepseek-ai/dsh-agent-preset',
    name: '文档写作',
    order: 7,
    inherits: 'standard',
    skillName: 'writer-guide',
    skillFile: 'presets/writer/skills/writer-guide/SKILL.md',
    referencesDir: 'presets/writer/skills/writer-guide/references',
    inheritedPluginIds: [
      'persona',
      'agent-instructions',
      'time-context',
      'tool-bash',
      'tool-pwsh',
      'tool-fs',
      'tool-fs-search',
      'tool-jobs',
      'tool-schedule',
      'skill-filesystem',
      'tool-skill',
      'command-goal',
      'tool-goal',
      'planning',
      'plan-mode',
      'compaction',
      'compaction-basic',
      'command-compact',
      'tool-result-pruner',
      'delegation',
      'tool-subagent-control',
      'tool-subagent',
      'tool-subagent-fork',
      'workflow-ptc',
      'tool-workflow',
      'tool-ask-user',
      'tool-todo',
      'tool-web',
      'tool-cordis',
      'present',
      'tool-document',
      'tool-plugin-manager',
      'tool-plugin-market',
    ],
    requiredPackages: [
      '@deepseek-ai/dsh-persona',
      '@deepseek-ai/dsh-agent-instructions',
      '@deepseek-ai/dsh-time-context',
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-tool-pwsh',
      '@deepseek-ai/dsh-tool-fs',
      '@deepseek-ai/dsh-tool-fs-search',
      '@deepseek-ai/dsh-tool-jobs',
      '@deepseek-ai/dsh-tool-schedule',
      '@deepseek-ai/dsh-skill-filesystem',
      '@deepseek-ai/dsh-tool-skill',
      '@deepseek-ai/dsh-command-goal',
      '@deepseek-ai/dsh-tool-goal',
      '@deepseek-ai/dsh-plan-mode',
      '@deepseek-ai/dsh-compaction-basic',
      '@deepseek-ai/dsh-command-compact',
      '@deepseek-ai/dsh-compaction-tool-result-pruner',
      '@deepseek-ai/dsh-tool-subagent-control',
      '@deepseek-ai/dsh-tool-subagent',
      '@deepseek-ai/dsh-tool-subagent',
      '@deepseek-ai/dsh-workflow-ptc',
      '@deepseek-ai/dsh-tool-workflow',
      '@deepseek-ai/dsh-tool-ask-user',
      '@deepseek-ai/dsh-tool-todo',
      '@deepseek-ai/dsh-tool-web',
      '@deepseek-ai/dsh-tool-cordis',
      '@deepseek-ai/dsh-tool-present',
      '@deepseek-ai/dsh-tool-document',
      '@deepseek-ai/dsh-plugin-manager/tools',
      '@deepseek-ai/dsh-plugin-market/tools',
    ],
    excludedPackages: [],
  },
  {
    id: 'wisher',
    rowId: 'preset-wisher',
    rowName: '@deepseek-ai/dsh-agent-preset',
    name: '许愿者',
    order: 8,
    requiredPackages: [
      '@deepseek-ai/dsh-persona',
      '@deepseek-ai/dsh-agent-instructions',
      '@deepseek-ai/dsh-time-context',
      '@deepseek-ai/dsh-tool-fs',
      '@deepseek-ai/dsh-tool-fs-search',
      '@deepseek-ai/dsh-tool-ask-user',
      '@deepseek-ai/dsh-compaction-basic',
      '@deepseek-ai/dsh-command-compact',
    ],
    excludedPackages: [
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-tool-pwsh',
      '@deepseek-ai/dsh-tool-jobs',
      '@deepseek-ai/dsh-tool-web',
      '@deepseek-ai/dsh-skill-filesystem',
      '@deepseek-ai/dsh-tool-skill',
      '@deepseek-ai/dsh-tool-todo',
      '@deepseek-ai/dsh-tool-document',
      '@deepseek-ai/dsh-tool-present',
      '@deepseek-ai/dsh-tool-schedule',
      '@deepseek-ai/dsh-command-goal',
      '@deepseek-ai/dsh-tool-goal',
      '@deepseek-ai/dsh-workflow-ptc',
      '@deepseek-ai/dsh-tool-workflow',
      '@deepseek-ai/dsh-plan-mode',
      '@deepseek-ai/dsh-plugin-manager/tools',
      '@deepseek-ai/dsh-plugin-market/tools',
      '@deepseek-ai/dsh-tool-cordis',
      '@deepseek-ai/dsh-compaction-tool-result-pruner',
      '@deepseek-ai/dsh-tool-subagent-control',
      '@deepseek-ai/dsh-tool-subagent',
    ],
  },
])

/**
 * Every feature is now its own Loader row declared by the bundle patch and its
 * own nested package under plugins/. `rowId` is the Loader row id (kept as
 * `ck-plugin-suite` for the control panel to preserve existing overrides and
 * reminders); `dir` is the nested package directory; `client` means the
 * package has client.js and declares dsh.client plus ./client; `togglable`
 * marks the features exposed as switches in the side-panel control.
 * `surfaces` is the DSH-version-sensitive surface list, mirrored into
 * shared/catalog.js TOUCHPOINTS and 开发文档/升级检查表.md.
 */
export const SUBPACKAGES = Object.freeze([
  {
    id: 'turn-chime', rowId: 'turn-chime', dir: 'turn-chime', client: true, togglable: true,
    surfaces: ['turn/end session event', 'secure route /dsh-turn-chime/turns', 'forwarded api-session/activity debounce', 'AudioContext / Notification APIs'],
  },
  {
    id: 'prompt-quickfill', rowId: 'prompt-quickfill', dir: 'prompt-quickfill', client: true, togglable: true,
    surfaces: ['GET/POST /dsh-prompt-quickfill', 'DSH_HOME preset JSON store',
      'composer dock slot', 'shell.overlay slot', 'InputActions.setDraft'],
  },
  {
    id: 'token-usage', rowId: 'token-usage', dir: 'token-usage', client: true, togglable: true,
    surfaces: ['session JSONL + zstd', 'event schema', 'profile config paths', 'webServer routes',
      'revision route', 'sessionProjections contract', 'sessionProjections.onEventChanged',
      'storage cache v12 and mapping fingerprint', 'scan failed/partial state', 'SSE /dsh-token-usage/events',
      'shell.bottom single slot priority'],
  },
  {
    id: 'skills-manager', rowId: 'skills-manager', dir: 'skills-manager', client: true, togglable: true,
    surfaces: ['skills service list({ cwd })', 'settings namespace', 'webServer route',
      'yaml Document AST invocation rewrite', 'skill-overrides.json', 'desktopFiles/open Remote'],
  },
  {
    id: 'skill-pack', rowId: 'skill-pack', dir: 'skill-pack', client: false, togglable: true,
    surfaces: ['skills service', 'skills.registerProvider', 'BUNDLED_SKILL_RANK 600', 'skills/ pack root',
      'skill frontmatter contract', 'skill-overrides.json', 'ck-plugin-suite/skill-overrides-changed'],
  },
  {
    id: 'ps-inventory', rowId: 'ps-inventory', dir: 'ps-inventory', client: true, togglable: true,
    surfaces: ['PowerShell subprocess', 'webServer route'],
  },
  {
    id: 'opening-injections', rowId: 'opening-injections', dir: 'opening-injections', client: true, togglable: true,
    surfaces: ['event schema', 'source.kind table', 'AGENTS.md path', 'desktopFiles/open Remote', 'webServer route',
      'request/header tools', 'system/message source.sections', 'legacy request/header.system fallback',
      'request/context contextWindow',
      'assistant/message usage', 'compaction/prune|start|summary|end',
      'agent/inbox/spliced', 'tool/call', 'tool/result'],
  },
  {
    id: 'session-summary', rowId: 'session-summary', dir: 'session-summary', client: false, togglable: true,
    surfaces: ['sessionQuery.readSession', 'sessionQuery.readSurface', 'sessionQuery.readTitle',
      'secure route /ck-suite/session-summary', 'DSH_HOME session-summaries JSON store',
      'handoff Markdown latest and snapshot files', 'delete and clearAll retention'],
  },
  {
    id: 'session-export', rowId: 'session-export', dir: 'session-export', client: true, togglable: true,
    surfaces: ['sessionQuery.readSession', 'sessionQuery.readTitle', 'secure route /ck-suite/session-export',
      'session events user/message, assistant/message, turn/start, turn/end, workspace/changes, session/title',
      'conversation.session.header.utilities slot', 'api/changes.summary route', 'shell.overlay slot',
      'sessionQuery.readSurface current surface visibility', 'ClipboardItem / navigator.clipboard / Canvas 2D'],
  },
  {
    id: 'agent-memory', rowId: 'agent-memory', dir: 'agent-memory', client: false, togglable: true,
    surfaces: ['memory.json independent store', 'systemPrompt.section Agent scope',
      'replacement and retirement notices', 'ctx.agents.list and agent/created',
      'memory tool registration', 'tools.guard agent identity policy', 'agent/created wisher tools.restrict',
      'secure route /ck-suite/memory', 'tool result render contract', 'legacy AGENTS.md one-time migration'],
  },
  {
    id: 'remote-relay', rowId: 'remote-relay', dir: 'remote-relay', client: true, togglable: true,
    surfaces: ['sessionController list/create/rename/prompt', 'sessionQuery readSession/readTitle',
      'workspaceRegistry.archivedSessionIds', 'agent/created and session/event listeners',
      'agent/inbox/claimed and agent/inbox/spliced',
      'per-agent tools.restrict/register and systemPrompt.section', 'remote-relay-requests.json and feed epoch/cursor/gap',
      'exclude side/subagent/archived relay targets', 'terminal control-sequence sanitization',
      'loopback token bridge and DSH_HOME runtime files', 'UU remote terminal dsh-remote CLI',
      'rpcId prompt request correlation', 'secure route /ck-suite/remote-relay',
      'sidebar.panellist and main slots', 'CLI polling heartbeat (5s window)'],
  },
  {
    id: 'agent-bus', rowId: 'agent-bus', dir: 'agent-bus', client: false, togglable: true,
    surfaces: ['user PATH command shim under ~/.agent-bus/bin', 'Cordis ctx.effect unload cleanup',
      'DSH process.env.PATH and Electron-as-node launcher', 'standalone CLI local IPC broker and AGENT_BUS_HOME'],
  },
  {
    id: 'terminal-cli', rowId: 'terminal-cli', dir: 'terminal-cli', client: true, togglable: true,
    surfaces: ['loopback terminal bridge and dsh-tui launcher', 'explicit session open takeover default false',
      'exec requestId to rpcId turn ownership and inbox cancel', 'sessionController list/create/prompt/cancel/rename/fork/selectModel/follow',
      'approval/request and user-questions/request waterfalls', 'commands registry and agent presets',
      'permissionPresets, sandboxPolicy, modelController',
      'attachments, skills, connectors and worktrees services',
      'authenticated UI lease routes /ck-suite/terminal-cli/*', 'conversation.composer chain and composer dock reporter',
      'conversation.session.header.actions and sidebar.session.row.trailing badges', 'terminal-cli desktop lease store'],
  },
  {
    id: 'btw', rowId: 'btw', dir: 'btw', client: true, togglable: true,
    surfaces: ['commands.register /btw handler', 'optional sidechat.fork', 'sessionController.fork origin side fallback', 'sessionController.prompt',
      'Client command/executed local event', 'sidebarRight.openResource / subagentchat root-Session chat tab',
      'sidechat:policy and sideConversations projection'],
  },
  {
    id: 'ck-control', rowId: 'ck-plugin-suite', dir: 'ck-control', client: true, togglable: false,
    surfaces: ['sidebar.panellist / main slots', 'pluginManager service', 'settings service', 'multi-level list UI',
      'raw GitHub index fetch', 'active and yanked release lists', 'update-state.json',
      'pluginManager.updateBundle', 'offline dsh plugin rollback command'],
  },
])

export const CLIENT_SUBPACKAGES = Object.freeze(SUBPACKAGES.filter(item => item.client).map(item => item.dir))
export const TOGGLABLE_IDS = Object.freeze(SUBPACKAGES.filter(item => item.togglable).map(item => item.id))
export const ENTRY_IDS = Object.freeze(SUBPACKAGES.map(item => item.rowId))

/**
 * `token-usage` kept its pre-migration package name. The Client module id must
 * equal the package name, so the audit uses this map instead of assuming
 * @local/<dir> for every subpackage.
 */
const LEGACY_PACKAGE_NAMES = Object.freeze({
  'token-usage': '@local/dsh-token-usage',
})

export function packageNameOf(dir) {
  return LEGACY_PACKAGE_NAMES[dir] ?? `@local/${dir}`
}

/**
 * Catalog entries that are intentionally absent from source. Each exception
 * needs a reason; the old test/catalog.mjs hardcoded the same two with no
 * effective expiry or ownership.
 */
export const ALLOW_UNUSED_CATALOG = Object.freeze({
  'plugins.add.actions': '观察槽，本包不贡献也不消费，仅作升级核对项',
  'data.message.source.provider': 'session 事件字段的升级核对项，当前消费方通过投影取值，源码不出现该路径字面量',
  'data.message.source.replayState.response.provider': 'session 事件字段的升级核对项，当前消费方通过投影取值',
  'listSessions': 'sessionQuery 服务方法留档；本包当前只用 listEvents/readSession/readTitle',
})

/** catalog.js tables that are human-maintained descriptions, not code literals. */
export const HUMAN_ONLY_CATALOG_TABLES = Object.freeze({
  PRIVATE_SEAMS: '内部接缝的描述性标签，不是源码中出现的字面量',
  TOUCHPOINTS: '敏感面清单，由 SYNC-01 按子包逐项核对',
})

/** Files allowed to own DSH_HOME / install-dir path resolution. */
export const PATH_OWNERS = Object.freeze(['shared/compat.js'])

/** File allowed to define the JSON response helpers. */
export const HTTP_OWNERS = Object.freeze(['shared/http.js'])

/** Files whose literal colours are chart palettes or CSS-variable fallbacks. */
export const HEX_ALLOW_FILES = Object.freeze([
  'plugins/token-usage/client.js',
  'plugins/ck-control/client.js',
])

/**
 * Why each rule currently has waived findings. --baseline stamps these into
 * architecture/baseline.json so no waiver is ever written without a reason.
 */
export const BASELINE_REASONS = Object.freeze({
  'BOUND-02': '迁移期遗留：路径接缝与 JSON helper 尚未收拢到 shared/compat.js 和 shared/http.js，按插件逐个整改。',
  'DATA-01': '刷新判定已优先用 durable 事件（turn/end），status/轮询仅作兜底；改 wire.view 需要 Host 先发布全局投影，单独排期。',
  'LIFE-01': '两处长驻进程缓存；卸载清理需要重构 apply 闭包。',
  'LIFE-02': '迁移期遗留：部分 Host 服务仍用 ctx.get 动态读取；补 inject 后逐项关闭。',
  'UI-01': '浮层遗留的字面 zIndex；迁到 shell.overlay 后关闭。',
  'UI-02': '三份 client.js 仍用逐语言 locale.register 签名；统一签名需同步改字典。',
  'WEB-01': '路由整改项，关闭前必须保留。',
})

/** Severity of every rule. Waivers never downgrade a rule, only suppress it. */
export const RULE_SEVERITY = Object.freeze({
  'STRUCT-01': 'error',
  'STRUCT-02': 'error',
  'STRUCT-03': 'error',
  'SYNC-01': 'error',
  'CAT-01': 'error',
  'DOC-01': 'error',
  'BOUND-01': 'error',
  'BOUND-02': 'error',
  'LIFE-01': 'error',
  'LIFE-02': 'error',
  'INJECT-01': 'error',
  'CLIENT-01': 'error',
  'WEB-01': 'error',
  'DATA-01': 'warn',
  'UI-01': 'warn',
  'UI-02': 'warn',
})
