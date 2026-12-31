# 技术细节

`docs/` 存放面向实现和维护的补充说明。仓库级开发流程、版本门禁和功能基线在 [开发文档](../开发文档/README.md)，用户安装与使用说明在 [README.md](../README.md)。

## 当前文档

- [DETAIL.md](DETAIL.md) / [DETAIL.zh.md](DETAIL.zh.md) 是插件详情页的单张功能示例图（分别用于英文与中文 locale），与 [preview.svg](preview.svg) 放在一起；功能与使用说明在 `locale/*.json` 的 `meta.description` 和根 README 中。
- [REAL-HOST-CI.md](REAL-HOST-CI.md) 说明真实 DSH 自托管 Runner 的变量配置与定时门禁。
- DSH 安装目录中的 `docs/upgrade-guide/` 属于宿主 DSH 文档，不属于本仓库。升级时按 [开发文档/升级检查表.md](../开发文档/升级检查表.md) 指定的版本段核对。

新增技术说明时，优先放在本目录，并在这里登记入口。功能行为仍需同步到 [开发文档/功能总览.md](../开发文档/功能总览.md)。
