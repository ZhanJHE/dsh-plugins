# @local/skills-manager

`@local/ck-plugin-suite`（ZhanJH的插件包）的一个子包。在 Harness Web UI 中管理技能：浏览、切换调用方式、打开技能文件，并维护自定义 Skill 根目录。

## 功能

- 侧栏入口（`sidebar.panellist`，顺序 22）打开 Skills 管理面板。
- 面板加载时和点「刷新」时都从 Host 路由 `GET /skills-manager/api` 拉取数据。
- 顶部四个统计：技能总数、有文件路径的技能数、模型可调用数、人工可调用数。
- 「自定义 Skill 目录」卡片仅在设置命名空间可用时显示；当前 DSH 版本不通过 Settings 暴露 `customSkillDirs`，页面改为提示去 profile 配置。
- 搜索框按名称、描述、路径过滤；来源筛选按 `source`（`user-dsh`、`project-dsh`、`custom` 等）过滤。
- 技能表格列：名称 / 来源 / 提供方 / 模型 / 人工 / 操作。
  - 名称单元格的 title 是技能描述，下方截断显示完整路径（title 为完整路径）。
  - 来源列显示 source，副行显示 provider；提供方列单独显示 provider。
  - 模型、人工两列是切换按钮，调用 `toggleInvocation`。
  - 操作列有「预览」和「打开」两个按钮：「预览」通过 `read` 拉取正文并在页面下方只读展示；「打开」先经 Host 校验路径，再调用 `ctx.remote.session.openWorkspacePath` 用系统默认程序打开；失败在页面显示错误。

## 接口

Host 注册精确路由 `GET/POST /skills-manager/api`。同源校验：`Origin` 头缺失或等于 `ctx.webServer.getOrigin()`，否则返回 403。所有响应体都是 `{ ok: ... }`。

GET 返回 `{ ok:true, cwd, skills, roots }`。`cwd` 取第一个 live session 的工作目录，取不到用 `process.cwd()`。`skills` 由 `ctx.skills.list({ cwd })` 映射得到；`roots` 从 `ctx.settings.describe()` 中含 `skill-filesystem` 或带 `customSkillDirs` 的行读取。

POST 的 body 为 `{ action, ... }`，支持五个 action：

| action | 参数 | 行为 |
|---|---|---|
| `refresh` | 无 | 直接返回 `{ ok:true }`，由 Client 重新发起 GET |
| `setRoots` | `roots: string[]` | 逐项校验为非空绝对路径，写入 `customSkillDirs` 所在的设置命名空间 |
| `toggleInvocation` | `name`, `field`, `value` | 从最新技能列表按 name 找到技能并读取其文件；`field` 为 `modelInvocable` 时写 `disable-model-invocation`（取反），为 `userInvocable` 时写 `user-invocable` |
| `open` | `path` | 校验 path 等于当前列出的某个技能路径，返回 `{ ok:true, path }` 供 Client 打开 |
| `read` | `name` | 从注册表按名加载正文，返回 `{ ok:true, name, content, truncated }`；正文最多 8000 字符 |

`toggleInvocation` 只改 YAML frontmatter 中的一个键：键已存在则替换其值；frontmatter 存在但键缺失则插在开头 `---` 行之后；其余内容逐字保留，行尾风格（LF / CRLF）不变。写入使用同目录临时文件加 rename，避免出现半截文件。

## 限制

- 技能文件必须有 YAML frontmatter（以 `---` 开头并有结束的 `---` 行）。没有 frontmatter 或 frontmatter 不完整时切换会返回错误，不会改动文件。
- 只有带文件路径的技能可以切换或打开。来源不是文件系统的技能通常没有 `path`，这类技能只做展示。
- 文件系统 provider 会监听目录变化。通过 `setRoots` 增删根目录后，技能列表可能要在下一次 GET 才反映出来；页面用刷新按钮主动拉取。
- `open` 只校验路径是否属于当前技能列表，实际打开结果由系统的默认打开程序决定。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`/skills-manager/api` 路由、五个 action、frontmatter 原子写入 |
| `client.js` | Client：面板、侧栏入口、搜索与来源筛选、正文预览、技能表格、打开操作 |
| `locale/*.json` | 插件管理器的标题与描述 |
| `icon.svg` | 插件图标 |
