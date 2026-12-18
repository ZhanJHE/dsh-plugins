# agent-bus — 本机 Agent 命令行广播总线

`agent-bus` 是随包携带的本机命令行广播工具。DSH 以 Host-only 组件 `agent-bus` 管理它的命令行入口，不注册 Skill 或模型工具，也不向模型上下文注入提示。组件启用时注册命令，关闭或卸载时删除命令包装；CLI 通信本身完全在本机当前用户范围内进行，不依赖 DSH 会话。

## 调用方式

安装并在 DSH 插件页启用 `agent-bus` 组件后，直接用命令名：

```powershell
agent-bus --help
```

未安装或组件关闭时，可从仓库或安装包直接调用文件：

```powershell
node .\bin\agent-bus.mjs --help
```

## 自动命令注册与用法发现

- 组件 `plugins/agent-bus/index.js` 的 `apply(ctx)` 只注册一个 `ctx.effect`。启用时在 `%USERPROFILE%\.agent-bus\bin`（POSIX 为 `~/.agent-bus/bin`；设置 `AGENT_BUS_HOME` 时为该目录下的 `bin`）写入 `agent-bus.cmd` / `agent-bus` 包装，并把该目录补入当前 DSH 进程的 `PATH`；包装使用当前 DSH 的 Node 运行时启动包内 `bin/agent-bus.mjs`。
- 组件在 DSH 插件页关闭、bundle 卸载或升级时，Cordis 卸载该 fiber 并运行 effect 清理回调，删除带 `agent-bus-managed-shim:v1` 标记的包装并恢复它改动过的当前进程 `PATH`。同名但不是本插件写入的文件不会被覆盖或删除。
- 当前用户的持久 `PATH` 需一次性包含 `%USERPROFILE%\.agent-bus\bin`（Windows 只改 HKCU 用户 PATH，不改系统 PATH；本机工程环境已加入）。PATH 已在该目录而组件启用时，包装文件出现后所有以该 PATH 启动的进程立即能解析 `agent-bus`；停用删除文件后命令立即消失。早于 PATH 修改启动的外部框架进程不会继承新 PATH，需要重启该应用或暂时使用包内绝对路径。
- 启用/停用控制的是 PATH 中的 `agent-bus` 命令包装；包内 `bin/agent-bus.mjs` 文件本身仍随 bundle 安装，显式用绝对路径调用不受该开关限制。强杀 DSH 或手工删除文件不会运行清理回调，可能留下失效包装，重新启用会覆盖恢复，停用后需手动删除残留文件。
- **让 Agent 自行获得用法**：用户只需在指令里提到 `agent-bus`，例如“用命令行里的 agent-bus 工具去监听另一个 Agent，它干完了会喊你”。Agent 运行裸 `agent-bus` 或 `agent-bus --help` 就能看到简明用法：三条核心命令、典型发送/等待/回信流程、30 秒默认超时、`--after <seq>` 续听以及 `help --full` 入口；无需用户逐条教参数，也无需向模型上下文注入系统提示或注册工具。`agent-bus help --full` 保留完整的参数、退出码、环境变量与限制说明。
- 不同 Agent 不需要使用同一套框架或相同的工作目录，只需要能执行同一个 `agent-bus` 命令并读到同一个 `AGENT_BUS_HOME`（默认每个用户的 `~/.agent-bus`）。

## 模型

- **`send` 是非阻塞广播。** 命令只等待本机 broker 把消息写入频道的有界缓冲并返回，不等待接收者读取或回复。它不会因为接收者忙、退出或拒绝回信而死锁。
- **`listen` 是一次性阻塞等待。** 每次调用最多返回一条消息，打印一行 JSON 后进程即退出。没有消息时进程安静等待，不输出心跳或空轮询结果；超过 `--timeout` 则以退出码 `124` 静默结束。没有 `--follow`、`--all`、循环监听或无限等待。
- **每条消息只经过一次 Agent 上下文。** 收到一条消息后，Agent 自己决定回信、继续原工作（不再调用 `listen`），还是处理完再发起一次新的 `listen`。
- **回信也是普通广播写入。** `reply` 在原频道追加一条带 `replyTo` 的消息；频道里的监听者可以看到它。原发送者发送时拿到自己的 `seq`，之后用 `listen --after <seq>` 就能补收回信，不存在“先回信后监听就丢失”的竞态。
- **显式游标与短时环形缓冲。** 每个频道有单调递增的 `seq`。默认 `listen` 从频道当前尾开始，只收之后的新消息；`--after <seq>` 才读取之后保留在缓冲中的消息。过期游标明确返回错误，从不静默跳过。

## 命令

### 发送广播

```text
agent-bus send [--channel <name>] [--from <label>] [--reply-to <message-id>] <text>
```

```powershell
node .\bin\agent-bus.mjs send --channel research --from planner "谁可以帮忙核对这篇论文的方法部分？"
```

`--channel` 默认为 `default`；频道名必须是 1–64 个 ASCII 字母、数字、点、下划线或连字符，并以字母或数字开头。`--from` 是可选显示标签（默认取 `AGENT_BUS_NAME`，否则为 `agent-<pid>`），不参与身份验证。`--reply-to <id>` 让本次 `send` 等同于向该保留消息回信。文本以 `-` 传入时从标准输入读取，内容原样保留（包括换行）。

成功时 stdout 输出一行紧凑 JSON：

```json
{"ok":true,"id":"m_lx2p1k3_a1b2c3d4e5f6","seq":12,"channel":"research","listeners":1}
```

`listeners` 是本次发送立即唤醒的等待者数量。没有监听者时发送仍然成功并返回 `listeners:0`；消息在缓冲期限内保留，可用 `--after` 补收。回信的回执还会带 `replyTo`。

### 一次性监听

```text
agent-bus listen [--channel <name>] [--after <seq>] [--timeout <duration>]
```

```powershell
node .\bin\agent-bus.mjs listen --channel research --timeout 30s
```

成功收到一条消息时 stdout 输出一行 JSON 并退出 `0`：

```json
{"type":"message","id":"m_lx2p1k3_a1b2c3d4e5f6","seq":12,"channel":"research","from":"planner","text":"谁可以帮忙核对这篇论文的方法部分？","replyTo":null,"sentAt":"2026-12-17T13:30:00.000Z"}
```

- `--timeout` 接受 `500ms`、`30s`、`2m`，也接受裸数字（按秒）；默认 `30s`，最小 `50ms`，最大 `5m`。绝不无限等待。
- 超时：stdout 和 stderr 都不输出，退出码 `124`。不要在外层用空输出重试循环代替一次新的 Agent 决定。
- `--after <seq>`：只读取 `seq` 之后的第一条保留消息；若已经在缓冲中则立即返回，否则继续等到新消息或超时。未指定时只监听调用之后到达的新消息，不补发历史。
- 游标早于保留窗口：stderr 一行 JSON 错误，`error.code = CURSOR_EXPIRED`，退出码 `2`。游标超过频道当前尾：`error.code = INVALID_CURSOR`。

收到消息后继续监听：把本次收到的 `seq` 作为下一次的 `--after`：

```powershell
node .\bin\agent-bus.mjs listen --channel research --after 12 --timeout 30s
```

### 回信

```text
agent-bus reply <message-id> [--from <label>] <text>
```

```powershell
node .\bin\agent-bus.mjs reply m_lx2p1k3_a1b2c3d4e5f6 --from reviewer "我在，方法部分第 3 节我可以核对。"
```

`reply` 自动使用原消息所在的频道，并带上 `replyTo`。它不阻塞等待原发送者确认。目标消息已超出缓冲时返回 `MESSAGE_EXPIRED`（退出码 `2`），不会静默丢弃或把回信发到别的频道。

## 退出码与错误

| 退出码 | 含义 |
| --- | --- |
| `0` | 收到一条消息；或 `send`/`reply` 已被本机 broker 接收 |
| `124` | `listen` 在限定时间内没有消息；stdout、stderr 均为空 |
| `2` | 参数、频道、文本长度、游标或回复目标无效；stderr 有一行 JSON 错误 |
| `1` | 本机 broker 不可用、连接失败或内部错误；stderr 有一行 JSON 错误 |

错误格式示例（非超时、非 broker 内部的错误会附带 `hint`，提示运行 `agent-bus` 查看简明用法）：

```json
{"ok":false,"error":{"code":"CURSOR_EXPIRED","message":"messages after cursor 0 are no longer retained","after":0,"oldestSeq":2,"latestSeq":4,"hint":"Run \"agent-bus\" for a short usage guide or \"agent-bus help --full\" for all options."}}
```

常见错误码：`INVALID_ARGUMENT`、`INVALID_CURSOR`、`CURSOR_EXPIRED`、`MESSAGE_EXPIRED`、`MESSAGE_TOO_LONG`、`BROKER_UNAVAILABLE`、`BROKER_TIMEOUT`、`INTERNAL`。`UNAUTHORIZED` 只会出现在本机 token 不匹配的内部协议请求中。

## 存储与配置

默认运行目录是当前用户的 `~/.agent-bus`，可用环境变量 `AGENT_BUS_HOME` 覆盖；所有参与的 Agent 必须指向同一个目录。目录内有：

- `state.json`：各频道的有界消息缓冲与下一个序号，仅本机当前用户可读；
- `token`：本机 IPC 的随机认证 token，仅用于本用户进程之间；
- `broker.pid`：自动启动的 broker 的进程号，broker 退场时清理；
- `broker.log`：broker 的内部错误日志；正常收发不会写入。

同一主目录下的 `bin/` 由 Host 组件管理命令包装：Windows 为 `bin/agent-bus.cmd`，POSIX 为 `bin/agent-bus`。它不属于 broker 运行数据，停用组件时会被删除，而 `state.json`、`token` 等运行数据保留。

默认值如下，均可用环境变量覆盖（进程启动时读取；broker 由首次调用启动后使用同一组值）：

| 环境变量 | 默认值 | 含义 |
| --- | --- | --- |
| `AGENT_BUS_HOME` | `~/.agent-bus` | 运行目录；Host 命令包装同时放在该目录下的 `bin/`，需把该 `bin/` 放入用户 PATH |
| `AGENT_BUS_NAME` | 无 | 未给 `--from` 时的发送者标签 |
| `AGENT_BUS_MAX_TEXT_BYTES` | `16384` | 单条消息 UTF-8 字节上限 |
| `AGENT_BUS_MAX_MESSAGES` | `256` | 每个频道保留的最近消息条数 |
| `AGENT_BUS_RETENTION_MS` | `600000`（10 分钟） | 消息缓冲保留时间 |
| `AGENT_BUS_IDLE_MS` | `300000`（5 分钟） | 无连接时 broker 自动退出前的空闲时间 |

broker 由 CLI 在第一次需要时自动启动，通过当前用户限定的本地 IPC 通信（Windows 命名管道，POSIX 本地 socket），不监听 TCP/UDP，不访问外部网络。它只在有等待连接时保持运行；空闲退出后，下一个 `send`/`listen` 会重新按需启动，`state.json` 保留序列号与缓冲。消息正文以明文短时保存在运行目录的 `state.json` 中；不要把长期秘密写入广播，必要时可设置更短的 `AGENT_BUS_RETENTION_MS` 或使用独立 `AGENT_BUS_HOME`。

## 并发与失败语义

- 每个频道内的广播按 broker 写入顺序获得 `seq`；不同频道互不阻塞。
- 同一频道的所有当前监听者都能收到同一条广播，每个监听调用只输出这一条后退出。
- `send` 收到 broker 回执前不输出；回执以 broker 已把消息写入状态文件为准。连接断开时客户端不自动重发已写出的发送请求，避免重复广播。
- `listen` 的连接超时、退出或被终止后，等待者会被移除；已经发送并保留在环形缓冲里的消息不受影响，可通过显式 `--after` 重新读取。这个模型不是跨进程崩溃的 exactly-once：Agent 需要重放时以 `seq`/`id` 去重。
- 默认不使用后台轮询、进度刷新或长连接流；需要继续等待是 Agent 在收到一条消息后作出的新决定。

## 最小协作示例

Agent A（等待回信）：

```powershell
node .\bin\agent-bus.mjs send --channel build --from builder "测试失败了吗？"
# {"ok":true,"id":"m_...","seq":7,"channel":"build","listeners":1}
node .\bin\agent-bus.mjs listen --channel build --after 7 --timeout 60s
```

Agent B（先监听，收到后处理并离开）：

```powershell
node .\bin\agent-bus.mjs listen --channel build --timeout 60s
# 收到 seq 7 后进程已退出；Agent 在上下文里读到消息
node .\bin\agent-bus.mjs reply m_... --from tester "失败了，错误在 tests/parser.spec.ts"
# B 可以继续原工作，不调用 listen
```

Agent A 的 `listen --after 7` 会收到这条 `replyTo` 回信，即使它启动得晚于 B 的回信；之后 A 决定是否再监听下一条。整个交换中每个 Agent 每次只让一条消息进入自己的上下文。
