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
`cacheWriteTokens`-only samples and zero-token requests with a positive request
count are retained by both cache pruning and save/load round trips.

Unattributed attempts are counted when a usage sample is accepted without a
complete provider/model source. Each pending attempt is dated by its own event
time in `unattributedDays`; the scalar `unattributedAttempts` remains the
diagnostic total. A later same-slot `assistant/message` that supplies the source
removes the attempt from that original day (retroactive reattribution), and a
same-slot replacement removes the superseded attempt from its original day.
`llm/retry-started` closes the slot, so a failed attempt and its retry are
separate attempts. `today`, `history` and `sources` sum only days inside their
requested window. An event without a reliable time is reported separately as
`unattributedUndated`; a legacy cached scalar without dated buckets is reported
as `unattributedUnavailable` and triggers a durable rescan, never a today count.
The audit route's `unattributedAttemptsAllTime` (aliased by its global
`unattributedAttempts`) is an explicitly all-time diagnostic, not a window
statistic.

### Endpoint and model attribution

Every settled `assistant/message` records `data.message.source.provider` — the
provider route id from the configuration, not the display name — and
`data.message.source.model` — the requested model id. Day buckets are keyed
`day + endpointKey + model`, so one Session that switched provider or model
mid-conversation splits its usage correctly. Model lookup falls back to
`source.replayState.response.model` and then `responseModel` when `source.model`
is missing.

Failed `assistant/attempt` events carry usage in their stream but no
`message.source` on the real DSH event. The fold tracks each request's effective
source: the applicable `request/header.header.config` provider/model takes
priority, `model/selection` is the next durable choice, and an
`assistant/message.source` from the same `(turn, step)` can supply the source
for an earlier failed attempt in that slot. Retroactive reattribution moves only
the bucket, never totals or request count. Truly sourceless history stays in the
`unknown` bucket, is counted in `unattributedAttempts`, and is shown separately
in the strip, panel and audit. `unknown` models are excluded from normal model
and endpoint rankings while remaining in all totals. Old unknown buckets are not
backfilled in place; v12 rebuilds them from durable events.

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
after editing that file or changing provider configuration. A key/address/pin
change marks `remapNeeded`; **Rebuild now** performs a full rescan and clears
the flag only after it succeeds. A display-label-only change updates the label
without rescanning. The cache stores a fingerprint of key/address/pin mappings
(labels excluded), so a reload after a mapping change discards old buckets and
forces one full rescan instead of trusting equal `sizeBytes`.

A cancelled request records no usage and adds no tokens. A failed attempt that
did stream a usage sample is counted through `assistant/attempt`;
`llm/retry-started` prevents it from being overwritten by the retry.

### Auditing the aggregate

`GET /dsh-token-usage/audit?verify=1` returns the per-Session breakdown plus a
cross-path re-count: for the five largest Sessions it re-folds full events from
`sessionQuery.readSession()` and compares request count, `m / h / o / cw` and
unattributed attempt counts with the folded values. The response also reports
how many `assistant/message` events had no usage and the unattributed total.

`GET /dsh-token-usage/sources?days=N` returns the aggregate daily series, the
global `models` ranking, and `endpoints` rows each carrying a nested `models`
array; both level totals sum to the aggregate total. `GET /dsh-token-usage/today`
also returns a top-N `models` array.

`GET /dsh-token-usage/revision` returns `updatedAt`, `scanning` and
`remapNeeded`, plus the aggregate `revision`, `signal` and full `scan` state.
The Client consumes Host revisions from the authenticated SSE route
`GET /dsh-token-usage/events` (only revision/status frames, no usage rows) and
still refreshes immediately on durable `turn/end` and when a hidden tab becomes
visible. It also schedules a wake-up at the next local midnight and a bounded
60-second local-day health check (the check only compares the local date key;
same-day checks do not fetch usage). This covers continuous visibility across
midnight, timezone/DST changes and a throttled background tab without a fixed
24-hour timer or a new model event. All mounted windows share one debounced
refresh, so the bottom strip and panel refresh once each rather than spawning a
refresh storm. A day change only changes the display window: the Host route
does not mutate successful aggregate `revision`/`updatedAt`. The Client has no
`setInterval` polling and no `api-session/status` guess subscription. The
EventSource, debounce timer and day timer are cleared on plugin unload. When
the installed Host exposes `sessionProjections.onEventChanged`, live aggregate
revisions are driven by that official publication feed; the `session/event`
projection read remains the fallback.

Settings and adapter changes reload the endpoint map. A mapping change sets
`remapNeeded` and keeps old buckets visible; `POST /dsh-token-usage/rebuild`
(the panel's **立即重建 / Rebuild now** button) reads every Session cold,
transactionally replaces the aggregate, clears `remapNeeded`, and re-registers
the projection under a mapping-specific stateVersion. Label-only edits only
update the displayed registry and signal a refresh.

### Scan state and actions

`GET /dsh-token-usage/today`, `/history`, `/sources`, `/audit`, `/revision`,
and SSE frames expose the same `scan` state:
`status: 'idle' | 'scanning' | 'ok' | 'partial' | 'failed'`,
`error` (stable code such as `list-failed` or `read-failed`), `failed`,
`failedAt`, `attempts`, `nextRetryAt`, `retryDelayMs`, and `retryExhausted`.

- `sessionPersistence.list()` rejection is never treated as an empty success.
  A cold failure leaves `updatedAt = 0` and `revision = 0`; a warm failure keeps
  the last successful aggregate and both success markers unchanged. Both bottom
  strip and main panel show the failure time and a Retry button rather than
  "no usage".
- A single Session read failure yields `partial` with usable Sessions kept and
  the failed count/error recorded. It also does not update the complete-success
  `updatedAt/revision`.
- Failed and partial scans schedule bounded automatic retries at 1s, 5s, 30s,
  and 2m, then wait for an explicit retry. Host timers are resolved through
  optional `ctx.get('std:timer')` (DSH 0.4) or `ctx.get('timer')` (DSH 0.3) by
  `shared/timers.js`; the row no longer injects a fixed timer service name.
  Both service disposer styles are normalized and every timeout/interval is
  cleared on plugin disposal. `POST /dsh-token-usage/retry` (or the panel Retry
  button) resets the backoff immediately. Retry/rebuild routes use
  `shared/http.js` required-auth registration and expect JSON POST bodies.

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
  commit time. Host routes select every window from one injectable `now`
  function (default: real system time), so tests and fixed-date runs use the
  same local-day boundary rules as production.
- **Retried attempts** that streamed a usage sample are counted once each;
  `llm/retry-started` keeps a retry from overwriting the failed attempt.
- **Cancelled requests** with no usage sample are not counted.

## Cache

`$DSH_HOME/cache/dsh-token-usage.json` stores, per Session, the day × endpoint ×
model buckets, the persisted `sizeBytes` change token, the unattributed scalar
(`ua`) plus its dated buckets (`ud`) and undated count (`uu`), the active mapping
`fingerprint`, and the endpoint registry (`label`, `address`, provider ids).
Cache version is `13`. v12 and every older generation stored only a scalar
unattributed count that cannot be reconstructed by event day, so their Session
buckets are discarded on load and rebuilt from durable events; the endpoint
registry is kept so labels and addresses survive the migration. A v13 cache is
reused only when its fingerprint matches the live key/address/pin mapping and
each Session's dated unattributed buckets conserve its scalar. A missing,
malformed or inconsistent dated field rejects that Session for a durable rescan
instead of inventing a day. Fingerprint mismatch discards session buckets even
when `sizeBytes` is unchanged and triggers a full cold rescan. Payload pruning
keeps a bucket when `totalOf(sums) > 0 || sums.n > 0`, covering cw-only samples
and zero-token requests, and prunes dated unattributed buckets at the same
400-day cutoff. Atomic writes remain the plugin's own temp-file + rename path.

Restart cost: `sessionPersistence.list()` answers every Session's `sizeBytes` in
one call, so a start with an unchanged log and unchanged mapping reads no
Session at all. The expensive moments are the first start after install/version
change, a mapping-fingerprint mismatch, or an explicit Rebuild. Day buckets
older than 400 days and idle Sessions older than 90 days are pruned.
`refreshIntervalMs` was removed; there is no unused interval configuration.

## Files

| File | Role |
|---|---|
| `index.js` | Host assembly: projection registration, session subscriptions, module wiring |
| `scan.js` | Pure fold shared by the live projection and historical read path, including source attribution |
| `aggregate.js` | Pure row / series helpers shared by all Web snapshots |
| `cache.js` | v13 fingerprint-bound cache with dated unattributed migration, lossless pruning, serialized atomic saves and disposable timers |
| `endpoints.js` | Endpoint registry from live configEditor data plus optional pins, and label-insensitive mapping fingerprint |
| `scanner.js` | Scan state machine: failed/partial reporting, bounded retry backoff, explicit retry and transactional rebuild |
| `revision.js` | In-process aggregate revision fan-out for SSE |
| `routes.js` | Nine required-auth Web routes: today/history/sources/revision/audit/client-error/events/retry/rebuild |
| `client-error.js` | Rate-limited, newline-stripped client report writer |
| `client.js` | Client half: strip, panel, model ranking, two-level endpoint/model table, chart, sidebar icon |
| `locale/*.json` | Plugin Manager title and description |
| `icon.svg` | Plugin artwork |
