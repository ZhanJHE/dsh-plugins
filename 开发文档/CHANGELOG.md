# 变更记录

## 0.4.1 — 发布后审计修补

- 市场索引使用 0.4.1 正式提交的完整 40 位 SHA，并由版本测试校验本地 Git 对象可解析。
- 生命周期测试从架构契约动态枚举全部 11 个 Host 子包。
- `subagent-model` 先同步原生权限，再原子提交 sidecar，失败时回滚原生权限并覆盖失败路径测试。
- `opening-injections`、`token-usage` 统一复用共享的 DSH_HOME 路径解析，移除重复 JSON 响应实现。
- 严格审计清除 BOUND-02 错误，剩余 3 项 DATA-01 警告按兼容兜底设计保留期限说明。

## 0.4.0 发布后修补（工作树）

- 市场索引改为使用 0.4.0 正式提交的 40 位完整 SHA，版本检查新增完整性与本地可解析校验。
- 生命周期测试改为从架构契约动态枚举全部 11 个 Host 子包。
- `subagent-model` 保存顺序调整为先同步原生权限，再原子提交 sidecar；sidecar 写入失败时回滚原生权限，失败路径加入测试。
- `opening-injections`、`token-usage` 的 DSH_HOME 路径解析统一复用 `shared/compat.js`，JSON 响应统一复用 `shared/http.js`。
- 严格审计已清除 BOUND-02 错误，剩余 3 项 DATA-01 警告按现有 durable 事件兜底设计保留到 2027-02-26，并在架构基线中登记原因。

## 0.4.0 — 子代理模型指定（工作树，待发布）

- 新增 `subagent-model` Host-only 子包与 `subagentModel` 功能开关。控制面板可选择提供商、模型与思考强度；所有新建、fork 和冷恢复的子代理通过 `agent.model.select()` 固定到该路由，模型侧委派工具接口保持不变。
- 新增 `$DSH_HOME/ck-plugin-suite/subagent-model.json` 版本 1 存储，采用临时文件 + rename 原子写、串行保存和损坏文件拒绝覆盖；保存前用 `llm.resolveCallConfig()` 预检路由。
- 新增 `/ck-suite/subagent-model` 与 `/ck-suite/subagent-model/catalog` 鉴权路由，原生 `subagent-model-selection-settings` 授权与固定路由同步，并保存/恢复启用前的授权值。
- `architecture/contract.mjs` 升到契约 v15，`shared/modules.js`、`shared/catalog.js`、根 `index.js`、patch、控制面板 Host/Client 与合并 Client 同步新增模块。
- 根包升到 0.4.0，11 个子包版本通过 `npm run version:sync` 对齐；功能总览、README 与 0.4.0 的模块计数同步。
- 新增 `plugins/subagent-model/test/store.mjs` 与 `test/wiring.mjs`，覆盖存储、路由、授权同步、并发保存、损坏保护、创建/恢复与存活子代理同步。
- 本次验证：`npm run build:client`、两个 subagent-model 定向测试、`node test/smoke.mjs`、`node test/control-api.mjs`、`node test/versions.mjs` 与完整 `npm test` 均通过。
- 本条是 `架构契约` v15 的变更记录；市场索引的 0.4.0 版本与 commit 仍需发布流程补写，未在本地工作树自动发布。

## 0.3.0 — 移除模型浏览器与模型快捷项，面板改名「插件包选项」

- 删除 `model-selector-bigger` 与 `model-quickpick` 两个子包（目录已送回收站）。功能数 12→10，可切换 11→9，Client 模块 10→8。根 `index.js` 删对应 import/FEATURE_MODULES/DEFAULTS；patch 删 `modelSelector`、`modelQuickPick` 两个 flag；`shared/modules.js` 删两条目；`shared/catalog.js` 删两条 TOUCHPOINTS 与 4 个 input 槽目录项；`dsh.client.inject` 删 `@deepseek-ai/dsh-client-ui-model-selection`（两个被删模块是唯一使用者）。
- `ck-control` 面板删除快捷项编辑器（`QUICK_PICKS` 桥、pins 文案与 CSS、editor 渲染分支、`useSyncExternalStore`）；Host/Client `CONFIG_KEY_OF` 与 DEFAULTS 各删两条。
- 面板改名：「插件包设置」→「插件包选项」（en: Plugin bundle options），「全局设置」→「全局选项」；smoke 标题断言同步。
- 合并 Client 重新生成（8 模块）；test 链删 2 个 model-quickpick 测试；control-api mock 按新清单调整。
- 契约升到 v14，本条即 `架构契约` v14 的变更记录；README、docs/DETAIL、locale、market 索引、模块结构、升级检查表、架构审计、测试基线、功能总览同步。
- 用户数据 `$DSH_HOME/ck-plugin-suite/model-quickpicks.json` 保留不删。
- market 索引版本随根包升到 0.3.0；commit 固定与 tag 在发布流程更新（功能总览 D3）。
- 后续批次已定稿：0.4.0 子代理模型指定、0.5.0 智能体记忆，见 [详细方案-子代理模型与记忆.md](详细方案-子代理模型与记忆.md)。

## 面板开关映射修复与功能总览（未发布，版本号维持 0.2.0）

- 修复 `ck-control` Host 与 Client 的 `CONFIG_KEY_OF` 缺 `skill-pack`/`mcp-pack` 映射：面板此前把两者显示为关闭，开关请求返回 400「Unknown module」。补齐两条映射，重新生成合并 Client（`npm run build:client`）。
- smoke 新增 6b2：Host/Client 两张 `CONFIG_KEY_OF` 逐模块对照契约 FEATURES 的 flag，覆盖全部可切换模块，防止再漏。
- 修正根 `package.json` description 与 `cordis.patch.yml` 注释的功能计数 10→12。
- 新增 [功能总览.md](功能总览.md) 作为功能协商与改动的基线文档：先改文档再改代码。待办 D3 记录在文档 §4：market 索引 0.2.0 仍指向 `127536e`，发布前需更新 commit 并打 tag。

## 0.2.0 — 仓库技能包与 MCP 包

把本机的技能与 MCP 服务器迁进仓库，仓库成为两者的唯一来源。

- 新增 `skill-pack`：用 `ctx.skills.registerProvider` 把仓库 `skills/` 注册成一个 `bundled` 来源，rank 600（等同 `BUNDLED_SKILL_RANK`），不写 `$DSH_HOME`、不注册 Web 路由。`skill-source.js` 负责 frontmatter 解析与一级扫描；`pool/` 因嵌套不被注册。
- 新增 `mcp-pack`：读 `mcp/servers.json`，逐条 `ctx.mcpManager.register()`；profile 已配置的同名服务器跳过并告警，不覆盖。`mcp/servers.local.json` 作为本机覆盖，已加入 `.gitignore`。
- 内容迁移：`~/.dsh/skills` 的 30 个目录技能与 `semantic-scholar.md` 进入 `skills/`；`~/.dsh/research-plugins-pool` 的 329 个叶子技能进入 `skills/pool/`。30 个分组技能里的 329 条绝对路径链接改写为 `../pool/<leaf>/SKILL.md`，`~/.dsh/skills` 已清空。
- `skills-manager` 的 `writable` 从「来源不是 bundled」改为对指令文件做 `fs.access(W_OK)` 探测：仓库技能可开关可打开，app.asar 内置技能与虚拟技能仍只读。
- 新增 `scripts/import-skills.mjs`（可重跑的导入）与 `scripts/check-skills.mjs`（frontmatter、名字唯一性、池链接、绝对路径）；新增 `npm run skills:import` 与 `npm run skills:check`，并把 `skill-pack`、`mcp-pack` 的测试与技能校验接进 `npm test`。
- 功能数 10→12，可切换 9→11，子包 10→12。契约升到 v13，本条即 `架构契约` v13 的变更记录；`shared/catalog.js` 增加 `skills` / `mcpManager` 的 `SERVICE_METHODS`、两条 `TOUCHPOINTS`，`PRIVATE_SEAMS` 记 `BUNDLED_SKILL_RANK` 600。
- profile 的 `mcp-manager.servers` 删除已迁进目录的 `github`、`tavily`、`semantic-scholar`、`arxiv` 四条；`context7`、`doubao-search`、`openalex` 保留在 profile。

## 模型快捷项（未发布，版本号维持 0.1.0）

新增 `model-quickpick` 子包：新对话输入框上方一排「模型 + 思考强度」固定按钮，组合在侧栏面板里编辑。

- Client 注册 `conversation.input.dock`（`order: 10`）。只有 `SessionSnapshot.blank` 为真时渲染；点击调用 `modelDirectories.directoryFor(sessionId).select()`，与输入框的模型座位共用同一份会话目录，两处显示同步。
- Host 新增 `GET/POST /dsh-model-quickpick`。sidecar 在 `$DSH_HOME/ck-plugin-suite/model-quickpicks.json`：临时文件 + rename 原子写、写入串行、revision 冲突返回 409、损坏文件拒绝覆盖；上限 6 项，同一 provider/model/effort 组合去重。
- `ck-control` 面板新增「模型快捷项」编辑器（模块行下的嵌套块）：选模型、选强度、上移下移、删除、保存与撤销。数据经 `window.__CK_MODEL_QUICKPICKS__` 桥读写，两个 Client 模块互不 import；`shared/modules.js` 用 `editor: 'model-quickpicks'` 声明，`ck-control/index.js` 透传 `editor` 并把 `model-quickpick` 映射到配置键 `modelQuickPick`。
- 新功能开关 `modelQuickPick` 进 patch、根 `index.js` 与合并 factory 的默认值。功能数 9→10、可切换开关 9、子包 10、Client 模块 9→10。
- 契约升到 v12，本条即 `架构契约` v12 的变更记录；`shared/catalog.js` 增加 `conversation.input.dock` 与 TOUCHPOINTS 条目；README、docs/DETAIL、locale、market 索引、模块结构、升级检查表、测试基线同步。
- 新增 `plugins/model-quickpick/test/store.mjs`，并接进 `npm test`。

## 上下文洞察（未发布，版本号维持 0.1.0）

把 `opening-injections` 从「开局注入」扩展为会话级上下文面板。

- 新增 `context.js`：按步骤折叠 `request/header`、`request/context`、`assistant/message.usage`、`agent/inbox/spliced`、`tool/call`、`tool/result`、`compaction/*`，输出系统提示词、工具 schema、历史消息、工具结果、注入、压缩摘要和附件的分类权重。
- 实际 prompt token 取 `inputTokens + cacheReadTokens + cacheWriteTokens`，缺失时用 `totalTokens - outputTokens`；分类权重按实际值归一化，差值记入「未归因」，缺 usage 时标「估算」。
- 新增 `GET /dsh-opening-injections/context?session=...&view=summary|step&seq=...`；`/inspect` 保持向后兼容。摘要上限 200 步，单步明细上限 120 条，预览 500 字符。
- Client 改为「概览 / 时间线 / 明细」三标签：概览保留开局注入并加上下文统计；时间线是堆叠柱与压缩/模型标记；明细按步骤展开分类与条目。
- 契约升到 v11，本条即 `架构契约` v11 的变更记录；`shared/catalog.js` 增加 `request/context`、`tool/call`、`tool/result`、`agent/inbox/spliced`、`compaction/*`、`model/selection` 与对应字段；升级检查表、README、模块结构同步。
- 新增 `plugins/opening-injections/test/context.mjs` 与 `npm run test:context`。

## 删除 7 个功能（未发布，版本号维持 0.1.0）

按需求移除 `local-cli-bridge`、`ollama-local`、`session-subagent-models`、`model-atlas`、`svg-figure`、`reasoning-effort`、`prompt-enhancer` 七个子包。

- 功能数 16→9，可切换 15→8，Client 模块 13→9。根 `index.js` 删除 7 个 import、`FEATURE_MODULES` 条目和默认值；`cordis.patch.yml` 从 16 个 flag 减到 9 个，并删除 `ollama:` provider 配置整块。
- `ck-control` 面板删除「全局子代理模型路由」区块、模型列表状态、相关中英文案与 CSS；`shared/modules.js`、`shared/catalog.js` 的 TOUCHPOINTS / SLOTS / EVENT_TYPES / SERVICE_METHODS、`architecture/contract.mjs` 的 FEATURES / SUBPACKAGES / LEGACY_PACKAGE_NAMES 同步收缩。
- 合并 Client 用剩余 9 个模块重新生成；合并 factory 的 inject 去掉 `commandUi`、`sessions`、`uiWorkspace`，`dsh.client.inject` 去掉 `@deepseek-ai/dsh-client-ui-commands` 与 `@deepseek-ai/dsh-client-ui-tool`。
- 测试删除 `test/bridge-guard.mjs`、`test/subagent-gate.mjs` 与 7 个已删子包内的测试；smoke、control-api、lifecycle、credentials、ck-control 提醒测试按新清单调整。审计删除 patch 的 ollama 断言；`architecture/baseline.json` 从 15 条降到 11 条。
- 架构契约升到 v10，本条即 `架构契约` v10 的变更记录；README、docs/DETAIL、locale、market 索引与开发文档的计数和敏感面同步。
- 仓库清理：删除 `备份/`、`.tmp/`、历史调研与迁移文档，以及各子包遗留的 `cordis.patch.yml`；合并 Client 生成器迁到 `scripts/merge-clients.mjs`（`npm run build:client`）。
