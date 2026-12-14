# @local/skills-manager

`@local/ck-plugin-suite`（ZhanJH的插件包）的一个子包。在 Harness Web UI 中管理技能：以卡片方式浏览、启用或停用、打开技能文件，并查看自定义 Skill 根目录。

## 功能

- 侧栏入口（`sidebar.panellist`，顺序 22）打开 Skills 管理面板。
- 面板加载时和点「刷新」时都从 Host 路由 `GET /skills-manager/api` 拉取数据。
- 顶部三个统计：技能总数、已启用数、有文件路径的技能数。
- 「自定义 Skill 目录」卡片只读展示当前 `customSkillDirs`。当前 DSH 版本不把该字段作为可编辑设置暴露，页面提示去 profile 配置；增删表单已移除。
- 搜索框按名称、描述、路径、卡片上显示的中文标题与分组过滤；来源筛选按 `source`（`user-dsh`、`bundled`、`custom` 等）过滤。
- 技能以卡片网格（自适应多列）展示。每张卡片包含：中文标题与英文 id、说明、`【分组】` 标签、来源与提供方标签、文件路径、一个启用开关，以及「预览」「打开」两个按钮。
  - 中文标题来自 `description`，去掉 `【分组】` 与「N 个技能：」前缀；安装包自带的技能没有中文描述，用固定中文标签代替。卡片按分组再按 id 排序，停用的卡片降低透明度。
  - 启用开关同时控制模型与人工调用：开启写入 `disable-model-invocation: false` 和 `user-invocable: true`，关闭写入相反值；调用 `setEnabled`。没有文件路径的技能，以及来自只读 app.asar 的内置技能，开关与「打开」按钮均不可用；内置技能卡片带「内置 · 只读」标签。
  - 「预览」通过 `read` 拉取正文并在页面下方只读展示；「打开」先经 Host 校验路径，再调用 `ctx.remote.desktopFiles.open` 用系统默认程序打开；失败在页面显示错误。
- 筛选项只保留搜索框和来源筛选，分组筛选已移除。

## 接口

Host 注册精确路由 `GET/POST /skills-manager/api`，经 `shared/http.js` 注册为 DSH WebServer required 鉴权；Connection 负责来源检查，共享层检查 JSON content-type。所有响应体都是 `{ ok: ... }`。

GET 返回 `{ ok:true, skills, roots }`：
- `skills` 由 `ctx.skills.list()` 映射得到，不传 cwd，因此只包含自定义目录、用户 DSH/agents 目录与运行时/内置技能，不含任何项目或会话专属目录。每项额外带 `writable` 布尔值，表示文件是否可写（内置技能与无文件路径的技能为 `false`）。
- `roots` 从 `ctx.settings.describe()` 中 `ns` 精确等于 `skill-filesystem` 的行读取；只有 `customSkillDirs` 数组中的非空字符串被保留。当前 DSH 版本通常不暴露该命名空间，此时返回 `{ ns:'', customSkillDirs:[], revision: undefined }`。

POST 的 body 为 `{ action, ... }`，支持四个 action：

| action | 参数 | 行为 |
|---|---|---|
| `refresh` | 无 | 直接返回 `{ ok:true }`，由 Client 重新发起 GET |
| `setEnabled` | `name`, `enabled` | 从最新技能列表按 name 找到技能并读取其文件；一次写入 `disable-model-invocation`（取反）与 `user-invocable`（同值）。只读技能返回 400 |
| `open` | `path` | 校验 path 属于当前列出的可写技能，返回 `{ ok:true, path }` 供 Client 打开 |
| `read` | `name` | 从注册表按名加载正文，返回 `{ ok:true, name, content, truncated }`；正文最多 8000 个 Unicode 码点 |

`setEnabled` 只改 YAML frontmatter 顶层中的两个键：键已存在则替换其值并保留行内注释；键缺失则插在开头 `---` 行之后；其余内容逐字保留，行尾风格（LF / CRLF）不变。缩进的同名键不会被误改。写入使用同目录临时文件加 rename，避免出现半截文件。

## 限制

- 技能文件必须有 YAML frontmatter（以 `---` 开头并有结束的 `---` 行）。没有 frontmatter 或 frontmatter 不完整时切换会返回错误，不会改动文件。
- 只有带文件路径且非内置的技能可以切换或打开。内置技能来自只读 app.asar，其开关与「打开」按钮被禁用；运行时注册的技能通常没有 `path`，只做展示。
- 当前 DSH 版本不把 `customSkillDirs` 标记为 volatile，`settings.describe()` 不暴露该命名空间，`settings.update` 也会拒绝该字段。因此面板不提供增删根目录的入口；要修改请在 profile 配置中手写 `skill-filesystem` 的 `customSkillDirs`。彻底修复需要上游 DSH 改动，**不在本子包范围内**。
- 文件系统 provider 会监听目录变化。通过配置文件增删根目录后，技能列表可能要在下一次 GET 才反映出来；页面用刷新按钮主动拉取。
- `open` 只校验路径是否属于当前可写技能列表，实际打开结果由系统的默认打开程序决定。
- 切换成功后 Client 只做本地状态更新；DSH 的技能目录缓存可能在短时间内仍是旧值，若刷新后状态回退，稍等再刷新即可。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`/skills-manager/api` 路由、四个 action、frontmatter 原子写入、只读技能识别 |
| `client.js` | Client：面板、侧栏入口、搜索与来源筛选、正文预览、技能卡片、启用开关与打开操作、只读根目录展示 |
| `locale/*.json` | 插件管理器的标题与描述 |
| `icon.svg` | 插件图标 |
| `test/rewrite.mjs` | Host 纯函数回归测试：`rewriteEnabled` 与 `readRoots` |
