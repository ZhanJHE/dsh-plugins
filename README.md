# ZhanJH的插件包

把 13 个本地 DSH 插件合并成的单个 bundle。安装、迁移、升级只维护这一处。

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
| `plugins/prompt-enhancer` | `prompt-enhancer` | 启用 | 输入框下方「优化提示词」按钮 |
| `plugins/svg-figure` | `svg-figure` | 停用 | 注册 `svg_figure` 工具并在对话里渲染 SVG |
| `plugins/token-usage` | `token-usage` | 启用 | 按接入点 + 模型二级统计 token，底部状态条 + 面板 |
| `plugins/skills-manager` | `skills-manager` | 启用 | Skills 管理：浏览、切换、打开 Skill 与自定义根目录 |
| `plugins/mcp-console` | `mcp-console` | 启用 | MCP 管理：服务器状态、配置增删改、重启与探测 |
| `plugins/opening-injections` | `opening-injections` | 启用 | 查看会话首请求前模型收到的全部注入 |
| `plugins/model-selector-bigger` | `model-selector-bigger` | 启用 | 替换模型菜单为分组大窗口浏览器 |
| `plugins/session-subagent-models` | `session-subagent-models-host` | 启用 | 会话子代理功能增强：模型路由 + 并发上限设置 |
| `plugins/reasoning-effort` | `reasoning-effort` | 停用 | composer 里快速切换推理强度 |
| `plugins/ollama-local` | `llm-ollama-local` | 停用 | 注册本机 Ollama 为 LLM provider |
| `plugins/local-cli-bridge` | `local-cli-bridge` | 停用 | 命令行向活会话投文本并读回答 |
| `plugins/ck-control` | `ck-control` | 新增 | 侧栏入口与逐个子包开关 |

停用的 4 项在 `cordis.patch.yml` 里写了 `disabled: true`，行没有删。要启用时删掉对应的 `disabled: true` 即可。

## 安装

在 DSH 的 **Plugins** 页选择 **Add plugin**，指向本目录。

安装前先停用原来的 11 个 `@local/*` bundle。两个来源同时启用会让 Client 模块图因重复包名失败。

## 结构

- `cordis.patch.yml`：唯一 patch layer，13 条 `insert`。`name` 指向子包的 `index.js`，不能用目录路径，Node ESM 不支持目录导入。
- `plugins/`：13 个子包，各自保留 `package.json`、locale、图标和源码。Client 模块 id 与子包名一致。
- `备份/旧插件/`：迁移前的 11 份原始源码，未修改。只在本地保留，不随 packed bundle 发布。
- `shared/`：Host 侧共享层，Client 模块图不能 import。`http.js` 统一 Web 路由鉴权、输入校验与错误脱敏；`compat.js` 提供路径解析与旧 sidecar 一次性迁移；`catalog.js` 是 DSH 版本敏感字符串的人工核对清单，不参与运行时，Host 尽量引用而不是复制字面量。
- `开发文档/`：迁移方案、模块结构、升级检查表、变更记录。
- `test/`：结构检查、控制 API mock、目录漂移与凭据迁移检查。`npm test` 跑 smoke + control-api + catalog + credentials + branches；可选入口 `npm run test:smoke`、`npm run test:api`、`npm run test:catalog`、`npm run test:credentials`、`npm run test:parity`（parity 需要 DSH 提供 persistence 桥接，拿不到就报 UNVERIFIED）。

根包没有 Loader 行，也没有 `dsh.client` 声明。它是容器，不是功能插件。

## 升级

见 [开发文档/升级检查表.md](开发文档/升级检查表.md)。
