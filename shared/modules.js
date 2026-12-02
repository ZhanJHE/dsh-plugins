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
    id: 'ps-inventory',
    name: 'PowerShell 环境清单',
    description: '左侧栏入口，只读统计本机命令、模块、PATH、工具与已安装包。',
    options: [],
  },
  {
    id: 'opening-injections',
    name: '查看开局注入',
    description: '会话标题栏入口，查看首请求前的全部注入；可用默认应用打开 AGENTS.md。',
    options: [],
  },
  {
    id: 'model-selector-bigger',
    name: '模型浏览器',
    description: '按提供商分组的模型浏览器，替换紧凑菜单。',
    options: [],
  },
])

export function entryIdOf(id) {
  return `include:${id}`
}
