# DSH 插件包完整整改方案

> **状态：历史归档（2026-12-30，0.8.0 基线，架构契约 v33）**。本文只用于追溯整改来源，不代表当前 0.9.0 的功能、计数或测试入口。文中提及的 `ck-control`、`session-export`、`opening-injections`、`agent-memory`、`skills-manager`、`terminal-cli`、`agent-bus` 及 R02/R03/R04/R05/R08/R11/R12/R16 等均已随 0.9.0 精简移除；当前行为以 [开发文档/功能总览.md](开发文档/功能总览.md)、`architecture/contract.mjs` 与 [CHANGELOG.md](开发文档/CHANGELOG.md) 为准。

> 给主控智能体、Luna 实现智能体、只读审查智能体和发布检查智能体的实施任务书。
>
> 本文是审查后的整改计划，不是已经实现的功能说明。整改开始前必须重新检查工作树和现有实现；已确认缺陷不得在没有新证据的情况下被降格为“风格问题”。具体行为要求须先写入 `开发文档/功能总览.md`，再修改代码。

| 项目 | 基线 |
| --- | --- |
| 整改对象 | `@zhanjhe/dsh-plugins` 0.8.0 |
| 审查日期 | 2026-12-30 |
| 架构契约 | v33 |
| 审查工作树 | `main`，HEAD `122c82aa9bb31c06d7eee66a93bfa71d86a587ba`，当时无未提交改动 |
| 0.8.0 发布提交 | `7d08700e3ef930ca66c42b7d76382f39cb3c044a`，tag `v0.8.0` |
| 已声明的 DSH 推荐基线 | `0.3.0-rc.4` |
| 审查时本机 DSH | `0.4.0-rc.2` |
| 建议实施方式 | 先安全与数据完整性热修，再进行架构与兼容性维护；不推倒重写 |

## 1. 整改目标与执行边界

### 1.1 目标

1. 修复已复现的权限边界、会话所有权、更新事务和持久化数据错误。
2. 建立并验证关键系统不变量，而非只修复能够看到的单个症状。
3. 统一异常处理、锁与持久化机制，降低相同类别问题在其他模块重复出现的概率。
4. 明确聊天历史、模型上下文、统计时间窗口等存在歧义的数据口径。
5. 使测试不依赖历史日期、本机用户数据或未声明的运行环境，补上多实例、故障注入与真实 DSH 验证。
6. 明确 DSH `0.4.0-rc.2` 的兼容性；只有实际验证后才更新推荐版本。

### 1.2 非目标

- 本次不是重新实现整个 Harness，也不要求重写 15 个功能模块、三个预设或全部 UI。
- 不为解决问题而移除用户已有功能、扩大默认权限、改变默认开关或无故修改界面。
- 不以减少审计告警、修改测试预期或增加无意义断言来代替真正修复。
- 不未经主控批准更改已发布市场元数据、根版本、tag、提交或发布动作。
- 不直接操作当前真实用户 DSH profile、会话、记忆、配置和凭据。所有故障注入、迁移和兼容性探针使用临时目录、隔离 profile 或模拟服务。
- 不随意引入额外依赖；优先复用现有 `shared/`、架构契约与 `proper-lockfile` 等现有机制。新增依赖须说明必要性和替代方案。

### 1.3 现有证据和可信度说明

本方案依据 2026-12-30 的主控检查与三条独立只读审查任务。文中“已复现”表示在隔离临时目录、模拟 Cordis/DSH 服务、独立存储实例或实际 CLI 探针中得到异常结果；不表示该问题已经在真实用户的运行会话中造成事故。“静态确认”表示可从当前实现及契约证明逻辑问题；“待验证”表示竞态或真实兼容性尚缺直接复现。所有文件行号均基于上述 HEAD，后续变更可能导致行号偏移，应以函数名和行为定位为准。

本轮真实运行时验证在 `dsh plugin add` 安装阶段因 Windows 沙箱无法创建符号链接失败，tarball 安装也遇到 `EPERM`。这不是已证实的 DSH 0.4 兼容性缺陷，亦不能作为通过真实运行时验证的依据。

## 2. 整改事项总表与顺序

优先级表示维护处置顺序：P0 为必须失败关闭的关键安全问题；P1 为发布阻断级的权限、状态一致性或数据可靠性问题；P2 为重要正确性、可维护性问题。不得根据数量为项目贴“安全通过”标签。

| ID | 优先级 | 整改项 | 证据 | 建议实施批次 |
| --- | --- | --- | --- | --- |
| R01 | P0 | remote-relay 安全工具根、限制或 guard 安装失败后继续运行 | 已复现 | A |
| R02 | P1 | terminal-cli 旧租约释放后仍可批准历史交互 | 已复现 | A |
| R03 | P1 | terminal-cli pending 清零后普通等待者无法获得控制权 | 已复现 | A |
| R04 | P1 | ck-control 回滚候选包含市场已撤回的版本 | 已复现 | A |
| R05 | P1 | ck-control 多次 apply 并发、候选未冻结及更新状态事务不完整 | 已复现/静态确认 | A |
| R06 | P1 | prompt-quickfill 多实例写入丢失 | 已复现 | B |
| R07 | P1 | session-summary 多实例写入丢失 | 已复现 | B |
| R08 | P1 | agent-memory 跨实例删除/损坏后的快照仍被注入 | 已复现 | B |
| R09 | P1 | skill-pack 覆盖表损坏后回退默认权限（fail-open） | 静态确认，现有测试固化 | B |
| R10 | P2 | shared/file-store 失锁检测及非协作式编辑竞态 | 静态分析，未复现损坏 | B |
| R11 | P2 | agent-bus 通道键与对象原型属性冲突 | 已复现 | C |
| R12 | P2 | agent-bus 多 Host shim 所有权冲突 | 已复现 | C |
| R13 | P2 | token-usage 未归因尝试次数未按统计窗口计算 | 静态确认 | C |
| R14 | P2 | token-usage 跨午夜时界面可能继续显示昨天 | 静态分析 | C |
| R15 | P1 | token-usage Host 测试写死日期导致 `npm test` 失败 | 已复现 | A（先修测试） |
| R16 | P2 | session-export 模型 surface 与可见聊天历史语义矛盾 | 契约/API 证据确认 | D |
| R17 | P1 | DSH 0.4.0-rc.2 真实兼容性未验证 | 环境阻塞 | D |
| R18 | P2 | AGENTS、测试基线、发布校验与版本同步规则漂移 | 已确认 | A/E |
| R19 | P2 | CI 与测试门禁未覆盖关键故障、并发及真实 DSH 场景 | 已确认 | E |

### 建议里程碑（版本号均为提议，不是发布授权）

- **基线恢复 / 安全热修（建议 0.8.1）**：R15 → R01–R05 → R06–R09；同时完成这些问题对应的 R10 必要基础修补与 R18 开发规则修正。优先使权限边界、持久化数据及测试恢复可靠。主控可以根据风险将 R06–R09 拆成后续小版本，但不得将尚未修复的缺陷宣称为已消除。
- **架构与正确性维护（建议 0.9.0）**：完成 R10–R14、R16、R19 及剩余文档；特别加强共享持久化接口、状态机不变量、故障注入与跨实例测试。
- **兼容性里程碑（可与 0.9.0 合并）**：R17；验证 DSH 0.4 并修复实测 API 漂移。推荐基线的修改必须依据真实验证结果。

每个批次都应能单独评审和回归。不要让所有任务在一个巨大 diff 中完成，也不要为减少表面工作量跳过已经确认的缺陷。

## 3. 主控执行流程与协同分工

### 3.1 开始前的固定动作

1. 执行 `git status --short --branch`、`git diff --stat`、`git diff --cached --stat`，读取具体 diff，记录当前 HEAD。存在用户改动时保留，冲突位置先询问主控；禁止覆盖或清理用户改动。
2. 读取 `AGENTS.md`、`开发文档/功能总览.md`、`architecture/contract.mjs`、`shared/catalog.js`、`开发文档/升级检查表.md`、`开发文档/测试基线.md`、`开发文档/CHANGELOG.md` 及相关子包 README。
3. 对本任务有关的代码及现有测试重新定位，必要时先写可失败的最小复现测试。不得直接依赖本文旧行号进行大范围替换。
4. 主控确认本批次的目标行为、产品决策、接口/数据格式/契约影响；**先更新功能唯一基线**，再由实现智能体修改代码和测试。
5. 发现新的确定缺陷，先使用任务 ID（例如 R20）登记证据和严重性，由主控决定是否纳入当前批次。不要无限扩大整改范围。

### 3.2 建议拆分为互不冲突的实现任务

| 实现任务 | 主要所有权 | 任务 ID |
| --- | --- | --- |
| A1 安全权限 | `plugins/remote-relay/` | R01 |
| A2 终端状态机 | `plugins/terminal-cli/` | R02、R03 |
| A3 更新事务 | `plugins/ck-control/` | R04、R05 |
| A4 测试时钟 | `plugins/token-usage/test/host.mjs` 及最小必要时钟入口 | R15 |
| B1 共享存储 | `shared/file-store.js`、相关测试与共享 API 契约 | R10 |
| B2 存储迁移 | `plugins/prompt-quickfill/`、`plugins/session-summary/` | R06、R07；依赖 B1 的稳定接口 |
| B3 记忆策略 | `plugins/agent-memory/` | R08；依赖 B1 及 DSH 提示词接口核对 |
| B4 技能策略 | `plugins/skill-pack/`、`plugins/skills-manager/` | R09；依赖覆盖表损坏策略 |
| C1 Agent 总线 | `lib/agent-bus/`、相关 Host/CLI 测试 | R11、R12 |
| C2 Token 统计 | `plugins/token-usage/` | R13、R14；在 A4 合并后进行 |
| D1 会话导出 | `plugins/session-export/` | R16，先完成语义决策 |
| D2 DSH 兼容 | DSH 敏感接口、`scripts/verify-*`、升级检查表 | R17；不得与未完成的实现任务冲突 |
| E1 维护门禁 | `AGENTS.md`、版本脚本、架构审计、CI 与开发文档 | R18、R19 |

主控统一拥有功能总览、架构契约、共享 catalog、CHANGELOG、根包版本和市场索引的最终合并权。若多个实现任务会改同一文档/共享文件，应由主控预先完成共同部分，或指定唯一文件所有者；不允许并行 Agent 互相覆盖。Luna 实现智能体应报告其具体修改和 test diff；只读审查智能体不做修补提交。

## 4. 批次 A：安全、终端所有权、更新事务与测试基线

### R01：远程中转工具约束失败关闭（P0）

**定位与证据：** `plugins/remote-relay/index.js` 的 `installRelayAgent`（约 799–849 行）、`ensureRelaySession`（其调用安装逻辑的分支）、`sendMessage`（约 976–986 行）。审查时用临时 DSH_HOME 和模拟服务令 `tools.restrict`、`tools.guard`、`tools.setRoot` 全部失败，仍得到成功发送结果、`promptCalls=1`，且遗留 `cua_run_code` 仍可见。此行为与“专用 Agent 仅能使用三个 relay_* 工具”的约定冲突。

**目标行为与不变量：**

- 专用 Agent 在能够执行任何远程消息之前，必须处于已验证的安全状态；只有约定的 relay 工具可见、可执行。
- 权威的权限机制不可用、抛错、返回未生效或在初始化/重载后失效时，拒绝提交 prompt；向调用方返回明确、脱敏且稳定的错误状态。不能记录错误后继续运行。
- 对 DSH 的 `restrict`、`guard`、`setRoot` 实际语义逐项核对。如果有等价降级方案，必须能证明并测试其限制能力；不能仅凭“成功注册了 relay 工具”就认定其余工具被隔离。
- 安装过程要具备事务性：任一必要步骤失败时按照逆序释放已安装资源；不能留下部分工具根、guard、systemPrompt section、监听器或受管状态。
- `ensureRelaySession`、Agent 新建、已存 Agent 复用、`agent/created`、热重载和停止路径均遵守同一安全门禁。
- 安装中/失败/已安全的状态要有可观察诊断，不让异步初始化竞态把尚未安全的 Agent 当成可用。诊断不得泄漏 token、敏感 prompt 或其他工具参数。

**实现方向：** 要求 `installRelayAgent` 产生明确结果或可等待的成功状态，而不是吞掉异常。必要时使用每 Agent 的 ready/failed 状态或安装 promise，向 `ensureRelaySession`/发送接口传播；安全失败时不执行消息投递。保留成功路径现有的 inbox、epoch/cursor、台账和工具根行为。

**验收用例（必须新增）：**

1. 分别模拟 `restrict`、`guard`、`setRoot` 缺失、抛错；模拟 system prompt section 安装失败及部分安装成功后失败。
2. 模拟原 Agent 已存在非 relay 工具，确认安全边界不能证明时发送失败，`prompt` 未调用，已注册的半成品资源完全回收。
3. 两个并发请求不能在安全初始化完成前发送；Agent 复用/热重载重新建立安全约束；停用后不再发送或遗留自己的工具根。
4. 成功路径确认仅预期工具可用，并对非 relay 工具进行拒绝检查；维持原有鉴权和输入限额测试，不删除已有边界测试。

**重点文件/命令：** `plugins/remote-relay/index.js`、`plugins/remote-relay/test/host.mjs`、`test/relay.mjs`、该模块 README、功能总览、契约/catalog/升级检查表。运行 `node plugins/remote-relay/test/host.mjs`、`node plugins/remote-relay/test/relay.mjs`。

### R02、R03：终端独占租约、交互归属与活性（P1）

**定位与证据：** `plugins/terminal-cli/host.js:275–285、420–425`（`answerInteraction`、`release` 路由）、`plugins/terminal-cli/leases.js:251–258、291–299`（`promote`、`promoteSeeking`、`pending`）。已复现：CLI 释放租约、owner 为空后，旧 CLI 的 `allowed-once` 仍被接受；另有 owner 在 pending 期间断开，pending 清零后普通非抢占等待者滞留（owner=null、pending=0、waiters 非空）。

**先统一的状态机不变量：**

| 不变量 | 验收含义 |
| --- | --- |
| 独占 | 每个 session 同时最多一个有效控制方；多个同属桌面 owner 的标签页按已有规则处理，不被误判为多个不同 owner |
| 身份与时代 | 交互授权须与 session、owner 身份及当前租约代次绑定；旧代次即使使用相同 clientId 也不能回答 |
| 原子移交 | pending/在途操作必须被正确结束或取消，不能先让旧 owner 无效又让迟到请求改变新 owner 状态 |
| 安全性 | 释放、抢占、关闭、断线、TTL、卸载后，旧主体不可再执行 sessionAction 或回答旧审批/问题 |
| 活性 | 无 owner、operations 与 pending 都为零且存在有效等待者时，应按约定的队列/抢占优先级提升，不永久停留空闲态 |
| 幂等 | 重复释放、重复断线、重复取消、迟到事件不得令 pending/operations 变负、重复提升或重复完成交互 |

**实现方向：**

- 将 `askClient` 产生的交互记录绑定到当前 lease generation 或等价不可复用的 ownership token；`answerInteraction` 在真正 resolve/reject 前验证当前 owner 及代次，不能只检查历史 `clientId`。
- 释放/容易丧失所有权的路径要协调取消对应交互、清理 pending、更新 owner 和通知等待者；明确 cleanup 是否异步及顺序，避免取消自身触发重新进入造成双重提升。
- pending/operations 归零时统一执行“重新调度”逻辑：先遵循已定义的显式抢占规则，再在 owner 为空时提升普通等待者。不要通过绕开 pending 屏障解决卡死。
- 审核包括桌面标签、CLI 断线与租约 TTL 的同类路径；抽象单一状态转换入口，避免 Host 与 LeaseManager 的权限判断各自维护一套规则。

**验收用例：**

1. Acquire → 发出审批/问题 → release → 使用旧 interaction id 回答，必须失败且原操作按约定取消；同 clientId 重新 acquire 后仍不能回答旧代次交互。
2. 待决审批期间抢占、断线、TTL 到期、卸载；分别确认旧交互失效、pending/operations 归零，并且新 owner 不继承旧授权。
3. UI owner 在 pending 期间断开，普通 CLI 等待；pending 归零时自动提升；CLI owner 反向场景同样验证；队列中同时有普通与显式抢占者时符合文档优先级。
4. 重复 cleanup/迟到 answer/重复 release 不产生负计数或重复结果；Multi-tab UI 既有成功路径保持。
5. 通过状态机序列测试（至少覆盖 acquire、release、pending ±1、operation ±1、disconnect、TTL、takeover 的组合），每步断言上述不变量。

**重点文件/命令：** `plugins/terminal-cli/host.js`、`leases.js`、必要时 `client.js`/`tui.js`、`test/leases.mjs`、`test/host.mjs`、`test/client.mjs`、`test/cli.mjs`、模块 README 和敏感 DSH 接口文档。运行 `npm run test:terminal-cli`，并单独重复实际 CLI 子进程测试以观测 Windows 稳定性。

### R04、R05：更新候选可信性与更新事务（P1）

**定位与证据：** `plugins/ck-control/index.js` 中 `rollbackCandidate`（约 322–339 行）、`applyUpdate`（约 465–529 行）和更新检查/恢复逻辑。实际模拟安装 0.9.0 且本地 history 包含已被市场 yanked 的 0.8.0 时，面板仍返回 0.8.0 回滚命令；两个并发 apply 请求都进入 `updateBundle` 并返回成功。异步等待前后读取同一个可变的 `state.latest` 还存在版本/commit 不一致风险。

**目标行为：**

- 从市场 active 记录及允许的可信历史中形成回滚候选。每次生成命令都排除明确 yanked 的版本及其已撤回提交；本地 history 不得覆盖市场对该版本已知的权威 commit 或撤回信息。
- 若最新索引加载失败、历史项不再存在于当前索引或与市场 commit 不一致，应明确区分“未经当前索引验证的安装历史”。默认不把无法确认未撤回的项当成安全推荐；如需离线人工恢复另设明确、非默认流程，由主控确认。
- 同一 bundle 的更新在一个时间点只能有一次有效执行。重复点击、多标签请求、插件重载及同 DSH_HOME 多实例不能无约束提交重复更新。并发请求可共享同一结果或明确返回 `update-in-progress`（需在 Host/Client 契约中定稿），但不允许执行两次。
- apply 开始后冻结经过校验的 `{ fromVersion, fromSource, toVersion, toCommit, spec }` 快照；`pendingUpdate`、`updateBundle` 参数、结果与历史记录来自同一快照，不受随后检查更新的 `state.latest` 变化影响。
- 更新前再验证候选仍符合 trust、source、semver、active/yanked 规则；特别处理 check 与 apply 交错。不能在一次操作中换成其他候选而没有用户确认/明确动作。
- 保留 0.8.0 已有的跨重载持久化对账：实际安装状态才是恢复的权威证据。`applied`、`restart-required`、失败但恢复成功、失败且恢复失败、不确定结果分别定义状态，不能不加区分清空 pending 或记为成功。
- 更新错误返回脱敏且可恢复的状态，不丢弃有效历史记录；本地链接安装继续拒绝一键远程更新。离线回滚命令保留记忆导出提示。

**实现建议：** 在当前 per-instance 单飞之外，对共享 `update-state.json` 使用现有跨进程 store/锁或明确的更新操作所有权协议；不要把长时间网络/DSH 调用简单塞进一个没有失效恢复能力的文件锁。事务需具有 operation id、固定候选、持久状态和可恢复性。具体状态名及文件格式由主控确认，若涉及格式升级需提供旧版迁移和向后兼容策略。

**验收用例：**

1. active 0.7.1、yanked 0.8.0、本地 history 0.8.0、current 0.9.0：不得生成 0.8.0 回滚命令；验证安全候选选择。测试同版本但不同 commit 的冲突、没有安全候选、索引不可用。
2. 同时发起两个 apply 请求，阻塞 mock `updateBundle` 等待两请求发生，断言实际调用次数为 1；两个请求结果及 UI 状态符合定义。
3. 在持久化 pending 的异步窗口并发手动 check，模拟最新候选变更/撤回，断言不能出现 pending 版本 A 而安装 B 的情况。
4. 模拟不同 Host/重载、崩溃发生在写入 pending 后/调用 updateBundle 后/收到成功后但未写 history、restart-required、恢复成功/失败、文件损坏。分别检查状态恢复与重复操作防护。
5. 现有提醒去重、用户手动检查、Git 固定提交安装、非 Git 安装错误、yanked 当前版本提示、旧记忆导出命令全部回归。

**重点文件/命令：** `plugins/ck-control/index.js`、更新状态存储、必要时 `client.js`、`test/auto-update.mjs`、`test/control-api.mjs`、`plugins/ck-control/test/reminder-persistence.mjs`。禁止在测试中实际更新用户插件。运行上述定向测试、版本测试及 `npm run verify:release`（当前已发布树应通过）。

### R15：消除时间依赖测试，恢复测试基线（P1）

**定位与证据：** `plugins/token-usage/test/host.mjs:16` 将 `TIME` 固定为 `Date.UTC(2026, 11, 19, 12, 0, 0)`，却查询 `/dsh-token-usage/today`。审查日期 2026-12-30 的真实 `npm test` 在该项退出 1，6 个断言失败（初始 total、重建 total、label、label-only total、live total、live unattributed/model row）。临时将 `Date.now()` 映射到 2026-12-19 后，定向测试全部通过。完整测试链共 59 项：该项之前 19 项通过，之后 39 项已另行运行且全部通过。

**目标与实现：** 使用单一可控时钟作为测试 fixture 与 Host 统计日期的时间来源。优先向路由/聚合器等纯逻辑注入 `now`（默认仍为真实系统时间），避免在正式测试中全局修改 `Date` 或仅将固定日期改成另一个固定日期。若为最小热修采用基于测试当前日期的 fixture，必须保证午夜边界可预测，随后与 R14 一并实现可注入时钟。测试要在任意执行日期成立，并检查 DSH 日界口径。

**验收：** 同一 host 测试在固定的不同日期与不同日界下得到一致预期；实际当日运行 `node plugins/token-usage/test/host.mjs` 和完整 `npm test` 均通过。不得降低原有六项断言、删减集成测试或用伪造统计结果规避失败。

## 5. 批次 B：持久化、跨实例一致性与故障关闭

### R10：先完善共享持久化基础设施（P2，作为其他任务依赖）

**现状：** `shared/file-store.js` 已有 `proper-lockfile` 等机制，但某些持久化模块没有复用。静态审查还发现，`withStoreLock`（约 74–102 行）在操作完成后才报告 compromised，无法单独保证失锁 callback 不提交；部分写入存在最后指纹校验和备份/提交之间的非协作编辑窗口。后两项尚未复现真实数据损坏，不能夸大为已证明的漏洞。

**设计要求：**

- 同一实际文件路径的读-校验-修改-提交必须受同一跨进程协作锁保护；明确路径归一化、禁用/允许软链接与大小写处理，避免对相同文件使用不同锁。不能只锁写文件阶段。
- 统一原子提交、临时文件命名和清理、错误分类、超时及诊断。保留平台适用的文件权限策略；不得声称 Windows 上 POSIX 0600 已提供与 Unix 完全相同的 ACL。
- 持有状态、锁 compromised/过期、等待取消必须在关键提交点检查；传递可检查的 lock context/abort 状态。不要在失锁后仍无条件 rename 成功，再向上层报告失败。
- 对手工/非协作编辑采用数据指纹/expectedRevision 复核，尽量靠近最终提交；无跨进程协作的外部写入无法凭普通 rename 完全消除所有 TOCTOU，必须记录限制，遇冲突拒绝覆盖而非承诺绝对原子性。
- 不在读取失败、解析错误、未知格式版本或锁不可用时自动创建覆盖文件。恢复备份必须显式且有可验证依据。写入失败保留原始已确认数据；必要时明确部分失败的恢复策略。
- 长耗时事务、异步 DSH 调用与文件锁分离；避免在持锁函数内嵌套获取同一个锁产生死锁。设计并记录 lock ordering 与多文件协调策略。
- API 不宜过度抽象：优先统一现有 file-store 的事务入口、校验和错误对象，而非引入新的通用数据库/框架。保持 0.8.0 数据文件及已经使用该 helper 的模块兼容。

**测试要求：** `test/file-store.mjs` 增加同进程两个 store 实例、真实独立 Node 子进程、竞争写入、锁等待超时、故障注入（读后改写/提交前失锁/临时文件写入或 rename 失败）、损坏 JSON/错误版本、恢复与清理。用可控制的故障 hook 或模拟 FS，不通过不稳定的随机 sleep 假定竞态发生。Windows 与 POSIX 的行为差异不得掩盖测试失败。

### R06、R07：快捷提示词与会话摘要迁移到统一事务存储（P1）

**定位与证据：** `plugins/prompt-quickfill/index.js` 中 `createPresetStore`（约 218–235 行），`plugins/session-summary/store.js` 中 `createSummaryStore`（约 173–185、239–255 行）。现有 Promise chain 只在一个 activation/store 实例内串行。隔离测试中，两个新 store 对同一文件同时新增不同记录，10/10 次最终仅留一条；部分轮次两个操作均成功，部分轮次一个因平台 rename 竞争失败。提示词的 10 轮中曾有 6 轮双方均成功但丢记录。

**目标行为：**

- 两个独立实例乃至进程操作同一 `$DSH_HOME` 文件时，成功的修改都得到保留，不发生 last-writer-wins 的静默覆盖。对同一记录的冲突修改，根据文档定义串行顺序或 revision 冲突，不让用户误以为失败操作已提交。
- 将读取、schema 校验、mutation、容量/保留策略、写回的完整事务迁移到 R10 统一锁机制，既保证原有单实例行为，又解决热重载、多 profile/多 Host 的共享路径竞争。
- 保留 `prompt-presets.json` 和 `session-summaries.json` 的既有 schema、记录内容、限额、错误码和其他兼容语义；除非主控批准新版本的格式迁移，否则不修改文件命名或破坏用户已有数据。
- 会话摘要的 latest handoff 与快照、缓存、删除和保留清理属于多文件操作。明确每个 API 的提交边界；写入/删除失败时不能把部分成功伪装为完整成功。对同一会话并发生成/删除/clearAll，采用一致的锁顺序或单一受管事务锁，并精确记录恢复/幂等策略。不要扩大删除路径，仍只操作本插件受管数据。
- 损坏/未知格式、外部编辑冲突、重载、权限失败不得覆盖原文件；限额/保留策略在锁内检查。落盘路径仍由共享 DSH_HOME 解析决定。

**验收：**

1. 两个独立 `createPresetStore` 实例并发 `create A/B`，均成功时最终含 A、B；跨进程重复测试。同一条 preset 的更新/删除/move 竞争，结果遵守定义；达到 50 条上限也不能穿透。
2. 两个 `createSummaryStore` 实例并发 `save` 不同 session record，最终两条均存在；跨进程并发保存、生成 handoff、delete/clearAll 不覆盖新记录或误删非受管文件。
3. 模拟 corrupt/unreadable、write/rename 失败、锁超时，验证错误返回和原字节不变；原有存储/route测试均保持。
4. 测试 handoff 快照写成功但 latest 写失败、重复删除/清理、并发清理的行为是否与明确的事务边界一致。

**文件/命令：** `plugins/prompt-quickfill/index.js`、`plugins/prompt-quickfill/test/store.mjs`；`plugins/session-summary/store.js`、`index.js`、`test/store.mjs`、`test/route.mjs`、相关 README；`shared/file-store.js` 只由 B1 文件所有者变更。运行 `npm run test:quickfill`、`node plugins/session-summary/test/store.mjs`、`node plugins/session-summary/test/route.mjs`、`node test/file-store.mjs`。

### R08：agent-memory 多 Host 记忆快照与隐私一致性（P1）

**定位与证据：** `plugins/agent-memory/store.js` 的快照、`sectionText`、`list`/`refresh`（约 721–735、982–1016 行），`index.js` 的 `systemPrompt.section` 动态 text（约 208 行）。隔离双实例：A 保存私密条目、B ready；A clear 后 B 的 `sectionText()` 仍包含原条目、`list()` 仍返回旧数据。磁盘文件变成损坏 JSON 后 B 依然注入旧快照，直到 B.refresh() 发现损坏。文档原先把外部编辑的可见性放在 refresh/activation，跨 Host 场景由此产生隐私与一致性风险。

**重申范围：** 记忆文件是权威来源，正常运行不得重新写入 `AGENTS.md`。历史中已经发送给模型的信息无法从历史请求中撤回；整改指向从新一次模型组装/新回合开始的有效注入，不得声称可以擦除已经发送的历史。

**目标行为与设计决策：**

- 普通主 Agent、researcher、writer、side、自定义预设等原有作用域不扩大；wisher/未知身份不注入且拒绝工具；子代理仅允许 list。必须同步校验 `agent-memory` 与远程中转等权限边界，不引入更宽权限。
- 对共享 DSH_HOME 的多个 Host，成功提交 delete/update/clear 后，其他活动 Host 下一次实际可控的提示词组装/新回合不能继续注入已确认删除的内容；工具 list、面板 GET 与注入看到的有效版本应一致。
- 发现数据文件损坏、迁移阻塞、未知 schema 或快照可信性无法确认时，拒绝注入而不是默默使用陈旧敏感内容。显式展示诊断、恢复选项；保留损坏原文件，不重置为默认内容。
- **不能将单纯 `fs.watch` 当作强一致性保证。** 文件通知可能丢失或延迟，原子 rename 也会改变观察目标。可使用 watcher + 去抖 + 周期校验辅助刷新，但还需核对 DSH 是否提供提示组装前可等待的官方边界，并在该边界检查权威 revision/epoch。
- 如果真实 DSH 接口为同步 text、无法在每次组装前获得可信最新状态，应由主控选择安全降级：明确单 Host 权威/多 Host 提示限制、让非权威实例不注入，或以可证明的版本失效协议实现安全同步。不得把无法证明的及时性包装成“立即生效”。若只能提供有限延迟，必须经过明确产品决策并在 UI 文档显示其限制；删除是隐私敏感操作，优先严格的下一次组装安全性。
- `memory.json`、`.bak`、旧 `AGENTS.md` 一次性迁移、revision 和超限恢复继续做兼容验证。锁、watcher、监听器、轮询任务需随 lifecycle 停用，不得导致长存活 Agent 引用泄漏。

**验收：** 双独立 store 实例/独立进程、A save→B 读取→A update/forget/clear→B 下一次组装与 list 均遵守最新有效状态；模拟文件变损坏、watcher 丢事件、原子替换、重载和停用，确认不注入过时敏感条目；确认作用域策略和原有 revision/迁移/备份测试均过。真实 DSH 需单独验证 replacement/retirement 时序，无法执行时标为未验证。

**文件/命令：** `plugins/agent-memory/store.js`、`index.js`、`scope.js`、`prompt.js`、`tool.js`（仅在确有必要时修改）、`test/store.mjs`、`test/tool.mjs`、`test/route.mjs`、`test/wiring.mjs`、模块 README/功能总览/升级检查表。逐一运行四个子包测试和共享 file-store 测试。

### R09：技能管理覆盖损坏时的安全策略（P1）

**定位与证据：** `plugins/skill-pack/index.js:138–146、178–185` 在覆盖表损坏时回退仓库 frontmatter，使曾被用户禁用的 `modelInvocable` 或 `userInvocable` 重新启用的可能性存在；`plugins/skill-pack/test/overrides.mjs:177–182` 固化了该降级行为。技能管理面板读取的是技能 registry 的有效行为，可能看见已经回退的默认开关而没有结构化故障提示。这是策略缺陷，现有测试通过并不说明策略合理。

**建议定稿策略：** 将覆盖表不可验证视为权限状态未知，至少对所有受该损坏文件影响的仓库技能 fail-closed（模型调用和用户调用均禁用）；若设计允许使用最后可信快照，只能在其来源、完整性及适用 epoch 可证明、且不会撤销用户禁用决定时使用。正常有效覆盖表中的独立双开关、有效新技能的默认值、仓库只读原则保持。主控须在功能基线写清损坏时的策略，不未经确认采用不安全默认回退。

**实现与验收：**

- provider 的 list 与 get 采用相同的有效调用策略；面板能区分正常、只读、覆盖损坏/不可用，并显示实际有效开关而非猜测默认值。提供可理解的恢复路径，不悄悄 seed/覆盖损坏文件。
- 不能通过关闭/重载 provider、从另一个路径读取同一 skill 或用旧 registry 缓存绕过禁用状态；明确 global/workspace 同名 shadow 的原有语义。
- 测试用户禁用一个或两个开关后覆盖文件损坏、首次启动就损坏、恢复有效覆盖、覆盖变更后刷新，以及两个并发独立开关修改；损坏时 list/get/面板与有效调用策略一致，原文件字节保留，恢复后才按新有效策略启用。既有 YAML AST、安全写入、旧配置迁移与稳定 key 测试保持。

**文件/命令：** `plugins/skill-pack/index.js`、相关 `test/overrides.mjs`、`plugins/skills-manager/index.js`、`client.js`、`test/overrides.mjs`、`test/api.mjs`、`test/client.mjs`，必要时统一 provider 诊断契约；各自 README。运行两个子包对应的全部定向测试，及 `npm run skills:check`。

## 6. 批次 C：本机 Agent 总线与统计正确性

### R11：agent-bus 通道字典避免原型键冲突（P2）

**定位与证据：** `lib/agent-bus/broker.mjs:37–38、89–97` 使用普通对象保存 channels，`getChannel('constructor')` 命中继承属性而未正确初始化。真实隔离 CLI 向合法通道 `constructor` 发送报告成功却没有 seq，随后监听报 `CURSOR_EXPIRED`，持久 state 无该通道。

**整改要求：** 通道映射使用 `Map`、无原型对象或严格 own-property 字典，序列化/反序列化后同样保持安全语义。按现有合法名称规则处理特殊字符串，而不是用零散黑名单掩盖普通对象问题；非法输入应明确失败。审核其他以用户输入作 object key 的统计、映射和持久化路径，发现同类问题另行登记。

**验收：** 受支持的 `constructor`、`toString` 等键（以及名称规则允许的其他边界键）能分配有效 seq、正确广播/listen/reply、持久化和重启恢复，不影响其他通道；非法键按现有验证规则拒绝，且没有污染全局对象属性。执行 `node test/agent-bus.mjs`、`npm run test:agent-bus`。

### R12：agent-bus 多 Host 命令包装生命周期（P2）

**定位与证据：** `lib/agent-bus/host.mjs:67–84、121–126` 只凭固定 marker 识别包装文件归属。使用两个 Host 模拟安装，第二个 shim 指向新 Host，旧 Host dispose 后删除了仍在使用的 shim（`pointsToB:true, shimExistsWhileBActive:false`）。

**整改要求：**

- 明确 shim 是共享安装资源还是每 activation 的资源。如果多个 Host 使用共享路径，采用可靠的跨进程所有权协议（唯一 activation id、锁、有效使用者登记/引用计数及异常退出恢复）；如果引入单一拥有者策略，须定义接任规则并确认路径行为。
- 固定 marker 只能证明文件可能属于本工具，不能证明旧 Host 有权删除当前文件。删除/替换前校验当前所有权及内容，并保留用户或其他工具创建的同名文件。PATH 的添加/移除保持各自进程的所有权，不能破坏用户原有 PATH。
- 明确崩溃后残留所有权与失效资源的恢复方式，避免 PID 复用导致误删。禁止自动删除不在受管目录内的文件。生命周期结束无需保留正在运行的旧 Host 状态对象。

**验收：** 两个独立 Host A/B 同时使用，A 停止不能移除 B 正在使用的命令；B 完成后按策略清理；反向停止顺序、重复 dispose、异常写入/退出恢复、非本插件同名 shim、PATH 预存项和 POSIX/Windows 包装引号处理测试。运行 `node test/agent-bus-host.mjs` 与 `npm run test:agent-bus`。

### R13：Token 未归因尝试统计遵守时间窗口（P2）

**定位：** `plugins/token-usage/routes.js:59–63、131、280` 的 `unattributedAttempts` 汇总所有缓存 session；`client.js:1169、1247` 却与今日/选定范围数据一起呈现。于是历史失败可能显示成当前窗口的失败，与窗口内 `unattributed.requests` 等统计口径不一致。静态确认，需构造确定性跨日 fixture 再复现。

**整改要求：**

- 在聚合模型中明确 `unattributedAttempts` 是何种尝试、在什么时点计数、归属何日，重试/取消如何去重，不能凭数值推断不存在的事件日期。
- 推荐让今日及任意 7/30/90/180/365 天窗口都能准确筛选未归因尝试；若现有持久状态仅有会话标量，增加按日桶计数并同步投影状态版本、缓存版本与字段校验。旧标量无法按日还原时，全量重扫可靠 durable 事件；不能把全部旧标量归到当天。无法重扫则明确不可用/待重建。
- 需要全局诊断计数时，另设明确命名与 UI 标签，不与窗口统计混用。保持现有 token 总量（含 cacheWrite）、失败重试归因、未知模型不进入排行、映射指纹、partial/failed 扫描状态与 SSE revision 不变量。

**验收：** 构造今天、昨天、窗口边界、窗口之外的正常及未归因失败/重试事件；验证 today、sources/daily 与其他窗口端点的计数守恒和差异；旧缓存迁移不造假、重扫/失败时明确状态，live projection feed 只增加一次正确日期的贡献。关注 fork/继承前缀、surface replace、时区和缓存重载。运行 `node plugins/token-usage/test/scan.mjs`、`test/state.mjs`、`test/routing.mjs`、`test/host.mjs`、`test/client.mjs`、`node test/cache.mjs`，及真实 parity（环境可用时）。

### R14：Token UI 跨午夜刷新（P2）

**定位：** `plugins/token-usage/client.js:659–688、1433–1495` 主要在初始加载、SSE、turn/end 和 visibility 变化时刷新；Host ticker 不保证发布日界事件。持续显示且没有新活动时可能在跨午夜后保留昨日“今日”用量。需先用可控时钟/Client 测试复现。

**目标行为：** 不需要新模型活动、切换标签或重新打开面板就能在日期窗口变化后更新统计；Host 时间口径、前端显示与统计聚合一致。支持本地日期、时区/DST 变化；不能仅用固定 24 小时定时器计算所有日界，也避免增加每秒高频全量扫描。

**实现方向：** 可由 Host 提供低成本日界/窗口状态通知，或 Client 依据官方日期口径安排下一次刷新，并在恢复可见/连接重建时补偿。日界只改变展示窗口时不应无故改动成功聚合 revision/updatedAt 或触发全量重建；确保 timers/SSE 在卸载时正常清理。与 R15 共用受控时钟。

**验收：** 假时钟跨午夜、标签始终可见无事件、后台恢复、多个时间窗口、DST/时区边界以及卸载时定时器清理。断言日期与统计结果更新，且不产生重复刷新风暴。

## 7. 批次 D：产品语义与 DSH 新版兼容性

### R16：纠正会话导出语义（P2，需先决策）

**证据：** `plugins/session-export/index.js:63–79` 使用 `sessionQuery.readSurface` 筛选聊天导出。仓库 `vendor/` 内 DSH `packages/session-query/session-query/src/index.ts:323–336` 说明该接口为当前 model surface；`apps/web/tests/seeded-history.e2e.ts:402–404` 明确测试压缩只改变模型侧 surface，原问题和结果仍可在聊天 UI 中看见。本包 route 测试却把被压缩的会话正文排除。`开发文档/功能总览.md` §2.9.1 又明确写了按 surface 过滤，说明这是契约/产品语义问题，而非仅一行代码 bug。

**主控先选择：**

| 方案 | 行为 |
| --- | --- |
| S1（推荐） | 将现在的“导出会话正文”定义为用户在 UI 可见的聊天历史。修正功能总览及数据源，包含用户仍可浏览的被上下文压缩正文，但仍严格过滤非公开数据。 |
| S2 | 保持当前模型上下文过滤口径，但重命名/明确提示该功能不是完整聊天历史，避免用户误以为得到全量聊天正文。 |
| S3 | 将可见聊天历史与当前模型上下文作为两个独立的可选导出入口；属新增功能，需单独批准 UI、权限、数据范围和导出格式。 |

若未进一步指定，建议按 S1 提交主控确认；不能仅因为 `readSurface` 被发现有语义问题就用 raw durable log 无差别导出全部事件。

**无论选择哪一方案，以下约束不变：** 保留 direct user/assistant 的允许正文、状态行及约定的改动列表，排除 reasoning、system/developer 注入、模型请求头、工具调用参数/内部结果、凭据、被 UI 隐藏或替换的内容和未授权来源；继承/旁支范围只能按已确认需求与实际 UI 数据源处理，不扩大导出范围。Markdown 和 Canvas 长图须使用同一结构化模型，并保留既有剪贴板、报错与生命周期功能。

**实施与测试：** 核对真实 DSH 版本下 UI history projection/会话读取接口的含义，建立 compaction 前后、UI replace/shadow、旁支/继承、失败回合、正常正文与私有事件区分的 fixture；使用用户可见 UI 与相同会话的导出做黑盒对照（真实环境可用时），确保没有遗漏或意外泄漏。运行 `npm run test:session-export`，并核对 `session-summary` 的交接摘要口径，二者不应无条件共用不同语义的数据筛选。

### R17：DSH 0.4.0-rc.2 真实接口兼容性（P1，尚未证实不兼容）

**前提：** 0.8.0 已发布且推荐 DSH 0.3.0-rc.4；本机 `dsh --version` 为 0.4.0-rc.2。审查中已尝试设置 DSH 运行时环境并运行 `verify:profile`、`verify:runtime`、`verify:browser`、`verify:parity`；全部在新版 pnpm 安装本地插件创建 symlink 时被 Windows 沙箱拒绝（`ERR_PNPM_PACKAGE_MANAGER_SYMLINK_FAILED` / `EPERM`），临时 tarball 安装也未通过。未进入真实插件执行路径。

**验证路线：**

1. 在允许创建符号链接的**隔离** PowerShell/CI 环境执行，不尝试绕过当前沙箱，不修改正在运行的用户 profile。记录 DSH、Node、操作系统、安装方式、`DSH_INSTALL_DIR`/必要运行时配置的实际识别结果（不披露私有环境值或凭据）。
2. 从官方 DSH 安装环境或对应版本源码/升级指南核对 `shared/catalog.js` 与 `开发文档/升级检查表.md` 列出的所有敏感面。不能只比较包版本号；检查服务名、注入、方法参数与返回、事件结构、Client slots、隐私/权限语义及清理机制。
3. 特别核对：WebServer required auth、`PluginManager` 安装/更新/回滚、Agent 创建/恢复与 `tools.guard/setRoot/restrict`、`systemPrompt.section` replacement/retirement、session persistence/projections/query、readSurface 与 UI history、CLI approval/question 回答者、`sidebarRight`、独立 Client package loader、预设 composition。
4. 先建立可重复的隔离 profile 安装与真实 Host 启动。确认补丁仍组合 15 功能行与 3 预设，11 个独立 Client 包无装配失败，开关独立工作，Web 鉴权和回环端点按实际 API 语义验证。
5. 执行 browser 渲染和交互、真实 DSH token parity、必要的 lifecycle/重载/停用；验证关键失败关闭路径。模型调用仅在有测试凭据、明确需要且主控同意时进行；普通冒烟无需在线模型。
6. 新旧接口差异优先通过集中且可测试的适配层处理，不在全部插件中散布不透明的版本分支。对于权限敏感接口，不采用宽松的可选调用作为无证明降级。对于已淘汰接口，不擅自维持表面兼容而掩盖安全差异。
7. 若支持 0.3 和 0.4 两版本，分别执行测试并明确兼容/弃用策略。修改 `RECOMMENDED_DSH_VERSION`、市场 `recommendedDsh`、README、测试基线或契约之前，必须拿到真实验证结果并由主控批准；推荐版本仍是建议值，是否引入硬限制需单独决策。

**验收门禁：** `npm run verify:profile`、`npm run verify:runtime`、`npm run verify:browser`、`npm run verify:parity`（或协议对应的 `npm run test:parity`），以及安装后开启/关闭关键 Loader 行、检查 Host/Client 资源均正确清理。若因环境权限、DSH 缺失或工具脚本 SKIP 阻塞，必须记录原因、未验证范围与后续重跑要求，不得写“通过”。

## 8. 批次 E：治理、测试体系、版本与发布门禁

### R18：维护规则与文档/发布脚本纠偏

1. **AGENTS 第 4 条已过时。** 0.7.0 起是独立 Client 包，当前根 `package.json` 无 `build:client`，根 `client.js` 已移除。应将规则修改为：修改 Client 模块必须改相应 `plugins/<dir>/client.js` 与需要的独立包声明/测试，运行其定向测试、`node test/client-packages.mjs` 和真实 browser/runtime 验证；不得重新引入根合并 Client。保留其他协作规则。
2. **版本锁文件同步缺口。** `scripts/sync-versions.mjs` 当前仅同步子包 `package.json`，`test/versions.mjs` 未检查 `package-lock.json` 根 `version` 及 `packages[''].version`。现有值都为 0.8.0，但以后升版会漏检。修正同步/验证脚本并增加不匹配失败测试；不盲目重生成依赖版本或改变 lock 解析内容。
3. **撤回版本发布校验缺口。** `scripts/verify-release.mjs:66–67` 检查提交内包版本但没有包名验证；`test/versions.mjs` 主要遍历 active `versions`。统一验证 active、yanked 的互斥性、来源 URL、完整 SHA、commit 存在与可达、tag 指向、commit 内包名和版本，继续要求撤回理由。区分工作树尚未发布的新版本和正式发布后门禁，不要求开发中版本提前写市场索引。
4. **测试基线历史状态。** `开发文档/测试基线.md` 中“当前保留 3 条 DATA-01”及“当前实测（0.7.1）”等表述需改为历史记录。0.8.0 当前正式架构基线 `architecture/baseline.json` 为 `[]`，审查时严格审计 0 错误/警告/waived。历史记录不删除，但明确日期/版本。
5. 根目录发现被 Git 忽略的旧 `local-ck-plugin-suite-0.5.0.tgz`，不影响当前 0.8.0 包/市场。在主控确认它不再需要后再人工清理，实施 Agent 不自动删除。
6. 本次新增路由、事件、持久化字段/文件、Client 包声明、服务调用、权限边界均检查架构契约、shared catalog、模块结构、功能总览、升级检查表、README 和 CHANGELOG。改变契约版本必须是有设计理由、文档与审计同步的决定；静态审计条目不能通过扩大豁免掩盖缺陷。

### R19：把系统不变量变成自动化门禁

**关键问题：** 审查时 `audit:strict` 报 `0 errors, 0 warnings, 0 waived`，但权限 fail-open、审批归属、并发写丢数据等依然存在。这说明现有静态审计与大量 mock 测试对于结构正确有价值，却不是运行时安全证明。

**建议测试分层：**

| 层级 | 关注点 | 必须覆盖 |
| --- | --- | --- |
| 单元测试 | 纯逻辑、输入校验、格式、日期口径 | 确定性时钟、各边界逻辑、有效与无效状态 |
| 状态机测试 | 租约、更新、远程 inbox/恢复 | 每一步的不变量、竞态顺序、取消、重启、幂等 |
| 故障注入 | 权限缺失/抛错、锁失效、损坏文件、I/O 失败 | 失败关闭、清理、原数据保留、明确诊断 |
| 多实例/进程 | 真实跨进程并发及生命周期 | 同文件多进程修改、shim 共用、记忆快照 |
| 结构/契约审计 | DSH touchpoints、包、Loader 行和版本 | 保留现有架构审计，补充可执行且有意义的约束 |
| 真实集成 | DSH Host、独立 Client、鉴权、Chrome UI、parity | 验证实际 API 形状、实际激活/卸载、真实事件口径 |

**具体原则：**

- 针对本次已复现问题先写负例测试，使修复前确实失败、修复后通过；测试应断言禁止发生的副作用（例如 `prompt` 从未调用、`updateBundle` 只调用一次、成功写的记录都在），不仅检查错误码。
- 对重要状态机至少增加一组确定性事件排列测试；可选用可复现随机 seed 进行属性测试，失败时输出可复现序列，不引入无边界时间/线程测试。
- 测试所有异步资源释放，避免单元测试通过却留下定时器、文件锁、子进程或临时 profile。临时数据、mock 网络和测试凭据与真实用户资源严格隔离。
- `npm test` 当前是短路的串联脚本；保留完整门禁，必要时兼顾可独立定位每项失败的测试入口/机器可读汇总。任何被后续手工单独补跑的测试都需准确记录，不能把部分通过当成完整命令通过。
- 将 CI 改为至少 Windows 与 Linux 的合理矩阵，Node 版本按实际项目基线设置。资源或平台特定的测试应明确受支持平台与理由；不能用无条件 SKIP 作为成功。真实 DSH 集成使用可用版本环境单独执行，不要求无运行环境的普通 CI 假装通过。
- 版本 T/M 发布后门禁与日常 PR/开发门禁区分。发布检查脚本的失败若是某版本尚未正式发布，按规定流程处理，不通过伪造 `market/index.json` 来使开发阶段 gate 变绿。

## 9. 全局设计约束与变更审查清单

每个实现任务结束，逐项确认：

- [ ] 解决的是具体失败路径及根因，同时正常路径仍符合功能基线；无未经批准的新功能、开关或默认行为。
- [ ] 权限/身份/租约/数据损坏等敏感状态无法确认时不会继续执行高权限操作、注入私密内容、删除或覆盖数据；错误可观察且不泄漏秘密。
- [ ] 并发操作有定义的所有权与事务边界；禁止将“单个 JS 实例内串行”等价为“跨 Host/进程安全”。
- [ ] 重启、热重载、卸载、插件关闭、异常中断后没有半安装状态、重复订阅、遗留 timer/子进程/锁或不正确的持久状态。
- [ ] 文件格式、目录范围、迁移、备份和已有数据兼容性已经验证；如确需升格式版本，明确旧版读取/迁移、失败恢复和回滚。
- [ ] Host/Client 对状态、错误、数据口径、鉴权、字段名和渲染的理解一致；没有仅改一端、另一端还把旧字段当真。
- [ ] 核对 `architecture/contract.mjs`、`shared/catalog.js`、升级检查表、模块/功能基线、README、测试基线、CHANGELOG；实际变更的契约版本有理由。
- [ ] 新负例测试在修复前失败，修复后通过；覆盖同类相邻路径，测试不读取或修改真实用户数据。
- [ ] 解释任何尚未实现、未验证、有取舍或需要主控决策的事项；不把审计绿色等价为生产安全。

## 10. 最终集成门禁和发布原则

主控按批次及最终候选树执行下列门禁。实测结果与退出码记录进 `开发文档/测试基线.md`。各实现 Agent 自行执行相应定向测试，避免无需理由的重复整套 DSH 真实环境启动。

### 10.1 常规必过门禁

```powershell
git status --short --branch
git diff --check
npm test
npm run audit:strict
node test/client-packages.mjs
node test/versions.mjs
npm run skills:check
npm run verify:pack
npm audit --json
```

说明：上列命令应在仓库根目录运行。`npm test` 包含大量定向测试，另列其中一部分用于证明关键门禁被显式检查。依赖审计只能评价已知依赖漏洞，不保证业务逻辑安全。升级根版本后先 `npm run version:sync`，然后重复版本测试和受影响门禁。新增脚本若改变命令名，应由主控同步本文/基线的当前执行指令。

### 10.2 环境可用后的 DSH 真实门禁

```powershell
dsh --version
npm run verify:profile
npm run verify:runtime
npm run verify:browser
npm run verify:parity
```

隔离 profile 和真实 DSH 的安装/运行要求见 R17。必须检查退出码、结果内容及真实探针是否实际执行；`SKIP`、`UNVERIFIED`、安装权限失败、未进入所需接口均不是 PASS。对于真实环境确实无法获得的验证，明确记录外部阻塞、责任人与重跑条件，不能给新兼容版本贴“已验证”标签。

### 10.3 当前已发布版本与发布后校验

```powershell
npm run verify:release
```

在 0.8.0 已发布基线时应通过。在新版本代码候选 T 还没有提交/tag、市场仍指向上一正式版时，不应为了绿色测试提前篡改 market。正式发布必须经主控明确授权：

1. 根包和全部子包/锁文件版本、功能文档、变更、实现与测试进入发布提交 T；完整 gate 通过。
2. `vX.Y.Z` tag 指向 T。
3. 只有后续发布元数据提交 M 更新 `market/index.json`（包括 active/yanked 及 T 的完整 40 位 SHA），M 不打相同发布 tag。
4. 在 M 上运行 `npm run verify:release` 验证索引版本、包名、提交 SHA、tag 和可达性；确认远端推送状态（由主控执行）。

**任何实现智能体均不得自行 commit、push、打 tag、发布、撤回市场版本或更新用户安装。**

## 11. 待主控拍板的设计决策

下列决策须在对应模块实施前确认；本文给出建议，避免执行 Agent 任意猜测。

| 决策 | 推荐选项 | 影响 |
| --- | --- | --- |
| D-R01 安全降级 | 必要隔离机制未能证明有效就停止 remote-relay；不使用不安全 fallback | 可能使特定 DSH 版本的远程中转不可用，但不会突破约定权限 |
| D-R04 离线历史回滚 | 无当前可信索引验证时不默认推荐；保留历史仅做诊断/经确认恢复 | 防撤回版本重新安装；离线恢复流程需明示 |
| D-R08 多 Host 记忆 | 新组装不继续注入已删除/不可验证旧内容；接口不足时使用安全的单权威降级 | 可能要求新同步机制或限制部分多 Host 注入能力 |
| D-R09 技能覆盖损坏 | 受影响技能 fail-closed，展示诊断且不覆盖文件 | 可能临时禁用仓库技能，保护用户的原禁用选择 |
| D-R16 导出 | S1：可见聊天历史；如需模型上下文另行批准功能 | 会改变压缩后导出内容；需同步功能基线与测试 |
| D-R17 DSH 支持 | 真实验证后再决定支持 0.3/0.4 双版本或更新推荐基线 | 影响兼容适配层、预设及发布说明 |
| D-VERSION | 先最小安全热修，随后架构兼容维护；主控根据实现范围确定版本号 | 不由实现 Agent 自动决定升版/发布 |

## 12. 实施智能体交付格式

每个 Agent 完成其分配 ID 后提交以下报告。若未达到验收要求，使用“未完成/阻塞”而不是“已完成”。附上关键 diff 的文件、函数、行为和真实测试结果，不必抄整份代码。

```text
任务 ID：
执行前 HEAD/工作树状态：
修改文件：
功能基线与行为变化：
复现原因与采用的修复机制：
新增/保留的不变量和失败路径测试：
测试命令、退出码与结果：
版本、契约、数据格式及迁移变化：
真实 DSH 验证状态：已执行通过 / 失败 / 未验证（原因）
实现之外发现的新问题：
仍需决策与已知限制：
提交/推送/发布：未执行
```

只读审查 Agent 的报告还需明确：需求覆盖、Host/Client 语义、定向测试是否真正覆盖原缺陷、是否改变既有契约或安全边界、并发与 lifecycle 失败路径、未验证范围。发布检查 Agent 负责最终状态、版本计数、市场元数据、完整测试、审计/打包影子检查；不得替主控发布。

## 13. 审查基线记录（用于回归对照）

| 审查项目 | 2026-12-30 的实际结果 |
| --- | --- |
| 工作树、远端 | 审查时干净，`main` 与实时 `origin/main` 一致 |
| `npm test` | 失败；59 项中前 19 项通过，第 20 项 token-usage Host 固定日期测试失败；后 39 项另行执行全部通过 |
| Token Host 受控日期 | 使用临时时钟映射到 2026-12-19 后通过；不改变仓库文件 |
| `npm run audit:strict` | ARCH 0 errors、0 warnings、0 waived，contract v33 |
| `node test/versions.mjs` | 根与 15 子包版本均为 0.8.0；市场发布版本/commit 校验通过 |
| `npm run verify:pack` | 615 个文件；实际隔离 npm pack 亦成功 |
| `npm run verify:release` | 通过，市场 active 0.7.1、0.8.0 的提交与 tag 一致 |
| `npm audit --json` | 0 个已知漏洞；`npm ls --all` 依赖树正常 |
| `git diff --check` | 通过 |
| 真实 DSH `verify:profile/runtime/browser/parity` | 安装阶段 Windows symlink 沙箱权限失败，未验证真实运行接口 |
| 故障复现 | 远程中转安全安装失败、终端旧租约审批、终端等待者滞留、撤回版本回滚、重复 updateBundle、双存储实例丢数据、跨 Host 记忆旧注入、特殊通道键丢消息、双 Host shim 被旧 owner 删除 |

### 最终完成标准

只有当本次批准范围内所有 P0/P1 问题满足对应负例、正常路径与集成门禁，数据/权限/状态机约束有明确可执行的验证，P2 问题完成或经过主控明确延期，且兼容性未验证事项得到如实记录，才能宣布本轮整改完成。是否正式发布由主控根据最终证据另行决定。
