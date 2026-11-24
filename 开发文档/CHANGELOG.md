# 变更记录

## 1.6.0 — 2026-11-24

- 按「只做 UI 增强」方案实施：保留 DSH 内置 `skills` / `mcpManager` 服务与行，不覆盖任何内置行。
- `mcp-console` 1.1.0：接入 `ctx.remote.mcpManager.watch(signal)` 实时推送状态；表单补齐 `startupTimeoutMs` / `toolCallTimeoutMs` / `closeTimeoutMs` / `reconnect` 四个逐服务器覆盖项。
- `skills-manager` 1.1.0：新增名称/描述/路径搜索、按来源筛选，以及只读正文预览（最多 8000 字符）。

## 1.5.0 — 2026-11-24

- 新增 `plugins/skills-manager`：浏览全部 Skill、切换模型/人工调用开关、用系统默认应用打开指令文件，并维护 `customSkillDirs`。
- 新增 `plugins/mcp-console`：汇总 `mcpManager.list()` 与配置里的 servers，支持增删改、启停、重启与探测；行 id 避开内置的 `mcp-manager`。
- 两个子包各带独立侧栏面板，并接入控制面板的逐个子包开关；根 patch 增到 13 行。

## 1.4.0 — 2026-11-24

- 插件包显示名改为「ZhanJH的插件包」，locale、控制面板入口、README 与 smoke 检查同步更新。
- `token-usage` 1.2.0：统计口径从「按接入点」改为「接入点 + 模型」二级；日桶键加模型维度，缓存版本升到 7。
- `token-usage` 面板新增模型排行表与可展开的二级接入点表；`/sources` 与 `/today` 增加 `models` 数据。

## 1.0.0 — 2026-11-24

- 建立「CK的插件包」bundle，根包名 `@local/ck-plugin-suite`。
- 把 11 个本地插件迁入 `plugins/`，各自保留独立包名、locale、图标和源码。
- 根 `cordis.patch.yml` 插 11 行；4 个迁移前停用的插件写 `disabled: true`。
- `ollama-local` 的 provider config 原样搬到 patch 行。
- `session-subagent-models`：自定义 session 事件改为 DSH_HOME JSON sidecar，命令与工具 API 不变。
- `plugin-exporter`：检测到本 bundle 时改为枚举 `plugins/` 子包，启用状态从根 patch 解析。
- 新增 `shared/catalog.js` 与 `shared/compat.js`，集中 DSH 版本敏感点。
- 新增 `.gitignore`、迁移方案、升级检查表、smoke 测试。
- 安装验证：首版 patch 用目录路径，触发 `ERR_UNSUPPORTED_DIR_IMPORT`；改为 `./plugins/<子包>/index.js` 后 11 行全部激活。

## 1.1.0 — 2026-11-24

- 把迁移前 11 份原始插件源码备份到 `备份/旧插件/`。
- 从 profile 卸载旧 11 个 `@local/*` bundle。
- 新增 `plugins/ck-control`：左侧栏「CK的插件包」入口 + 汇总面板 + 逐个子包开关。
- 开关通过 `ctx.pluginManager.setPluginEnabled` 写入 profile 覆盖，不直接改 bundle patch。
- 新增 `shared/modules.js`，集中面板展示信息与行 id 映射。
- 根 patch 增到 12 行；smoke 检查同步更新。

## 1.2.0 — 2026-11-24

- 移除 Git 导出插件（`dsh-plugin-exporter`）：删除 `plugins/plugin-exporter` 及备份中的副本。
- 根 patch 减到 11 行；控制面板列表、README、升级检查表与 smoke 检查同步更新。

## 1.3.0 — 2026-11-24

- `opening-injections`：按钮改名为「查看开局注入」；「编辑 AGENTS.md」改为通过 `ctx.remote.session.openWorkspacePath` 用系统默认应用打开，移除页内编辑器与写文件路由。
- `session-subagent-models`：显示名改为「会话子代理功能增强」；并发子代理上限作为该子包的设置项接入控制面板，写 `subagent.maxActiveSubagents`。
- 控制面板改为按子包分组的分级 UI：每组独立开关，展开后显示该组自己的选项。
