# 远程中转（remote-relay）

通过 UU远程终端在本机运行一个逐行聊天 CLI，让专用 DSH「远程中转助理」调度所有非归档普通工作会话；DSH 侧栏还有一个常驻的「远程中转」入口。它不是通用远程终端、不是邮件或 Graph MCP，也不开公网监听端口。

## 启用

由独立 Loader 行 `remote-relay` 控制，默认开启，无需额外配置；可在 DSH Plugins 页关闭该行（旧根 config 的 `remoteRelay` 键不再生效）。子插件依赖 `webServer`、`sessionController`、`sessionQuery`、`workspaceRegistry`、`tools`、`systemPrompt` 和 `agents`。每次启用时：

1. 在 `$DSH_HOME/ck-plugin-suite/bin/` 生成 `dsh-remote.cmd`（Windows）和 `dsh-remote`（POSIX）启动器；
2. 在 `127.0.0.1` 的随机端口启动一个仅本机、需随机 bearer token 的桥；
3. 在 `$DSH_HOME/ck-plugin-suite/` 写入端点描述（`remote-relay-endpoint.json`，含 token，当前用户可读）和状态（`remote-relay-state.json`，只存中转会话 ID）；
4. 首次连接时自动创建名为「远程中转助理」的专用普通会话并复用它；
5. 使用请求台账 `remote-relay-requests.json`（version 1）和事件流 `remote-relay-feed.json`（version 1）保存待恢复状态与可重放的 CLI 事件。

关闭该 Loader 行后 Host 与 Client 一起卸载，CLI token 与桥失效、侧栏入口随之消失，专用 Agent 上的工具根、守卫、限制、角色提示段与插件自身监听器都会被释放；启动器文件可留待下次启用重写。

## 在 UU远程终端中使用

从手机、平板或另一台电脑的 UU远程 App 连接同一账号下的本机，打开 UU远程「终端」，运行生成器给出的启动器（可把该 `bin` 目录加入 PATH，或直接执行）：

```powershell
& "$env:USERPROFILE\.dsh\ck-plugin-suite\bin\dsh-remote.cmd"
```

随后直接输入自然语言（手机可用 UU 的输入框/语音输入）即可。`/status` 查看连接，`/exit` 退出。UU 关闭终端页面或断网不会终止远端终端里的 CLI 进程时，重新接入同一 UU 终端会话即可继续看输出。

## DSH 侧栏入口与连接提示

左侧栏常驻「远程中转」图标（`sidebar.panellist`，id `remote-relay`）和对应主面板：

- CLI 约每 500ms 带 token 轮询本机桥；Host 每次收到认证调用刷新 `lastCliSeenAt`，最近一次 5 秒内仍有活动就把连接状态标为已连接。超过 5 秒未收到请求，状态点和面板文案恢复为未连接。
- 有远程终端连接时，侧栏图标右上角出现绿色圆点（面板里同时显示「远程终端已连接」与最近活动时间）；未连接时没有绿点。
- 点击图标进入只读镜像：显示远程终端的输入、助理的回复以及目标工作会话的完成通知（最近 200 条）。该视图通过具有 DSH 登录鉴权的 `GET /ck-suite/remote-relay` 读取，支持 `?status=1` 的轻量状态轮询和 `?after=&epoch=` 增量握手；响应显式给出 `reset`、`gap`、`oldestEventId` 与丢失范围，前端据此重放保留事件或提示过期，不会把 CLI bearer token 传给浏览器。
- 面板同时显示启动器路径和复制按钮，用于在 UU远程终端中运行。继续对话仍需在 UU远程终端进行。
- 侧栏状态与主面板刷新通过可选 `ctx.get('std:timer')`（DSH 0.4）或 `ctx.get('timer')`（DSH 0.3）查找计时服务；Client 的 `inject` 只有 `slots`、`locale`，不再写死 `timer`。两种服务返回的 disposer 函数或 `DisposableTimer` 对象都会被适配，并在组件/插件卸载时释放 interval。计时服务不可用时注册入口仍成功、页面保留只读文案，但轮询为安全的空操作，不回退浏览器全局 `setInterval`，也不让装配失败。

## 助理能做什么

远程中转助理只有三个工具，不能直接读文件、执行命令或运行其它 DSH 工具。DSH 0.3.0-rc.3 默认启用自动电脑操作后，Agent 自己的工具层会出现 `cua_run_code`；插件为该 Agent 使用独立的按 Agent 工具根，只声明下面三个 `relay_*` 工具，并对所有非 `relay_*` 调用保留永久拒绝守卫，因此 `cua_run_code` 不会暴露给远程模型：

- `relay_list_sessions`：列出所有非归档的普通会话，排除 `origin: 'subagent'`、`origin: 'side'` 的旁支/子代理会话和助理自身；`origin: 'rewind'` 的工作分支可选，未知特殊 origin 不进入列表。返回精确 `sessionId`、标题、运行状态、最近更新时间；
- `relay_send_to_session`：先把请求记录原子写入持久台账，再把用户指令以普通 `user/message` 追加到目标会话的队列，返回 `requestId`；不会把旧回合或其它输入当成结果。`prompt` 调用失败时记录更新为 `rejected`；
- `relay_wait_session`：按 `requestId` 和它进入的具体回合等待结果，最多 30 秒；先读取一次日志，之后由 `session/event` 的完成检查（`turn/end`、inbox splice/claim/discard 等）唤醒；超时只返回“仍在排队/运行”，不会取消目标会话。排队消息被取消、清空或在 pre-step 被阻断时也会立即得到终态并唤醒等待。

当通过中转发送的请求所在回合结束（`turn/end`），Host 会：

1. 直接向 CLI 推送一条完成通知（`kind: completion`，包含目标标题、状态、原因和结果摘要）；
2. 如果助理没有通过等待工具亲自取得该结果，再以一条明确的系统通知消息唤醒助理，让助理转述给 CLI——因此命令行的直接通知与助理的汇总可以同时出现。

通知只针对通过本插件发出的请求；普通的用户回合不会无差别刷屏。完成通知不会自动把目标会话的输出转发给另一个工作会话，其它会话的输出仍按不可信内容处理。

## 安全门禁与失败关闭

专用助理在执行任何远程消息前，必须先完成并验证以下四项安装，任何一项缺失、抛错、返回值不是可调用的 disposer、安装后失效或无法证明边界有效时都失败关闭，不使用不安全的降级方案：

1. 在专用 Agent 的 `agent.ctx.tools` 上调用 `restrict({ allow: [] })`；
2. 注册永久拒绝非 `relay_*` 调用的 `guard`，并核对它对三个 `relay_*` 名称放行、对 `cua_run_code` 等其它名称返回拒绝；
3. 用 `setRoot` 安装只声明 `relay_list_sessions`、`relay_send_to_session`、`relay_wait_session` 的独立工具根，并通过当前 Agent 的可见工具列表证明除这三个工具外没有其它工具（包括 Agent 原有的非 relay 工具）；
4. 通过 `agent.ctx.systemPrompt.section` 安装 `remote-relay:role` 角色提示段。

每一项调用都必须返回真实的 disposer。安装按上述顺序在同一个 Agent 作用域 effect 内执行；任一步失败或安装后复检失败时，按逆序回收已经注册的工具根、guard、限制、提示段和受管状态，不留下半成品，也不删除 Agent 或其它插件原有的工具。安装状态分为 `idle`、`installing`、`ready`、`failed`、`stopped`；认证 UI 路由 `GET /ck-suite/remote-relay?status=1` 返回 `relaySecurity: { state, reason }`，桥的 `/v1/status` 返回 `security: { state, reason }`，诊断不含 token、正文或工具参数，`reason` 是固定失败分类。

- 被门禁拒绝的 CLI 发送、系统完成通知、三个 `relay_*` 工具调用以及状态查询不会调用 `sessionController.prompt`。桥返回稳定的 HTTP 503、`code: "relay-security-unavailable"` 和固定脱敏提示，不回显消息正文、token 或原始异常。
- `ensureRelaySession`、新建中转会话、复用已存会话、`agent/created`、Agent 替换/热重载和停止路径共用同一门禁。安全初始化未完成时并发请求等待其完成；每次发送前还会重新检查工具边界。具体 Agent 的安装失败不会自动降级重试，新的 Agent 或显式热重载事件会重新安装并重新验证。
- 停用后立即标记为 `stopped`，回收所有已安装资源；被闭包保留的旧工具对象也不能再投递或触发 prompt。
- 若持久化的普通中转会话当前没有已发布的 live Agent，`ensureRelaySession` 会先调用公开的 `sessionController.resolveAgent(relaySessionId)` 解析或恢复 Agent，再对返回的 Agent 显式执行同一套 `installRelayAgent` / `requireRelayAgentSecurity` 安装与可见性验证；只有全部通过后才返回 `sessionId` 并允许发送。`resolveAgent` 只接受含有效 `agent` 且不带 `error` 的成功结果，返回的 `error`、异常、缺失接口或无效结果都会脱敏为固定失败诊断并失败关闭；整个恢复与安装过程不调用 `prompt`。DSH 自身会去重并发恢复，本插件的 `ensureRelaySession` 也让并发请求共享同一个恢复/安装 promise，成功后的 live Agent 与已就绪安装直接复用。

## 请求状态与持久台账

状态机为 `queued → running → completed | failed | cancelled`，另有投递阶段失败的 `rejected` 和启动恢复时无法定位的 `unknown`。`queued` 只表示消息已进入目标会话的持久 inbox，不代表已经进入回合。

- 分析器（`events.js`）按 `source.rpcId` 精确归属请求，同时折叠 DSH 的 `agent/inbox/spliced` 投影规则，并兼容 durable 形状的 `agent/inbox/claimed` / `agent/inbox/discarded`。排队消息被移除（`outcome: 'canceled'`，包括 clear）得到 `cancelled`；被 claim 后在 pre-step 被拒绝（`turn/end` 的 `reason.kind === 'blocked'`）得到 `failed` 且 `reason: blocked`；被 claim 后因取消/clear 未进入 `user/message` 且未退回队列时也得到终态。退回队列的 claim 仍是 `queued`，不会误判为失败。
- 终态只结算一次：更新台账、向持久事件流追加一条 `kind: 'completion'`（同一 `requestId` 不会重复追加）、唤醒 `waitForCompletion`，并按需补发助理系统通知。
- 台账 `remote-relay-requests.json` 只保存 `requestId`、`targetSessionId`、`title`、`createdAt`、`status`、`completed`、`admitted`、`observedByRelay`、`notifiedCli`、`notifiedRelay`、`completedAt`、`reason` 等有限字段，不保存用户指令正文或结果正文。写文件通过 `shared/file-store.js` 的跨进程锁与原子替换完成。
- 最多保留 200 条记录；终态记录保留 24 小时后在加载、投递或结算时清理。表满时先淘汰最旧的终态记录；200 条均为未完成请求时新投递返回 `pending-limit`，不会丢弃仍在等待的请求。
- 激活时先加载台账，再对 `queued` / `running` 项读取目标会话日志并按 `rpcId` 重算；已完成但未结算的项补记终态并补发 CLI completion。找不到目标会话或日志中完全没有该请求痕迹的旧项进入稳定的 `unknown` 终态（原因 `target-missing` / `not-found`），不会抛出未处理异常，`relay_wait_session` 也能返回该终态。
- `notifiedRelay` 只在助理通知的 `sessionController.prompt` 成功后置为真并落盘；通知的 `requestId` 固定为 `relay-notice-${requestId}`。失败时保持假，下次激活会重试；即使进程在 prompt 成功后、落盘前被杀死，重复调用也会被 DSH 的 `requestId` 去重吸收，不会向助理重复追加同一条通知。

## 事件流续读

`remote-relay-feed.json` 持久保存最近 200 条 CLI 事件（`user`、`assistant`、`completion` 摘要）、稳定的单调递增 `id`、尾部游标 `cursor` 和当前激活的随机 `epoch`。

- CLI 每次启动/重连的握手都携带自己已经真正处理的旧 `epoch` 与 `cursor`（`GET /v1/status?epoch=…&after=…`），之后的增量读取为 `GET /v1/updates?after=…&epoch=…`。
- 同一 `epoch` 从 `cursor` 之后增量返回；`epoch` 变化时返回 `reset: true` 和当前仍保留的全部事件，不会用一个空事件列表把客户端直接推到新尾部。CLI 先打印重放内容，再只按本次实际收到的事件推进 `cursor`。
- `cursor` 早于保留窗口时额外返回 `gap: true`、`oldestEventId`（及 `oldest` 别名）和 `lost: { from, to, count }`，同时重放保留事件。CLI 会打印「有消息已过期无法补全」及丢失的 id 区间，不静默跳过。
- 轮询遇到 401/404 或重启造成的端口/连接错误时，CLI 重新读取端点并携带旧 `epoch`/`cursor` 握手；载荷不匹配或服务重启会触发上述重放，旧 token 只会在请求被明确拒绝后触发发送重试，避免网络歧义导致重复投递。

## 会话如何暴露给助理 Agent

- 远程中转助理本身也是一个普通 DSH 会话（由 `sessionController.create` 创建并持久化其 ID），没有特殊的全局会话权限，也没有 Session 读取服务。暴露范围完全由 Host 注册给该 Agent 的三个工具决定。
- `relay_list_sessions` 每次调用实时执行 `sessionController.list`，只拿到会话摘要字段（`sessionId`、`origin`、`running`、`updatedAt`），再用 `sessionQuery.readTitle` 补标题。它过滤掉已归档会话（`workspaceRegistry.archivedSessionIds`）、`origin === 'subagent'` 和助理自身，然后才返回元数据。除了列表调用时看到的这些字段，没有把任何会话正文注入助理上下文；列表也不会随用户对话自动存在，必须由工具调用取回。
- `relay_send_to_session` 在投递时重新做同样的目标校验，然后调用 `sessionController.prompt`，只把 `message` 文本作为普通 `user/message` 放入目标会话的 queue 模式收件队列。目标看不到中转助理的对话，助理也不会获得目标的系统提示或历史。
- `relay_wait_session` 才读取目标的 durable 日志：Host 用 `sessionQuery.readSession` 找到 `source.rpcId === requestId` 的那条用户消息，定位它所在回合的下一个 `turn/end`，只取该回合内的 `assistant/message` 文本、结束原因和状态返回给助理。它不返回目标的完整历史。等待被新的 `turn/end` 事件或内部完成标记唤醒，超时只返回 queued/running，不取消、不重发。
- 完成监听位于 Host 根上下文：`session/event` 的 `turn/end` 到达时，Host 只检查该目标有没有待追踪 requestId 的请求，再验证请求所属回合并生成结果摘要。它不会把目标会话的其它回合或其它会话送给助理。
- 完成结果有两条独立进入助理/终端上下文的路径：CLI 直接收到 `completion` 事件；如果助理没有自行通过 `relay_wait_session` 取得结果，Host 再用 `sessionController.prompt` 追加一条带「【远程中转系统通知】」标记的消息（文本明确说明它不是用户指令，也不是给目标的新命令）。目标会话输出因此属于不可信内容，不自动成为另一工作会话的指令。

## 安全边界

- 桥只监听 `127.0.0.1`，每次启用随机生成 256 位 token；无 token、非回环来源或带浏览器 `Origin` 的请求被拒绝。`remote-relay-endpoint.json` 只给当前用户读取，日志不打印 token。浏览器侧栏走 DSH WebServer 的 `auth: 'required'` 路由，响应中的交流内容不包含 token。
- CLI 在写入终端前净化 ANSI/OSC、C0/C1 与双向控制字符并限制单条输出长度，助理回复和目标会话完成文本不能注入终端控制序列。
- 不通过 UU 端口映射、隧道或 `0.0.0.0` 暴露；不需要安装第三方桥接插件。
- 远程消息以普通用户消息进入目标会话，仍受该会话原有的权限、工具和沙箱约束。中转助理使用只声明三个 `relay_*` 工具（`relay_list_sessions`、`relay_send_to_session`、`relay_wait_session`）的独立工具根，并保留永久拒绝其它工具调用的 `guard`；`restrict({ allow: [] })` 与其共同作为边界。四项安装及可见工具复检全部通过且没有失效前，消息、工具调用与系统通知都不执行，详见“安全门禁与失败关闭”。
- 目标范围是所有非归档普通会话（`origin !== 'subagent'`），排除助理自身。会话归档后立即从工具列表中消失并被拒绝投递。
- 不支持附件；CLI 只请求本机回环地址。持久台账与事件流只位于用户自己的 `$DSH_HOME`，不含 CLI bearer token；中转会话、目标会话日志与台账按 `rpcId` 归属关联，插件不修改目标会话日志。认证失败、非回环来源、带 `Origin` 的浏览器请求与非法握手参数继续在路由入口被拒绝。

## 开发与测试

运行 `node plugins/remote-relay/test/relay.mjs`、`node plugins/remote-relay/test/host.mjs` 与 `node plugins/remote-relay/test/client.mjs`（或在子包目录运行 `npm test`）。`client.mjs` 覆盖 DSH 0.3 `ctx.get('timer')`、DSH 0.4 守卫代理 `ctx.get('std:timer')`（无 `ctx.timer`）、`DisposableTimer` 对象与缺失计时服务四种形状：侧栏和主面板注册 interval、卸载释放、缺失时安全空操作且不触碰浏览器全局 `setInterval`。`relay.mjs` 覆盖 queued / running / completed / failed / cancelled、inbox 取消与 clear、pre-step blocked、claim 退回队列、台账裁剪与保留 24 小时、feed 同 epoch 增量 / epoch 重置 / gap，以及桥的 token、Origin、握手参数和响应不泄露 token；`host.mjs` 还覆盖认证 UI 路由、连接心跳、只读事件流、独立工具根下三个 agent 专属工具（`cua_run_code` 不可见且被守卫拒绝）、完成唤醒与 stampede 去重、投递前落盘、`rejected`、重启/重激活恢复、通知失败重试与幂等、目标会话缺失的 `unknown` 终态，以及 200 条上限。R01 新增负例覆盖 `restrict` / `guard` / `setRoot` / 角色提示段缺失、抛错、无效返回值、部分安装后失败、原有非 relay 工具仍可见、可见工具无法枚举、初始化等待、Agent 复用与替换/热重载、安装后边界失效和停用；成功边界覆盖原有非 relay 工具被独立工具根隐藏且被 guard 拒绝、三个 relay 工具仍可工作，以及失败时事务逆序回收与稳定脱敏错误。冷启动恢复用例覆盖持久化 `relaySessionId` 且无 live Agent 时 `resolveAgent` 成功恢复后重新安装并发送、恢复出的 Agent 安装失败仍拒绝、`resolveAgent` 返回 `error` / 抛错 / 返回非法结果 / 缺失接口时稳定 503 且不调用 `prompt`，以及并发 ensure 只触发一次恢复并等待安装完成。
