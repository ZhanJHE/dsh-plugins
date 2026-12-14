# @local/mcp-console

ZhanJH的插件包中的 MCP 服务器管理面板。在 Web GUI 侧栏打开「MCP 管理」面板，即可查看所有 MCP 服务器的运行状态，并维护配置来源的服务器。

## 功能

- **状态总览**：合并 `mcpManager.list()` 的实时状态与 settings 里的服务器配置。状态字符串形如 `connected`、`failed:load`，鼠标悬停可看 `reason` / `lastError` 详情。面板挂载后订阅 DSH 自带的 `ctx.remote.mcpManager.watch(signal)`，状态或条目变化时自动刷新，标题旁显示「实时」标记；Remote 不可用时退回手动刷新。
- **增删改配置**：内嵌表单新增或编辑服务器，可删除配置来源的服务器。字段包括名称、传输方式、命令、参数、工作目录、URL、请求头、环境变量、三个超时项、重连策略和启用开关。
- **启停**：表格里的开关按钮写入配置中的 `enabled` 字段。
- **重启**：调用 `mcpManager.restart(name)` 重启单个服务器。
- **探测**：调用 `mcpManager.probe(name)`，结果以只读文本显示在表单下方，最长 4000 字符。

侧栏顺序为 23，面板 key 与侧栏 id 均为 `mcp-console`。Host 路由为 `GET/POST /mcp-console/api`。

## 七个 action

POST `/mcp-console/api` 的 body 为 `{ action, ... }`：

| action | 参数 | 说明 |
|---|---|---|
| `refresh` | 无 | 返回 `{ok:true}`，供客户端确认接口可用。 |
| `save` | `name`, `transport`, `command`, `args`, `cwd`, `url`, `headers`, `env`, `enabled`, `startupTimeoutMs`, `toolCallTimeoutMs`, `closeTimeoutMs`, `reconnect` | 新增或覆盖一条配置。`name` 必须匹配 `/^[A-Za-z0-9_-]{1,32}$/`；`stdio` 必须有 `command`，`streamable-http` 必须有 `url`；`headers` / `env` 可传对象或 JSON 字符串；`args` 必须是字符串数组；三个超时项必须是正整数，`reconnect` 可传对象或 JSON 字符串；空值不写入配置。返回 `{ok:true,name}`。 |
| `delete` | `name` | 从配置中删除一条服务器。只允许删除配置来源的服务器。返回 `{ok:true,name}`。 |
| `toggle` | `name`, `enabled:boolean` | 修改该服务器配置的 `enabled`。返回 `{ok:true,name,enabled}`。 |
| `restart` | `name` | 调用 `ctx.mcpManager.restart(name)`。返回 `{ok:true,name}`。 |
| `probe` | `name` | 调用 `ctx.mcpManager.probe(name)`，结果安全序列化并截断到 4000 字符。返回 `{ok:true,name,result}`。 |
| `setRowEnabled` | `rowId`, `enabled:boolean` | 启停 profile 里的静态 `dsh-mcp-client` 行。返回 `{ok,rowId,enabled,application}`。 |

静态行的 command / args / url / transport 来自 `settings.describe()` 与 `pluginManager.listPlugins()`；插件不读取也不改写 profile patch。

GET 返回 `{ok:true, servers:[...], ns}`。`servers` 每行包含 `name`、`configured`、`status`、`statusDetail`、`transport`、`command`、`args`、`cwd`、`url`、`headers`、`env`、`startupTimeoutMs`、`toolCallTimeoutMs`、`closeTimeoutMs`、`reconnect`、`enabled`；配置里没有的字段留空。`configured` 只表示该名字来自 settings 配置，是编辑/删除/启停的唯一判据；`mcpManager` 运行时视图里的 `view.configured` 也包含插件注册的服务器，不能用来自动放开编辑。`ns` 是实际找到的设置命名空间。`env` 与 `headers` 的值在响应中以 `${credential:REDACTED}` 占位。错误返回稳定错误码与 `{ok:false,code,error}`，内部异常不回显。写操作在更新前重新读取最新配置并带上 describe revision，冲突返回 409。

## 注意事项

- 凭据请写成 `${credential:REF}` 引用，不要直接把密钥明文写进 `headers`、`env` 或 `command`。首次激活时，插件会把配置中形如 POSIX 标识符的明文 `env` / `headers` 值写进 DSH 凭据库，再替换为同名引用；成功标记写在 `$DSH_HOME/dsh-mcp-console-credentials-migrated.json`。任一环节失败则保留原配置，下次激活重试。
- GET 会同时列出三类服务器：`mcp-manager` 配置来源、插件运行时注册、profile 里的静态 `dsh-mcp-client` 行（标注「profile 静态行」）。静态行只能启停，不能在这里编辑或删除，因为它们写在 profile patch 里。
- 插件注册的服务器只显示状态，不可删除或启停，Host 也会拒绝对应的 `delete` / `toggle` 请求。
- `save` 构造配置时只包含非空字段，并始终写入 `enabled` 布尔值（默认 `true`）。编辑已有服务器时名称只读。`servers` 是整段配置，写操作使用 `ctx.settings.replace()` 而不是 `update()`：后者对普通对象递归合并，删除服务器或清空可选字段时旧值会保留。
- 路由鉴权：由 DSH WebServer 的 `auth: 'required'` 与 Connection 来源检查负责认证/准入，共享 helper 检查 JSON content-type；不再调用旧版 `ctx.connection.requestRejection()`。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host 半边：注册精确路由、合并状态与配置、处理七个 action。 |
| `client.js` | Client 半边：面板、内嵌表单、侧栏图标、内嵌多语言字典。 |
| `locale/zh.json`、`locale/en.json` | Plugin Manager 的标题与描述。 |
| `icon.svg` | 插件图标。 |
