# @local/dsh-svg-figure

SVG 图卡片。模型调用 `svg_figure`，对话里出现一张图，右上角可以在「图形 / 源码」之间切换，另外可以复制源码、下载 .svg。

## 工具参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `svg` | 二选一 | 完整 SVG 源码，需含 `<svg` 根元素 |
| `path` | 二选一 | 工作区内的 `.svg` 路径，相对工作区根 |
| `title` | 否 | 卡片标题 |

一次调用渲染一张图。单张上限 1 MB。

## 行为

- 源码模式下把 SVG 归档到工作区 `.figures/fig-<时间戳>-<随机>.svg`，便于下载和在侧栏打开。
- 卡片从会话日志的调用参数重建，刷新页面、重开会话后仍然是图。
- 图形与源码的选择存在浏览器本地，每张图各记各的。
- 渲染前剥掉 `<script>`、`<foreignObject>`、`on*` 事件和外部 `href`，再以 `data:` URI 塞进 `<img>`；`<img>` 本身不执行脚本。`<use>` / `<symbol>` / `<a>` 保留片段引用；`<style>` 保留但过滤 `@import`、外部 `url()`、`javascript:` / `data:` 与 `expression()`。
- 失败时工具抛带稳定 code 的错误（`SVG_TOO_LARGE`、`PATH_OUTSIDE_WORKSPACE`、`SVG_REJECTED`、`SVG_NOT_FOUND`、`ARGS_CONFLICT`、`SVG_ARCHIVE_FAILED`），卡片显示对应的中英文原因。
- 插件向系统提示词注入一小节，说明什么时候该调这个工具，所有会话生效。

## 已知限制

- 工具结果只返回 `{ path, archived, bytes }` 结构化确认，模型可见文本只有一行短回执；SVG 正文不进入工具结果。
- `path` 模式下，卡片需要的源码以不超过 64 KB 的预览放在 `tool/result.meta`；超过 64 KB 只显示归档路径，不内联渲染。源码模式没有这个成本：卡片直接读调用参数。
- 大小上限按 UTF-8 字节计（源码 1 MB），不是按字符数；中文 SVG 不会因为按字符计数而超限。
- 卡片只在工具结果阶段出现；生成中显示一行「正在生成图…」。

## 启用与安装

本子包是「ZhanJH的插件包」根 bundle 的一部分，不要单独安装本目录。
在左侧栏控制面板打开「ZhanJH的插件包」，找到「SVG 图卡片」开关启用；或在根 `cordis.patch.yml` 中删掉 `svg-figure` 行的 `disabled: true`。

面板与根 patch 的具体操作见仓库根目录 README；本目录的 `cordis.patch.yml` 只是迁移前的历史参考，不作为独立 bundle 安装。