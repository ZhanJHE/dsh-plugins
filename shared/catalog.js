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

/**
 * Recommended DSH baseline; used for recommendations only. Verified compatible
 * with 0.4.0-rc.2 in isolated gates on 2026-12-31; keep this recommendation
 * until the 0.3 real-host matrix is re-run for a baseline switch.
 */
export const RECOMMENDED_DSH_VERSION = '0.3.0-rc.4'

/** Backward-compatible alias for older tests/imports; not an install gate. */
export const DSH_VERSION_AT_CREATION = RECOMMENDED_DSH_VERSION

/** Client slot ids contributed to or consumed by this suite. */
export const SLOTS = Object.freeze({
  composerDock: 'conversation.composer.dock',
  turnTail: 'conversation.chat.turnTail',
  shellOverlay: 'shell.overlay',
  shellBottom: 'shell.bottom',
  main: 'main',
  sidebarPanelList: 'sidebar.panellist',
  bundleConfig: 'plugins.bundle.config',
  rowConfig: 'plugins.row.config',
  pluginsAddActions: 'plugins.add.actions',
})

/** Session log event types this suite reads. */
export const EVENT_TYPES = Object.freeze({
  assistantMessage: 'assistant/message',
  systemMessage: 'system/message',
  developerMessage: 'developer/message',
  userMessage: 'user/message',
  requestHeader: 'request/header',
  turnStart: 'turn/start',
  turnEnd: 'turn/end',
  stepStart: 'step/start',
  toolCall: 'tool/call',
  toolResult: 'tool/result',
  agentInboxSpliced: 'agent/inbox/spliced',
  modelSelection: 'model/selection',
  sessionEvent: 'session/event',
  sessionDisposed: 'session/disposed',
  workspaceChanges: 'workspace/changes',
})

/** Fields inside session events that several plugins fold. */
export const SESSION_FIELDS = Object.freeze({
  usage: 'data.usage',
  messageSourceProvider: 'data.message.source.provider',
  replayProvider: 'data.message.source.replayState.response.provider',
  runtimeContextForm: 'snapshot',
  surfaceReplace: 'replace',
  inheritedEventCount: 'inheritedEventCount',
  inputTokens: 'inputTokens',
  cacheReadTokens: 'cacheReadTokens',
  cacheWriteTokens: 'cacheWriteTokens',
})

/** Theme tokens read by Client components. Renames degrade appearance only. */
export const THEME_TOKEN_PREFIXES = Object.freeze(['--dsw-alias-', '--dsw-', '--dsh-frame-', '--dsh-scrollbar-'])

/** Host service methods used across the suite. */
export const SERVICE_METHODS = Object.freeze({
  webServer: ['register'],
  timer: ['timeout', 'interval'],
  'std:timer': ['timeout', 'interval'],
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
  { plugin: 'token-usage', surfaces: ['session JSONL + zstd', 'event schema', 'profile config paths', 'webServer routes', 'revision route', 'configEditor.configuration', 'cache v13 with dated unattributed buckets', 'local-midnight window and injectable Host clock', 'timer/std:timer optional Host resolution (0.3 timer, 0.4 std:timer)', 'sessionProjections.onEventChanged', 'SSE /dsh-token-usage/events', 'shell.bottom single slot priority'] },
  { plugin: 'prompt-quickfill', surfaces: ['webServer route /dsh-prompt-quickfill', 'DSH_HOME preset JSON store', 'composer dock slot', 'shell.overlay slot', 'InputActions.setDraft'] },
  { plugin: 'turn-chime', surfaces: ['turn/end session event', 'secure route /dsh-turn-chime/turns', 'forwarded api-session/activity debounce', 'AudioContext / Notification APIs', 'shell.overlay permission notice'] },
  { plugin: 'skill-pack', surfaces: ['skills.registerProvider', 'BUNDLED_SKILL_RANK 600', 'skills/ pack root', 'frontmatter contract', 'skill-overrides.json', 'ck-plugin-suite/skill-overrides-changed', 'corrupt/unreadable overrides fail-closed and watcher cache invalidation'] },
  { plugin: 'ps-inventory', surfaces: ['Windows-only platform gate', 'PowerShell execFile / PATH', 'webServer route'] },
  { plugin: 'session-summary', surfaces: ['sessionQuery.readSession', 'sessionQuery.readSurface', 'sessionQuery.readTitle', 'secure route /ck-suite/session-summary', 'DSH_HOME session-summaries JSON store', 'handoff Markdown files and snapshots'] },
  { plugin: 'remote-relay', surfaces: ['sessionController list/create/rename/prompt/resolveAgent', 'sessionQuery readSession/readTitle', 'workspaceRegistry.archivedSessionIds', 'agent/created and session/event listeners', 'agent/inbox/claimed and agent/inbox/spliced', 'per-agent tools.restrict/guard/setRoot/getAll transaction and systemPrompt.section', 'relaySecurity/security fail-closed diagnostics and cold resolveAgent recovery', 'exclude side/subagent/archived relay targets', 'loopback token bridge and DSH_HOME runtime files', 'UU remote terminal dsh-remote CLI', 'terminal control-sequence sanitization', 'rpcId prompt request correlation', 'remote-relay-requests.json and feed epoch/cursor/gap', 'secure route /ck-suite/remote-relay', 'sidebar.panellist and main slots (optional std:timer/timer polling)', 'CLI polling heartbeat (5s window)'] },
  { plugin: 'btw', surfaces: ['commands.register /btw handler', 'optional sidechat.fork', 'sessionController.forkSession plan meta origin side fallback', 'legacy sessionController.fork origin side fallback', 'sessionController.prompt', 'Client command/executed local event', 'sidebarRight.openResource / subagentchat root-Session chat tab', 'sidechat:policy and sideConversations projection'] },
  { plugin: 'preset-researcher', surfaces: ['@deepseek-ai/dsh-agent-preset declaration', 'standard preset plugin list', 'skill-filesystem customSkillDirs', 'package self-reference for preset skill path', 'AGENTS.md 64KB instruction budget'] },
  { plugin: 'preset-writer', surfaces: ['@deepseek-ai/dsh-agent-preset declaration', 'standard preset plugin list and config', 'skill-filesystem customSkillDirs with built-in and writer roots', 'package self-reference for preset skill path', 'AGENTS.md 64KB instruction budget'] },
  { plugin: 'preset-wisher', surfaces: ['@deepseek-ai/dsh-agent-preset declaration', 'read-only tool-fs switches', 'tool-fs-search and tool-ask-user composition', 'basic compaction without result pruning', 'persona tool and confirmation guardrails'] },
  { plugin: 'project-memory', surfaces: ['workspaceRegistry.resolveBySession mapping', 'workspace text indexing and bounded retrieval', 'session/event completed-turn extraction', 'agent/pre-step project context retrieval', 'llm.prepareCall current-session model extraction', 'systemPrompt.section project-memory:context', 'secure route /project-memory/api', 'sidebar.panellist and main slots', 'project-memory.json local store and candidate review', 'plugins.bundle.config and plugins.row.config plugin-manager slots', '@deepseek-ai/dsh-client-ui-plugin-manager Client dependency'] },
  { plugin: 'follow-up', surfaces: ['session/event completed-turn and session/disposed listeners', 'session.requestHeader().config current model', 'agentDefaultModel.currentSelection() default fallback', 'llm.prepareCall and stream usage/finish.reason for follow-up call', 'secure route /follow-up/api', 'conversation.chat.turnTail slot', 'InputActions.setDraft and useInput draft', 'follow-up-suggestions.json local ledger'] },
  { plugin: 'generative-ui', surfaces: ['session/event completed-turn and session/disposed listeners', 'session.requestHeader().config current model', 'agentDefaultModel.currentSelection() default fallback', 'llm.prepareCall and stream usage/finish.reason for genui call', 'genui/v1 allowlist validation', 'secure route /generative-ui/api', 'conversation.chat.turnTail slot', 'fixed React component renderer and local component state', 'generative-ui.json local ledger'] },
])
