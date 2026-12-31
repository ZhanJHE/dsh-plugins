# 旁支对话（`btw`）

`btw` 是 `@zhanjhe/dsh-plugins` 内一个默认开启、可独立开关的 Host + Client 子包，为 DSH 增加 `/btw` 斜杠命令：从当前主对话续接出一条旁支分支，并在右侧 Sidebar 打开嵌入对话，用于快速追问、核对或解释，不打断主对话。行为与 Codex 的 `/btw`（`/side`）定位一致。

## 使用

- 在已经发送过消息的主对话中输入 `/btw 为什么这里要先写临时文件？`，或从 `/` 命令菜单选择 `btw`。问题会随旁支创建自动投递，回答只出现在旁支中；主对话继续执行原任务，不会被追加旁支问答。
- 只输入 `/btw` 会创建并打开空白旁支；直接在右侧栏的输入框里提问即可。旁支可以继续多轮追问，并保留自己的会话日志。
- `/btw` 不接受附件。带附件提交时 DSH 命令执行器会拒绝并保留原草稿；请先移除附件。
- 来源对话还没有任何已开始的回合，或来源本身是旁支 / 子代理时，命令会返回错误且不创建旁支。先在主对话中发送一条普通消息，再使用 `/btw`。

## 行为与边界

- Host 通过 `ctx.commands.register` 注册 `btw`，硬性注入 `commands` 与 `sessionController`，再通过可选 `ctx.inject(['sidechat'])` 捕获宿主可能提供的 `sidechat` 服务。可用时优先调用 `ctx.sidechat.fork({ sessionId })`，由 DSH 负责从来源最新已存事件（含运行中回合）分叉、并发标题编号、取消旁支继承的待处理队列、加入来源工作区，并记录来源的 `sideConversations` 投影与 `sidechat:policy` 提示段。
- 宿主未挂载 `sidechat`（例如独立启动的标准 Web profile）时，命令仍会激活。DSH 0.4 的 `sessionController.fork({ sessionId, origin })` 会忽略 `origin`，因此宿主提供 `sessionController.forkSession` 时改用 `forkSession(sessionId, () => ({ cut: { kind: 'latest-completed-turn' }, meta: { origin: 'side' } }))`，让子会话仍标记为 `side` 来源；0.3 没有 `forkSession`，继续回退到 `fork({ sessionId, origin: 'side' })`。两条回退路径都从来源最近已完成回合创建独立旁支，随后的问题投递相同；不包含 `sidechat` 服务的运行中回合截点、继承队列取消、来源列表记录和专用提示段，`sidechat` 服务稍后可用时自动改用主路径。
- 提供问题时，Host 通过 `ctx.sessionController.prompt` 向旁支投递一个 `mode: 'queue'` 的普通文本用户提示，并等待入队确认。旁支创建成功但问题未被接受时，结果仍携带旁支 ID，浏览器仍会打开旁支，错误文本会说明问题未接受。
- Host 结果格式固定为 `Side conversation <id> opened.`（问题投递失败时追加说明）。执行命令的浏览器标签只在本地 `command/executed` 事件里解析该前缀和 ID，并调用 `ctx.sidebarRight.openResource('dsh-resource://subagentchat/session/<encoded-id>', { kind: 'subagentchat', preferNewPane: true })`，复用官方 `ui-subagent` 的根会话右侧栏聊天渲染。其他标签不抢焦点。
- 右侧栏标签属于当前浏览器、当前来源会话的布局，由 DSH 随普通 Sidebar tab 保存；持久会话与旁支记录仍由 DSH 管理。本插件不创建模型工具、Web 路由、独立持久化文件或第三方依赖。
- 依赖 DSH 提供 `commands`、`sessionController` Host 服务与 `sidebarRight`、`subagentchat` Client 能力；`sidechat` 是可选增强。关闭 `btw` Loader 行会注销命令、可选服务监听与 Client 监听。

## 测试

```text
node plugins/btw/test/host.mjs
node plugins/btw/test/client.mjs
```

Host 测试覆盖必需与可选服务、命令元数据、生命周期注销、空白问题、问题投递、来源限制、DSH 0.4 `forkSession` 的 `side` 元数据与 `latest-completed-turn` 计划、DSH 0.3 `fork` 回退、分叉失败与非法返回、问题投递失败、异常文本清洗、可选服务优先级与晚到切换；Client 测试覆盖模块 ID、字典注册、事件过滤、结果解析、右侧栏资源地址、错误容错与卸载清理。
