/**
 * Quick-pick store and route checks. Runs against a scratch file under the OS
 * temp directory and never touches the real DSH_HOME sidecar.
 * Run: node plugins/model-quickpick/test/store.mjs
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  apply, applyReplace, createQuickPickStore, handleRequest, MAX_EFFORT, MAX_LABEL, MAX_MODEL, MAX_PINS,
  MAX_PROVIDER, parseStore, ROUTE_PATH,
} from '../index.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-quickpick-'))
const file = join(scratch, 'model-quickpicks.json')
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

function syncErrorCode(work) {
  try {
    work()
    return 'no-error'
  } catch (error) {
    return error?.code ?? error?.name ?? 'unknown'
  }
}

const pin = (index, overrides = {}) => ({
  id: `id-${index}`,
  provider: 'deepseek-account',
  model: `model-${index}`,
  ...overrides,
})

function seed(value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

const store = createQuickPickStore(file)

// A missing file is an empty, valid store and reading never creates it.
const empty = await store.read()
check(empty.revision === 0, 'missing file starts at revision 0')
check(empty.pins.length === 0, 'missing file lists no pins')
check(!existsSync(file), 'reading does not create the file')

// The first replace persists and bumps the revision.
const first = await store.mutate({ action: 'replace', baseRevision: 0, pins: [pin(1)] })
check(first.revision === 1, 'first write bumps the revision to 1')
check(first.pins.length === 1, 'first write keeps one pin')
check(first.pins[0].id === 'id-1', 'a supplied id is kept')
const persisted = await store.read()
check(persisted.revision === 1 && persisted.pins.length === 1, 'the write is durable')

// A stale base revision is rejected without touching the file.
check(await errorCode(store.mutate({ action: 'replace', baseRevision: 0, pins: [] })) === 'stale-revision',
  'a stale base revision is rejected')
check((await store.read()).revision === 1, 'a rejected write leaves the revision alone')

// Shape validation.
check(await errorCode(store.mutate({ action: 'replace', baseRevision: 1, pins: 'nope' })) === 'invalid-pin',
  'a non-array list is rejected')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1, pins: Array.from({ length: MAX_PINS + 1 }, (_, i) => pin(i)),
})) === 'list-full', 'the list cap is enforced')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1,
  pins: [pin(1, { provider: 'p'.repeat(MAX_PROVIDER + 1) })],
})) === 'invalid-pin', 'an oversized provider is rejected')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1, pins: [pin(1, { model: 'm'.repeat(MAX_MODEL + 1) })],
})) === 'invalid-pin', 'an oversized model is rejected')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1, pins: [pin(1, { reasoningEffort: 'e'.repeat(MAX_EFFORT + 1) })],
})) === 'invalid-pin', 'an oversized effort is rejected')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1, pins: [pin(1, { label: 'l'.repeat(MAX_LABEL + 1) })],
})) === 'invalid-pin', 'an oversized label is rejected')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1, pins: [pin(1), pin(1)],
})) === 'invalid-pin', 'a duplicated combination is rejected')
check(await errorCode(store.mutate({
  action: 'replace', baseRevision: 1, pins: [pin(1), pin(2, { id: 'id-1' })],
})) === 'invalid-pin', 'a duplicated id is rejected')
check(await errorCode(store.mutate({ action: 'append', baseRevision: 1, pins: [] })) === 'bad-request',
  'an unknown action is rejected')
check(await errorCode(store.mutate({ action: 'replace', baseRevision: -1, pins: [] })) === 'bad-request',
  'a negative base revision is rejected')

// Same model with a different effort is a different combination.
const twoEfforts = await store.mutate({
  action: 'replace', baseRevision: 1,
  pins: [pin(1, { reasoningEffort: 'high' }), pin(2, { reasoningEffort: 'low' })],
})
check(twoEfforts.pins.length === 2, 'two efforts of the same model coexist')
check((await store.read()).revision === 2, 'the revision keeps climbing')

// A stored pin without an effort means the model default.
seed({ version: 1, revision: 4, pins: [pin(9)] })
const parsed = parseStore(JSON.parse(readFileSync(file, 'utf8')), file)
check(parsed.revision === 4, 'the stored revision is parsed')
check(parsed.pins[0].reasoningEffort === undefined, 'an omitted effort stays omitted')
check(syncErrorCode(() => parseStore({ version: 99, revision: 0, pins: [] }, file)) === 'store-corrupt',
  'a future store version is rejected')
check(syncErrorCode(() => parseStore({ version: 1, revision: 0, pins: [{ provider: '' }] }, file)) === 'store-corrupt',
  'a malformed pin makes the file corrupt')

// A malformed file is reported and never rewritten.
writeFileSync(file, '{not json', 'utf8')
const corruptText = readFileSync(file, 'utf8')
check(await errorCode(store.read()) === 'store-corrupt', 'a corrupt file fails the read')
check(await errorCode(store.mutate({ action: 'replace', baseRevision: 0, pins: [] })) === 'store-corrupt',
  'a corrupt file blocks writes')
check(readFileSync(file, 'utf8') === corruptText, 'the corrupt file stays byte-identical')
seed({ version: 1, revision: 0, pins: [] })

// Two concurrent replaces serialize instead of losing one.
await Promise.all([
  store.mutate({ action: 'replace', baseRevision: 0, pins: [pin('a')] }),
  store.mutate({ action: 'replace', baseRevision: 1, pins: [pin('b')] }),
])
check((await store.read()).revision === 2, 'concurrent writes both land')

// No temporary file is left behind and the sidecar is owner-only on POSIX.
const stray = readdirSync(scratch).filter(name => name.endsWith('.tmp'))
check(stray.length === 0, `no temporary files remain (${stray.join(', ')})`)
if (process.platform !== 'win32') {
  check((statSync(file).mode & 0o777) === 0o600, 'sidecar mode is 0600')
}

// applyReplace never mutates its input.
const base = { revision: 3, pins: [] }
const next = applyReplace(base, { action: 'replace', baseRevision: 3, pins: [pin(1)] })
check(base.pins.length === 0 && next.pins.length === 1, 'applyReplace copies instead of mutating')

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

const routeFile = join(scratch, 'route.json')
const routeStore = createQuickPickStore(routeFile)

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

const get = await call()
check(get.status === 200 && get.data.ok === true && Array.isArray(get.data.pins), 'GET returns the list')
check(get.data.revision === 0, 'GET reports the revision')
const post = await call(JSON.stringify({ action: 'replace', baseRevision: 0, pins: [pin(1)] }), 'POST')
check(post.status === 200 && post.data.pins.length === 1, 'POST returns the saved list')
check(post.data.revision === 1, 'POST returns the new revision')
const stale = await call(JSON.stringify({ action: 'replace', baseRevision: 0, pins: [] }), 'POST')
check(stale.status === 409 && stale.data.code === 'stale-revision', 'a stale revision is a 409')
const full = await call(JSON.stringify({
  action: 'replace', baseRevision: 1, pins: Array.from({ length: MAX_PINS + 1 }, (_, i) => pin(i)),
}), 'POST')
check(full.status === 400 && full.data.code === 'list-full', 'the cap is a 400')
const badAction = await call(JSON.stringify({ action: 'nope' }), 'POST')
check(badAction.status === 400 && badAction.data.code === 'bad-request', 'an unknown action is a 400')
const badJson = await call('{oops', 'POST')
check(badJson.status === 400 && badJson.data.code === 'bad-request', 'an unreadable body is a 400')
const wrongMethod = await call(undefined, 'PUT')
check(wrongMethod.status === 405 && wrongMethod.data.code === 'method-not-allowed', 'PUT is a 405')
writeFileSync(routeFile, '{broken', 'utf8')
const routeCorrupt = await call()
check(routeCorrupt.status === 500 && routeCorrupt.data.code === 'store-corrupt', 'a corrupt store is a 500')
const routeCorruptWrite = await call(JSON.stringify({ action: 'replace', baseRevision: 0, pins: [] }), 'POST')
check(routeCorruptWrite.status === 500 && routeCorruptWrite.data.code === 'store-corrupt',
  'a corrupt store blocks the write')
check(readFileSync(routeFile, 'utf8') === '{broken', 'the corrupt route store is not rewritten')

// apply() registers exactly one exact route through the shared helper.
const registered = []
apply({
  effect: fn => fn(),
  get(name) {
    if (name === 'webServer') {
      return {
        getOrigin: () => 'http://127.0.0.1:1234',
        register(entry) { registered.push(entry); return () => {} },
      }
    }
    if (name === 'connection') return { requestRejection: () => undefined }
    return undefined
  },
})
check(registered.length === 1, `apply registers one route (got ${registered.length})`)
check(registered[0]?.path === ROUTE_PATH, `route path is ${ROUTE_PATH}`)
check(registered[0]?.kind === 'exact', 'route kind is exact')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — quick-pick store and route checks passed')
