# session-summary（会话摘要）

从本地 durable 会话日志提取确定性摘要，并可按需写出交接 Markdown。保留独立 Host API，不注册模型工具；0.9.0 删除 `session-export` 后普通用户不再有会话头部菜单入口，调用方直接使用鉴权路由。

## 路由

所有请求经 `shared/http.js` 注册，由 DSH WebServer 的 required 鉴权与 Connection 来源检查保护；POST 必须是 `application/json`。

```text
GET  /ck-suite/session-summary?session=<id>
POST /ck-suite/session-summary?session=<id>
     { "action": "generate" }   // 生成并保存摘要
     { "action": "handoff" }    // 生成、保存并写出交接 Markdown
     { "action": "delete" }     // 删除当前会话记录、最新文件和全部快照
POST /ck-suite/session-summary
     { "action": "clearAll", "confirm": true } // 清空所有摘要缓存与交接 Markdown
```

- GET 返回最后一次保存的 `record`；没有记录时为 `null`。
- generate/handoff 可带 `includeInherited:true`；默认排除继承前缀并只保留当前有效 surface 的事件。POST 每次调用都从当前会话日志重新提取，不沿用旧摘要。
- generate 返回 `{record, markdown}`；handoff 另返回交接 `file`。delete 返回 `removedRecord/removedFiles`；clearAll 必须 `confirm:true` 否则 400 `confirmation-required`。
- 请求体上限 8KB；`session` 必填，最长 512 字符。

## 摘要结构

摘要是从日志中提取的事实，不使用模型改写：

| 字段 | 内容 |
| --- | --- |
| `goal` | 直接来自用户的 `user/message` 文本；注入上下文不进入目标 |
| `recentReplies` | 最近几条 `assistant/message` 的文本 |
| `tools` | 工具名与调用次数 |
| `files`、`filesSource:'tool-calls'` | 成功执行的 `write` / `edit` / `apply_patch` 路径；明确标记为工具调用来源，不冒充完整工作区 diff |
| `changes` | 当前有效回合最新 `workspace/changes` 的 `{turn, seq}` |
| `errors` | 失败的 `tool/result` 和 `turn/end` 错误 |
| `unfinished` | 未正常结束的回合、未返回结果的工具调用 |
| `stats` | 当前选中事件、用户/助手/工具/错误计数，继承事件与已排除继承事件数 |

每个列表都有上限，超出时保留最近的条目或停止追加；具体上限见 `summary.js` 的 `MAX_*` 常量。摘要不会读到工具参数以外的文件内容，也不会把原文全文复制进缓存。

## 存储

- 摘要缓存：`$DSH_HOME/ck-plugin-suite/session-summaries.json`，版本 1，最多 200 条会话记录。
- 交接文件：`$DSH_HOME/ck-plugin-suite/handoffs/<stem>-<hash>.md` 保存最新正文，每次另存带时间戳随机后缀的快照。默认保留 30 天，最多 100 份 Markdown。
- 缓存最多 200 条并保留 30 天。所有写操作以规范化后的 `session-summaries.json` 路径为唯一域锁（`shared/file-store.js` 的跨进程锁）：`get` 只读校验；`save` 在一个 `updateJsonFile` 事务内完成读取、schema 校验、同会话替换、过期清理、200 条裁剪和原子写回。`saveHandoff`、`writeHandoff`、`remove`、`clearAll`、`cleanup` 在同一锁内覆盖缓存与交接目录，独立 store/Host/进程按锁顺序串行。
- 提交边界与部分失败：`save` 只提交缓存。`saveHandoff` 的顺序是缓存 → 新快照 → 最新文件 → 保留清理；`writeHandoff` 只做快照 → 最新文件 → 清理。最新文件已存在时先取指纹并用 `expected` 复核，外部冲突不覆盖。最新文件 commit 失败会尽力删除本次新快照，再抛出 `handoff-write-failed`；缓存已提交时错误消息与 `details.cacheCommitted` 明确标出部分成功。若 rename 已发生但锁已失效，错误保留已提交文件并标明结果未确认，不报告成功。重试是幂等的：缓存按会话替换，交接文件重新写最新并新增快照；回滚失败留下的受管孤儿快照可被后续 `remove`/`clearAll`/`cleanup` 清理。保留清理（过期/超过 100 份）在锁内执行，删除失败返回 `handoff-delete-failed`，不伪装成完整成功。
- `remove`/`clearAll` 先提交缓存再删除受管交接文件，删除失败继续尝试其余文件后抛出 `handoff-delete-failed`，重试幂等。删除只匹配本插件命名格式（安全会话 stem + 10 位哈希，可带时间戳快照后缀）且仅删除常规文件；不删除非托管 Markdown、目录、符号链接或其他会话文件，不清空整个目录。`cleanup()` 是对外暴露的同一锁内保留清理入口，返回 `{ removedFiles }`。
- 错误映射保持路由既有错误码：解析失败/未知版本 → `store-corrupt`；不可读 → `store-unreadable`；缓存写/冲突/锁失败 → `store-write-failed`；交接写入/清理 → `handoff-write-failed`/`handoff-delete-failed`；无效记录 → `invalid-record`。原始 `StoreError.code` 仅作为错误对象的 `storeCode` 供诊断，不进入响应。损坏或未知格式缓存不覆盖原字节，读取不自动修复或重建。
- 交接文件名同时包含安全化后的会话 id 和 SHA-256 短哈希，避免任意字符造成路径问题或截断后重名。
- 交接 Markdown 声明未使用模型改写，并提示关键决策与下一步需要人工补充。

## 安全与边界

- 会话日志、工具参数和工具结果都按不可信数据处理；摘要只作为本地交接资料，不发起外部请求。
- 路由注册、鉴权、媒体类型和 JSON 解析统一走 `shared/http.js`。
- 功能关闭/卸载后缓存和交接文件保留；用户可调用 delete/clearAll 或在菜单重生成时按保留策略清理，不级联删除源会话。
- 摘要是确定性的日志提取，未使用模型改写；Markdown 明确写出范围（是否包含继承）、文件清单来源限制和待人工补充内容。没有独立 Client 面板；0.9.0 移除 `session-export` 后不再有会话头部菜单入口，调用方直接使用 `GET/POST /ck-suite/session-summary`。

## 测试

```powershell
node plugins/session-summary/test/summary.mjs
node plugins/session-summary/test/store.mjs
node plugins/session-summary/test/route.mjs
```

`test/store.mjs` 覆盖双 store 实例、真实独立 Node 子进程并发保存与同会话竞争、损坏/不可读/未知版本、缓存临时写入与 rename 失败、外部编辑冲突、锁超时、200 条与 30 天保留边界、handoff 快照/最新文件/回滚部分失败与恢复、重复 remove/clearAll/cleanup、并发 cleanup/clearAll、受管删除边界与路由错误码。测试使用临时目录与 mock 的会话查询服务，不接触真实 `$DSH_HOME` 数据。
