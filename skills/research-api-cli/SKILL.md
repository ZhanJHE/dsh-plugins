---
user-invocable: false
disable-model-invocation: true
name: research-api-cli
description: "【文献发现与获取】本地 CLI：34 个学术数据库工具，覆盖 CrossRef、OpenAlex、arXiv、PubMed、DBLP 等。"
whenToUse: "当用户要求检索论文或文献、找某个主题的近期/高引论文、查某篇论文的元数据或 DOI、追踪引用或被引、找免费全文 PDF、按会议或期刊查 CS 论文、查作者或机构档案、查数据集 DOI 时使用。"
---

# research-api-cli

本地 CLI，封装 34 个可直接调用的学术数据库工具。用来做真实的文献检索，而不是凭记忆回答。

## 位置与调用

```bash
cd "C:/Users/ZhanJH/Desktop/AgentWork/research-plugins-tools"
node cli.mjs list                                  # 列出全部 34 个工具及参数
node cli.mjs schema <tool>                         # 看某个工具的参数定义
node cli.mjs <tool> --query="xxx" --max_results=10 # 用 --key=value 传参
node cli.mjs <tool> '{"query":"xxx","limit":5}'    # 或用 JSON 传参
node cli.mjs schema <tool>                         # 同理，也可看单个工具的参数
```

输出是格式化 JSON 到 stdout；失败时非零退出并把原因打到 stderr。

## 常用工具

| 用途 | 工具 |
|:--|:--|
| 通用多学科检索 | `search_crossref`（1.5 亿+ DOI，支持期刊/年份/类型/按引用量排序）、`search_openalex`（2.5 亿+ 作品） |
| CS 会议与期刊 | `search_dblp`、`search_dblp_author`（覆盖 NeurIPS/ICML/ACL 等会议；有反爬虫挑战，见下）；`search_crossref`、`search_arxiv` |
| 预印本 | `search_arxiv`、`get_arxiv_paper`、`search_biorxiv`、`search_medrxiv`、`get_preprint_by_doi` |
| 生物医学 | `search_pubmed`、`get_article`、`search_europe_pmc`、`get_epmc_citations`、`get_epmc_references` |
| 引文追踪 | `get_citations_open`（被引）、`get_references_open`（参考文献）、`get_citation_count`（引用数） |
| 元数据 / DOI | `resolve_doi`、`resolve_datacite_doi`、`get_work`、`get_author_openalex` |
| 全文获取 | `find_oa_version`（Unpaywall，返回合法免费全文链接） |
| 作者 / 机构 | `search_orcid`、`get_orcid_works`、`search_ror` |
| 数据集与仓库 | `search_datacite`（含 Zenodo/Figshare/Dryad 的 DOI）、`search_osf_preprints` |
| 其他区域库 | `search_hal`（法国/欧洲）、`search_inspire`、`get_inspire_paper`（高能物理）、`search_doaj`（纯 OA 期刊）、`search_openaire` |

## 网络环境相关

这些工具的可用性取决于当前网络。2026-10 在**未开代理**的环境下实测：34 个中 29 个可用，5 个失败。失败原因分两类：

| 工具 | 未开代理时的症状 | 开代理后 |
|:--|:--|:--|
| `search_zenodo`、`get_zenodo_record` | zenodo.org **DNS 解析失败**（ENOENT） | 属网络层，应恢复 |
| `search_openaire` | api.openaire.eu 连接挂起，15s / 60s 均超时 | 属网络层，应恢复 |
| `search_dblp`、`search_dblp_author` | 连接被拒，或返回 HTTP 200 但正文是 Anubis 反爬虫挑战页 | **待复测**。Anubis 是服务端主动反爬（防 AI 爬虫），不只是网络层，开代理未必恢复；若仍被拦，CS 文献改用 `search_crossref`（可按期刊/ISSN 过滤）或 `search_arxiv` |

**开代理后跑一次全量复核**：

```bash
cd "C:/Users/ZhanJH/Desktop/AgentWork/research-plugins-tools" && node verify.mjs
```

网络是间歇性的：批量连续调用时个别源可能瞬时失败（实测 DataCite 出现过一次），单测即恢复，重试一次通常就好。

## 输出说明

成功响应是 JSON。多数工具会附带 `_source_health`（源名 + 延迟毫秒），**这是正常字段，成功时也带，不代表出错**。真正的错误长这样：

```json
{ "error": "dblp network error: fetch failed", "_source_health": { ... } }
```

## 典型用法

```bash
# 找某主题的论文（按引用量排序）
node cli.mjs search_openalex --query="retrieval augmented generation" --limit=10 --sort_by=cited_by_count

# 补全一篇论文的完整元数据
node cli.mjs resolve_doi --doi=10.1145/3292500.3330701

# 找合法的免费全文
node cli.mjs find_oa_version --doi=10.1038/nature12373

# 引文滚雪球：看谁引了它 / 它引了谁
node cli.mjs get_citations_open --doi=10.1145/3292500.3330701
node cli.mjs get_references_open --doi=10.1145/3292500.3330701

# 按年份和类型缩小范围
node cli.mjs search_crossref --query="graph neural network" --from_year=2023 --until_year=2026 --sort=is-referenced-by-count

# 查作者的 ORCID 作品列表
node cli.mjs get_orcid_works --orcid=0000-0002-1825-0097
```

## 维护

- 工具源码是 `@wentorai/research-plugins` 的 vendored 副本，位于 `src/`，与上游唯一差别是把 `"./util.js"` 说明符改成 `"./util.ts"`（Node 原生类型擦除需要）。
- 从上游重新同步：

  ```bash
  cp "<克隆目录>/src/tools/"*.ts src/
  python -c "import pathlib;[p.write_bytes(p.read_bytes().replace(b'./util.js\"',b'./util.ts\"')) for p in pathlib.Path('src').glob('*.ts')]"
  ```

- 依赖只有 `@sinclair/typebox`；需要 Node ≥ 22.6（本机 v24）。
- `verify.mjs` 可随时重跑，逐个真实调用全部 34 个工具并报告可用性。
