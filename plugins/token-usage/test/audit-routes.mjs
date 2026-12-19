/**
 * Route-level audit verification must use full session events, not the
 * lightweight listEvents records that carry no data.
 * Run: node plugins/token-usage/test/audit-routes.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { foldEvents } from '../scan.js'
import { createRoutes } from '../routes.js'

const scratch = mkdtempSync(join(tmpdir(), 'token-usage-audit-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const events = [
  { seq: 1, time: Date.UTC(2026, 11, 18, 2), type: 'assistant/message', surfaceOp: 'append',
    data: { turn: 1, step: 1, usage: { inputTokens: 10, cacheReadTokens: 20, outputTokens: 30, cacheWriteTokens: 40 },
      message: { source: { provider: 'p1', model: 'm1' }, content: [{ type: 'text', text: 'ok' }] } } },
  { seq: 2, time: Date.UTC(2026, 11, 18, 3), type: 'assistant/message', surfaceOp: 'append',
    data: { turn: 1, step: 2, usage: { inputTokens: 5, cacheReadTokens: 0, outputTokens: 7 },
      message: { source: { provider: 'p1', model: 'm1' }, content: [{ type: 'text', text: 'again' }] } } },
]
const folded = foldEvents(events, { usageFromSeq: 0 })
const state = {
  sessions: new Map([['s1', {
    days: folded.days, inherited: 0, assistantMessages: 2, noUsageMessages: 0,
    unattributedAttempts: folded.unattributedAttempts,
  }]]),
  scanning: false,
  updatedAt: 0,
  remapNeeded: false,
  scan: {},
}
let listEventsCalls = 0
const sessionQuery = {
  async readSession(id) {
    if (id !== 's1') throw new Error('missing')
    return { events, inheritedEventCount: 0 }
  },
  async listEvents() {
    listEventsCalls += 1
    // This is the actual DSH shape: metadata only, no `data`.
    return events.map(event => ({ sessionId: 's1', seq: event.seq, type: event.type, time: event.time, surface: 'current' }))
  },
}
try {
  const routes = createRoutes(null, {
    state,
    endpoints: { keyOf: provider => provider },
    sessionQuery,
    clientErrorFile: join(scratch, 'client.log'),
  })
  const checks = await routes.verifyAudit()
  check(checks.length === 1 && checks[0].error === undefined, 'one verification row is returned')
  const row = checks[0] ?? {}
  check(row.countedTokens === 112 && row.recomputedTokens === 112,
    `full readSession events recompute matching tokens (got ${row.recomputedTokens})`)
  check(row.counted === 2 && row.recomputed === 2, 'request totals also match')
  check(row.assistantMessagesWithUsage === 2 && row.assistantMessagesWithoutUsage === 0,
    'usage coverage sees assistant messages through full events')
  check(row.countedUnattributedAttempts === 0 && row.recomputedUnattributedAttempts === 0,
    'audit verification reports unattributed attempt counts on both paths')
  check(routes.snapshotAudit().unattributedAttempts === 0, 'audit snapshot exposes the unattributed total')
  check(listEventsCalls === 0, 'audit verification does not call lightweight listEvents')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — token-usage audit verification uses full session events')
