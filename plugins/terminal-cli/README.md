# 命令行模式（terminal-cli）

`dsh-tui` 是正在运行的 DSH 桌面端的另一个交互前端。会话、模型、凭据、权限预设、MCP、技能和 `AGENTS.md` 由桌面 Host 统一持有；CLI 不启动第二套 DSH，不维护独立的会话数据库、TOML 或密钥文件。

## 启动

「命令行模式」默认开启。启用时 Host 在 `$DSH_HOME/ck-plugin-suite/` 写入当前用户可读的 `terminal-cli-endpoint.json`，并生成：

- Windows：`$DSH_HOME/ck-plugin-suite/bin/dsh-tui.cmd`
- POSIX：`$DSH_HOME/ck-plugin-suite/bin/dsh-tui`

直接运行该文件，或自行把 `bin` 加入 PATH 后运行 `dsh-tui`。它不会覆盖官方 `dsh`。桌面端未运行、功能被关闭或端点失效时，命令给出原因；重新启用会生成新 token 和端点。

```text
dsh-tui                               新建会话
dsh-tui --resume [ID]                 恢复会话，省略 ID 时选择
dsh-tui --fork ID                     分叉并打开新会话
dsh-tui --sessions                    列出会话和占用状态
dsh-tui --resume ID --model provider/model --reasoning-effort high
dsh-tui exec --json "修复失败的测试"
dsh-tui exec --resume ID --timeout 5m "继续这个任务"
echo "总结这个仓库" | dsh-tui exec -
dsh-tui exec resume ID "继续刚才的修改"
```

`--preset`、`--permission`、`--approval ask|never`、`--add-dir`、`--worktree`、`--image` 和 `--takeover` 各模式下含义一致。模型和权限选项调用 DSH 官方服务并写入共享会话状态；CLI 不自造跳过沙箱或审批的档位。交互终端打开或恢复会话时显式请求接管；`exec` 默认不抢占桌面或其他终端占用的会话，只有传入 `--takeover` 才发送显式接管请求。

## 交互终端

- Enter 发送；输入以反斜杠结尾时续行；Ctrl+C 在运行中取消当前回合，空闲时清空草稿，空草稿退出；`/quit` 或 Ctrl+D 退出。
- 运行中输入普通文字进入 DSH 队列，`/steer <文字>` 插队，`/cancel` 取消活动回合并保留队列。
- 回复、工具调用/结果、工具审批、结构化提问与计划审核来自同一个 DSH 会话。审批只可允许一次、拒绝或取消，不记忆永久授权。
- `/model [provider/model [推理强度]]` 选择共享模型（Host 把 `modelController.catalog()` 的 `groups[].id`/`models[].id`/`reasoning.efforts` 规范为 `{ provider, model, name, reasoningEfforts }`）；`/permissions [预设]` 列出或应用 Host 的权限预设，提交键是目录项的 `value`，`name` 仅用于显示；`/approvals [ask|never]` 查看或切换会话审批策略。
- `/resume`、`/fork`、`/rename`、`/new`、`/sessions`、`/status`、`/takeover` 管理共享会话。切换会话时释放旧会话，新会话先取得控制权才切换。
- `/attach <图片|clear>` 暂存图片供下一条消息一并发送，`--image` 可随首条消息发送。图片经 DSH 附件服务保存，按当前模型能力处理。
- `/diff` 只读查看当前工作目录的 git diff。`/review [要求]` 和 `/init` 把审查或生成 `AGENTS.md` 作为普通 DSH 回合提交，沿用工具、沙箱和审批，不直接写文件。其他斜杠命令（如 `/plan`、`/compact`）交给 DSH 原生命令注册表，自动包含后续新增命令。
- `/skills`、`/config` 查看 Host 当前状态；`/mcp` 通过官方 Connectors 服务列出服务器，并可用 `/mcp enable|disable <ID>`、`/mcp remove <ID>`、`/mcp add <名称> <URL>` 或 `/mcp add <名称> -- <命令> [参数...]` 增删启停，修订冲突由官方服务报告。需要浏览器授权、自定义请求头或环境变量的服务器在桌面 Connectors 页完成，CLI 不接受也不回显这些凭据参数。`/commands` 说明本地与原生命令的分界，`/clear` 只清终端显示。
- 启动命令携带的首条提示若遇到 `granted:false`（例如等待未决审批或操作屏障），终端会保留它；首次自动移交取得控制权时恰好发送一次。等待期间切换会话或退出会明确提示该首条提示尚未发送并已丢弃，之后不会补发。

终端 UI 仅使用 Node 内置模块，不新增运行时依赖。模型、工具、文件名和 diff 在渲染前清除 ANSI/OSC 及其它控制字符；颜色和布局由 CLI 生成并尊重 `NO_COLOR`。窄终端、无颜色和非 TTY 的 `exec` 输出都不含装饰控制序列。

## exec

`dsh-tui exec` 仍附着桌面 Host 并持有会话占用，所以与桌面端共享模型、配置和会话。stdout 在默认模式只写回答，在 `--json` 模式只写每行一个 JSON 对象；诊断写入 stderr。事件包含 `session`、`turn_start`、`message`、`tool_call`、`tool_result`、`turn_end`、`final`。`--output-last-message <文件>` 另存最后一条非空助手消息。

exec 只把自己 `requestId` 对应的 `user/message.source.rpcId` 进入的回合当作自己的回合：发送前就开始跟随会话事件，在该用户消息确认进入某一回合前不输出任何排队回合的助手、工具或 `turn_start`/`turn_end`，之后也只输出该回合内 `data.turn` 匹配的事件和最终文本。排队消息在进入回合前被取消、移出或 pre-step 阻断时立即非零退出，不无限等待。

`--timeout <时长>` 限定从提交提示词到回合结束的整个等待，默认不限制。时长是正整数，可带 `ms`、`s`、`m`、`h`（`30s`、`5m`、`1h`、`500ms`；省略单位按秒）。超时退出 `124`，stderr 说明请求仍在排队还是所属回合仍在运行；exec 不会取消已提交的目标回合。

退出码：`0` 回合完成；`1` 回合失败、请求在进入回合前被取消或阻断、流断开或运行错误；`2` 参数错误、未找到端点；`4` 会话被其他入口占用或 exec 运行期间失去控制权；`124` `--timeout` 超时。无人值守的 exec 不充当人类回答者：遇到审批直接拒绝，遇到提问取消。失去控制权时 exec 停止发送并退出，不取消 DSH 里仍在执行的回合。`exec` 遇到桌面占用的会话默认退出 `4` 且不改变 owner；需要接管时显式加 `--takeover`。

## 两端实时独占

占用记录只存在于 Host 内存，以会话 ID 为键，由 Host 同时服务桌面鉴权路由与 CLI 回环桥。

- 在终端新建/恢复会话是显式打开，终端取得控制，桌面端该会话的输入区立即替换为「正在命令行终端中使用」的只读提示，发送、停止、审批、提问和计划审核控件不可用。连接仍存在、仅观察或重连不会把控制权抢回。
- 在桌面端打开或新建会话也是显式打开，桌面端取得控制，终端停止发送、取消、回答、修改模型和执行修改类命令；只允许 `/status`、`/sessions`、`/resume <ID>`、`/takeover` 和 `/quit`。桌面的原生输入和审批卡片恢复。
- `/takeover`、桌面的「在桌面端继续」以及重新打开同一会话可显式接管。被替代的一方进入等待队列，当前占用者释放（离开会话、退出终端、关闭标签页、心跳超时）后按顺序自动恢复。
- 同一桌面端的多个标签页共享桌面控制权；终端接管时一起禁用。不同终端实例互斥，后显式打开者取得控制。
- 进行中的 DSH 回合、队列和会话历史不会因移交而取消或清空。若存在未决审批、提问或计划审核，显式接管先排队，待决定结束后自动移交；终端断线时其拥有的未决交互按取消处理并失败关闭。不会把审批转成允许。
- 占用依赖 CLI 的 watch 长连接和桌面 EventSource 保活。终端进程退出、断线或崩溃，桌面标签页关闭，Host 重启，或关闭「命令行模式」，都会释放对应占用；Host 重启和功能关闭不恢复以前的所有权。桌面 EventSource 断开后有约 3 秒重连宽限：同一 `clientId` 在宽限内重连会取消计时并保持原来的 UI 所有权，不清空锁表；超时才照常断开并按等待队列提升。若期间已被终端显式接管（顶替到等待队列），该标签重连只显示锁定或等待，不会自动抢回；下次挂载会话时重新申请。

桌面端禁用由独立 Client 模块完成：它在 `conversation.composer.dock` 上报当前挂载的会话，在 `conversation.composer` 链上以高于原生控件的最小优先级替换为只读面板，并在会话标题和侧栏行显示占用标签。它不接管应用根节点，不查询其它插件 DOM，也拿不到 CLI token。桌面原生入口绕过我们的界面时，CLI 侧仍会由 Host 的占用检查拒绝。

## 安全边界

- CLI 桥只监听 `127.0.0.1` 的随机端口，每次启用重建 256 位随机 bearer token。端点文件仅当前用户可读；拒绝无 token、错误 token、非回环来源、带 `Origin`/`Referer` 的请求和错误 Host。浏览器通过带 DSH 登录鉴权的 `/ck-suite/terminal-cli/{stream,lease,takeover}` 路由参与占用，不接触 CLI token 或回环端点。
- 桥只暴露有限的会话操作，不代理任意 Host 服务、不读取任意文件、不直接写 profile。会话、模型、命令、审批、权限、附件、Connectors 等操作调用 DSH 官方服务并继续受它们的权限和校验约束。
- 用户提示使用固定请求 ID 重试；Host 按内存集合及会话持久日志中的 `user/message.source.rpcId` 去重，断线重发不会形成两条用户消息。终端只回答自己当前拥有的会话且由 DSH 回答者瀑布送来的审批/提问；其它会话和非 CLI 回合原样交给下一个回答者。
- `exec` 不自动批准任何需要人工的请求。终端输出全部净化控制字符，避免模型或工具输出通过 ANSI 操作剪贴板、标题或伪造系统提示。

## 开发与测试

`index.js` 只声明依赖并交给 `host.js`。`leases.js` 是无 I/O 的占用状态机；`host.js` 管理回环桥、桌面鉴权路由、流式跟随、回答者接入、桌面断线宽限、启动器与端点生命周期。`cli-lib.js` 是端点/HTTP/NDJSON 客户端；`tui.js` 实现交互终端与 `exec`；`exec-events.js` 是 `requestId → user/message.source.rpcId → 回合 → turn/end` 的请求归属状态机；`options.js` 解析参数；`render.js` 净化与排版；`client.js` 是桌面实时禁用模块。

```powershell
npm run test:terminal-cli
```

测试覆盖占用状态机、参数（含 `--timeout` 解析）与净化渲染、请求归属和取消/pre-step 阻断、桌面 Client 的实时槽位替换、桥鉴权与共享服务、显式接管缺省失败关闭、审批/待决屏障和失败关闭、桌面短断重连宽限与卸载清理，以及真实 CLI 子进程的 sessions/交互/待决移交首条提示只发一次、exec JSON/stdin/超时/失去控制权退出。真实 DSH 安装后的在线冒烟仍应人工确认桌面事件通知、原生审批卡片与模型工具流。
