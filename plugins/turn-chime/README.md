# 回合提示音（turn-chime）

后台回合结束时响铃并弹系统通知。成功与失败使用不同文案。

## 工作原理

1. Host 侧订阅 `session/event`，收集 durable `turn/end` 记录（含 `reason.kind` 与 `seq`，兼容旧的字符串 reason），每个 Session 只保留最新一条。
2. Host 通过鉴权路由 `/dsh-turn-chime/turns` 暴露这些记录。
3. Client 侧订阅转发的 `api-session/activity`；同一 Session 的连续活动按 500ms 去抖，只发一次拉取请求路由，用真实的 `turn/end` 记录判断是否提示。活动事件只表示日志有写入，不作为“已完成”的依据。
4. 若 durable `turn/end` 稍晚提交，Client 最多重试两次。已处理过的 `sessionId:seq` 不重复提示。

活动信号只作为「去拉取」的触发，不作为回合结束的判定依据；同一 Session 的去抖避免流式输出期间反复拉取。这样排队消息之间的短暂空闲不会误报，组件重挂载也不会漏报。

DSH 的 remote 事件转发是白名单制（`dsh-api-remotes/src/remote-events.ts`），自定义 `turn-chime/*` 事件无法转发，因此采用鉴权路由而不是自定义 remote 事件。

## 权限与平台限制

- 系统通知需要浏览器授予 `Notification` 权限。权限只在首次用户手势（点击或按键）时申请一次。若被拒绝，通知功能不可用；需在系统或站点的通知设置中重新允许，然后重启 DSH。
- 权限被拒绝时，Client 在界面右下角显示可关闭的状态条，说明需要在系统或站点通知设置中重新允许并重启 DSH；同时保留一条 `[turn-chime]` 控制台调试信息。
- Web Audio 在后台标签页或最小化窗口可能被浏览器挂起。若 `AudioContext` 无法创建、`resume()` 被拒绝或超过 500ms 未就绪，系统通知会以带声模式发出作为回退。
- `Notification` / `AudioContext` 不可用时插件静默降级，不影响其它功能。

## 可调参数

参数集中在 `client.js` 顶部，改完需重新加载插件：

- `ACTIVITY_DEBOUNCE_MS`：同一 Session 的活动信号去抖间隔，默认 500ms；实际完成仍只听 durable `turn/end`。
- `PULL_RETRY_MS` / `MAX_PULL_RETRIES`：durable 事件迟到时的重试间隔与次数。
- `MAX_SEEN_KEYS`：去重集合上限。
- `FAILED_REASONS`：判定为失败的 `turn/end` reason kind 集合，包含 `error`、`aborted`、`blocked`、`interrupted`、`max-tokens` 等。
- 音量与频率在 `playChime` 的 `tones` 与 `gain` 曲线中。

这些参数刻意留在子包内，不改动 bundle 的共享配置。

0.9.0 评估后暂不把上述参数改成插件行 `config`：当前 Client 没有已确认的、可直接接收行配置的稳定接口，只为参数新增 Host 路由和校验会扩大协议面，与当前精简方向不符。需要调整时修改这些常量并重新加载插件，保持默认行为不变。

## 测试

```powershell
node plugins/turn-chime/test/client-branches.mjs
node plugins/turn-chime/test/host-branches.mjs
```

两个测试都为零依赖、只读，通过 mock 加载真实 bundle 代码验证分支。
