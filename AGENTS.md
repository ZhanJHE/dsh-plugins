# AI 协同开发约定

本仓库采用主控智能体与实现智能体协同工作。所有智能体先读取本文档，再读取与任务相关的功能基线和架构契约。

## 文档入口

- 用户与安装入口：[README.md](README.md)
- 开发文档索引：[开发文档/README.md](开发文档/README.md)
- 技术细节索引：[docs/README.md](docs/README.md)
- 功能唯一基线：[开发文档/功能总览.md](开发文档/功能总览.md)
- 架构契约：`architecture/contract.mjs`
- 变更记录：[开发文档/CHANGELOG.md](开发文档/CHANGELOG.md)

## 角色边界

主控智能体负责确认事实、拆分任务、确定版本与契约影响、审阅 diff、运行最终门禁和决定是否发布。

Luna 实现智能体负责实际代码、测试、文档和生成文件的编辑。任务完成后必须报告修改文件、行为摘要、测试命令、测试结果和未决问题。

只读审查智能体负责检查需求覆盖、Host 与 Client 一致性、契约与文档漂移、版本计数和失败路径。它不修改工作区。

发布检查智能体负责检查分支、远端、版本、市场索引、完整测试、审计和打包结果。提交、推送、打 tag 或发布必须由主控智能体明确执行。

## 工作规则

1. 开始前运行 `git status --short --branch`，读取已有 diff。不得覆盖用户未提交的改动。
2. 需求先写入或更新 [开发文档/功能总览.md](开发文档/功能总览.md)，再修改代码。
3. 新功能、配置开关、事件、服务、路由、持久化文件或敏感 DSH 接口必须同步检查 `architecture/contract.mjs`、`shared/catalog.js`、升级检查表和 CHANGELOG。
4. 修改 Client 模块必须改相应 `plugins/<dir>/client.js` 与需要的独立包声明/测试，运行该子包定向测试、`node test/client-packages.mjs` 和真实 browser/runtime 验证；不得重新引入根合并 `client.js` 或旧 `build:client` 流程。
5. 根包或子包升版后运行 `npm run version:sync` 和 `node test/versions.mjs`；同步脚本同时对齐 `package-lock.json` 的根 `version` 与 `packages[""].version`，不重生成依赖解析。
6. 默认不执行 `git commit`、`git push`、打 tag 或发布。只有主控智能体得到明确授权后才执行。
7. 代码任务结束至少运行相关定向测试、`git diff --check` 和 `npm test`。测试失败时先修复可恢复问题，再重新运行。
8. 不要把市场索引的工作树基线 commit 当作正式发布 commit。发布时先在包含全部代码、文档与版本号的发布提交 T 上打 tag；再用只更新发布元数据的后续提交把 `market/index.json` 的 `source.commit` 写为 T 的完整 40 位 SHA。索引 commit 与 tag 指向 T，后续提交不打 tag。

## 任务报告格式

```text
改动文件：
行为变化：
测试命令与结果：
版本与契约变化：
仍需决策：
```
