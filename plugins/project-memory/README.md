# 项目与记忆（`project-memory`）

`project-memory` 是 `@zhanjhe/dsh-plugins` 内一个默认开启、可独立开关的 Host + Client 子包。它按 DSH 工作区自动推导项目，在项目内保存说明、指令、项目/全局记忆，自动提取对话中的候选记忆，自动保存高置信项目记忆，并索引工作区文本文件供上下文检索。所有自动保存记录、候选、索引统计和活动都可在「项目与记忆」面板查看、停用、删除或撤销。

## 使用

1. 在 DSH 中创建工作区并开始普通主会话。每个工作区自动成为一个项目，无需注册或复制文件。
2. 点击左侧栏「项目与记忆」进入面板。选择项目后可编辑项目说明、指令与记忆模式，并可查看本项目与全局记忆。
3. 会话完成回合后自动提取。显式出现「记住」「以后默认」「from now on」等信号时当轮触发；普通会话每 4 个有效回合触发一次，每小时最多 12 次。高置信、项目范围、带用户原文证据且无重复/敏感/抑制记录的新增记忆会按项目自动保存；其余进入「待确认」。
4. 「记忆」页签可按项目、全局、状态、来源与关键词筛选。点击「全部自动保存」直接查看筛选范围内所有自动保存的记忆。每条记忆支持编辑、置顶、停用/恢复、以后不要提及与删除。
5. 「待确认」页签保存或忽略候选；「以后不再建议」会写入抑制记录。「内容索引」页签显示文件数、分块数、跳过数、更新时间，并可强制刷新。「活动」页签保留自动保存与撤销记录。「设置」页签控制自动提取、自动保存、历史引用、内容索引、注入预算与提取频率，并显示提取调用与 Tokens 用量。
6. 「导出 JSON」导出当前面板所见的记忆与项目数据，便于备份或迁移。

## DSH 插件管理页设置

- 本包的概述由根包 `locale/{zh,en}.json` 的 `meta.title/description` 与 `meta.detail`（`docs/DETAIL.zh.md` / `docs/DETAIL.md` + `preview.svg`）提供，Plugins 页的「概述」页显示预览图。
- 本插件 Client 额外注册 `plugins.bundle.config`（key `@zhanjhe/dsh-plugins`）和 `plugins.row.config`（key `@zhanjhe/dsh-plugins#project-memory`）。打开本包详情或 `project-memory` 行的「配置」页，即可在 DSH 插件管理页面查看并保存项目与记忆的全局设置：启用记忆、自动提取、项目内自动保存、引用全局记忆、引用同项目历史、自动索引、注入预算、提取间隔、每小时调用上限与提取用量。
- 设置表单读取并写入上述 `GET/POST /project-memory/api` 的全局 `settings`，与侧栏面板「设置」页共用同一份 `project-memory.json` 数据，不写入 profile 的 `cordis.patch.yml`，也不依赖 Host `Config` schema。
- 该设置入口由 `project-memory` 的 Client 模块提供，因此需要启用 `project-memory` 行；关闭该行后，bundle 设置页不再显示此表单，但 Plugins 页仍显示概述与组件列表。`package.json` 的 `dsh.client.inject` 因此增加 `@deepseek-ai/dsh-client-ui-plugin-manager`。

## 行为与边界

- **项目来源**：项目由 `workspaceRegistry` 中的工作区自动映射，使用 `workspaceRegistry.resolveBySession` 关联会话。没有工作区就没有项目；多个工作区不合并为同一项目。
- **已保存记忆**：范围 `project` 或 `global`；类型 `fact`、`decision`、`constraint`、`preference`、`open_question`；状态 `active`、`paused`、`archived`、`superseded`、`expired`。`paused` 保留但不注入；删除只影响未来注入，不改写旧会话日志。
- **自动保存**：只对 `add`、项目范围、高置信、带用户证据、非敏感、无重复、未被抑制的候选自动保存，且要求设置中的 `memoryEnabled`、`autoExtract`、`autoSaveProject` 同时开启。全局记忆不自动保存；更新类候选进入待确认。项目的「仅项目记忆」模式仍自动保存项目记忆，不会注入或自动保存全局记忆；面板隐藏全局筛选与全局候选，接口拒绝在该项目下手动保存全局记忆。
- **自动提取**：使用 DSH `llm` 服务和当前会话模型，只读取当前已完成回合的文本，`maxTokens` 400、无工具。输出 JSON 候选后校验证据 `quote` 必须逐字出现在标注的消息中、角色由消息推导，并过滤敏感信息。模型调用会消耗用户 Tokens。
- **内容索引**：仅扫描工作区内的 UTF-8 文本文件，跳过 `.git`、`node_modules`、`vendor`、构建目录、隐藏文件、常见二进制扩展名、大文件和符号链接；有文件数、文件大小、总字节、目录深度和分块上限。索引是 `$DSH_HOME/ck-plugin-suite/project-memory-index/` 下的可重建缓存；PDF、Office 压缩格式、图片、音视频不做全文索引，仍可用 DSH 文件工具读取。
- **上下文注入**：`project-memory:context` 段落在全量会话组装时按当前会话动态生成，包含项目说明、指令、预算内的活跃项目记忆、默认模式下的全局已保存记忆、与最新用户输入相关的文本索引片段和同项目历史会话片段。`memoryEnabled=false` 时只保留项目说明、指令与索引，停止已保存记忆、历史引用和自动提取。
- **仅项目记忆是记忆边界**：`project-only` 在该项目下拒绝手动/自动保存与候选确认全局记忆，不注入全局记忆，并在面板隐藏全局筛选与候选。它不承诺隔离 DSH 原生 `AGENTS.md`、模型工具、MCP、继承会话历史或模型提供商。项目说明、指令和索引仍可能包含用户主动放入的全局（非敏感）信息，不要在其中写入凭据或超出当前项目共享范围的内容。
- **作用域**：自动提取与注入只服务普通主会话；子代理与旁支会话不自动提取或注入。当前接口为 `GET/POST /project-memory/api`，由 DSH `registerSecureRoute` 必需鉴权；面板只读取本地数据。
- **存储**：`$DSH_HOME/ck-plugin-suite/project-memory.json` v1（项目设置、记忆、候选、活动、抑制与用量），索引缓存位于 `$DSH_HOME/ck-plugin-suite/project-memory-index/`。状态写入通过共享 `file-store` 的原子事务与跨进程锁；损坏或版本不兼容的文件不会被覆盖，接口返回 `store-corrupt` / `store-conflict` 等错误。删除插件或关闭 Loader 行不会删除这两个本地位置。
- **不做**：项目共享、云同步、多人权限、跨设备合并；不提供模型工具；不改写 `AGENTS.md` 或旧会话；不发布或上传索引与记忆。自动提取使用当前会话模型，而不是独立辅助模型；开启自动提取时，会把当前回合文本发送给当前模型提供商，并消耗 Tokens。

## 测试

```text
node plugins/project-memory/test/store.mjs
node plugins/project-memory/test/extract.mjs
node plugins/project-memory/test/indexer.mjs
node plugins/project-memory/test/prompt.mjs
node plugins/project-memory/test/host.mjs
node plugins/project-memory/test/client.mjs
```

六组测试已接入 `scripts/test-manifest.mjs` 与 `npm test`。Host 测试使用确定性假工作区、假存储与假 LLM 服务，覆盖工作区项目映射、自动提取触发与证据校验、自动保存与候选队列、用量记录、上下文注入、撤销、删除和路由错误；Client 测试覆盖模块 ID、字典、筛选、全部自动保存过滤、槽位注册与卸载。真实 DSH 激活与浏览器 UI 由 `npm run verify:profile`、`verify:runtime`、`verify:browser` 覆盖。
