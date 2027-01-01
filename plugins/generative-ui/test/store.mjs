/**
 * Generative UI store persistence, validation, retention and corruption checks.
 * Run: node plugins/generative-ui/test/store.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyUsage, emptyUsage } from '../../../shared/llm.js'
import {
  createGenerativeUiStore, defaultState, findRecord, MAX_RECORDS, parseState, putRecord,
} from '../store.js'

const root = mkdtempSync(join(tmpdir(), 'generative-ui-store-'))
const file = join(root, 'generative-ui.json')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const now = 1_800_000_000_000
const spec = { schema: 'genui/v1', title: 'Chart', layout: 'stack', components: [{ type: 'card', title: 'A', body: 'B' }] }
const record = (turn, sessionId = 's1') => ({
  sessionId, turn, seq: 100 + turn, status: 'ready', spec,
  fallbackText: 'summary', model: { provider: 'p', model: 'm' },
  usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }, createdAt: now + turn,
})

try {
  const store = createGenerativeUiStore({ file })
  const initial = await store.refresh()
  check(initial.records.length === 0 && initial.usage.totalTokens === 0, 'new store starts empty')
  check(defaultState().version === 1 && parseState(undefined).records.length === 0, 'defaults are stable')

  await store.mutate(state => {
    state.usage = applyUsage(state.usage, { usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 }, now })
    putRecord(state, record(1))
    putRecord(state, record(2, 's2'))
    putRecord(state, { ...record(3, 's3'), status: 'fallback', spec: null, fallbackText: 'Plain text fallback' })
    putRecord(state, { ...record(4, 's4'), status: 'none', spec: null, fallbackText: '' })
    return state
  })
  const reloaded = createGenerativeUiStore({ file })
  const loaded = await reloaded.refresh()
  check(JSON.parse(readFileSync(file, 'utf8')).records.length === 4, 'records persist')
  check(loaded.usage.totalTokens === 140 && findRecord(loaded, 's1')?.spec?.components.length === 1,
    'a second store reads usage and normalized specs')
  check(findRecord(loaded, 's3', 3)?.status === 'fallback' && findRecord(loaded, 's3', 3)?.spec === null,
    'fallback records store no UI spec')
  check(findRecord(loaded, 's4', 4)?.status === 'none' && findRecord(loaded, 's4', 4)?.spec === null,
    'none records terminate Client polling without exposing a UI')
  check(findRecord(loaded, 'missing') === null && findRecord(loaded, 's1', 99) === null,
    'unknown session/turn returns no record')

  await reloaded.mutate(state => {
    putRecord(state, { ...record(1), spec: { ...spec, title: 'Replaced' } })
    for (let turn = 10; turn < 10 + MAX_RECORDS + 5; turn += 1) putRecord(state, record(turn))
    return state
  })
  const bounded = await reloaded.refresh()
  check(bounded.records.length === MAX_RECORDS, 'records are bounded to the retention limit')
  check(findRecord(bounded, 's1', 10) === null && findRecord(bounded, 's1', 10 + MAX_RECORDS + 4)?.turn === 10 + MAX_RECORDS + 4,
    'old records are dropped before new ones')

  let conflictRejected = false
  try {
    await reloaded.mutate(() => { throw Object.assign(new Error('conflict'), { status: 409, code: 'conflict' }) })
  } catch { conflictRejected = true }
  check(conflictRejected && reloaded.snapshot() !== null, 'business rejection keeps the last healthy snapshot')

  const badPath = join(root, 'bad-version.json')
  writeFileSync(badPath, '{"version":99,"usage":{},"records":[]}\n', 'utf8')
  let badVersion = null
  try { await createGenerativeUiStore({ file: badPath }).refresh() } catch (error) { badVersion = error }
  check(badVersion?.code === 'store-corrupt' && readFileSync(badPath, 'utf8').includes('"version":99'),
    'unknown version fails as store-corrupt and keeps bytes')

  const malformed = join(root, 'malformed.json')
  writeFileSync(malformed, '{"version":1,"usage":{},"records":[{"sessionId":"s1","turn":1,"seq":1,"status":"ready","spec":{"schema":"genui/v1","components":[{"type":"html","html":"x"}]},"createdAt":1}]}\n', 'utf8')
  let malformedError = null
  try { await createGenerativeUiStore({ file: malformed }).refresh() } catch (error) { malformedError = error }
  check(malformedError?.code === 'store-corrupt', 'malformed ready spec fails closed')
  let missingFallbackRejected = false
  try {
    parseState({
      version: 1, usage: {}, records: [{
        sessionId: 's1', turn: 1, seq: 1, status: 'fallback', spec: null, fallbackText: null, createdAt: 1,
      }],
    })
  } catch { missingFallbackRejected = true }
  check(missingFallbackRejected, 'fallback records require a non-null fallbackText')
  check(emptyUsage().calls === 0, 'empty usage helper remains available')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — generative-ui store defaults, persistence, retention, lookup and corruption boundaries passed')
