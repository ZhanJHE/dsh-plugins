# 变更记录

## 0.6.1 — 版本建议化、插件详情示例图与更新检查放宽（2026-12-17，架构契约保持 v23）

- 把 DSH 与插件的版本对应关系从强制门禁改为推荐：根 `package.json` 删除 `engines.dsh`，不声明 DSH peer dependency；根 `index.js` 不再因运行时版本不同而抛错，DSH 也不会因版本不一致拒绝安装或启用。`shared/catalog.js` 新增 `RECOMMENDED_DSH_VERSION = '0.3.0-rc.3'`（保留 `DSH_VERSION_AT_CREATION` 别名），`shared/compat.js` 的 `dshVersionStatus` 返回 `recommended` / `matchesRecommended`，旧 `required` / `compatible` 字段保留作兼容。
- `ck-control` 面板的「DSH 版本」行改显示推荐版本与“与推荐一致/与推荐不同，仍可使用”，不再使用“唯一支持/不兼容”文案。GitHub 更新检查不再按 `engines.dsh` 过滤候选：所有来源和格式合法的更高版本都提供；候选条目优先读取 `recommendedDsh`，缺失时兼容读取旧的 `engines.dsh`。推荐版本不同只在面板提示，仍可一键更新；移除 `applyUpdate` 的版本阻止逻辑。市场条目同时写入 `recommendedDsh` 并保留 `engines.dsh`，供旧版 0.6.0 的更新器识别。
- 插件详情页改用 DSH 约定的单图结构：`locale/en.json` 指向 `docs/DETAIL.md`，`locale/zh.json` 指向新增的 `docs/DETAIL.zh.md`，两份文档各只有一行 `![...](preview.svg)`；完整功能、用法与研究员预设介绍移到两份 `locale` 的 `meta.description`（根 README 继续保留完整说明）。`docs/README.md` 同步说明；`verify-pack` 增加中文详情文档与 `preview.svg` 的打包检查。
- 测试同步：`smoke` 断言根清单没有 `engines.dsh`/DSH peer 门禁、两份详情文档均为单行示例图且图片随包，市场条目带 `recommendedDsh`；`dsh-version` 断言推荐不一致时根入口仍装配；`auto-update` 断言推荐版本不同不阻止提供与执行更新，旧 `engines` 字段仍可被新更新器读取；`control-api` 改查 `recommendedDshVersion`。
- 研究员模式复核：用本地包在 DSH 0.3.0-rc.3 的 `sdk-preset` 临时 profile 中选择 `researcher` 预设，系统消息包含完整研究员 persona，`request/header` 组装出 23 个工具，包括 `skill`、文件、终端、Web、子代理与提问工具，未启用研究员禁止的工具（计划、目标、工作流、插件管理、result-pruner、memory）；研究员入口技能挂载和原有结构测试通过。临时环境无模型凭据，真实模型回合在 AUTH 401 停止，本轮未验证在线回答内容。
- 根包与 11 个子包版本统一到 0.6.1；`package.json`、`market/index.json`、文档和测试夹具同步；架构契约保持 v23。研究员预设、功能模块与依赖列表不变。
- 根包与 11 个子包版本统一为 0.6.1；正式发布提交 T 为 `b7e79a01cd82dfe804ddfcd58c0b27707512d6e5`，tag `v0.6.1` 指向 T；T 之后的发布元数据提交 M 把市场索引 `source.commit` 写为 T 的完整 40 位 SHA，`publishTimestamp` 为 2026-12-17 18:49:43（+08:00）。本次验证：`npm test` 通过（`ARCH — 0 errors, 0 warnings, 3 waived (contract v23)`）；`npm run build:client` 输出 `merged 8 client modules into client.js (6465 lines)`；`npm run verify:pack` 为 510 个文件；`npm run verify:profile` 通过；`npm run audit:strict` 保持既有 3 条 DATA-01 警告；`git diff --check` 通过。

## 0.6.0 — 远程中转 Agent 与 UI 入口（2026-12-17，架构契约 v23）

- 对接目标升级到 DSH `0.3.0-rc.3`：根 `package.json` 的 `engines.dsh`、`shared/catalog.js` 的 `DSH_VERSION_AT_CREATION` 与更新检查/版本测试夹具切到 rc3；根包与 11 个子包版本、市场索引统一到 0.6.0，市场条目标 rc3。
- 按 DSH 0.3.0-rc.3 的升级指南复核：rc3 默认启用 `ui-cua`，Agent 自己的工具层会出现 `cua`/`cua_run_code`。`remote-relay` 现在为专用 Agent 安装只声明三个 `relay_*` 工具的独立工具根，并保留 `restrict({ allow: [] })` 与永久拒绝非 `relay_*` 调用的 `guard`；注入 `agents` 并在 `sessionController.create` 返回后补装工具、对已存在的 live Agent 补装，覆盖 `agent/created` 早于会话 ID 返回的时序。`test/smoke.mjs`、`test/control-api.mjs`、`plugins/ck-control/test/reminder-persistence.mjs` 的版本夹具同步；`plugins/remote-relay/test/host.mjs` 增加独立根与守卫断言。
- 新增默认开启的功能 `remoteRelay` / `plugins/remote-relay`（功能与子包 10→11，可切换 9→10，Client 模块 7→8）：通过 UU远程终端运行逐行聊天 CLI，接入只监听 `127.0.0.1`、每次激活随机 bearer token 的本机桥，并调度专用「远程中转助理」会话。中转助理被限制为只能使用 `relay_list_sessions`、`relay_send_to_session`、`relay_wait_session` 三个工具；目标为所有非归档普通会话，排除子代理与助理自身（用户确认不需要白名单）。
- 请求按 `sessionController.prompt` 的 `requestId` 持久化到 `user/message.source.rpcId`，等待匹配该请求进入的具体回合的 `turn/end`，超时不取消、不自动重发。回合完成后 Host 直接向 CLI 事件流发送完成通知；助理尚未亲自取回结果时还会收到明确标记的系统通知并由其转述（两种回传都允许，可能同时出现）。通知不成为新的用户指令，目标输出不作为指令。
- 新增 `bridge.js`/`events.js`/`cli-lib.js`/`cli.mjs` 与 `test/relay.mjs`，覆盖 queued/running/completed/failed 事件分析、回环端点校验、无 token/错误 token/浏览器 Origin 拒绝、响应不泄露 token 与非法输入。`remote-relay` 默认开启；启用时创建/复用中转会话、写端点描述和 `$DSH_HOME/ck-plugin-suite/bin/dsh-remote*` 启动器；停用清理端点。不修改 UU 端口映射，不依赖第三方桥接插件，不加邮件/Graph MCP。
- 按用户追加要求把 `remoteRelay` 默认值从 false 改为 true（契约、根默认值、patch、ck-control `DEFAULTS`、合并 Client `DEFAULT_FLAGS` 与 scratch 校验同步）。桥的每次认证调用都刷新 `lastCliSeenAt`，CLI 停止轮询 5 秒后转为未连接；新增 `plugins/remote-relay/client.js`：侧栏常驻「远程中转」入口在有连接时显示绿色圆点，主面板提供启动器路径、连接状态与终端交流的只读镜像。Host 注册 DSH 鉴权路由 `GET /ck-suite/remote-relay`（`?status=1` 只回状态；`?after=` 增量返回最近 200 条 feed，含终端输入、助理回复、完成通知，游标失效时 `reset:true`），CLI token 不下发浏览器。
- 同步架构契约 v23（Client 模块 7→8）、`cordis.patch.yml`、根入口与 ck-control Host/Client 映射、`scripts/merge-clients.mjs`、`shared/modules.js`、`shared/catalog.js`、README、功能总览（新增 §2.11，研究员预设改为 §2.12）、升级检查表与测试脚本；`host.mjs` 增加安全路由、连接心跳、事件流与不泄露 token 的接线断言。根包与 11 个子包版本升到 0.6.0，市场索引更新到 0.6.0 并标注 `engines.dsh: 0.3.0-rc.3`。
- 根包与 11 个子包版本统一为 0.6.0；正式发布提交 T 为 `587d64a779be947086ff1369b77b65ace56de5b2`，tag `v0.6.0` 指向 T；T 之后的发布元数据提交 M 把市场索引 `source.commit` 写为 T 的完整 40 位 SHA，`publishTimestamp` 为 2026-12-17 00:04:55（+08:00）。本次验证：`npm test` 通过（`ARCH — 0 errors, 0 warnings, 3 waived (contract v23)`）；`npm run build:client` 输出 `merged 8 client modules into client.js (6464 lines)` 且无生成物差异；`npm run verify:pack` 为 509 个文件；`npm run verify:profile` 通过；`npm run audit:strict` 保持既有 3 项 DATA-01 waiver；`git diff --check` 通过。

## 0.5.3 — 移除仓库 MCP 包，修复 shell.bottom 单槽冲突（2026-12-15，架构契约 v21）

- 完成 MCP 功能收尾：删除 `plugins/mcp-pack/`（此前读取 `mcp/servers.json` 并调用 `ctx.mcpManager.register()` 的独立子包）、`mcpPack` 开关、仓库 `mcp/servers.json` 目录、`.gitignore` 的 `mcp/servers.local.json`、根入口装配与 `ck-control` 的 Host/Client 映射、`shared/modules.js` 面板条目、`shared/catalog.js` 的 `mcpManager` 服务敏感面、`architecture/contract.mjs` 的 mcp-pack 功能/子包及对应测试命令和打包前缀。本包自此不再携带或注册任何 MCP 服务器；官方 Connectors 页仍是 profile 服务器行的管理入口。
- MCP 迁移：将 github、tavily、semantic-scholar、arxiv 的命令、参数、环境变量、`${credential:REF}` 引用与启动超时迁入官方 `@deepseek-ai/dsh-mcp-manager/server` 的 profile 行（`mcp-server-github`、`mcp-server-tavily`、`mcp-server-semantic-scholar`、`mcp-server-arxiv`），先禁用旧 `mcpPack` 开关卸载插件注册，再启用官方行；凭据库与旧数据不删除。使用 0.5.2 及更早版本的其他 profile 升级时，先在旧版关闭「仓库 MCP 包」（或在 `ck-plugin-suite` 行临时设 `mcpPack: false`），再在官方 Connectors 页创建对应服务器行并确认可用，最后升级 0.5.3；直接在 0.5.2 上建同名行会与仍生效的插件注册冲突。升级完成后 `mcpPack` 键、旧 `mcp/` 目录与 `mcp/servers.local.json` 可删除。
- 修复 `shell.bottom` 单槽冲突：`plugins/token-usage/client.js` 对 single 槽位 `shell.bottom` 的注册从默认 priority 0 改为显式 priority 100，向官方 `experimental-inspector`（默认 priority 0）让位。两者同时启用时不再抛出 `single slot "shell.bottom" already has a registration at priority 0`，整个 Client bundle 也不会因此装配失败；未启用 Inspector 时 Token 底部状态条仍渲染，启用 Inspector 后其 Client 连接成功即占用底部槽位（面板未展开时底部为空），期间 Token 底部状态条不显示，Token 侧栏入口与主面板继续可用。`test/smoke.mjs` 增加非零 priority 与根 `client.js` 生成物回归断言。该问题来自本包对 single 槽位的假设与 Inspector 占用同优先级，不是 DSH 版本不兼容。
- 架构契约升到 v21：功能 11→10、子包 11→10、可切换 10→9、Client 模块保持 7；根入口与各子包版本统一到 0.5.3，`engines.dsh` 仍为精确 `0.3.0-rc.2`。`test/inject.mjs` 去除对已删除 `mcp-pack` 的依赖，改为验证通用可选服务晚到和子插件 `apply` 失败上报；README、DETAIL、功能总览、升级检查表、模块结构与测试基线同步。
- 本次验证：`npm test` 通过（smoke：`2 rows, 10 subpackages, 76 JS files checked`；`ARCH — 0 errors, 0 warnings, 3 waived (contract v21)`）；`npm run build:client` 输出 `merged 7 client modules into client.js (6128 lines)`；`npm run verify:pack` 为 499 个文件；`npm run verify:profile` 的临时 Web profile 安装与两行组合检查通过；`npm run version:sync` 把 10 个子包对齐到 0.5.3；`git diff --check` 通过。`npm run audit:strict` 保留 3 条既有 DATA-01 warning、0 errors（退出码 1），按基线接受。
- 根包与 10 个子包升到 0.5.3；正式发布提交 T 为 `be542e41ce95c90966295d3518848d911547fb67`，tag `v0.5.3` 指向 T；T 之后的发布元数据提交 M 把市场索引 `source.commit` 写为 T 的完整 40 位 SHA，`publishTimestamp` 为 2026-12-15 18:28:04（+08:00）。

## 0.5.2 — 修复启动与更新检查，统一包名与插件介绍（2026-12-15，架构契约保持 v20）

- 修复根入口冷启动竞态：移除同步 `ctx.get(name, false)` 预检，启用功能统一通过 `ctx.plugin({ inject })` 交由 Cordis 等待服务就绪。`mcp-pack` 不再在 `mcp-manager` 服务尚未注册时被误判为 `missing-service` 并跳过；`ckSuiteLoadErrors` 只记录真正的子插件 `apply` 失败。`test/inject.mjs` 新增服务晚到与 `apply` 失败的回归用例。
- 修复更新检查：`plugins/ck-control/index.js` 区分网络错误 `network` 与索引内容错误 `invalid_index`；依次尝试固定 raw 索引和 GitHub Pages 镜像索引，共用 8 秒总超时。客户端新增中英文网络错误提示，检查失败时不再同时显示「已是最新版本」。`test/auto-update.mjs` 覆盖网络错误、无效索引、raw 失败后回退 Pages 以及双语提示。
- 根包 npm 名由 `@local/ck-plugin-suite` 改为 `@zhanjhe/dsh-plugins`，同步根入口错误文案、`architecture/contract.mjs` 的 `ROOT`、根 Client 模块 id、`cordis.patch.yml` 预设自引用、`plugins/ck-control` 更新目标、`market/index.json`、测试与文档。`@zhanjhe` 是符合 npm 命名规则的小写作用域，对应 GitHub 账号 ZhanJHE；GitHub 安装来源仍为 `github:ZhanJHE/dsh-plugins#<commit>`。旧版内置更新按旧包名查找索引，0.5.2 起需先从插件页移除旧 bundle 再安装新包；功能配置行 id `ck-plugin-suite` 和 `$DSH_HOME` 数据保留。
- 精简插件介绍：`locale/zh.json`、`locale/en.json`、根清单与市场索引的描述改为一句功能概述；`docs/DETAIL.md` 改为 11 项功能表与研究模式简介，删除实现细节、迁移说明和架构叙述。README、功能总览、升级检查表、模块结构与测试基线同步新行为。
- 根包与 11 个子包升到 0.5.2；`engines.dsh` 保持精确值 `0.3.0-rc.2`。正式发布提交 T 为 `147a7a8c3a54d7297ebb37bd19cf3b61ebd87a60`，tag `v0.5.2` 指向 T；T 之后的发布元数据提交 M 把市场索引 `source.commit` 写为 T 的完整 40 位 SHA，`publishTimestamp` 为 2026-12-15 17:38:50（+08:00）。
- 本次验证：`npm test` 通过（smoke：`2 rows, 11 subpackages, 80 JS files checked`；`ARCH — 0 errors, 0 warnings, 3 waived (contract v20)`）；`npm run build:client` 输出 `merged 7 client modules into client.js (6122 lines)` 且重建前后一致；`npm run verify:pack` 为 505 个文件；`npm run verify:profile` 用全新临时目录完成 Web profile 安装与两行组合断言；`npm run version:sync` 把 11 个子包对齐到 0.5.2；`git diff --check` 通过。`npm run audit:strict` 保持 3 条既有 DATA-01 warning、0 errors，按基线接受。

## 0.5.1 — 移除 MCP 管理面板，改用官方 MCP 连接器（2026-12-15，架构契约 v20）

- 按用户决定移除自建 MCP 管理：删除 `plugins/mcp-console/` 子包（侧栏「MCP 管理」面板、`GET/POST /mcp-console/api` 路由、运行时 MCP 状态总览、配置增删改/启停/重启/探测与明文凭据迁移）、根 `mcpConsole` 开关、`ck-control` 的 `mcp-console` 映射与控制面板条目；MCP 服务器的配置、启停与状态查看改用 DSH 0.3.0-rc.2 的官方 Connectors 页（实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用，可在「插件 → 实验性插件」启用「连接器」或加入 profile 的 `dsh.profile.bundles`；该页只管理 profile 的 `@deepseek-ai/dsh-mcp-manager/server` 行）。
- `mcp-pack` 与 `mcp/servers.json` 目录保留，仍负责把仓库中的启用条目通过 `ctx.mcpManager.register()` 随包注册；本次不删除用户已有的 MCP 服务器配置、凭据库条目或旧迁移标记 `$DSH_HOME/dsh-mcp-console-credentials-migrated.json`。旧 `mcp-manager.servers` 配置仍由官方 MCP 管理器加载，但不自动迁移或显示为官方 Connectors 页的 profile 服务器行。旧凭据迁移只在旧 `mcp-console` 启用时执行并在失败后重试；0.5.1 不再运行或重试它，缺失迁移标记或此前失败的明文 `env`/`headers` 会原样保留，升级前应先手工迁移到凭据库或轮换相关密钥。
- 架构契约升到 v20：`FEATURES` / `SUBPACKAGES` 删除 `mcp-console`（功能 12→11、子包 12→11、可切换 11→10、Client 模块 8→7）；`shared/catalog.js` 的 `mcpManager` 方法收缩为 `list` / `register`，删除 `mcp-console` 敏感面；`shared/modules.js`、根 `index.js`、`cordis.patch.yml`、`scripts/merge-clients.mjs`、`plugins/ck-control/index.js` 与 Client 映射同步收缩。
- 重新生成根 `client.js`：7 个 Client 模块；根 Client `inject` 随子模块并集移除 `remote.mcpManager`，保留 `slots`、`locale`、`layout`、`remote`、`remote.desktopFiles`。
- 测试与文档：移除只覆盖已删除功能的 `plugins/mcp-console/test/settings.mjs`、`test/credentials.mjs` 和 `npm run test:credentials`；`test/smoke.mjs` 增加 `mcp-console` 目录与 `mcpConsole` 开关已移除的回归断言，`test/control-api.mjs`、`test/lifecycle.mjs` 清理对应 mock；README、功能总览、DETAIL、升级检查表、模块结构、测试基线与架构审计文档同步为 11 个功能、10 个可切换模块、7 个 Client 模块。根包与 11 个子包升到 0.5.1，市场索引版本、描述与时间戳同步；正式发布提交 T 为 `7998d0622776c5dc05b702d1679fc89eafdc6e65`，tag `v0.5.1` 指向 T；T 之后的发布元数据提交 M 把市场索引 `source.commit` 写为 T 的完整 40 位 SHA（D3）。
- 本次验证：`node test/smoke.mjs` 输出 `2 rows, 11 subpackages, 80 JS files checked`，`npm run build:client` 输出 `merged 7 client modules into client.js (6117 lines)`，`npm test` 通过（架构契约 v20），`node audit/run.mjs` 为 0 errors / 0 warnings / 3 waived，`npm run audit:strict` 保留 3 条既有 DATA-01 豁免警告，`npm run verify:pack` 打包 505 个文件，`npm run verify:profile` 的临时 Web profile 安装与两行组合检查通过。
- 发布前审计修补：`.github/workflows/ci.yml` 的 checkout 设置 `fetch-depth: 0`，保留版本测试校验市场索引提交所需的历史。`test/versions.mjs` 改用 `git cat-file -e <commit>^{commit}` 与 `git merge-base --is-ancestor`，真正检查索引提交对象存在且可从 HEAD 到达（原 `git rev-parse` 对不存在的 40 位十六进制串也返回成功）。`test/smoke.mjs` 补查 `shared/catalog.js`、`shared/modules.js`、`scripts/merge-clients.mjs`、根 `client.js` 与包脚本不再残留 `mcp-console`。README、DETAIL、功能总览与升级检查表补明官方 Connectors 页来自默认未启用的实验性插件、只管理 profile 服务器行，以及未完成凭据迁移不再重试的升级提醒；发布顺序文档明确为 tag 指向发布提交 T、后续发布元数据提交写入索引。

## 0.5.0 — 研究员预设、智能体记忆、会话摘要、单 DSH 版本与 GitHub 更新（2026-12-15，架构契约 v19）

- 单 DSH 版本对接：0.5.0 只允许 DSH `0.3.0-rc.2`。根 `package.json` 与市场条目的 `engines.dsh` 都改为精确字符串；根入口和面板通过 launcher 提供的 `profileContext.installAnchor` 读取运行时 DSH `package.json`（`$DSH_INSTALL_DIR` 仅作后备），不一致时根入口拒绝装配；控制面板新增「DSH 版本」行显示当前值、唯一支持值和匹配结果；读不到运行时仍由 DSH 的 `engines.dsh` 检查兜底。新增 `test/dsh-version.mjs`。架构契约升到 v19：根入口和 ck-control 注入 `profileContext`，`ROOT_REQUIRED_SERVICES` 增加该项。
- 控制面板的 GitHub 更新：在原有启动检查与固定 commit 更新基础上，新增面板「检查 GitHub 更新」手动动作（`POST /ck-suite/update {action:'check'}`），手动检查可重新显示已经提醒过的候选；只接受 `engines.dsh` 等于本包唯一 DSH 版本的条目，更高但不兼容的版本只提示、不提供更新按钮。更新按钮改为「一键更新」，点击直接调用 `pluginManager.updateBundle`，不再二次确认；本地链接安装仍可检查但不可更新。测试覆盖手动检查、已提醒候选重现、不兼容版本提示与原有 apply 分支。
- DSH 0.3.0-rc.2 兼容基线：`shared/http.js` 移除已删除的 `connection.requestRejection` 与手工 Origin 鉴权，注册路由时显式使用 WebServer 的 `auth: 'required'`；Connection 负责来源检查和凭据验证。根行及各功能 Host 子包的 `inject` 移除不再使用的 `connection`。
- DSH 0.3 其他迁移：`opening-injections` 按 `system/message.source.sections` 累计重建系统提示词（旧 `request/header.system` 仅作旧日志回退）；`skills-manager` 与 `opening-injections` 的「打开」改用 `ctx.remote.desktopFiles.open` 并按 RemoteResult `.ok` 判定成功，移除已删除的 `session/openWorkspacePath`；合并后的根 Client inject 由各子模块 inject 求并集，补齐 `remote.desktopFiles` 并移除 `remote.session`；技能总览同步 DSH 0.3 的内置技能（`office`、`dsh-doc`、`dsh-upgrade-plugin`、`diagnose-windows-sandbox-acl`）。
- 修复 token-usage 等插件路由在 DSH 0.3 下因旧鉴权 helper 失败返回 503、前端又把请求失败显示成“加载中”的问题；图表、饼图等失败状态现在先显示“不可用”。
- 新增 `agent-memory` 功能（`agentMemory` 开关）：全局 `memory` 工具、`/ck-suite/memory` 路由、控制面板记忆编辑器。AGENTS.md 受管块逐字节保留块外内容，按 64KB 用户指令预算计算额度，损坏标记拒绝写入，支持清空与清空并停用。面板显示 Host 解析出的实际文件路径、记忆正文字符数、预算拆分与错误本地化，补上可用额度过半时的黄色提醒与黄色用量条，提供刷新与损坏标记修复后重试，单条删除/清空/停用有二次确认和未保存编辑保护；关闭开关时明确提示记忆块仍会被新会话注入。
- 新增研究员 Agent 预设 `preset-researcher`（`id: researcher`，第二条 Loader 行），从 `standard` 复制并裁剪工具组合；新增 `presets/researcher/skills/researcher-guide/SKILL.md` 入口技能。研究员 persona 要求分阶段计划确认、全文证据、区分摘要候选、可执行建议、只读研究资源、把论文与网页视为不可信外部内容。
- `session-summary` 收尾：确定性会话摘要提取、版本 1 摘要缓存（原子写、串行写、损坏保护）、交接 Markdown 与鉴权路由；0.5.0 不增加独立 UI 或模型工具入口。
- 架构契约升到 v17：功能模块 12→13，新增 `PRESETS` 与 `agent-memory` 敏感面，Loader 行为 2 条（功能行 + 研究员预设行），根 `/ck-suite/memory` 等路由依赖 DSH required 鉴权。
- 预设结构测试（含必需/禁止工具和入口技能挂载范围）、记忆存储/工具/路由/接线测试（含超预算恢复与空块清空）、客户端 inject 并集与 `desktopFiles` RemoteResult 静态断言、会话摘要测试与两条 Loader 行审计已接入；最终 `npm test`（smoke `2 rows, 12 subpackages, 84 JS files`、契约 v19）、`npm run build:client`（6816 行）、`npm run audit`、`npm run verify:pack`（514 个文件）和 `npm run verify:profile` 通过；`npm run audit:strict` 保留 3 条既有 DATA-01 豁免警告。临时 Web profile 探针确认 `researcher` 注册且无 broken、工具组合不含 goal/schedule/workflow 等排除项、全局 `memory` 工具存在。正式发布时已完成根包/子包 0.5.0、`market/index.json` 版本与 40 位提交 SHA、tag `v0.5.0`；浏览器 UI 与完整研究员会话行为待实际验证。
- 按用户决定移除本包自定义的子代理模型指定功能：删除 `plugins/subagent-model` 子包、根 `subagentModel` 开关、控制面板编辑器及相关文案/CSS、共享 catalog 条目与测试；架构契约当时升到 v18，随后单版本对接把根行 `profileContext` 注入纳入契约并升到 v19。功能模块 13→12、子包 13→12、可切换 12→11，Client 模块保持 8。DSH 0.3.0-rc.2 官方已有的子智能体设置（递归深度、并发数量、默认模型、允许模型）继续由官方「插件 → 子智能体」页面管理。用户现有的 `$DSH_HOME/ck-plugin-suite/subagent-model.json` 保留不自动删除；从 0.4.x 升级时旧功能的卸载清理可能按该备份恢复官方 allowedModels，升级后应在官方设置页确认当前值。
- 修复 `ck-control` 一键更新对 DSH 0.3 `pluginManager.updateBundle` 返回值的处理：官方返回 `PluginUpdateResult`，真正的 `ChangeResult` 在内层 `result`；此前读顶层 `application` 会把成功更新显示为未知状态。现在兼容嵌套返回与旧的顶层形态，失败/取消/旧版本恢复失败时返回错误并且不清除待更新版本。`test/auto-update.mjs` 与 `plugins/ck-control/test/reminder-persistence.mjs` 的 mock 改为真实嵌套结构，并覆盖失败分支。
- 修复 `ck-control` 访问 `configEditor` 服务未在 inject 声明中的问题：Cordis 会抛出 `cannot get property "configEditor" without inject`，使模块开关与更新提醒持久化失败。`plugins/ck-control/index.js` 的 inject 现在包含 `configEditor`；smoke 断言这一声明。
- 修复 `mcp-console` 的配置写入：`settings.update()` 对普通对象递归合并，删除服务器或清空可选字段时旧值会保留；`save` / `delete` / `toggle` 与凭据迁移改用 `settings.replace()` 整段替换 `servers`。新增 `plugins/mcp-console/test/settings.mjs` 覆盖删除、清空字段与 revision。GET 行的 `configured` 现在只表示 settings 可编辑来源；`mcpManager` 运行时视图的 `view.configured` 也包含插件注册项，client 的 watch 不再据此放开编辑。
- 修复 `turn-chime`：DSH 0.3 的 `turn/end.data.reason` 是带 `kind` 的对象，Host 之前只读字符串导致真实失败回合被当成成功；现在提取 `reason.kind` 并保留旧字符串兼容，失败原因集合补上 `blocked`、`interrupted`、`max-tokens`，测试覆盖对象形状与这些原因。
- 修复 `token-usage` 的 session projection `wire.view`：此前读取不存在的 `sums.endpoint`，所有 token 被归到 `undefined` 端点；现在从 day bucket key 解析 endpoint，测试断言端点分组与总额守恒。UI 热路径不受此 bug 影响。
- 记忆预算文案校正：`agent-memory` 的 64KB 公式是用户已确认的**保守写入配额**（整份 `~/.agents/AGENTS.md` 计入并预留 2048 字节），不是 DSH `agent-instructions` 渲染、去重、截断的精确预算；README、面板和详细方案已明确这一点。公式本身未改。

## 0.4.1 — 发布后审计修补

- 市场索引使用 0.4.1 正式提交的完整 40 位 SHA，并由版本测试校验本地 Git 对象可解析。
- 生命周期测试从架构契约动态枚举全部 11 个 Host 子包。
- `subagent-model` 先同步原生权限，再原子提交 sidecar，失败时回滚原生权限并覆盖失败路径测试。
- `opening-injections`、`token-usage` 统一复用共享的 DSH_HOME 路径解析，移除重复 JSON 响应实现。
- 严格审计清除 BOUND-02 错误，剩余 3 项 DATA-01 警告按兼容兜底设计保留期限说明。

## 0.4.0 发布后修补（工作树）

- 市场索引改为使用 0.4.0 正式提交的 40 位完整 SHA，版本检查新增完整性与本地可解析校验。
- 生命周期测试改为从架构契约动态枚举全部 11 个 Host 子包。
- `subagent-model` 保存顺序调整为先同步原生权限，再原子提交 sidecar；sidecar 写入失败时回滚原生权限，失败路径加入测试。
- `opening-injections`、`token-usage` 的 DSH_HOME 路径解析统一复用 `shared/compat.js`，JSON 响应统一复用 `shared/http.js`。
- 严格审计已清除 BOUND-02 错误，剩余 3 项 DATA-01 警告按现有 durable 事件兜底设计保留到 2027-02-26，并在架构基线中登记原因。

## 0.4.0 — 子代理模型指定（工作树，待发布）

- 新增 `subagent-model` Host-only 子包与 `subagentModel` 功能开关。控制面板可选择提供商、模型与思考强度；所有新建、fork 和冷恢复的子代理通过 `agent.model.select()` 固定到该路由，模型侧委派工具接口保持不变。
- 新增 `$DSH_HOME/ck-plugin-suite/subagent-model.json` 版本 1 存储，采用临时文件 + rename 原子写、串行保存和损坏文件拒绝覆盖；保存前用 `llm.resolveCallConfig()` 预检路由。
- 新增 `/ck-suite/subagent-model` 与 `/ck-suite/subagent-model/catalog` 鉴权路由，原生 `subagent-model-selection-settings` 授权与固定路由同步，并保存/恢复启用前的授权值。
- `architecture/contract.mjs` 升到契约 v15，`shared/modules.js`、`shared/catalog.js`、根 `index.js`、patch、控制面板 Host/Client 与合并 Client 同步新增模块。
- 根包升到 0.4.0，11 个子包版本通过 `npm run version:sync` 对齐；功能总览、README 与 0.4.0 的模块计数同步。
- 新增 `plugins/subagent-model/test/store.mjs` 与 `test/wiring.mjs`，覆盖存储、路由、授权同步、并发保存、损坏保护、创建/恢复与存活子代理同步。
- 本次验证：`npm run build:client`、两个 subagent-model 定向测试、`node test/smoke.mjs`、`node test/control-api.mjs`、`node test/versions.mjs` 与完整 `npm test` 均通过。
- 本条是 `架构契约` v15 的变更记录；市场索引的 0.4.0 版本与 commit 仍需发布流程补写，未在本地工作树自动发布。

## 0.3.0 — 移除模型浏览器与模型快捷项，面板改名「插件包选项」

- 删除 `model-selector-bigger` 与 `model-quickpick` 两个子包（目录已送回收站）。功能数 12→10，可切换 11→9，Client 模块 10→8。根 `index.js` 删对应 import/FEATURE_MODULES/DEFAULTS；patch 删 `modelSelector`、`modelQuickPick` 两个 flag；`shared/modules.js` 删两条目；`shared/catalog.js` 删两条 TOUCHPOINTS 与 4 个 input 槽目录项；`dsh.client.inject` 删 `@deepseek-ai/dsh-client-ui-model-selection`（两个被删模块是唯一使用者）。
- `ck-control` 面板删除快捷项编辑器（`QUICK_PICKS` 桥、pins 文案与 CSS、editor 渲染分支、`useSyncExternalStore`）；Host/Client `CONFIG_KEY_OF` 与 DEFAULTS 各删两条。
- 面板改名：「插件包设置」→「插件包选项」（en: Plugin bundle options），「全局设置」→「全局选项」；smoke 标题断言同步。
- 合并 Client 重新生成（8 模块）；test 链删 2 个 model-quickpick 测试；control-api mock 按新清单调整。
- 契约升到 v14，本条即 `架构契约` v14 的变更记录；README、docs/DETAIL、locale、market 索引、模块结构、升级检查表、架构审计、测试基线、功能总览同步。
- 用户数据 `$DSH_HOME/ck-plugin-suite/model-quickpicks.json` 保留不删。
- market 索引版本随根包升到 0.3.0；commit 固定与 tag 在发布流程更新（功能总览 D3）。
- 后续批次已定稿：0.4.0 子代理模型指定、0.5.0 智能体记忆，见 [详细方案-子代理模型与记忆.md](详细方案-子代理模型与记忆.md)。

## 面板开关映射修复与功能总览（未发布，版本号维持 0.2.0）

- 修复 `ck-control` Host 与 Client 的 `CONFIG_KEY_OF` 缺 `skill-pack`/`mcp-pack` 映射：面板此前把两者显示为关闭，开关请求返回 400「Unknown module」。补齐两条映射，重新生成合并 Client（`npm run build:client`）。
- smoke 新增 6b2：Host/Client 两张 `CONFIG_KEY_OF` 逐模块对照契约 FEATURES 的 flag，覆盖全部可切换模块，防止再漏。
- 修正根 `package.json` description 与 `cordis.patch.yml` 注释的功能计数 10→12。
- 新增 [功能总览.md](功能总览.md) 作为功能协商与改动的基线文档：先改文档再改代码。待办 D3 记录在文档 §4：market 索引 0.2.0 仍指向 `127536e`，发布前需更新 commit 并打 tag。

## 0.2.0 — 仓库技能包与 MCP 包

把本机的技能与 MCP 服务器迁进仓库，仓库成为两者的唯一来源。

- 新增 `skill-pack`：用 `ctx.skills.registerProvider` 把仓库 `skills/` 注册成一个 `bundled` 来源，rank 600（等同 `BUNDLED_SKILL_RANK`），不写 `$DSH_HOME`、不注册 Web 路由。`skill-source.js` 负责 frontmatter 解析与一级扫描；`pool/` 因嵌套不被注册。
- 新增 `mcp-pack`：读 `mcp/servers.json`，逐条 `ctx.mcpManager.register()`；profile 已配置的同名服务器跳过并告警，不覆盖。`mcp/servers.local.json` 作为本机覆盖，已加入 `.gitignore`。
- 内容迁移：`~/.dsh/skills` 的 30 个目录技能与 `semantic-scholar.md` 进入 `skills/`；`~/.dsh/research-plugins-pool` 的 329 个叶子技能进入 `skills/pool/`。30 个分组技能里的 329 条绝对路径链接改写为 `../pool/<leaf>/SKILL.md`，`~/.dsh/skills` 已清空。
- `skills-manager` 的 `writable` 从「来源不是 bundled」改为对指令文件做 `fs.access(W_OK)` 探测：仓库技能可开关可打开，app.asar 内置技能与虚拟技能仍只读。
- 新增 `scripts/import-skills.mjs`（可重跑的导入）与 `scripts/check-skills.mjs`（frontmatter、名字唯一性、池链接、绝对路径）；新增 `npm run skills:import` 与 `npm run skills:check`，并把 `skill-pack`、`mcp-pack` 的测试与技能校验接进 `npm test`。
- 功能数 10→12，可切换 9→11，子包 10→12。契约升到 v13，本条即 `架构契约` v13 的变更记录；`shared/catalog.js` 增加 `skills` / `mcpManager` 的 `SERVICE_METHODS`、两条 `TOUCHPOINTS`，`PRIVATE_SEAMS` 记 `BUNDLED_SKILL_RANK` 600。
- profile 的 `mcp-manager.servers` 删除已迁进目录的 `github`、`tavily`、`semantic-scholar`、`arxiv` 四条；`context7`、`doubao-search`、`openalex` 保留在 profile。

## 模型快捷项（未发布，版本号维持 0.1.0）

新增 `model-quickpick` 子包：新对话输入框上方一排「模型 + 思考强度」固定按钮，组合在侧栏面板里编辑。

- Client 注册 `conversation.input.dock`（`order: 10`）。只有 `SessionSnapshot.blank` 为真时渲染；点击调用 `modelDirectories.directoryFor(sessionId).select()`，与输入框的模型座位共用同一份会话目录，两处显示同步。
- Host 新增 `GET/POST /dsh-model-quickpick`。sidecar 在 `$DSH_HOME/ck-plugin-suite/model-quickpicks.json`：临时文件 + rename 原子写、写入串行、revision 冲突返回 409、损坏文件拒绝覆盖；上限 6 项，同一 provider/model/effort 组合去重。
- `ck-control` 面板新增「模型快捷项」编辑器（模块行下的嵌套块）：选模型、选强度、上移下移、删除、保存与撤销。数据经 `window.__CK_MODEL_QUICKPICKS__` 桥读写，两个 Client 模块互不 import；`shared/modules.js` 用 `editor: 'model-quickpicks'` 声明，`ck-control/index.js` 透传 `editor` 并把 `model-quickpick` 映射到配置键 `modelQuickPick`。
- 新功能开关 `modelQuickPick` 进 patch、根 `index.js` 与合并 factory 的默认值。功能数 9→10、可切换开关 9、子包 10、Client 模块 9→10。
- 契约升到 v12，本条即 `架构契约` v12 的变更记录；`shared/catalog.js` 增加 `conversation.input.dock` 与 TOUCHPOINTS 条目；README、docs/DETAIL、locale、market 索引、模块结构、升级检查表、测试基线同步。
- 新增 `plugins/model-quickpick/test/store.mjs`，并接进 `npm test`。

## 上下文洞察（未发布，版本号维持 0.1.0）

把 `opening-injections` 从「开局注入」扩展为会话级上下文面板。

- 新增 `context.js`：按步骤折叠 `request/header`、`request/context`、`assistant/message.usage`、`agent/inbox/spliced`、`tool/call`、`tool/result`、`compaction/*`，输出系统提示词、工具 schema、历史消息、工具结果、注入、压缩摘要和附件的分类权重。
- 实际 prompt token 取 `inputTokens + cacheReadTokens + cacheWriteTokens`，缺失时用 `totalTokens - outputTokens`；分类权重按实际值归一化，差值记入「未归因」，缺 usage 时标「估算」。
- 新增 `GET /dsh-opening-injections/context?session=...&view=summary|step&seq=...`；`/inspect` 保持向后兼容。摘要上限 200 步，单步明细上限 120 条，预览 500 字符。
- Client 改为「概览 / 时间线 / 明细」三标签：概览保留开局注入并加上下文统计；时间线是堆叠柱与压缩/模型标记；明细按步骤展开分类与条目。
- 契约升到 v11，本条即 `架构契约` v11 的变更记录；`shared/catalog.js` 增加 `request/context`、`tool/call`、`tool/result`、`agent/inbox/spliced`、`compaction/*`、`model/selection` 与对应字段；升级检查表、README、模块结构同步。
- 新增 `plugins/opening-injections/test/context.mjs` 与 `npm run test:context`。

## 删除 7 个功能（未发布，版本号维持 0.1.0）

按需求移除 `local-cli-bridge`、`ollama-local`、`session-subagent-models`、`model-atlas`、`svg-figure`、`reasoning-effort`、`prompt-enhancer` 七个子包。

- 功能数 16→9，可切换 15→8，Client 模块 13→9。根 `index.js` 删除 7 个 import、`FEATURE_MODULES` 条目和默认值；`cordis.patch.yml` 从 16 个 flag 减到 9 个，并删除 `ollama:` provider 配置整块。
- `ck-control` 面板删除「全局子代理模型路由」区块、模型列表状态、相关中英文案与 CSS；`shared/modules.js`、`shared/catalog.js` 的 TOUCHPOINTS / SLOTS / EVENT_TYPES / SERVICE_METHODS、`architecture/contract.mjs` 的 FEATURES / SUBPACKAGES / LEGACY_PACKAGE_NAMES 同步收缩。
- 合并 Client 用剩余 9 个模块重新生成；合并 factory 的 inject 去掉 `commandUi`、`sessions`、`uiWorkspace`，`dsh.client.inject` 去掉 `@deepseek-ai/dsh-client-ui-commands` 与 `@deepseek-ai/dsh-client-ui-tool`。
- 测试删除 `test/bridge-guard.mjs`、`test/subagent-gate.mjs` 与 7 个已删子包内的测试；smoke、control-api、lifecycle、credentials、ck-control 提醒测试按新清单调整。审计删除 patch 的 ollama 断言；`architecture/baseline.json` 从 15 条降到 11 条。
- 架构契约升到 v10，本条即 `架构契约` v10 的变更记录；README、docs/DETAIL、locale、market 索引与开发文档的计数和敏感面同步。
- 仓库清理：删除 `备份/`、`.tmp/`、历史调研与迁移文档，以及各子包遗留的 `cordis.patch.yml`；合并 Client 生成器迁到 `scripts/merge-clients.mjs`（`npm run build:client`）。
