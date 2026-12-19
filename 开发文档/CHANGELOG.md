# 变更记录

## 0.8.0 — 正确性、记忆作用域、交接与更新撤回改造（2026-12-19，架构契约升到 v33）

- **基础设施**：新增运行时依赖 `proper-lockfile`（`shared/file-store.js`：跨进程锁、指纹冲突检测、随机临时名原子写）与 `yaml`；开发依赖 `@playwright/test` 与 `package-lock.json`。新增根测试 `test/file-store.mjs`、Token 状态/路由/宿主/客户端测试、技能覆盖/API/客户端测试、记忆迁移/作用域/锁测试，均纳入 `npm test`；`audit:strict` 从 1 error/3 warnings 清到 0/0，`architecture/baseline.json` 清空。
- **智能体记忆**：权威存储改 `$DSH_HOME/ck-plugin-suite/memory.json` v1（revision、`.bak`、跨进程锁、外部编辑冲突 409、损坏不注入不覆盖、`restore-backup`）；旧 `AGENTS.md` 受管块首次激活备份后迁入并只删除块内字节，支持中断重入、回滚后再升级合并及 `scripts/export-legacy-memory.mjs` 导出。注入改为对合规 Agent 作用域注册 `systemPrompt.section`（name `agent-memory:long-term`、order 100、`interpolate:false`、replacement/retirement、`ctx.agents.list()`+`agent/created`、卸载释放）；wisher 无正文无工具，子代理不自动注入仅 list，普通主/研究员/写作/side 可注入。关闭/卸载立即停止新回合注入并保留记录；独立 32 KiB 段落上限替代旧 AGENTS 64KB 预算。ck-control 记忆面板改用新 API/字段，显示独立预算、范围、冲突与备份恢复。
- **技能**：`skills-manager` 用 YAML Document AST 替换两个独立 invocation 标量并写前校验，处理空值、注释、CRLF、嵌套同名，拒绝重复顶层键/锚点/flow 等歧义；普通技能按真实路径加锁，随包 `ck-pack` 技能只写 `skill-overrides.json` 并由 `skill-pack` 合并（稳定路径哈希、首次播种、缓存失效事件）。GET 支持全局/当前工作区范围与同名遮蔽，`setInvocation` 返回注册表真值且不乐观翻转；只读徽标由 Host `readOnly` 驱动，不再把 `bundled` 当只读。
- **命令行与提示音**：`dsh-tui` open 显式布尔 takeover，Host 缺省 false；交互打开显式接管，`exec` 默认不抢占用会话，按 requestId/rpcId 绑定自己的回合并只输出该回合内容，识别 inbox 取消/移除/阻断，可选 `--timeout`。交互终端 pending barrier 后首条提示恰好发送一次；桌面 UI stream 增加 3 秒重连宽限。`turn-chime` 改订阅 `api-session/activity` 并按 Session 去抖，仍以 durable turn/end 判定且不重复提示，清除最后一条 DATA-01 警告。
- **Token 与上下文**：Token 缓存 v12，保存映射指纹，旧版/指纹变化丢弃会话桶重扫；仅标签变化不重扫；显式 rebuild/retry、`failed/partial` 扫描状态、有界退避、`cacheWriteTokens`/请求数裁剪、保存不误写成功 updatedAt；请求来源从 `request/header`/model selection 追踪，失败 attempt 继承归因，未归因计数单列；Host 用 `sessionProjections.onEventChanged`，Client 用鉴权 SSE `/dsh-token-usage/events`，删除 polling 与状态订阅。上下文报告返回 last-seq `revision`，前后端移除整份报告永久缓存，刷新/重开重取增长数据；工具字符改按完整 schema 序列化。
- **远程中转**：请求状态机纳入 inbox `claimed/spliced`（取消/clear/pre-step blocked 终态）；新增请求台账 `remote-relay-requests.json`（投递前落盘、200 条/24 小时、元数据）与 feed `remote-relay-feed.json`（id/epoch/cursor/reset/gap），激活按日志对账并幂等补通知，CLI/UI 握手携带旧 epoch/cursor，游标过旧明确提示丢失区间并重放保留事件。保留回环 token/独立三工具边界。
- **会话交接与导出**：`session-summary` 读取 `readSurface`、默认排除继承前缀并过滤当前可见事件；支持 `includeInherited` 明确标注，新增 `filesSource` 与 `changes`，Markdown 说明文件清单限制；新增 delete/clearAll、30 天/200 摘要与 30 天/100 交接快照保留，最新文件外另存时间戳快照。`session-export` 头部菜单新增复制交接摘要与保存交接文件（session-summary 禁用时不可用），长图列表保留嵌套层级、marker 类型、起始编号和分隔符。
- **更新撤回/回滚**：索引 `versions` 只含活跃可安装历史，撤回项移入 `yanked`（来源/时间/原因/替代版本），旧客户端只读 versions 不会选中；新面板展示当前已安装被撤回及上一可用版本（本地 history + 索引活跃历史）。新增 `update-state.json` 保存提醒/history/pendingUpdate 并在激活对账，移除模块级 `PERSISTED_HERE` 与 config 提醒写入（消除 LIFE-01）。正常升级仍走 `pluginManager.updateBundle`；普通回滚提供退出 DSH 后运行的 `dsh plugin --profile <profile> add <旧 pinned spec>`，目标低于 0.8.0 且存在记忆时先提示运行导出脚本。`verify-release.mjs` 校验 active/yanked 全部条目互斥与 tag/commit/包版本一致。
- **发布状态**：根包与 15 个子包升至 `0.8.0`，推荐 DSH 仍 `0.3.0-rc.4`。发布提交 T 上打 `v0.8.0`，后续只更新市场元数据的提交 M 在 `market/index.json` 追加 `0.8.0` 活跃历史并保留 `0.7.1`；T 本身保留发布前的 `0.7.1` 索引。
- **独立复核收口**：修正摘要把真实 `readSurface`（只含消息节点）直接用于过滤 `tool/call`/`workspace/changes` 导致真实会话交接丢失工具与文件的问题——现在保留有可见 tool/result 的调用及其可见回合的 change marker，并补真实 surface 形状回归。`exec` 的 opening snapshot 记录改为逐条送入请求跟踪器，晚到快照已含完整回合时立即成功而不是挂起或误报排队超时。回滚面板把“记忆导出命令”和“回滚命令”拆成两个独立复制按钮，文案明确必须先确认导出成功，不再换行拼成两行连续命令。远程中转只在确认目标缺失时把恢复请求终结为 `unknown`，瞬态 I/O 读取错误保留 pending；已送达的 `notifiedCli` 即使 completion 被 feed 窗口淘汰后重启也不重新发号。真实 DSH Host parity（5 个确定性 fixture，含失败 attempt、继承 fork、cacheOnly）与真实 Chrome 控制面板/记忆编辑器独立冒烟均通过。
- **最终验证**：`npm test` 全通过（smoke `18 rows, 15 subpackages, 149 JS files checked`，`ARCH — 0 errors, 0 warnings, 0 waived (contract v33)`）；`audit:strict` 0/0/0；`verify:pack` 615 files；`verify:profile`、`verify:runtime`、`verify:browser`、`verify:parity`（真实 Host 5/5 MATCH）均通过；`verify:release` 在 T 上按设计提示当前 0.8.0 尚未写入发布索引、在 M 后通过；`git diff --check` 无空白错误。开发依赖锁文件 `package-lock.json`、根测试链和 CI 已同步。

## 0.7.1 — 修复提醒配置重载后一键更新失效（2026-12-18，架构契约保持 v32）

- `ck-control` 自动/手动更新检查始终把最新可用 `latest` 候选写入当前实例状态；`remindedVersions` 只抑制重复的配置写入，不再让已提醒版本在重载后变成“没有可用的已提醒更新”。修复 `0.6.1` 与 `0.7.0` 共有的更新路径缺陷：写提醒记录触发 `ck-plugin-suite` 重载，新实例因版本已在提醒集合中清空 `state.latest`，旧页面的一键更新随后在调用 `pluginManager.updateBundle` 前被拒绝。保留 `PERSISTED_HERE` 作为同一进程内跨重载幂等保护；JSON 索引错误、来源/可更新校验、固定 commit spec、失败恢复和更新成功后清空候选的既有行为不变。
- 回归：`test/auto-update.mjs` 验证已提醒候选在新激活中仍显示、无需手动检查即可 `apply`，且不重复写提醒；`plugins/ck-control/test/reminder-persistence.mjs` 验证持久 `remindedVersions` 场景下新实例显示候选并成功更新。根包与 15 个子包同步为 `0.7.1`；`market/index.json` 在发布提交 T 内继续保留已发布的 `0.7.0`（`637b754…`），由后续元数据提交 M 写入 `0.7.1` 与新的发布提交 SHA。

## 0.7.0 — 未发布 0.6.2 开发稿并入、0.3.0-rc.4 基线与审计修复（2026-12-17～18，架构契约升到 v32）

- 版本与推荐基线：根包和 15 个子包统一为 `0.7.0`；`shared/catalog.js` 的 `RECOMMENDED_DSH_VERSION`（兼容别名 `DSH_VERSION_AT_CREATION`）改为 `0.3.0-rc.4`。发布前 `market/index.json` 继续保存已正式发布的 `0.6.1` 条目（`v0.6.1` tag、`b7e79a01…`、rc3），不得把旧提交伪装成 0.7.0；发布提交 T 打 `v0.7.0` 后由后续元数据提交 M 写入 0.7.0 的 `recommendedDsh`/兼容 `engines.dsh`、时间戳和 T 的完整 SHA。版本对应仍是推荐提示，不重新增加硬安装门禁。`dsh-tui --version` 改为读取根包版本，删除 `plugins/terminal-cli/options.js` 的第二份版本常量；`test/cli.mjs` 断言与该版本一致。README、功能总览、升级检查表、测试基线同步当前版本与推荐版本，历史发布记录保持原文。
- `terminal-cli` 修复：`modelController.catalog()` 按 DSH `0.3.0-rc.4` 实际 `groups[].id`/`models[].id`/`reasoning.efforts` 规范为 `{ provider, model, name, reasoningEfforts }`，`/model`、`-m`、目录显示和推理强度全部消费该 DTO；`/v1/catalog` 规范权限预设的 `value`（提交键）与 `name`（显示），`/permissions` 列表与 Host 校验统一。结构化提问保存完整 `questions`，回答按题号一一对应校验，非法回答不结束待决状态。可选服务查询只经 `ctx.get`，不再回退到可能触发 Cordis `cannot get property ... without inject` 的 `ctx[name]`；未挂载 `connectors`/`worktrees` 时返回不可用或警告。
- `shared/http.js` 修复：`readJsonBody` 以 Buffer 累计字节并在结束时一次 UTF-8 解码，修复多字节字符跨块损坏；超限停止收集并安全排空，保留可写响应返回 413 JSON（`Connection: close`），不再先 `req.destroy()` 造成客户端 socket 中断；`acceptsJson` 只接受精确 `application/json` 媒体类型（允许参数）。新增 `sendRequestBodyFailure` 统一请求体错误响应，各路由改用该 helper。新增 `test/http.mjs`（真实 `node:http` 跨块中文/表情、精确上限、超限大请求与 413 JSON、媒体类型）。
- `session-export` 修复：回合结束原因显式映射——`completed` 才完成并计耗时，`aborted`/`interrupted`/`forked` 为已停止，`error`/`blocked`/`max-tokens`/未知为失败；无文字的失败/停止回合仍保留状态。导出视图改为有序 `messages`，Markdown 与 Canvas 按 durable 顺序输出（角色变化才另起标题），连续同角色段合并；改动文件块始终位于回合末尾。补状态与 U1/A1/U2/A2 顺序回归。
- `remote-relay` 与 `agent-bus` 修复：`relay_wait_session` 不再每 400ms 重读整份日志，先读一次后由 `session/event` 的完成检查唤醒或在超时时结束；超时/取消回收等待者。内存待办上限覆盖活跃请求，满 200 条时清理最旧已完成记录，无可清理则 `pending-limit` 拒绝新投递。`dsh-remote` 的 `/status` 显示刷新后的会话信息。`agent-bus` 的 stdin `-` 按字节上限流式读取并立即报 `MESSAGE_TOO_LONG`；包装清理用 `try/finally` 保证删除失败时仍恢复 PATH。补对应测试。
- 门禁：`.github/workflows/ci.yml` 删除已删除的 `build:client` 与根 `client.js` diff 步骤，Node 对齐 24.x；`audit/run.mjs` 的 LIFE-01 增加模块级无参 `new Map/Set/WeakMap/WeakSet`（`token-usage/scan.js` 的 `viewCache` 移入投影实例；`ck-control/index.js` 的 `PERSISTED_HERE` 保留跨重载提醒去重并加入具理由与期限的基线豁免），LIFE-02 禁止对 `ctx` 使用方括号动态访问。架构契约从 v30 升到 v31；新增 `scripts/verify-runtime.mjs`（npm `verify:runtime`，在临时 `DSH_HOME` 真正启动 Web Host 探针）与 `scripts/verify-release.mjs`（npm `verify:release`，发布后核对市场 commit、tag 与包内版本一致）。
- 0.7.0 最终验证：`npm test` 通过（smoke `18 rows, 15 subpackages, 120 JS files checked`；`test/client-packages.mjs` 为 11 个独立 Client 包；架构 `0 errors, 0 warnings, 4 waived (contract v31)`）；`npm run verify:pack` 为 584 个文件；`npm run verify:profile` 通过（15 个功能/面板组件行加 `researcher`、`writer`、`wisher`）；`npm run verify:runtime` 通过（真实 DSH `0.3.0-rc.4` 临时 `DSH_HOME`：18 行组件与三预设激活、11 个独立 Client 包、控制面板无失败、两条回环 token 状态与 DSH 会话 cookie 下的 `/ck-suite/modules` 应答均通过，未调用模型）；`npm run audit:strict` 为 1 errors、3 warnings、0 waived（即已豁免的 LIFE-01 与 3 条 DATA-01，退出码 1，发布前人工确认）；`git diff --check` 通过。未验证：真实模型回答、桌面浏览器 UI 点击与系统剪贴板权限。
- 第二轮只读审计整改（2026-12-18，架构契约 v32）：补齐有界权限与生命周期语义。`agent-memory` 新增按 Agent 的执行边界：wisher 既隐藏也拒绝 `memory`，子代理仅允许只读 `list`，写动作只允许正常主 Agent；`tools.guard` 与工具入口双重拒绝，无法确认 Agent 身份时失败关闭。`session-export` 只导出当前 surface 仍可见的消息，已被 replace/shadow 的内容不进入文档。`terminal-cli` 把所有委托给桌面回答链路的未决审批/提问计入 pending，并用 generation 与在途操作集合阻止接管后继续写入。`ps-inventory` 的强制刷新发送 JSON POST；`turn-chime` 对已有旧记录的会话继续等待新 durable 记录，并把 `forked` 归入停止/失败文案；`token-usage` 的审计复核改用完整事件；`remote-relay` 排除 `origin: 'side'` 旁支会话，CLI 输出统一净化终端控制序列；异步卸载回调返回可等待的 Promise。同步修正组件化前遗留的开关名、Client 计数与敏感面契约，补对应定向测试。
- 第二轮验证（2026-12-18）：`npm test` 通过（smoke `18 rows, 15 subpackages, 123 JS files checked`，新增 ps-inventory 与 token-usage 审计回归，架构 `0 errors, 0 warnings, 4 waived (contract v32)`）；`npm run audit` 通过；`npm run audit:strict` 保持既有 1 error、3 warnings，退出码 1；`npm run verify:pack` 通过（587 files）；`npm run verify:profile` 与 `npm run verify:runtime` 在临时 DSH 0.3.0-rc.4 scratch 环境通过；`git diff --check` 无空白错误。发布提交 T 内 `market/index.json` 保留最近正式发布的 0.6.1 真实元数据，发布元数据提交 M 才把 0.7.0 与 T 的完整 SHA 写入索引；T 内直接运行 `npm run verify:release` 会报告当前 0.7.0 尚未进入索引，M 后应通过且旧提交不再被伪装成 0.7.0。

### 未发布的 0.6.2 开发稿（并入 0.7.0）

- 新增默认开启、可切换的 `plugins/btw`（包名 `@local/btw`，Loader 行 `btw`，第 11 个有界面的子包）：在已开始的普通主对话注册 `/btw [question]` 斜杠命令。Host `index.js` 硬性注入 `commands`、`sessionController`，通过可选 `ctx.inject(['sidechat'])` 捕获宿主可能提供的 `sidechat`：可用时调用 `ctx.sidechat.fork({ sessionId })` 从来源最新已存事件（含运行中回合）续接 `origin: 'side'` 旁支，由 DSH 处理并发标题编号、继承队列取消、工作区加入与来源 `sideConversations` 记录；标准 Web profile 未挂载该服务时回退到 `ctx.sessionController.fork({ sessionId, origin: 'side' })` 从最近已完成回合续接，可选服务稍后可用会自动切回。提供问题时经 `ctx.sessionController.prompt` 以 `mode: 'queue'` 的普通文本用户提示投递到旁支，省略问题时只创建并打开空白旁支。`/btw` 不声明附件；来源尚未开始回合、为旁支或子代理时返回错误；旁支创建成功但问题投递失败时保留错误结果并仍携带旁支 ID。
- `btw` 的 Host 命令结果以 `Side conversation <id> opened.` 固定前缀返回新旁支 Session ID（问题未接受时追加原因）。Client `client.js` 监听执行标签本地的 `command/executed` 事件，仅对 `btw` 结果解析 ID，并调用 `ctx.sidebarRight.openResource('dsh-resource://subagentchat/session/<encoded-id>', { kind: 'subagentchat', preferNewPane: true })`，复用官方 `ui-subagent` 的根会话右侧栏聊天渲染；其他标签不抢焦点。主对话模型历史不追加旁支问答，只在来源日志保留 DSH 标准 `command/run` 与 `command/done`。关闭 `btw` Loader 行同时注销 Host 命令与 Client 监听。
- 新增 `plugins/btw/{index.js,client.js,package.json,locale/{zh,en}.json,icon.svg,README.md}` 与 `test/{host,client}.mjs`；`architecture/contract.mjs` 的 `SUBPACKAGES` 新增 `btw`（`client: true`, `togglable: true`），契约从 v29 升到 v30；`cordis.patch.yml`、`shared/modules.js`、`shared/catalog.js`（`commands.register`、可选 `sidechat.fork`、回退 `sessionController.fork` 与 TOUCHPOINTS）、根描述与根 locale、市场索引文案、`test/lifecycle.mjs` 假 `commands`/`sidechat` 服务、`test/client-packages.mjs` 预期 Client 数（10→11）、README、功能总览 §2.16、模块结构、升级检查表、测试基线与 `package.json` 测试入口同步；根包与 15 个子包仍为 **0.7.0**，不提交、不推送、不发布。
- `/btw` 验证（2026-12-18）：`npm test` 通过（smoke `18 rows, 15 subpackages, 117 JS files checked`；`test/client-packages.mjs` 为 11 个独立 Client 包；架构 `0 errors, 0 warnings, 3 waived (contract v30)`）；`npm run verify:pack` 为 581 个文件；`npm run verify:profile` 通过（15 个功能/面板组件行加 `researcher`、`writer`、`wisher`）；`git diff --check` 退出码 0。隔离 scratch Web Host（临时 `DSH_HOME`）实测：无 `sidechat` 服务时 `btw` 行正常激活，`commands.list` 返回 `btw` 描述符（`input.hint = [question]`）且 `clientModules.graph` 含 `@local/btw`；空会话执行返回无已完成回合错误；先产生一个已完成回合后再执行 `/btw Explain what happened here` 返回成功标记，生成的子会话 `origin: side`、`parentSession` 指向来源并继承 cwd/preset，日志包含继承历史与投递的问题；附加一次性 `sidechat` provider 探针确认可选主路径收到 `fork({ sessionId })` 并被优先调用。用系统 Chrome headless 对真实 Web UI 执行 `/btw Explain why this failed`：主对话显示命令及 `Side conversation <id> opened.`，右侧 Sidebar 打开子会话标签并展示继承历史与问题，无控制台异常；scratch profile 未配置模型凭据，回答回合以 `MISSING_CREDENTIAL` 结束，真实模型回答与真实桌面 profile 未测。
- 独立只读审计返修（2026-12-18）：市场索引中英文描述原仍写 `13 independent components (12 independently switchable)` / `13 项独立组件（12 项可独立开关）`并漏列会话导出，现改为 `14 DSH features (13 independently switchable)` / `14 项 DSH 功能（13 项可独立开关）`并补上导出会话；`test/versions.mjs` 原先只匹配“N 个”，现改为按契约核对市场描述、locale 与根包描述中的功能数、可开关数与预设数（覆盖中英文实际措辞，并支持 `项/个/features/components/independent components/Agent presets`），旧 13/12 文案会被测试拦截。同步修正测试基线模块数 11→13 与本文旧子包数 13→14；`writer` 的标准继承说明改为以已安装 0.3.0-rc.4 的逐行比对为当前证据；`test/writer-preset.mjs` 把技能挂载与配置检查锚定到 writer/各插件块，并检查技能正文低于 8192 字符裁剪阈值；`verify-profile` 在 `preset-writer` 行块内核对 writer 技能目录及保留的内置技能目录；`writer-guide` 中英文参考补充“示例数字仅示形态”，诊断格式统一为“位置｜原文｜问题｜改法”。修复后复验：`npm test` 通过（smoke `17 rows, 14 subpackages, 113 JS files checked`；架构 `0 errors, 0 warnings, 3 waived (contract v29)`）；`npm run verify:pack` 为 572 个文件；`npm run verify:profile` 通过（14 个功能/面板组件行加 `researcher`、`writer`、`wisher`，并校验 writer 行块内的技能目录与内置目录）；`git diff --check` 退出码 0；另将 writer 与已安装 `0.3.0-rc.4` 的 standard 归一化逐行比对一致，隔离 Host 探针确认 writer 无 `broken` 且与 standard 的 30 条组合行完全一致。
- 新增 `plugins/session-export`（`@local/session-export`，Loader 行 `session-export`，默认开启、可切换，第 10 个有界面的子包）：在 `conversation.session.header.utilities` 最左侧（order -20，现有第一个 utility `session-panel` 为 -10）注册「导出会话」按钮，点击后在 `shell.overlay` 打开含「导出会话正文为Markdown」「导出会话正文为长图片」两项的菜单；选择后按同一结构化文档把结果写入剪贴板——Markdown 为 `text/plain`，长图为 `image/png`。Host 路由 `GET /ck-suite/session-export?session=<id>` 经 `sessionQuery.readSession` 读取完整逻辑日志，只提取直接人类 `user/message`、`assistant/message` 的 text 块、回合状态/耗时（已完成/已停止/处理失败/进行中，最短 1 秒）及最新 `workspace/changes` 序号；排除 reasoning、tool-call、tool/result、context 注入、system/developer、请求头与运行时事件。浏览器按该序号调用官方鉴权 `api/changes.summary` 获取已编辑文件的增删行/二进制/过大标记，读取失败时省略文件块；导出列出全部文件，不受 UI 默认 4 行折叠限制。
- 长图由 Canvas 2D 按同一视图直接排版（标题、元信息、用户消息、状态行、Markdown 标题/列表/代码块/表格/引用、改动文件卡片；浅色文档样式），不使用 DOM 截图、SVG 栅格化或第三方库；按 2x/1.5x/1x 选择画布倍率（单边 30000px、面积 1.6 亿像素上限），过大返回明确错误并建议改用 Markdown。剪贴板在支持 `ClipboardItem` 时用延迟写入保留用户手势，失败回退已解析 Blob/`writeText`；同一时刻只运行一次导出，停止插件时 `AbortController` 中止读取并屏蔽迟到结果。无会话/blank Session 不显示按钮；插件停用后按钮、菜单、提示与路由一并卸载。
- `architecture/contract.mjs` 的 `SUBPACKAGES` 新增 `session-export`（client: true, togglable: true），契约版本从 v28 升到 v29；`cordis.patch.yml`、`shared/catalog.js`（含 `workspace/changes` 与 `session/title` 事件名）、`shared/modules.js`、README、根 locale、功能总览 §2.9.1、模块结构、升级检查表、测试基线同步。新增 `plugins/session-export/{index,extract,client}.js`、清单、locale、图标、README 与三份测试 `test/{extract,route,client}.mjs`，接入 `npm test` 与 `npm run test:session-export`。本版根包与全部 14 个子包版本保持 **0.7.0**（与并行改动统一），不提交、不推送、不发布。
- 新增随 bundle 安装的“许愿者”Agent 预设（Loader 行 `preset-wisher`，`id: wisher`，`order: 8`）：协助用户把模糊、矛盾或过大的任务想法谈成清晰、可实现、可验收的愿望，并产出可直接交给执行 Agent 的《愿望单》。它只做目标澄清，不实施任务；规则要求先理解再提问，只问会改变结果的问题，帮助用户看清取舍而不替用户决定，区分结果与实现方式、假设与待确认事实，并覆盖非软件任务。愿望单写清愿望、背景与对象、完成时的样子、验收、约束与红线、这次不做、交给执行 Agent 决定、冲突优先级、假设与未知项；只有用户明确确认当前草案后才称为定稿，输出可直接复制到执行模式新会话的 Markdown。
- 许愿者的工具组合为显式只读白名单：`persona`、`agent-instructions`、`time-context`、`tool-fs`（仅 `read`/`readImage`，关闭 `write`/`edit`/`applyPatch`）、`tool-fs-search`、`tool-ask-user` 与 `compaction-basic`/`command-compact`。不包含终端、后台任务、文件写入、网页、待办、文档、`present`、技能、子代理、目标、计划模式、定时任务、工作流、插件或 Cordis 管理、工具结果裁剪及记忆插件；Host 注入的 `memory` 等全局工具由 persona 禁止调用，不误称为已注销。不设专属技能或 `presets/wisher` 目录，完整规则常驻 persona。
- 同一未发布版本并入“文档写作”Agent 预设（Loader 行 `preset-writer`，`id: writer`，`order: 7`）：完整保留 `standard` 的 33 条标准插件条目、配置条件与平台开关，只替换写作 persona，并在保留官方内置技能目录后追加 `presets/writer/skills`；新增 `writer-guide` 与中英文 references，按文体约束起草、改写与审阅，保留事实、引用、限定条件和结论强度。它不改变默认预设、不新增子包、路由、存储或依赖。
- `architecture/contract.mjs` 的 `PRESETS` 登记 `writer` 与 `wisher`，契约版本从 v26 经 v27 升到 v28；`skillName`/`skillFile` 改为可选以支持无技能预设，`writer` 另外声明 `inherits` 与 `referencesDir`。`shared/catalog.js` 的 `TOUCHPOINTS`、`test/smoke.mjs`、`audit/run.mjs`、`scripts/verify-pack.mjs`、`scripts/verify-profile.mjs`、README、功能总览、模块结构、升级检查表与测试基线同步；新增 `test/writer-preset.mjs` 与 `test/wisher-preset.mjs` 并接入 `npm test`。writer/wisher 合入时总行数为 16 条顶层 Loader 行（12 条可开关功能行 + 控制面板行 + 3 条预设行）、功能与子包 13 个；随后新增 `session-export` 使契约版本升到 v29，当前为 17 条顶层 Loader 行（13 条可开关功能行 + 控制面板行 + 3 条预设行）、14 个功能与子包，根包与全部子包版本保持 **0.7.0**。
- 新增默认开启、可切换的 `plugins/terminal-cli`（`terminal-cli` 行）：提供 `dsh-tui` 交互终端与 `dsh-tui exec`，附着正在运行的桌面 Host，共享会话、模型、凭据、权限预设、MCP、技能与 `AGENTS.md`，不启动第二套 DSH 或自有会话库。支持恢复/分叉/改名/取消/排队/插队、模型与推理强度、DSH 权限与审批、审批回答、结构化提问和计划审核、图片附件、`--add-dir`、`--worktree`、原生斜杠命令、`/diff`、`/review`、`/init`、经官方 Connectors 服务增删启停无凭据 MCP 服务器，以及 exec JSON/stdin/输出文件。
- 新增 Host 内存会话独占协调器：终端与桌面端任一方显式打开会话即取得控制，另一方通过实时推送立即禁用；等待者在释放/断线后按序自动恢复，多个桌面标签作为同一控制面。未决审批/提问阻止显式抢占式移交，决定结束后自动切换；终端断线时其未决交互按取消失败关闭，不自动授权，不取消在途回合。桌面独立 Client 模块通过鉴权 `/ck-suite/terminal-cli/{stream,lease,takeover}` 参与占用，以 `conversation.composer` 链 priority -100 替换原生输入/审批区，并在标题与侧栏显示占用标签；CLI 回环桥仍只使用每次激活的 256 位 token，浏览器不接触 token。
- 新增 `host.js`、`leases.js`、`cli-lib.js`、`cli.mjs`、`tui.js`、`options.js`、`render.js` 与桌面 `client.js`，仅用 Node 内置模块；生成 `dsh-tui.cmd`/`dsh-tui` 启动器与用户私有端点，禁用时关闭桥、取消终端交互、删除端点。工具/模型输出渲染前清除 ANSI/OSC/控制字符；提示按固定 requestId 与持久 `user/message.source.rpcId` 去重；无人值守 exec 拒绝审批并取消提问，失去控制权以退出码 4 结束且不取消回合。
- 新增 5 份测试（`npm run test:terminal-cli`）：`leases.mjs` 覆盖抢占、多个桌面标签、未决屏障、释放、断线与 TTL；`options-render.mjs` 覆盖参数和净化渲染；`client.mjs` 覆盖实时订阅与链槽位替换/恢复；`host.mjs` 覆盖桥鉴权、共享服务、审批路由、失败关闭与清理；`cli.mjs` 以真实子进程覆盖 --sessions、交互改名/退出、exec JSON/stdin 及被桌面抢占退出 4。架构契约升到 v26：`SUBPACKAGES` 新增 `terminal-cli`（共 13 个功能、12 个可切换、9 个 Client 子包、14 条 Loader 行），`shared/catalog.js`、`shared/modules.js`、README、功能总览、模块结构、升级检查表、测试基线与打包清单同步。
- 本版并入此前未发布的独立组件化改造：bundle 从“一个根入口加两条 Loader 行”改为每功能独立 Loader 行，删除根 `index.js`、根合并 `client.js`、`scripts/merge-clients.mjs`；DSH Client Loader 按启用行加载各自的 `@local/*` 包。`ck-control` 通过 `pluginManager.listPlugins()`/`setPluginEnabled()` 读写逐行状态，不再使用旧 config 布尔键。各子包补齐清单、中英文 locale、图标与独立 Client 声明。
- 本版同时并入并保留 `agent-bus`：Host-only 组件通过 `ctx.effect` 管理 `~/.agent-bus/bin` 命令包装与进程 PATH，独立 CLI 提供单条等待广播、回信、简明/完整帮助、自动启动本地 broker、有界环形缓冲与 `AGENT_BUS_HOME`。根包与全部 14 个子包统一为 **0.7.0**；发布前市场索引继续保留已发布的 0.6.1 完整条目，待正式发布提交 T、tag 与元数据提交 M 后整体更新，不执行提交、推送、打标签或发布。
- session-export 合入门禁（2026-12-18）：`npm test` 通过（smoke `17 rows, 14 subpackages, 113 JS files checked`，session-export 提取/路由/Client 三份测试通过，`test/client-packages.mjs` 为 10 个独立 Client 包，架构 `0 errors, 0 warnings, 3 waived (contract v29)`）；`npm run verify:pack` 为 572 个文件；`npm run verify:profile` 输出 `OK — scratch Web profile installs the bundle; composed config carries 14 component rows plus researcher, writer, wisher`（退出码 0，隔离临时 `DSH_HOME`）；`git diff --check` 退出码 0（仅既有换行符提示）。另以系统 Chrome 在同源 HTTP 页面真实执行 Canvas 长图渲染：样例输出 1600×2260 PNG（206035 字节）并成功解为位图；未在运行中的 DSH 界面内实际点击按钮或验证系统剪贴板写入。
- 前一轮门禁（2026-12-18，session-export 合入前）：`npm test` 通过（smoke `16 rows, 13 subpackages, 107 JS files checked`，架构 `0 errors, 0 warnings, 3 waived (contract v28)`）；`npm run verify:pack` 为 561 个文件；`npm run verify:profile` 的 scratch Web 组合包含 13 个组件行加 `researcher`、`writer`、`wisher`；`npm run audit:strict` 为 0 errors、3 条既有 DATA-01 警告（退出码 1，按基线接受）；`git diff --check` 退出码 0。另用本机安装的 DSH 0.3.0-rc.4 在隔离 scratch Web profile 上附加一次性只读探针：`agentPresets.list()` 返回 `standard`、`chat`、`ptc`、`minimal`、`cordis`、`researcher`、`writer`、`wisher`，其中 `wisher` 为 `name: 许愿者`、`order: 8`、无 `broken`；`compositionInventory()` 的 `wisher` 组合恰为预期 8 行且全部启用（只读文件、搜索、提问、指令/时间上下文与基础压缩），并查到 Host 全局 `memory` 工具存在，它不在许愿者预设声明中，由 persona 禁止调用。该探针不调用模型，愿望单对话质量仍需真实模型会话人工确认；此前的隔离终端 Host 冒烟与浏览器交互限制记录保留。

- 新增 Host-only 子包 `plugins/agent-bus`（Loader 行 `agent-bus`，无 Client、无模型工具、无 Skill、无系统提示注入）与 `lib/agent-bus/host.mjs`。组件 `apply(ctx)` 注册一个 `ctx.effect`：启用时在 `%USERPROFILE%\.agent-bus\bin`（POSIX `~/.agent-bus/bin`；`AGENT_BUS_HOME` 可覆盖运行根）写入带 `agent-bus-managed-shim:v1` 标记的 `agent-bus.cmd` / `agent-bus` 包装并补入当前 DSH 进程 PATH；DSH 插件页关闭该行、bundle 卸载或升级时，Cordis 清理回调删除带标记的包装并恢复它改过的进程 PATH。同名无标记文件不覆盖、不删除。持久用户 PATH 一次性包含该 bin 目录（仅改用户 PATH，本机已按授权加入）。
- `agent-bus` 并入稿先把架构契约升到 v25：新增 `agent-bus`（Host-only、可切换），并同步 `shared/modules.js`、`shared/catalog.js` 的 `TOUCHPOINTS` 与升级检查表；其 `bin/` 与 `lib/` 随包携带，无新增依赖。最终 v26 计入 `terminal-cli` 后共 13 个子包、12 个可切换功能、14 条顶层 Loader 行和 9 个独立 Client 包。
- 独立 CLI `bin/agent-bus.mjs`（Windows `.cmd` 与 POSIX shell 包装）及 `lib/agent-bus/` 的 CLI/客户端/broker/公共校验模块继续提供本机广播。`send` 非阻塞追加广播；`listen` 一次调用最多等待并输出一条消息，收到退出 `0`，超时静默退出 `124`，无 `--follow`/轮询/无限等待；`reply <id>` 在原频道追加带 `replyTo` 的广播。支持 `--channel`（默认 `default`）、`--from`、`--after <seq>` 显式补收、`--reply-to`、stdin `-` 原样读取、默认 `30s`/最小 `50ms`/最大 `5m` 超时。
- 用法发现改为自动输出：裸 `agent-bus`、`agent-bus --help` 与 `agent-bus help` 打印简明用法（三条命令、典型流程、超时/`--after` 续听与 `help --full` 入口）；`agent-bus help --full` 保留完整选项、退出码和限制。非超时且非 broker 内部错误在 stderr JSON 中附带 `error.hint`。用户只需在指令中给出命令名 `agent-bus`，Agent 即可运行命令自行获得用法，不需要用户逐条教参数。
- 本机 broker 由 CLI 首次调用时自动拉起（Windows 命名管道 / POSIX 本地 socket），按当前用户运行目录隔离并带随机 token，不监听网络；频道默认保留 256 条、10 分钟、单条 16 KiB UTF-8，`seq` 单调递增。默认监听只收新消息；`--after` 落在保留窗口外返回 `CURSOR_EXPIRED`，超前尾部返回 `INVALID_CURSOR`，回复过期消息返回 `MESSAGE_EXPIRED`，不静默跳过。`state.json` 持久化使 broker 重启后序号/缓冲继续可用；空闲 5 分钟自动退出。运行目录默认 `~/.agent-bus`（`AGENT_BUS_HOME` 覆盖）。
- 新增 `docs/AGENT-BUS.md` 协议与注册说明；README、功能总览 §2.13、模块结构、升级检查表、测试基线与 `docs/README.md` 同步。`test/agent-bus.mjs` 覆盖简明/完整帮助与 `hint`、广播 fanout、单条监听无输出、超时 `124`、`--after` 回信竞态、`send --reply-to`、stdin Unicode/换行、游标/保留窗口、broker 重启和空闲退出；新增 `test/agent-bus-host.mjs` 覆盖 `ctx.effect` 启停清理、PATH 所有权、重复启停、外来 shim 保护与生成包装输出简明指南；`test/lifecycle.mjs` 隔离临时 `AGENT_BUS_HOME` 并纳入 `agent-bus`；`scripts/verify-pack.mjs` 检查 CLI、broker、Host、文档、子包 locale/icon 和测试随包。
- `agent-bus` 并入稿的版本文字已统一为 0.7.0；当时的验证记录是 `npm test` 与 `npm run test:agent-bus` 通过，最终版本的完整门禁结果记在本节末尾。

### 并入的组件化开发稿：可开关功能独立（架构契约 v24，统一列为 0.7.0）

- 重构 bundle 装配：`cordis.patch.yml` 从“功能根行 + 研究员预设行”改为 12 条独立 Loader 行，即 `turn-chime`、`prompt-quickfill`、`token-usage`、`skills-manager`、`skill-pack`、`ps-inventory`、`opening-injections`、`session-summary`、`agent-memory`、`remote-relay` 十条可开关功能行，加控制面板行 `ck-plugin-suite` 与研究员预设行 `preset-researcher`。各功能行直接指向 `./plugins/<dir>/index.js`，不再由根 `index.js` 的 config 布尔开关动态挂载。
- DSH 插件页现在直接显示并可开关各功能组件；启用状态由 DSH `pluginManager` 的逐行 profile override 管理。关闭一个带界面的功能会同时移除它的 Client 模块，重新启用会恢复 Host 与 Client。`ck-plugin-suite` 行保留给控制面板与 `remindedVersions`，旧 config 的 `turnChime` 等功能布尔键及 `ckControl` 不再生效；升级前在旧面板关闭的功能会恢复默认启用，需在 DSH 插件页重新关闭。
- 子包恢复独立 DSH 包清单：该稿中的 8 个有界面子包及本版新增的 `terminal-cli` 共 9 个声明 `exports["./client"]` 与 `dsh.client`（web、`immediately: true`、官方 UI 包 inject）；`skill-pack`、`session-summary`、`agent-memory`、`agent-bus` 为纯 Host 组件。各子包补齐中英文 locale、图标和可被 DSH 元数据读取的 `exports` 与 `files`。
- 删除根 `index.js`、根合并 `client.js`、`scripts/merge-clients.mjs` 与对应 `build:client` 脚本；DSH Client Loader 按各启用 Loader 行最近包清单加载 `@local/*` 模块。移除 `ckSuiteLoadErrors` 上下文值和根入口版本守卫；功能按各自 `inject` 直接等待服务并 `apply`，诊断来自 `pluginManager.listPlugins()` 的 `diagnostic` / `fiberPhase`。
- `ck-control` Host 改用 `pluginManager.listPlugins()` 按 `patchId` 定位功能行，调用 `setPluginEnabled(entryId, enabled)`，并在 `GET /ck-suite/modules` 返回实际 `enabled`、`readOnlyReason` 与 `loadError`；侧栏 Client 去掉旧 `CONFIG_KEY_OF` 与 `__CK_SET_FLAGS__` 本地标志，在窗口重新聚焦/可见时刷新行状态。面板与 DSH 插件页操作同一份启用状态。
- 同步架构契约 v24（`SUBPACKAGES` 新增 `rowId`，移除 `BUNDLE_ROW`、`FEATURES`、`ROOT_REQUIRED_SERVICES`、`CONTEXT_VALUES`）、`audit/run.mjs`、`test/smoke.mjs`、`test/control-api.mjs`、`test/client-packages.mjs`、`scripts/verify-pack.mjs`、`scripts/verify-profile.mjs`、模块结构、升级检查表、测试基线与 README。`test/inject.mjs` 与 `test/merged-client.mjs` 删除，`test/client-packages.mjs` 覆盖 8 个独立 Client 工厂。
- 上述开发稿原先暂记的版本和验证记录已并入本版，不再作为独立版本保留。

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
