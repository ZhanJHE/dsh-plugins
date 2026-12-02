# 变更记录

## 删除 7 个功能（未发布，版本号维持 0.1.0）

按需求移除 `local-cli-bridge`、`ollama-local`、`session-subagent-models`、`model-atlas`、`svg-figure`、`reasoning-effort`、`prompt-enhancer` 七个子包。

- 功能数 16→9，可切换 15→8，Client 模块 13→9。根 `index.js` 删除 7 个 import、`FEATURE_MODULES` 条目和默认值；`cordis.patch.yml` 从 16 个 flag 减到 9 个，并删除 `ollama:` provider 配置整块。
- `ck-control` 面板删除「全局子代理模型路由」区块、模型列表状态、相关中英文案与 CSS；`shared/modules.js`、`shared/catalog.js` 的 TOUCHPOINTS / SLOTS / EVENT_TYPES / SERVICE_METHODS、`architecture/contract.mjs` 的 FEATURES / SUBPACKAGES / LEGACY_PACKAGE_NAMES 同步收缩。
- 合并 Client 用剩余 9 个模块重新生成；合并 factory 的 inject 去掉 `commandUi`、`sessions`、`uiWorkspace`，`dsh.client.inject` 去掉 `@deepseek-ai/dsh-client-ui-commands` 与 `@deepseek-ai/dsh-client-ui-tool`。
- 测试删除 `test/bridge-guard.mjs`、`test/subagent-gate.mjs` 与 7 个已删子包内的测试；smoke、control-api、lifecycle、credentials、ck-control 提醒测试按新清单调整。审计删除 patch 的 ollama 断言；`architecture/baseline.json` 从 15 条降到 11 条。
- 架构契约升到 v10，本条即 `架构契约` v10 的变更记录；README、docs/DETAIL、locale、market 索引与开发文档的计数和敏感面同步。
- 仓库清理：删除 `备份/`、`.tmp/`、历史调研与迁移文档，以及各子包遗留的 `cordis.patch.yml`；合并 Client 生成器迁到 `scripts/merge-clients.mjs`（`npm run build:client`）。
