# 后续提问推荐（`follow-up`）

`follow-up` 是 `@zhanjhe/dsh-plugins` 内一个默认开启、可独立开关的 Host + Client 子包。普通主会话完成一次正常回答后，它用当前会话模型额外生成几条可能的后续提问，显示在该回合下方；点击一条只把问题填入输入框，不会自动发送。每个功能调用产生的额外 Tokens 单独记录并在建议行显示。

## 使用

- 正常与主模型对话并完成一个回合。若主回答不是被中止、出错或仅达到输出上限，插件会在回答之后显示「可能的后续提问」。
- 每条建议是一个圆角按钮；点击后调用 DSH `inputActions.setDraft(question)`，问题进入输入框，可继续修改或按 Enter 发送。卡片内常显「点击填入，自行发送」提示；如果输入框已有不同内容，会先确认是否替换。
- 建议行右侧显示本次额外 Tokens（输入 + 输出，按模型 usage 的总额口径）；底部可查看累计用量（通过 API）。
- 合法空数组（没有可推荐的问题）时不显示建议；模型调用失败、输出不是合法 JSON 时显示一行简短失败提示。有效建议、空结果与失败都会保存终态记录让 Client 停止轮询；主回答和旧会话不变。
- 关闭 DSH Plugins 页的「后续提问推荐」行后，触发器、Host 监听与 Client 入口全部停止。关闭不会删除已保存的推荐记录。

## 行为与限制

- **触发**：Host 监听 `session/event` 的 `turn/end`，只在 `reason.kind === 'completed'` 时触发。只跟踪普通主会话；`origin: 'subagent'`、`origin: 'side'` 和 `delegationDepth > 0` 不触发。只有 `source.kind === 'user'`（旧日志无 source 时兼容）的真人用户消息会被跟踪，`agent.inject`/目标续行等合成 user 角色消息不会误触发或进入推荐上下文。`session/disposed` 会清理待处理状态并按会话取消在途模型调用、防止释放后写入记录。
- **模型调用**：使用 `session.requestHeader()` 的当前模型，没有则用 `agentDefaultModel.currentSelection()`。调用 `llm.prepareCall` 后以 `maxTokens: 300`、`temperature: 0`、无工具、`purpose: 'follow-up.suggest'` 执行一次额外短调用。提示词优先保留最新用户消息与最终助手回答；单条长消息保留开头和结尾，整体在 6000 字符预算内按最近消息选取。不追加会话事件，不改变主回答。
- **输出协议**：系统提示要求返回 `{"questions":[...]}`，最多 3 条，每条最多 120 字符，使用用户提问的语言；解析器容忍 Markdown 代码围栏和前缀，但有界解析、去掉编号/列表符号、去重并丢弃非字符串/空字符串。
- **额外 Tokens 与终态记录**：在 `$DSH_HOME/ck-plugin-suite/follow-up-suggestions.json` v1 中记录每次调用的 `calls`（总调用）、`failedCalls`（失败调用）、`inputTokens`、`outputTokens`、cache 读写、`totalTokens`、`lastAt`；`totalTokens` 优先用模型回报的总额，缺失时回退为 input+output+cacheRead+cacheWrite；每条记录（`status: ready|empty|failed`）保存自己的 usage。最多保留 200 条，较旧先丢弃。有效建议保存问题与 `ready`；合法空问题保存 `empty`；输出无法解析保存 `failed` 并保留本次 Tokens；模型调用失败保存 `failed`，若错误前已回报 usage 则一并入账，否则 Tokens 为 0；没有当前模型时保存 `failed` 以便 Client 停止轮询。付费调用完成后的账本提交失败会做有限重试，并记住该回合以避免重复调用。
- **路由**：`GET /follow-up/api?sessionId=<id>&turn=<turn>`，`turn` 可省略取该会话最新记录；返回 `{ok, usage, record}`。路由由 DSH `registerSecureRoute` 的必需鉴权保护，仅支持 GET，其他方法返回 405。
- **Client**：注册 `conversation.chat.turnTail`（id `follow-up`，order 110），读取 owner 的 `turn`、`sessionId`、标准 `inputActions` 与 `useInput` 草稿。只有当轮次已关闭且原因为 `completed` 才请求；等待记录时做约 90 秒的有界退避（40 次、间隔最多 2.5 秒），5xx/网络错误继续重试，4xx 立即结束并显示「暂时无法读取」而不是超时；1.2 秒后显示「正在生成后续提问…」；仅在重试耗尽后显示超时文本。任何终态记录都会停止轮询；组件卸载时取消计时器。输入框已有不同草稿时先确认替换；点击后的确认文字 5 秒后自动消失。文本/颜色只使用 `--dsw-alias-*` 主题 token（并带无主题 fallback）。点击只调用 `setDraft`，不调用 `submit()`。
- **限制**：推荐问题由模型生成，可能不准确、重复或与用户真实意图不符；它只是输入建议，不是已确认的用户请求。它不提供模型工具、侧栏入口或智能体上下文注入，不修改 `AGENTS.md`。关闭自动推荐请在 DSH Plugins 页停用本功能行。

## 存储

- 主记录：`$DSH_HOME/ck-plugin-suite/follow-up-suggestions.json` v1
- 字段：`version`、`usage`、`records[]`（会话、回合、事件序号、问题、模型、Tokens、创建时间）
- 写入经共享 `file-store` 原子事务与跨进程锁；损坏或未知版本不会被覆盖。

## 测试

```text
node plugins/follow-up/test/suggest.mjs
node plugins/follow-up/test/store.mjs
node plugins/follow-up/test/host.mjs
node plugins/follow-up/test/client.mjs
node test/llm.mjs
```

`test/llm.mjs` 验证共享模型解析、无工具调用和独立用量账本；四组插件测试覆盖提示词边界、JSON 清洗/去重/限额、ready/empty/failed 终态记录、存储保留与损坏、完成回合触发/去重/中止忽略/失败记账、鉴权路由与 Client 注册。真实宿主激活和 Client 资源加载由 `verify:runtime` / `verify:browser` 覆盖；真实浏览器门禁没有模型凭据，不会渲染带模型回答的 turnTail 卡片。
