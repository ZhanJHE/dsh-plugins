/**
 * ZhanJH的插件包 — DSH version-sensitive surface catalog.
 *
 * Everything in this file is a string the DSH runtime owns. When DSH is
 * upgraded, check these values against docs/upgrade-guide/ first. The upgrade
 * checklist in 开发文档/升级检查表.md explains the procedure.
 *
 * This module has no imports and no side effects, so Host plugins can import it
 * with a relative path. Client bundles must NOT import it: their module loader
 * only allows `react` and declared externals.
 */

export const DSH_VERSION_AT_CREATION = '0.2.2-rc.5'

/** Client slot ids contributed to or consumed by this suite. */
export const SLOTS = Object.freeze({
  composerDock: 'conversation.composer.dock',
  inputModel: 'conversation.input.model',
  inputModelLabel: 'conversation.input.model.label',
  inputModelOptions: 'conversation.input.model.options',
  inputLeft: 'conversation.input.left',
  inputRight: 'conversation.input.right',
  toolView: 'tool.call.toolview',
  sessionHeaderUtilities: 'conversation.session.header.utilities',
  shellOverlay: 'shell.overlay',
  shellBottom: 'shell.bottom',
  main: 'main',
  sidebarPanelList: 'sidebar.panellist',
  pluginsAddActions: 'plugins.add.actions',
})

/** Session log event types this suite reads (and one it used to write). */
export const EVENT_TYPES = Object.freeze({
  assistantMessage: 'assistant/message',
  systemMessage: 'system/message',
  developerMessage: 'developer/message',
  userMessage: 'user/message',
  requestHeader: 'request/header',
  turnStart: 'turn/start',
  turnEnd: 'turn/end',
  stepStart: 'step/start',
  modelsUpdated: 'llm/models-updated',
  sessionEvent: 'session/event',
  sessionDisposed: 'session/disposed',
  /** Retired: see 开发文档/迁移方案.md. Never append a new event type. */
  retiredSubagentPolicy: 'subagent/model-selection-policy',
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
  sessionController: ['list', 'state', 'prompt', 'wait', 'projections', 'selectModel'],
  sessionPersistence: ['list', 'stat', 'open'],
  sessionQuery: ['listEvents', 'listSessions', 'readSession', 'readTitle'],
  llm: ['registerAdapter', 'listProviders', 'resolveModelInfo', 'stream'],
  tools: ['register'],
  systemPrompt: ['section'],
  storage: ['domain'],
})

/** Internal seams with no stability promise. Isolate them in compat.js. */
export const PRIVATE_SEAMS = Object.freeze([
  'window.__ModuleLoader__',
  '$DSH_HOME layout',
  'session JSONL / zstd frame format',
  'AGENTS.md path resolution',
  'DSH_INSTALL_DIR / DSH_USER_AGENT_SUFFIX',
  'data-dre-styles / document.body portals',
])

/** Which plugin owns which sensitive surface. Used by the upgrade checklist. */
export const TOUCHPOINTS = Object.freeze([
  { plugin: 'token-usage', surfaces: ['session JSONL + zstd', 'event schema', 'profile config paths', 'webServer routes'] },
  { plugin: 'opening-injections', surfaces: ['event schema', 'source.kind table', 'AGENTS.md path', 'session.openWorkspacePath Remote', 'webServer route'] },
  { plugin: 'session-subagent-models', surfaces: ['sidecar policy', 'command registration', 'tool registration', 'llm service', 'subagent.maxActiveSubagents'] },
  { plugin: 'model-selector-bigger', surfaces: ['conversation.input.model slot', 'modelDirectories service', 'portal to body'] },
  { plugin: 'reasoning-effort', surfaces: ['conversation.input.left slot', 'webServer routes', 'projections', 'direct DOM writes'] },
  { plugin: 'prompt-enhancer', surfaces: ['webServer route', 'llm.stream', 'requestContext/Header', 'composer dock slot'] },
  { plugin: 'svg-figure', surfaces: ['systemPrompt.section', 'tools.register', 'workingDirectory.get', 'tool.call.toolview slot'] },
  { plugin: 'ollama-local', surfaces: ['llm.registerAdapter', 'StreamChunk vocabulary', 'llm/models-updated'] },
  { plugin: 'local-cli-bridge', surfaces: ['sessionController.list/state/prompt/wait', 'assistant/message', 'DSH_HOME token files'] },
  { plugin: 'turn-chime', surfaces: ['composer dock slot', 'AudioContext / Notification APIs'] },
])
