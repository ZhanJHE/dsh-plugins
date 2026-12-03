# ZhanJH的插件包

![ZhanJH plugin suite control panel with grouped subpackage switches](preview.svg)

## 功能

一个 npm 包、一个 Loader 行、一个 Host 入口、一个 Client 入口。10 个功能模块的源码放在 `plugins/`，Host 半边由根 `index.js` 按本行 config 装配，Client 半边由根 `client.js` 合并为一个 factory。

- 侧栏「插件包设置」：逐功能开关、插件包更新提醒、模型快捷项编辑。
- 其余 9 个功能各自提供独立入口：回合结束提醒、快捷提示词、token 统计、Skills 管理、MCP 管理、PowerShell 盘点、上下文洞察、模型选择大窗口、新对话模型快捷项。

## 用法

在 DSH 的 **Plugins** 页选 **Add plugin**，指向本仓库根目录（即 `cordis.patch.yml` 所在目录）。安装前先卸载旧的 `@local/*` 独立 bundle，两个来源同时启用会让 Client 模块图因重复包名失败。

开关通过 `configEditor` 改写本 Loader 行的 config 字段。普通 config 字段改动触发 Loader 热重载：Host `apply(ctx, config)` 按新开关重新装配，Client factory 也重建。Host 侧代码改动需要重启 DSH。

## 限制

- 不能按功能单独安装或移除。功能是包内子模块，只能开关；移除某个功能要改源码。
- 全部模块共用同一个 Loader 行。一个模块装载失败会影响该模块自身，诊断信息在侧栏面板对应行显示。
- 不要关掉 `ckControl`。面板关闭后侧栏入口和所有开关都消失，没有 UI 恢复路径；恢复需手工把 profile 的 `cordis.patch.yml` 里 `ck-plugin-suite` 行改成 `ckControl: true` 再重启。
- 快捷提示词预设落盘在 `$DSH_HOME/ck-plugin-suite/prompt-presets.json`；MCP 凭据命名空间是 `mcpc_<hash>`，由 `server/field/key` 派生，改动派生规则要让旧引用仍可解析。
- 统计与缓存跟随 DSH 版本敏感面。升级 DSH 前先按 `开发文档/升级检查表.md` 逐项核对。
