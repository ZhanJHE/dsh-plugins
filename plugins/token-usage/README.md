# @local/dsh-token-usage

Harness Web UI plugin: token consumption for every API endpoint and model, every
Session, and every subagent, counted from the durable Session log.

## Surfaces

| Surface | Where | What it shows |
|---|---|---|
| Status strip | `shell.bottom`, the full-width bar under the three columns | today's four numbers, characters, tokens per character, and a Details button |
| Usage panel | `main` key `token-usage`, opened from the sidebar icon or the strip | range picker (7 / 30 / 90 / 180 / 365 days), totals, model ranking, a two-level endpoint → model table, and a daily bar chart of the total (or of the selected row) |
| Sidebar icon | `sidebar.panellist` | the entry point to the panel |

The panel has two attribution surfaces:

- **By model** ranks the same model merged across every endpoint, so the most-used
  model is visible at a glance.
- **By endpoint / model** is a two-level table: one row per API endpoint, with its
  models nested beneath it. Expand an endpoint with the caret; each row shows total
  tokens, share of the range, request count and cache-hit rate.

Clicking any row filters the chart and the stat tiles to that scope (all endpoints,
one endpoint, one endpoint + model, or one model globally). `All endpoints` clears
the filter.

## The numbers

| Field | Source |
|---|---|
| 输入（未命中） | `TokenUsage.inputTokens` |
| 输入（命中） | `TokenUsage.cacheReadTokens` |
| 输出 | `TokenUsage.outputTokens` |
| 总数 | the three above, summed |
| 输入字符 | size of the request context at call time |
| 输出字符 | size of the generated text |
| Token / 字符 | 总数 ÷（输入字符 + 输出字符） |

`inputTokens` is the uncached input only; the cached prefix arrives separately
as `cacheReadTokens`. `cacheWriteTokens`, when a provider reports it, is kept in
the payload but not added to the total.

### Endpoint and model attribution

Every settled `assistant/message` records `data.message.source.provider` — the
provider route id from the configuration, not the display name — and
`data.message.source.model` — the requested model id. Day buckets are keyed
`day + endpointKey + model`, so one Session that switched provider or model
mid-conversation splits its usage correctly. Model lookup falls back to
`source.replayState.response.model` and then `responseModel` when `source.model`
is missing.

`endpointKey` is the normalized base address when one can be resolved, and the
provider id otherwise. The resolution order is:

1. `$DSH_HOME/dsh-token-usage-endpoints.json` (operator pins): `key`, `label`, `address`.
2. The built-in table for routes no pin exists for (`deepseek-official`,
   `deepseek-account`, and the retired 火山方舟 / Z.ai routes).
3. The provider id itself.

The plugin never reads profile configuration files or their backups.

Grouping by address means renaming a provider route in the configuration does not
split its history. A retired route whose address was never recorded shows its
name only. The endpoints file is written once with a template; edit it and reload
the plugin to pin a label or an address, or to split one address into separate accounts.

A request that never settled (failed, retried, cancelled) records no `TokenUsage`,
so those attempts add no tokens; `llm/retry` carries the provider id and its
failure code if a failure count per endpoint is wanted later.

### Auditing the aggregate

`GET /dsh-token-usage/audit?verify=1` returns the per-Session breakdown plus a
cross-path re-count: for the five largest Sessions it counts `assistant/message`
events that carry `data.usage` through `sessionQuery.listEvents()` and compares
that with the folded request count. The response also reports how many
`assistant/message` events had no usage.

`GET /dsh-token-usage/sources?days=N` returns the aggregate daily series, the
global `models` ranking, and `endpoints` rows each carrying a nested `models`
array; both level totals sum to the aggregate total. `GET /dsh-token-usage/today`
also returns a top-N `models` array.

## Coverage

- **Current generation** is folded through `sessionPersistence` (live snapshots,
  then read handles for closed Sessions).
- **Historical generations** are decoded and migrated by
  `sessionPersistence.open(id, 'read')`. The plugin no longer reads physical
  `.jsonl[.zstd]` files or implements a decoder itself.
- **Inherited prefixes** of forked, seeded and subagent Sessions are excluded: the
  daily buckets start after the Session's inherited cut (`inheritedEventCount`
  from the persistence seam).
- **Day boundaries** are local midnight; events are bucketed by their own
  commit time.
- **Failed attempts** that never produced a `TokenUsage` are not visible to the
  harness and therefore not counted.

## Cache

`$DSH_HOME/cache/dsh-token-usage.json` stores, per Session, the day × endpoint ×
model buckets, the persisted `sizeBytes` change token, and the endpoint registry
(`label`, `address`, provider ids). Cache version is `8`; a version-7 file is read
once and rewritten, older files trigger a full rescan.

Restart cost: `sessionPersistence.list()` answers every Session's `sizeBytes` in
one call, so a start with an unchanged log reads no Session at all. On this
machine a warm start reports `cached: 193, rescanned: 0`; the one expensive
moment is the first start after install or a version change. Day buckets older
than 400 days and idle Sessions older than 90 days are pruned.

## Files

| File | Role |
|---|---|
| `index.js` | Host assembly: projection registration, session subscriptions, module wiring |
| `scan.js` | Pure fold shared by the live projection and the historical read path |
| `cache.js` | Versioned cache, serialized atomic saves and disposable timers |
| `endpoints.js` | Endpoint registry from the user-maintained pins file |
| `routes.js` | Five authenticated Web routes |
| `client.js` | Client half: strip, panel, model ranking, two-level endpoint/model table, chart, sidebar icon |
| `cordis.patch.yml` | Bundle patch inserting the `token-usage` row |
| `locale/*.json` | Plugin Manager title and description |
| `icon.svg` | Plugin artwork |
