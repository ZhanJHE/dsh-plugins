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
    id: 'skill-pack',
    name: '仓库技能包',
    description: '把本仓库 skills/ 目录注册成技能：分组技能与 329 个叶子技能随包走，git pull 即更新。',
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
    id: 'session-export',
    name: '导出会话',
    description: '会话头部的「导出会话」按钮：把可见正文与状态、已编辑文件摘要导出为 Markdown 或长图到剪贴板。',
    options: [],
  },
  {
    id: 'agent-memory',
    name: '智能体记忆',
    description: '在 DSH 用户目录的 AGENTS.md 受管块中保存长期记忆；提供 memory 工具和面板管理。',
    editor: 'agent-memory',
    options: [],
  },
  {
    id: 'remote-relay',
    name: '远程中转',
    description: '通过 UU远程终端里的 dsh-remote CLI 与本机 DSH 对话；侧栏有常驻入口与连接状态点，可只读查看终端交流；远程中转助理可调度所有非归档工作会话并接收完成通知。',
    options: [],
  },
  {
    id: 'agent-bus',
    name: '本机 Agent 总线',
    description: '启用时在用户 PATH 目录安装 agent-bus 命令包装，供任意框架的 Agent 临时广播、监听与回信；停用或卸载时删除包装。不注册模型工具或 Skill。',
    options: [],
  },
  {
    id: 'terminal-cli',
    name: '命令行模式',
    description: 'dsh-tui 在终端操作与桌面端共用的会话、模型、权限和 MCP；一端打开会话时另一端实时禁用，可交互或 exec JSON 运行。',
    options: [],
  },
  {
    id: 'btw',
    name: '旁支对话（/btw）',
    description: '输入 /btw [问题] 从当前对话续接一条旁支分支并在右侧栏打开，用于快速追问、核对或解释，不打断主对话。',
    options: [],
  },
])

export function entryIdOf(id) {
  return `include:${id}`
}
