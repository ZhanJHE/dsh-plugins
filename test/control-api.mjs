/**
 * Mock test for the CK control Host API. No DSH runtime needed.
 * Run: node test/control-api.mjs
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const enabled = new Set(['turn-chime', 'token-usage'])
const calls = []
const settingCalls = []
const settings = { subagent: { maxActiveSubagents: 8 } }
let captured = null
const ctx = {
  effect(fn) { return fn() },
  webServer: {
    getOrigin: () => 'http://127.0.0.1:20504',
    register(entry) { captured = entry; return () => {} },
  },
  settings: {
    describe() {
      return [{ ns: 'subagent', value: { ...settings.subagent }, revision: 1 }]
    },
    async update(ns, patch) {
      settingCalls.push([ns, patch])
      settings[ns] = { ...(settings[ns] ?? {}), ...patch }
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
      return { application: 'applied' }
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
check(list.data.modules?.length === 10, `GET lists 10 modules (got ${list.data.modules?.length})`)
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

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — control API GET/POST/validation/origin checks passed')
