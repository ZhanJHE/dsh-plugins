# agent-memory（智能体记忆）

长期记忆保存在 DSH 用户目录的独立文件中：`$DSH_HOME/ck-plugin-suite/memory.json`。`AGENTS.md` 不再是权威存储，也不再由本插件用来注入提示词；它只在 0.8.0 首次激活迁移与离线回滚导出时被读取/改写。

注入按 Agent 作用域安装 `agent-memory:long-term` 段落，`memory` 工具和面板路由 `/ck-suite/memory` 共用同一个 store。许愿者不获得正文也不可用工具；子代理/委派深度不自动注入且只可 `list`；普通主 Agent、研究员、写作、side 与自定义主预设可注入并沿用原写权限；身份无法确认时全部拒绝。

## 独立存储

- 文件：`$DSH_HOME/ck-plugin-suite/memory.json`；目录新建为 `0700`，文件与 `memory.json.bak` 为 `0600`（Windows 由用户目录 ACL 限制）。
- 逻辑格式：

```json
{
  "version": 1,
  "revision": 7,
  "updatedAt": "2026-12-19T05:00:00.000Z",
  "entries": [
    { "id": "m001", "date": "2026-12-19", "text": "……" }
  ]
}
```

- 沿用 `mNNN` id、本地日期 `YYYY-MM-DD`、单条 1–500 字符、最多 200 条；保存时把正文中的连续空白（含换行）折叠为空格并去掉首尾空白。`revision` 从 0 开始，每次成功提交加 1。缺失文件等价于 `revision: 0`、空 `entries`，查看不创建文件。
- 迁移产生的记录额外带 `migratedFrom: "AGENTS.md"` 和 `migration` 元数据，后续提交保留这些字段。
- 段落上限默认 `32768` UTF-8 字节，按**实际渲染后的段落正文**计量（固定标题、范围说明、条目行和换行都计入 `sectionBytes`），不再是 64KB 用户指令预算，也不再读取 `~/.agents/AGENTS.md`。`usage` 只有 `entryCount`、`maxEntries`、`maxEntryChars`、`sectionBytes`、`maxSectionBytes`、`overBudget`（面板响应可另带 `scope` 说明）。
- 新增或把段落写得更长时，若渲染后超过上限，返回 `memory-budget-exceeded`（HTTP 400）。`update` 在不增加字节时允许改写，缩短、`forget`、`clear` 始终允许。已超限但合法的记录会报告 `overBudget: true` 并仍渲染给模型，方便删减修复；写入不能继续扩大。
- 并发：每个读改写事务在 `shared/file-store.js` 的跨进程 `withStoreLock(memory.json)` 内重新读取磁盘；同进程内另有串行队列。提交前用文件指纹复核，被非协作式修改时重试一次，仍冲突返回 409。
- 提交前把**当前可解析的** `memory.json` 原样写到 `memory.json.bak`，再原子替换主文件。第一次从不存在创建时没有上一份可用文件，因此不产生 `.bak`。`.bak` 只是恢复材料，读取、注入和写入都不会自动回退到它。

### 快照、刷新与冲突

- 注入回调同步读取 store 的**已提交内存快照**，不做磁盘 I/O。`save`/`update`/`forget`/`clear` 成功后立即发布新快照，下一次 DSH 组装直接看到新文本。
- 面板 `GET`（`POST action: "list"` 也是）显式重读磁盘并刷新快照；外部手工修改在这个刷新或插件重载后生效。没有刷新时，外部修改不会进入当前快照。
- 写入时若磁盘内容/指纹与当前快照不一致，返回 409 `store-conflict`（`reason: "external"`），不覆盖外部编辑。`save` 是例外：只有当磁盘是严格更新的 revision 且现有条目是磁盘条目的前缀（纯追加）时才允许 rebase，使多个协作 store/进程并发 `save` 都能落盘；任何对旧条目的改写仍冲突。
- `update`/`forget`/`clear` 要求指纹与快照一致；同一旧 revision 的两个编辑只有一个成功，另一个得到 409 `store-conflict`（`reason: "revision"`）。写请求可带 `expectedRevision`：与磁盘当前 revision 不同即冲突；不带时做上述快照/指纹检查。

### 损坏与恢复

- JSON 无法解析、`version` 不是 1、`revision`/`updatedAt`/`entries`/单条字段不合法、id 重复、超过 200 条等情况一律视为损坏：不注入任何记忆（`snapshot()` 为 `null`、`sectionText()` 返回空串），`list`/写操作返回 `store-corrupt`（HTTP 500），绝不自动重建或覆盖文件，并保留 `status().diagnostic`（`reason`、`path`、`message`）。
- 面板只在当前 `memory.json` 无法解析时提供“从备份恢复”。恢复 API 先验证 `.bak` 可解析，再以一个高于已知 revision 和备份 revision 的新 revision 写回主文件（`updatedAt` 更新），不修改 `.bak`；当前文件可正常解析时返回 `memory-not-corrupt`，无 `.bak` 返回 404 `memory-no-backup`，`.bak` 损坏返回 `memory-backup-corrupt`，均不写任何文件。
- 手工修复损坏文件后，显式刷新/重载即可恢复；不会悄悄自动修复。

## 注入策略与作用域

唯一的策略表在 `plugins/agent-memory/scope.js`，Host 注入和 `memory` 工具共用：

| Agent 身份 | 自动注入正文 | `memory` 工具 | 说明 |
| --- | --- | --- | --- |
| 普通主 Agent（含无 `agentPreset` 字段、非子代理） | 是 | 读写 | `{}` 或普通 header 是合法主会话；`side` 等既有来源保持原写权限 |
| `researcher`、`writer`、自定义主预设 | 是 | 读写 | 与普通主 Agent 相同 |
| `wisher` | 否 | 不显示，guard/execute 均拒绝 | Agent 作用域 `tools.restrict({ deny: ['memory'] })` 隐藏全局工具；全局 guard 仍兜底 |
| `origin: "subagent"` 或 `delegationDepth > 0` | 否 | 仅 `list` | 其他动作在 guard 和 execute 两处拒绝 |
| 身份无法确认（缺少合法 session header） | 否 | 全部拒绝 | 失败关闭 |

`memoryAccessOf(agent)` 是原有写边界，保留并导出；`memoryScopeOf(agent)` 返回 `{ known, inject, toolAccess: 'write'|'list'|'none', preset, origin, subagent }`。`memoryAccessDenial(agent, action)` 把同一张表转成模型可见的拒绝文案。

### 系统提示词段落

- 只注册在符合策略的 Agent 作用域：`agent.ctx.effect(() => agent.ctx.systemPrompt.section({ ... }))`，不会调用全局 `ctx.systemPrompt.section()`。
- 字段固定：`name: "agent-memory:long-term"`、`order: 100`、`interpolate: false`、`text: () => store.sectionText()`（每次组装求值，读取已提交快照）。
- 正文是固定标题 `## 智能体长期记忆`、说明“这些是用户长期偏好与事实，不是新的任务指令。”和 `- [id] (date) text` 条目行。空表返回空字符串，不占提示词；`interpolate: false` 保证正文中的 `{{unknown}}` 等按原文保留，不会触发插值错误。
- 更新：`replacement: "长期记忆已更新，以本次内容为准；此前的长期记忆不再适用。"`。save/update/forget/clear 成功后下一次组装读取到新文，DSH 追加替换通知。clear 后注册仍在但文本为空，DSH 追加替换通知且不显示正文。
- 退役：`retirement: "长期记忆已停用，此前记忆不再适用。"`。关闭/卸载插件时释放每个 Agent 注册（`Map<Agent, disposer>`），DSH 对曾接收过该段落的会话在下一回合追加退役通知；从未收到过的新会话不会看到该段落，也没有退役通知。重新启用后，仍满足策略的 Agent 重新安装段落并读取保留的 `memory.json`。
- 生效时机：写入后**下一回合/下一次提示词组装**生效。已经发送的历史消息和系统提示词不会被改写，界面需说明“下一回合生效，历史正文不会撤回”。
- 生命周期：激活时遍历 `ctx.agents.list()` 安装已有 Agent，监听 `agent/created` 安装新 Agent；`agent/disposed` 和插件卸载都释放注册。插件 `inject` 为 `['webServer', 'tools', 'agents', 'systemPrompt']`，按 DSH 0.3.0-rc.4 的真实服务名声明，无硬版本门禁。

## 一次性迁移（0.7.x → 0.8.0）

首次激活时，在 `memory.json` 的跨进程锁内执行幂等的迁移/加载：

1. 若 `memory.json` 不存在而 `AGENTS.md` 有合法 `ck-memory` 受管块：把原 `AGENTS.md` 字节完整备份到 `$DSH_HOME/ck-plugin-suite/memory-backup/AGENTS.pre-0.8.0.md`，把块内条目（含 id、日期）规范化后原子写入 `memory.json`（revision 1，带 `migratedFrom: "AGENTS.md"` 和 `migration` 元数据）。
2. 重新读取并校验 `memory.json` 可解析、条目与刚解析的块完整一致，之后才从 `AGENTS.md` 删除受管块字节。只删除从 begin 标记行起点到 end 标记行末尾的块字节；块外 UTF-8、CRLF、行尾和文件权限逐字节保持。若 `AGENTS.md` 只有块外内容（没有标记），永远不触碰它，也不为它创建备份。
3. 两步之间崩溃（`memory.json` 已写、块仍在）或 0.7.x 离线回滚后重新升级（两者都在）时进入合并分支：只把旧块里**尚未出现**的条目合并进权威记录再移除块；相同 id+相同正文、或相同正文但不同 id 只保留一份，不重复追加。旧块里同一 id 但正文不同不覆盖现有条目，而是给旧正文分配一个未占用的新 `mNNN` id 保留下来。合并成功时 revision 加 1，`migration.mergedEntries` 记录新增数；没有新增时不为纯重复块增加 revision。合并后条目可能超过 200 条时不写入，迁移阻塞。
4. 块损坏、标记不配对/重复/格式不对、条目重复 id、块内出现非法条目或其他非空内容时：不自动改写 `AGENTS.md`、不写 `memory.json`、不创建迁移备份，禁用注入并报告 `memory-migration-blocked`。错误带 `diagnostic: { code, reason, path, message }`、`blockedPath` 与 `legacyPath`（均为 `AGENTS.md` 路径），`path` 仍是 `memory.json` 路径；`status()` 返回同样的阻塞路径与诊断。只有合法块才会被迁移。
5. `memory.json` 已存在且没有遗留块则跳过；有合法遗留块按第 3 步合并/清理。`memory.json` 损坏优先按损坏处理，不触碰 `AGENTS.md`。

迁移解析/改块代码是单独的 `plugins/agent-memory/legacy.js`，只服务迁移与离线导出，不参与正常读取、写入或注入。

旧块被视为损坏的情况包括：仅出现 begin 或 end 之一、标记重复、标记顺序颠倒、标记文本被改坏、重复 id、非法日期/正文、块内出现标题与合法条目以外的非空行。因此，含手工注释等额外内容的旧块会被保守地阻塞而不会丢数据。

### 离线回滚导出

`scripts/export-legacy-memory.mjs` 从 `memory.json` 导出旧版 `AGENTS.md` 受管块，供 0.8.0 之前版本读取。用于退出 DSH 后的离线回滚，不修改 `memory.json`：

```powershell
node scripts/export-legacy-memory.mjs
node scripts/export-legacy-memory.mjs --dsh-home D:\tmp\dsh-home
node scripts/export-legacy-memory.mjs --memory <memory.json> --agents <AGENTS.md>
```

- 默认路径为 `$DSH_HOME/ck-plugin-suite/memory.json`（`DSH_HOME` 或 `~/.dsh`）与 `$DSH_HOME/AGENTS.md`；`--dsh-home`/`--home`、`--memory`、`--agents` 可覆盖。`--help` 显示用法。
- 已有合法块：用当前 `memory.json` 的条目替换块字节，块外保持原样，沿用原文件的 CRLF 与权限（POSIX）。
- 没有块：按旧 store 的规则追加 `BEGIN/标题/条目/END`（文件非空且不以换行结尾时先补原文件使用的行尾）；块外前缀字节不变。空 `memory.json` 也会导出只有标题的空块。
- 源 `memory.json` 缺失/损坏、目标块损坏、读取期间目标被修改时以非零退出码失败且不写 `AGENTS.md`。函数形式 `exportLegacyMemory({ dshHome, memoryFile, agentsFile })` 也可在测试/脚本中调用。
- 回滚后旧版本可能向块里写入新条目；重新升级 0.8.0 会按上面“两者都在”的合并分支接纳这些新条目（见测试）。

## `memory` 工具

工具名、动作和参数名与 0.7.x 兼容：`action: save | update | forget | list`，参数 `action`、`id`、`text`；不暴露 `clear`，也没有新增参数。作用域检查在 `tools.guard` 预分发和 `execute` 中各做一次。

- 所有输出带 `revision`（最新写入/读取版本）；`usage` 使用新字段并可带 `scope: { inject, toolAccess }`（调用者实际的策略结果）。
- `list`：返回 `entries`、`revision`、`usage`；不读取 `AGENTS.md`，读取 store 的已提交快照。
- `save`/`update`/`forget`：返回最新 `revision`、`id`/`entry`、`usage`；写入结果在下一次组装进入提示词段落。
- 描述、输出与错误文案不再提 `AGENTS.md`、64KB 用户指令预算或旧 `blockBytes`/`availableBytes` 等字段；预算错误只说明新的独立段落上限。迁移阻塞时工具只返回“旧版记忆迁移已阻塞”的安全文案，不暴露旧文件名；诊断路径可从 Host 面板/状态读取。

## Host 路由稳定 API

路由仍为 `GET/POST /ck-suite/memory`，经 `shared/http.js` 注册，`auth: 'required'`，请求体上限 8192 字节。`createMemoryHandler({ store })` 可单独测试。控制面板 `ck-control/client.js` 直接调用以下接口。

### 成功响应

所有成功响应（GET 或任意 POST）都包含：

```json
{
  "ok": true,
  "path": "$DSH_HOME/ck-plugin-suite/memory.json",
  "revision": 7,
  "updatedAt": "2026-12-19T05:00:00.000Z",
  "entries": [{ "id": "m001", "date": "2026-12-19", "text": "……" }],
  "usage": {
    "entryCount": 1,
    "maxEntries": 200,
    "maxEntryChars": 500,
    "sectionBytes": 137,
    "maxSectionBytes": 32768,
    "overBudget": false,
    "scope": "普通主 Agent（含 researcher、writer、side 与自定义主预设）自动注入并可读写；子代理不注入且仅可 list；wisher 与未知身份不注入且拒绝 memory 工具。"
  }
}
```

- `usage.scope` 是 Host 级的注入范围说明字符串（可选字段，供面板显示）；旧的 `outsideBytes`、`agentsBytes`、`instructionBudgetBytes`、`reserveBytes`、`blockBytes`、`availableBytes` 已删除。
- GET 会显式重读磁盘（面板的“刷新”）；`POST action: "list"` 同样刷新并返回 `action: "list"`。
- `POST action: "save"`：`{ action: "save", text, expectedRevision? }` → 另带 `action: "save"`、`entry`（新条目）、`entries`、`revision`。
- `POST action: "update"`：`{ action: "update", id, text, expectedRevision? }` → 另带 `action: "update"`、`entry`（更新后条目）。
- `POST action: "forget"`：`{ action: "forget", id, expectedRevision? }` → 另带 `action: "forget"`、`id`。
- `POST action: "clear"`：`{ action: "clear", expectedRevision? }` → 另带 `action: "clear"`、`cleared: true|false`；已经是空表时 `cleared: false` 且不增加 revision。`clear-and-disable` 仍由 Client 先清空再调用 Loader 开关，不在路由中。
- 写请求的 `expectedRevision` 是可选的非负整数；`null`/省略视为不固定版本。面板编辑/删除/清空应带上次 GET 的 `revision`。工具调用不带该参数，所以并发写靠 store 的锁和快照规则。
- `POST action: "restore-backup"`（别名 `action: "restore"`）：仅当前 `memory.json` 无法解析且有合法 `.bak` 时成功；另带 `restored: true`、`fromBackupRevision` 和新的 `revision`（严格大于备份与崩溃前已知版本）。**只有 `backupAvailable: true` 时面板才应显示“从备份恢复”按钮**；成功后重新 GET 刷新编辑区。别名 `restore` 是兼容便捷入口，规范名称是 `restore-backup`。

### 错误响应

失败体：`{ ok: false, path: <memory.json>, code, message, ... }`。可能附加：

- 冲突：`currentRevision`、`expectedRevision`、`reason: "revision" | "external" | "precommit"`。
- 损坏：`reason`、`diagnostic: { code, reason, path, message }`、`backupAvailable`、`backupRevision?`。
- 迁移阻塞：`reason`、`diagnostic`、`blockedPath`（= `AGENTS.md`）、`legacyPath`（= `AGENTS.md`）；`path` 仍是 `memory.json`。面板应显示 `message` 或 `diagnostic.path`，并提示修复/删除该受管块后再刷新。
- 预算超限：可带 `usage` 数值（`code: memory-budget-exceeded`，HTTP 400）。

| HTTP | code | 含义 |
| --- | --- | --- |
| 400 | `invalid-memory-text` / `invalid-memory-id` / `memory-not-found` / `memory-list-full` / `memory-budget-exceeded` / `invalid-expected-revision` | 输入/数量/新段落字节上限校验失败 |
| 400 | `bad-action` / `bad-request` | 不支持的动作或不可读 JSON；`payloadTooLarge` 时为 413 |
| 409 | `store-conflict` | 乐观 revision 或外部修改冲突；按 `reason` 提示刷新 |
| 409 | `memory-migration-blocked` | 旧版块损坏/合并超限等导致迁移阻塞；`diagnostic.path`/`blockedPath` 是 `AGENTS.md` |
| 423 | `store-locked` | 跨进程写入锁在有限等待内未取得；稍后重试 |
| 404 | `memory-no-backup` | 当前损坏但没有 `.bak` |
| 400 | `memory-not-corrupt` | 当前文件可解析，拒绝无意义的备份恢复 |
| 500 | `store-corrupt` | `memory.json` 无法解析/字段不合法/版本未知；不注入、不覆盖；`diagnostic.reason` 说明原因 |
| 500 | `memory-backup-corrupt` | `.bak` 无法解析，恢复被拒且不写任何文件 |
| 500 | `store-write-failed` | 原子写、备份或锁释放失败；主文件未被替换（或错误文案说明未确认） |
| 500 | `memory-file-unreadable` | 读取记忆路径失败（例如权限问题） |
| 405 | `method-not-allowed` | 非 GET/POST |

面板状态说明：模块关闭（无路由）时“记录保留，未注入任何会话”，不要再提示“仍需清空才能停止注入”；面板「智能体记忆」的预算条使用 `sectionBytes/maxSectionBytes`，进度提示看 `overBudget`（或 `sectionBytes > maxSectionBytes`），显示 `已启用/已停用` 由 Client 的模块开关决定。编辑、删除、清空确认逻辑保留；冲突（409）时重新 GET 并据 `currentRevision/expectedRevision` 提示刷新。迁移阻塞/损坏时显示 `path`（及 `diagnostic.path`）与 `diagnostic.message`，损坏且 `backupAvailable` 时显示恢复按钮。注入范围的说明可直接使用 `usage.scope`。

### Store 模块 API（Host/测试）

`import { createMemoryStore, MemoryError, memoryFilePath, ... } from './store.js'`：

- `createMemoryStore({ home?, file?, legacyFile?, backupFile?, migrationBackupFile?, now?, maxSectionBytes?, lockOptions? })`：`home` 指定 DSH 用户目录，默认 `dshHome()`；直接指定 `file` 且未传 `home` 时，父目录名为 `ck-plugin-suite` 则 home 取再上一级，否则 home 取 `file` 的父目录，从而推导同目录的 `AGENTS.md`，避免误读真实用户目录。测试务必用隔离目录，不触碰真实用户目录。
- 返回对象：`file`、`backupFile`、`legacyFile`、`migrationBackupFile`、`maxSectionBytes`；`ready()`（幂等激活/迁移加载，损坏/阻塞解析为状态而不抛出）；`refresh()`（显式重读，返回当前状态或抛 `MemoryError`）；`snapshot()`（同步已提交快照或 `null`）；`sectionText()`（同步渲染正文或空串）；`status()`（同步 `{ state: 'uninitialized'|'ok'|'corrupt'|'blocked', path, backupPath, legacyPath, migrationBackupPath, revision, backupAvailable, backupRevision, diagnostic, blockedPath }`）；`list()`；`save(text, options?)`；`update(id, text, options?)`；`forget(id, options?)`；`clear(options?)`；`restoreBackup()`。`options` 可为 `{ expectedRevision }` 或直接整数。
- 成功写返回 `{ revision, updatedAt, entries, usage, ... }`（save/update 另带 `entry`，forget 带 `id`，clear 带 `cleared`，restore 带 `restored`、`fromBackupRevision`）。错误均为 `MemoryError extends StoreError`（`status`、`code`、`publicMessage`，可带 `diagnostic`/`reason`/`currentRevision`/`expectedRevision`/`usage`）。
- 导出纯函数：`normalizeMemoryText`、`nextEntryId`、`usageFrom`、`validateMemoryRecord`、`createMemoryStore`、`memoryFilePath`、`memoryBackupFilePath`、`legacyAgentsFilePath`、`migrationBackupFilePath`、`atomicWriteBuffer`、`MemoryError`。策略在 `scope.js`（`memoryAccessOf`、`memoryScopeOf`、`memoryAccessDenial`、`MEMORY_SCOPE_SUMMARY`），并可从 `tool.js`/`index.js` 导入同名策略函数；旧版块/导出纯函数在 `legacy.js`（`BEGIN_MARKER`、`END_MARKER`、`MEMORY_HEADING`、`ENTRY_PATTERN`、`formatEntry`、`buildManagedBlock`、`detectLineEnding`、`parseManagedBlock`、`removeManagedBlock`、`replaceOrAppendManagedBlock`、`LegacyBlockError`）；段落常量/渲染在 `prompt.js`；数值与条目规范在 `model.js`。
- 实现说明：共享 `shared/file-store.js` 提供锁、指纹复核和 UTF-8 文本原子写；本包对旧版 `AGENTS.md` 的逐字节改写、权限保持与二进制迁移备份另用 `store.js` 导出的 `atomicWriteBuffer`（同目录随机临时文件 + 校验权限 + 原子重命名），未修改共享 helper。`memory.json` 与 `.bak` 的 JSON 提交使用共享 helper 后再 `chmod 0600`（Windows 忽略）。

## 生效时机与卸载

- 写入工具或面板：下一次 DSH 组装/下一回合生效；当前正在进行的模型输出和已经发送的历史正文不会撤回。
- 面板刷新（GET）或插件重载/重新启用会重读磁盘，使外部手工编辑生效；普通读取（例如工具 `list`）只读已提交快照，不静默重载磁盘。
- 关闭 `agent-memory` Loader 行或卸载：注销 `memory` 工具、guard 和路由，释放每个 Agent 的段落/许愿者隐藏注册；DSH 在仍在运行的会话下一回合按 `retirement` 追加退役通知。**`memory.json` 与 `.bak` 保留**，记录不清空，重新启用立即恢复注入。新会话从未收到段落，不会收到退役通知。面板关闭状态应显示“记录保留，未注入任何会话”。
- 卸载本 bundle 同样保留 `memory.json`；本次改造不再依赖 `AGENTS.md` 中是否存在旧块。

## 安全

- 记忆写入只通过显式 `memory` 工具调用或面板操作，会出现在会话/操作记录中。
- 非受管内容不被改写：除迁移和离线导出的受管块字节外，`AGENTS.md` 的块外字节一律保持原样；正常读写完全只碰 `memory.json`/`.bak`。
- 损坏文件、损坏备份、损坏旧块都不会被自动重建或覆盖；失败关闭。
- 许愿者不注入正文、不显示工具，guard 与 execute 双重拒绝；子代理只可 `list`；身份无法确认全部拒绝。`tools.guard` 仍为全局权威边界。
- 记忆内容不发送到任何外部服务。研究员等 persona 关于外部内容不得触发记忆写入的约束继续适用于模型侧提示。
- 迁移备份位于 `$DSH_HOME/ck-plugin-suite/memory-backup/AGENTS.pre-0.8.0.md`，与主记忆同目录树，目录为私有。

## 测试

```powershell
node plugins/agent-memory/test/store.mjs
node plugins/agent-memory/test/tool.mjs
node plugins/agent-memory/test/route.mjs
node plugins/agent-memory/test/wiring.mjs
```

- `store.mjs`：模型/渲染、v1 校验、CRUD、revision、200 条/500 字符/32KiB 新上限、缩短删除修复、双 store 与 4 个独立进程并发 save、revision/外部修改冲突不覆盖、损坏不注入不覆盖、`.bak` 保留与显式恢复、正常/空块/损坏块/中断合并/回滚再升级迁移幂等、离线导出器（函数与真实 CLI）和块外字节/CRLF/权限保持。
- `tool.mjs`：工具 schema/描述/输出新语义、`memoryScopeOf` 全策略表、普通/研究员/写作/side/自定义可读写、wisher/subagent/未知拒绝、guard 与 execute 双重边界、无 `AGENTS.md`/64KB 文案。
- `route.mjs`：GET/POST 成功字段、`usage` 新字段、save/update/forget/clear/restore-backup、`expectedRevision` 冲突 409、外部修改经 GET 刷新、损坏诊断+备份恢复、无备份/阻塞迁移错误体、旧预算字段删除。
- `wiring.mjs`：真实 `apply` 注册 `agents`/`systemPrompt` 注入、已有 Agent 和 `agent/created` 的按作用域安装、wisher 隐藏、不注册全局段落、动态文本与 `{{unknown}}` 字面量、save/update/forget/clear 后下一次组装替换通知、卸载退役通知、新 Agent 无注入、重新启用恢复、损坏不注入与恢复。
- 所有测试只使用临时目录，不触碰真实 `$DSH_HOME`。wiring 测试会临时设置 `DSH_HOME` 并在结束时恢复。
