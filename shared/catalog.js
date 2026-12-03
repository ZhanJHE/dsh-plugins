/**
 * ZhanJH的插件包 — DSH 版本敏感字符串的人工核对清单（human-maintained checklist）。
 *
 * 这里的值都由 DSH 运行时定义，不是运行时逻辑。升级后必须按
 * docs/upgrade-guide/ 与 开发文档/升级检查表.md 逐项人工核对；
 * test/catalog.mjs 只检查字符串是否仍被源码引用，不能替代人工核对。
 *
 * Client 不能 import 本模块：浏览器模块图只允许 react 与子包声明的 external。
 * Host 插件尽量用相对路径引用本清单，不要在源码里复制这些字面量。
 * 本模块无 import、无副作用，引用不会改变运行时行为。
 */

export const DSH_VERSION_AT_CREATION = '0.2.2-rc.5'

/** Client slot ids contributed to or consumed by this suite. */
export const SLOTS = Object.freeze({
  composerDock: 'conversation.composer.dock',
  inputDock: 'conversation.input.dock',
  inputModel: 'conversation.input.model',
  inputModelLabel: 'conversation.input.model.label',
  inputModelOptions: 'conversation.input.model.options',
  sessionHeaderUtilities: 'conversation.session.header.utilities',
  shellOverlay: 'shell.overlay',
  shellBottom: 'shell.bottom',
  main: 'main',
  sidebarPanelList: 'sidebar.panellist',
  pluginsAddActions: 'plugins.add.actions',
})

/** Session log event types this suite reads. */
export const EVENT_TYPES = Object.freeze({
  assistantMessage: 'assistant/message',
  systemMessage: 'system/message',
  developerMessage: 'developer/message',
  userMessage: 'user/message',
  requestHeader: 'request/header',
  requestContext: 'request/context',
  turnStart: 'turn/start',
  turnEnd: 'turn/end',
  stepStart: 'step/start',
  toolCall: 'tool/call',
  toolResult: 'tool/result',
  agentInboxSpliced: 'agent/inbox/spliced',
  compactionPrune: 'compaction/prune',
  compactionStart: 'compaction/start',
  compactionSummary: 'compaction/summary',
  compactionEnd: 'compaction/end',
  modelSelection: 'model/selection',
  sessionEvent: 'session/event',
  sessionDisposed: 'session/disposed',
})

/** Fields inside session events that several plugins fold. */
export const SESSION_FIELDS = Object.freeze({
  usage: 'data.usage',
  messageSourceProvider: 'data.message.source.provider',
  replayProvider: 'data.message.source.replayState.response.provider',
  runtimeContextKind: 'runtime-context',
  runtimeContextForm: 'snapshot',
  surfaceReplace: 'replace',
  inheritedEventCount: 'inheritedEventCount',
  headerSystem: 'header.system',
  headerTools: 'header.tools',
  contextWindow: 'contextWindow',
  inputTokens: 'inputTokens',
  cacheReadTokens: 'cacheReadTokens',
  cacheWriteTokens: 'cacheWriteTokens',
  shadowedSeqs: 'shadowedSeqs',
  shadowedTokenCount: 'shadowedTokenCount',
  toolCallId: 'toolCallId',
})

/** Context-injected sources that opening-injections labels by package. */
export const SOURCE_KIND_TO_PACKAGE = Object.freeze({
  'agent-instructions': '@deepseek-ai/dsh-agent-instructions',
  'runtime-context': '@deepseek-ai/dsh-time-context',
  // The complete 27-entry table lives in plugins/opening-injections/client.js.
  // Keep it there until the Client module graph allows shared imports.
})

/** Theme tokens read by Client components. Renames degrade appearance only. */
export const THEME_TOKEN_PREFIXES = Object.freeze(['--dsw-alias-', '--dsw-', '--dsh-frame-', '--dsh-scrollbar-'])

/** Host service methods used across the suite. */
export const SERVICE_METHODS = Object.freeze({
  webServer: ['register', 'getOrigin'],
  sessionPersistence: ['list', 'stat', 'open'],
  sessionQuery: ['listEvents', 'listSessions', 'readSession', 'readTitle'],
  skills: ['registerProvider'],
  mcpManager: ['list', 'register', 'restart', 'probe'],
})

/** Internal seams with no stability promise. Isolate them in compat.js. */
export const PRIVATE_SEAMS = Object.freeze([
  'window.__ModuleLoader__',
  '$DSH_HOME layout',
  'session JSONL / zstd frame format',
  'AGENTS.md path resolution',
  'DSH_INSTALL_DIR / DSH_USER_AGENT_SUFFIX',
  'data-dre-styles / document.body portals',
  'skill provider rank 600 (BUNDLED_SKILL_RANK) mirrors the bundled root',
])

/** Which plugin owns which sensitive surface. Used by the upgrade checklist. */
export const TOUCHPOINTS = Object.freeze([
  { plugin: 'token-usage', surfaces: ['session JSONL + zstd', 'event schema', 'profile config paths', 'webServer routes', 'revision route', 'configEditor.configuration', 'cache v11'] },
  { plugin: 'opening-injections', surfaces: ['event schema', 'source.kind table', 'AGENTS.md path', 'session.openWorkspacePath Remote', 'webServer route', 'request/header header.system/tools', 'request/context contextWindow', 'assistant/message usage', 'compaction events', 'agent/inbox/spliced', 'tool/call', 'tool/result'] },
  { plugin: 'model-selector-bigger', surfaces: ['conversation.input.model slot', 'modelDirectories service', 'shell.overlay slot'] },
  { plugin: 'model-quickpick', surfaces: ['conversation.input.dock slot', 'modelDirectories service', 'remote.session.modelCatalog', 'secure route /dsh-model-quickpick', 'DSH_HOME quickpick JSON store'] },
  { plugin: 'prompt-quickfill', surfaces: ['webServer route /dsh-prompt-quickfill', 'DSH_HOME preset JSON store', 'composer dock slot', 'shell.overlay slot', 'InputActions.setDraft'] },
  { plugin: 'turn-chime', surfaces: ['turn/end session event', 'secure route /dsh-turn-chime/turns', 'forwarded api-session/status', 'AudioContext / Notification APIs'] },
  { plugin: 'skills-manager', surfaces: ['skills.list()', 'customSkillDirs settings', 'webServer route'] },
  { plugin: 'mcp-console', surfaces: ['mcpManager Remote', 'settings revision', 'credential templates', 'webServer route', 'credentialRef'] },
  { plugin: 'skill-pack', surfaces: ['skills.registerProvider', 'BUNDLED_SKILL_RANK 600', 'skills/ pack root', 'frontmatter contract'] },
  { plugin: 'mcp-pack', surfaces: ['mcpManager.register', 'mcp/servers.json', 'credential templates'] },
  { plugin: 'ps-inventory', surfaces: ['PowerShell execFile / PATH', 'webServer route'] },
  { plugin: 'ck-control', surfaces: ['sidebar.panellist / main slots', 'pluginManager service', 'settings service', 'raw GitHub index fetch', 'pluginManager.updateBundle'] },
])
