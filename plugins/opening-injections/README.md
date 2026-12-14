# 上下文洞察（@local/opening-injections）

在 DSH 会话标题栏加一个入口，用来查看这次对话开局时模型收到了哪些提示词，以及整个会话里上下文如何增长、压缩和被工具占用。

## 用法

1. 打开任意会话（新建的、进行中的、已归档的都可以）。
2. 在会话标题栏右侧点「上下文洞察」，卡片占满窗口可用区域。
3. 卡片分三个标签：

**概览**

- 上下文统计：当前 prompt token、窗口上限、缓存命中率、步骤数与压缩次数。
- 开局注入的四个统计块：系统提示词、运行时上下文、注入消息、工具 schema 的字符量。
- 系统提示词（按 `system/message` 的 `source.sections` 累计重建生效文本；旧日志回退 `request/header.system` 或整段 `system/message`）。
- 运行时上下文快照的每条命名分片。
- 注入消息：每条带来源标签、产生它的包、轮/步位置、时间和正文；`agent-instructions` 额外列出具体指令文件路径。
- 工具 schema：本次请求里模型可见的工具名。
- 开局之后的注入：折叠显示，只有预览。

**时间线**

- 每个步骤一根堆叠柱，显示 prompt token 的分类构成。
- 柱高按上下文窗口或本会话最大值归一；点击柱子切到该步骤明细。
- 压缩、系统提示词变化、工具 schema 变化、模型切换会在步骤上打标记。
- 只返回最近 200 步；更多步骤显示截断提示。

**明细**

- 选择任意步骤，查看该步骤的 prompt 构成。
- 分类：系统提示词、指令、运行时上下文、技能、工具 schema、历史消息、工具结果、注入、压缩摘要、附件、未归因。
- 每条显示来源、字符数、估算 token 与预览；工具 schema 按大小排序。

每个文本框右上角有「复制」按钮；标题栏的「打开 AGENTS.md」通过 `ctx.remote.desktopFiles.open` 用系统默认应用打开 `$DSH_HOME/AGENTS.md`。插件本身只读该文件。

按 Esc、点关闭或点卡片外关闭。

## 数据来源

- 全部来自本地会话日志，通过 `ctx.sessionQuery.readSession()` 读取。不发往任何外部服务。
- 运行中会话读实时状态，历史或已归档会话读持久化日志。
- 系统提示词来自 `system/message` 的 `source.sections` 累计重建（旧日志回退 `request/header.system` 或整段 `system/message`）；工具 schema 来自 `request/header`；窗口上限来自 `request/context`；实际 prompt token 来自 `assistant/message.usage`。
- 压缩来自 `compaction/prune`、`compaction/start`、`compaction/summary`、`compaction/end`。
- 插件不改写会话日志，不注册任何模型可见内容。

## Token 口径

- 实际值：`inputTokens + cacheReadTokens + cacheWriteTokens`，缺失时用 `totalTokens - outputTokens`。
- 分类 token 是估算：先按字符/JSON 长度算权重，再按实际 prompt token 归一化，保证分类之和等于实际值；差值记入「未归因」。
- 缺少 provider usage 时整步标记「估算」，用字符数兜底。估算值不用于计费；费用看 `token-usage`。

## 限制

- 系统提示词只返回生效章节拼接后的整段文本；虽然有 `source.sections` 的 name/order，UI 不按 section 拆分，也不展示替换/退役通知，因此字符数可能小于模型看到的全部 system 消息。AGENTS.md 指令仍包含在这段文本里，只有出现独立指令消息时才单列「指令」。
- `request/header` 只在请求系列开始时出现；工具 schema 使用最近一次快照。系统提示词在每次 `system/message` 到达时累计更新，变化时在步骤上标记。
- 老格式会话（持久化层要求迁移的日志）会让这次读取失败，卡片显示失败原因和「重试」。
- Host 路由统一经 `shared/http.js` 注册，由 DSH WebServer 的 required 鉴权与 Connection 来源检查拦截未认证请求。插件没有写入接口，返回内容不含凭据。
- live 会话的数据可能不完整，面板会提示；打开或刷新时重新读取。

## 停用

在 设置 → 插件 里关掉本插件：标题栏入口和卡片消失，Host 端 HTTP 路由注销，不再读取会话日志。
