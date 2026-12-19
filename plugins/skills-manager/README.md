# @local/skills-manager

`@zhanjhe/dsh-plugins`（ZhanJH的插件包）的一个子包。在 Harness Web UI 中以卡片方式浏览技能，分别控制「模型自动调用」与「用户可手动调用」，查看当前工作区范围、同名遮蔽和只读原因，并预览或打开技能文件。

## 功能

- 侧栏入口（`sidebar.panellist`，顺序 22）打开技能管理面板。
- 面板从 `GET /skills-manager/api` 读取当前范围；支持「全局」与「当前工作区」。当前工作区通过所选会话的 `sessionId` 查询，Host 用 `sessionQuery.observeSession()` / `readSession()` 解析目录后调用 `ctx.skills.list({ cwd })`。没有选中会话时切换当前工作区会在面板中显示本地化提示。
- 顶部统计：技能总数、模型可自动调用数、用户可手动调用数、有文件路径的技能数。
- 「自定义 Skill 目录」卡片仍只读展示 `customSkillDirs`。当前 DSH 0.3.0-rc.4 不把该字段作为可编辑设置暴露，页面提示去 profile 配置；增删表单已移除，也没有伪造编辑入口。
- 技能卡片使用两个独立开关：「模型自动调用」对应 `invocation.modelInvocable`，「用户可手动调用」对应 `invocation.userInvocable`。四种组合都可由 Host 表达并展示。
  - 点击开关只发送发生变化的那个布尔字段。Host 成功响应后，Client 使用响应中 `invocation` 的两个值更新卡片；在请求完成前保持旧值，不做乐观翻转。`note` 文案说明随包技能写入用户覆盖表、普通可写技能写入 frontmatter。
  - 「只读」徽标由 Host 返回的 `readOnly` 与 `readOnlyReason` 决定，原因是 `no-path`（无文件路径）或 `not-writable`（文件不可写）。`source === 'bundled'` 只作为来源展示，不再决定只读；可写的内置文件与覆盖表支持的随包技能都显示为可切换。
  - 每张卡片显示名称、说明、分组、来源、提供方、路径、`项目技能` 徽标（工作区范围的 `project-*` 来源）、`覆盖表` 徽标（`overrideSupported`）以及只读徽标。工作区范围下，同名的 `project-*` 胜出技能会显示「遮蔽同名全局技能」，全局基线对应的行带 `shadowedBy`，并列出被遮蔽的全局技能名称。
  - 工作区视图的 `skills` 是胜出后的有效列表；`globalSkills` 始终是全局基线。`customSkills` 是有效列表中 `bucket === 'custom'` 的技能，`projectSkills` 是 `bucket === 'project'` 的技能，其余归入 `global`。
  - 「预览」通过 `read` 拉取正文并在页面下方只读展示；「打开」先经 Host 校验路径，再调用 `ctx.remote.desktopFiles.open` 用系统默认程序打开；失败在页面显示错误。两者会把当前范围（工作区时带 `sessionId`）传给 Host。
- 搜索框按名称、描述、路径、卡片中文标题与分组过滤；来源筛选按 `source`（`project-dsh`、`project-agents`、`user-dsh`、`bundled`、`custom` 等）过滤。切换范围会清空来源筛选、预览和提示。
- 所有界面文案都在 `client.js` 的 zh/en 字典和 `locale/*.json` 元数据中；Client 保持独立包，不导入共享 Client 模块。

## 接口

Host 注册精确路由 `GET/POST /skills-manager/api`，经 `shared/http.js` 注册为 DSH WebServer required 鉴权；Connection 负责来源检查，共享层检查 JSON content-type。所有响应体都是 `{ ok: ... }`，错误带可读 `error` 和稳定 `code`。

### GET

查询参数可任选一组，不能同时给出冲突范围：

| 参数 | 含义 |
|---|---|
| 无 | 全局范围，调用 `await ctx.skills.list()`，不包含项目目录 |
| `cwd` | 当前工作区，调用 `await ctx.skills.list({ cwd })` |
| `sessionId`（别名 `session`） | 先用会话解析目录，再以该目录调用 `await ctx.skills.list({ cwd })` |
| `scope` | `global` 或 `workspace`；`scope=workspace` 还需要 `cwd` 或 `sessionId` |

`sessionId` 解析优先使用 `sessionQuery.observeSession()`：实时会话取投影中的当前工作目录，冷会话取头部 `cwd`，并在 `finally` 中释放 observation。没有 `observeSession` 时回退 `sessionQuery.readSession()`，再回退 `sessions.get()` / `agents.get()`。找不到会话或无法解析目录时返回 400 可读错误。同时给出 `cwd` 与 `sessionId` 会被拒绝。

响应：

```json
{
  "ok": true,
  "view": { "mode": "global|workspace", "cwd": "…|null", "sessionId": "…|null", "resolvedFrom": "global|cwd|session" },
  "skills": [],
  "globalSkills": [],
  "customSkills": [],
  "projectSkills": [],
  "shadows": [{ "name": "同名技能", "winner": {}, "shadowed": {} }],
  "roots": { "ns": "skill-filesystem", "customSkillDirs": [], "revision": 1 }
}
```

技能行字段：

| 字段 | 说明 |
|---|---|
| `name`, `description`, `whenToUse`, `source`, `provider`, `path` | 注册表摘要，缺失的字符串归一为空串 |
| `bucket` | `project`（`source` 以 `project-` 开头）、`custom`（`source === 'custom'`）或 `global`（其余） |
| `invocation` | `{ modelInvocable: boolean, userInvocable: boolean }`，来自注册表有效值 |
| `modelInvocable`, `userInvocable` | 与 `invocation` 相同的布尔扁平字段，供卡片直接读取 |
| `writable` | 对实际 `path` 做 `access(..., W_OK)` 的探测结果；无路径为 `false` |
| `overrideSupported` | provider 为 `ck-pack` 且路径位于随包 `skills/` 根内，可用覆盖表写入 |
| `writeMode` | `override`、`frontmatter` 或 `read-only` |
| `readOnly`, `readOnlyReason` | `readOnly = !(writable || overrideSupported)`；原因 `no-path`、`not-writable` 或 `null` |
| `shadowedGlobal`（仅有效行） | 工作区有效技能是否遮蔽了同名全局基线 |
| `shadowedBy`（仅全局基线行） | 遮蔽它的工作区技能摘要，或 `null` |

`globalSkills` 在工作区范围仍返回全局基线；`shadows` 只在有效行与全局基线同名但来源、提供方或路径不同时产生。自定义目录属于全局基线，但 `bucket` 为 `custom`。

### POST

POST body 为 `{ action, ... }`，支持：

| action | 参数 | 行为 |
|---|---|---|
| `refresh` | 无 | 直接返回 `{ ok:true }`，由 Client 重新发起 GET |
| `setInvocation` | `name`, `path?`, `modelInvocable?`, `userInvocable?`, `scope?`, `cwd?`, `sessionId?` | 按当前范围列表定位技能；至少给一个独立布尔开关。`path` 用于区分同名遮蔽时的具体文件。成功返回 `{ ok:true, name, path, invocation, modelInvocable, userInvocable, writeMode, registryRefreshed }` |
| `setEnabled`（旧版兼容） | `name`, `enabled`, 可选范围与 `path` | 仅本版保留：把旧 `enabled` 映射到两个独立开关后走同一写入路径；响应另带 `enabled`。新 Client 只用 `setInvocation` |
| `open` | `path`, 可选范围 | 校验 path 属于当前范围的技能且实际文件可写，返回 `{ ok:true, path }` 供 Client 打开。只读文件拒绝 |
| `read` | `name`, 可选范围 | 从注册表按当前范围加载正文，返回 `{ ok:true, name, content, truncated }`；正文最多 8000 个 Unicode 码点 |

`setInvocation` 也接受 `enabled`：只给 `enabled` 时映射到两个开关；与独立字段同时给出且不一致时返回 400，避免继续靠旧单开关误改。`scope` 可为 `global`、`workspace`，或含 `cwd` / `sessionId` 的对象；不写范围时为全局。范围含义与 GET 相同。

写入规则：

- **随包技能（`provider === 'ck-pack'` 且路径在仓库 `skills/` 根内）**：只写 `$DSH_HOME/ck-plugin-suite/skill-overrides.json`，不修改 `skills/` 文件。键为 `@ck-pack/<sha256(provider, name, 相对路径)>`；部分字段合并进已有条目，覆盖表跨安装目录和仓库更新保留。写入成功后通过 Cordis 事件 `ck-plugin-suite/skill-overrides-changed` 同步让 `skill-pack` provider 的缓存失效。
- **普通可写技能**：在目标文件的公共文件锁内重新读取当前字节，用 `yaml` 包的 Document AST 定位两个顶层布尔标量并只替换目标值或空值位置，再原子替换。锁覆盖整个读改写，所以两个窗口分别切换不同开关不会丢更新。文件锁按 `realpath` 后的真实路径获取；临时名由 `shared/file-store.js` 的 `atomicWriteFile` 随机生成，失败不会留下半截文件或临时文件。
- **只读技能**：无文件路径或实际文件不可写且无覆盖支持时返回 400；不尝试改文件。
- **写后真值**：成功后重新调用 `ctx.skills.list()`（工作区带 `{ cwd }`），等待注册表返回的 `invocation` 与写入后的有效值一致再响应。普通 frontmatter 写入依赖 DSH 文件监视器的缓存失效，最多等待约 2.5 秒；若监视器延迟，则 `registryRefreshed: false`，`invocation` 仍为刚写回并已重新校验的实际策略，Client 用它更新，刷新后可在注册表恢复后再次核对。覆盖表写入的事件失效是同步的，正常立即 `registryRefreshed: true`。

## YAML frontmatter 安全改写

`rewriteInvocation(text, { modelInvocable?, userInvocable? })` 是纯函数，`rewriteEnabled(text, enabled)` 是其历史封装（同时写两个键）。

- 只处理 `---` 包围的 frontmatter；支持 LF / CRLF 和无文件路径的缺少键插入。缺失键插在开头 `---` 行之后，沿用文件原有行尾与根映射缩进；同时缺两个键时插入顺序为 `user-invocable`、`disable-model-invocation`。
- `disable-model-invocation:`、`user-invocable:`、`~`、`null` 等空值按 YAML 语义识别为空：空值紧接冒号插入 ` true` / ` false`（带空格），显式 null 令牌替换自身范围；保留同一行后面的注释和空白间隔。
- 已有值为 DSH 接受的布尔字面量（`true`/`false`、`TRUE`/`False`、`yes`/`no`/`on`/`off`/`0`/`1` 或带引号的可识别值）时，只在其有效值与目标不同时改写为目标规范布尔文本；值相同则字节不变。无法识别为布尔的字符串（例如 `"true # x"`）直接报错，不再把 `#` 误当注释或重新插入键。
- 只替换目标 `Scalar` 的 YAML `range`；注释、行尾空白、缩进、嵌套映射、正文和所有其他字段逐字节保留。缩进的同名嵌套键不会被误改。
- 重复顶层键、任何锚点或别名、流式（flow）根映射、非映射根、非字符串顶层键、目标不是标量、YAML 语法错误都抛出带可读中文原因和稳定 `code` 的 400 错误，不写入。
- 生成结果会再次 `parseDocument` 并校验有效 invocation 的**两个**值都等于期望策略；不匹配则抛错且不返回要写入的文本。

## 限制

- `customSkillDirs` 仍是只读展示；当前 DSH 版本不在 `settings.describe()` 暴露可写命名空间，面板也不提供编辑入口。
- 文件系统 provider 监听目录变化。直接手改技能文件后，注册表缓存需要 DSH 的 watcher 触发；面板的刷新按钮会重新 GET。普通技能写入后 Host 最多等待 2.5 秒观察注册表更新，超时以重新解析的实际值为响应并标记 `registryRefreshed: false`。
- 0.7.1 及以前对随包技能的选择若已被安装/更新覆盖，无法从当前文件恢复；0.8.0 首次读取以前没有覆盖表时会把当时仍有效的 frontmatter 值写成初始覆盖，之后需要重新设置一次的情况见 `skill-pack` README。
- 覆盖表损坏或版本不支持时，Host 读接口保留文件并返回 500 `store-corrupt`，不会自动重建；`skill-pack` 则降级为 frontmatter 并记录一次警告，不覆盖损坏文件。
- `open` 要求实际技能文件可写；覆盖表可切换但文件位于只读安装目录的随包技能仍可切换调用开关，但「打开」按钮保持禁用。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`/skills-manager/api` 路由、范围与遮蔽解析、`setInvocation`、YAML AST 安全改写、frontmatter 锁写与覆盖表写入 |
| `client.js` | Client：面板、两个独立开关、范围选择与遮蔽提示、只读原因徽标、预览、打开、只读根目录展示 |
| `locale/*.json` | 插件管理器的标题与描述（zh/en） |
| `icon.svg` | 插件图标 |
| `test/rewrite.mjs` | YAML 改写测试：空值、注释、CRLF、嵌套同名、重复键、锚点/别名、流式映射等 |
| `test/overrides.mjs` | 覆盖表存储测试：v1 格式、稳定键、首次写入不覆盖、部分合并、损坏不覆盖、进程内/跨进程并发 |
| `test/api.mjs` | Host API 测试：cwd/session 范围、遮蔽与全局基线、双开关任意组合、只读原因、随包写入不改 `skills/`、并发不丢更新 |
| `test/client.mjs` | Client 工厂、zh/en 字典完整性、独立开关/接口调用等源码不变量，以及最小 hooks 运行时下的卡片渲染（双开关、只读原因、Host 真值） |
