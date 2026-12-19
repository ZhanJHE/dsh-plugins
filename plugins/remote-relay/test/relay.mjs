/**
 * Remote-relay pure event analysis, durable store, feed protocol and loopback
 * bridge checks.
 * Run: node plugins/remote-relay/test/relay.mjs
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyzeRequest, assistantText, contentText } from '../events.js'
import { startBridge } from '../bridge.js'
import { parseEndpoint, readEndpoint } from '../cli-lib.js'
import { clipTerminalText, sanitizeTerminal } from '../../../shared/terminal-text.js'
import {
  createRelayStore, feedHandshake, normalizeRecord, pruneRecords, FEED_FILE, LEDGER_FILE,
  MAX_RELAY_RECORDS, TERMINAL_RETENTION_MS,
} from '../store.js'

const req = 'relay-request-test'
const base = [
  { seq: 0, type: 'turn/start', data: { turn: 1 } },
  { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: 'old' }], source: { kind: 'user', rpcId: 'old' } } },
  { seq: 2, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'old reply' }] } } },
  { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
]
assert.equal(analyzeRequest(base, req).status, 'queued', 'unknown request is queued')
assert.equal(analyzeRequest(base, req).completed, false, 'an unrelated older turn never completes this request')
assert.equal(contentText([{ type: 'text', text: 'a' }, { type: 'image', data: 'x' }, { type: 'text', text: 'b' }]), 'a\nb')
assert.equal(assistantText({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: ' hi ' }] } } }), 'hi')
const hostile = '\x1b]52;c;ZGF0YQ==\x07ok\x1b[31m red\x1b[0m\u202e'
assert.equal(sanitizeTerminal(hostile), 'ok red')
assert.equal(clipTerminalText('x\x1b[2Jy'.repeat(5), 5), 'xyxy…')

const queued = [...base,
  { seq: 4, type: 'turn/start', data: { turn: 2 } },
  { seq: 5, type: 'user/message', data: { content: [{ type: 'text', text: 'do it' }], source: { kind: 'user', rpcId: req } } },
]
const running = analyzeRequest(queued, req)
assert.equal(running.status, 'running')
assert.equal(running.admitted, true)
assert.equal(running.completed, false)

const done = analyzeRequest([...queued,
  { seq: 6, type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: 'result' }] } } },
  { seq: 7, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
], req)
assert.equal(done.status, 'completed')
assert.equal(done.ok, true)
assert.equal(done.text, 'result')
assert.equal(done.turn, 2)

const failed = analyzeRequest([...queued,
  { seq: 6, type: 'turn/end', data: { turn: 2, reason: { kind: 'error', error: { message: 'boom' } } } },
], req)
assert.equal(failed.status, 'failed')
assert.equal(failed.reason, 'error')
assert.equal(failed.admitted, true)

// ---- Durable inbox lifecycle: queued -> canceled / cleared / blocked ----
const inboxMessage = (id, requestId, text = 'relay input') => ({
  id,
  role: 'user',
  source: { kind: 'user', rpcId: requestId },
  content: [{ type: 'text', text }],
})
const inserted = (seq, message, target = 'next-turn') => ({
  seq, type: 'agent/inbox/spliced',
  data: { target, start: 0, inserted: [message] },
})
const claimed = (seq, message, target = 'next-turn') => ({
  seq, type: 'agent/inbox/spliced',
  data: { target, start: 0, removedCount: 1, inserted: [] },
})

// Queued then removed with outcome canceled (single-item remove or clear).
{
  const message = inboxMessage('m-cancel', 'req-cancel')
  const result = analyzeRequest([
    inserted(0, message),
    { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } },
  ], 'req-cancel')
  assert.equal(result.status, 'cancelled')
  assert.equal(result.completed, true)
  assert.equal(result.admitted, false)
  assert.equal(result.found, true)
  assert.equal(result.reason, 'canceled')
  assert.equal(result.endSeq, 1)
  assert.equal(analyzeRequest([inserted(0, message)], 'req-cancel').status, 'queued')
}

// Clear empties next-step first, then next-turn; only our rpcId is terminal.
{
  const ours = inboxMessage('m-clear-ours', 'req-clear')
  const queuedTurn = inboxMessage('m-clear-turn', 'req-clear-other')
  const log = [
    inserted(0, ours, 'next-step'),
    inserted(1, queuedTurn, 'next-turn'),
    { seq: 2, type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } },
    { seq: 3, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } },
  ]
  const result = analyzeRequest(log, 'req-clear')
  assert.equal(result.status, 'cancelled')
  assert.equal(result.completed, true)
  assert.equal(result.reason, 'canceled')
  assert.equal(result.endSeq, 2)
  assert.equal(analyzeRequest(log, 'req-clear-other').status, 'cancelled')
  assert.equal(analyzeRequest(log, 'req-clear-wholly-other').status, 'queued')
}

// Editing a queued message replaces it with the same id and must not cancel it.
{
  const message = inboxMessage('m-edit', 'req-edit', 'before')
  const edited = { ...message, content: [{ type: 'text', text: 'after' }] }
  const result = analyzeRequest([
    inserted(0, message),
    { seq: 1, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [edited], outcome: 'canceled' } },
  ], 'req-edit')
  assert.equal(result.status, 'queued')
  assert.equal(result.completed, false)
}

// Claimed for a proposed step, then pre-step rejects => failed blocked, not
// stuck in running/queued and not completed by an older turn.
{
  const message = inboxMessage('m-blocked', 'req-blocked')
  const log = [
    ...base,
    { seq: 4, type: 'turn/start', data: { turn: 2 } },
    inserted(5, message),
    claimed(6, message),
    { seq: 7, type: 'request/context', data: { provider: 'mock', model: 'mock' } },
    { seq: 8, type: 'turn/end', data: { turn: 2, reason: { kind: 'blocked' } } },
  ]
  const result = analyzeRequest(log, 'req-blocked')
  assert.equal(result.status, 'failed')
  assert.equal(result.ok, false)
  assert.equal(result.completed, true)
  assert.equal(result.admitted, false)
  assert.equal(result.reason, 'blocked')
  assert.equal(result.turn, 2)
  assert.equal(result.endSeq, 8)
}

// Claimed message waiting for an unopened step is running, not queued.
{
  const message = inboxMessage('m-claiming', 'req-claiming')
  const result = analyzeRequest([
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    inserted(1, message),
    claimed(2, message),
  ], 'req-claiming')
  assert.equal(result.status, 'running')
  assert.equal(result.completed, false)
  assert.equal(result.claimed, true)
  assert.equal(result.admitted, false)
}

// A claim returned to the queue after a keep-inbox cancel stays queued.
{
  const message = inboxMessage('m-return', 'req-return')
  const result = analyzeRequest([
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    inserted(1, message),
    claimed(2, message),
    { seq: 3, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [message] } },
    { seq: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted' } } },
  ], 'req-return')
  assert.equal(result.status, 'queued')
  assert.equal(result.completed, false)
  assert.equal(result.found, true)
}

// Stop clearing the queue during pre-step discards the unadmitted claim.
{
  const message = inboxMessage('m-stop-claim', 'req-stop-claim')
  const result = analyzeRequest([
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    inserted(1, message),
    claimed(2, message),
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted' } } },
  ], 'req-stop-claim')
  assert.equal(result.status, 'cancelled')
  assert.equal(result.completed, true)
  assert.equal(result.admitted, false)
  assert.equal(result.reason, 'aborted')
}

// Durable/live-shaped agent/inbox/claimed events are also understood.
{
  const message = inboxMessage('m-claimed-event', 'req-claimed-event')
  const result = analyzeRequest([
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'agent/inbox/claimed', data: { message, turn: 1 } },
    { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'blocked' } } },
  ], 'req-claimed-event')
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'blocked')
  assert.equal(result.completed, true)
}

// Claimed then admitted user message uses only its own turn for the answer.
{
  const message = inboxMessage('m-admit', 'req-admit')
  const log = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    inserted(1, message),
    claimed(2, message),
    { seq: 3, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 4, type: 'user/message', data: message },
  ]
  assert.equal(analyzeRequest(log, 'req-admit').status, 'running')
  const result = analyzeRequest([
    ...log,
    { seq: 5, type: 'assistant/message', data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'own answer' }] } } },
    { seq: 6, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 7, type: 'turn/start', data: { turn: 2 } },
    { seq: 8, type: 'assistant/message', data: { turn: 2, step: 1, message: { content: [{ type: 'text', text: 'later answer' }] } } },
    { seq: 9, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
  ], 'req-admit')
  assert.equal(result.status, 'completed')
  assert.equal(result.text, 'own answer')
  assert.equal(result.turn, 1)
}

// ---- Durable store cap, retention and normalization ----
{
  const now = 10_000_000_000
  const raw = normalizeRecord({
    requestId: 'r-meta', targetSessionId: 'target', title: 'Title', createdAt: now, status: 'completed',
    completed: true, completedAt: now, observedByRelay: true, notifiedRelay: true,
    resultText: 'must not persist', prompt: 'must not persist', content: [{ type: 'text', text: 'secret' }],
  })
  assert.equal(raw.requestId, 'r-meta')
  assert.equal('resultText' in raw, false)
  assert.equal('prompt' in raw, false)
  assert.equal('content' in raw, false)
  assert.equal(raw.status, 'completed')
  assert.equal(raw.targetSessionId, 'target')
  assert.deepEqual(Object.keys(raw).sort(), [
    'admitted', 'completed', 'completedAt', 'createdAt', 'notifiedCli', 'notifiedRelay',
    'observedByRelay', 'reason', 'requestId', 'status', 'targetSessionId', 'title',
  ].filter(key => key !== 'reason'))

  const terminals = Array.from({ length: MAX_RELAY_RECORDS + 5 }, (_, index) => ({
    requestId: `t-${index}`, targetSessionId: 'target', title: '', createdAt: now - 1000 - index,
    status: 'completed', completed: true, completedAt: now - 1000 - index, admitted: true,
    observedByRelay: false, notifiedCli: true, notifiedRelay: true,
  }))
  const active = {
    requestId: 'active', targetSessionId: 'target', title: '', createdAt: now, status: 'queued',
    completed: false, admitted: false, observedByRelay: false, notifiedCli: false, notifiedRelay: false,
  }
  const pruned = pruneRecords([...terminals, active], now)
  assert.equal(pruned.length, MAX_RELAY_RECORDS, 'table is capped at 200')
  assert.ok(pruned.some(item => item.requestId === 'active'), 'active work is never evicted')
  assert.equal(pruned.some(item => item.requestId === `t-${MAX_RELAY_RECORDS + 4}`), false, 'oldest terminal is evicted first')

  const expired = {
    requestId: 'expired', targetSessionId: 'target', title: '', createdAt: now - TERMINAL_RETENTION_MS - 1,
    status: 'completed', completed: true, completedAt: now - TERMINAL_RETENTION_MS - 1, admitted: true,
    observedByRelay: false, notifiedCli: true, notifiedRelay: true,
  }
  const fresh = { ...expired, requestId: 'fresh', createdAt: now - 1000, completedAt: now - 1000 }
  const kept = pruneRecords([expired, fresh, active], now)
  assert.deepEqual(kept.map(item => item.requestId).sort(), ['active', 'fresh'])
}

// ---- Feed cursor protocol: same epoch increments, epoch reset, retention gap ----
{
  const view = { epoch: 'epoch-1', cursor: 5, events: [2, 3, 4, 5].map(id => ({ id, kind: 'assistant', text: `m${id}` })) }
  const incremental = feedHandshake(view, 'epoch-1', 3)
  assert.equal(incremental.reset, false)
  assert.equal(incremental.gap, false)
  assert.deepEqual(incremental.events.map(item => item.id), [4, 5])
  assert.equal(incremental.cursor, 5)
  assert.equal(incremental.oldestEventId, 2)

  const atTail = feedHandshake(view, 'epoch-1', 5)
  assert.equal(atTail.reset, false)
  assert.equal(atTail.gap, false)
  assert.deepEqual(atTail.events, [])

  const gapless = feedHandshake(view, 'epoch-1', 1)
  assert.equal(gapless.gap, false, 'cursor immediately before the retained window is complete')
  assert.deepEqual(gapless.events.map(item => item.id), [2, 3, 4, 5])

  const gap = feedHandshake(view, 'epoch-1', 0)
  assert.equal(gap.reset, true)
  assert.equal(gap.gap, true)
  assert.equal(gap.oldestEventId, 2)
  assert.equal(gap.oldest, 2)
  assert.deepEqual(gap.lost, { from: 1, to: 1, count: 1 })
  assert.deepEqual(gap.events.map(item => item.id), [2, 3, 4, 5])

  const reset = feedHandshake(view, 'epoch-old', 5)
  assert.equal(reset.reset, true)
  assert.equal(reset.gap, false)
  assert.equal(reset.epoch, 'epoch-1')
  assert.deepEqual(reset.events.map(item => item.id), [2, 3, 4, 5], 'epoch change replays retained events instead of returning an empty tail jump')
  assert.equal(reset.cursor, 5)

  const resetGap = feedHandshake(view, 'epoch-old', 0)
  assert.equal(resetGap.reset, true)
  assert.equal(resetGap.gap, true)
  assert.deepEqual(resetGap.lost, { from: 1, to: 1, count: 1 })

  const ahead = feedHandshake(view, 'epoch-1', 6)
  assert.equal(ahead.reset, true)
  assert.equal(ahead.gap, false)
  assert.equal(ahead.events.length, 4)

  const empty = feedHandshake({ epoch: 'epoch-2', cursor: 0, events: [] }, '', 0)
  assert.equal(empty.reset, true)
  assert.equal(empty.gap, false)
  assert.deepEqual(empty.events, [])
  assert.equal(empty.cursor, 0)
}

// Store roundtrip: ledger strips result text, feed keeps ids/cursor/events.
{
  const dir = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-store-'))
  try {
    const first = createRelayStore({ dir, epoch: 'epoch-a', logger: { error() {} } })
    await first.saveLedger([{
      requestId: 'ledger-1', targetSessionId: 'target', title: 'T', createdAt: 1, status: 'completed',
      completed: true, completedAt: 2, admitted: true, observedByRelay: false, notifiedCli: true,
      notifiedRelay: false, resultText: 'do not save me', prompt: 'do not save me either',
    }])
    await first.saveFeed([
      { id: 7, at: '2026-01-01T00:00:00.000Z', kind: 'user', text: 'hello' },
      { id: 8, at: '2026-01-01T00:00:01.000Z', kind: 'completion', requestId: 'ledger-1', text: 'done' },
    ], 8)
    await first.flush()
    const ledgerFile = JSON.parse(readFileSync(join(dir, LEDGER_FILE), 'utf8'))
    assert.equal(ledgerFile.version, 1)
    assert.equal(ledgerFile.records[0].status, 'completed')
    assert.equal(JSON.stringify(ledgerFile).includes('do not save me'), false, 'ledger never stores prompt or result text')
    const feedFile = JSON.parse(readFileSync(join(dir, FEED_FILE), 'utf8'))
    assert.equal(feedFile.epoch, 'epoch-a')
    assert.equal(feedFile.cursor, 8)
    assert.equal(feedFile.events.length, 2)

    const second = createRelayStore({ dir, epoch: 'epoch-b', logger: { error() {} } })
    const loaded = await second.load()
    assert.equal(loaded.records[0].requestId, 'ledger-1')
    assert.equal(loaded.events.length, 2)
    assert.equal(loaded.cursor, 8)
    // New activation: stable ids continue after the persisted tail, new epoch forces replay.
    const handshake = feedHandshake({
      epoch: 'epoch-b', cursor: loaded.cursor + 1,
      events: [...loaded.events, { id: 9, kind: 'assistant', text: 'after restart' }],
    }, 'epoch-a', loaded.cursor)
    assert.equal(handshake.reset, true)
    assert.equal(handshake.gap, false)
    assert.deepEqual(handshake.events.map(item => item.id), [7, 8, 9])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Endpoint parser must reject anything that is not a loopback HTTP endpoint.
assert.throws(() => parseEndpoint(JSON.stringify({ version: 1, url: 'http://10.0.0.2:80', token: 'x'.repeat(64) })))
assert.throws(() => parseEndpoint(JSON.stringify({ version: 1, url: 'https://127.0.0.1:80', token: 'x'.repeat(64) })))
assert.throws(() => parseEndpoint(JSON.stringify({ version: 1, url: 'http://localhost:80', token: 'x'.repeat(64) })))
const dir = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-'))
try {
  const file = join(dir, 'endpoint.json')
  writeFileSync(file, JSON.stringify({ version: 1, url: 'http://127.0.0.1:43123', token: 'a'.repeat(64) }))
  assert.equal(readEndpoint(file).url, 'http://127.0.0.1:43123')
  assert.throws(() => readEndpoint(join(dir, 'missing.json')))
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// ---- Loopback bridge: token, origin, handshake protocol ----
const bridgeLog = []
const statusHandshakes = []
const updateHandshakes = []
const bridgeFeed = [2, 3, 4, 5].map(id => ({ id, kind: 'assistant', text: `m${id}` }))
const bridge = await startBridge({
  async getStatus(handshake) {
    statusHandshakes.push(handshake)
    if (handshake.epoch !== undefined || handshake.after !== undefined) {
      return { relaySessionId: 's1', ...feedHandshake({ epoch: 'e1', cursor: 5, events: bridgeFeed }, handshake.epoch, handshake.after ?? 0) }
    }
    return { relaySessionId: 's1', epoch: 'e1', cursor: 5 }
  },
  async sendMessage(text) { bridgeLog.push(text); return { requestId: 'r1' } },
  async getUpdates(handshake) {
    updateHandshakes.push(handshake)
    return feedHandshake({ epoch: 'e1', cursor: 5, events: bridgeFeed }, handshake.epoch, handshake.after)
  },
})
try {
  const headers = { authorization: `Bearer ${bridge.token}` }
  assert.equal((await fetch(`${bridge.url}/v1/status`)).status, 401, 'missing token is rejected')
  assert.equal((await fetch(`${bridge.url}/v1/status`, { headers: { authorization: 'Bearer wrong' } })).status, 401)
  const status = await (await fetch(`${bridge.url}/v1/status`, { headers })).json()
  assert.equal(status.ok, true)
  assert.equal(status.relaySessionId, 's1')
  assert.equal(status.epoch, 'e1')
  assert.equal(bridge.token in status, false, 'status does not leak token')
  assert.deepEqual(statusHandshakes[0], {}, 'plain status sends an empty handshake')

  const handshakeStatus = await (await fetch(`${bridge.url}/v1/status?epoch=e0&after=4`, { headers })).json()
  assert.equal(handshakeStatus.reset, true)
  assert.equal(handshakeStatus.gap, false)
  assert.equal(handshakeStatus.events.length, 4)
  assert.deepEqual(statusHandshakes.at(-1), { epoch: 'e0', after: 4 })

  const gapStatus = await (await fetch(`${bridge.url}/v1/status?epoch=e1&after=0`, { headers })).json()
  assert.equal(gapStatus.gap, true)
  assert.equal(gapStatus.oldestEventId, 2)
  assert.deepEqual(gapStatus.lost, { from: 1, to: 1, count: 1 })

  const post = await fetch(`${bridge.url}/v1/messages`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' }),
  })
  assert.equal(post.status, 200)
  assert.equal((await post.json()).requestId, 'r1')
  assert.deepEqual(bridgeLog, ['hello'])

  const updates = await (await fetch(`${bridge.url}/v1/updates?after=4&epoch=e1`, { headers })).json()
  assert.equal(updates.events.length, 1)
  assert.equal(updates.events[0].text, 'm5')
  assert.equal(updates.reset, false)
  assert.deepEqual(updateHandshakes.at(-1), { after: 4, epoch: 'e1' })

  const epochReset = await (await fetch(`${bridge.url}/v1/updates?after=5&epoch=e-old`, { headers })).json()
  assert.equal(epochReset.reset, true)
  assert.equal(epochReset.events.length, 4)
  assert.equal(epochReset.cursor, 5)

  const legacyUpdates = await (await fetch(`${bridge.url}/v1/updates?after=3`, { headers })).json()
  assert.equal(legacyUpdates.reset, false)
  assert.equal(legacyUpdates.events.length, 2)
  assert.equal(updateHandshakes.at(-1).epoch, undefined)

  const badAfter = await fetch(`${bridge.url}/v1/updates?after=-1`, { headers })
  assert.equal(badAfter.status, 400)
  const badEpoch = await fetch(`${bridge.url}/v1/updates?after=0&epoch=${'x'.repeat(129)}`, { headers })
  assert.equal(badEpoch.status, 400)
  const badStatusAfter = await fetch(`${bridge.url}/v1/status?after=abc`, { headers })
  assert.equal(badStatusAfter.status, 400)

  const bad = await fetch(`${bridge.url}/v1/messages`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ text: ' ' }),
  })
  assert.equal(bad.status, 400)
  const origin = await fetch(`${bridge.url}/v1/status`, { headers: { ...headers, origin: 'https://evil.example' } })
  assert.equal(origin.status, 403, 'browser origin is rejected even with a token')
  const leaked = JSON.stringify(updates) + JSON.stringify(epochReset) + JSON.stringify(handshakeStatus)
  assert.equal(leaked.includes(bridge.token), false, 'feed responses never include the bearer token')
} finally {
  await bridge.close()
}

// ---- CLI handshake: replay retained events, gap warning, restart reset ----
{
  const home = mkdtempSync(join(tmpdir(), 'dsh-remote-relay-cli-'))
  const suiteDir = join(home, 'ck-plugin-suite')
  mkdirSync(suiteDir, { recursive: true })
  const endpointFile = join(suiteDir, 'remote-relay-endpoint.json')
  const writeEndpoint = active => writeFileSync(endpointFile, JSON.stringify({
    version: 1, url: active.url, token: active.token, pid: process.pid, at: new Date().toISOString(),
  }))
  const stamp = () => new Date().toISOString()
  let view = {
    epoch: 'epoch-1',
    cursor: 3,
    events: [1, 2, 3].map(id => ({ id, at: stamp(), kind: 'assistant', text: `保留消息 ${id}` })),
  }
  const sent = []
  const handlers = {
    async getStatus(handshake) {
      if (handshake && (handshake.epoch !== undefined || handshake.after !== undefined)) {
        return { relaySessionId: 'relay', ...feedHandshake(view, handshake.epoch, handshake.after ?? 0) }
      }
      return { relaySessionId: 'relay', epoch: view.epoch, cursor: view.cursor }
    },
    async getUpdates(handshake) {
      return feedHandshake(view, handshake.epoch, handshake.after ?? 0)
    },
    async sendMessage(text) {
      sent.push(text)
      return { requestId: 'rq', sessionId: 'relay' }
    },
  }
  let active = await startBridge(handlers)
  writeEndpoint(active)
  const child = spawn(process.execPath, [fileURLToPath(new URL('../cli.mjs', import.meta.url))], {
    env: { ...process.env, DSH_HOME: home },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const waitForText = async (text, timeout = 8000) => {
    const deadline = Date.now() + timeout
    while (!stdout.includes(text) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    if (!stdout.includes(text)) {
      throw new Error(`CLI output did not include "${text}"\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`)
    }
  }
  const exited = new Promise(resolve => { child.once('exit', code => resolve(code)) })
  try {
    await waitForText('正在重放当前保留的 3 条消息')
    await waitForText('助理> 保留消息 3')

    // Same epoch, cursor older than the sliding window: gap + lost range.
    view = {
      epoch: 'epoch-1',
      cursor: 12,
      events: [8, 9, 10, 11, 12].map(id => ({ id, at: stamp(), kind: 'assistant', text: `窗口消息 ${id}` })),
    }
    await waitForText('有消息已过期无法补全')
    await waitForText('#4–#7')
    await waitForText('窗口消息 12')

    // Restart: new port/token/epoch. The CLI re-reads the endpoint, hands its
    // old epoch/cursor, replays retained events and adopts the new epoch.
    await active.close()
    view = {
      epoch: 'epoch-2',
      cursor: 13,
      events: [...view.events, {
        id: 13, at: stamp(), kind: 'completion', requestId: 'rq-restart', sessionId: 'target',
        title: '目标任务', status: 'completed', reason: 'completed', text: '重启后的结果',
      }],
    }
    active = await startBridge(handlers)
    writeEndpoint(active)
    await waitForText('DSH 已重启或重载', 10000)
    await waitForText('重启后的结果')

    child.stdin.write('来自远程终端的消息\n')
    const sendDeadline = Date.now() + 3000
    while (sent.length === 0 && Date.now() < sendDeadline) await new Promise(resolve => setTimeout(resolve, 25))
    assert.deepEqual(sent, ['来自远程终端的消息'])
    child.stdin.write('/exit\n')
    child.stdin.end()
    const exitCode = await Promise.race([
      exited,
      new Promise(resolve => setTimeout(() => resolve('timeout'), 5000)),
    ])
    assert.equal(exitCode, 0, `CLI exits cleanly\n${stderr}`)
  } finally {
    child.kill()
    await active.close().catch(() => {})
    rmSync(home, { recursive: true, force: true })
  }
}
console.log('OK — remote-relay event analysis, inbox lifecycle, store/feed protocol, CLI handshake, endpoint validation and token bridge checks passed')
