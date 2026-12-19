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

/** DSH version this build is tested against; used for recommendations only. */
export const RECOMMENDED_DSH_VERSION = '0.3.0-rc.4'

/** Backward-compatible alias for older tests/imports; not an install gate. */
export const DSH_VERSION_AT_CREATION = RECOMMENDED_DSH_VERSION

/** Client slot ids contributed to or consumed by this suite. */
export const SLOTS = Object.freeze({
  composerDock: 'conversation.composer.dock',
  sessionHeaderUtilities: 'conversation.session.header.utilities',
  shellOverlay: 'shell.overlay',
  shellBottom: 'shell.bottom',
  main: 'main',
  sidebarPanelList: 'sidebar.panellist',
  composerChain: 'conversation.composer',
  sessionHeaderActions: 'conversation.session.header.actions',
  sidebarSessionTrailing: 'sidebar.session.row.trailing',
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
  sessionTitle: 'session/title',
  workspaceChanges: 'workspace/changes',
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
  legacyHeaderSystem: 'header.system',
  systemSections: 'source.sections',
  systemReset: 'source.reset',
  sectionContentIndex: 'contentIndex',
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
  webServer: ['register'],
  sessionPersistence: ['list', 'stat', 'open'],
  sessionQuery: ['listSessions', 'readSession', 'readSurface', 'readTitle'],
  commands: ['register'],
  sidechat: ['fork'],
  skills: ['registerProvider'],
  tools: ['register'],
})

/** Internal seams with no stability promise. Isolate them in compat.js. */
export const PRIVATE_SEAMS = Object.freeze([
  'window.__ModuleLoader__',
  '$DSH_HOME layout',
  'session JSONL / zstd frame format',
  'AGENTS.md path resolution',
  'profileContext.installAnchor / DSH_INSTALL_DIR / DSH_USER_AGENT_SUFFIX',
  'data-dre-styles / document.body portals',
  'skill provider rank 600 (BUNDLED_SKILL_RANK) mirrors the bundled root',
])

/** Which plugin owns which sensitive surface. Used by the upgrade checklist. */
export const TOUCHPOINTS = Object.freeze([
  { plugin: 'token-usage', surfaces: ['session JSONL + zstd', 'event schema', 'profile config paths', 'webServer routes', 'revision route', 'configEditor.configuration', 'cache v12', 'sessionProjections.onEventChanged', 'SSE /dsh-token-usage/events', 'shell.bottom single slot priority'] },
  { plugin: 'opening-injections', surfaces: ['event schema', 'source.kind table', 'AGENTS.md path', 'desktopFiles/open Remote', 'webServer route', 'request/header tools', 'system/message source.sections/order/state/contentIndex', 'legacy request/header.system fallback', 'request/context contextWindow', 'assistant/message usage', 'compaction events', 'agent/inbox/spliced', 'tool/call', 'tool/result'] },
  { plugin: 'prompt-quickfill', surfaces: ['webServer route /dsh-prompt-quickfill', 'DSH_HOME preset JSON store', 'composer dock slot', 'shell.overlay slot', 'InputActions.setDraft'] },
  { plugin: 'turn-chime', surfaces: ['turn/end session event', 'secure route /dsh-turn-chime/turns', 'forwarded api-session/activity debounce', 'AudioContext / Notification APIs'] },
  { plugin: 'skills-manager', surfaces: ['skills.list({ cwd })', 'yaml Document AST invocation rewrite', 'skill-overrides.json', 'customSkillDirs settings', 'webServer route', 'desktopFiles/open Remote'] },
  { plugin: 'skill-pack', surfaces: ['skills.registerProvider', 'BUNDLED_SKILL_RANK 600', 'skills/ pack root', 'frontmatter contract', 'skill-overrides.json', 'ck-plugin-suite/skill-overrides-changed'] },
  { plugin: 'ps-inventory', surfaces: ['PowerShell execFile / PATH', 'webServer route'] },
  { plugin: 'session-summary', surfaces: ['sessionQuery.readSession', 'sessionQuery.readSurface', 'sessionQuery.readTitle', 'secure route /ck-suite/session-summary', 'DSH_HOME session-summaries JSON store', 'handoff Markdown files and snapshots'] },
  { plugin: 'session-export', surfaces: ['sessionQuery.readSession', 'sessionQuery.readSurface', 'sessionQuery.readTitle', 'secure route /ck-suite/session-export', 'session events user/message, assistant/message, turn/start, turn/end, workspace/changes, session/title', 'conversation.session.header.utilities slot', 'api/changes.summary route', 'shell.overlay slot', 'ClipboardItem / navigator.clipboard / Canvas 2D'] },
  { plugin: 'agent-memory', surfaces: ['memory.json independent store', 'systemPrompt.section Agent scope', 'replacement and retirement notices', 'ctx.agents.list and agent/created', 'tools.register memory tool', 'tools.guard agent identity policy', 'agent/created wisher tools.restrict', 'secure route /ck-suite/memory', 'ck-control memory editor'] },
  { plugin: 'remote-relay', surfaces: ['sessionController list/create/rename/prompt', 'sessionQuery readSession/readTitle', 'workspaceRegistry.archivedSessionIds', 'agent/created and session/event listeners', 'agent/inbox/claimed and agent/inbox/spliced', 'per-agent tools.restrict/register and systemPrompt.section', 'exclude side/subagent/archived relay targets', 'loopback token bridge and DSH_HOME runtime files', 'UU remote terminal dsh-remote CLI', 'terminal control-sequence sanitization', 'rpcId prompt request correlation', 'remote-relay-requests.json and feed epoch/cursor/gap', 'secure route /ck-suite/remote-relay', 'sidebar.panellist and main slots', 'CLI polling heartbeat (5s window)'] },
  { plugin: 'agent-bus', surfaces: ['user PATH command shim under ~/.agent-bus/bin', 'Cordis ctx.effect unload cleanup', 'DSH process.env.PATH and Electron-as-node launcher', 'standalone CLI local IPC broker and AGENT_BUS_HOME'] },
  { plugin: 'terminal-cli', surfaces: ['sessionController list/create/prompt/cancel/rename/fork/selectModel/follow', 'approval and user-questions answerer waterfalls', 'commands registry', 'model/permission/sandbox/attachment/connector/worktree services', 'loopback token bridge', 'authenticated /ck-suite/terminal-cli lease routes', 'conversation.composer chain', 'composer dock, header actions and sidebar row badges'] },
  { plugin: 'btw', surfaces: ['commands.register /btw handler', 'optional sidechat.fork', 'sessionController.fork origin side fallback', 'sessionController.prompt', 'Client command/executed local event', 'sidebarRight.openResource / subagentchat root-Session chat tab', 'sidechat:policy and sideConversations projection'] },
  { plugin: 'ck-control', surfaces: ['sidebar.panellist / main slots', 'pluginManager service', 'settings service', 'profileContext.installAnchor', 'raw GitHub index fetch', 'active and yanked release lists', 'update-state.json', 'pluginManager.updateBundle', 'offline dsh plugin rollback command'] },
  { plugin: 'preset-researcher', surfaces: ['@deepseek-ai/dsh-agent-preset declaration', 'standard preset plugin list', 'skill-filesystem customSkillDirs', 'package self-reference for preset skill path', 'AGENTS.md 64KB instruction budget'] },
  { plugin: 'preset-writer', surfaces: ['@deepseek-ai/dsh-agent-preset declaration', 'standard preset plugin list and config', 'skill-filesystem customSkillDirs with built-in and writer roots', 'package self-reference for preset skill path', 'AGENTS.md 64KB instruction budget'] },
  { plugin: 'preset-wisher', surfaces: ['@deepseek-ai/dsh-agent-preset declaration', 'read-only tool-fs switches', 'tool-fs-search and tool-ask-user composition', 'basic compaction without result pruning', 'persona tool and confirmation guardrails'] },
])
