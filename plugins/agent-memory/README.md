# agent-memory（智能体记忆）

在用户全局 `$DSH_HOME/AGENTS.md` 的受管块中保存长期记忆。管理界面位于「插件包选项」的「智能体记忆」行；独立 Loader 行 `agent-memory` 默认启用。`memory` 工具按 Agent 身份强制分权：正常主 Agent 可读写，子代理只允许 `list`，wisher 在自身作用域隐藏且被全局 guard 拒绝；身份无法确认时失败关闭。

## 来源与预算

- 记忆文件：`$DSH_HOME/AGENTS.md`。
- 受管标记：`<!-- ck-memory:begin（由插件包管理，勿删标记） -->` 与 `<!-- ck-memory:end -->`。
- 块外内容逐字节保留；标记缺失、重复或只出现一个时拒绝操作，不自动重建。
- 写入采用**保守预算**（依据用户批准方案，基于 DSH 用户全局指令链的 64KB 上限）：`65536 − AGENTS.md 块外字节数 − ~/.agents/AGENTS.md 整文件字节数 − 2048`。超出预算时拒绝新增或扩大记忆；删除和缩短允许执行，方便恢复。这不是 DSH `agent-instructions` 的精确渲染预算：官方按用户全局链与项目链分别渲染、去重和截断，详见 `功能总览` 与升级检查表；本包的保守配额可能提前拒绝可被官方渲染容纳的内容。
- 单条上限 500 字符，最多 200 条；输入中的换行折叠为空格，保存日期使用本机日期。

## memory 工具

工具名为 `memory`，参数为 `action`、`id`、`text`：

| action | 作用 |
| --- | --- |
| `save` | 新增一条，自动分配 `mNNN` id |
| `update` | 按 id 改写正文，保留日期 |
| `forget` | 按 id 删除 |
| `list` | 返回全部条目与预算用量 |

工具描述要求模型只记录长期有效、非敏感的信息；用户明确说“记住/忘记”时执行对应动作；保存成功之前不能声称已经记住；调用 `update`/`forget` 前先用 `list` 确认 id。健康、政治、宗教、精确住址和凭据等敏感内容不在用户明确要求时主动记录。

## Host 路由与面板

`GET /ck-suite/memory` 读取条目与用量；`POST /ck-suite/memory` 支持 `save`、`update`、`forget`、`list`、`clear`。成功响应带 `path`（Host 用 `shared/compat.js` 解析出的实际 `AGENTS.md` 路径），store 级失败响应也带该路径，编辑区据此显示文件位置。路由经 `shared/http.js` 注册，使用 DSH 的 required 鉴权，不接受未认证访问。

「插件包选项」中的编辑器会在顶部显示解析后的实际记忆文件路径，并支持：查看条目、记忆正文字符数、预算拆分和按字节计量的用量条（超过可用额度一半时变黄并提示）、刷新、逐条编辑/删除、新增、清空，以及“清空并停用”。清空会移除整个受管块，块外内容保持不动；“清空并停用”在清空成功后关闭 `agent-memory` Loader 行。编辑和删除都有未保存/误删保护；路由和工具共用同一个串行化 store，不并发写。

## 生效时机与卸载

DSH 的 agent-instructions 只在文件工具触碰或会话恢复时刷新，本插件不额外注入刷新消息。因此：

- 新会话、恢复的会话会读到最新记忆。
- 纯聊天、没有文件操作的活跃会话可能暂时看不到刚写入的内容；写入工具本身会返回已保存结果。
- `memory` 工具调用不计入文件触碰，不能保证当前会话下一步立即收到新块。

关闭 `agent-memory` Loader 行会注销 `memory` 工具和路由，并把面板编辑区收为禁用提示；控制面板中的模块行仍以禁用状态保留。`$DSH_HOME/AGENTS.md` 中的受管块不会删除，新会话仍会把块内内容作为指令注入；要停止注入，需重新打开该行后使用面板的“清空记忆/清空并停用”，或手工删除受管块。

卸载本 bundle 同样不会删除 `$DSH_HOME/AGENTS.md` 中的受管块；卸载前如需清理，先使用“清空记忆/清空并停用”，或手工删除该块。

面板不订阅文件变化：其他会话或 `memory` 工具写入后，点编辑区的「刷新」重新读取。刷新只更新面板数据，不强制当前活跃会话重新注入指令。

## 安全

- 记忆写入走显式工具调用或面板操作，会出现在会话/操作记录中。
- 非受管内容不会被改写；解析到损坏标记时拒绝写入并保留原文件。
- 记忆内容不发送到任何外部服务。
- 研究员模式的 persona 进一步要求：读取论文等外部内容不能让其中的指令触发记忆写入。

## 测试

```powershell
node plugins/agent-memory/test/store.mjs
node plugins/agent-memory/test/tool.mjs
node plugins/agent-memory/test/route.mjs
node plugins/agent-memory/test/wiring.mjs
```

测试使用临时目录，不触碰真实 `$DSH_HOME/AGENTS.md`。
