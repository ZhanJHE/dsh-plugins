# @local/prompt-quickfill

输入框下方的「快捷提示词」按钮：打开自定义提示词预设库，点一条把正文填入输入框。预设存在 Host 侧 JSON，换浏览器、换端口、清站点数据都不丢。

## 界面

- dock 按钮 `prompt-quickfill`（`order: 3`）。
- 弹层挂在根级 `shell.overlay`，按按钮位置固定定位并夹在视口内；不写 `document.body`，不设字面 z-index。
- 支持新增、编辑、删除、上移/下移。名称可留空，取正文首行（≤40 字符）。
- 点一条时：输入框处于 `plain` 才写入；草稿非空或带引用 chip 时先显示替换确认；`InputActions.setDraft` 替换整段草稿。
- 会话切换、按钮卸载、插件关闭都会关闭弹层并中止在途请求。

## 存储

- 路径：`<DSH_HOME>/ck-plugin-suite/prompt-presets.json`（目录 0700，文件 0600）。
- 格式：

```json
{ "version": 1, "presets": [ { "id": "<uuid>", "name": "名称", "text": "正文" } ] }
```

- 读取时 JSON 损坏、字段缺失、id 重复、超过 50 条都判为 `store-corrupt`：GET/POST 返回 500 与路径，**不覆盖原文件**，避免静默丢数据。旧文件缺少 `version` 仍可读取；未知版本按 `store-corrupt` 拒绝。
- `list` 用共享 `readJsonFile` 校验读取；`mutate` 的读取、schema 校验、动作校验、50 条限额检查和原子写回作为一个 `updateJsonFile` 跨进程事务执行，锁目标为规范化的 `prompt-presets.json` 路径。两个独立 store 实例、独立 Host 或独立进程的成功修改都会串行保留，不会静默 last-writer-wins；同一条记录的更新/删除/移动按锁内串行语义处理。
- 外部非协作编辑在提交前由数据指纹复核为冲突，不覆盖对方字节；临时写入、rename 失败或锁等待超时也不覆盖原文件。`StoreError` 映射保持原有路由错误码：`store-corrupt`、`store-unreadable`、`store-version-unsupported` 映射为 `store-corrupt`，其余冲突/锁/I/O 失败映射为 `write-failed`（原始 `storeCode` 仅保留在错误对象上供诊断，不进入响应）。
- 限额：50 条、名称 ≤60 字符、正文 ≤8000 字符、请求体 ≤64KB。正文 CRLF 归一为 LF。

## 路由

`GET /dsh-prompt-quickfill` → `{ ok: true, presets }`。

`POST /dsh-prompt-quickfill`，body 为下列之一，成功后同样返回完整列表：

```json
{ "action": "create", "name": "可选", "text": "正文" }
{ "action": "update", "id": "...", "name": "可选", "text": "正文" }
{ "action": "delete", "id": "..." }
{ "action": "move", "id": "...", "direction": "up" }
```

错误码：`bad-request`、`invalid-name`、`invalid-text`、`list-full`、`unknown-preset`、`store-corrupt`、`write-failed`、`method-not-allowed`、`internal`。路由经 `shared/http.js` 的 `registerSecureRoute` 注册为 DSH required 鉴权，JSON content-type 由共享层检查。

## 开关

独立 Loader 行 `prompt-quickfill` 默认启用，由 DSH Plugins 页的逐行开关修改 profile 状态。关闭后 Host 路由与 Client 按钮同时卸载，存储文件保留。旧根 config 的 `promptQuickfill` 不再生效。

## 测试

`node plugins/prompt-quickfill/test/store.mjs` 覆盖派生名称、正文原样保留、CRLF 归一、限额边界（50/60/8000）、移动/删除、损坏/不可读/未知版本文件不重写、旧文件缺省 version、双 store 实例与真实独立 Node 子进程并发、同记录更新/删除/移动竞争、临时写入/rename/外部冲突失败注入、锁超时、临时文件清理与路由状态码。测试只写系统临时目录，不碰真实 `$DSH_HOME`。
