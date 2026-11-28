# @local/skills-manager

`@local/ck-plugin-suite`（ZhanJH的插件包）的一个子包。在 Harness Web UI 中管理技能：以卡片方式浏览、启用或停用、打开技能文件，并维护自定义 Skill 根目录。

## 功能

- 侧栏入口（`sidebar.panellist`，顺序 22）打开 Skills 管理面板。
- 面板加载时和点「刷新」时都从 Host 路由 `GET /skills-manager/api` 拉取数据。
- 顶部三个统计：技能总数、已启用数、有文件路径的技能数。
- 「自定义 Skill 目录」卡片仅在设置命名空间可用时显示；当前 DSH 版本不通过 Settings 暴露 `customSkillDirs`，页面改为提示去 profile 配置。
- 搜索框按名称、描述、路径过滤；来源筛选按 `source`（`user-dsh`、`project-dsh`、`custom` 等）过滤。
- 技能改为卡片网格（自适应多列），不再使用一维表格。每张卡片包含：中文标题与英文 id、说明、`【分组】` 标签、来源与提供方标签、文件路径、一个启用开关，以及「预览」「打开」两个按钮。
  - 中文标题来自 `description`，去掉 `【分组】` 与「N 个技能：」前缀；安装包自带的技能没有中文描述，用固定中文标签代替。卡片按分组再按 id 排序，停用的卡片降低透明度。
  - 启用开关同时控制模型与人工调用：开启写入 `disable-model-invocation: false` 和 `user-invocable: true`，关闭写入相反值；调用 `setEnabled`。没有文件路径的技能不能切换。
  - 「预览」通过 `read` 拉取正文并在页面下方只读展示；「打开」先经 Host 校验路径，再调用 `ctx.remote.session.openWorkspacePath` 用系统默认程序打开；失败在页面显示错误。
- 筛选项只保留搜索框和来源筛选，分组筛选已移除。

## 接口

Host 注册精确路由 `GET/POST /skills-manager/api`。同源校验：`Origin` 头缺失或等于 `ctx.webServer.getOrigin()`，否则返回 403。所有响应体都是 `{ ok: ... }`。

GET 返回 `{ ok:true, skills, roots }`。`skills` 由 `ctx.skills.list()` 映射得到，不传 cwd，因此只包含自定义目录、用户 DSH/agents 目录与运行时注册的全局技能，不含任何项目或会话专属目录。`roots` 从 `ctx.settings.describe()` 中含 `skill-filesystem` 或带 `customSkillDirs` 的行读取。

POST 的 body 为 `{ action, ... }`，支持五个 action：

| action | 参数 | 行为 |
|---|---|---|
| `refresh` | 无 | 直接返回 `{ ok:true }`，由 Client 重新发起 GET |
| `setRoots` | `roots: string[]` | 逐项校验为非空绝对路径，写入 `customSkillDirs` 所在的设置命名空间 |
| `setEnabled` | `name`, `enabled` | 从最新技能列表按 name 找到技能并读取其文件；一次写入 `disable-model-invocation`（取反）与 `user-invocable`（同值） |
| `open` | `path` | 校验 path 等于当前列出的某个技能路径，返回 `{ ok:true, path }` 供 Client 打开 |
| `read` | `name` | 从注册表按名加载正文，返回 `{ ok:true, name, content, truncated }`；正文最多 8000 字符 |

`setEnabled` 只改 YAML frontmatter 中的两个键：键已存在则替换其值；frontmatter 存在但键缺失则插在开头 `---` 行之后；其余内容逐字保留，行尾风格（LF / CRLF）不变。写入使用同目录临时文件加 rename，避免出现半截文件。

## 限制

- 技能文件必须有 YAML frontmatter（以 `---` 开头并有结束的 `---` 行）。没有 frontmatter 或 frontmatter 不完整时切换会返回错误，不会改动文件。
- 只有带文件路径的技能可以切换或打开。来源不是文件系统的技能通常没有 `path`，这类卡片只做展示，启用开关不可用。
- 文件系统 provider 会监听目录变化。通过 `setRoots` 增删根目录后，技能列表可能要在下一次 GET 才反映出来；页面用刷新按钮主动拉取。
- `open` 只校验路径是否属于当前技能列表，实际打开结果由系统的默认打开程序决定。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`/skills-manager/api` 路由、五个 action、frontmatter 原子写入 |
| `client.js` | Client：面板、侧栏入口、搜索与来源筛选、正文预览、技能卡片、启用开关与打开操作 |
| `locale/*.json` | 插件管理器的标题与描述 |
| `icon.svg` | 插件图标 |
