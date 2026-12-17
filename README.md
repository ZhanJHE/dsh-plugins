# ZhanJH的插件包

单包 bundle：一个 npm 包、一条功能 Loader 行、一条研究员预设 Loader 行、一个 Host 入口、一个 Client 入口。11 个功能以源码模块形式放在 `plugins/`，由根 `index.js` 按本行 config 的开关统一装配。安装、迁移、升级只维护这一处。仓库同时携带技能库：`skills/` 随包走。

## 侧栏入口

左侧栏的「插件包选项」打开选项面板。选项按多级列表展示：先列全局选项，再逐行列出插件及其开关和设置项；没有折叠操作。
开关通过 `configEditor` 改写本 Loader 行的 config 字段。普通 config 字段改动触发 Loader 热重载，插件按新开关重新装配，Host 与 Client 同步生效。

控制面板是常驻功能模块（`plugins/ck-control`），由 config 的 `ckControl` 开关控制。**不要关掉它**：面板关闭后侧栏入口和所有开关都会消失，没有 UI 恢复路径。恢复需手工编辑 profile 的 `cordis.patch.yml`，把 `ck-plugin-suite` 行的 `config.ckControl` 改回 `true`，再重启 DSH。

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
| `plugins/agent-memory` | `agent-memory` | 新增 | 智能体长期记忆：在 AGENTS.md 受管块中保存，提供 `memory` 工具和面板管理 |
| `plugins/remote-relay` | `remote-relay` | 新增 | 远程中转：UU远程终端里的逐行 CLI、本机 token 桥和调度非归档工作会话的专用助理 Agent；侧栏有常驻入口、连接状态点与只读交流面板 |
| `plugins/ck-control` | `ck-control` | 新增 | 侧栏入口与逐个子包开关 |

当前 11 个功能默认全开。`ck-control` 常驻、不可停用；其余 10 项都可切换：在侧栏面板关闭，或把 `config` 里对应的 flag 改成 `false`。`remote-relay` 在左侧栏提供常驻「远程中转」入口：远程终端有连接时显示绿色状态点，点击可只读查看终端交流；用法、端点文件与安全边界见 [plugins/remote-relay/README.md](plugins/remote-relay/README.md)。表格里的「迁移前状态」列记录的是合并前的独立 bundle 状态，不是当前默认值。模型浏览器（model-selector-bigger）与模型快捷项（model-quickpick）已在 0.3.0 移除。本包自定义的子代理模型指定功能已在 0.5.0 移除；子智能体的递归深度、并发数量、默认模型和允许模型设置请使用 DSH 0.3 官方「插件 → 子智能体」页。MCP 管理（`mcp-console`）已在 0.5.1 移除，仓库 MCP 包（`mcp-pack`）已在 0.5.3 移除；MCP 服务器统一由 DSH 0.3.0-rc.3 官方 Connectors 页的 profile 服务器行管理。该页来自实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用，可在「插件 → 实验性插件」启用，或把包加入 profile 的 `dsh.profile.bundles`；它管理 profile 中的 `@deepseek-ai/dsh-mcp-manager/server` 行，不列出旧 `mcp-manager.servers` 设置条目。

另有随同一个 bundle 安装的**研究员 Agent 预设**（Loader 行 `preset-researcher`，`id: researcher`）。它不是子包，不计入 11 个功能，不进入功能开关表；安装后在 DSH 模式列表中选择「研究员」即可使用。预设要求每个实质研究阶段先给计划并等待确认，强调论文全文证据、研究资源只读和外部内容不可信，并把入口技能 `presets/researcher/skills/researcher-guide/SKILL.md` 只挂在研究员模式内。详见 [开发文档/功能总览.md](开发文档/功能总览.md) §2.12。

## 研究员与智能体记忆

- 智能体记忆在侧栏「插件包选项」→「智能体记忆」中管理；启用时 Host 注册全局 `memory` 工具，所有模式（含研究员）和子代理都可以调用。
- 记忆保存在 `$DSH_HOME/AGENTS.md` 的受管块；写入使用保守预算：64KB 用户全局指令上限内扣除块外内容、`~/.agents/AGENTS.md` 整文件和 2048 字节余量。官方 agent-instructions 的实际渲染、去重与截断规则更复杂，可能比本包限额更宽。
- 关闭 `agentMemory` 只注销 `memory` 工具、路由和面板编辑区；记忆块保留，且新会话仍会把它注入指令。要停止注入，使用面板的“清空记忆/清空并停用”，或手工删除该块。
- 卸载本 bundle 不会删除 `$DSH_HOME/AGENTS.md` 中的记忆块；卸载前如需清理，先清空记忆或手工删除该块。
- 当前活跃的纯聊天会话不会因写入立即刷新系统指令；新会话和恢复会话会读取最新内容。面板内可点「刷新」重新读取条目，但不会强制当前会话刷新指令。
- 详见 [plugins/agent-memory/README.md](plugins/agent-memory/README.md)。

## 安装

在 DSH 的 **Plugins** 页选择 **Add plugin**，指向本仓库根目录（相对路径 `.`，即 `cordis.patch.yml` 所在目录）。

本版 0.6.1 以 DSH `0.3.0-rc.3` 为推荐与测试基线，但根 `package.json` 不再声明 `engines.dsh` 或 DSH peer dependency。DSH 不会因版本不一致拒绝安装或启用，根入口也不会抛错；插件可以在其它 DSH 版本上加载，是否全部功能可用取决于 DSH API 兼容性。历史 0.5.3 硬声明 `0.3.0-rc.2`、0.6.0 硬声明 `0.3.0-rc.3`；旧 0.5.3 在 rc3 上仍会被 DSH 拒绝，需先卸载再重新安装 0.6.1。安装后功能行和研究员预设行一起加载；预设行激活失败时，功能行不受影响，诊断会留在 DSH 的模式/插件列表中。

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

选项面板的「DSH 版本」行显示当前 DSH 版本、推荐（测试基线）版本和匹配结果。推荐版本是建议值，不用于禁止加载、启用或更新；0.6.1 的推荐基线是 DSH `0.3.0-rc.3`。

「插件包更新」行在 DSH 启动、插件激活时自动读取一次 `market/index.json`。更新检查只信任两个固定地址：本仓库的 raw 索引和 GitHub Pages 镜像索引；raw 不可达时回退到 Pages，整体 8 秒超时。面板上的「检查 GitHub 更新」按钮可随时重新读取。网络失败与索引内容无效分别提示。更新检查接受所有来源和格式合法的更新版本；候选版本推荐的 DSH 版本与当前不同时在面板中提示，仍提供更新。索引使用 `recommendedDsh` 表示推荐版本，并保留 `engines.dsh` 兼容旧版更新器；两者都不阻止新版本加载或更新。自动检查每个新版本只提醒一次，提醒记录保存在 `ck-plugin-suite` 行 config 的 `remindedVersions`（保留最近 20 条）；手动检查会重新显示已提醒的可用版本。

- 本地目录链接安装：可以检查版本，但更新按钮不可用。要用一键更新，需先从 GitHub 固定 commit 安装本 bundle。
- GitHub 固定 commit 安装：检查到新版本后，点「一键更新」调用 DSH 的更新服务并固定到该版本的 commit。更新结果可能需要重启 DSH 才生效。

发布新版本时，先在包含版本号与全部改动的发布提交 T 上打 tag；再用只更新发布元数据的后续提交把 `market/index.json` 的版本、时间戳与 `source.commit`（T 的完整 40 位 SHA）写为正式值，然后推送 main 与 tag。市场索引以 main 上的版本为准，`source.commit` 与 tag 指向同一个 T。

## 文档入口

- [AI 协同开发约定](AGENTS.md) 规定智能体角色、编辑边界、测试门禁和报告格式。
- [开发文档索引](开发文档/README.md) 汇总功能基线、架构、测试、升级和版本文档。
- [技术细节索引](docs/README.md) 汇总实现维护说明。

## 结构与技能、MCP 数据

- `cordis.patch.yml`：唯一 patch layer，1 条 `insert`，内含两条 Loader 行。功能行 `name` 指向根包 `./index.js`，相对路径锚定在 patch 文件旁边，`config` 是 11 个功能开关；预设行 `preset-researcher` 声明 `@deepseek-ai/dsh-agent-preset` 的 `researcher` 模式。
- `plugins/`：11 个子包，各自保留 `package.json`（只存审计需要的字段）、locale、图标和源码。Client 模块 id 与子包名一致。子包版本统一跟随根包版本，升版时跑 `npm run version:sync`。
- `presets/researcher/skills/researcher-guide/SKILL.md`：研究员预设专属入口技能；不进入 `skills/` 全局技能目录，只有研究员模式通过 `skill-filesystem` 的 `customSkillDirs` 挂载它。
- `skills/`：31 个技能（30 个目录技能 + `semantic-scholar.md`）与 `skills/pool/` 的 329 个叶子技能。`skill-pack` 以 `bundled` 来源、rank 600 注册，所以项目根或 `~/.dsh/skills` 里的同名技能优先。分组技能里用相对链接 `../pool/<leaf>/SKILL.md` 指向叶子，`npm run skills:check` 校验 frontmatter 与链接。
- MCP 服务器统一在官方 Connectors 页新增为 profile 服务器行；本包不再携带 `mcp/` 目录，也不再调用 `mcpManager.register()`。
- `shared/`：Host 侧共享层，Client 模块图不能 import。`http.js` 统一注册 Web 路由，显式要求 DSH WebServer 鉴权，并做 content-type、body 上限与错误脱敏；`compat.js` 提供路径解析、运行时 DSH 版本读取与旧 sidecar 一次性迁移；`catalog.js` 是 DSH 版本敏感字符串的人工核对清单，Host 尽量引用而不是复制字面量。
- `architecture/contract.mjs`：唯一架构契约；子包清单、敏感面和豁免理由都在这里。
- `audit/`：零依赖架构审计。规则与基线见 [开发文档/架构审计.md](开发文档/架构审计.md)。
- `scripts/`：版本同步、合并 Client 生成器 `merge-clients.mjs`（`npm run build:client`）、技能导入与校验 `import-skills.mjs` / `check-skills.mjs`、打包清单与 profile 校验。
- `开发文档/`：模块结构、升级检查表、架构审计、测试基线、变更记录。[功能总览.md](开发文档/功能总览.md) 是全部功能的基线文档，功能协商与改动以它为准：先改文档，再改代码。
- `test/`：结构检查、控制 API mock 与目录漂移检查。`npm test` 跑 smoke + researcher-preset + control-api + catalog + cache + audit + versions + inject + dsh-version + lifecycle + auto-update + 各子包分支测试（含 `skill-pack`、`session-summary`、`agent-memory`）+ 技能包校验 + 合并 Client + 架构审计；可选入口 `npm run test:smoke`、`npm run test:api`、`npm run test:catalog`、`npm run test:parity`（parity 需要 DSH 提供 persistence 桥接，拿不到就报 UNVERIFIED）、`npm run skills:check`，审计入口为 `npm run audit` 与 `npm run audit:strict`。

- 根包持有功能 Loader 行和研究员预设 Loader 行，也是唯一的 Client 入口（`id` 等于包名 `@zhanjhe/dsh-plugins`）。根包名是 npm 包名，`@zhanjhe` 对应 GitHub 账号 ZhanJHE 的小写作用域；`github:ZhanJHE/dsh-plugins#<commit>` 之类的字符串是安装来源。11 个功能模块在 `plugins/*` 是源码组织单元，不是独立的 package 或 client；它们的 `package.json` 只保留审计与文档需要的字段，`dsh.client` 与 `exports["./client"]` 已移除。预设行同样不是子包，不在 `index.js` 装配或 `ck-control` 开关列表里。

## 升级

1. 按 [开发文档/升级检查表.md](开发文档/升级检查表.md) 从当前版本对应的 `v<T>` 段逐段核对 DSH upgrade guide。
   从 0.4.x 升级到 0.5.0 时，丢弃的自定义 `subagent-model` 功能可能按其 sidecar 中的备份恢复官方允许模型列表；升级后请在 DSH 官方「插件 → 子智能体」页确认当前设置。旧文件 `$DSH_HOME/ck-plugin-suite/subagent-model.json` 可手工清理，升级不会自动删除它。
   从 0.5.0 升级到 0.5.1 时，`mcp-console` 的侧栏入口、`mcpConsole` 开关、`/mcp-console/api` 路由和凭据迁移逻辑已移除。插件不会删除已保存的 MCP 服务器配置、凭据库条目或 `$DSH_HOME/dsh-mcp-console-credentials-migrated.json`；旧 `mcp-manager.servers` 配置仍由 DSH MCP 管理器加载，但不会自动迁移或显示为官方 Connectors 页的 profile 服务器行，要改用该页管理需手工重建对应的 `@deepseek-ai/dsh-mcp-manager/server` 行。官方 Connectors 页来自实验性插件 `@deepseek-ai/dsh-client-ui-connectors`，默认未启用；打开「插件 → 实验性插件」启用「连接器」，或将该包加入 profile 的 `dsh.profile.bundles`。
   升级前请确认旧凭据迁移已成功（`$DSH_HOME/dsh-mcp-console-credentials-migrated.json` 存在且旧 env/headers 已替换为 `${credential:REF}`）。若此前迁移失败或从未执行（例如当时关闭了 `mcpConsole`），旧配置中的明文会原样保留且 0.5.1 不再自动重试；请先手工迁移到 DSH 凭据库或轮换相关密钥，再移除明文。
   从 0.5.1 升级到 0.5.2：根包名由 `@local/ck-plugin-suite` 改为 `@zhanjhe/dsh-plugins`。旧版内置更新按旧包名查找市场索引，无法直接一键升级；请先在 DSH 插件页移除旧 bundle，再安装 0.5.2 的 GitHub 固定提交。功能配置存在 profile 的 `ck-plugin-suite` 行，`$DSH_HOME` 下的数据不受影响。
   从 0.5.2 升级到 0.5.3：移除仓库 MCP 包（`mcp-pack`）、`mcpPack` 开关与 `mcp/servers.json` 目录；本包不再调用 `mcpManager.register()`。若旧版仍在运行，先在「插件包选项」关闭「仓库 MCP 包」（或在 `ck-plugin-suite` 行把 `mcpPack` 设为 `false`）以卸载旧插件注册，再在官方 Connectors 页按原配置建立同名 profile 服务器行并确认可用；否则旧注册占用同名会让新行激活失败。升级完成后再删除 `mcpPack` 配置键、旧目录文件和 `mcp/servers.local.json`。
   从 0.5.3 升级到 0.6.1：可直接安装 0.6.1，无需先经过 0.6.0。旧 0.5.3 在 DSH rc3 上会因自身的 `engines.dsh` 被禁用，无法在旧版内检查更新；请在 Plugins 页卸载旧 bundle 后从 GitHub 固定 commit 重新安装 0.6.1。0.6.0 新增的 `remoteRelay`（远程中转）与其余功能和数据保留，详见 [plugins/remote-relay/README.md](plugins/remote-relay/README.md)。
   从 0.6.0 升级到 0.6.1：移除 `engines.dsh` 硬声明，版本匹配改为推荐提示；更新检查不再因推荐版本不同屏蔽新版本；插件详情页改为 `meta.description` 长介绍加一张单图示例。原有功能开关、配置与数据保留。
2. 跑 `npm test` 与 `npm run audit`；`npm run test:parity` 只在宿主提供 persistence 桥接时执行，拿不到桥接时报 UNVERIFIED 不算回归。
3. `npm run audit:strict` 是发布前的人工门禁：逐条确认欠账已整改，或写入带 `message`、`reason`、`expires` 的豁免并在 CHANGELOG 记账。
4. 在 DSH 里确认 `ck-plugin-suite` 行已激活、`preset-researcher` 在模式列表中选择「研究员」并正常激活；10 个可切换开关可用。`remote-relay` 默认开启，可从侧栏「远程中转」查看连接提示与终端交流，按其 README 从 UU远程终端启动 CLI。`ck-control` 是常驻控制面板，不可停用。
5. 核对本版敏感点：缓存 v11、`ctx.configEditor.configuration()`、投影视图、`BUNDLED_SKILL_RANK` 600、DSH WebServer 路由 `auth: 'required'`、`shell.bottom` 单槽优先级、记忆工具的 AGENTS.md 受管块与保守写入预算、预设技能路径解析。
6. 更新 CHANGELOG 与架构契约版本后再发布。详见 [开发文档/测试基线.md](开发文档/测试基线.md)。
7. 发布前跑 `npm run verify:pack`（打包清单）与 `npm run verify:profile`（scratch profile 真实安装 + `--dump-config` 断言）。二者不进 `npm test`，需要 DSH 安装环境。
