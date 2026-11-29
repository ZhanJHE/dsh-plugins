# @local/prompt-enhancer

输入框下方一个按钮，两种操作：

- **左键**：用当前会话的模型改写草稿，并把结果写回输入框。
- **右键**（或聚焦按钮后按 Shift+Enter）：拉起开工前的需求协商面板。

## 左键：优化提示词

点一下读取 `InputState.draft`，POST 到 Host，用当前会话模型改写，再通过 `InputActions.setDraft` 写回。草稿在请求期间变化时不覆盖。

以下两种情况拒绝改写：草稿带引用 chip（`@file`、`@folder`、`@session`），或 composer 处于非 plain 阶段。模型输出被上限截断时不应用。`SYSTEM_PROMPT` 只要求改写后的提示词，不发明需求。

模型解析顺序：会话 `requestContext()` → 会话 `requestHeader().config` → `agentDefaultModel.currentSelection()`。

## 右键：需求协商

打开面板后，Agent 用 `negotiate_ask` 逐题提问，用 `negotiate_challenge` 把矛盾和权衡交回面板继续协商，最后用 `negotiate_brief` 提交需求卡。

- 每题一块：题号、标题、问题、说明、独立选项、独立输入框。
- 每题 2–4 个选项，第一个是推荐值，默认选中；直接提交等于全按推荐。
- 底部：提交答案 / 你定，按推荐开工 / 稍后再答。
- 需求卡确认页显示卡片、可实施性分数与问题列表；有硬性问题时「确认开工」不可用。
- 状态在宿主，刷新页面不丢。`GET /pending` 兼作心跳；15 秒没有面板就退回 DSH 原生提问，一次一题。子 Agent 走同一回退通道。
- 面板挂在根级 `shell.overlay`，切换会话时自动关闭；待答问题仍留在原会话，in-flight 轮询响应作废，不会写入新会话视图。

### 确认后的交接

用户点「确认开工」后：

1. `sessions.create` 建一个新会话（沿用当前工作目录）；
2. `session.prompt` 把批准的需求卡作为首条消息发出；
3. `POST /negotiation/adopt` 把批准态复制到新会话 id，使 `systemPrompt.section` 在新会话继续注入施工约束；
4. `uiWorkspace.archiveSession` 归档当前会话；
5. `uiWorkspace.openSession` 打开新会话。

先建会话并发消息、再复制批准态、最后归档，避免建会话失败时把原会话丢掉。新会话已收到需求但打开失败时，提示用户从会话列表进入，不重复发送。复制批准态失败时仍完成归档与打开，但明确提示施工约束未写入新会话，需求卡正文仍在新会话首条消息里。

会话导航能力缺失时只写批准态并提示，不静默成功。交付物 `negotiate.js` 里的提示词段落会在新会话继续约束施工，直到新任务出现。

### 门禁与规则

提示词负责：先复述理解、只问会改变做法的问题、最多两轮、协商阶段只读不写、完工时逐条说明验收清单。

代码级门禁：

- `impact` 不是 `changes-output` 的题直接丢弃；开工后的 `goal` 题作废。
- 每会话单个 pending，最多 3 题，答案带 pending id 校验，20 分钟超时。
- 只有点「确认开工」才写批准态；「还要再问」「我自己改」「放弃本轮」都不放行。批准态写盘失败时不批准、不交接，明确提示重试。
- 同 `topic` 的答案冲突为硬冲突；不同答案间肯定/否定混用为提醒（单条否定不再误报）。
- 需求卡缺少目标、交付物或验收清单时不可确认。
- 批准态原子写、串行化、容量裁剪；写盘失败会回滚内存变更并向 Agent 返回 `storage-error`。

「协商阶段只读不写」仍是提示词约束，没有拦截写工具。

### 落盘

- 批准态与最近 8 张卡：`$DSH_HOME/prompt-enhancer/negotiation/state.json`、`cards.json`。
- 人读副本：`<工作区>/.dsh/prompt-enhancer/card-YYYYMMDD-HHMM-<标题>.md`。写文件失败不影响批准，但会在 Agent 输出与协商面板显示警告，不再静默。

## 传输

| | |
|---|---|
| 改写路由 | `POST /dsh-prompt-enhance` |
| 协商路由 | `/dsh-prompt-enhance/negotiation/{state,pending,answer,cancel,toggle,clear,adopt,waiting,health}` |
| 鉴权 | `ctx.connection.requestRejection`，走 `shared/http.js` 的统一封装 |
| Body 上限 | 改写 128 KiB，协商 96 KiB |
| 会话写入 | 改写路由不写会话日志；协商只写自己的 sidecar，交接由 DSH 原生会话 API 完成 |

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host：改写操作、路由、状态表；挂载协商模块 |
| `negotiate.js` | Host：协商状态机、三个工具、九条路由、提示词段落、冲突与可实施性规则 |
| `client.js` | Browser：单按钮双操作、改写逻辑、协商面板、会话交接 |
| `test/branches.mjs` | 改写分支检查：`node test/branches.mjs` |
| `test/negotiation.mjs` | 协商分支检查：`node test/negotiation.mjs` |
| `cordis.patch.yml` | 子包 patch 记录 |

## 已知限制

- 验收清单的可勾选判定是关键词规则，不是语义理解。
- 冲突检测只看带 `topic` 的结构化答案；自然语言矛盾靠 `negotiate_challenge` 回问。
- 本机进程受信任：同机脚本仍可访问路由。
- 客户端 slot、主题 token 与会话交接只做了源码级核对，浏览器未实时验证。
- 心跳与 pending 队列是进程内存状态；Host 重启会丢弃未完成协商，批准态仍在 `state.json`。
