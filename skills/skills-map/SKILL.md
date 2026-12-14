---
user-invocable: false
disable-model-invocation: true
name: skills-map
description: "【总览】仓库技能与 DSH 内置技能的 9 个分组索引：按用途找到对应技能，含组内成员、内置技能说明与叶子技能池入口。"
---

# Skills 总览

DSH 的技能目录是平铺的，没有原生分组容器。本包自带 31 个技能（30 个目录技能加 1 个扁平文件 `semantic-scholar.md`，含本索引），由 `skill-pack` 子包以 `bundled` 来源注册，`description` 前面已加 `【组名】`，Skills 管理界面和 `/` 菜单里按描述就能区分。另有 DSH 安装包提供的内置技能，仓库里没有文件，不能改描述，在下面用「内置」标出；当前 DSH 0.3.0-rc.2 中为 `office`、`dsh-doc`、`dsh-upgrade-plugin`、`diagnose-windows-sandbox-acl`。内置技能随 DSH 版本变化，不计入仓库技能数。

不确定用哪个技能时，先按本文件找组，再加载组内技能。需要具体叶子技能时，先加载对应的 `*-skills` 汇总技能，里面用相对路径链接到本仓库 `skills/pool` 的 329 个叶子技能。

## 1. 文献发现与获取

| 技能 | 用途 |
|---|---|
| `discovery-skills` | 找新论文、追踪引用、文献警报与推荐 |
| `search-skills` | 31 个数据库检索技能，含查询语法与 API |
| `fulltext-skills` | 合法获取 PDF、批量下载、开放获取与文本挖掘 |
| `scraping-skills` | 网页与数据集采集，含限速与数据质量 |
| `research-api-cli` | 本地 CLI，34 个学术数据库工具 |
| `semantic-scholar` | Semantic Scholar 论文/作者/引用查询（扁平文件） |

## 2. 引用与元数据

| 技能 | 用途 |
|---|---|
| `citation-skills` | 参考文献管理、BibTeX、APA/IEEE 等引用样式 |
| `metadata-skills` | DOI 解析、引用指标、作者消歧、文献计量 |
| `paper-review-skills` | 审稿、论文比较与质量评估 |

## 3. 学术写作与排版

| 技能 | 用途 |
|---|---|
| `composition-skills` | 论文各章节写作、论证组织、学术英文 |
| `latex-skills` | LaTeX 排版、数学公式、Beamer、模板 |
| `polish-skills` | 润色、学术语气、校对与翻译 |
| `templates-skills` | arXiv、会议、学位论文与海报模板 |

## 4. 文档解析与办公

| 技能 | 用途 |
|---|---|
| `document-skills` | PDF 抽文本、参考文献解析、文档问答 |
| `ocr-translate-skills` | OCR、公式识别、学术翻译 |
| `office` | Office 文件总入口（内置） |

## 5. 数据与可视化

| 技能 | 用途 |
|---|---|
| `dataviz-skills` | 图表与出版级图形，按工具给代码模板 |
| `diagram-skills` | 流程图、架构图、Mermaid/Excalidraw/TikZ |
| `wrangling-skills` | 数据清洗、格式转换、缺失值与重塑 |

## 6. 统计与计量

| 技能 | 用途 |
|---|---|
| `statistics-skills` | 统计检验、贝叶斯、假设检验与抽样 |
| `econometrics-skills` | 因果推断、回归、处理效应、面板数据 |
| `math-skills` | 数学证明、数值方法、线性代数 |

## 7. AI 与计算机科学

| 技能 | 用途 |
|---|---|
| `ai-ml-skills` | 机器学习实验、训练、深度学习、NLP、CV |
| `cs-skills` | 算法、系统、软件工程与安全论文方法 |
| `knowledge-graph-skills` | 知识图谱、本体设计、图遍历与可视化 |
| `automation-skills` | 实验自动化、结果追踪与可复现流水线 |

## 8. 科研流程与资助

| 技能 | 用途 |
|---|---|
| `deep-research-skills` | 系统综述、多源综合与证据分级 |
| `methodology-skills` | 研究设计、方法选择与混合研究方法 |
| `funding-skills` | 基金申请、资助检索、预算与数据存储 |

## 9. 运行环境与 DSH

| 技能 | 用途 |
|---|---|
| `code-exec-skills` | 代码运行、Jupyter/Colab 与沙箱执行 |
| `dsh-doc` | DSH 自身功能、插件、MCP、预设的文档（内置） |
| `dsh-upgrade-plugin` | DSH 升级后插件兼容性排查与修复指引（内置） |
| `diagnose-windows-sandbox-acl` | Windows DSH 沙箱 ACL 异常诊断（内置） |

## 维护约定

- 新增技能时在仓库 `skills/` 下建 `<name>/SKILL.md`，`description` 开头加 `【组名】`，并更新本文件对应分组。
- 组名沿用上面 9 个，避免同一用途出现多个叫法。
- 改完跑 `npm run skills:check`，它会校验 frontmatter、名字唯一性和叶子池链接。
- 内置技能改不了描述，只能在总览里维护。
