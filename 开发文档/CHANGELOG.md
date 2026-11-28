# 变更记录

## 1.8.4 — 2026-11-28

- `session-subagent-models`：Agent 首次调用委派工具且本会话还没有模型策略时，`tools/pre-execute` 会阻塞这次调用，通过 `userQuestions` 弹出可多选的模型列表。用户勾选后写入本会话策略，委派继续；不选或取消则拒绝本次调用并给出稳定错误码。
- 策略仍为每会话一次；子代理自己调用委派工具、以及 `subagent_models` / `list_subagent_models` 工具本身不受门禁。并发委派共享同一个待答问题。
- 新增 `test/subagent-gate.mjs` 覆盖首次询问、策略复用、空选择拒绝与子代理绕过。
- 架构契约升到 v3，本条即 `架构契约` v3 的变更记录；新增 `tools/pre-execute` 与 `userQuestions.ask` 两个敏感点。

## 1.8.3 — 2026-11-28

- 子包版本统一跟随根包版本。15 个子包的 `package.json` 全部改为 1.8.3，插件索引条目同步到 1.8.3。
- 新增 `npm run version:sync`：从根包版本批量写入所有子包，避免手工同步漂移。
- 新增 `test/versions.mjs`：检查根包、子包与索引版本一致；`npm test` 末尾自动执行。
- 修订测试基线：审计豁免数为 19，缓存已有独立测试脚本。

## 1.8.2 — 2026-11-28

- `token-usage`：修复缓存竞态，保存串行化并原子写；缓存版本 v10，读盘兼容 v7/v8/v9 旧档，格式不匹配触发全量重扫。升级检查表与敏感点清单同步到 v10。
- `mcp-console`：凭据引用加命名空间，按 `server/field/key` 派生 `mcpc_` 前缀的稳定哈希，避免通用环境变量名与无关凭据撞名；敏感值继续以 `${credential:REF}` 占位并脱敏回显。
- 错误脱敏：Web 路由统一返回稳定错误码与公开文案，不再回显 `error.message`；审计 `WEB-01` 对此逐条核对。
- 审计基线键修复：豁免键改为 `rule|file|message`，同一文件的新发现不再被旧豁免整文件吞掉；行号不进键，代码行位移不会让豁免失效。`architecture/baseline.json` 每条需带 `message` 字段；`--baseline` 遇到重复键即报错退出。架构契约升到 v2，本条即 `架构契约` v2 的变更记录。
- 修复审计报出的 Host/Client 中等问题：Host 服务注入声明补齐，UI 约定按 `shell.overlay` 与主题 token 收敛，错误文案改用稳定 code 的本地化文案。`token-usage` 移除轮询，改由会话活动、结束状态与可见性事件驱动刷新；剩余 `api-session/status` 订阅与 `reasoning-effort` 的投影 fold 作为基线欠账保留。
- 数据流：`token-usage` 继续走 `sessionProjections` 与只读 session 打开接口，`reasoning-effort` 继续走 `modelDirectories` 投影；不直读 rawlog。
- 文档与发布准备：升级检查表、迁移方案、测试基线、README、locale 与详情页预览同步；补齐 15 个子包与 14 个可切换行的表述，补充旧 bundle 卸载、索引源添加与升级验证步骤。三个子包独立升 patch 版本：`token-usage` 1.4.0、`skills-manager` 1.2.0、`ck-control` 1.1.0。
- 补记：1.7.5 新增 `ps-inventory`、1.8.0 新增 `model-atlas`、1.8.1 的多处修复当时只更新根包与文档，未单独提升对应子包的 patch 版本；本条一并补记；该独立版本策略已在 1.8.3 改为统一跟随根版本。

## 1.8.1 — 2026-11-28

- 新增可执行架构审计：`architecture/contract.mjs` 是唯一契约，`audit/run.mjs` 零依赖检查，`architecture/baseline.json` 记录带理由和失效日期的既有欠账。契约版本 v1，本条即 `架构契约` v1 的变更记录。
- 规则覆盖结构与清单同步、版本敏感字符串、层边界、注册生命周期、Web 路由、客户端数据流与 UI 约定；`npm test` 末尾自动执行审计，`npm run audit:strict` 列出全部欠账。
- 修复 `model-atlas/client.js` 的 `slots.inject` 生成器回调、`ps-inventory/index.js` 的错误信息外泄与缺失的 `webServer`/`connection` 注入、`skills-manager` 过期的分组筛选断言。
- 同步 `catalog.js` 的 `TOUCHPOINTS`、`升级检查表.md` 敏感点表、`模块结构.md` 的 client 数量、`测试基线.md` 的行数；删除已废弃的 `rawlog.js` 与 z-index 声明。
- 新增 `开发文档/架构审计.md`，说明规则、豁免流程和新增子包清单。

## 1.8.0 — 2026-11-27

- 新增 `model-atlas` 子包：左侧栏「模型图谱」，云端大模型与可本地部署两个子页面，按公司、系列分段平铺；只收录厂商第一方 API 当前在售型号，含参数、架构、测试集分数与来源。
- 模型数据快照、厂商核对报告与评价方法调研一并迁入插件包 `开发文档/`。
- 根 patch、共享模块表、smoke 期望、README 与 locale 同步到 15 个子包。

## 1.7.5 — 2026-11-26

- 新增 `ps-inventory` 子包：左侧栏 `sidebar.panellist` 入口 + `main` 面板，只读统计本机 PowerShell 命令、模块、PATH、已发现工具与各包管理器已安装包；Host 侧 5 分钟缓存，POST 强制重采。
- 根 patch、共享模块表、smoke 期望与 README 同步到 14 个子包。

## 1.7.4 — 2026-11-24

- 修复深色主题下开关变成白块：`--dsw-alias-brand-primary` 在深色主题解析为近白色，原先白色滑块/白色文字与它同色。滑块与按钮文字改用 `--dsw-alias-bg-base`，关闭态轨道改用 `--dsw-alias-bg-layer-2` 加 `--dsw-alias-label-secondary` 边框；涉及 `mcp-console`、`skills-manager`、`ck-control`。
- 修复点击开关后页面抖动：错误与提示改为常驻同一行并保留 18px 高度，不再插入/删除节点改变布局。

## 1.7.3 — 2026-11-24

- 修复 MCP 管理面板空白：`client.js` 访问 `ctx.remote.mcpManager` 时必须在 `dsh.client.inject` 声明 `remote.mcpManager`，原先只写了 `remote`，导致 `slot entry crashed in 'main'`。
- 同样修正 `skills-manager` 与 `opening-injections` 的 `remote.session` 注入；smoke 增加 remote 子命名空间声明检查。

## 1.7.2 — 2026-11-24

- `skills-manager`：技能列表改为全局目录。`ctx.skills.list()` 不再传 cwd，只包含自定义目录、用户 DSH/agents 目录与运行时技能；移除 `sessions` / `workingDirectory` 注入与面板里的「工作目录」一行。

## 1.7.1 — 2026-11-24

- `mcp-console`：首次激活时把配置里的明文 `env` / `headers` 值写入 DSH 凭据库并替换为 `${credential:REF}`；失败保留原配置并重试。GET 对敏感字段脱敏。
- `local-cli-bridge`：令牌改存凭据记录 `local-cli-bridge/token`，旧 `.local-cli-token` 一次性导入并归档；配套 PowerShell 脚本从凭据文件读取令牌，并断言端点主机为回环地址。
- `token-usage`：Host `inject` 增加 `connection`，路由鉴权不再依赖动态服务发现。
- 测试：`npm test` 增加目录漂移与凭据迁移检查；新增 `test/catalog.mjs`、`test/credentials.mjs`、`开发文档/测试基线.md`。parity 仍需在宿主提供 persistence 桥接的环境下执行。

## 1.7.0 — 2026-11-24

- 新增 `shared/http.js`：所有 exact Web 路由统一走 `connection.requestRejection` 鉴权、严格 Origin、JSON content-type、按 UTF-8 字节计的 body 上限、错误脱敏与 `ctx.effect` 清理。8 个 Host 插件完成接入；命令行桥保留原 token + loopback 协议。
- `token-usage`：统计改用 `sessionProjections` 与 `sessionPersistence.open(id,'read')`，删除 `rawlog.js` 与废弃的 `eventAt`/`snapshotEvents`；拆分为 `scan.js`、`cache.js`、`endpoints.js`、`routes.js`；缓存升到 v8，保存串行化并原子写；`/client-error` 剥离换行并限频限量。
- `session-subagent-models`：策略存储迁到 `storageDomain`，旧 sidecar 一次性导入后改名归档；命令与工具注册纳入 effect；无 session id 时拒绝写入。
- `mcp-console`、`skills-manager`、`ck-control`：settings 写入带 `expectedRevision`；MCP 管理不再读取 profile 的 patch 文件；env/headers 值默认脱敏并支持 `${credential:REF}`；插件开关把 `restart-required` 视为已接受并提示重启。
- UI：四个面板补齐 Client locale 词典，浮层改走 `shell.overlay`，删除全局样式与硬编码 z-index；`reasoning-effort` 用 `modelDirectories` 投影替代 10 秒轮询；`svg-figure` 改用白名单净化并拒绝工作区外路径；`opening-injections` 边界改为首个 `request/header`。
- 工程：建立本地 git 基线；根包新增 `npm test`；smoke 增加 modules↔patch id 对齐与"禁止直连 webServer.register"检查；control-api 扩充 null body、415、409、restart-required 等用例；新增 `开发文档/模块结构.md`。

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

## 1.3.0 — 2026-11-24

- `opening-injections`：按钮改名为「查看开局注入」；「编辑 AGENTS.md」改为通过 `ctx.remote.session.openWorkspacePath` 用系统默认应用打开，移除页内编辑器与写文件路由。
- `session-subagent-models`：显示名改为「会话子代理功能增强」；并发子代理上限作为该子包的设置项接入控制面板，写 `subagent.maxActiveSubagents`。
- 控制面板改为按子包分组的分级 UI：每组独立开关，展开后显示该组自己的选项。

## 1.2.0 — 2026-11-24

- 移除 Git 导出插件（`dsh-plugin-exporter`）：删除 `plugins/plugin-exporter` 及备份中的副本。
- 根 patch 减到 11 行；控制面板列表、README、升级检查表与 smoke 检查同步更新。

## 1.1.0 — 2026-11-24

- 把迁移前 11 份原始插件源码备份到 `备份/旧插件/`。
- 从 profile 卸载旧 11 个 `@local/*` bundle。
- 新增 `plugins/ck-control`：左侧栏「CK的插件包」入口 + 汇总面板 + 逐个子包开关。
- 开关通过 `ctx.pluginManager.setPluginEnabled` 写入 profile 覆盖，不直接改 bundle patch。
- 新增 `shared/modules.js`，集中面板展示信息与行 id 映射。
- 根 patch 增到 12 行；smoke 检查同步更新。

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
