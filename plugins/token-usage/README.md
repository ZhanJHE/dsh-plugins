# @local/dsh-token-usage

Harness Web UI plugin: token consumption for every API endpoint and model, every
Session, and every subagent, counted from the durable Session log.

## Surfaces

| Surface | Where | What it shows |
|---|---|---|
| Status strip | `shell.bottom`, the full-width bar under the three columns | today's four numbers, characters, tokens per character, and a Details button |
| Usage panel | `main` key `token-usage`, opened from the sidebar icon or the strip | range picker (7 / 30 / 90 / 180 / 365 days), totals, a daily bar chart of the all-API total, a pie chart of each model's actual share, then model ranking and a two-level endpoint → model table; the panel scrolls internally |
| Sidebar icon | `sidebar.panellist` | the entry point to the panel |

The panel has two attribution surfaces:

- **By model** ranks the same model merged across every endpoint, so the most-used
  model is visible at a glance.
- **By endpoint / model** is a two-level table: one row per API endpoint, with its
  models nested beneath it. Expand an endpoint with the caret; each row shows total
  tokens, share of the range, request count and cache-hit rate.

Stat tiles, the daily bar chart and the pie chart always cover all APIs added
together. Clicking a table row only highlights it; `Clear highlight` in the panel
header removes the highlight. The pie uses the global model ranking: each slice
shows the share, its legend shows both token usage and percentage.

## The numbers

| Field | Source |
|---|---|
| 输入（未命中） | `TokenUsage.inputTokens` |
| 输入（命中） | `TokenUsage.cacheReadTokens` |
| 输出 | `TokenUsage.outputTokens` |
| 总数 | all four above, summed (`cacheWriteTokens` included) |
| 输入字符 | size of the request context at call time |
| 输出字符 | size of the generated text |
| Token / 字符 | 总数 ÷（输入字符 + 输出字符） |

`inputTokens` is the uncached input only; the cached prefix arrives separately
as `cacheReadTokens`. `cacheWriteTokens`, when a provider reports it, is added to
the total so the number matches the official `tokenMeter` accounting.

Both `assistant/message.data.usage` and the final usage sample inside an
`assistant/attempt` stream are folded. `llm/retry-started` closes the slot for
one `(turn, step)`, so a failed attempt and its retry are each counted once.

### Endpoint and model attribution

Every settled `assistant/message` records `data.message.source.provider` — the
provider route id from the configuration, not the display name — and
`data.message.source.model` — the requested model id. Day buckets are keyed
`day + endpointKey + model`, so one Session that switched provider or model
mid-conversation splits its usage correctly. Model lookup falls back to
`source.replayState.response.model` and then `responseModel` when `source.model`
is missing.

`endpointKey` is the normalized base address when one can be resolved, and the
provider id otherwise. Normalization keeps only `origin + pathname`; userinfo,
query strings and fragments are dropped so a credential embedded in a baseURL
never becomes a cache key or a panel label. The resolution order is:

1. `$DSH_HOME/dsh-token-usage-endpoints.json` (optional operator pins): `key`, `label`, `address`.
2. Live `llm-pi-ai` provider configuration through `ctx.configEditor.configuration()`:
   `baseURL` supplies the address and `displayName` the label. Active routes need
   no manual entry, and no profile file or backup is read directly.
3. Adapter-owned defaults that live in provider code, not in profile configuration
   (`ollama-local`); the provider id stays the grouping key.
4. The built-in table for routes without a configured address (`deepseek-official`,
   `deepseek-account`, and the retired 火山方舟 / Z.ai routes).
5. The provider id itself.

Grouping by address means renaming a provider route in the configuration does not
split its history. A retired route whose address was never recorded shows its
name only. The endpoints file is only for overrides: pin a label or an address,
or give two accounts on one address separate `key` values. Reload the plugin
after editing that file or changing provider configuration.

A cancelled request records no usage and adds no tokens. A failed attempt that
did stream a usage sample is counted through `assistant/attempt`;
`llm/retry-started` prevents it from being overwritten by the retry.

### Auditing the aggregate

`GET /dsh-token-usage/audit?verify=1` returns the per-Session breakdown plus a
cross-path re-count: for the five largest Sessions it re-folds the events through
`sessionQuery.listEvents()` and compares request count and `m / h / o / cw`
totals with the folded values. The response also reports how many
`assistant/message` events had no usage.

`GET /dsh-token-usage/sources?days=N` returns the aggregate daily series, the
global `models` ranking, and `endpoints` rows each carrying a nested `models`
array; both level totals sum to the aggregate total. `GET /dsh-token-usage/today`
also returns a top-N `models` array.

`GET /dsh-token-usage/revision` returns `updatedAt`, `scanning` and
`remapNeeded`. The Client uses it as a low-frequency safety net; the primary
refresh trigger is a durable `turn/end` when the Client forwards it, with
session status/activity as fallbacks. Settings and adapter changes reload the
endpoint map and set `remapNeeded`; history is never silently rewritten, so the
panel asks for a plugin reload when the mapping changed.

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
- **Retried attempts** that streamed a usage sample are counted once each;
  `llm/retry-started` keeps a retry from overwriting the failed attempt.
- **Cancelled requests** with no usage sample are not counted.

## Cache

`$DSH_HOME/cache/dsh-token-usage.json` stores, per Session, the day × endpoint ×
model buckets, the persisted `sizeBytes` change token, and the endpoint registry
(`label`, `address`, provider ids). Cache version is `11`; v10 session buckets were
folded before retry samples and `cacheWriteTokens` were included, so on upgrade
they are discarded and one full rescan runs. The endpoint registry is kept, so
labels and addresses survive the migration.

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
| `aggregate.js` | Pure row / series helpers shared by all Web snapshots |
| `cache.js` | Versioned cache, serialized atomic saves and disposable timers |
| `endpoints.js` | Endpoint registry from live configEditor data plus optional pins |
| `routes.js` | Six authenticated Web routes |
| `client-error.js` | Rate-limited, newline-stripped client report writer |
| `client.js` | Client half: strip, panel, model ranking, two-level endpoint/model table, chart, sidebar icon |
| `cordis.patch.yml` | Bundle patch inserting the `token-usage` row |
| `locale/*.json` | Plugin Manager title and description |
| `icon.svg` | Plugin artwork |
