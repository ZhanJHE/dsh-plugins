/**
 * Mock test for the CK control Host API. No DSH runtime needed.
 * Run: node test/control-api.mjs
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const enabled = new Set(['turn-chime', 'token-usage'])
const calls = []
const settingCalls = []
const settings = { subagent: { maxActiveSubagents: 8 } }
let settingsRevision = 1
let forceStale = false
let restartResult = false
let captured = null
const ctx = {
  effect(fn) { return fn() },
  get(name) {
    if (name === 'connection') return { requestRejection: () => undefined }
    if (name === 'webServer') return ctx.webServer
    return undefined
  },
  webServer: {
    getOrigin: () => 'http://127.0.0.1:20504',
    register(entry) { captured = entry; return () => {} },
  },
  settings: {
    describe() {
      return [{ ns: 'subagent', value: { ...settings.subagent }, revision: settingsRevision }]
    },
    async update(ns, patch, revision) {
      settingCalls.push([ns, patch, revision])
      if (forceStale || revision !== settingsRevision) {
        const error = new Error('stale revision')
        error.code = 'SETTINGS_CONFLICT'
        throw error
      }
      settings[ns] = { ...(settings[ns] ?? {}), ...patch }
      settingsRevision += 1
    },
  },
  pluginManager: {
    async listPlugins() {
      const { MODULES } = await import(asUrl('shared/modules.js'))
      return MODULES.map(module => ({
        entryId: `include:${module.id}`,
        enabled: enabled.has(module.id),
      }))
    },
    async setPluginEnabled(id, value) {
      calls.push([id, value])
      enabled[value ? 'add' : 'delete'](id.slice('include:'.length))
      return { application: restartResult ? 'restart-required' : 'applied' }
    },
  },
}

const { apply } = await import(asUrl('plugins/ck-control/index.js'))
apply(ctx)
check(captured !== null, 'route registered')
check(captured?.path === '/ck-suite/modules', 'route path')

class MockReq {
  constructor(body, headers = {}, method = 'GET') {
    this.headers = headers
    if (method === 'POST' && !Object.prototype.hasOwnProperty.call(headers, 'content-type')) {
      headers['content-type'] = 'application/json'
    }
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

async function call(req) {
  const res = new MockRes()
  await captured.handler(req, res)
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const list = await call(new MockReq(null))
check(list.status === 200 && list.data.ok, 'GET returns ok')
const { MODULES } = await import(pathToFileURL(join(root, 'shared', 'modules.js')).href)
check(list.data.modules?.length === MODULES.length,
  `GET lists ${MODULES.length} modules (got ${list.data.modules?.length})`)
check(list.data.modules?.find(m => m.id === 'turn-chime')?.enabled === true, 'GET reports enabled module')
check(list.data.modules?.find(m => m.id === 'svg-figure')?.enabled === false, 'GET reports disabled module')
const subagent = list.data.modules?.find(m => m.id === 'session-subagent-models-host')
check(subagent?.name === '会话子代理功能增强', 'subagent module is renamed')
check(subagent?.options?.[0]?.key === 'maxActiveSubagents', 'subagent exposes the capacity option')
check(subagent?.options?.[0]?.value === 8, 'GET reads the live capacity value')

const set = new MockReq(JSON.stringify({ id: 'svg-figure', enabled: true }), {}, 'POST')
const pending = call(set)
set.emit('data', set.body)
set.emit('end')
const setResult = await pending
check(setResult.status === 200 && setResult.data.ok, 'POST returns ok')
check(calls.length === 1 && calls[0][0] === 'include:svg-figure' && calls[0][1] === true,
  'POST calls setPluginEnabled with include:<id>')
const after = await call(new MockReq(null))
check(after.data.modules?.find(m => m.id === 'svg-figure')?.enabled === true, 'POST changes reported state')

const capReq = new MockReq(JSON.stringify({ id: 'session-subagent-models-host', option: 'maxActiveSubagents', value: 4 }), {}, 'POST')
const capPending = call(capReq)
capReq.emit('data', capReq.body)
capReq.emit('end')
const capResult = await capPending
check(capResult.status === 200 && capResult.data.ok, 'option POST returns ok')
check(settingCalls.length === 1 && settingCalls[0][0] === 'subagent' && settingCalls[0][1].maxActiveSubagents === 4,
  'option POST calls settings.update(subagent)')
check(calls.length === 1, 'option POST does not toggle the row')
const capped = await call(new MockReq(null))
check(capped.data.modules?.find(m => m.id === 'session-subagent-models-host')?.options?.[0]?.value === 4,
  'GET reports the updated capacity')

const bad = new MockReq(JSON.stringify({ id: 'not-a-module', enabled: true }), {}, 'POST')
const badPending = call(bad)
bad.emit('data', bad.body)
bad.emit('end')
const badResult = await badPending
check(badResult.status === 400, 'unknown id rejected')

const foreign = new MockReq(null, { origin: 'https://evil.example' })
const foreignResult = await call(foreign)
check(foreignResult.status === 403, 'foreign origin rejected')

const wrongMethod = new MockReq(null, {}, 'DELETE')
check((await call(wrongMethod)).status === 405, 'unsupported method rejected')

// Body validation: null is rejected as a 400 instead of throwing.
const nullBody = new MockReq('null', {}, 'POST')
const nullPending = call(nullBody)
nullBody.emit('data', nullBody.body)
nullBody.emit('end')
check((await nullPending).status === 400, 'null body rejected')

const unknownOption = new MockReq(JSON.stringify({ id: 'turn-chime', option: 'nope', value: 1 }), {}, 'POST')
const unknownPending = call(unknownOption)
unknownOption.emit('data', unknownOption.body)
unknownOption.emit('end')
check((await unknownPending).status === 400, 'unknown option rejected as bad request')

const noContentType = new MockReq(JSON.stringify({ id: 'turn-chime', enabled: true }), { 'content-type': '' }, 'POST')
check((await call(noContentType)).status === 415, 'non-JSON content type rejected')

// Restart-required is an accepted write with an explicit notice.
restartResult = true
const restartReq = new MockReq(JSON.stringify({ id: 'turn-chime', enabled: false }), {}, 'POST')
const restartPending = call(restartReq)
restartReq.emit('data', restartReq.body)
restartReq.emit('end')
const restart = await restartPending
check(restart.status === 200 && restart.data.ok === true && restart.data.needsRestart === true,
  'restart-required is reported as accepted with needsRestart')
restartResult = false

// A stale settings revision must fail with 409, never silently overwrite.
const staleBefore = settingCalls.length
forceStale = true
const staleReq = new MockReq(JSON.stringify({ id: 'session-subagent-models-host', option: 'maxActiveSubagents', value: 2 }), {}, 'POST')
const stalePending = call(staleReq)
staleReq.emit('data', staleReq.body)
staleReq.emit('end')
const stale = await stalePending
forceStale = false
check(stale.status === 409, 'stale settings revision rejected with 409')
check(settingCalls.length === staleBefore + 1, 'stale write still records the attempted call')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — control API GET/POST/validation/origin checks passed')
