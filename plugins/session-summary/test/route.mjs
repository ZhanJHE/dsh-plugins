/**
 * Session-summary route-handler checks with a real scratch store and a mocked
 * session-query service. Auth and origin admission are exercised separately by
 * shared/http.js and the control API tests.
 * Run: node plugins/session-summary/test/route.mjs
 */
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSummaryHandler, ROUTE_PATH } from '../index.js'
import { createSummaryStore } from '../store.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-session-summary-route-'))
const store = createSummaryStore({
  cacheFile: join(scratch, 'session-summaries.json'),
  handoffDir: join(scratch, 'handoffs'),
})
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const logs = new Map()
logs.set('s1', {
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    {
      seq: 1,
      type: 'user/message',
      data: { role: 'user', content: [{ type: 'text', text: '研究边缘设备上的推理优化' }], source: { kind: 'user' } },
    },
    {
      seq: 2,
      type: 'assistant/message',
      data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '先读全文。' }], source: { kind: 'model' } } },
    },
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ],
  inheritedEventCount: 0,
})
const sessionQuery = {
  calls: 0,
  async readSession(id) {
    this.calls += 1
    if (!logs.has(id)) {
      const error = new Error('no such session')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    }
    return logs.get(id)
  },
  async readTitle(id) {
    return logs.has(id) ? { title: 'NPU 调研' } : undefined
  },
  async readSurface(id) {
    if (!logs.has(id)) {
      const error = new Error('no such session')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    }
    return { events: logs.get(id).events }
  },
}
const handle = createSummaryHandler({ store, sessionQuery })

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
    writableEnded: false,
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value ?? ''; this.writableEnded = true },
  }
}

async function call(method, url, body) {
  const req = makeReq(method, url, body)
  const res = makeRes()
  await handle(req, res)
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const missing = await call('GET', ROUTE_PATH)
check(missing.status === 400 && missing.data.code === 'missing-session', 'missing session is a 400')

const absent = await call('GET', `${ROUTE_PATH}?session=s1`)
check(absent.status === 200 && absent.data.ok === true && absent.data.record === null, 'GET before generation returns null')

const method = await call('PUT', `${ROUTE_PATH}?session=s1`)
check(method.status === 405 && method.data.code === 'method-not-allowed', 'PUT is a 405')

const badJson = await call('POST', `${ROUTE_PATH}?session=s1`, '{oops')
check(badJson.status === 400 && badJson.data.code === 'bad-request', 'unreadable body is a 400')

const badAction = await call('POST', `${ROUTE_PATH}?session=s1`, { action: 'nope' })
check(badAction.status === 400 && badAction.data.code === 'bad-action', 'unknown action is a 400')

const generated = await call('POST', `${ROUTE_PATH}?session=s1`, { action: 'generate' })
check(generated.status === 200 && generated.data.ok === true, 'generate returns 200')
check(generated.data.record.sessionId === 's1', 'record carries the session id')
check(generated.data.record.title === 'NPU 调研', 'record carries the session title')
check(generated.data.record.summary.goal[0] === '研究边缘设备上的推理优化', 'summary carries the goal')
check(generated.data.record.summary.recentReplies[0] === '先读全文。', 'summary carries the assistant reply')
check(Array.isArray(generated.data.record.summary.files), 'summary has the bounded field set')
check(Object.hasOwn(generated.data.record, 'title'), 'title field is present when available')

const cached = await call('GET', `${ROUTE_PATH}?session=s1`)
check(cached.status === 200 && cached.data.record?.sessionId === 's1', 'GET returns the cached record')
check(cached.data.record?.summary?.goal?.[0] === '研究边缘设备上的推理优化', 'cached record keeps the summary')

const notFound = await call('POST', `${ROUTE_PATH}?session=missing`, { action: 'generate' })
check(notFound.status === 404 && notFound.data.code === 'session-not-found', 'missing session in the log is a 404')

const handoff = await call('POST', `${ROUTE_PATH}?session=s1`, { action: 'handoff' })
check(handoff.status === 200 && handoff.data.ok === true, 'handoff returns 200')
check(typeof handoff.data.file === 'string' && existsSync(handoff.data.file), 'handoff file exists')
check(typeof handoff.data.markdown === 'string' && handoff.data.markdown.includes('范围：当前有效会话'),
  'handoff response carries the same Markdown with an explicit scope')
const markdown = readFileSync(handoff.data.file, 'utf8')
check(markdown.startsWith('# 会话交接'), 'handoff file starts with the handoff title')
check(markdown.includes('研究边缘设备上的推理优化'), 'handoff file contains the goal')
check(markdown.includes('未使用模型改写'), 'handoff file is labelled as extracted, not model-written')

const includeInherited = await call('POST', `${ROUTE_PATH}?session=s1`, { action: 'generate', includeInherited: true })
check(includeInherited.status === 200 && includeInherited.data.record.scope === 'inherited',
  'generate can explicitly include inherited context')
check(includeInherited.data.markdown.includes('包含继承历史'), 'inclusive summary is labelled in Markdown')

const deleted = await call('POST', `${ROUTE_PATH}?session=s1`, { action: 'delete' })
check(deleted.status === 200 && deleted.data.removedRecord === true && deleted.data.removedFiles >= 2,
  'delete removes the cached record and its latest plus snapshot handoff files')
check(!existsSync(handoff.data.file), 'deleted handoff file is gone')
const afterDelete = await call('GET', `${ROUTE_PATH}?session=s1`)
check(afterDelete.data.record === null, 'deleted summary no longer appears in GET')

const needsConfirm = await call('POST', ROUTE_PATH, { action: 'clearAll' })
check(needsConfirm.status === 400 && needsConfirm.data.code === 'confirmation-required',
  'clearAll requires explicit confirmation')
await call('POST', `${ROUTE_PATH}?session=s1`, { action: 'generate' })
const cleared = await call('POST', ROUTE_PATH, { action: 'clearAll', confirm: true })
check(cleared.status === 200 && cleared.data.removedRecords === 1,
  'confirmed clearAll removes all summary records')

const tooLong = await call('GET', `${ROUTE_PATH}?session=${'x'.repeat(513)}`)
check(tooLong.status === 400 && tooLong.data.code === 'invalid-session', 'oversized session id is a 400')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — session summary route checks passed')
