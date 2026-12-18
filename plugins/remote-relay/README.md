# 远程中转（remote-relay）

通过 UU远程终端在本机运行一个逐行聊天 CLI，让专用 DSH「远程中转助理」调度所有非归档普通工作会话；DSH 侧栏还有一个常驻的「远程中转」入口。它不是通用远程终端、不是邮件或 Graph MCP，也不开公网监听端口。

## 启用

由独立 Loader 行 `remote-relay` 控制，默认开启，无需额外配置；可在 DSH 插件页或「插件包选项」中关闭该行（旧根 config 的 `remoteRelay` 键不再生效）。子插件依赖 `webServer`、`sessionController`、`sessionQuery`、`workspaceRegistry`、`tools`、`systemPrompt` 和 `agents`。每次启用时：

1. 在 `$DSH_HOME/ck-plugin-suite/bin/` 生成 `dsh-remote.cmd`（Windows）和 `dsh-remote`（POSIX）启动器；
2. 在 `127.0.0.1` 的随机端口启动一个仅本机、需随机 bearer token 的桥；
3. 在 `$DSH_HOME/ck-plugin-suite/` 写入端点描述（`remote-relay-endpoint.json`，含 token，当前用户可读）和状态（`remote-relay-state.json`，只存中转会话 ID）；
4. 首次连接时自动创建名为「远程中转助理」的专用普通会话并复用它。

关闭该 Loader 行后 Host 与 Client 一起卸载，CLI token 与桥失效、侧栏入口随之消失；启动器文件可留待下次启用重写。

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
- 点击图标进入只读镜像：显示远程终端的输入、助理的回复以及目标工作会话的完成通知（最近 200 条）。该视图通过具有 DSH 登录鉴权的 `GET /ck-suite/remote-relay` 读取，支持 `?status=1` 的轻量状态轮询和 `?after=` 增量游标；不会把 CLI bearer token 传给浏览器。
- 面板同时显示启动器路径和复制按钮，用于在 UU远程终端中运行。继续对话仍需在 UU远程终端进行。

## 助理能做什么

远程中转助理只有三个工具，不能直接读文件、执行命令或运行其它 DSH 工具。DSH 0.3.0-rc.3 默认启用自动电脑操作后，Agent 自己的工具层会出现 `cua_run_code`；插件为该 Agent 使用独立的按 Agent 工具根，只声明下面三个 `relay_*` 工具，并对所有非 `relay_*` 调用保留永久拒绝守卫，因此 `cua_run_code` 不会暴露给远程模型：

- `relay_list_sessions`：列出所有非归档的普通会话，排除 `origin: 'subagent'`、`origin: 'side'` 的旁支/子代理会话和助理自身；`origin: 'rewind'` 的工作分支可选，未知特殊 origin 不进入列表。返回精确 `sessionId`、标题、运行状态、最近更新时间；
- `relay_send_to_session`：把用户指令以普通 `user/message` 追加到目标会话的队列，返回 `requestId`；不会把旧回合或其它输入当成结果；
- `relay_wait_session`：按 `requestId` 和它进入的具体回合等待结果，最多 30 秒；先读取一次日志，之后由 `session/event` 的完成检查唤醒（不再每 400ms 重读整份日志）；超时只返回“仍在排队/运行”，不会取消目标会话。之后可以再次查询，或等系统通知。

当通过中转发送的请求所在回合结束（`turn/end`），Host 会：

1. 直接向 CLI 推送一条完成通知（`kind: completion`，包含目标标题、状态、原因和结果摘要）；
2. 如果助理没有通过等待工具亲自取得该结果，再以一条明确的系统通知消息唤醒助理，让助理转述给 CLI——因此命令行的直接通知与助理的汇总可以同时出现。

通知只针对通过本插件发出的请求；普通的用户回合不会无差别刷屏。完成通知不会自动把目标会话的输出转发给另一个工作会话，其它会话的输出仍按不可信内容处理。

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
- 远程消息以普通用户消息进入目标会话，仍受该会话原有的权限、工具和沙箱约束。中转助理使用只声明三个 `relay_*` 工具（`relay_list_sessions`、`relay_send_to_session`、`relay_wait_session`）的独立工具根，并保留永久拒绝其它工具调用的 `guard`；`restrict({ allow: [] })` 与其共同作为边界。
- 目标范围是所有非归档普通会话（`origin !== 'subagent'`），排除助理自身。会话归档后立即从工具列表中消失并被拒绝投递。
- 不支持附件；CLI 只请求本机回环地址。内存中最多保留 200 条待追踪请求：新投递会先清理最旧的已完成记录，仍有 200 条未完成请求时以 `pending-limit` 拒绝新投递，不丢弃正在等待的请求。所有完成/结果摘要只保存在本次运行内存中；杀进程或 DSH 重启后，未完成的 requestId 不保证能继续被等待，但中转会话本身和 DSH 会话日志仍是持久化的。

## 开发与测试

运行 `node plugins/remote-relay/test/relay.mjs` 与 `node plugins/remote-relay/test/host.mjs`。事件分析覆盖 queued / running / completed / failed；桥测试覆盖无 token、错误 token、跨站 Origin、非法输入和响应不泄露 token；Host 测试还覆盖认证 UI 路由、连接心跳、只读事件流、独立工具根下三个 agent 专属工具（`cua_run_code` 不可见且被守卫拒绝）和完成通知分流。
