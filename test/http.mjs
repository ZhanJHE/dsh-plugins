/**
 * Real node:http checks for the shared JSON request helper and the secure
 * route wrapper. Mock request objects hide chunk boundaries and socket state,
 * so these cases go through an actual HTTP server and fetch client.
 * Run: node test/http.mjs
 */
import http from 'node:http'
import assert from 'node:assert/strict'
import { readJsonBody, registerSecureRoute, sendJson, sendRequestBodyFailure } from '../shared/http.js'

const routes = []
const ctx = {
  effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  get(name) { return name === 'webServer' ? { register(route) { routes.push(route); return () => {} } } : undefined },
}

registerSecureRoute(ctx, {
  kind: 'exact',
  path: '/echo',
  handler: async (req, res) => {
    try {
      const body = await readJsonBody(req, 32)
      sendJson(res, 200, { ok: true, body })
    } catch (error) {
      sendRequestBodyFailure(res, error)
    }
  },
})
registerSecureRoute(ctx, {
  kind: 'exact',
  path: '/raw',
  handler: async (req, res) => {
    // Direct helper without a catch: the wrapper adds the 413/400 response.
    const body = await readJsonBody(req, 16)
    sendJson(res, 200, { ok: true, body })
  },
})

const route = pattern => routes.find(item => item.path === pattern)
const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  const selected = route(path)
  if (selected === undefined) { res.statusCode = 404; res.end(); return }
  void selected.handler(req, res)
})

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

async function post(path, body, headers = { 'content-type': 'application/json' }) {
  const text = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  return fetch(`${base}${path}`, { method: 'POST', headers, body: text })
}

async function postSplit(path, chunks, headers = { 'content-type': 'application/json' }) {
  // A raw socket lets the chunks arrive as separate reads from the server.
  const port = server.address().port
  return await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: { ...headers, 'content-length': Buffer.concat(chunks).length } }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }))
    })
    req.on('error', reject)
    let index = 0
    const sendNext = () => {
      if (index >= chunks.length) { req.end(); return }
      req.write(chunks[index])
      index += 1
      setTimeout(sendNext, 5)
    }
    sendNext()
  })
}

try {
  // A multibyte character split across TCP reads must survive byte-for-byte.
  const chinese = JSON.stringify({ text: '中文数据' })
  for (let cut = 1; cut < Buffer.byteLength(chinese); cut += 1) {
    const bytes = Buffer.from(chinese, 'utf8')
    const answer = await postSplit('/echo', [bytes.subarray(0, cut), bytes.subarray(cut)])
    assert.equal(answer.status, 200)
    assert.deepEqual(JSON.parse(answer.body), { ok: true, body: { text: '中文数据' } })
  }
  const emoji = JSON.stringify({ text: 'emoji 😀 ok' })
  const emojiBytes = Buffer.from(emoji, 'utf8')
  const emojiPart = emoji.indexOf('😀')
  const emojiStart = Buffer.from(emoji.slice(0, emojiPart), 'utf8').length
  const emojiAnswer = await postSplit('/echo', [emojiBytes.subarray(0, emojiStart + 2), emojiBytes.subarray(emojiStart + 2)])
  assert.equal(JSON.parse(emojiAnswer.body).body.text, 'emoji 😀 ok')

  // 32 is the limit of /echo; exact size works, one byte over answers 413 JSON.
  const exact = JSON.stringify({ x: 'a'.repeat(32 - 8) })
  assert.equal(Buffer.byteLength(exact), 32)
  const exactAnswer = await post('/echo', exact)
  assert.equal(exactAnswer.status, 200)
  assert.equal((await exactAnswer.json()).body.x.length, 24)
  const over = JSON.stringify({ x: 'a'.repeat(200) })
  const overAnswer = await post('/echo', over)
  assert.equal(overAnswer.status, 413)
  const overBody = await overAnswer.json()
  assert.equal(overBody.ok, false)
  assert.equal(overBody.code, 'body-too-large')
  assert.equal(typeof overBody.message, 'string')
  assert.equal(overBody.error, overBody.message)
  assert.equal(overAnswer.headers.get('connection'), 'close')

  // A wrapper-handled rejection (no explicit body catch) still answers 413 JSON.
  const rawAnswer = await post('/raw', JSON.stringify({ long: 'b'.repeat(64) }))
  assert.equal(rawAnswer.status, 413)
  assert.equal((await rawAnswer.json()).code, 'body-too-large')

  // An oversized body with a very large Content-Length must not buffer to the end.
  const big = JSON.stringify({ data: 'c'.repeat(256 * 1024) })
  const bigAnswer = await post('/echo', big)
  assert.equal(bigAnswer.status, 413)
  assert.equal((await bigAnswer.json()).code, 'body-too-large')

  // Small valid bodies: empty object and malformed JSON.
  assert.deepEqual((await (await post('/echo', '')).json()).body, {})
  assert.equal((await post('/echo', '{ bad json')).status, 400)
  assert.equal((await post('/echo', '[]')).status, 400)
  assert.equal((await post('/echo', 'null')).status, 400)

  // JSON media type parameters are fine; lookalike types are refused.
  const charset = await post('/echo', { ok: 1 }, { 'content-type': 'application/json; charset=utf-8' })
  assert.equal(charset.status, 200)
  assert.equal((await post('/echo', { ok: 1 }, { 'content-type': 'application/jsonp' })).status, 415)
  assert.equal((await post('/echo', { ok: 1 }, { 'content-type': 'text/json' })).status, 415)

  // The raw helper rejects non-object JSON at its own boundary.
  const { EventEmitter } = await import('node:events')
  const arrayRequest = new EventEmitter()
  const arrayRejection = readJsonBody(arrayRequest)
  arrayRequest.emit('data', Buffer.from('[]'))
  arrayRequest.emit('end')
  await assert.rejects(arrayRejection, error => error.code === 'bad-request')
  const emitter = new EventEmitter()
  const rejection = readJsonBody(emitter, 4)
  emitter.emit('data', Buffer.from('12345'))
  await assert.rejects(rejection, error => error.code === 'body-too-large' && error.status === 413)
  console.log('OK — shared HTTP JSON parsing, chunk boundaries, size limit, 413 and media type checks passed')
} finally {
  server.closeAllConnections?.()
  await new Promise(resolve => server.close(resolve))
}
