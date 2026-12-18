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

// Feature toggles target the independent DSH Loader rows; configEditor only
// persists ck-control's own update-reminder state.
const { MODULES } = await import(asUrl('shared/modules.js'))
const enabled = new Set(MODULES.map(module => module.id))
const diagnostics = new Map()
const calls = []
const configEdits = []
const settingCalls = []
const settings = { subagent: { maxActiveSubagents: 8 } }
const configEditor = {
  async edit(entry, change) {
    const next = change({ ...entry.options.config }, {})
    entry.options.config = next
    configEdits.push(next)
    return undefined
  },
}
let settingsRevision = 1
let forceStale = false
let restartResult = false
const capturedRoutes = []
globalThis.fetch = async () => ({
  ok: true,
  text: async () => JSON.stringify({
    format: 1,
    plugins: [{
      name: '@zhanjhe/dsh-plugins',
      versions: [{
        version: '1.8.4',
        engines: { dsh: '0.3.0-rc.4' },
        source: {
          type: 'git',
          url: 'https://github.com/ZhanJHE/dsh-plugins.git',
          commit: 'a14bc0e17189089677d1550d6d310955c259fa3a',
        },
      }],
    }],
  }),
})
const ctx = {
  effect(fn) { return fn() },
  fiber: { entry: { options: { id: 'ck-plugin-suite', config: {} } } },
  configEditor,
  get(name) {
    if (name === 'connection') return { requestRejection: () => undefined }
    if (name === 'webServer') return ctx.webServer
    if (name === 'configEditor') return configEditor
    return undefined
  },
  webServer: {
    getOrigin: () => 'http://127.0.0.1:20504',
    register(entry) { capturedRoutes.push(entry); return () => {} },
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
      return MODULES.map(module => ({
        entryId: `include:${module.id}`,
        patchId: module.id,
        enabled: enabled.has(module.id),
        ...diagnostics.has(module.id) ? { diagnostic: diagnostics.get(module.id) } : {},
      }))
    },
    async setPluginEnabled(id, value) {
      calls.push([id, value])
      enabled[value ? 'add' : 'delete'](id.slice('include:'.length))
      return { application: restartResult ? 'restart-required' : 'applied' }
    },
    async listBundles() {
      return [{ name: '@zhanjhe/dsh-plugins', version: '1.8.4', source: 'link:C:/test', update: undefined }]
    },
    async updateBundle() {
      return { from: '1.8.4', to: '1.8.5', step: 'install', result: { application: 'applied' } }
    },
  },
}

const { apply } = await import(asUrl('plugins/ck-control/index.js'))
apply(ctx)
const moduleRoute = capturedRoutes.find(route => route.path === '/ck-suite/modules')
const updateRoute = capturedRoutes.find(route => route.path === '/ck-suite/update')
check(capturedRoutes.length === 2, 'both routes registered')
check(capturedRoutes.every(route => route.auth === 'required'), 'routes rely on DSH required authentication')
check(moduleRoute !== undefined, 'module route path')
check(updateRoute !== undefined, 'update route path')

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

async function call(req, route = moduleRoute) {
  const res = new MockRes()
  await route.handler(req, res)
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const list = await call(new MockReq(null))
check(list.status === 200 && list.data.ok, 'GET returns ok')
check(list.data.modules?.length === MODULES.length,
  `GET lists ${MODULES.length} modules (got ${list.data.modules?.length})`)
check(list.data.modules?.find(m => m.id === 'turn-chime')?.enabled === true, 'GET reports enabled module')
check(list.data.update?.current === '1.8.4', 'GET reports the installed version')
check(list.data.update?.sourceKind === 'link', 'GET reports the local-link install')
check(list.data.update?.latest === null, 'no newer version is advertised by the mocked index')
check(list.data.update?.recommendedDshVersion === '0.3.0-rc.4', 'GET reports the recommended DSH version')
diagnostics.set('skills-manager', 'skill provider unavailable')
const diagnosticList = await call(new MockReq(null))
check(diagnosticList.data.modules?.find(m => m.id === 'skills-manager')?.loadError?.detail === 'skill provider unavailable',
  'GET reports a row diagnostic as a mount error')
diagnostics.clear()

const set = new MockReq(JSON.stringify({ id: 'turn-chime', enabled: false }), {}, 'POST')
const pending = call(set)
set.emit('data', set.body)
set.emit('end')
const setResult = await pending
check(setResult.status === 200 && setResult.data.ok, 'POST returns ok')
check(calls.length === 1 && calls[0][0] === 'include:turn-chime' && calls[0][1] === false,
  'POST disables the turn-chime Loader row through pluginManager')
check(configEdits.length === 0, 'feature toggle does not rewrite ck-control row config')
const after = await call(new MockReq(null))
check(after.data.modules?.find(m => m.id === 'turn-chime')?.enabled === false, 'POST changes reported state')

const bad = new MockReq(JSON.stringify({ id: 'not-a-module', enabled: true }), {}, 'POST')
const badPending = call(bad)
bad.emit('data', bad.body)
bad.emit('end')
const badResult = await badPending
check(badResult.status === 400, 'unknown id rejected')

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

// Feature row writes never go through the settings revision path.
const staleBefore = settingCalls.length
forceStale = true
const staleReq = new MockReq(JSON.stringify({ id: 'turn-chime', enabled: true }), {}, 'POST')
const stalePending = call(staleReq)
staleReq.emit('data', staleReq.body)
staleReq.emit('end')
const stale = await stalePending
forceStale = false
check(stale.status === 200, 'flag writes do not use the settings revision')
check(settingCalls.length === staleBefore, 'flag writes never call settings.update')

// Update route: a manual check re-reads GitHub; apply is blocked for link installs.
const checkReq = new MockReq(JSON.stringify({ action: 'check' }), {}, 'POST')
const checkPending = call(checkReq, updateRoute)
checkReq.emit('data', checkReq.body)
checkReq.emit('end')
check((await checkPending).status === 200, 'manual check action is accepted')

const applyReq = new MockReq(JSON.stringify({ action: 'apply' }), {}, 'POST')
const applyPending = call(applyReq, updateRoute)
applyReq.emit('data', applyReq.body)
applyReq.emit('end')
const applyResult = await applyPending
check(applyResult.status === 400, 'apply is rejected for a local-link install')

const badAction = new MockReq(JSON.stringify({ action: 'nope' }), {}, 'POST')
const badActionPending = call(badAction, updateRoute)
badAction.emit('data', badAction.body)
badAction.emit('end')
check((await badActionPending).status === 400, 'unknown update action rejected')
check((await call(new MockReq(null, {}, 'GET'), updateRoute)).status === 405, 'update route rejects GET')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — control API GET/POST/validation/auth-policy checks passed')
