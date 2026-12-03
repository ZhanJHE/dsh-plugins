---
user-invocable: false
disable-model-invocation: true
name: semantic-scholar
description: "【文献发现与获取】Semantic Scholar：查论文、作者、引用与元数据。"
---

# Semantic Scholar Academic Graph API

Use this skill to query the Semantic Scholar (S2AG) REST API.

## Basics

- **Base URL:** `https://api.semanticscholar.org/graph/v1`
- **Auth:** send the header `x-api-key` (case-sensitive, lowercase with hyphen).
  Read the value from the environment variable `S2_API_KEY`. Never hardcode, echo, log, or commit the key.
- **Rate limit:** 1 request per second (1 RPS). Space requests accordingly.
- **Errors / retries:**
  - `403` = invalid API key (do not retry; tell the user).
  - `429` = too many requests; slow down.
  - `5xx` and `429`: retry with exponential backoff (e.g. wait 1s, 2s, 4s ...).

## Key endpoints

- **Search papers**
  `GET /paper/search?query=<terms>&limit=<n>&offset=<n>&fields=<comma-separated>`
- **Get one paper** (id may be a Semantic Scholar `paperId`, or a prefixed external id)
  `GET /paper/{paperId}`
  External id forms include `DOI:10.xxxx`, `ARXIV:2106.xxxx`, `CorpusId:<int>`, `URL:...`.
- **Citations / references of a paper**
  `GET /paper/{paperId}/citations`
  `GET /paper/{paperId}/references`
- **Batch lookup** (multiple papers in one call)
  `POST /paper/batch` with JSON body `{ "ids": [...] }`.

## Common `fields`

Always pass `fields` explicitly; only requested fields are returned.
Useful values: `title`, `abstract`, `year`, `authors`, `venue`, `publicationDate`,
`externalIds` (DOI/ArXiv), `url`, `citationCount`, `influentialCitationCount`,
`referenceCount`, `fieldsOfStudy`, `tldr`, `openAccessPdf`.

For nested data on citations/references, use `citations.title,citations.year,...`
or `citedPaper.title,citedPaper.year,...` as appropriate.

## Minimal example (Python)

```python
import os, requests
resp = requests.get(
    "https://api.semanticscholar.org/graph/v1/paper/search",
    params={
        "query": "retrieval augmented generation",
        "limit": 10,
        "fields": "title,year,authors,abstract,citationCount,externalIds",
    },
    headers={"x-api-key": os.environ["S2_API_KEY"]},
    timeout=30,
)
resp.raise_for_status()
for p in resp.json()["data"]:
    print(p["year"], p["title"])
```

Docs: https://api.semanticscholar.org/api-docs/  ·  FAQ: https://github.com/allenai/s2-folks/blob/main/FAQ.md
