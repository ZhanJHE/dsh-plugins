# ZhanJH的插件包

![ZhanJH plugin suite control panel with grouped subpackage switches](preview.svg)

## 功能

一个 npm 包、一个 Loader 行、一个 Host 入口、一个 Client 入口。12 个功能模块的源码放在 `plugins/`，Host 半边由根 `index.js` 按本行 config 装配，Client 半边由根 `client.js` 合并为一个 factory。技能与 MCP 服务器的数据文件也在包内：`skills/` 与 `mcp/`。

- 侧栏「插件包设置」：逐功能开关、插件包更新提醒、模型快捷项编辑。
- 其余 11 个功能各自提供独立入口：回合结束提醒、快捷提示词、token 统计、Skills 管理、MCP 管理、仓库技能包、仓库 MCP 包、PowerShell 盘点、上下文洞察、模型选择大窗口、新对话模型快捷项。

## 技能包与 MCP 包

- `skills/` 是 31 个技能（含 `semantic-scholar.md`）加 329 个叶子技能。`skill-pack` 通过 `ctx.skills.registerProvider` 把它们作为一个 `bundled` 来源注册，rank 600：项目根或 `~/.dsh/skills` 里的同名技能优先，仓库自己的副本不会被误当成唯一来源。
- 技能随包走，`git pull` 即更新；不往 `$DSH_HOME` 复制文件。Skills 管理面板里它们显示为普通技能，可在面板里开关，改动直接落到仓库文件。
- `mcp/servers.json` 是 MCP 服务器的唯一来源：4 个启用、1 个待用。`mcp-pack` 逐条调用 `ctx.mcpManager.register()`，服务器随开关卸载；profile 里已配置的同名服务器跳过不覆盖，凭据只写 `${credential:REF}` 模板。
- 换机器时把本机差异写进 `mcp/servers.local.json`（已忽略提交），不改受版本管理的目录文件。

## 用法

在 DSH 的 **Plugins** 页选 **Add plugin**，指向本仓库根目录（即 `cordis.patch.yml` 所在目录）。安装前先卸载旧的 `@local/*` 独立 bundle，两个来源同时启用会让 Client 模块图因重复包名失败。

开关通过 `configEditor` 改写本 Loader 行的 config 字段。普通 config 字段改动触发 Loader 热重载：Host `apply(ctx, config)` 按新开关重新装配，Client factory 也重建。Host 侧代码改动需要重启 DSH。

## 限制

- 不能按功能单独安装或移除。功能是包内子模块，只能开关；移除某个功能要改源码。
- 全部模块共用同一个 Loader 行。一个模块装载失败会影响该模块自身，诊断信息在侧栏面板对应行显示。
- 不要关掉 `ckControl`。面板关闭后侧栏入口和所有开关都消失，没有 UI 恢复路径；恢复需手工把 profile 的 `cordis.patch.yml` 里 `ck-plugin-suite` 行改成 `ckControl: true` 再重启。
- 快捷提示词预设落盘在 `$DSH_HOME/ck-plugin-suite/prompt-presets.json`；MCP 凭据命名空间是 `mcpc_<hash>`，由 `server/field/key` 派生，改动派生规则要让旧引用仍可解析。
- 技能包与 MCP 目录在本机是 Windows 绝对路径（`command`、`--storage-path`）。换机器先写 `mcp/servers.local.json`，否则对应服务器会连不上。
- 统计与缓存跟随 DSH 版本敏感面。升级 DSH 前先按 `开发文档/升级检查表.md` 逐项核对。
