/**
 * agent-memory route handler checks with a real scratch store.
 * Run: node plugins/agent-memory/test/route.mjs
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryHandler, ROUTE_PATH } from '../index.js'
import { createMemoryStore } from '../store.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-agent-memory-route-'))
const file = join(scratch, 'AGENTS.md')
const store = createMemoryStore({
  file,
  sharedFile: join(scratch, 'shared-AGENTS.md'),
  now: () => new Date(2026, 11, 14, 12, 0, 0),
})
const handle = createMemoryHandler({ store })
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function makeReq(method, url, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { 'content-type': 'application/json' }
  queueMicrotask(() => {
    if (body !== undefined) req.emit('data', typeof body === 'string' ? body : JSON.stringify(body))
    req.emit('end')
  })
  return req
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value ?? '' },
  }
}

async function call(method, body, path = ROUTE_PATH) {
  const res = makeRes()
  await handle(makeReq(method, path, body), res)
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const initial = await call('GET')
check(initial.status === 200 && initial.data.ok === true, 'GET returns 200')
check(initial.data.entries.length === 0, 'GET starts with no entries')
check(initial.data.usage.availableBytes === 65536 - 2048, 'GET reports usage')
check(initial.data.path === file, 'GET reports the resolved memory file path')

const emptyClear = await call('POST', { action: 'clear' })
check(emptyClear.status === 200 && emptyClear.data.cleared === false && emptyClear.data.entries.length === 0,
  'clear without a block reports that nothing was cleared')

const saved = await call('POST', { action: 'save', text: '用户偏好中文。' })
check(saved.status === 200 && saved.data.action === 'save', 'save returns 200')
check(saved.data.entry.id === 'm001' && saved.data.usage.entryCount === 1, 'save returns the new entry and usage')
check(saved.data.entry.date === '2026-12-14', 'save stamps the date')

const updated = await call('POST', { action: 'update', id: 'm001', text: '用户偏好中文回答。' })
check(updated.status === 200 && updated.data.entry.text === '用户偏好中文回答。', 'update edits one entry')

const listed = await call('POST', { action: 'list' })
check(listed.status === 200 && listed.data.entries.length === 1, 'POST list returns entries')

const forgotten = await call('POST', { action: 'forget', id: 'm001' })
check(forgotten.status === 200 && forgotten.data.usage.entryCount === 0, 'forget removes the entry')

const savedAgain = await call('POST', { action: 'save', text: '再存一条。' })
check(savedAgain.data.entry.id === 'm001', 'id allocation starts again after the block becomes empty')

const failed = await call('POST', { action: 'save' })
check(failed.status === 400 && failed.data.code === 'invalid-memory-text', 'missing text is a 400')

const badId = await call('POST', { action: 'update', id: '', text: 'x' })
check(badId.status === 400 && badId.data.code === 'invalid-memory-id', 'blank id is a 400')

const unknown = await call('POST', { action: 'forget', id: 'm999' })
check(unknown.status === 400 && unknown.data.code === 'memory-not-found', 'unknown id is a 400')

const badAction = await call('POST', { action: 'nope' })
check(badAction.status === 400 && badAction.data.code === 'bad-action', 'unknown action is a 400')

const badJson = await call('POST', '{oops')
check(badJson.status === 400 && badJson.data.code === 'bad-request', 'unreadable body is a 400')

const wrongMethod = await call('PUT')
check(wrongMethod.status === 405 && wrongMethod.data.code === 'method-not-allowed', 'PUT is a 405')

const cleared = await call('POST', { action: 'clear' })
check(cleared.status === 200 && cleared.data.cleared === true && cleared.data.entries.length === 0, 'clear removes the block')

// Corrupt markers surface the store's public error through the route.
writeFileSync(file, '<!-- ck-memory:begin（由插件包管理，勿删标记） -->\n## 智能体记忆\n', 'utf8')
const corrupt = await call('GET')
check(corrupt.status === 500 && corrupt.data.code === 'memory-block-corrupt', 'corrupt markers return the public store error')
check(corrupt.data.path === file, 'error responses still name the memory file')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — agent-memory route checks passed')
