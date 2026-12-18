/**
 * Session-export route-handler checks with a mocked session-query service.
 * Register/auth behavior stays in shared/http.js and is covered by the control API tests.
 * Run: node plugins/session-export/test/route.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createExportHandler, ROUTE_PATH } from '../index.js'

const logs = new Map()
logs.set('s1', {
  session: { id: 's1', cwd: 'C:\\work\\demo', createdAt: 123 },
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 }, time: 1000 },
    { seq: 1, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '总结一下' }], source: { kind: 'user' } }, time: 1100 },
    { seq: 2, type: 'assistant/message', data: { turn: 1, message: { role: 'assistant', content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '这是回答。' }] } }, time: 1200 },
    { seq: 3, type: 'workspace/changes', data: { turn: 1 }, time: 1300 },
    { seq: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: 5000 },
  ],
})
logs.set('shadowed', {
  session: { id: 'shadowed', cwd: 'C:\\work\\demo', createdAt: 123 },
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 }, time: 1000 },
    { seq: 1, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '已替换的旧问题' }], source: { kind: 'user' } }, time: 1100 },
    { seq: 2, type: 'assistant/message', data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '已隐藏的旧回答' }] } }, time: 1200 },
    { seq: 3, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '压缩检查点' }], source: { kind: 'compact-checkpoint' } }, time: 1300, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 } },
    { seq: 4, type: 'assistant/message', data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '可见的新回答' }] } }, time: 1400 },
    { seq: 5, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: 1500 },
  ],
})

let titleCalls = 0
let titleBehavior = 'title'
let readBehavior = 'normal'
let surfaceBehavior = 'normal'
const sessionQuery = {
  async readSession(id) {
    if (readBehavior === 'unexpected') throw new Error('storage offline')
    if (!logs.has(id)) {
      const error = new Error('session missing')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    }
    return logs.get(id)
  },
  async readSurface(id) {
    if (surfaceBehavior === 'unexpected') throw new Error('surface offline')
    if (!logs.has(id)) {
      const error = new Error('session missing')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    }
    if (surfaceBehavior === 'invalid') return { events: null }
    // Replace-covered messages are absent from the current surface. The route
    // must intersect this set with the raw readSession log.
    return { events: (logs.get(id).events ?? []).filter(event => !(id === 'shadowed' && (event.seq === 1 || event.seq === 2))) }
  },
  async readTitle() {
    titleCalls += 1
    if (titleBehavior === 'throw') throw new Error('title service unavailable')
    if (titleBehavior === 'empty') return undefined
    return { title: 'NPU 调研' }
  },
}

const handle = createExportHandler({ sessionQuery })

function makeReq(method, url) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = {}
  return req
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value ?? ''; this.writableEnded = true },
  }
}

async function call(method, url) {
  const req = makeReq(method, url)
  const res = makeRes()
  await handle(req, res)
  return { status: res.statusCode, headers: res.headers, data: JSON.parse(res.body || '{}') }
}

const missing = await call('GET', ROUTE_PATH)
assert.equal(missing.status, 400)
assert.equal(missing.data.code, 'missing-session')

const tooLong = await call('GET', `${ROUTE_PATH}?session=${'x'.repeat(513)}`)
assert.equal(tooLong.status, 400)
assert.equal(tooLong.data.code, 'invalid-session')

const post = await call('POST', `${ROUTE_PATH}?session=s1`)
assert.equal(post.status, 405)
assert.equal(post.data.code, 'method-not-allowed')

const absent = await call('GET', `${ROUTE_PATH}?session=missing`)
assert.equal(absent.status, 404)
assert.equal(absent.data.code, 'session-not-found')

const ok = await call('GET', `${ROUTE_PATH}?session=s1`)
assert.equal(ok.status, 200)
assert.equal(ok.headers['content-type'], 'application/json; charset=utf-8')
assert.equal(ok.headers['cache-control'], 'no-store')
assert.equal(ok.data.ok, true)
assert.equal(ok.data.document.version, 1)
assert.equal(ok.data.document.session.id, 's1')
assert.equal(ok.data.document.session.title, 'NPU 调研')
assert.equal(ok.data.document.session.cwd, 'C:\\work\\demo')
assert.equal(ok.data.document.turns.length, 1)
assert.equal(ok.data.document.turns[0].status, 'completed')
assert.equal(ok.data.document.turns[0].durationMs, 4000)
assert.equal(ok.data.document.turns[0].changesSeq, 3)
assert.deepEqual(ok.data.document.turns[0].messages, [
  { role: 'user', text: '总结一下' },
  { role: 'assistant', text: '这是回答。' },
])
assert.equal(JSON.stringify(ok.data).includes('思考'), false)

const shadowed = await call('GET', `${ROUTE_PATH}?session=shadowed`)
assert.equal(shadowed.status, 200)
assert.deepEqual(shadowed.data.document.turns[0].messages, [{ role: 'assistant', text: '可见的新回答' }])
assert.equal(JSON.stringify(shadowed.data).includes('已替换的旧问题'), false)
assert.equal(JSON.stringify(shadowed.data).includes('已隐藏的旧回答'), false)
assert.equal(JSON.stringify(shadowed.data).includes('压缩检查点'), false)

surfaceBehavior = 'invalid'
await assert.rejects(() => call('GET', `${ROUTE_PATH}?session=s1`), /session surface is unavailable/u)
surfaceBehavior = 'unexpected'
await assert.rejects(() => call('GET', `${ROUTE_PATH}?session=s1`), /surface offline/u)
surfaceBehavior = 'normal'

titleBehavior = 'throw'
const titleFailure = await call('GET', `${ROUTE_PATH}?session=s1`)
assert.equal(titleFailure.status, 200)
assert.equal(titleFailure.data.document.session.title, '')

titleBehavior = 'empty'
const titleEmpty = await call('GET', `${ROUTE_PATH}?session=s1`)
assert.equal(titleEmpty.status, 200)
assert.equal(titleEmpty.data.document.session.title, '')

readBehavior = 'unexpected'
await assert.rejects(() => call('GET', `${ROUTE_PATH}?session=s1`), /storage offline/)
readBehavior = 'normal'

const encoded = await call('GET', `${ROUTE_PATH}?session=${encodeURIComponent('s1')}&extra=1`)
assert.equal(encoded.status, 200)
assert.equal(titleCalls > 0, true)

console.log('OK — session-export route checks passed')
