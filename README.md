# ZhanJH的插件包

<!-- suite-counts:start -->
当前计数（由 `npm run docs:sync` 从 `architecture/contract.mjs` 生成）：功能 11 项（可独立开关 11 项）、Agent 预设 3 个、顶层 Loader 行 14 条（功能 11 条 + 预设 3 条）、功能子包 11 个、独立 Client 包 9 个。
<!-- suite-counts:end -->

单包 bundle：一个 npm 包、14 条顶层 Loader 行（11 条可开关功能行 + 3 条 Agent 预设行：研究员、文档写作、许愿者）。11 个功能各自是 `plugins/` 下的独立子包，各有 `index.js`、清单、本地化元数据和图标；9 个有界面的功能还各有独立的 `client.js` 与 `dsh.client` 声明。DSH 插件页逐个显示并控制这些组件，安装、迁移、升级仍只需维护根包这一处。仓库同时携带技能库：`skills/` 随包走；`btw` 提供 `/btw` 旁支对话，`project-memory` 提供按工作区自动推导的项目与记忆，`follow-up` 推荐后续提问，`generative-ui` 安全渲染白名单生成式界面。

## 插件开关与管理

0.10.0 在 0.9.0 精简基线上新增 `project-memory`、`follow-up` 与 `generative-ui`，当前共 11 项功能。0.9.0 已移除侧栏控制面板、内置插件更新界面，以及 `ck-control`、`session-export`、`opening-injections` 三个高重复功能和 `agent-memory`、`skills-manager`、`terminal-cli`、`agent-bus`。所有保留功能统一在 DSH 官方 **Plugins** 页逐行启用/关闭、安装或更新；关闭某一行同时停用该功能的 Host 与 Client，重新启用即恢复。历史 profile 中残留的 `ck-plugin-suite`、`agent-memory`、`skills-manager`、`terminal-cli`、`agent-bus` 行及旧数据不再由本包加载或维护，磁盘数据不自动删除。

## DSH 插件管理页的概述与设置

DSH **Plugins** 页的包详情由 DSH 自己渲染：**概述**来自 locale `meta.detail` 指向的 Markdown（缺省回退包 README），**设置**来自 Client 注册的 `plugins.bundle.config`（bundle 设置页，key 为包名）或 `plugins.row.config`（行配置页，key 为 `<包名>#<row id>`）；页面通过配置账本发现这些注册，并决定是否显示表单。仅声明 Host `Config` schema 不会自动生成页面表单，仍需 Client 提供页面；我们的设置按功能保存在本地 JSON，所以采用自定义页面 + 鉴权 API 保存，而不复制到 profile patch。

- **概述**：本包已提供。根 `locale/zh.json`、`locale/en.json` 的 `meta.title/description` 描述 11 项功能及设定入口，`meta.detail` 分别指向 `docs/DETAIL.zh.md`、`docs/DETAIL.md`，其中引用预览图 `docs/preview.svg`；`files` 含 `docs`。DSH `0.4.0-rc.2` 的本包详情显示「设置 / 概述」页签与本地化预览图；DSH `0.3.0-rc.4` 的插件页为无页签单页结构，显示 package 概述描述并内联渲染设置表单，没有独立的概述页签。
- **设置**：本轮补齐。`plugins/project-memory/client.js` 在 `plugins.bundle.config` 注册 `@zhanjhe/dsh-plugins`，并在 `plugins.row.config` 注册 `@zhanjhe/dsh-plugins#project-memory`，用 `@deepseek-ai/dsh-client-ui-plugin-manager` 作为 Client 激活依赖。设置页通过 `/project-memory/api` 读取/保存项目与记忆全局开关（自动提取、自动保存、全局/历史引用、自动索引）、注入预算、提取频率与用量；`project-memory` 行也会出现「配置」入口。
- **范围**：设置表单由 `project-memory` 的 Client 模块提供；关闭该行时表单随之不可用（这是该行 Client 未加载的结果），概述与其它组件列表仍可查看。其余功能当前没有独立设置面板，使用 Plugins 页的组件开关或各自侧栏/面板内的局部设置。`verify:browser` 在 0.4.0-rc.2 与 0.3.0-rc.4 上真实打开本包 Plugins 详情：两版都验证设置表单、保存控件和保存后的成功反馈；0.4 额外验证「设置 / 概述」页签与概述预览图，0.3 验证单页中的包概述描述与内联设置。

## 包含的插件

| 子包 | 行 id | 迁移前状态 | 功能 |
| --- | --- | --- | --- |
| `plugins/turn-chime` | `turn-chime` | 启用 | 后台回合结束时响铃并弹系统通知 |
| `plugins/prompt-quickfill` | `prompt-quickfill` | 新增 | 输入框下方「快捷提示词」按钮：自定义提示词预设库，点一条填入输入框 |
| `plugins/token-usage` | `token-usage` | 启用 | 按接入点 + 模型二级统计 token，底部状态条 + 面板 |
| `plugins/skill-pack` | `skill-pack` | 新增 | 仓库技能包：把 `skills/` 注册成技能提供者 |
| `plugins/ps-inventory` | `ps-inventory` | 新增 | 左侧栏入口（仅 Windows PowerShell）：只读统计命令、模块、PATH、工具与已安装包 |
| `plugins/session-summary` | `session-summary` | 新增 | 从本地会话日志提取结构化摘要，生成交接 Markdown（Host 路由） |
| `plugins/remote-relay` | `remote-relay` | 新增 | 远程中转：UU远程终端里的逐行 CLI、本机 token 桥和调度非归档工作会话的专用助理 Agent；侧栏有常驻入口、连接状态点与只读交流面板 |
| `plugins/btw` | `btw` | 新增 | `/btw [问题]`：把当前对话续接成旁支分支并在右侧栏打开，用于快速追问、核对或解释，不打断主对话 |
| `plugins/project-memory` | `project-memory` | 新增 | 项目与记忆：按工作区自动推导项目，自动提取并保存项目内高置信记忆，自动索引工作区文本，侧栏面板可审查、撤销与设置 |
| `plugins/follow-up` | `follow-up` | 新增 | 后续提问推荐：主回答完成后用当前模型额外生成几条后续问题，显示在回合下方，点击填入输入框并单独记录额外 Tokens |
| `plugins/generative-ui` | `generative-ui` | 新增 | 生成式界面：模型按白名单协议生成卡片、图表、表格与交互控件，Host 校验、Client 固定 React 组件安全渲染，失败保留普通文本 |

当前 11 个功能默认全开，全部可在 DSH Plugins 页逐个开关（`turn-chime`、`prompt-quickfill`、`token-usage`、`skill-pack`、`ps-inventory`、`session-summary`、`remote-relay`、`btw`、`project-memory`、`follow-up`、`generative-ui`）。`project-memory` 在左侧栏提供「项目与记忆」入口：按工作区自动建立项目，自动提取并保存项目记忆，自动索引文本文件，面板展示全部自动保存记忆、待确认候选、项目设置、索引统计、活动与提取用量；详见 [plugins/project-memory/README.md](plugins/project-memory/README.md)。`follow-up` 与 `generative-ui` 使用 `conversation.chat.turnTail` 在每个已完成回答下方分别显示后续提问与生成式界面，没有额外侧栏面板；详见 [plugins/follow-up/README.md](plugins/follow-up/README.md)、[plugins/generative-ui/README.md](plugins/generative-ui/README.md)。`remote-relay` 在左侧栏提供常驻「远程中转」入口：远程终端有连接时显示绿色状态点，点击可只读查看终端交流；用法、端点文件与安全边界见 [plugins/remote-relay/README.md](plugins/remote-relay/README.md)。表格里的「迁移前状态」列记录的是合并前的独立 bundle 状态，不是当前默认值。模型浏览器（model-selector-bigger）与模型快捷项（model-quickpick）已在 0.3.0 移除。本包自定义的子代理模型指定功能已在 0.5.0 移除；子智能体的递归深度、并发数量、默认模型和允许模型设置请使用 DSH 官方「插件 → 子智能体」页。MCP 管理（`mcp-console`）已在 0.5.1 移除，仓库 MCP 包（`mcp-pack`）已在 0.5.3 移除；MCP 服务器统一由官方 Connectors 页的 profile 服务器行管理。该页来自实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用，可在「插件 → 实验性插件」启用，或把包加入 profile 的 `dsh.profile.bundles`；它管理 profile 中的 `@deepseek-ai/dsh-mcp-manager/server` 行，不列出旧 `mcp-manager.servers` 设置条目。0.9.0 进一步移除 `ck-control`（控制面板/更新/回滚）、`session-export`（会话导出/长图）、`opening-injections`（上下文洞察）、`agent-memory`（智能体记忆）、`skills-manager`（技能管理）、`terminal-cli`（命令行模式）与 `agent-bus`（本机 Agent 命令行总线）；相关 `$DSH_HOME` 与 `~/.agent-bus` 历史数据不自动删除。

另有随同一个 bundle 安装的**研究员 Agent 预设**（Loader 行 `preset-researcher`，`id: researcher`）。它不是子包，不计入 11 个功能，不进入功能开关表；安装后在 DSH 模式列表中选择「研究员」即可使用。预设要求每个实质研究阶段先给计划并等待确认，强调论文全文证据、研究资源只读和外部内容不可信，并把入口技能 `presets/researcher/skills/researcher-guide/SKILL.md` 只挂在研究员模式内。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.12。

**文档写作 Agent 预设**（Loader 行 `preset-writer`，`id: writer`，显示名「文档写作」，`order: 7`）同样随包安装，不改变默认的 `standard`，也不改动研究员预设。它以 DSH 的 `standard` 为底稿，完整保留全部 33 条 standard 插件条目、配置与平台条件；只把 persona 换成写作规则，并在保留官方内置技能目录后追加 `presets/writer/skills`，让 `writer-guide` 只在文档写作模式可见。规则先判断文体和读者：学术论文与学位论文保持正式克制，技术文档保留命令、参数、前提与警告，公文与商务沿用来文体例，科普与个人文章才可自然口语。用户要求、项目规范与作者样本优先；改写守住数字、日期、引用、术语、限定条件、代码与结论强度，不编造材料或经历，不以检测分数为目标。技能入口为 `presets/writer/skills/writer-guide/SKILL.md`，`references/zh-patterns.md` 与 `en-patterns.md` 按需提供中英文模式与边界。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.12.1。

**许愿者 Agent 预设**（Loader 行 `preset-wisher`，`id: wisher`，显示名「许愿者」，`order: 8`）用于“许愿式”任务的目标澄清。它先理解用户真正想要的结果，只问会改变目标、范围或验收的问题，帮助用户在冲突或过大的想法中做取舍，最终整理成可直接交给执行 Agent 的《愿望单》，写清愿望、完成时的样子、验收、边界、这次不做、交给执行 Agent 决定的事项、冲突优先级以及待确认的假设。它只做目标澄清，不实施任务；读取和搜索工具为只读，不挂载终端、写入、网络、技能、子代理或长期状态插件。用户确认草案后，把定稿粘贴到执行模式的新会话即可；本模式不自动切换，也不设置专属入口技能。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.15。

## 旁支对话 `/btw`

在已经发送过消息的主对话中输入 `/btw [问题]`（或从 `/` 命令菜单选择 `btw`）。启用时，Host 优先用 DSH `ctx.sidechat.fork`；未挂载该可选服务时，DSH 0.4 使用 `ctx.sessionController.forkSession(agent.id, () => ({ cut: { kind: 'latest-completed-turn' }, meta: { origin: 'side' } }))` 创建旁支，DSH 0.3 回退到 `ctx.sessionController.fork({ origin: 'side' })`，从当前对话续接一条旁支分支；提供的问题会以普通用户提示投递到旁支并开始回答，不提供问题时只打开空白旁支。执行命令的浏览器标签随后在右侧 Sidebar 打开该旁支的嵌入对话，可继续多轮追问；主对话继续原任务，旁支问答不会追加到主对话的模型历史。

`/btw` 不接受附件；来源尚无已开始的回合、或来源本身是旁支 / 子代理时会返回错误。关闭 `btw` 组件行会同时注销斜杠命令与浏览器监听。完整边界见 [plugins/btw/README.md](plugins/btw/README.md) 与 [开发文档/功能总览.md](开发文档/功能总览.md) §2.16。

## 项目与记忆 `project-memory`

每个 DSH 工作区自动成为一个项目，不复制工作区文件。会话完成回合后，`project-memory` 按显式记忆信号或每 4 个有效回合节流触发一次结构化提取，使用当前会话模型（`maxTokens` 400、无工具）生成候选；校验证据必须逐字来自当前回合、排除敏感信息、检查重复与抑制记录。高置信、项目范围、带用户证据的新增记忆自动保存；其余进入「待确认」。全局记忆不自动保存。

面板展示全部自动保存记忆与手动记忆，可按状态、来源、范围与关键词筛选；「全部自动保存」按钮直接筛出自动来源记录。每条记录可编辑、置顶、停用/恢复、以后不要提及或删除；活动页可撤销自动保存。项目页签可编辑说明、指令与 `default` / `project-only` 记忆模式；内容索引页签可查看文件/分块/跳过统计并刷新。

`project-memory` 自动索引工作区内的 UTF-8 文本文件，跳过 `.git`、`node_modules`、隐藏文件、常见二进制与大文件，把可重建缓存写入 `$DSH_HOME/ck-plugin-suite/project-memory-index/`；主状态写入 `$DSH_HOME/ck-plugin-suite/project-memory.json` v1。每轮按最新用户输入检索少量索引片段，与项目说明、指令及预算内的活跃记忆一起注入 `project-memory:context` 段落。文本索引不解析 PDF/Office/图片/音视频。

`project-only` 仅限制本插件的记忆边界：不注入或自动保存全局记忆，面板隐藏全局筛选与候选，接口拒绝在该项目下手动保存全局记忆；仍保存与使用项目记忆和同项目历史。它不隔离 DSH 原生 `AGENTS.md`、工具、MCP、继承会话历史或模型提供商。自动提取会使用当前会话模型，把当前回合文本发送给该模型提供商并消耗 Tokens；可在设置中关闭自动提取、自动保存、历史引用或内容索引。子代理与旁支不自动提取或注入。完整用法、限制与测试见 [plugins/project-memory/README.md](plugins/project-memory/README.md) 与 [开发文档/功能总览.md](开发文档/功能总览.md) §2.17。

## 后续提问推荐 `follow-up`

普通主会话完成回答后，`follow-up` 用当前会话模型额外做一次无工具短调用（`maxTokens` 300），生成最多 3 条后续问题，显示在回合尾部的「可能的后续提问」区域。提示词优先保留最新用户问题与最终回答，长消息保留开头和结尾。点击一条只填入输入框，不自动发送；输入框已有不同内容时先确认替换。本次额外 Tokens 显示在建议行右侧。

额外调用的总调用数、失败数、输入/输出/cache Tokens（总额缺失时计入缓存读写）与最多 200 条建议记录保存在 `$DSH_HOME/ck-plugin-suite/follow-up-suggestions.json` v1；记录状态为 `ready`（有效建议）、`empty`（合法空结果）或 `failed`（无效 JSON/调用失败）。`GET /follow-up/api`（必需鉴权）可按会话与回合读取。只有 `source.kind === 'user'`（旧日志缺 source 兼容）的真人用户消息被当作用户提问，子代理、旁支、非 completed 回合和合成目标/上下文注入不触发；`session/disposed` 会中止该会话在途调用。合法空结果不显示建议，失败/无效 JSON 显示简短失败提示，失败前已回报的 usage 仍入账，主回答不变。Client 在 1.2 秒后显示生成中提示，用约 90 秒有界退避等待终态记录（5xx/网络继续重试，4xx 停止并显示不可用提示）。使用当前模型提供商并消耗额外 Tokens；关闭 Loader 行后停止调用。完整限制见 [plugins/follow-up/README.md](plugins/follow-up/README.md) 与 [开发文档/功能总览.md](开发文档/功能总览.md) §2.18。

## 生成式界面 `generative-ui`

普通主会话完成回答后，`generative-ui` 用当前会话模型额外生成 `genui/v1` 声明式 UI 描述（`maxTokens` 800、无工具）。Host 解析并校验白名单组件，Client 用固定 React 组件库把卡片、指标、柱状图、折线图、表格、页签、滑块、进度、提示与步骤显示在回合尾部，并显示本次额外 Tokens。

协议只允许受控文本、有限数值和固定组件；没有 `eval`、任意生成代码、HTML、脚本、URL、iframe、WebView 或外部资源。数值字段只接受 JSON number，坐标限制 ±1e12，表格列名拒绝原型链键，重复页签 id 自动去重；`tabs` 使用 roving `tabIndex` 与左右/Home/End 键切换，`slider` 使用原生 range 与 `aria-valuetext`，进度条有 `progressbar` 语义，图表提供包含数据的 `role="img"` 摘要；图表和进度使用包内固定 SVG/CSS、主题 token 与无主题 fallback。模型调用/解析只使用真人用户消息与最终回答，并优先保留最新内容及长回答结尾；失败时已回报 usage 一并入账，模型调用失败或描述无效时保留普通 Markdown 回答并显示短文本回退；`useUi:false` 不显示卡片但保存 `status: 'none'` 终态记录让 Client 停止轮询。Client 在 1.2 秒后显示生成中提示，约 90 秒有界等待终态记录（ready/fallback/none），4xx 显示不可用提示、仅重试耗尽显示超时。额外调用用量与最多 200 条记录保存在 `$DSH_HOME/ck-plugin-suite/generative-ui.json` v1，`GET /generative-ui/api`（必需鉴权）可读取。完整协议、安全边界与限制见 [plugins/generative-ui/README.md](plugins/generative-ui/README.md) 与 [开发文档/功能总览.md](开发文档/功能总览.md) §2.19。

## 技能管理（已移除）

0.9.0 按用户决定移除 `plugins/skills-manager`、Loader 行、`GET/POST /skills-manager/api` 路由、Workspace 技能管理面板、YAML frontmatter 改写与 `yaml` AST 调用。仓库技能包 `skill-pack` 保留：`skills/` 仍作为 `ck-pack` provider 注册，`skill-overrides.json` 的有效调用开关合并与损坏时 fail-closed 行为继续有效。技能列表与同名遮蔽改由 DSH 官方技能注册表/技能目录提供。历史 `$DSH_HOME/ck-plugin-suite/skill-overrides.json` 不自动删除。

## 命令行模式（已移除）

0.9.0 按用户决定移除 `plugins/terminal-cli`、Loader 行、`dsh-tui` 启动器与交互/exec CLI、回环桥、`/ck-suite/terminal-cli/*` 路由、桌面实时独占界面和租约状态机。当前包不再生成 `dsh-tui` 启动器或 `terminal-cli-endpoint.json`；终端能力由 DSH 官方 CLI 提供。历史 `$DSH_HOME/ck-plugin-suite/bin/dsh-tui*` 与旧端点文件不自动删除，但不再由本包启动或更新。

## 本机 Agent 命令行总线（已移除）

0.9.0 按用户决定移除 `plugins/agent-bus`、Loader 行、`bin/agent-bus*` 命令入口、`lib/agent-bus/` 的 CLI/broker/Host 包装实现、两份 `agent-bus` 测试与 `docs/AGENT-BUS.md`。当前包不再提供 `agent-bus` 命令，也不再写入 `~/.agent-bus/bin` 命令包装或修改进程 PATH；根包的 `bin.agent-bus` 与 `test:agent-bus` 已移除。历史 `~/.agent-bus/` 下的状态、缓冲与包装文件不自动删除，但不再由本包维护或调用。

## 智能体记忆（已移除）

0.9.0 按用户决定移除 `plugins/agent-memory`、Loader 行、`memory` 工具、`/ck-suite/memory` 路由、记忆段落注入与 `scripts/export-legacy-memory.mjs`。当前包不再提供智能体记忆功能或管理界面；长期规则与背景由用户自行维护 DSH 官方 `AGENTS.md`。历史 `$DSH_HOME/ck-plugin-suite/memory.json` 与 `memory.json.bak` 不自动删除。

## 安装

在 DSH 的 **Plugins** 页选择 **Add plugin**，指向本仓库根目录（相对路径 `.`，即 `cordis.patch.yml` 所在目录）。

0.10.0 沿用 DSH `0.3.0-rc.4` 推荐基线与 `0.4.0-rc.2` 对照；0.9.0 已在两个版本通过隔离真实门禁，0.10.0 的真实门禁结果记在 [开发文档/测试基线.md](开发文档/测试基线.md)。根包与子包都不声明 `engines.dsh` 或 DSH peer dependency，DSH 不会因版本不一致拒绝安装或启用；插件可以在其它 DSH 版本上加载，是否全部功能可用取决于 DSH API 兼容性。历史 0.5.3 硬声明 `0.3.0-rc.2`、0.6.0 硬声明 `0.3.0-rc.3`；旧 0.5.3 在 rc3 上仍会被 DSH 拒绝，需先卸载再重新安装。安装后 14 个组件行一起加载；任一功能或预设行激活失败时，其它行不受影响，诊断留在 DSH 插件页对应行。

安装前先停用并卸载迁移前的 `@local/*` bundle（含已移除功能对应的旧包）。两个来源同时启用会让 Client 模块图因重复包名失败。卸载命令在 DSH profile 目录执行：

```powershell
pnpm remove @local/turn-chime @local/prompt-enhancer @local/dsh-svg-figure @local/dsh-token-usage @local/dsh-reasoning-effort @local/local-cli-bridge @local/model-selector-bigger @local/opening-injections @local/dsh-ollama-local @local/dsh-session-subagent-models
```

此前的独立 Git 导出插件已从 bundle 中移除，无需再卸载。

## 索引源

通过插件索引安装时，先在 **Plugins** 页添加一个索引源，再在索引里选「ZhanJH的插件包」。

索引文件在本仓库的 `market/index.json`。仓库启用 GitHub Pages（发布源选 `main` 分支的根目录）后，索引地址是 `https://zhanjhe.github.io/dsh-plugins/market/index.json`。索引里的版本指向最新 tag 的固定 commit。

添加索引源前同样要先卸载旧 bundle，避免同名 Client 模块 id 同时激活。

## DSH 版本与插件更新

0.10.0 沿用 DSH `0.3.0-rc.4` 推荐基线（`shared/catalog.js`）；0.9.0 已在隔离环境通过 DSH `0.4.0-rc.2` 的 profile/runtime/browser/parity 门禁。推荐版本只作建议，不用于禁止加载或启用。0.9.0 已删除内置 GitHub 更新检查、一键更新与离线回滚界面；插件安装、启用、更新和卸载统一使用 DSH 官方 Plugins 页。若需回滚到 0.8.0 或更早版本，可在完全退出 DSH 后使用官方 CLI 重新安装固定的 Git commit；`market/index.json` 以追加方式保留已发布版本条目，不改写旧版本。

0.10.0 的发布流程沿用项目约定：发布提交 T 包含全部改动与版本号（必须包含新增子包、`shared/llm.js`、`test/llm.mjs` 与全部文档），在 T 上打 `v0.10.0` tag；后续只更新发布元数据的提交 M 把 0.10.0、T 的完整 40 位 SHA、`publishTimestamp`、`engines.dsh`/`recommendedDsh`（0.3.0-rc.4）写入 `market/index.json`，并保留已发布的 0.7.1/0.8.0/0.9.0。M 还必须把市场包条目的中英文描述从 0.9.0 的“8 项功能”更新为 11 项功能，否则追加 0.10.0 后 `test/versions.mjs` 会因描述计数不符而失败。发布提交 T 上直接运行 `npm run verify:release` 会明确报告“当前版本尚未进入索引”，M 完成后应通过；`v0.10.0` tag 与 `source.commit` 始终指向同一个 T。发布提交 T 不改 `market/index.json`，0.10.0 条目由 M 写入。

## 静态检查与真实宿主门禁

- `npm run static` 依次运行 ESLint、`tsc -p tsconfig.check.json` 与 `npm run docs:check`。ESLint 覆盖全部自有 JS/MJS；TypeScript 先对契约、共享纯函数与文档生成脚本做严格 JSDoc 检查，后续可逐步扩大 `tsconfig.check.json` 的 include 列表。
- `npm test` 通过 `scripts/test-manifest.mjs` + `scripts/run-tests.mjs` 顺序运行全部测试，最后执行架构审计。支持 `--group core|plugins|audit`、`--only id,id`、`--filter text`、`--list`、`--json`、`--report path` 与 `--bail`。`npm run docs:sync` 从 `architecture/contract.mjs` 生成六个文档的计数块和 package/locale 描述计数；`docs:check` 只检查不写入。
- `verify:profile`、`verify:runtime`、`verify:browser` 与 `verify:parity` 都从真实 `npm pack` 产物安装，临时 `DSH_HOME` 每次唯一并清理。传 `--require-dsh` 或设置 `VERIFY_REQUIRE_DSH=1` 时，缺少 DSH 安装会明确失败，不再打印 SKIP 后退出 0。
- `.github/workflows/real-host.yml` 在自托管 Windows Runner 上按矩阵运行 DSH `0.4.0-rc.2` 与 `0.3.0-rc.4` 四项真实门禁；Runner 变量与手动触发方式见 [docs/REAL-HOST-CI.md](docs/REAL-HOST-CI.md)。普通 CI 增加 `npm run static` 与 `test-report.json` 上传。
- 运行时依赖只保留 `proper-lockfile`；`yaml` 已随技能管理功能移除。开发依赖为 ESLint、TypeScript、Node 类型与 Playwright。

## 文档入口

- [AI 协同开发约定](AGENTS.md) 规定智能体角色、编辑边界、测试门禁和报告格式。
- [开发文档索引](开发文档/README.md) 汇总功能基线、架构、测试、升级和版本文档。
- [技术细节索引](docs/README.md) 汇总实现维护说明。

## 结构与技能、MCP 数据

- `cordis.patch.yml`：唯一 patch layer，1 条 `insert`，内含 14 条 Loader 行。11 条可开关功能行分别指向 `./plugins/<dir>/index.js`；`preset-researcher`、`preset-writer`、`preset-wisher` 分别声明 `@deepseek-ai/dsh-agent-preset` 的 `researcher`、`writer`、`wisher` 模式。功能行不带 config 布尔开关；0.9.0 已删除旧控制面板行 `ck-plugin-suite`、`agent-memory`、`skills-manager`、`terminal-cli` 与 `agent-bus` 行。
- `plugins/`：11 个独立子包，各自有 `package.json`、`index.js`、`locale/{zh,en}.json`、`icon.svg`，9 个有界面的功能另有 `client.js`、`exports["./client"]` 与 `dsh.client`（web、immediately、官方 UI 包 inject）。DSH Client Loader 按启用行加载各自的模块，模块 id 等于子包名；根包没有合并 Client。`plugins/btw` 的 Host 注册 `/btw`，优先用 `ctx.sidechat.fork`；无 sidechat 时 0.4 用 `sessionController.forkSession` 写入 `meta.origin='side'`，0.3 回退 `sessionController.fork({ origin: 'side' })`，Client 收到本地 `command/executed` 后在右侧 Sidebar 打开该旁支。`plugins/project-memory` 的 Host 用 `workspaceRegistry`、`sessionQuery`、`llm` 与 `systemPrompt`，Client 提供侧栏「项目与记忆」面板；`plugins/follow-up` 与 `plugins/generative-ui` 用 `conversation.chat.turnTail` 在已完成的回合提供额外推荐与白名单界面，各自保存独立 Tokens 账本，不修改主回答或会话事件。0.9.0 删除了 `ck-control`、`session-export`、`opening-injections`、`agent-memory`、`skills-manager`、`terminal-cli`、`agent-bus` 七个子包。子包版本统一跟随根包版本，升版时跑 `npm run version:sync`。
- `presets/researcher/skills/researcher-guide/SKILL.md` 与 `presets/writer/skills/writer-guide/`：研究员与文档写作预设的专属技能；两者都不进入 `skills/` 全局技能目录，只有对应预设通过 `skill-filesystem` 的 `customSkillDirs` 挂载。writer 入口旁有 `references/zh-patterns.md`、`references/en-patterns.md` 按需加载；许愿者不设专属入口技能。
- `skills/`：31 个技能（30 个目录技能 + `semantic-scholar.md`）与 `skills/pool/` 的 329 个叶子技能。`skill-pack` 以 `bundled` 来源、rank 600 注册，所以项目根或 `~/.dsh/skills` 里的同名技能优先。分组技能里用相对链接 `../pool/<leaf>/SKILL.md` 指向叶子，`npm run skills:check` 校验 frontmatter 与链接。
- MCP 服务器统一在官方 Connectors 页新增为 profile 服务器行；本包不再携带 `mcp/` 目录，也不再调用 `mcpManager.register()`。
- `shared/`：Host 侧共享层，Client 模块图不能 import。`http.js` 统一注册 Web 路由，显式要求 DSH WebServer 鉴权，并做 content-type、body 上限与错误脱敏；`compat.js` 提供路径解析、运行时 DSH 版本读取与旧 sidecar 一次性迁移；`file-store.js` 提供跨进程锁与 JSON 事务（prompt-quickfill/session-summary/project-memory/file-store 测试）；`llm.js` 提供当前会话模型解析、无工具有界文本调用与独立 Tokens 账本（follow-up/generative-ui 与 `test/llm.mjs`）；`skill-overrides.js` 管理随包技能覆盖，`timers.js` 兼容 DSH 0.3/0.4 的 timer 服务；`catalog.js` 是 DSH 版本敏感字符串的人工核对清单，Host 尽量引用而不是复制字面量。
- `architecture/contract.mjs`：唯一架构契约；子包清单、敏感面和豁免理由都在这里。
- `audit/`：零依赖架构审计。规则与基线见 [开发文档/架构审计.md](开发文档/架构审计.md)。
- `scripts/`：版本同步、技能导入与校验 `import-skills.mjs` / `check-skills.mjs`、打包清单、`verify-common.mjs` 的真实 tarball/严格 DSH 公共逻辑、profile 组合校验、运行时激活校验 `verify-runtime.mjs`、浏览器交互校验 `verify-browser.mjs`、parity 入口与发布元数据校验 `verify-release.mjs`；`doc-counts.mjs` / `sync-doc-counts.mjs` 负责文档计数生成，`test-manifest.mjs` / `run-tests.mjs` 负责统一测试运行器。
- `开发文档/`：模块结构、升级检查表、架构审计、测试基线、变更记录。[功能总览.md](开发文档/功能总览.md) 是全部功能的基线文档，功能协商与改动以它为准：先改文档，再改代码。
- `test/`：结构检查与目录漂移检查。`npm test` 通过统一运行器跑清单中的结构/契约测试、`verify-gates` 的 tarball 与严格 DSH 行为、`doc-counts`、`test-runner`、`boundary-inputs` 的终端净化模糊与畸形事件边界、`workflows` 的 CI 策略、各保留子包分支测试、技能包校验、9 个独立 Client 包检查，最后跑架构审计。`test/llm.mjs`、`project-memory` 的 store/extract/indexer/prompt/host/client 六组、`follow-up` 的 suggest/store/host/client 四组、`generative-ui` 的 schema/store/host/client 四组测试均已纳入统一清单。可选入口 `npm run test:smoke`、`npm run test:catalog`、`npm run test:btw`、`npm run test:parity`（parity 需要 DSH 提供 persistence 桥接，拿不到就报 UNVERIFIED）、`npm run skills:check`，审计入口为 `npm run audit` 与 `npm run audit:strict`。控制面板 `control-api`/`auto-update`、旧 `test:context`/`test:session-export`、agent-memory、`skills-manager`、`terminal-cli` 与 `agent-bus` 测试已随功能删除。

- 根包以 `@zhanjhe/dsh-plugins` 安装（`@zhanjhe` 对应 GitHub 账号 ZhanJHE 的小写作用域；`github:ZhanJHE/dsh-plugins#<commit>` 之类的字符串是安装来源），持有 patch、共享层、技能与显示元数据。11 个功能是位于 `plugins/*` 的嵌套本地包，是 DSH Loader 行和 Client 模块的真实归属；它们不单独发布，也不在根包里被动态装配。三条预设行不属于功能子包，也不进功能开关列表；0.9.0 已删除 `shared/modules.js`。

## 升级

1. 按 [开发文档/升级检查表.md](开发文档/升级检查表.md) 从当前版本对应的 `v<T>` 段逐段核对 DSH upgrade guide。
   从 0.9.0 升级到 0.10.0：新增 `project-memory`、`follow-up` 与 `generative-ui` 三个子包与 Loader 行。`project-memory` 新增 `/project-memory/api`、`project-memory:context` 段落、工作区文本索引缓存 `$DSH_HOME/ck-plugin-suite/project-memory-index/` 与主状态 `$DSH_HOME/ck-plugin-suite/project-memory.json` v1；`follow-up` 新增 `/follow-up/api`、回合尾部后续提问与 `$DSH_HOME/ck-plugin-suite/follow-up-suggestions.json` v1；`generative-ui` 新增 `/generative-ui/api`、`genui/v1` 白名单校验与固定 React 组件渲染，状态存于 `$DSH_HOME/ck-plugin-suite/generative-ui.json` v1。没有删除或改名既有功能、配置与数据；原 `btw`、`remote-relay` 等行保持原 id 与开关状态。三个新功能默认开启，`project-memory` 的自动提取/自动保存与两个新功能的额外模型调用也随之默认开启；第一次激活只按已有工作区创建项目记录，升级不会自动提交、发布或改写 `market/index.json`。若不需要额外模型调用，可在 DSH Plugins 页关闭 `follow-up`/`generative-ui` 行，或在「项目与记忆」设置中关闭对应自动功能；已有 `AGENTS.md`、工具、MCP 与会话历史不受这些插件控制。
   从 0.8.0 升级到 0.9.0：移除 `ck-control`、`session-export`、`opening-injections`、`agent-memory`、`skills-manager`、`terminal-cli`、`agent-bus` 七个子包及 Loader 行，移除侧栏控制面板、会话导出按钮/长图、上下文洞察、智能体记忆/编辑器、技能管理面板/API、`dsh-tui` 启动器与命令行模式、`agent-bus` 命令行工具与包装管理、内置更新/回滚界面、`shared/modules.js`、`scripts/export-legacy-memory.mjs`、`bin/agent-bus*` 与 `lib/agent-bus/`。功能开关和插件管理改用 DSH 官方 Plugins 页；`$DSH_HOME/ck-plugin-suite` 下的历史数据（如 `memory.json`、`memory.json.bak`、`skill-overrides.json`、`prompt-presets.json`、`session-summaries.json`、`update-state.json`、`terminal-cli-endpoint.json` 与 `bin/dsh-tui*`）以及 `~/.agent-bus/` 的运行数据与包装不自动删除。长期规则可自行维护在 DSH 官方 `AGENTS.md`。推荐 DSH 仍为 `0.3.0-rc.4`。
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
2. 跑 `npm run static`、`npm test` 与 `npm run audit`；`npm test` 失败时可加 `--only`/`--group` 重跑子集，`--report test-report.json` 留结构化摘要；`npm run test:parity` 只在宿主提供 persistence 桥接时执行，拿不到桥接时报 UNVERIFIED 不算回归。
3. `npm run audit:strict` 是发布前的人工门禁：逐条确认欠账已整改，或写入带 `message`、`reason`、`expires` 的豁免并在 CHANGELOG 记账。
4. 在 DSH Plugins 页确认 11 条可开关功能行和 `preset-researcher`、`preset-writer`、`preset-wisher` 行共 14 个组件正常显示并可逐个开关；打开本包详情，确认「概述」显示预览图、「设置」显示项目与记忆全局设置表单且保存后提示成功（该表单依赖 `project-memory` 行启用）；研究员、文档写作、许愿者在模式列表中可选择。选择「文档写作」后确认可用工具与当前 DSH 的 `standard` 一致（0.3 保留 workflow 两个包；0.4 缺少这两个包时自动禁用对应子项），且技能目录中有 `writer-guide`。关闭一个带界面的功能应同时停用其侧栏或回合尾部入口，重新开启后恢复。`btw` 默认开启，在一个已开始的普通主对话输入 `/btw 这个错误是什么意思？`，确认右侧栏打开续接原上下文的旁支对话并开始回答，主对话继续原任务；空白 `/btw` 打开空旁支，关闭 `btw` 行后命令与自动打开都消失。`remote-relay` 默认开启，可从侧栏「远程中转」查看连接提示与终端交流，按其 README 从 UU远程终端启动 CLI。`project-memory` 默认开启：确认侧栏「项目与记忆」显示工作区自动项目，项目/全局记忆、待确认、项目设置、内容索引、活动与设置页签可用；普通会话开启自动提取时会自动产生候选或高置信自动保存并写入活动，点击「全部自动保存」能看到自动来源记录且可撤销；「仅项目记忆」模式不显示或保存全局记忆；关闭 `project-memory` 行后入口消失且不注入项目上下文。`follow-up` 默认开启：完成正常回答后回合尾部出现最多 3 条后续提问，点击只填输入框且显示本次额外 Tokens；关闭该行后不再出现且不调用模型。`generative-ui` 默认开启：完成回答后若模型判断适合可视化，回合尾部显示带标题的卡片、图表、表格或可交互页签/滑块，并显示额外 Tokens；关闭该行后不再出现且不调用模型。控制面板、会话导出、上下文洞察、智能体记忆、技能管理、命令行模式与本机 Agent 命令行总线已在 0.9.0 删除，不应再出现对应行或入口，不应再生成 `bin/dsh-tui*`、端点文件或 `agent-bus` 命令包装。
5. 核对本版敏感点：Token 缓存版本与映射指纹、`ctx.configEditor.configuration()`、投影视图与 `sessionProjections.onEventChanged`、`BUNDLED_SKILL_RANK` 600 与覆盖表事件、DSH WebServer 路由 `auth: 'required'`、`shell.bottom` 单槽优先级、预设技能路径解析、文档写作预设对 `standard` 的继承与可选 workflow 包探测、writer 技能目录、远程中转权限失败关闭与持久 feed、`btw` 的 `ctx.commands.register` / `ctx.sidechat.fork` / `forkSession` / `ctx.sessionController.prompt` / Client `command/executed` / `ctx.sidebarRight.openResource`、`project-memory` 的 `workspaceRegistry.resolveBySession` / `sessionQuery` 检索 / `session/event` 完成回合监听 / `agent/pre-step` 上下文检索 / `llm` 模型调用与当前会话模型 / `systemPrompt.section` / `/project-memory/api` 鉴权 / 文本索引跳过与上限 / `project-memory.json` 事务与损坏不覆盖 / `project-only` 仅限制本插件记忆边界、`follow-up`/`generative-ui` 的 `session/event` 完成回合触发 / `llm.prepareCall` 当前会话模型 / `/follow-up/api` 与 `/generative-ui/api` 鉴权 / `conversation.chat.turnTail` 槽位 / 本地 Tokens 账本与损坏不覆盖，以及 `generative-ui` 的 `genui/v1` 白名单校验 / 固定 React 渲染 / 无任意代码执行 / 交互状态与失败文本回退。
6. 更新 CHANGELOG 与架构契约版本后再发布。详见 [开发文档/测试基线.md](开发文档/测试基线.md)。
7. 发布前跑 `npm run verify:pack`（打包清单）、`npm run verify:profile`（从真实 tarball 安装 scratch profile 并断言 `--dump-config`）、`npm run verify:runtime`（临时 `DSH_HOME` 真正启动 Web Host，检查组件/预设激活与鉴权路由）、`npm run verify:browser`（真实浏览器打开远程中转只读面板与 token 面板）与 `npm run verify:parity`。正式或定时运行设置 `VERIFY_REQUIRE_DSH=1`（或在命令后加 `--require-dsh`）避免缺少 DSH 时 SKIP 通过。这些不进 `npm test`，需要 DSH 安装环境；自托管 Runner 方式见 [docs/REAL-HOST-CI.md](docs/REAL-HOST-CI.md)。正式发布并在发布提交 T 上打 `vX.Y.Z`、后续元数据提交 M 写入 `source.commit` 后，再跑 `npm run verify:release` 核对 tag、commit 与包内版本一致。
