/**
 * Remote-relay pure event analysis and loopback bridge checks.
 * Run: node plugins/remote-relay/test/relay.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyzeRequest, assistantText, contentText } from '../events.js'
import { startBridge } from '../bridge.js'
import { parseEndpoint, readEndpoint } from '../cli-lib.js'
import { clipTerminalText, sanitizeTerminal } from '../../../shared/terminal-text.js'

const req = 'relay-request-test'
const base = [
  { seq: 0, type: 'turn/start', data: { turn: 1 } },
  { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: 'old' }], source: { kind: 'user', rpcId: 'old' } } },
  { seq: 2, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'old reply' }] } } },
  { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
]
assert.equal(analyzeRequest(base, req).status, 'queued', 'unknown request is queued')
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

const bridgeLog = []
const bridge = await startBridge({
  async getStatus() { return { relaySessionId: 's1', cursor: 4 } },
  async sendMessage(text) { bridgeLog.push(text); return { requestId: 'r1' } },
  async getUpdates(after) { return { events: [{ id: 5, kind: 'assistant', text: 'ok' }].filter(e => e.id > after), cursor: 5 } },
})
try {
  const headers = { authorization: `Bearer ${bridge.token}` }
  assert.equal((await fetch(`${bridge.url}/v1/status`)).status, 401, 'missing token is rejected')
  assert.equal((await fetch(`${bridge.url}/v1/status`, { headers: { authorization: 'Bearer wrong' } })).status, 401)
  const status = await (await fetch(`${bridge.url}/v1/status`, { headers })).json()
  assert.equal(status.ok, true)
  assert.equal(status.relaySessionId, 's1')
  assert.equal(bridge.token in status, false, 'status does not leak token')
  const post = await fetch(`${bridge.url}/v1/messages`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' }),
  })
  assert.equal(post.status, 200)
  assert.equal((await post.json()).requestId, 'r1')
  assert.deepEqual(bridgeLog, ['hello'])
  const updates = await (await fetch(`${bridge.url}/v1/updates?after=4`, { headers })).json()
  assert.equal(updates.events.length, 1)
  assert.equal(updates.events[0].text, 'ok')
  const bad = await fetch(`${bridge.url}/v1/messages`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ text: ' ' }),
  })
  assert.equal(bad.status, 400)
  const origin = await fetch(`${bridge.url}/v1/status`, { headers: { ...headers, origin: 'https://evil.example' } })
  assert.equal(origin.status, 403, 'browser origin is rejected even with a token')
} finally {
  await bridge.close()
}
console.log('OK — remote-relay event analysis, endpoint validation and token bridge checks passed')
