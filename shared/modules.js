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
    id: 'prompt-enhancer',
    name: '提示词增强',
    description: '输入框下方的「优化提示词」按钮。',
    options: [],
  },
  {
    id: 'svg-figure',
    name: 'SVG 图形',
    description: '注册 svg_figure 工具，在对话中渲染 SVG 卡片。',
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
  {
    id: 'model-atlas',
    name: '模型图谱',
    description: '按厂商第一方 API 在售型号浏览主流大模型与可本地部署模型，含参数、架构、评分与来源。',
    options: [],
  },
  {
    id: 'session-subagent-models-host',
    name: '全局子代理模型',
    description: '全局选择 Agent 可用的子代理模型路由，并在首次委派时引导配置。',
    options: [
      {
        key: 'maxActiveSubagents',
        namespace: 'subagent',
        label: '并发子代理上限',
        type: 'number',
        min: 1,
        max: 64,
        step: 1,
        default: 8,
        description: '全局生效。修改后下一次委派起生效，不需要重启。已运行的子代理不会被强制结束。模型路由授权只影响新建会话，已打开会话保留原授权。',
      },
    ],
  },
  {
    id: 'reasoning-effort',
    name: '推理强度切换',
    description: '输入框内快速切换当前会话的推理强度。',
    options: [],
  },
  {
    id: 'llm-ollama-local',
    name: '本地 Ollama',
    description: '把本机 Ollama 服务注册为 LLM provider。',
    options: [],
  },
  {
    id: 'local-cli-bridge',
    name: '命令行桥',
    description: '从命令行向活会话投文本并读回回答。',
    options: [],
  },
])

export function entryIdOf(id) {
  return `include:${id}`
}
