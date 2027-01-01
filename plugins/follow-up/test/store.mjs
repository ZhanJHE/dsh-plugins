/**
 * Follow-up store persistence, retention, lookup and corruption checks.
 * Run: node plugins/follow-up/test/store.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyUsage, emptyUsage } from '../../../shared/llm.js'
import {
  createFollowUpStore, defaultState, findRecord, MAX_RECORDS, parseState, putRecord,
} from '../store.js'

const root = mkdtempSync(join(tmpdir(), 'follow-up-store-'))
const file = join(root, 'follow-up.json')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const now = 1_800_000_000_000
const record = (turn, sessionId = 's1') => ({
  sessionId, turn, seq: 100 + turn, questions: [`问题 ${turn}？`],
  model: { provider: 'p', model: 'm' }, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }, createdAt: now + turn,
})

try {
  const store = createFollowUpStore({ file })
  const initial = await store.refresh()
  check(initial.records.length === 0 && initial.usage.totalTokens === 0, 'new store starts with an empty ledger')
  check(defaultState().version === 1, 'default state has the current version')
  check(parseState(undefined).records.length === 0, 'missing state parses to defaults')

  await store.mutate(state => {
    state.usage = applyUsage(state.usage, { usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 }, now })
    putRecord(state, record(1))
    putRecord(state, record(2, 's2'))
    return state
  })
  check(JSON.parse(readFileSync(file, 'utf8')).records.length === 2, 'records persist')
  const reloaded = createFollowUpStore({ file })
  const loaded = await reloaded.refresh()
  check(loaded.usage.totalTokens === 140 && findRecord(loaded, 's1')?.turn === 1, 'a second store reads usage and records')
  check(findRecord(loaded, 's2')?.turn === 2 && findRecord(loaded, 's2', 9) === null, 'session and exact-turn lookup are distinct')
  check(findRecord(loaded, 'missing') === null, 'unknown session returns no record')

  await reloaded.mutate(state => {
    putRecord(state, { ...record(3, 's3'), status: 'empty', questions: [] })
    putRecord(state, { ...record(4, 's4'), status: 'failed', questions: [] })
    return state
  })
  const terminal = await reloaded.refresh()
  check(findRecord(terminal, 's3')?.status === 'empty' && findRecord(terminal, 's4')?.status === 'failed',
    'empty and failed terminal records persist so the Client can stop polling')

  await reloaded.mutate(state => {
    putRecord(state, { ...record(1), questions: ['替换后的问题？'] })
    return state
  })
  check(findRecord(await reloaded.refresh(), 's1', 1).questions[0] === '替换后的问题？', 'same session/turn/seq replaces its record')

  await reloaded.mutate(state => {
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
  try { await createFollowUpStore({ file: badPath }).refresh() } catch (error) { badVersion = error }
  check(badVersion?.code === 'store-corrupt' && readFileSync(badPath, 'utf8').includes('"version":99'),
    'unknown version fails as store-corrupt and its bytes stay untouched')

  const malformed = join(root, 'malformed.json')
  writeFileSync(malformed, '{"version":1,"usage":{},"records":[{"sessionId":"s1","turn":1,"seq":1,"questions":"bad","createdAt":1}]}\n', 'utf8')
  let malformedError = null
  try { await createFollowUpStore({ file: malformed }).refresh() } catch (error) { malformedError = error }
  check(malformedError?.code === 'store-corrupt', 'malformed record fails closed')
  let emptyReadyRejected = false
  try {
    parseState({
      version: 1, usage: {}, records: [{
        sessionId: 's1', turn: 1, seq: 1, status: 'ready', questions: [], createdAt: 1,
      }],
    })
  } catch { emptyReadyRejected = true }
  check(emptyReadyRejected, 'ready records require at least one question')
  check(emptyUsage().calls === 0, 'empty usage helper remains available')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — follow-up store defaults, persistence, retention, lookup and corruption boundaries passed')
