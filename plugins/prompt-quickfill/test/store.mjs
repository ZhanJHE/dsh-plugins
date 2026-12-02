/**
 * Prompt-preset store and route checks. Runs against a scratch file under the
 * OS temp directory and never touches the real DSH_HOME sidecar.
 * Run: node plugins/prompt-quickfill/test/store.mjs
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyAction, createPresetStore, handleRequest, MAX_PRESETS, MAX_TEXT } from '../index.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-quickfill-'))
const file = join(scratch, 'prompt-presets.json')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function errorCode(promise) {
  try {
    await promise
    return 'no-error'
  } catch (error) {
    return error?.code ?? error?.name ?? 'unknown'
  }
}

function seed(presets) {
  writeFileSync(file, `${JSON.stringify({ version: 1, presets }, null, 2)}\n`, 'utf8')
}

const store = createPresetStore(file)
check((await store.list()).length === 0, 'missing file lists an empty store')
check(!existsSync(file), 'listing does not create the file')

// create: name derived from the first line, body preserved, id unique.
const first = await store.mutate({ action: 'create', text: '  第一行  \n第二行\n' })
check(first.length === 1, 'create appends one preset')
check(first[0].name === '第一行', `derived name is 第一行 (got ${first[0].name})`)
check(first[0].text === '  第一行  \n第二行\n', 'create keeps the body text verbatim')
check(first[0].id.length > 0, 'create assigns an id')
const second = await store.mutate({ action: 'create', name: '自有名称', text: 'x' })
check(second[1].name === '自有名称', 'explicit name is kept')
check(second[0].id !== second[1].id, 'ids are unique')

// validation: empty and oversized bodies, oversized names.
check(await errorCode(store.mutate({ action: 'create', text: '   ' })) === 'invalid-text', 'blank body rejected')
check(await errorCode(store.mutate({ action: 'create', text: 'x'.repeat(MAX_TEXT + 1) })) === 'invalid-text',
  'oversized body rejected')
check(await errorCode(store.mutate({ action: 'create', name: 'n'.repeat(61), text: 'x' })) === 'invalid-name',
  'oversized name rejected')
check(await errorCode(store.mutate({ action: 'update', id: 'missing', text: 'x' })) === 'unknown-preset',
  'unknown update id rejected')
check(await errorCode(store.mutate({ action: 'move', id: second[0].id, direction: 'sideways' })) === 'bad-request',
  'invalid move direction rejected')
check(await errorCode(store.mutate({ action: 'nope', text: 'x' })) === 'bad-request', 'unknown action rejected')

// CRLF is normalized to LF on the way in and on the way out.
const crlf = await store.mutate({ action: 'create', text: 'a\r\nb' })
check(crlf[2].text === 'a\nb', 'CRLF body normalized to LF')

// move swaps neighbours and is a no-op at the edges.
await store.mutate({ action: 'move', id: second[1].id, direction: 'up' })
const moved = await store.list()
check(moved[0].id === second[1].id, 'move up swaps with the previous preset')
await store.mutate({ action: 'move', id: moved[0].id, direction: 'up' })
check((await store.list())[0].id === moved[0].id, 'move up at the top is a no-op')

// delete removes exactly one preset.
const beforeDelete = await store.list()
await store.mutate({ action: 'delete', id: beforeDelete[1].id })
check((await store.list()).length === beforeDelete.length - 1, 'delete removes one preset')

// list cap is enforced against the persisted file.
seed(Array.from({ length: MAX_PRESETS }, (_, index) => ({ id: `id-${index}`, name: `n${index}`, text: `t${index}` })))
check(await errorCode(store.mutate({ action: 'create', text: 'x' })) === 'list-full', 'list cap enforced')
seed([])

// A malformed file is reported and never rewritten.
writeFileSync(file, '{not json', 'utf8')
const corruptText = readFileSync(file, 'utf8')
check(await errorCode(store.list()) === 'store-corrupt', 'corrupt file fails the list read')
check(await errorCode(store.mutate({ action: 'create', text: 'x' })) === 'store-corrupt', 'corrupt file blocks writes')
check(readFileSync(file, 'utf8') === corruptText, 'corrupt file stays byte-identical')
seed([])

// Two concurrent creates serialize instead of losing one.
await Promise.all([
  store.mutate({ action: 'create', text: 'concurrent A' }),
  store.mutate({ action: 'create', text: 'concurrent B' }),
])
const concurrent = await store.list()
check(concurrent.length === 2, `concurrent creates both persist (got ${concurrent.length})`)

// No temporary file is left behind and the sidecar is owner-only on POSIX.
const stray = readdirSync(scratch).filter(name => name.endsWith('.tmp'))
check(stray.length === 0, `no temporary files remain (${stray.join(', ')})`)
if (process.platform !== 'win32') {
  check((statSync(file).mode & 0o777) === 0o600, 'sidecar mode is 0600')
}

// applyAction never mutates its input.
const base = [{ id: 'a', name: 'A', text: 'x' }]
const next = applyAction(base, { action: 'create', text: 'new' })
check(base.length === 1 && next.length === 2, 'applyAction copies instead of mutating')

// Route behaviour with mocked request/response objects.
class MockReq {
  constructor(body, method = 'GET', headers = {}) {
    this.headers = headers
    this.method = method
    this.body = body
    this.handlers = new Map()
  }
  on(event, callback) {
    if (!this.handlers.has(event)) this.handlers.set(event, [])
    this.handlers.get(event).push(callback)
    return this
  }
  emit(event, ...args) {
    for (const callback of this.handlers.get(event) ?? []) callback(...args)
  }
  destroy() {}
  resume() {}
}

class MockRes {
  constructor() {
    this.statusCode = 0
    this.headers = {}
    this.body = ''
  }
  setHeader(key, value) { this.headers[key] = value }
  end(body) { this.body = body ?? '' }
}

async function call(body, method = 'GET', storeForCall = routeStore) {
  const req = new MockReq(body, method)
  const res = new MockRes()
  const pending = handleRequest(req, res, storeForCall)
  if (method === 'POST') {
    req.emit('data', body)
    req.emit('end')
  }
  await pending
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const routeFile = join(scratch, 'route.json')
const routeStore = createPresetStore(routeFile)
const get = await call()
check(get.status === 200 && get.data.ok === true && Array.isArray(get.data.presets), 'GET returns the list')
const post = await call(JSON.stringify({ action: 'create', text: 'route' }), 'POST')
check(post.status === 200 && post.data.presets.length === 1, 'POST create returns the full list')
const badAction = await call(JSON.stringify({ action: 'nope' }), 'POST')
check(badAction.status === 400 && badAction.data.code === 'bad-request', 'unknown action is a 400')
const badJson = await call('{oops', 'POST')
check(badJson.status === 400 && badJson.data.code === 'bad-request', 'unreadable body is a 400')
const wrongMethod = await call(undefined, 'PUT')
check(wrongMethod.status === 405 && wrongMethod.data.code === 'method-not-allowed', 'PUT is a 405')
writeFileSync(routeFile, '{broken', 'utf8')
const routeCorrupt = await call(JSON.stringify({ action: 'create', text: 'x' }), 'POST')
check(routeCorrupt.status === 500 && routeCorrupt.data.code === 'store-corrupt', 'corrupt store is a 500')
check(readFileSync(routeFile, 'utf8') === '{broken', 'corrupt route store is not rewritten')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — prompt-preset store and route checks passed')
