# session-export（导出会话）

在会话头部现有 utility 最左侧显示「导出会话」按钮。菜单含「导出会话正文为Markdown」「导出会话正文为长图片」「复制交接摘要（Markdown）」「保存交接文件并显示路径」：前两项把同一结构化文档以 `text/plain` / `image/png` 写入系统剪贴板；摘要两项调用 `session-summary` 的鉴权路由，复制 Markdown 或保存 Host 受管交接文件。保存文件不要求剪贴板权限；摘要功能关闭/路由 404 时提示不可用。

## 入口与交互

- 位置：`conversation.session.header.utilities`，id `session-export`，order -20（现有第一个 utility `session-panel` 为 -10），落在会话标题栏右侧红框位置。
- 菜单与提示：`shell.overlay` 中的 `session-export.menu`、`session-export.toast`；不修改其他插件的 DOM 或样式。
- 支持点击菜单外、Esc、窗口尺寸/滚动变化关闭；方向键、Home/End 移动；关闭或选择后焦点回到按钮。
- 导出进行中按钮禁用并显示「导出中…」；成功和失败用不同语气提示，Toast 4 秒自动消失。
- 无会话或 blank Session 不显示。关闭 `session-export` Loader 行会同时卸载 Host 路由与 Client 的按钮、菜单、提示并中止在途导出。

## 导出内容口径

文档的 `version` 为 1，由 Host 从完整逻辑会话日志生成，并与 `sessionQuery.readSurface` 返回的当前有效 surface 序号取交集；已被 `surfaceOp: replace` 或其他 surface 规则隐藏/替换的消息不进入文档：

| 输出 | 来源与规则 |
| --- | --- |
| 标题、基本信息 | 标题优先 `sessionQuery.readTitle`，空或失败时取日志最新 `session/title`；基本信息为导出时间（浏览器本地时间）和会话 header 的 `cwd` |
| 用户消息 | 仅 `user/message` 且 `source.kind === 'user'`（兼容旧日志缺 source）；只取 text 块，排除注入上下文 |
| 助手正文 | `assistant/message` 中所有 `type: 'text'` 的非空块（兼容旧字段 `kind`），保持出现顺序；一个消息多个文字块按两空行连接 |
| 回合状态行 | `turn/start` / `turn/end` 的时间与原因：只有 `completed` 才显示「已完成，用时 X分Y秒」「已完成」并计时 `max(1000, end - start)`；`aborted`/`interrupted`/`forked` 显示「已停止」；`error`/`blocked`/`max-tokens` 及未知原因显示「处理失败」；停止与失败不显示耗时；尚无 `turn/end` 显示「进行中」 |
| 已编辑文件 | 每轮最新 `workspace/changes` 事件的 seq；浏览器调用官方鉴权路由 `api/changes.summary?sessionId=<id>&seq=<seq>`，输出「已编辑 N 个文件 +A -D」与全部文件路径、各文件增删行数或「二进制」「过大」；摘要失败、缺失或文件为空时省略该块 |

以下内容不会进入导出文档：`reasoning` 思考块、`tool-call` 名称/参数、`tool/result` 结果、system/developer 消息、request/header 与 request/context、上下文注入（agent-instructions、runtime-context 等）、命令/运行时事件、图片或附件二进制、子智能体与旁支会话内容、已被当前 surface 替换/隐藏的任何消息。

一个只含流程活动（仅 reasoning / tool-call / tool-result）且没有正文、没有失败、没有改动文件摘要的回合会被省略；失败或停止的回合即使没有文字也保留状态行。回合内消息保留 durable 顺序（用户／助手／用户插话／助手……），Markdown 与 Canvas 在角色变化时另起标题，不把同角色消息重新分组。子会话若从侧栏/会话列表作为独立会话打开，则导出该会话自己的逻辑日志；不会自动合并子智能体会话。

## Markdown

- 标题为一级标题，元信息为无序列表。
- 每轮先输出 `## 用户`（用户文本按引用块输出），再输出 `## 助手`：加粗状态行、原样保留的助手 Markdown 正文、加粗的改动文件标题与文件列表。
- 没有改动摘要时不出现「已编辑」块；标题为空时使用当前语言的「未命名会话」。
- 输出以单个换行结尾；只写剪贴板，不写 Host 文件。

## 长图片

- 由浏览器 Canvas 2D 直接排版 `view`，不抓取 DOM、不把 HTML 放进 SVG `foreignObject` 再栅格化，也不依赖第三方渲染库。
- 固定 800 CSS px 宽，高度随内容增长；浅色文档风格：标题、元信息、用户消息圆角块、状态行、Markdown 标题/段落/项目符号与编号列表/代码块/引用/表格/分隔线、改动文件卡片。
- 行内 Markdown 标记会去掉并显示其可见文字（链接保留标签，图片保留 alt 文字，行内代码保留内容）；原始 HTML 作为文本绘制，不解释执行。
- 倍率依次尝试 `2 → 1.5 → 1`；要求画布单边不超过 30,000 px、面积不超过 160,000,000 像素。都放不下时返回「过长」错误并提示改用 Markdown，不会静默截断。
- 列表项保留每项的嵌套层级、圆点/数字类型、有序起始编号和分隔符（例如 `3.`、`4)`）；缩进依据原始空白栈确定，兄弟项对齐，子项缩进绘制。
- 输出 PNG（无透明背景）写入剪贴板。

## 剪贴板与错误处理

- 支持 `ClipboardItem` 且 `navigator.clipboard.write` 可用时，在点击处理后立即发起延迟写入（`ClipboardItem` 的值是 Promise<Blob>），保留用户激活；写入失败时用已生成的文本或 PNG 再尝试 `writeText`/`write`。
- 不支持延迟写入时先生成结果，再写剪贴板。
- 同一时刻只执行一次导出；进行中的重复触发返回同一个 Promise。选另一项不会中断当前导出。
- 复制摘要仍使用同一剪贴板控制器并报告 `toastSummaryCopied`/`errorClipboard`；保存交接文件不占剪贴板，成功提示携带 Host 返回路径（`toastSummarySaved`）并自动消失，路径过长时在提示中换行。
- 结果提示键：`toastMarkdown`、`toastImage`、`errorRead`、`errorEmpty`、`errorTooLarge`、`errorRender`、`errorClipboard`；仅最后成功写入才显示成功。
- 插件销毁时中止读取（`AbortController`），不显示迟到的成功/失败提示。

## Host 路由

```text
GET /ck-suite/session-export?session=<id>
```

- 经 `shared/http.js` 的 `registerSecureRoute` 注册，DSH `webServer` required 鉴权由 Connection 处理；JSON 响应带 `cache-control: no-store`。
- 缺 session 参数：400 `missing-session`；session 超过 512 字符：400 `invalid-session`；非 GET：405 `method-not-allowed`；会话不存在：404 `session-not-found`；其他读取异常由 helper 脱敏为 500。
- 成功返回 `{ ok: true, document: { version, session: { id, title, cwd, createdAt }, turns: [{ turn, status, durationMs, messages, changesSeq }] } }`。
- 只读日志，不缓存、不写回会话、不写文件、不调用模型。导出内容只返回给已鉴权的同源浏览器。

## 文件

- `index.js`：Host 路由与处理函数。
- `extract.js`：纯函数，把会话日志整理成导出文档；无 I/O。
- `client.js`：浏览器模块，头部按钮、`shell.overlay` 菜单与提示、文档视图、Markdown 生成、Canvas 长图、剪贴板控制器。
- `locale/{zh,en}.json`、`icon.svg`：DSH 插件页元数据。
- `test/{extract,route,client}.mjs`：提取、路由、浏览器控制器与 Canvas 排版/换行单测。

## 测试

```powershell
node plugins/session-export/test/extract.mjs
node plugins/session-export/test/route.mjs
node plugins/session-export/test/client.mjs
```

全部通过后仍应运行仓库的 `npm test`、`git diff --check` 与架构审计。长图在真实浏览器渲染的验证方式：把 `client.js` 与测试视图加载到 Chrome，调用 `__test.renderLongImageBlob(view)`；目前单测只验证 Canvas 布局操作，不启动浏览器。
