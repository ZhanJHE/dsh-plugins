# ZhanJH的插件包

单包 bundle：一个 npm 包、18 条顶层 Loader 行（14 条可开关功能行 + 1 条控制面板行 + 3 条 Agent 预设行：研究员、文档写作、许愿者）。15 个功能各自是 `plugins/` 下的独立子包，各有 `index.js`、清单、本地化元数据和图标；有界面的功能还各有独立的 `client.js` 与 `dsh.client` 声明。DSH 插件页逐个显示并控制这些组件，安装、迁移、升级仍只需维护根包这一处。仓库同时携带技能库：`skills/` 随包走；`btw` 提供 `/btw` 旁支对话；`agent-bus` 提供本机命令行总线；`terminal-cli` 提供与桌面端共享状态、实时双端独占的 `dsh-tui`。

## 侧栏入口

左侧栏的「插件包选项」打开选项面板。选项按多级列表展示：先列全局选项，再逐行列出插件及其开关和设置项；没有折叠操作。
面板开关调用 DSH `pluginManager.setPluginEnabled` 改写对应功能行的启用状态，与 DSH 插件页的组件开关是同一份 profile 状态；关闭某一行同时停用该功能的 Host 与 Client，重新启用即恢复。设置项仍写入各自命名空间。

控制面板 `plugins/ck-control` 位于 Loader 行 `ck-plugin-suite`，保留旧行 id 以承接既有 profile override 与 `remindedVersions`。该行本身也可在 DSH 插件页关闭或重新开启；关闭后侧栏入口消失，重新开启该组件即可恢复。旧 config 里的 `turnChime` 等布尔键和 `ckControl` 不再生效。

## 包含的插件

| 子包 | 行 id | 迁移前状态 | 功能 |
| --- | --- | --- | --- |
| `plugins/turn-chime` | `turn-chime` | 启用 | 后台回合结束时响铃并弹系统通知 |
| `plugins/prompt-quickfill` | `prompt-quickfill` | 新增 | 输入框下方「快捷提示词」按钮：自定义提示词预设库，点一条填入输入框 |
| `plugins/token-usage` | `token-usage` | 启用 | 按接入点 + 模型二级统计 token，底部状态条 + 面板 |
| `plugins/skills-manager` | `skills-manager` | 启用 | Skills 管理：浏览、切换、打开 Skill 与自定义根目录 |
| `plugins/skill-pack` | `skill-pack` | 新增 | 仓库技能包：把 `skills/` 注册成技能提供者 |
| `plugins/ps-inventory` | `ps-inventory` | 新增 | 左侧栏入口：只读统计 PowerShell 命令、模块、PATH、工具与已安装包 |
| `plugins/opening-injections` | `opening-injections` | 启用 | 上下文洞察：开局注入、上下文时间线、逐步骤构成与压缩事件 |
| `plugins/session-summary` | `session-summary` | 新增 | 从本地会话日志提取结构化摘要，生成交接 Markdown（Host 路由） |
| `plugins/session-export` | `session-export` | 新增 | 会话头部「导出会话」按钮：把当前会话的可见正文、状态摘要与已编辑文件列表导出为 Markdown 或长图到剪贴板 |
| `plugins/agent-memory` | `agent-memory` | 新增 | 智能体长期记忆：独立 `memory.json`，按 Agent 作用域的提示词段落注入，提供 `memory` 工具和面板管理 |
| `plugins/remote-relay` | `remote-relay` | 新增 | 远程中转：UU远程终端里的逐行 CLI、本机 token 桥和调度非归档工作会话的专用助理 Agent；侧栏有常驻入口、连接状态点与只读交流面板 |
| `plugins/agent-bus` | `agent-bus` | 新增 | 本机命令行广播总线：启用时写入 `agent-bus` 命令包装，停用或卸载时删除；供任意框架的 Agent 临时广播、监听和回信，不注册模型工具或 Skill |
| `plugins/terminal-cli` | `terminal-cli` | 新增 | 命令行模式：`dsh-tui` 与桌面端共享会话、模型、权限和配置；一端打开会话另一端实时禁用；支持交互终端、exec JSON、恢复/分叉、审批、图片与原生斜杠命令 |
| `plugins/btw` | `btw` | 新增 | `/btw [问题]`：把当前对话续接成旁支分支并在右侧栏打开，用于快速追问、核对或解释，不打断主对话 |
| `plugins/ck-control` | `ck-plugin-suite` | 新增 | 侧栏入口与逐个子包开关 |

当前 15 个功能默认全开。`turn-chime`、`prompt-quickfill`、`token-usage`、`skills-manager`、`skill-pack`、`ps-inventory`、`opening-injections`、`session-summary`、`session-export`、`agent-memory`、`remote-relay`、`agent-bus`、`terminal-cli`、`btw` 这 14 项可在 DSH 插件页逐个开关，也可在侧栏「插件包选项」操作同一批行。`ck-control` 位于 `ck-plugin-suite` 行，可在 DSH 插件页关闭或重新开启；侧栏面板不提供关闭自己的开关。`remote-relay` 在左侧栏提供常驻「远程中转」入口：远程终端有连接时显示绿色状态点，点击可只读查看终端交流；用法、端点文件与安全边界见 [plugins/remote-relay/README.md](plugins/remote-relay/README.md)。表格里的「迁移前状态」列记录的是合并前的独立 bundle 状态，不是当前默认值。模型浏览器（model-selector-bigger）与模型快捷项（model-quickpick）已在 0.3.0 移除。本包自定义的子代理模型指定功能已在 0.5.0 移除；子智能体的递归深度、并发数量、默认模型和允许模型设置请使用 DSH 0.3 官方「插件 → 子智能体」页。MCP 管理（`mcp-console`）已在 0.5.1 移除，仓库 MCP 包（`mcp-pack`）已在 0.5.3 移除；MCP 服务器统一由 DSH 0.3.0-rc.4 官方 Connectors 页的 profile 服务器行管理。该页来自实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用，可在「插件 → 实验性插件」启用，或把包加入 profile 的 `dsh.profile.bundles`；它管理 profile 中的 `@deepseek-ai/dsh-mcp-manager/server` 行，不列出旧 `mcp-manager.servers` 设置条目。

另有随同一个 bundle 安装的**研究员 Agent 预设**（Loader 行 `preset-researcher`，`id: researcher`）。它不是子包，不计入 15 个功能，不进入功能开关表；安装后在 DSH 模式列表中选择「研究员」即可使用。预设要求每个实质研究阶段先给计划并等待确认，强调论文全文证据、研究资源只读和外部内容不可信，并把入口技能 `presets/researcher/skills/researcher-guide/SKILL.md` 只挂在研究员模式内。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.12。

**文档写作 Agent 预设**（Loader 行 `preset-writer`，`id: writer`，显示名「文档写作」，`order: 7`）同样随包安装，不改变默认的 `standard`，也不改动研究员预设。它以 DSH 的 `standard` 为底稿，完整保留全部 33 条 standard 插件条目、配置与平台条件；只把 persona 换成写作规则，并在保留官方内置技能目录后追加 `presets/writer/skills`，让 `writer-guide` 只在文档写作模式可见。规则先判断文体和读者：学术论文与学位论文保持正式克制，技术文档保留命令、参数、前提与警告，公文与商务沿用来文体例，科普与个人文章才可自然口语。用户要求、项目规范与作者样本优先；改写守住数字、日期、引用、术语、限定条件、代码与结论强度，不编造材料或经历，不以检测分数为目标。技能入口为 `presets/writer/skills/writer-guide/SKILL.md`，`references/zh-patterns.md` 与 `en-patterns.md` 按需提供中英文模式与边界。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.12.1。

**许愿者 Agent 预设**（Loader 行 `preset-wisher`，`id: wisher`，显示名「许愿者」，`order: 8`）用于“许愿式”任务的目标澄清。它先理解用户真正想要的结果，只问会改变目标、范围或验收的问题，帮助用户在冲突或过大的想法中做取舍，最终整理成可直接交给执行 Agent 的《愿望单》，写清愿望、完成时的样子、验收、边界、这次不做、交给执行 Agent 决定的事项、冲突优先级以及待确认的假设。它只做目标澄清，不实施任务；读取和搜索工具为只读，不挂载终端、写入、网络、技能、子代理或长期状态插件。用户确认草案后，把定稿粘贴到执行模式的新会话即可；本模式不自动切换，也不设置专属入口技能。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.15。

## 旁支对话 `/btw`

在已经发送过消息的主对话中输入 `/btw [问题]`（或从 `/` 命令菜单选择 `btw`）。启用时，Host 优先用 DSH `ctx.sidechat.fork`，未挂载该可选服务时回退到 `ctx.sessionController.fork({ origin: 'side' })`，从当前对话续接一条旁支分支；提供的问题会以普通用户提示投递到旁支并开始回答，不提供问题时只打开空白旁支。执行命令的浏览器标签随后在右侧 Sidebar 打开该旁支的嵌入对话，可继续多轮追问；主对话继续原任务，旁支问答不会追加到主对话的模型历史。

`/btw` 不接受附件；来源尚无已开始的回合、或来源本身是旁支 / 子代理时会返回错误。关闭 `btw` 组件行会同时注销斜杠命令与浏览器监听。完整边界见 [plugins/btw/README.md](plugins/btw/README.md) 与 [开发文档/功能总览.md](开发文档/功能总览.md) §2.16。

## 命令行模式 dsh-tui

启用「命令行模式」后，运行 `$DSH_HOME/ck-plugin-suite/bin/dsh-tui.cmd`（POSIX 为同目录 `dsh-tui`），或在自己的 shell 中把该目录加入 PATH 后直接运行 `dsh-tui`。它不修改或覆盖官方 `dsh` 命令。桌面端正在运行时，终端与桌面端共用会话、模型、凭据、权限预设、MCP、技能与 `AGENTS.md`；CLI 不启动第二套 DSH，也不保存自己的配置或会话库。

```text
dsh-tui                         新建会话并进入交互终端
dsh-tui --resume [会话ID]       恢复；不带 ID 时选择会话
dsh-tui --fork <会话ID>         分叉会话
dsh-tui exec --json "修复测试"  非交互运行并输出 JSONL
```

终端打开会话后，桌面端该会话立即替换为禁用提示；桌面端打开或重新进入会话后，终端立即禁用输入。`/takeover` 或桌面的「在桌面端继续」可显式切回。审批或提问未决时先完成该决定再移交，断线时未决请求按取消失败关闭。交互终端支持模型、推理强度、权限/审批、审批回答、提问与计划审核、图片附件、MCP 服务器增删启停（无凭据类型）、原生斜杠命令、恢复/分叉/改名与 `exec`。详见 [plugins/terminal-cli/README.md](plugins/terminal-cli/README.md)。

## 本机 Agent 命令行总线 agent-bus

随包的 Host-only 组件 `agent-bus` 提供通用命令行工具 `agent-bus`，用于任意框架的本机 Agent 通过 shell 临时发送和监听纯文本广播。它不注册模型工具或 Skill，不向模型上下文注入提示；任何能启动命令的 Agent 都可以参与。组件启用时，Host 在 `%USERPROFILE%\.agent-bus\bin`（POSIX 为 `~/.agent-bus/bin`；若设置 `AGENT_BUS_HOME`，则为其下的 `bin`）写入 `agent-bus.cmd` / `agent-bus` 包装，并把该目录放入当前 DSH 进程的 PATH；组件关闭、bundle 卸载或升级时，由 Cordis effect 清理回调删除带所有权标记的包装。当前用户的持久 PATH 需包含该 bin 目录（本机已加入默认目录）；启用/停用后命令文件即时出现或消失，已经运行的外部框架进程若早于 PATH 修改启动，需要重启或使用绝对路径。

```powershell
agent-bus send --channel build --from builder "测试失败了吗？"
agent-bus listen --channel build --timeout 30s
agent-bus reply <消息 id> --from tester "失败了，在 tests/parser.spec.ts"
```

直接运行 `agent-bus`（或 `agent-bus --help`）会显示简明用法；`agent-bus help --full` 展示完整选项、退出码和限制，参数错误会在错误 JSON 中附带提示。Agent 只需要被用户告知使用 `agent-bus`，不必由用户逐条教参数。

`send` 非阻塞返回；`listen` 一次调用最多收到一条消息后退出，默认最多等 30 秒，超时静默退出 `124`；收到消息后用 `--after <seq>` 继续监听或直接离开。没有轮询、`--follow`、循环监听或无限等待。详见 [docs/AGENT-BUS.md](docs/AGENT-BUS.md)。

## Agent 预设与智能体记忆

- 智能体记忆在侧栏「插件包选项」→「智能体记忆」中管理，存储在 `$DSH_HOME/ck-plugin-suite/memory.json`，不再写入 `AGENTS.md`。旧版本的 `AGENTS.md` 受管块会在升级后首次启用时备份并迁移，块外内容保持逐字节不变。
- 0.8.0 起合规主 Agent（含研究员、写作、旁支与自定义主预设）只在自己的作用域收到 `agent-memory:long-term` system prompt 段落；wisher 不获得正文或工具，子代理不自动注入且只能 `list`。写入/删除后下一回合由 DSH 的替换或退役通知生效，已发送历史不会改写。完整 API、冲突、备份恢复和超限规则见 [plugins/agent-memory/README.md](plugins/agent-memory/README.md)。
- 关闭 `agent-memory` Loader 行或卸载会注销 `memory` 工具、路由、guard 和全部 Agent 段落；运行中的会话下一回合收到退役通知，新会话不再注入，`memory.json` 与 `.bak` 保留。重新启用立即恢复注入，不必先清空记忆。
- 详见 [plugins/agent-memory/README.md](plugins/agent-memory/README.md)。

## 安装

在 DSH 的 **Plugins** 页选择 **Add plugin**，指向本仓库根目录（相对路径 `.`，即 `cordis.patch.yml` 所在目录）。

本版 0.8.0 以 DSH `0.3.0-rc.4` 为推荐与测试基线。根包与子包都不声明 `engines.dsh` 或 DSH peer dependency，DSH 不会因版本不一致拒绝安装或启用；插件可以在其它 DSH 版本上加载，是否全部功能可用取决于 DSH API 兼容性。历史 0.5.3 硬声明 `0.3.0-rc.2`、0.6.0 硬声明 `0.3.0-rc.3`；旧 0.5.3 在 rc3 上仍会被 DSH 拒绝，需先卸载再重新安装。安装后 18 个组件行一起加载；任一功能或预设行激活失败时，其它行不受影响，诊断会留在 DSH 插件页或对应的面板行。`agent-bus` 组件只负责命令包装的注册与清理，不向 Agent 注册工具或 Skill。

安装前先停用并卸载迁移前的 `@local/*` bundle（含已移除功能对应的旧包）。两个来源同时启用会让 Client 模块图因重复包名失败。卸载命令在 DSH profile 目录执行：

```powershell
pnpm remove @local/turn-chime @local/prompt-enhancer @local/dsh-svg-figure @local/dsh-token-usage @local/dsh-reasoning-effort @local/local-cli-bridge @local/model-selector-bigger @local/opening-injections @local/dsh-ollama-local @local/dsh-session-subagent-models
```

第 11 个 Git 导出插件此前已从 bundle 中移除，无需再卸载。

## 索引源

通过插件索引安装时，先在 **Plugins** 页添加一个索引源，再在索引里选「ZhanJH的插件包」。

索引文件在本仓库的 `market/index.json`。仓库启用 GitHub Pages（发布源选 `main` 分支的根目录）后，索引地址是 `https://zhanjhe.github.io/dsh-plugins/market/index.json`。索引里的版本指向最新 tag 的固定 commit。

添加索引源前同样要先卸载旧 bundle，避免同名 Client 模块 id 同时激活。

## DSH 版本检查与包内更新

选项面板的「DSH 版本」行显示当前 DSH 版本、推荐（测试基线）版本和匹配结果。推荐版本是建议值，不用于禁止加载、启用或更新；本版 0.8.0 的推荐基线是 DSH `0.3.0-rc.4`（0.6.1 曾推荐 `0.3.0-rc.3`）。

「插件包更新」行在 DSH 启动、插件激活时自动读取一次 `market/index.json`。更新检查只信任两个固定地址：本仓库的 raw 索引和 GitHub Pages 镜像索引；raw 不可达时回退到 Pages，整体 8 秒超时。面板上的「检查 GitHub 更新」按钮可随时重新读取。网络失败与索引内容无效分别提示。索引的 `versions` 只列出活跃可安装版本，撤回的版本移到 `yanked`（原因/时间/来源保留）；旧 0.7.1 客户端只读 `versions`，因此也不会选择撤回项，新客户端会显示已安装版本被撤回及回滚命令。`recommendedDsh`/`engines.dsh` 仍只作建议，不阻止更新。提醒、上一版本历史和未完成更新标记存于 `$DSH_HOME/ck-plugin-suite/update-state.json`，写提醒不再修改 profile config 或重载插件。

- 本地目录链接安装：可以检查版本，但更新按钮不可用。要用一键更新，需先从 GitHub 固定 commit 安装本 bundle。
- GitHub 固定 commit 安装：检查到新版本后，点「一键更新」调用 DSH 的更新服务并固定到该版本的 commit。更新结果可能需要重启 DSH 才生效。
- 回滚：DSH 当前只允许向前更新。面板会给出上一可用版本的固定 commit 和离线命令；完全退出 DSH 后在终端运行 `dsh plugin --profile <profile> add <旧 spec>`，下次启动使用旧版本。若目标早于 0.8.0，还会提供先用 `scripts/export-legacy-memory.mjs` 把 `memory.json` 导回旧版 `AGENTS.md` 块的命令。签名/防篡改证明不在本期范围。

开发中的下个版本不会提前写进市场索引：0.8.0 发布前，`market/index.json` 保存最近一次正式发布（0.7.1）的版本、完整提交和时间戳。发布时先在包含版本号与全部改动的发布提交 T 上打 tag；再用只更新发布元数据的后续提交 M 在 `market/index.json` 中保留既有稳定版本并追加当前版本（本次同时保留 0.7.1、0.8.0），写推荐 DSH 版本与 `source.commit`（T 的完整 40 位 SHA）。撤回则把对应条目从 `versions` 移到 `yanked` 并写明原因。市场索引以 main 上的版本为准，`source.commit` 与 tag 指向同一个 T；`npm run verify:release` 在 M 完成前会明确报告当前版本尚未进入索引。

## 文档入口

- [AI 协同开发约定](AGENTS.md) 规定智能体角色、编辑边界、测试门禁和报告格式。
- [开发文档索引](开发文档/README.md) 汇总功能基线、架构、测试、升级和版本文档。
- [技术细节索引](docs/README.md) 汇总实现维护说明。

## 结构与技能、MCP 数据

- `cordis.patch.yml`：唯一 patch layer，1 条 `insert`，内含 18 条 Loader 行。14 条可开关功能行分别指向 `./plugins/<dir>/index.js`；`ck-plugin-suite` 指向 `./plugins/ck-control/index.js`；`preset-researcher`、`preset-writer`、`preset-wisher` 分别声明 `@deepseek-ai/dsh-agent-preset` 的 `researcher`、`writer`、`wisher` 模式。功能行不再带 config 布尔开关。
- `plugins/`：15 个独立子包，各自有 `package.json`、`index.js`、`locale/{zh,en}.json`、`icon.svg`，有界面的功能另有 `client.js`、`exports["./client"]` 与 `dsh.client`（web、immediately、官方 UI 包 inject）。DSH Client Loader 按启用行加载各自的模块，模块 id 等于子包名；根包不再有合并 Client。`plugins/agent-bus` 仅 Host：启用时写入 PATH 命令包装，停用或卸载时清理，不注册工具或 Skill。`plugins/terminal-cli` 含 Host、Client 和独立 CLI 进程。`plugins/session-export` 的 Host 读取完整会话日志并筛选可见内容，Client 提供头部「导出会话」按钮、Markdown 与 Canvas 长图输出。`plugins/btw` 的 Host 注册 `/btw`，优先用 `ctx.sidechat.fork`、缺失时回退 `sessionController.fork({ origin: 'side' })` 创建续接分支，Client 收到本地 `command/executed` 后在右侧 Sidebar 打开该旁支。子包版本统一跟随根包版本，升版时跑 `npm run version:sync`。
- `presets/researcher/skills/researcher-guide/SKILL.md` 与 `presets/writer/skills/writer-guide/`：研究员与文档写作预设的专属技能；两者都不进入 `skills/` 全局技能目录，只有对应预设通过 `skill-filesystem` 的 `customSkillDirs` 挂载。writer 入口旁有 `references/zh-patterns.md`、`references/en-patterns.md` 按需加载；许愿者不设专属入口技能。
- `skills/`：31 个技能（30 个目录技能 + `semantic-scholar.md`）与 `skills/pool/` 的 329 个叶子技能。`skill-pack` 以 `bundled` 来源、rank 600 注册，所以项目根或 `~/.dsh/skills` 里的同名技能优先。分组技能里用相对链接 `../pool/<leaf>/SKILL.md` 指向叶子，`npm run skills:check` 校验 frontmatter 与链接。
- MCP 服务器统一在官方 Connectors 页新增为 profile 服务器行；本包不再携带 `mcp/` 目录，也不再调用 `mcpManager.register()`。
- `shared/`：Host 侧共享层，Client 模块图不能 import。`http.js` 统一注册 Web 路由，显式要求 DSH WebServer 鉴权，并做 content-type、body 上限与错误脱敏；`compat.js` 提供路径解析、运行时 DSH 版本读取与旧 sidecar 一次性迁移；`catalog.js` 是 DSH 版本敏感字符串的人工核对清单，Host 尽量引用而不是复制字面量。
- `architecture/contract.mjs`：唯一架构契约；子包清单、敏感面和豁免理由都在这里。
- `audit/`：零依赖架构审计。规则与基线见 [开发文档/架构审计.md](开发文档/架构审计.md)。
- `scripts/`：版本同步、技能导入与校验 `import-skills.mjs` / `check-skills.mjs`、打包清单、profile 组合校验、运行时激活校验 `verify-runtime.mjs` 与发布元数据校验 `verify-release.mjs`。组件化后不再需要 Client 合并生成器。
- `bin/`、`lib/agent-bus/`：独立命令行工具 `agent-bus` 的入口、本机 broker/CLI 实现与 Host 包装安装器（`host.mjs`）；`plugins/agent-bus/index.js` 只负责调用 Host 生命周期注册。不注册模型工具或 Skill；运行数据默认在 `~/.agent-bus`，命令包装在 `~/.agent-bus/bin`，协议见 [docs/AGENT-BUS.md](docs/AGENT-BUS.md)。
- `开发文档/`：模块结构、升级检查表、架构审计、测试基线、变更记录。[功能总览.md](开发文档/功能总览.md) 是全部功能的基线文档，功能协商与改动以它为准：先改文档，再改代码。
- `test/`：结构检查、控制 API mock 与目录漂移检查。`npm test` 跑 smoke + researcher-preset + writer-preset + wisher-preset + control-api + catalog + cache + audit + versions + dsh-version + lifecycle + auto-update + 各子包分支测试（含 `skill-pack`、`session-summary`、`session-export`、`btw`、`agent-memory`、`terminal-cli`）+ 技能包校验 + 独立 Client 包检查 + agent-bus 真实子进程集成测试与 Host shim 生命周期测试 + 架构审计；可选入口 `npm run test:smoke`、`npm run test:api`、`npm run test:catalog`、`npm run test:btw`、`npm run test:agent-bus`、`npm run test:terminal-cli`、`npm run test:parity`（parity 需要 DSH 提供 persistence 桥接，拿不到就报 UNVERIFIED）、`npm run skills:check`，审计入口为 `npm run audit` 与 `npm run audit:strict`。

- 根包以 `@zhanjhe/dsh-plugins` 安装（`@zhanjhe` 对应 GitHub 账号 ZhanJHE 的小写作用域；`github:ZhanJHE/dsh-plugins#<commit>` 之类的字符串是安装来源），持有 patch、共享层、技能与显示元数据。15 个功能是位于 `plugins/*` 的嵌套本地包，是 DSH Loader 行和 Client 模块的真实归属；它们不单独发布，也不在根包里被动态装配。`shared/modules.js` 的 14 项与控制面板开关对应；三条预设行不属于功能子包，也不进面板开关列表。

## 升级

1. 按 [开发文档/升级检查表.md](开发文档/升级检查表.md) 从当前版本对应的 `v<T>` 段逐段核对 DSH upgrade guide。
   从 0.4.x 升级到 0.5.0 时，丢弃的自定义 `subagent-model` 功能可能按其 sidecar 中的备份恢复官方允许模型列表；升级后请在 DSH 官方「插件 → 子智能体」页确认当前设置。旧文件 `$DSH_HOME/ck-plugin-suite/subagent-model.json` 可手工清理，升级不会自动删除它。
   从 0.5.0 升级到 0.5.1 时，`mcp-console` 的侧栏入口、`mcpConsole` 开关、`/mcp-console/api` 路由和凭据迁移逻辑已移除。插件不会删除已保存的 MCP 服务器配置、凭据库条目或 `$DSH_HOME/dsh-mcp-console-credentials-migrated.json`；旧 `mcp-manager.servers` 配置仍由 DSH MCP 管理器加载，但不会自动迁移或显示为官方 Connectors 页的 profile 服务器行，要改用该页管理需手工重建对应的 `@deepseek-ai/dsh-mcp-manager/server` 行。官方 Connectors 页来自实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用；打开「插件 → 实验性插件」启用「连接器」，或将该包加入 profile 的 `dsh.profile.bundles`。
   升级前请确认旧凭据迁移已成功（`$DSH_HOME/dsh-mcp-console-credentials-migrated.json` 存在且旧 env/headers 已替换为 `${credential:REF}`）。若此前迁移失败或从未执行（例如当时关闭了 `mcpConsole`），旧配置中的明文会原样保留且 0.5.1 不再自动重试；请先手工迁移到 DSH 凭据库或轮换相关密钥，再移除明文。
   从 0.5.1 升级到 0.5.2：根包名由 `@local/ck-plugin-suite` 改为 `@zhanjhe/dsh-plugins`。旧版内置更新按旧包名查找市场索引，无法直接一键升级；请先在 DSH 插件页移除旧 bundle，再安装 0.5.2 的 GitHub 固定提交。功能配置存在 profile 的 `ck-plugin-suite` 行，`$DSH_HOME` 下的数据不受影响。
   从 0.5.2 升级到 0.5.3：移除仓库 MCP 包（`mcp-pack`）、`mcpPack` 开关与 `mcp/servers.json` 目录；本包不再调用 `mcpManager.register()`。若旧版仍在运行，先在「插件包选项」关闭「仓库 MCP 包」（或在 `ck-plugin-suite` 行把 `mcpPack` 设为 `false`）以卸载旧插件注册，再在官方 Connectors 页按原配置建立同名 profile 服务器行并确认可用；否则旧注册占用同名会让新行激活失败。升级完成后再删除 `mcpPack` 配置键、旧目录文件和 `mcp/servers.local.json`。
   从 0.5.3 升级到 0.6.1：可直接安装 0.6.1，无需先经过 0.6.0。旧 0.5.3 在 DSH rc3 上会因自身的 `engines.dsh` 被禁用，无法在旧版内检查更新；请在 Plugins 页卸载旧 bundle 后从 GitHub 固定 commit 重新安装 0.6.1。0.6.0 新增的 `remoteRelay`（远程中转）与其余功能和数据保留，详见 [plugins/remote-relay/README.md](plugins/remote-relay/README.md)。
   从 0.6.0 升级到 0.6.1：移除 `engines.dsh` 硬声明，版本匹配改为推荐提示；更新检查不再因推荐版本不同屏蔽新版本；插件详情页改为 `meta.description` 长介绍加一张单图示例。原有功能开关、配置与数据保留。
   从 0.6.1 升级到 0.7.0：bundle 从“一个根入口加两条 Loader 行”改为 18 条独立组件行，14 条可开关功能行由 DSH 插件页和侧栏面板控制；根 `client.js` 合并入口移除，11 个有界面的子包各自声明 Client。`ck-plugin-suite` 行保留给控制面板与 `remindedVersions`，旧 config 的 `turnChime` 等布尔键及 `ckControl` 不再生效，升级前被旧面板关闭的功能会按新 bundle 默认值恢复启用，请在 DSH 插件页重新关闭所需组件。本版同时并入 `agent-bus` 与 `terminal-cli`：前者启用时写入 PATH 命令包装，停用或卸载时清理；后者生成 `dsh-tui` 启动器和本机回环端点。两者都不注册模型工具或 Skill。另新增会话导出（`session-export`）功能：会话头部按钮把可见正文、状态摘要与已改动文件列表导出到剪贴板，长图由 Canvas 绘制，完整历史由 Host 读取。新增 `/btw` 旁支对话（`btw`）：把当前对话续接为右侧栏分支并可在其中追问。另新增文档写作与许愿者两个预设：文档写作完整继承 `standard` 工具只替换 persona 与专属技能目录，许愿者只做目标澄清与《愿望单》。`AGENTS.md`、预设、技能、会话摘要及其它 `$DSH_HOME` 数据保留。0.7.0 修复了终端的模型/权限目录与提问回答、共享 JSON 请求体解析、会话导出状态与顺序、远程中转等待唤醒与待办上限、本机 Agent 总线 stdin 上限与清理，并把推荐 DSH 基线改为 `0.3.0-rc.4`。
   从 0.7.0 升级到 0.7.1：修复“写入更新提醒后插件重载，页面仍显示可更新但点击报没有可用的已提醒更新”。0.7.1 在已提醒或刚重载时仍保留可用的更新候选，用户可直接点「一键更新到 0.7.1」。若当前 0.6.1/0.7.0 实例已落入旧状态，先点面板「检查 GitHub 更新」再点「一键更新」即可升级；不需要删除 profile 配置、会话或任何插件数据。
   从 0.7.1 升级到 0.8.0：首次启用新记忆组件时，`$DSH_HOME/AGENTS.md` 中合法 `ck-memory` 块会备份并迁入 `memory.json`，随后仅删除受管块，块外内容不变；回滚到 0.7.x 前用面板给出的准备命令导出旧块。Token 缓存从 v11 升为 v12 并在首次启动全量重扫（不改会话日志）；随包技能调用设置改存 `skill-overrides.json`，旧版已被包更新覆盖的选择需重设一次；更新提醒与历史改存 `update-state.json`。`/dsh-tui exec` 默认不再抢占已占用会话，排队请求严格按自己的 requestId 返回，取消会失败退出；新增 `--timeout`。
2. 跑 `npm test` 与 `npm run audit`；`npm run test:parity` 只在宿主提供 persistence 桥接时执行，拿不到桥接时报 UNVERIFIED 不算回归。
3. `npm run audit:strict` 是发布前的人工门禁：逐条确认欠账已整改，或写入带 `message`、`reason`、`expires` 的豁免并在 CHANGELOG 记账。
4. 在 DSH 插件页确认 14 条可开关功能行、`ck-plugin-suite` 控制面板行和 `preset-researcher`、`preset-writer`、`preset-wisher` 行共 18 个组件正常显示并可逐个开关；研究员、文档写作、许愿者在模式列表中可选择。选择「文档写作」后确认可用工具与 `standard` 一致，且技能目录中有 `writer-guide`。关闭一个带界面的功能应同时停用其侧栏入口，重新开启后恢复。`btw` 默认开启，在一个已开始的普通主对话输入 `/btw 这个错误是什么意思？`，确认右侧栏打开续接原上下文的旁支对话并开始回答，主对话继续原任务；空白 `/btw` 打开空旁支，关闭 `btw` 行后命令与自动打开都消失。`remote-relay` 默认开启，可从侧栏「远程中转」查看连接提示与终端交流，按其 README 从 UU远程终端启动 CLI。`agent-bus` 默认开启，启用时 `~/.agent-bus/bin/agent-bus.cmd`（POSIX 为 `agent-bus`）存在、裸 `agent-bus` 打印简明用法，关闭该行或卸载 bundle 后包装文件消失。`terminal-cli` 默认开启，生成 `bin/dsh-tui*` 与端点文件；在一个会话中交替从终端和桌面打开，确认另一端及时禁用、显式接管及未决审批时的延迟移交；关闭该行后桥停止、端点删除且启动器失效。`ck-plugin-suite` 可在插件页关闭或重新启用。
5. 核对本版敏感点：Token 缓存 v12 与映射指纹、`ctx.configEditor.configuration()`、投影视图与 `sessionProjections.onEventChanged`、`BUNDLED_SKILL_RANK` 600 与覆盖表事件、DSH WebServer 路由 `auth: 'required'`、`shell.bottom` 单槽优先级、记忆 `memory.json`/跨进程锁/`systemPrompt.section` 作用域与替换退役、预设技能路径解析、文档写作预设对 `standard` 的完整继承与 writer 技能目录、`agent-bus` Host 的 `ctx.effect` 卸载清理、`terminal-cli` 显式 takeover/请求归属/回环 token 桥/会话独占租约、审批/提问回答者瀑布和 `conversation.composer` 链槽位、远程中转 inbox 与持久 feed、更新 active/yanked 索引与离线回滚命令、`btw` 的 `ctx.commands.register` / `ctx.sidechat.fork` / `ctx.sessionController.prompt` / Client `command/executed` / `ctx.sidebarRight.openResource`。
6. 更新 CHANGELOG 与架构契约版本后再发布。详见 [开发文档/测试基线.md](开发文档/测试基线.md)。
7. 发布前跑 `npm run verify:pack`（打包清单）、`npm run verify:profile`（scratch profile 真实安装 + `--dump-config` 断言）与 `npm run verify:runtime`（临时 `DSH_HOME` 真正启动 Web Host，检查组件/预设激活与鉴权路由）。这些不进 `npm test`，需要 DSH 安装环境。正式发布并在发布提交 T 上打 `vX.Y.Z`、后续元数据提交 M 写入 `source.commit` 后，再跑 `npm run verify:release` 核对 tag、commit 与包内版本一致。
