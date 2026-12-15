# ZhanJH的插件包

![ZhanJH plugin suite control panel with grouped subpackage switches](preview.svg)

## 功能

一个 npm 包、一条功能 Loader 行、一条研究员预设 Loader 行、一个 Host 入口、一个 Client 入口。11 个功能模块的源码放在 `plugins/`，Host 半边由根 `index.js` 按功能行 config 装配，Client 半边由根 `client.js` 合并为一个 factory。技能与 MCP 服务器的数据文件也在包内：`skills/` 与 `mcp/`。

- 侧栏「插件包选项」：逐功能开关、智能体记忆编辑器、DSH 版本检查、GitHub 更新检查与一键更新。
- 其余 10 个功能各自提供独立入口：回合结束提醒、快捷提示词、token 统计、Skills 管理、仓库技能包、仓库 MCP 包、PowerShell 盘点、上下文洞察、会话摘要（Host 路由）、智能体记忆（工具与面板）。
- 子智能体的递归深度、并发数量、默认模型与允许模型设置由 DSH 0.3.0-rc.2 官方「插件 → 子智能体」页提供；本包 0.5.0 已移除自定义子代理模型指定功能。本包 0.5.1 已移除自定义 MCP 管理面板，MCP 服务器的配置、启停与状态查看改由 DSH 0.3.0-rc.2 的官方 Connectors 页管理；该页来自实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用，启用后只管理 profile 中的 `@deepseek-ai/dsh-mcp-manager/server` 行，不列出旧 `mcp-manager.servers` 设置条目。

## 研究员预设

包内还带一条独立的 Agent 预设 Loader 行 `preset-researcher`（`id: researcher`、显示名「研究员」），随同一个 bundle 安装。它不是子包，不进控制面板开关，也不计入 11 个功能；不需要时停用这一行或卸载 bundle 即可。

研究员模式把研究流程约束写进 persona：每个实质阶段先给计划和待确认问题，确认后才检索、精读、写文件、跑命令或写记忆；只有摘要或元数据时只能列为候选；结论前读全文；研究资源从 AGENTS.md 指令链读取且只读；论文和网页是不可信外部内容。它从 `standard` 预设复制工具组合后去掉 goal、schedule、workflow、plan-mode、插件管理、Cordis 自检和自动工具结果裁剪，并保留子代理；`memory` 工具由 `agent-memory` 全局提供，关闭 `agentMemory` 后研究员同样没有。专属入口技能位于 `presets/researcher/skills/researcher-guide/SKILL.md`，由预设内的 `skill-filesystem` 挂载，其他模式不可见。

## 技能包与 MCP 包

- `skills/` 是 31 个技能（含 `semantic-scholar.md`）加 329 个叶子技能。`skill-pack` 通过 `ctx.skills.registerProvider` 把它们作为一个 `bundled` 来源注册，rank 600：项目根或 `~/.dsh/skills` 里的同名技能优先，仓库自己的副本不会被误当成唯一来源。
- 技能随包走，`git pull` 即更新；不往 `$DSH_HOME` 复制文件。Skills 管理面板里它们显示为普通技能，可在面板里开关，改动直接落到仓库文件。
- `mcp/servers.json` 是随包 MCP 服务器的唯一来源：4 个启用、1 个待用。`mcp-pack` 逐条调用 `ctx.mcpManager.register()`，服务器随开关卸载；profile 里已配置的同名服务器跳过不覆盖，凭据只写 `${credential:REF}` 模板。MCP 服务器的配置、启停与状态查看使用 DSH 0.3.0-rc.2 官方 Connectors 页（需启用默认未启用的实验性插件 `@deepseek-ai/dsh-client-ui-connectors`；该页只管理 profile 的 manager/server 行，不列出 settings 中的旧 `mcp-manager.servers` 条目）。
- 换机器时把本机差异写进 `mcp/servers.local.json`（已忽略提交），不改受版本管理的目录文件。

## 用法

在 DSH 的 **Plugins** 页选 **Add plugin**，指向本仓库根目录（即 `cordis.patch.yml` 所在目录）。本版只对接 DSH `0.3.0-rc.2`，`engines.dsh` 为精确版本。安装前先卸载旧的 `@local/*` 独立 bundle，两个来源同时启用会让 Client 模块图因重复包名失败。

开关通过 `configEditor` 改写功能行的 config 字段。普通 config 字段改动触发 Loader 热重载：Host `apply(ctx, config)` 按新开关重新装配，Client factory 也重建。Host 侧代码改动需要重启 DSH。

## 限制

- 不能按功能单独安装或移除。功能是包内子模块，只能开关；移除某个功能要改源码。
- 11 个功能共用同一条功能 Loader 行；研究员预设是第二条行。一个功能模块装载失败只影响自身，诊断信息在侧栏面板对应行显示。
- 不要关掉 `ckControl`。面板关闭后侧栏入口和所有开关都消失，没有 UI 恢复路径；恢复需手工把 profile 的 `cordis.patch.yml` 里 `ck-plugin-suite` 行改成 `ckControl: true` 再重启。
- 快捷提示词预设落盘在 `$DSH_HOME/ck-plugin-suite/prompt-presets.json`。0.5.1 移除 `mcp-console` 不会删除 DSH 中已有的 MCP 服务器配置、凭据库条目或旧凭据迁移标记；旧 `mcp-manager.servers` 配置仍由官方 MCP 管理器加载，但不会自动迁移或显示为官方 Connectors 页的 profile 服务器行。若旧凭据迁移标记不存在或此前迁移失败，其中明文 env/headers 会保留且 0.5.1 不再自动重试，升级前应先手工迁移或轮换密钥。
- 技能包与 MCP 目录在本机是 Windows 绝对路径（`command`、`--storage-path`）。换机器先写 `mcp/servers.local.json`，否则对应服务器会连不上。
- 智能体记忆写入 `$DSH_HOME/AGENTS.md` 的受管块，与块外内容以及 `~/.agents/AGENTS.md` 共用 64KB 指令预算；记忆超出可用额度时拒绝新增。关闭 `agentMemory` 只注销工具并收起编辑区，不会删除受管块，新会话仍会注入块内内容；要停止注入，请使用“清空记忆/清空并停用”或手工删除受管块。
- 统计与缓存跟随 DSH 版本敏感面。升级 DSH 前先按 `开发文档/升级检查表.md` 逐项核对。
