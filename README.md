# ZhanJH的插件包

单包 bundle：一个 npm 包、一个 Loader 行、一个 Host 入口、一个 Client 入口。11 个功能以源码模块形式放在 `plugins/`，由根 `index.js` 按本行 config 的开关统一装配。安装、迁移、升级只维护这一处。仓库同时是技能与 MCP 服务器的唯一来源：`skills/` 与 `mcp/` 随包走。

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
| `plugins/mcp-console` | `mcp-console` | 启用 | MCP 管理：服务器状态、配置增删改、重启与探测 |
| `plugins/skill-pack` | `skill-pack` | 新增 | 仓库技能包：把 `skills/` 注册成技能提供者 |
| `plugins/mcp-pack` | `mcp-pack` | 新增 | 仓库 MCP 包：把 `mcp/servers.json` 注册进 MCP 管理器 |
| `plugins/ps-inventory` | `ps-inventory` | 新增 | 左侧栏入口：只读统计 PowerShell 命令、模块、PATH、工具与已安装包 |
| `plugins/opening-injections` | `opening-injections` | 启用 | 上下文洞察：开局注入、上下文时间线、逐步骤构成与压缩事件 |
| `plugins/subagent-model` | `subagent-model` | 新增 | 子代理模型指定：所有子代理固定使用面板指定的模型与思考强度 |
| `plugins/ck-control` | `ck-control` | 新增 | 侧栏入口与逐个子包开关 |

当前 11 个功能默认全开。除 `ck-control` 常驻、不可停用外，其余 10 项都可在侧栏面板关闭，或把 `config` 里对应的 flag 改成 `false`。表格里的「迁移前状态」列记录的是合并前的独立 bundle 状态，不是当前默认值。模型浏览器（model-selector-bigger）与模型快捷项（model-quickpick）已在 0.3.0 移除。

## 安装

在 DSH 的 **Plugins** 页选择 **Add plugin**，指向本仓库根目录（相对路径 `.`，即 `cordis.patch.yml` 所在目录）。

安装前先停用并卸载迁移前的 `@local/*` bundle（含已移除功能对应的旧包）。两个来源同时启用会让 Client 模块图因重复包名失败。卸载命令在 DSH profile 目录执行：

```powershell
pnpm remove @local/turn-chime @local/prompt-enhancer @local/dsh-svg-figure @local/dsh-token-usage @local/dsh-reasoning-effort @local/local-cli-bridge @local/model-selector-bigger @local/opening-injections @local/dsh-ollama-local @local/dsh-session-subagent-models
```

第 11 个 Git 导出插件此前已从 bundle 中移除，无需再卸载。

## 索引源

通过插件索引安装时，先在 **Plugins** 页添加一个索引源，再在索引里选「ZhanJH的插件包」。

索引文件在本仓库的 `market/index.json`。仓库启用 GitHub Pages（发布源选 `main` 分支的根目录）后，索引地址是 `https://zhanjhe.github.io/dsh-plugins/market/index.json`。索引里的版本指向最新 tag 的固定 commit。

添加索引源前同样要先卸载旧 bundle，避免同名 Client 模块 id 同时激活。

## 包内更新检查

选项面板的「插件包更新」行只在 DSH 启动、插件激活时读取一次本仓库 raw 上的 `market/index.json`，只显示版本提醒，不自动安装。每个新版本只提醒一次，提醒记录保存在 `ck-control.remindedVersions`。

- 本地目录链接安装：显示新版本，但更新按钮不可用。要用一键更新，需先从 GitHub 固定 commit 安装本 bundle。
- GitHub 固定 commit 安装：有新版本时按钮可用，需二次确认才调用 DSH 的更新服务。更新结果可能需要重启 DSH 才生效。

发布新版本仍需人工打 tag、把版本号与 commit 写进 `market/index.json` 并推送。

## 文档入口

- [AI 协同开发约定](AGENTS.md) 规定智能体角色、编辑边界、测试门禁和报告格式。
- [开发文档索引](开发文档/README.md) 汇总功能基线、架构、测试、升级和版本文档。
- [技术细节索引](docs/README.md) 汇总实现维护说明。

## 结构与技能、MCP 数据

- `cordis.patch.yml`：唯一 patch layer，1 条 `insert`。`name` 指向根包的 `./index.js`，相对路径锚定在 patch 文件旁边。`config` 里是 11 个功能开关。
- `plugins/`：11 个子包，各自保留 `package.json`（只存审计需要的字段）、locale、图标和源码。Client 模块 id 与子包名一致。子包版本统一跟随根包版本，升版时跑 `npm run version:sync`。
- `skills/`：31 个技能（30 个目录技能 + `semantic-scholar.md`）与 `skills/pool/` 的 329 个叶子技能。`skill-pack` 以 `bundled` 来源、rank 600 注册，所以项目根或 `~/.dsh/skills` 里的同名技能优先。分组技能里用相对链接 `../pool/<leaf>/SKILL.md` 指向叶子，`npm run skills:check` 校验 frontmatter 与链接。
- `mcp/servers.json`：5 个 MCP 服务器（4 个启用）。`mcp-pack` 逐条走 `ctx.mcpManager.register()`，服务器生命周期等于开关生命周期；profile 里已配置的同名服务器会被跳过，不会覆盖。`mcp/servers.local.json` 用于本机覆盖，已在 `.gitignore`。
- `shared/`：Host 侧共享层，Client 模块图不能 import。`http.js` 统一 Web 路由鉴权、输入校验与错误脱敏；`compat.js` 提供路径解析与旧 sidecar 一次性迁移；`catalog.js` 是 DSH 版本敏感字符串的人工核对清单，不参与运行时，Host 尽量引用而不是复制字面量。
- `architecture/contract.mjs`：唯一架构契约；子包清单、敏感面和豁免理由都在这里。
- `audit/`：零依赖架构审计。规则与基线见 [开发文档/架构审计.md](开发文档/架构审计.md)。
- `scripts/`：版本同步、合并 Client 生成器 `merge-clients.mjs`（`npm run build:client`）、技能导入与校验 `import-skills.mjs` / `check-skills.mjs`、打包清单与 profile 校验。
- `开发文档/`：模块结构、升级检查表、架构审计、测试基线、变更记录。[功能总览.md](开发文档/功能总览.md) 是全部功能的基线文档，功能协商与改动以它为准：先改文档，再改代码。
- `test/`：结构检查、控制 API mock、目录漂移与凭据迁移检查。`npm test` 跑 smoke + control-api + catalog + credentials + cache + audit + versions + inject + lifecycle + auto-update + 各子包分支测试（含 `skill-pack`、`mcp-pack`）+ 技能包校验 + 合并 Client + 架构审计；可选入口 `npm run test:smoke`、`npm run test:api`、`npm run test:catalog`、`npm run test:credentials`、`npm run test:parity`（parity 需要 DSH 提供 persistence 桥接，拿不到就报 UNVERIFIED）、`npm run skills:check`，审计入口为 `npm run audit` 与 `npm run audit:strict`。

根包是唯一的 Loader 行，也是唯一的 Client 入口（`id` 等于包名 `@local/ck-plugin-suite`）。11 个功能模块在 `plugins/*` 是源码组织单元，不是独立的 package 或 client；它们的 `package.json` 只保留审计与文档需要的字段，`dsh.client` 与 `exports["./client"]` 已移除。

## 升级

1. 按 [开发文档/升级检查表.md](开发文档/升级检查表.md) 从当前版本对应的 `v<T>` 段逐段核对 DSH upgrade guide。
2. 跑 `npm test` 与 `npm run audit`；`npm run test:parity` 只在宿主提供 persistence 桥接时执行，拿不到桥接时报 UNVERIFIED 不算回归。
3. `npm run audit:strict` 是发布前的人工门禁：逐条确认欠账已整改，或写入带 `message`、`reason`、`expires` 的豁免并在 CHANGELOG 记账。
4. 在 DSH 里确认 `ck-plugin-suite` 行已激活、10 个可切换开关可用。`ck-control` 是常驻控制面板，不可停用。
5. 核对本版敏感点：缓存 v11、`ctx.configEditor.configuration()`、凭据命名空间 `mcpc_`、投影视图、`BUNDLED_SKILL_RANK` 600、`mcpManager.register()`。
6. 更新 CHANGELOG 与架构契约版本后再发布。详见 [开发文档/测试基线.md](开发文档/测试基线.md)。
7. 发布前跑 `npm run verify:pack`（打包清单）与 `npm run verify:profile`（scratch profile 真实安装 + `--dump-config` 断言）。二者不进 `npm test`，需要 DSH 安装环境。
