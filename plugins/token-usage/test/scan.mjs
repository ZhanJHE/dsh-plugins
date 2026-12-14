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

function totalsOf(folded) {
  const totals = emptySums()
  for (const [, sums] of folded.days) addSums(totals, sums)
  return totals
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
    assistant(1, 'p1', 'm1', usage(10, 0, 0, 0)),
    assistant(2, 'p2', 'm1', usage(20, 0, 0, 0)),
    assistant(3, 'p2', 'm2', usage(30, 0, 0, 0)),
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
    assistant(3, 'p1', 'm1', usage(20, 0, 10, 2)),
    assistant(4, 'p2', 'm2', usage(5, 5, 5, 0)),
  ]
  const projection = createTokenUsageProjection()
  let state = projection.init({}, 0)
  for (const event of events) state = projection.apply(state, event)
  const cold = totalsOf(foldEvents(events, { usageFromSeq: 0 }))
  const live = emptySums()
  for (const [, sums] of Object.entries(state.days)) addSums(live, sums)
  check(PROJECTION_VERSION === 2, 'projection stateVersion is 2')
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

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — scan fold, retry slot, cacheWrite, inherited cut, surface replace and URL redaction checks passed')
