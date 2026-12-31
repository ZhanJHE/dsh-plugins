# @local/ps-inventory

在左侧栏入口（`sidebar.panellist` + `main`）里显示本机 PowerShell 环境清单。

## 数据范围

- Windows PowerShell 版本、PowerShell 7 版本、操作系统、计算机名。
- `Get-Command -All` 的全部命令，按 CommandType 统计；每类保留最多 150 个名称样本。
- `Get-Module -ListAvailable` 的模块，含版本、模块类型和导出命令数；最多 400 条。
- PATH 中不存在的目录被过滤，保留计数和最多 200 个目录。
- 发现的工具：`python`、`py`、`pip`、`uv`、`uvx`、`node`、`npm`、`pnpm`、`winget`、`choco`、`scoop`、`dotnet`、`git`、`pwsh`、`powershell`。
- 包数量与样本：Python `importlib.metadata`、npm 全局包、`uv tool list`、.NET SDK/运行时、winget 已安装应用；每个来源最多 200 条样本。

采集全部只读。失败项记录在对应条目的 `error` 字段，不中断整份清单。

该功能依赖 Windows PowerShell（`powershell.exe`），仅在 Windows 上采集。非 Windows Host 的 `GET/POST /ps-inventory/api` 返回 `{ ok: true, supported: false, platform, requiredPlatform: 'win32' }`，侧栏面板显示仅支持 Windows 的说明，不再尝试执行 PowerShell。

## 接口

- `GET /ps-inventory/api`：返回缓存快照，5 分钟有效。
- `POST /ps-inventory/api`：强制重新采集。首次请求会自动采集。

路由使用插件包统一的 `registerSecureRoute`，需要 DSH Web 会话鉴权。

## 插件结构

- `index.js`：Host 端采集与路由。
- `client.js`：Client 端侧栏入口与面板，注册到 `sidebar.panellist` 和 `main`。
- `locale/`：插件元数据与界面文案。
