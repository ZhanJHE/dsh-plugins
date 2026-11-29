# ZhanJH的插件包

把 15 个本地 DSH 插件合并成的单个 bundle。安装、迁移、升级只维护这一处。

## 侧栏入口

左侧栏的「ZhanJH的插件包」打开控制面板。面板按子包分组：每组有自己的开关和设置项，展开后可见。
开关调用 DSH 的 plugin-manager 服务，把 `disabled` 覆盖写进当前 profile。
「会话子代理功能增强」组内可设置并发子代理上限，走 `settings` 服务写入全局配置 `subagent.maxActiveSubagents`。
改完立即生效，重启后保留。

控制面板自身是 `plugins/ck-control`，行 id `ck-control`。不要禁用它，否则侧栏入口和开关都会消失。

## 包含的插件

| 子包 | 行 id | 迁移前状态 | 功能 |
| --- | --- | --- | --- |
| `plugins/turn-chime` | `turn-chime` | 启用 | 后台回合结束时响铃并弹系统通知 |
| `plugins/prompt-enhancer` | `prompt-enhancer` | 启用 | 左键「优化提示词」；右键或 Shift+Enter 拉起开工前需求协商 |
| `plugins/svg-figure` | `svg-figure` | 停用 | 注册 `svg_figure` 工具并在对话里渲染 SVG |
| `plugins/token-usage` | `token-usage` | 启用 | 按接入点 + 模型二级统计 token，底部状态条 + 面板 |
| `plugins/skills-manager` | `skills-manager` | 启用 | Skills 管理：浏览、切换、打开 Skill 与自定义根目录 |
| `plugins/mcp-console` | `mcp-console` | 启用 | MCP 管理：服务器状态、配置增删改、重启与探测 |
| `plugins/ps-inventory` | `ps-inventory` | 新增 | 左侧栏入口：只读统计 PowerShell 命令、模块、PATH、工具与已安装包 |
| `plugins/opening-injections` | `opening-injections` | 启用 | 查看会话首请求前模型收到的全部注入 |
| `plugins/model-selector-bigger` | `model-selector-bigger` | 启用 | 替换模型菜单为分组大窗口浏览器 |
| `plugins/session-subagent-models` | `session-subagent-models-host` | 启用 | 全局子代理模型：首次委派前勾选全局模型路由 + 并发上限设置 |
| `plugins/reasoning-effort` | `reasoning-effort` | 停用 | composer 里快速切换推理强度 |
| `plugins/ollama-local` | `llm-ollama-local` | 停用 | 注册本机 Ollama 为 LLM provider |
| `plugins/local-cli-bridge` | `local-cli-bridge` | 停用 | 命令行向活会话投文本并读回答 |
| `plugins/model-atlas` | `model-atlas` | 新增 | 左侧栏「模型图谱」：按厂商第一方 API 在售型号分云端与本地两页平铺展示 |
| `plugins/ck-control` | `ck-control` | 新增 | 侧栏入口与逐个子包开关 |

停用的 4 项在 `cordis.patch.yml` 里写了 `disabled: true`，行没有删。要启用时删掉对应的 `disabled: true` 即可。

「提示词增强」的左键保持原来的改写行为。右键或 Shift+Enter 拉起需求协商：Agent 用 `negotiate_ask` 逐题提问，用 `negotiate_challenge` 把矛盾和权衡交回面板继续协商，最后用 `negotiate_brief` 提交需求卡。用户点「确认开工」后，当前会话被归档，批准的需求卡作为首条消息发进一个新对话。卡片副本落盘到工作区 `.dsh/prompt-enhancer/`。

「全局子代理模型」启用后，Agent 首次调用委派工具时若全局还没有模型授权，会先弹出模型多选列表让用户勾选。勾选写入 DSH 原生的 `subagent-model-selection-settings` 全局设置，并同步到当前存活的顶层会话，本次及之后的委派都按该授权执行；不选则取消该次调用。控制面板的「全局子代理模型」卡片可随时修改。子代理自己调用委派工具不受此门禁。

## 安装

在 DSH 的 **Plugins** 页选择 **Add plugin**，指向本仓库根目录（相对路径 `.`，即 `cordis.patch.yml` 所在目录）。

安装前先停用并卸载迁移前的 `@local/*` bundle。两个来源同时启用会让 Client 模块图因重复包名失败。卸载命令在 DSH profile 目录执行：

```powershell
pnpm remove @local/turn-chime @local/prompt-enhancer @local/dsh-svg-figure @local/dsh-token-usage @local/dsh-reasoning-effort @local/local-cli-bridge @local/model-selector-bigger @local/opening-injections @local/dsh-ollama-local @local/dsh-session-subagent-models
```

第 11 个 Git 导出插件此前已从 bundle 和备份中移除，无需再卸载。源码备份保留在 `备份/旧插件/`。

## 索引源

通过插件索引安装时，先在 **Plugins** 页添加一个索引源，再在索引里选「ZhanJH的插件包」。

索引文件在本仓库的 `market/index.json`。仓库启用 GitHub Pages（发布源选 `main` 分支的根目录）后，索引地址是 `https://zhanjhe.github.io/dsh-plugins/market/index.json`。索引里的版本指向最新 tag 的固定 commit。

添加索引源前同样要先卸载旧 bundle，避免同名 Client 模块 id 同时激活。

## 包内更新检查

控制面板的「插件包更新」卡片只在 DSH 启动、插件激活时读取一次本仓库 raw 上的 `market/index.json`，只显示版本提醒，不自动安装。每个新版本只提醒一次，提醒记录保存在 `ck-control.remindedVersions`。

- 本地目录链接安装：显示新版本，但更新按钮不可用。要用一键更新，需先从 GitHub 固定 commit 安装本 bundle。
- GitHub 固定 commit 安装：有新版本时按钮可用，需二次确认才调用 DSH 的更新服务。更新结果可能需要重启 DSH 才生效。

发布新版本仍需人工打 tag、把版本号与 commit 写进 `market/index.json` 并推送。

## 结构

- `cordis.patch.yml`：唯一 patch layer，15 条 `insert`。`name` 指向子包的 `index.js`，不能用目录路径，Node ESM 不支持目录导入。
- `plugins/`：15 个子包，各自保留 `package.json`、locale、图标和源码。Client 模块 id 与子包名一致。子包版本统一跟随根包版本，升版时跑 `npm run version:sync`。
- `备份/旧插件/`：迁移前的 10 份原始源码，未修改。只在本地保留，不随 packed bundle 发布。
- `shared/`：Host 侧共享层，Client 模块图不能 import。`http.js` 统一 Web 路由鉴权、输入校验与错误脱敏；`compat.js` 提供路径解析与旧 sidecar 一次性迁移；`catalog.js` 是 DSH 版本敏感字符串的人工核对清单，不参与运行时，Host 尽量引用而不是复制字面量。
- `architecture/contract.mjs`：唯一架构契约；子包清单、敏感面和豁免理由都在这里。
- `audit/`：零依赖架构审计。规则与基线见 [开发文档/架构审计.md](开发文档/架构审计.md)。
- `开发文档/`：迁移方案、模块结构、升级检查表、架构审计、变更记录。
- `test/`：结构检查、控制 API mock、目录漂移与凭据迁移检查。`npm test` 跑 smoke + control-api + catalog + credentials + branches + 架构审计；可选入口 `npm run test:smoke`、`npm run test:api`、`npm run test:catalog`、`npm run test:credentials`、`npm run test:parity`（parity 需要 DSH 提供 persistence 桥接，拿不到就报 UNVERIFIED），审计入口为 `npm run audit` 与 `npm run audit:strict`。

根包没有 Loader 行，也没有 `dsh.client` 声明。它是容器，不是功能插件。

## 升级

1. 按 [开发文档/升级检查表.md](开发文档/升级检查表.md) 从当前版本对应的 `v<T>` 段逐段核对 DSH upgrade guide。
2. 跑 `npm test` 与 `npm run audit`；`npm run test:parity` 只在宿主提供 persistence 桥接时执行，拿不到桥接时报 UNVERIFIED 不算回归。
3. `npm run audit:strict` 是发布前的人工门禁：逐条确认欠账已整改，或写入带 `message`、`reason`、`expires` 的豁免并在 CHANGELOG 记账。
4. 在 DSH 里确认 15 行全部激活、14 个可切换开关可用。`ck-control` 是常驻控制面板，不可停用。
5. 核对本版敏感点：缓存 v11、`ctx.configEditor.configuration()`、凭据命名空间 `mcpc_`、投影视图与 SVG 路径 containment。
6. 更新 CHANGELOG 与架构契约版本后再发布。详见 [开发文档/测试基线.md](开发文档/测试基线.md)。
