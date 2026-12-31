/**
 * Pure-function regression checks for the token-usage fold.
 * Run: node plugins/token-usage/test/scan.mjs
 */
import { resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const load = name => import(pathToFileURL(resolve(root, name)).href)

const {
  foldEvents,
  createTokenUsageProjection,
  totalOf,
  emptySums,
  addSums,
  PROJECTION_VERSION,
  RETRY_EVENT,
  dayKeyOf,
  splitBucket,
} = await load('scan.js')
const { normalizeAddress } = await load('endpoints.js')

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const TIME = Date.UTC(2026, 10, 28, 12, 0, 0)

function usage(inputTokens, cacheReadTokens, outputTokens, cacheWriteTokens = 0) {
  return { inputTokens, cacheReadTokens, outputTokens, cacheWriteTokens }
}

function assistant(seq, provider, model, tokens, turn = 1, step = 0) {
  return {
    seq,
    time: TIME,
    type: 'assistant/message',
    surfaceOp: 'append',
    data: {
      turn,
      step,
      usage: tokens,
      message: {
        source: { provider, model },
        content: [{ text: 'reply' }],
      },
    },
  }
}

function attempt(seq, tokens, turn = 1, step = 0) {
  return {
    seq,
    time: TIME,
    type: 'assistant/attempt',
    data: {
      turn,
      step,
      stream: [
        { type: 'chunk', chunk: { type: 'text-delta', text: 'partial' } },
        { type: 'chunk', chunk: { type: 'usage', usage: tokens } },
      ],
    },
  }
}

function retry(seq, turn = 1, step = 0) {
  return { seq, time: TIME, type: RETRY_EVENT, data: { turn, step } }
}

function header(seq, provider, model) {
  return {
    seq,
    time: TIME,
    type: 'request/header',
    data: { header: { config: { provider, model } } },
  }
}

function selection(seq, provider, model) {
  return { seq, time: TIME, type: 'model/selection', data: { provider, model } }
}

function totalsOf(folded) {
  const totals = emptySums()
  for (const [, sums] of folded.days) addSums(totals, sums)
  return totals
}

function bucketsOfFolded(folded) {
  const result = new Map()
  for (const [key, sums] of folded.days) {
    const parts = splitBucket(key)
    result.set(`${parts.endpoint}\u0000${parts.model}`, { ...sums, day: parts.day })
  }
  return result
}

// 1. Basic four-bucket accounting: cacheWriteTokens belongs in the total.
{
  const folded = foldEvents([assistant(1, 'p1', 'm1', usage(10, 20, 30, 40))], { usageFromSeq: 0 })
  const totals = totalsOf(folded)
  check(totals.m === 10 && totals.h === 20 && totals.o === 30 && totals.cw === 40, 'four buckets are counted separately')
  check(totals.n === 1, 'one request is counted')
  check(totalOf(totals) === 100, 'cacheWriteTokens is included in the total')
}

// 2. A failed attempt and its retry are both counted once.
{
  const events = [
    attempt(1, usage(10, 0, 5, 0)),
    retry(2),
    assistant(3, 'p1', 'm1', usage(20, 0, 10, 0)),
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  const totals = totalsOf(folded)
  check(totals.n === 2, 'retry-started keeps both attempts')
  check(totalOf(totals) === 45, 'failed attempt tokens are not lost')
}

// 3. Without retry-started the same slot is replaced, not double counted.
{
  const events = [
    attempt(1, usage(10, 0, 5, 0)),
    assistant(2, 'p1', 'm1', usage(20, 0, 10, 0)),
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  const totals = totalsOf(folded)
  check(totals.n === 1, 'same (turn, step) is one request')
  check(totalOf(totals) === 30, 'same (turn, step) keeps only the latest sample')
}

// 4. Inherited prefix is excluded from usage and from the retry slot.
{
  const events = [
    assistant(1, 'p1', 'm1', usage(100, 0, 100, 0)),
    retry(2),
    assistant(3, 'p1', 'm1', usage(10, 0, 10, 0)),
  ]
  const folded = foldEvents(events, { usageFromSeq: 3 })
  check(totalOf(totalsOf(folded)) === 20, 'events before the inherited cut are excluded')
}

// 5. One session switching provider/model splits into two buckets.
{
  const folded = foldEvents([
    assistant(1, 'p1', 'm1', usage(10, 0, 0, 0), 1, 1),
    assistant(2, 'p2', 'm1', usage(20, 0, 0, 0), 1, 2),
    assistant(3, 'p2', 'm2', usage(30, 0, 0, 0), 1, 3),
  ], { usageFromSeq: 0 })
  check(folded.days.size === 3, 'day x endpoint x model splits correctly')
}

// 6. Surface replacement removes the shadowed node's characters.
{
  const events = [
    { seq: 1, time: TIME, type: 'user/message', surfaceOp: 'append', data: { content: [{ text: 'abcdef' }] } },
    { seq: 2, time: TIME, type: 'system/message', surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, data: { message: { content: [{ text: 'XY' }] } } },
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  check(folded.surface.nodes.length === 1 && folded.surface.chars === 2, 'replace adjusts surface chars')
}

// 7. The live projection agrees with the cold fold on the same events.
{
  const events = [
    attempt(1, usage(10, 0, 5, 1)),
    retry(2),
    assistant(3, 'p1', 'm1', usage(20, 0, 10, 2), 1, 1),
    assistant(4, 'p2', 'm2', usage(5, 5, 5, 0), 1, 2),
  ]
  const projection = createTokenUsageProjection()
  let state = projection.init({}, 0)
  for (const event of events) state = projection.apply(state, event)
  const cold = totalsOf(foldEvents(events, { usageFromSeq: 0 }))
  const live = emptySums()
  for (const [, sums] of Object.entries(state.days)) addSums(live, sums)
  check(PROJECTION_VERSION === 4, 'projection stateVersion is 4 (dated unattributed buckets)')
  check(totalOf(live) === totalOf(cold) && live.n === cold.n, 'live projection matches cold fold')
  check(projection.wire.view(state).tokens === totalOf(cold), 'wire.view totals include cacheWriteTokens')
  const view = projection.wire.view(state)
  const endpointTotals = new Map(view.endpoints.map(row => [row.key, row.tokens]))
  check(endpointTotals.has('p1') && endpointTotals.get('p2') === 15 && endpointTotals.has('unknown'),
    'wire.view groups tokens by endpoint instead of undefined')
  check(view.endpoints.reduce((sum, row) => sum + row.tokens, 0) === view.tokens,
    'wire.view endpoint totals add up to the global total')
}

// 8. BaseURL normalization strips credentials instead of persisting them.
{
  check(normalizeAddress('https://user:key@api.example.com/v1?api_key=secret#frag') === 'https://api.example.com/v1', 'userinfo/query/fragment are stripped')
  check(normalizeAddress('https://api.example.com/') === 'https://api.example.com', 'trailing slash is still stripped')
  check(normalizeAddress('not a url') === null, 'invalid addresses are rejected')
}

// 9. Failed attempts inherit the active request/header source, and a retry can
// switch source without losing the first endpoint/model bucket.
{
  const events = [
    header(1, 'p1', 'm1'),
    attempt(2, usage(10, 0, 5, 0), 1, 1),
    retry(3, 1, 1),
    header(4, 'p2', 'm2'),
    attempt(5, usage(20, 0, 10, 0), 1, 1),
    retry(6, 1, 1),
    assistant(7, 'p2', 'm2', usage(30, 0, 15, 0), 1, 1),
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  const buckets = bucketsOfFolded(folded)
  const p1 = buckets.get('p1\u0000m1')
  const p2 = buckets.get('p2\u0000m2')
  check(p1?.m === 10 && p1?.o === 5 && p1?.n === 1, 'first failed attempt is attributed to the p1/m1 header bucket')
  check(p2?.m === 50 && p2?.o === 25 && p2?.n === 2, 'retried attempt and final message are attributed to the p2/m2 bucket')
  check(!buckets.has('unknown\u0000unknown'), 'attributed attempts do not leak into unknown buckets')
  check(folded.unattributedAttempts === 0, 'header-attributed attempts are not counted as unattributed')
  const totals = totalsOf(folded)
  check(totals.m === 60 && totals.o === 30 && totals.n === 3 && totalOf(totals) === 90,
    'source inheritance keeps the independent token and request totals')
}

// 10. model/selection is the fallback when there is no request header.
{
  const folded = foldEvents([
    selection(1, 'ps', 'ms'),
    attempt(2, usage(11, 0, 4, 0), 2, 1),
  ], { usageFromSeq: 0 })
  const row = bucketsOfFolded(folded).get('ps\u0000ms')
  check(row?.m === 11 && row?.o === 4 && row?.n === 1, 'failed attempt inherits the same-session model selection')
  check(folded.unattributedAttempts === 0, 'selected source counts as attributed')
}

// 11. A final assistant/message can provide the missing source for a failed
// attempt in the same (turn, step); retroactive attribution changes only the
// source bucket, never the total or request count.
{
  const events = [
    attempt(1, usage(10, 0, 5, 0), 2, 3),
    retry(2, 2, 3),
    assistant(3, 'p2', 'm2', usage(20, 0, 10, 0), 2, 3),
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  const buckets = bucketsOfFolded(folded)
  const row = buckets.get('p2\u0000m2')
  check(row?.m === 30 && row?.o === 15 && row?.n === 2, 'same-step assistant/message source retroactively attributes the failed attempt')
  check(!buckets.has('unknown\u0000unknown'), 'retroactively attributed attempt leaves no unknown residual bucket')
  check(folded.unattributedAttempts === 0, 'retroactively resolved attempt is no longer unattributed')
  check(totalsOf(folded).n === 2 && totalOf(totalsOf(folded)) === 45, 'retroactive attribution leaves totals unchanged')
  const projection = createTokenUsageProjection()
  let state = projection.init({}, 0)
  for (const event of events) state = projection.apply(state, event)
  const view = projection.wire.view(state)
  check(view.requests === 2 && view.tokens === 45 && view.unattributedAttempts === 0,
    'live projection agrees with cold fold on retroactive attribution')
}

// 12. With no evidence at all, history stays unknown and is counted separately.
{
  const folded = foldEvents([attempt(1, usage(9, 0, 3, 0), 3, 1)], { usageFromSeq: 0 })
  const buckets = bucketsOfFolded(folded)
  const unknown = buckets.get('unknown\u0000unknown')
  check(unknown?.m === 9 && unknown?.o === 3 && unknown?.n === 1, 'truly sourceless attempt remains in the unknown bucket')
  check(folded.unattributedAttempts === 1, 'unattributed attempt is counted separately')
  const projection = createTokenUsageProjection()
  let state = projection.init({}, 0)
  state = projection.apply(state, attempt(1, usage(9, 0, 3, 0), 3, 1))
  check(projection.wire.view(state).unattributedAttempts === 1, 'wire.view exposes unattributedAttempts')
  check(projection.wire.view(state).tokens === 12, 'unattributed tokens remain in the total')
}

// 13. Same-slot replacement can move a previously unknown sample to the
// attributed bucket without changing request count or tokens.
{
  const events = [
    attempt(1, usage(10, 0, 5, 0), 4, 2),
    assistant(2, 'p4', 'm4', usage(10, 0, 5, 0), 4, 2),
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  const buckets = bucketsOfFolded(folded)
  check(buckets.get('p4\u0000m4')?.m === 10 && buckets.get('p4\u0000m4')?.n === 1, 'same-slot final source replaces the unknown bucket')
  check(!buckets.has('unknown\u0000unknown') && folded.unattributedAttempts === 0, 'no unknown residual remains after same-slot attribution')
  check(totalsOf(folded).n === 1 && totalOf(totalsOf(folded)) === 15, 'same-slot attribution keeps deduplication semantics')
  const projection = createTokenUsageProjection()
  let state = projection.init({}, 0)
  for (const event of events) state = projection.apply(state, event)
  check(projection.wire.view(state).tokens === 15 && projection.wire.view(state).unattributedAttempts === 0,
    'projection mirrors same-slot reattribution')
}

// 14. Cold fold and live projection agree on the complete attribution fixture.
{
  const events = [
    attempt(0, usage(7, 0, 1, 0), 4, 9),
    header(1, 'p1', 'm1'),
    { seq: 2, time: TIME, type: 'user/message', data: { content: [{ text: 'question' }] } },
    attempt(3, usage(10, 1, 2, 3), 5, 1),
    retry(4, 5, 1),
    attempt(5, usage(20, 2, 4, 5), 5, 1),
    retry(6, 5, 1),
    assistant(7, 'p1', 'm1', usage(40, 3, 8, 6), 5, 1),
  ]
  const cold = foldEvents(events, { usageFromSeq: 0 })
  const projection = createTokenUsageProjection()
  let state = projection.init({}, 0)
  for (const event of events) state = projection.apply(state, event)
  const live = emptySums()
  for (const [, sums] of Object.entries(state.days)) addSums(live, sums)
  const coldTotals = totalsOf(cold)
  check(totalOf(live) === totalOf(coldTotals) && live.n === coldTotals.n, 'live/cold totals match on mixed attribution fixture')
  check(state.unattributedAttempts === cold.unattributedAttempts && state.unattributedAttempts === 1,
    'live/cold unattributed attempt count matches')
  const coldMap = bucketsOfFolded(cold)
  for (const [key, sums] of Object.entries(state.days)) {
    const parts = splitBucket(key)
    const row = coldMap.get(`${parts.endpoint}\u0000${parts.model}`)
    check(Boolean(row && row.m === sums.m && row.h === sums.h && row.o === sums.o && row.cw === sums.cw && row.n === sums.n),
      `live bucket ${parts.endpoint}/${parts.model} matches cold fold`)
  }
  check(coldMap.get('p1\u0000m1')?.n === 3 && coldMap.get('unknown\u0000unknown')?.n === 1,
    'attributed retries and a sourceless later step are separated correctly')
  check(dayKeyOf(TIME).length === 10, 'day key helper remains stable')
}

// 15. Unattributed attempts are dated by their own event time, are removed
// from that same day when later evidence reattributes them, and never invent
// a date when the event time is missing. Live projection and cold fold agree.
{
  const day1Time = new Date(2026, 11, 1, 12, 0, 0).getTime()
  const day2Time = new Date(2026, 11, 2, 0, 0, 1).getTime()
  const day1 = dayKeyOf(day1Time)
  const day2 = dayKeyOf(day2Time)
  const unknownAttempt = (seq, time, turn = 1, step = 1) => ({
    seq,
    time,
    type: 'assistant/attempt',
    data: {
      turn,
      step,
      stream: [{ type: 'chunk', chunk: { type: 'usage', usage: usage(9, 0, 3, 0) } }],
    },
  })
  const events = [
    unknownAttempt(1, day1Time),
    retry(2, 1, 1),
    unknownAttempt(3, day2Time),
  ]
  const folded = foldEvents(events, { usageFromSeq: 0 })
  check(folded.unattributedAttempts === 2 && folded.unattributedDays[day1] === 1
    && folded.unattributedDays[day2] === 1,
  'unattributed attempts are bucketed on their event-local days')
  check(folded.unattributedUndated === 0 && Object.values(folded.unattributedDays).reduce((a, b) => a + b, 0) === 2,
    'dated unattributed buckets conserve the scalar count')
  const inherited = foldEvents(events, { usageFromSeq: 3 })
  check(inherited.unattributedAttempts === 1 && inherited.unattributedDays[day2] === 1
    && !inherited.unattributedDays[day1],
  'inherited prefix attempts do not contribute to dated unattributed counts')

  const resolvedEvents = [
    unknownAttempt(1, day1Time),
    retry(2, 1, 1),
    unknownAttempt(3, day2Time, 2, 1),
    {
      seq: 4,
      time: day2Time,
      type: 'assistant/message',
      surfaceOp: 'append',
      data: {
        turn: 2,
        step: 1,
        usage: usage(20, 0, 4, 0),
        message: { source: { provider: 'p2', model: 'm2' }, content: [{ text: 'ok' }] },
      },
    },
  ]
  const resolved = foldEvents(resolvedEvents, { usageFromSeq: 0 })
  check(resolved.unattributedAttempts === 1 && resolved.unattributedDays[day1] === 1
    && !resolved.unattributedDays[day2],
  're-attribution removes the pending attempt from its original day')
  const projection = createTokenUsageProjection()
  let live = projection.init({}, 0)
  for (const event of resolvedEvents) live = projection.apply(live, event)
  check(live.unattributedAttempts === 1 && live.unattributedDays[day1] === 1
    && !live.unattributedDays[day2] && projection.wire.view(live).unattributedDays[day1] === 1,
  'live projection removes the reattributed attempt from the same day bucket')
  check(projection.wire.view(live).unattributedAttempts === resolved.unattributedAttempts,
    'live and cold dated unattributed totals match')

  const undated = foldEvents([{ ...unknownAttempt(1, undefined), seq: 1 }], { usageFromSeq: 0 })
  check(undated.unattributedAttempts === 1 && undated.unattributedUndated === 1
    && Object.keys(undated.unattributedDays).length === 0,
  'an event without a reliable time is counted as undated, not attributed to a day')
  const projectionUndated = createTokenUsageProjection()
  let liveUndated = projectionUndated.init({}, 0)
  liveUndated = projectionUndated.apply(liveUndated, { ...unknownAttempt(1, undefined), seq: 1 })
  check(liveUndated.unattributedUndated === 1 && Object.keys(liveUndated.unattributedDays).length === 0,
    'live projection keeps undated attempts out of dated buckets')
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — scan fold, retry slot, cacheWrite, inherited cut, source attribution, dated unattributed attempts, surface replace and URL redaction checks passed')
