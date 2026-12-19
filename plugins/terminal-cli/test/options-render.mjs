import assert from 'node:assert/strict'
import { HELP, parseArgs, parseDuration, parseModelChoice } from '../options.js'
import { createRequestTracker } from '../exec-events.js'
import {
  clip, contentText, formatTurnEnd, modelList, optionList, readNdjson, renderTable,
  sanitizeTerminal, stripRecommendedForTest,
} from './helpers.mjs'

assert.equal(parseArgs(['--help']).help, true)
assert.equal(parseArgs(['exec', '--json', '-m', 'p/m', 'fix', 'it']).command, 'exec')
const exec = parseArgs(['exec', '--json', '-m', 'p/m', 'fix', 'it'])
assert.deepEqual(exec.prompt, ['fix', 'it'])
assert.equal(exec.model, 'p/m')
assert.equal(exec.json, true)
assert.equal(parseArgs(['exec', 'resume', 'abc', 'continue']).resume, 'abc')
assert.equal(parseArgs(['--resume']).resumeRequested, true)
assert.equal(parseArgs(['--fork', 'abc']).fork, 'abc')
assert.equal(parseArgs(['--yolo']).error.includes('DSH'), true)
assert.equal(parseArgs(['--resume', 'a', '--last']).error.includes('--last'), true)
assert.equal(HELP.includes('--timeout'), true)
assert.equal(parseDuration('500ms'), 500)
assert.equal(parseDuration('30s'), 30000)
assert.equal(parseDuration('5m'), 300000)
assert.equal(parseDuration('2h'), 7200000)
assert.equal(parseDuration('30'), 30000)
assert.equal(parseDuration('0'), null)
assert.equal(parseDuration('1.5s'), null)
assert.equal(parseDuration('2d'), null)
assert.equal(parseDuration(''), null)
assert.equal(parseArgs(['exec', 'hello']).timeoutMs, 0)
assert.equal(parseArgs(['exec', 'hello']).takeover, false)
assert.equal(parseArgs(['exec', '--timeout', '30s', 'hello']).timeoutMs, 30000)
assert.equal(parseArgs(['exec', '--timeout=2m', 'hello']).timeoutMs, 120000)
assert.equal(parseArgs(['exec', '--timeout', '500ms', 'hello']).timeoutMs, 500)
assert.match(parseArgs(['exec', '--timeout', '0', 'hello']).error, /--timeout/u)
assert.match(parseArgs(['exec', '--timeout=']).error, /--timeout/u)
assert.match(parseArgs(['--timeout', '5s', 'hello']).error, /只用于/u)

assert.deepEqual(parseModelChoice('p/m', []), { provider: 'p', model: 'm' })
assert.equal(parseModelChoice('m', [{ provider: 'p', model: 'm' }]).provider, 'p')
assert.match(parseModelChoice('m', [{ provider: 'p', model: 'm' }, { provider: 'q', model: 'm' }]).error, /多个提供商/u)

const message = requestId => ({
  id: `m-${requestId}`, role: 'user', content: [{ type: 'text', text: requestId }],
  source: { kind: 'user', rpcId: requestId },
})
const event = (seq, type, data) => ({ seq, type, data })

// A queued request follows inbox position shifts, ignores earlier turns and
// binds only when its own user/message is admitted into an open turn.
const queuedTracker = createRequestTracker('exec-own-1')
assert.equal(queuedTracker.state, 'awaiting')
assert.equal(queuedTracker.observe(event(1, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message('other-a')] })), null)
assert.equal(queuedTracker.observe(event(2, 'agent/inbox/spliced', { target: 'next-turn', start: 1, inserted: [message('exec-own-1')] })), null)
assert.equal(queuedTracker.state, 'queued')
assert.equal(queuedTracker.position, 1)
assert.equal(queuedTracker.observe(event(3, 'turn/start', { turn: 1 })), null)
assert.equal(queuedTracker.observe(event(4, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] })), null)
assert.equal(queuedTracker.position, 0, 'removing an earlier item shifts our queue position')
assert.equal(queuedTracker.observe(event(5, 'user/message', message('other-a'))), null)
assert.equal(queuedTracker.observe(event(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } })), null)
assert.equal(queuedTracker.bound, false)
assert.equal(queuedTracker.observe(event(7, 'turn/start', { turn: 2 })), null)
assert.equal(queuedTracker.observe(event(8, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] })), null)
assert.equal(queuedTracker.state, 'claimed')
assert.equal(queuedTracker.claimedTurn, 2)
assert.equal(queuedTracker.observe(event(9, 'step/start', { turn: 2, step: 1 })), null)
const bound = queuedTracker.observe(event(10, 'user/message', message('exec-own-1')))
assert.equal(bound.type, 'bound')
assert.equal(bound.turn, 2)
assert.equal(bound.turnStartSeq, 7)
assert.equal(queuedTracker.bound, true)
assert.equal(queuedTracker.observe(event(11, 'turn/end', { turn: 1, reason: { kind: 'completed' } })), null)
const completed = queuedTracker.observe(event(12, 'turn/end', { turn: 2, reason: { kind: 'completed' } }))
assert.equal(completed.type, 'completed')
assert.equal(completed.kind, 'completed')
assert.equal(queuedTracker.state, 'done')
assert.equal(queuedTracker.turnEnd.seq, 12)

// An in-place edit (canceled splice with a replacement) keeps the request;
// a cancellation that leaves nothing behind fails immediately.
const editedTracker = createRequestTracker('exec-own-2')
editedTracker.observe(event(1, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message('exec-own-2')] }))
assert.equal(editedTracker.observe(event(2, 'agent/inbox/spliced', {
  target: 'next-turn', start: 0, removedCount: 1, inserted: [{ ...message('exec-own-2'), id: 'edited' }], outcome: 'canceled',
})), null)
assert.equal(editedTracker.state, 'queued')
assert.equal(editedTracker.messageId, 'edited')
const canceled = editedTracker.observe(event(3, 'agent/inbox/spliced', {
  target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled',
}))
assert.equal(canceled.type, 'failed')
assert.equal(canceled.code, 'inbox-canceled')
assert.equal(editedTracker.failed, true)
assert.equal(editedTracker.observe(event(4, 'turn/start', { turn: 1 })), null)

// A claim whose turn closes before our user/message is a pre-step rejection.
const blockedTracker = createRequestTracker('exec-own-3')
blockedTracker.observe(event(1, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message('exec-own-3')] }))
blockedTracker.observe(event(2, 'turn/start', { turn: 4 }))
blockedTracker.observe(event(3, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }))
const blocked = blockedTracker.observe(event(4, 'turn/end', { turn: 4, reason: { kind: 'blocked' } }))
assert.equal(blocked.type, 'failed')
assert.equal(blocked.code, 'not-admitted')
assert.match(blocked.message, /阻断/u)

// Aborted turns return the claim to next-turn before turn/end; the request
// stays queued and later binds to its real turn.
const returnedTracker = createRequestTracker('exec-own-4')
returnedTracker.observe(event(1, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message('exec-own-4')] }))
returnedTracker.observe(event(2, 'turn/start', { turn: 1 }))
returnedTracker.observe(event(3, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }))
assert.equal(returnedTracker.state, 'claimed')
returnedTracker.observe(event(4, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message('exec-own-4')] }))
assert.equal(returnedTracker.state, 'queued')
assert.equal(returnedTracker.position, 0)
assert.equal(returnedTracker.observe(event(5, 'turn/end', { turn: 1, reason: { kind: 'aborted' } })), null)
returnedTracker.observe(event(6, 'turn/start', { turn: 2 }))
returnedTracker.observe(event(7, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }))
const returnedBound = returnedTracker.observe(event(8, 'user/message', message('exec-own-4')))
assert.equal(returnedBound.type, 'bound')
assert.equal(returnedBound.turn, 2)

// The legacy wrapper shape (`data.message.source`) is still accepted.
const wrappedTracker = createRequestTracker('exec-own-5')
wrappedTracker.observe(event(1, 'turn/start', { turn: 1 }))
assert.equal(wrappedTracker.observe(event(2, 'user/message', { message: message('exec-own-5') })).turn, 1)

assert.equal(sanitizeTerminal('\x1b[31mred\x1b[0m\x1b]52;c;abc\x07\u202eok\u0007'), 'redok')
assert.equal(clip('a'.repeat(20), 10).length, 10)
assert.equal(contentText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'ab')
assert.equal(formatTurnEnd({ data: { reason: 'completed' } }), '回合完成。')
assert.equal(formatTurnEnd({ data: { reason: { kind: 'error', error: { message: 'bad' } } } }), '回合失败：bad')
const catalog = modelList({
  default: { provider: 'p', model: 'm1' },
  routableProviders: ['p'],
  failures: [],
  groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm1', name: 'Model one', reasoning: { efforts: ['low', 'high'] } }] }],
})
assert.equal(catalog.length, 1)
assert.deepEqual(catalog[0], { provider: 'p', model: 'm1', name: 'Model one', reasoningEfforts: ['low', 'high'] })
// The Host returns the normalized DTO; running the same helper over it is idempotent.
assert.deepEqual(modelList(catalog), catalog)
assert.deepEqual(optionList({ options: [{ value: 'custom-key', name: 'Custom label', description: 'Preset' }] })[0], {
  id: 'custom-key', name: 'Custom label', description: 'Preset',
})
assert.match(renderTable([{ a: 'x' }], [{ title: 'A', value: row => row ? row.a : 'A' }]), /A.*\n.*x/u)

const encoder = new TextEncoder()
const body = new ReadableStream({ start(controller) { controller.enqueue(encoder.encode('{"a":1}\n{"b":')); controller.enqueue(encoder.encode('2}\n')); controller.close() } })
const seen = []
await readNdjson(body, value => seen.push(value))
assert.deepEqual(seen, [{ a: 1 }, { b: 2 }])

console.log('OK — terminal-cli options and safe rendering')
