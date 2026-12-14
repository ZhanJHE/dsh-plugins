/**
 * The togglable feature subpackages of ZhanJH的插件包.
 *
 * `id` is the Loader row id; the plugin-manager entry id is `include:<id>`.
 * `name` and `description` are shown in the control panel. `options` are the
 * per-subpackage settings rendered under that subpackage's section.
 *
 * This module is Host-side only: a Client bundle cannot import shared modules.
 */
export const MODULES = Object.freeze([
  {
    id: 'turn-chime',
    name: '回合提示音',
    description: '后台回合结束时响铃并弹出系统通知。',
    options: [],
  },
  {
    id: 'prompt-quickfill',
    name: '快捷提示词',
    description: '输入框下方的「快捷提示词」按钮：管理自定义提示词预设，点一条填入输入框。',
    options: [],
  },
  {
    id: 'token-usage',
    name: 'Token 用量',
    description: '按接入点 + 模型二级统计 Token，底部状态条与侧栏面板。',
    options: [],
  },
  {
    id: 'skills-manager',
    name: '技能管理',
    description: '卡片式浏览、启用或停用、打开本地技能，并管理自定义技能根目录。',
    options: [],
  },
  {
    id: 'mcp-console',
    name: 'MCP 管理',
    description: '查看 MCP 服务器状态，增删改配置，重启与探测连接。',
    options: [],
  },
  {
    id: 'skill-pack',
    name: '仓库技能包',
    description: '把本仓库 skills/ 目录注册成技能：分组技能与 329 个叶子技能随包走，git pull 即更新。',
    options: [],
  },
  {
    id: 'mcp-pack',
    name: '仓库 MCP 包',
    description: '把本仓库 mcp/servers.json 里的 MCP 服务器注册进管理器；关掉即整体卸载。',
    options: [],
  },
  {
    id: 'ps-inventory',
    name: 'PowerShell 环境清单',
    description: '左侧栏入口，只读统计本机命令、模块、PATH、工具与已安装包。',
    options: [],
  },
  {
    id: 'opening-injections',
    name: '上下文洞察',
    description: '会话上下文面板：开局注入、上下文时间线、逐步骤构成、压缩与工具占用。',
    options: [],
  },
  {
    id: 'session-summary',
    name: '会话摘要',
    description: '从本地会话日志生成结构化摘要，并保存可恢复的交接 Markdown。',
    options: [],
  },
  {
    id: 'agent-memory',
    name: '智能体记忆',
    description: '在 DSH 用户目录的 AGENTS.md 受管块中保存长期记忆；提供 memory 工具和面板管理。',
    editor: 'agent-memory',
    options: [],
  },
])

export function entryIdOf(id) {
  return `include:${id}`
}
