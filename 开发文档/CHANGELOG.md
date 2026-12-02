# 变更记录

## 上下文洞察（未发布，版本号维持 0.1.0）

把 `opening-injections` 从「开局注入」扩展为会话级上下文面板。

- 新增 `context.js`：按步骤折叠 `request/header`、`request/context`、`assistant/message.usage`、`agent/inbox/spliced`、`tool/call`、`tool/result`、`compaction/*`，输出系统提示词、工具 schema、历史消息、工具结果、注入、压缩摘要和附件的分类权重。
- 实际 prompt token 取 `inputTokens + cacheReadTokens + cacheWriteTokens`，缺失时用 `totalTokens - outputTokens`；分类权重按实际值归一化，差值记入「未归因」，缺 usage 时标「估算」。
- 新增 `GET /dsh-opening-injections/context?session=...&view=summary|step&seq=...`；`/inspect` 保持向后兼容。摘要上限 200 步，单步明细上限 120 条，预览 500 字符。
- Client 改为「概览 / 时间线 / 明细」三标签：概览保留开局注入并加上下文统计；时间线是堆叠柱与压缩/模型标记；明细按步骤展开分类与条目。
- 契约升到 v11，本条即 `架构契约` v11 的变更记录；`shared/catalog.js` 增加 `request/context`、`tool/call`、`tool/result`、`agent/inbox/spliced`、`compaction/*`、`model/selection` 与对应字段；升级检查表、README、模块结构同步。
- 新增 `plugins/opening-injections/test/context.mjs` 与 `npm run test:context`。

## 删除 7 个功能（未发布，版本号维持 0.1.0）

按需求移除 `local-cli-bridge`、`ollama-local`、`session-subagent-models`、`model-atlas`、`svg-figure`、`reasoning-effort`、`prompt-enhancer` 七个子包。

- 功能数 16→9，可切换 15→8，Client 模块 13→9。根 `index.js` 删除 7 个 import、`FEATURE_MODULES` 条目和默认值；`cordis.patch.yml` 从 16 个 flag 减到 9 个，并删除 `ollama:` provider 配置整块。
- `ck-control` 面板删除「全局子代理模型路由」区块、模型列表状态、相关中英文案与 CSS；`shared/modules.js`、`shared/catalog.js` 的 TOUCHPOINTS / SLOTS / EVENT_TYPES / SERVICE_METHODS、`architecture/contract.mjs` 的 FEATURES / SUBPACKAGES / LEGACY_PACKAGE_NAMES 同步收缩。
- 合并 Client 用剩余 9 个模块重新生成；合并 factory 的 inject 去掉 `commandUi`、`sessions`、`uiWorkspace`，`dsh.client.inject` 去掉 `@deepseek-ai/dsh-client-ui-commands` 与 `@deepseek-ai/dsh-client-ui-tool`。
- 测试删除 `test/bridge-guard.mjs`、`test/subagent-gate.mjs` 与 7 个已删子包内的测试；smoke、control-api、lifecycle、credentials、ck-control 提醒测试按新清单调整。审计删除 patch 的 ollama 断言；`architecture/baseline.json` 从 15 条降到 11 条。
- 架构契约升到 v10，本条即 `架构契约` v10 的变更记录；README、docs/DETAIL、locale、market 索引与开发文档的计数和敏感面同步。
- 仓库清理：删除 `备份/`、`.tmp/`、历史调研与迁移文档，以及各子包遗留的 `cordis.patch.yml`；合并 Client 生成器迁到 `scripts/merge-clients.mjs`（`npm run build:client`）。
