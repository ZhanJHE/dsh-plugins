# session-summary（会话摘要）

从本地 durable 会话日志提取确定性摘要，并可按需写出交接 Markdown。0.5.0 只提供 Host API，不注册模型工具，也没有独立 Client 入口。

## 路由

所有请求经 `shared/http.js` 注册，由 DSH WebServer 的 required 鉴权与 Connection 来源检查保护；POST 必须是 `application/json`。

```text
GET  /ck-suite/session-summary?session=<id>
POST /ck-suite/session-summary?session=<id>
     { "action": "generate" }   // 生成并保存摘要
     { "action": "handoff" }    // 生成、保存并写出交接 Markdown
```

- GET 返回最后一次保存的 `record`；没有记录时为 `null`。
- POST 每次调用都从当前会话日志重新提取，不沿用旧摘要。
- 请求体上限 8KB；`session` 必填，最长 512 字符。

## 摘要结构

摘要是从日志中提取的事实，不使用模型改写：

| 字段 | 内容 |
| --- | --- |
| `goal` | 直接来自用户的 `user/message` 文本；注入上下文不进入目标 |
| `recentReplies` | 最近几条 `assistant/message` 的文本 |
| `tools` | 工具名与调用次数 |
| `files` | 成功执行的 `write` / `edit` / `apply_patch` 涉及的文件路径 |
| `errors` | 失败的 `tool/result` 和 `turn/end` 错误 |
| `unfinished` | 未正常结束的回合、未返回结果的工具调用 |
| `stats` | 事件、用户消息、助手消息、工具调用、错误、继承事件等计数 |

每个列表都有上限，超出时保留最近的条目或停止追加；具体上限见 `summary.js` 的 `MAX_*` 常量。摘要不会读到工具参数以外的文件内容，也不会把原文全文复制进缓存。

## 存储

- 摘要缓存：`$DSH_HOME/ck-plugin-suite/session-summaries.json`，版本 1，最多 200 条会话记录。
- 交接文件：`$DSH_HOME/ck-plugin-suite/handoffs/<stem>-<hash>.md`。
- 缓存写入采用同一目录临时文件 + rename，写入在单次激活内串行化；缓存文件损坏时返回 `store-corrupt`，不覆盖原文件。
- 交接文件名同时包含安全化后的会话 id 和 SHA-256 短哈希，避免任意字符造成路径问题或截断后重名。
- 交接 Markdown 声明未使用模型改写，并提示关键决策与下一步需要人工补充。

## 安全与边界

- 会话日志、工具参数和工具结果都按不可信数据处理；摘要只作为本地交接资料，不发起外部请求。
- 路由注册、鉴权、媒体类型和 JSON 解析统一走 `shared/http.js`。
- 功能关闭后，缓存和已写出的交接文件保留，用户可以自行清理。
- 当前没有 Client 面板或模型工具调用入口；它作为 Host API 保留，完整 UI 入口留给后续版本。

## 测试

```powershell
node plugins/session-summary/test/summary.mjs
node plugins/session-summary/test/store.mjs
node plugins/session-summary/test/route.mjs
```

测试使用临时目录与 mock 的会话查询服务，不接触真实 `$DSH_HOME` 数据。
