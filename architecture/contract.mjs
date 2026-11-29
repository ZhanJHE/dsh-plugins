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

export const CONTRACT_VERSION = 6

/** Must be updated with a CHANGELOG line when CONTRACT_VERSION changes. */
export const CONTRACT_CHANGELOG_MARKER = '架构契约'

export const ROOT = Object.freeze({
  name: '@local/ck-plugin-suite',
  patch: './cordis.patch.yml',
  localeTitle: { en: 'ZhanJH plugin suite', zh: 'ZhanJH的插件包' },
})

/**
 * `id` is the Loader row id; `dir` is the subpackage directory.
 * `client` means a client.js plus a dsh.client declaration in package.json.
 * `disabled` is the expected state in the root patch.
 * `surfaces` is the DSH-version-sensitive surface list, mirrored into
 * shared/catalog.js TOUCHPOINTS and 开发文档/升级检查表.md.
 */
export const SUBPACKAGES = Object.freeze([
  {
    id: 'turn-chime', dir: 'turn-chime', client: true, disabled: false, togglable: true,
    surfaces: ['turn/end session event', 'secure route /dsh-turn-chime/turns', 'forwarded api-session/status', 'AudioContext / Notification APIs'],
  },
  {
    id: 'prompt-enhancer', dir: 'prompt-enhancer', client: true, disabled: false, togglable: true,
    surfaces: ['webServer route', 'POST /negotiation/adopt', 'approved-state cross-session adopt',
      'llm.stream', 'requestContext/Header', 'composer dock slot',
      'systemPrompt.section', 'tools.register', 'userQuestions.ask', 'shell.overlay',
      'workingDirectory.get', 'session heartbeat', 'uiWorkspace archive/openSession', 'sessions.create/prompt'],
  },
  {
    id: 'svg-figure', dir: 'svg-figure', client: true, disabled: true, togglable: true,
    surfaces: ['systemPrompt.section', 'tools.register', 'workingDirectory.get', 'tool.call.toolview slot'],
  },
  {
    id: 'token-usage', dir: 'token-usage', client: true, disabled: false, togglable: true,
    surfaces: ['session JSONL + zstd', 'event schema', 'profile config paths', 'webServer routes',
      'revision route', 'sessionProjections contract', 'storage cache v11'],
  },
  {
    id: 'skills-manager', dir: 'skills-manager', client: true, disabled: false, togglable: true,
    surfaces: ['skills service', 'settings namespace', 'webServer route', 'setEnabled frontmatter'],
  },
  {
    id: 'mcp-console', dir: 'mcp-console', client: true, disabled: false, togglable: true,
    surfaces: ['mcpManager service', 'settings namespace', 'credentials', 'webServer route', 'credential ref namespacing'],
  },
  {
    id: 'ps-inventory', dir: 'ps-inventory', client: true, disabled: false, togglable: true,
    surfaces: ['PowerShell subprocess', 'webServer route'],
  },
  {
    id: 'opening-injections', dir: 'opening-injections', client: true, disabled: false, togglable: true,
    surfaces: ['event schema', 'source.kind table', 'AGENTS.md path', 'webServer route'],
  },
  {
    id: 'model-selector-bigger', dir: 'model-selector-bigger', client: true, disabled: false, togglable: true,
    surfaces: ['conversation.input.model slot', 'modelDirectories service', 'shell.overlay slot'],
  },
  {
    id: 'model-atlas', dir: 'model-atlas', client: true, disabled: false, togglable: true,
    surfaces: ['sidebar.panellist slot', 'main slot', 'Client locale registration', 'model snapshot data'],
  },
  {
    id: 'session-subagent-models-host', dir: 'session-subagent-models', client: true, disabled: false, togglable: true,
    surfaces: ['subagent-model-selection-settings', 'subagent/model-selection-policy event',
      'subagent.maxActiveSubagents', 'llm service', 'tools/pre-execute waterfall', 'userQuestions.ask'],
  },
  {
    id: 'reasoning-effort', dir: 'reasoning-effort', client: true, disabled: true, togglable: true,
    surfaces: ['conversation.input.left slot', 'webServer routes', 'projections', 'direct DOM writes'],
  },
  {
    id: 'llm-ollama-local', dir: 'ollama-local', client: false, disabled: true, togglable: true,
    surfaces: ['llm.registerAdapter', 'StreamChunk vocabulary', 'llm/models-updated'],
  },
  {
    id: 'local-cli-bridge', dir: 'local-cli-bridge', client: false, disabled: true, togglable: true,
    surfaces: ['sessionController.*', 'assistant/message', 'DSH_HOME token files'],
  },
  {
    id: 'ck-control', dir: 'ck-control', client: true, disabled: false, togglable: false,
    surfaces: ['sidebar.panellist / main slots', 'pluginManager service', 'settings service', 'card grid UI', 'raw GitHub index fetch', 'pluginManager.updateBundle'],
  },
])

export const CLIENT_SUBPACKAGES = Object.freeze(SUBPACKAGES.filter(item => item.client).map(item => item.dir))
export const TOGGLABLE_IDS = Object.freeze(SUBPACKAGES.filter(item => item.togglable).map(item => item.id))
export const ENTRY_IDS = Object.freeze(SUBPACKAGES.map(item => item.id))

/**
 * Five subpackages kept their pre-migration package names. The Client module
 * id must equal the package name, so the audit uses this map instead of
 * assuming @local/<dir> for every subpackage.
 */
const LEGACY_PACKAGE_NAMES = Object.freeze({
  'svg-figure': '@local/dsh-svg-figure',
  'token-usage': '@local/dsh-token-usage',
  'session-subagent-models': '@local/dsh-session-subagent-models',
  'reasoning-effort': '@local/dsh-reasoning-effort',
  'ollama-local': '@local/dsh-ollama-local',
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
  'WEB-01': 'error',
  'DATA-01': 'warn',
  'UI-01': 'warn',
  'UI-02': 'warn',
})
