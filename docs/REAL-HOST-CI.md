# 真实 DSH 门禁 CI

`.github/workflows/real-host.yml` 在自托管 Windows Runner 上每天运行一次，也可手动触发。它按矩阵分别运行 DSH `0.4.0-rc.2` 与 `0.3.0-rc.4` 的 `verify:profile`、`verify:runtime`、`verify:browser` 与 `verify:parity`，四者都从真实 `npm pack` 产物安装，并以 `VERIFY_REQUIRE_DSH=1` 运行；缺少 DSH 时不会以 `SKIP` 绿灯通过。

普通 GitHub 托管 Runner 没有 DSH 安装，所以普通静态 CI 仍只运行 `npm test`、审计、打包与版本元数据检查。真实宿主作业使用仓库 `.github/workflows/real-host.yml` 的 Runner 标签 `self-hosted`、`windows`、`x64`、`dsh-real`。

## Runner 配置

在自托管 Runner 的 Windows 服务账号（通常为 `NT AUTHORITY\SYSTEM`）或宿主机环境中设置以下四个变量，路径使用本机安装位置：

```powershell
DSH_0402_INSTALL_DIR      # DSH 0.4.0-rc.2 的 app.asar/dsh/node_modules/@deepseek-ai/dsh 路径
DSH_0402_NODE_EXECUTABLE  # 对应 Electron 可执行文件（DeepSeek Harness.exe）
DSH_0304_INSTALL_DIR      # DSH 0.3.0-rc.4 的安装目录
DSH_0304_NODE_EXECUTABLE  # 对应的 Electron 可执行文件
```

宿主环境还包括 Node 24（与工作流中的 `24.15.0` 一致）和可用的 Chrome，用于 `verify:browser`。工作流会自行创建和清理临时 `DSH_HOME`，不会读取用户的真实 profile、会话或凭据。

手动触发：

```powershell
gh workflow run real-host.yml
```

本地等价运行（当前 shell 已有 `DSH_INSTALL_DIR` 与 `DSH_NODE_EXECUTABLE`）：

```powershell
$env:VERIFY_REQUIRE_DSH = '1'
npm run verify:profile
npm run verify:runtime
npm run verify:browser
npm run verify:parity
```

缺少任一 Runner 变量时，作业会在“Resolve DSH installation for this matrix entry”步骤明确失败，不会把跳过当作通过。
