# 生成式界面（`generative-ui`）

`generative-ui` 是 `@zhanjhe/dsh-plugins` 内一个默认开启、可独立开关的 Host + Client 子包。主模型完成一次正常回答后，它用当前会话模型额外生成一份白名单声明式界面描述（`genui/v1`）；Host 解析并校验后，Client 用固定的 React 组件库把卡片、图表、表格和交互控件显示在该回合下方。**它不执行模型生成的代码，不使用 WebView、iframe、`eval` 或任意 HTML。**

## 使用

- 正常与主模型对话并完成回合。插件会在回答下方显示一个带标题的「生成式界面」卡片；没有可视化价值时模型可返回 `useUi:false`，此时不显示卡片。
- 卡片标题右侧显示本次额外 Tokens；卡片内部可包含多个组件。`tabs` 可点击切换页签，`slider` 可拖动并显示当前值；二者只保存组件局部状态，不改变会话或文件。
- 模型调用失败、描述不是合法 JSON、或没有可用组件时：原回答仍作为普通 Markdown 显示，不显示原始 JSON；失败与无效描述都会显示一行纯文本回退。没有配置自动重试。
- 关闭 DSH Plugins 页的「生成式界面」行后，监听、模型调用、路由与 Client 入口全部停止。关闭不会删除已保存的界面描述与用量。

## 协议（`genui/v1`）

模型调用要求只输出：

```json
{"useUi": false}
```

或：

```json
{
  "useUi": true,
  "summary": "纯文本回退说明",
  "spec": {
    "schema": "genui/v1",
    "title": "标题",
    "layout": "stack",
    "components": []
  }
}
```

- 根字段：`schema` 必须为 `genui/v1`；`title` 最多 120 字符；`layout` 为 `stack`、`grid`、`row`；`components` 最多 8 个；可选 `fallbackText`。
- 白名单组件与参数：
  - `card`：`title`（80）、`body`（1000）、`badges`（最多 4 个、每个 24）、`tone`。
  - `stat`：`label`、`value`、`unit`、`delta`、`trend`（`up`/`down`/`flat`）、`tone`。
  - `bar-chart`：`title`、`data:[{label,value}]`（最多 8 点、非负）、`unit`。
  - `line-chart`：`title`、`series:[{name,points:[{x,y}]}]`（最多 4 条、每条 2–12 点）、`unit`。
  - `table`：`title`、`columns:[{key,label}]`（最多 6 列、key 仅字母数字下划线）、`rows`（最多 10 行、每格 80）。
  - `tabs`：`title`、`tabs:[{id,label,components}]`（顶层最多 5 个页签、每个最多 4 个嵌套组件），禁止嵌套 tabs。
  - `slider`：`label`、`min`/`max`（-10000 到 10000）、`step`、`value`、`unit`、`description`、`tone`。
  - `progress`：`label`、`value`（0–100）、`detail`、`tone`。
  - `callout`：`title`、`body`、`tone`。
  - `steps`：`title`、`steps:[{label,description,status}]`（最多 8 步、status 为 `pending`/`active`/`done`/`error`）。
- `tone` 只允许 `neutral`、`info`、`success`、`warning`、`danger`。未知组件被丢弃；未知字段（如 `html`、`url`、`script`）不会进入保存结果。数值字段必须是 JSON number，字符串/布尔/空值不会做强转；范围/数量/字符长度全部归一或拒绝；折线坐标限制在 ±1e12 内；表格列名拒绝 `__proto__`/`constructor` 等原型链键，行对象使用无原型字典；重复或冲突的页签 id 自动加后缀去重。没有可用组件的 spec 视为无效。

## 安全与降级

- **固定渲染器**：Client 的 `ComponentView` 只按白名单类型分发到内置 React 函数；没有动态组件导入、反射、`eval` 或 `Function`。所有模型文本经 React 文本节点渲染，SVG 只画固定折线/圆点，CSS 动画关键帧为包内静态字符串。
- **界面边界**：不加载外部图片/字体/脚本/URL，不发起额外网络请求，不访问文件，不向模型开放工具，不改变 `AGENTS.md` 或会话事件。用户交互仅在 `tabs` 的局部 active 状态、`slider` 的局部 value 状态和 `progress` 的局部动画宽度。
- **无值的输出**：`useUi:false` 不显示卡片，但保存 `status: 'none'` 终态记录（含本次 usage）让 Client 停止轮询。合法 `useUi:true` 但 spec 无效时，记录 `status: 'fallback'` 与最多 400 字符的 `fallbackText`；Client 只显示这行纯文本，主回答仍完整保留。
- **模型调用失败 / 无当前模型**：记录 `status: 'fallback'` 与默认纯文本回退，主回答保留；若适配器在错误前已回报 usage，则该 usage 随错误入账并保存在记录中，否则为 0；只把失败调用计入账本，不自动重试。`prepareCall` 取消会统一识别为 aborted，不会误记失败或写入回退。终态记录到达后 Client 立即停止轮询。
- **主题**：Client 以 `--dsw-alias-bg-layer-1/2`、`--dsw-alias-border-l1/l2`、`--dsw-alias-label-primary/secondary`、`--dsw-alias-brand-primary` 与状态色 token 为主，并在无主题变量时保留同色系 CSS fallback；不引入第三方 UI 库或额外 CSS 文件。

## 模型调用与 Tokens

- **触发**：Host 监听 `session/event` 的 `turn/end`，只在 `completed` 的普通主会话触发；排除 `origin: 'subagent'|'side'` 与 `delegationDepth > 0`。只有 `source.kind === 'user'`（旧日志无 source 时兼容）的真人用户消息会被跟踪，`agent.inject`/目标续行等合成消息不会误触发；`session/disposed` 会按会话中止在途调用并防止释放后写入。
- **调用**：使用当前会话模型或 `agentDefaultModel.currentSelection()`；`llm.prepareCall` 后以 `maxTokens: 800`、`temperature: 0`、无工具、`purpose: 'generative-ui.generate'` 执行一次短调用。提示词优先保留最新用户消息与最终助手回答，单条长消息保留开头和结尾，整体在 6000 字符预算内按最近消息选取；不追加会话事件、不改写主回答。
- **独立账本**：`$DSH_HOME/ck-plugin-suite/generative-ui.json` v1 保存 `usage`（`calls` 总调用、`failedCalls` 失败调用、输入/输出/cache 读写/总 Tokens、`lastAt`）与最多 200 条记录；`totalTokens` 优先用模型回报总额，缺失时回退为 input+output+cacheRead+cacheWrite；记录状态为 `ready`（有效 spec）、`fallback`（纯文本回退）或 `none`（合法无界面），每条都保存自己的模型、Tokens、时间与会话/回合来源。有效 `useUi:false` 保存 `none` 并计入调用和 Tokens；无效 JSON 或无效 spec 写入 `fallback` 并额外计入失败调用；调用失败写入 `fallback`，若失败前有 usage 则一并入账，否则 Tokens 为 0。付费调用后的账本提交失败会有限重试，并记住该回合避免重复调用。
- **路由**：`GET /generative-ui/api?sessionId=<id>&turn=<turn>`，`turn` 可省略取该会话最新记录；返回 `{ok, usage, record}`。由 DSH `registerSecureRoute` 必需鉴权保护，仅支持 GET，其他方法返回 405。

## Client 位置与轮询

- 注册 `conversation.chat.turnTail`（id `generative-ui`，order 90），与 Follow-up 的 order 110 相邻。组件读取 owner 的 `turn`、`sessionId`，仅在轮次已关闭且原因 `completed` 时请求。
- 对生成尚在进行的记录做约 90 秒的有界退避（40 次、间隔最多 2.5 秒），5xx/网络错误继续重试、4xx 立即结束并显示「暂时无法读取」而不是超时；1.2 秒后显示「正在生成界面…」，仅在重试耗尽后显示超时文本；卸载取消计时器。任何终态记录都会停止轮询。组件不读取其他插件 DOM、不使用 `dangerouslySetInnerHTML` 注入模型文本（仅用于包内静态 CSS 关键帧）。
- `tabs` 使用 `role="tablist"`、`role="tab"`、`role="tabpanel"`、`aria-selected`/`hidden`，带 roving `tabIndex`、左右/Home/End 键切换与焦点移动；在 React 提供 `useId` 时补齐唯一 `aria-controls`/`aria-labelledby` 关联。`slider` 使用原生 `input[type=range]`、`aria-label` 与 `aria-valuetext`；`progress` 使用 `role="progressbar"` 与 `aria-valuemin/max/now`；柱状图/折线图提供包含数据的 `role="img"` 文本摘要。
- 窄容器下 grid 使用 `minmax(min(220px, 100%), 1fr)`，柱状图容器允许横向滚动，避免 8 柱或窄侧栏撑破。

## 测试

```text
node plugins/generative-ui/test/schema.mjs
node plugins/generative-ui/test/store.mjs
node plugins/generative-ui/test/host.mjs
node plugins/generative-ui/test/client.mjs
node test/llm.mjs
```

四组插件测试覆盖协议解析/白名单/字段丢弃/数值与数量边界、ready/fallback/none 存储保留与损坏拒绝、完成回合触发/去重/中止忽略/Tokens 账本/失败文本回退/路由，以及 Client 注册、slider 的本地值/aria-valuetext、tabs 的局部状态与键盘焦点移动。真实宿主激活与浏览器加载由 `verify:runtime` / `verify:browser` 覆盖；真实浏览器门禁没有模型凭据，不会渲染带模型回答的 turnTail 卡片。
