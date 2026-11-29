# 命令行桥接

给正在运行的 Desktop Host 加两条回环地址上的 HTTP 路由，让命令行把一条消息投进活会话，并把这一轮的助手回答读回来。

## 为什么需要它

桌面窗口走 Electron IPC，浏览器客户端走 Host 的 `/api`，而 `/api` 上的 `/connect` 要求一个每个进程随机生成、只交给 GUI 的启动令牌。命令行拿不到那个令牌，所以没有现成的命令行入口。

这个插件跑在同一个 Host 进程里，直接调用 `ctx.sessionController`：

- `GET /local-cli/sessions` → 当前 Host 能看到的会话列表（不含子代理会话）。
- `POST /local-cli/prompt` → 投递一条文本并等到本轮结束，返回助手文本。

它不是第二个 Agent。`prompt` 和 `wait` 就是浏览器客户端用的同一组 Host 命令，所以终端里发的消息会出现在窗口里，窗口里发的消息也能被终端读到。

## 鉴权与文件

插件激活时把令牌写进 DSH 凭据库，把监听地址写进 `$DSH_HOME`：

| 位置 | 内容 | 说明 |
|---|---|---|
| 凭据记录 `local-cli-bridge/token` | 随机令牌 | 请求必须带 `x-local-cli-token` 头；缺失或不等返回 401。首次激活时生成。 |
| `$DSH_HOME/.local-cli-endpoint` | 本次监听的 origin，例如 `http://127.0.0.1:47111` | 监听端口每次启动可能不同，命令行靠它找端口；每次激活重写，停用或卸载时改名为 `.local-cli-endpoint.stale` 留档，避免陈旧端口把令牌带给别的本地服务。 |

旧版 `$DSH_HOME/.local-cli-token` 会在首次激活时导入凭据库，并改名为 `.local-cli-token.imported` 留档。路由只接受回环地址来的请求，非回环一律 403。配套脚本还会校验端点主机只能是 `127.0.0.1`、`::1` 或 `localhost`。

## 用法

`bin/local-cli.ps1` 是配套的命令行脚本：

```powershell
# 列出会话，挑一个 sessionId
.\bin\local-cli.ps1 sessions

# 往指定会话发一条，等答案
.\bin\local-cli.ps1 send -Session session-xxxx "帮我看下这个报错"

# 发给最近更新的那个会话
.\bin\local-cli.ps1 send -Last "继续"
```

也可以直接用 `curl`：

从凭据文件取令牌需要按记录名解析 `.credentials.yaml`：

```powershell
$cred = Get-Content "$env:USERPROFILE\.dsh\.credentials.yaml"
$record = $cred | Select-String -Pattern '^\s{2}local-cli-bridge/token:\s*$' -Context 0,3
$token = ($record.Context.PostContext | Select-String -Pattern '^\s{4}key:\s*(.+)$').Matches[0].Groups[1].Value.Trim('"', "'")
$endpoint = Get-Content "$env:USERPROFILE\.dsh\.local-cli-endpoint" -Raw
Invoke-RestMethod -Method Post -Uri "$($endpoint.Trim().TrimEnd('/'))/local-cli/prompt" `
  -Headers @{ 'x-local-cli-token' = $token } -ContentType 'application/json' `
  -Body (@{ sessionId = 'session-xxxx'; text = '继续' } | ConvertTo-Json)
```

直接用 `bin/local-cli.ps1` 不需要手工取令牌。

## 边界

- 只做一件事：投一条文本，等一轮结束。没有流式输出，没有图片和附件，没有审批应答通道。
- `wait` 有超时，默认 180 秒、上限 600 秒。超时返回已拿到的部分，`reason` 为 `timeout`。配套脚本的 `-TimeoutSec` 默认 300 秒只是 HTTP 客户端超时，不传给服务端；所以服务端仍按 180 秒等待，客户端有 120 秒余量。
- 回答从 `assistant/message` 事件里折叠，取自这次投递之后的事件，不会回放历史。`wait` 返回的记录按时间倒序，取其中最新一条非空文本。
- 游标在消息投递进入收件箱之后采样，避免把投递前已在运行的其它工作算作本次回答。边界：若模型在投递返回与游标采样之间就写完回答，这次等待可能看不到它，答案为空；正常模型请求不会快到这个程度。
- 会话忙时按 `queue` 排队，`wait` 会跟到排队工作结束；传 `mode: 'steer'` 走引导。
- 令牌存在 DSH 凭据库里，权限由凭据提供方管理。它挡住其他账户的进程，不隔离同一账户下的进程。
