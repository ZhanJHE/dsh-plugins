/**
 * ck-control subpackage test: configEditor-backed update reminders,
 * restart idempotency, strict number validation and post-update state.
 * Run: node plugins/ck-control/test/reminder-persistence.mjs
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const entryUrl = pathToFileURL(resolve(root, 'plugins/ck-control/index.js')).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const SHA = 'c14bc0e17189089677d1550d6d310955c259fa3a'
const settle = async () => { for (let index = 0; index < 8; index += 1) await new Promise(done => setImmediate(done)) }
const loadPlugin = tag => import(`${entryUrl}?case=${tag}-${Date.now()}`)

class MockReq {
  constructor(body, method = 'GET') {
    this.method = method
    this.headers = { 'content-type': 'application/json' }
    this.body = JSON.stringify(body ?? {})
    this.handlers = new Map()
  }
  on(event, callback) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), callback])
    return this
  }
  emit(event, ...args) { for (const callback of this.handlers.get(event) ?? []) callback(...args) }
  resume() {}
}

function fixture({ config = {}, version = '1.9.1', installed = '1.9.0', update = 'git', updateResult = { application: 'applied' } } = {}) {
  const routes = []
  const writes = []
  const updates = []
  const value = { ...config }
  const entry = { options: { id: 'ck-control', config: value } }
  const editor = {
    configuration: () => [{ entry, inherited: {}, override: value }],
    async edit(target, change) {
      if (target !== entry) throw new Error('wrong entry')
      writes.push(structuredClone(entry.options.config))
      const next = change(structuredClone(entry.options.config), {})
      entry.options.config = next
      Object.keys(value).forEach(key => delete value[key])
      Object.assign(value, next)
    },
  }
  const settingsWrites = []
  const settings = {
    describe: () => [{ ns: 'subagent', revision: 1, value: { maxActiveSubagents: 8 } }],
    async update(ns, patch, revision) {
      settingsWrites.push([ns, patch, revision])
      if (revision !== 1) { const error = new Error('conflict'); error.code = 'SETTINGS_CONFLICT'; throw error }
    },
  }
  const webServer = {
    register(route) { routes.push(route); return () => {} },
    getOrigin: () => 'http://127.0.0.1:20504',
  }
  const ctx = {
    fiber: { entry },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    get(name) {
      if (name === 'webServer') return webServer
      if (name === 'connection') return { requestRejection: () => undefined }
      if (name === 'configEditor') return editor
      return undefined
    },
    settings,
    pluginManager: {
      listPlugins: async () => [],
      setPluginEnabled: async () => ({ application: 'applied' }),
      listBundles: async () => [{
        name: '@local/ck-plugin-suite', version: installed,
        source: 'git+https://github.com/ZhanJHE/dsh-plugins.git#a14bc0e17189089677d1550d6d310955c259fa3a',
        update,
      }],
      updateBundle: async (...args) => { updates.push(args); return updateResult },
    },
  }
  globalThis.fetch = async () => ({
    ok: true,
    text: async () => JSON.stringify({
      format: 1,
      plugins: [{
        name: '@local/ck-plugin-suite',
        versions: [{
          version,
          source: { type: 'git', url: 'https://github.com/ZhanJHE/dsh-plugins.git', commit: SHA },
        }],
      }],
    }),
  })
  return { ctx, routes, writes, settingsWrites, updates, entry, editor }
}

async function call(fixture, path, body, method = 'POST') {
  const route = fixture.routes.find(item => item.path === path)
  const req = new MockReq(body ?? {}, method)
  const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text ?? '' } }
  const pending = route.handler(req, res)
  if (method === 'POST') { req.emit('data', req.body); req.emit('end') }
  await pending
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

// Expected 400s are logged by the Host handler; keep the test output readable.
const originalError = console.error
console.error = () => {}

// 1. Startup check writes to configEditor, not to the settings form.
const { apply: applyFirst } = await loadPlugin('first')
const first = fixture()
applyFirst(first.ctx)
await settle()
const status1 = await call(first, '/ck-suite/modules', undefined, 'GET')
check(status1.data.update?.latest === '1.9.1', 'newer version is advertised')
check(first.writes.length === 1, 'reminder is written through configEditor once')
check(first.entry.options.config.remindedVersions?.includes('1.9.1'), 'reminder key lives in ck-control config')
check(first.settingsWrites.length === 0, 'settings form is not used for reminders')

// 2. A plugin restart with a stale descriptor must not advertise it again.
const { apply: applyRestart } = await loadPlugin('restart')
const beforeRestart = fixture()
applyRestart(beforeRestart.ctx)
await settle()
const afterRestart = fixture({ config: {} })
applyRestart(afterRestart.ctx)
await settle()
const status2 = await call(afterRestart, '/ck-suite/modules', undefined, 'GET')
check(status2.data.update?.latest === null, 'in-process marker survives a restart')
check(afterRestart.writes.length === 0, 'no duplicate reminder write after restart')

// 3. Strict number validation for the global concurrency option.
for (const value of [true, '4', [4], null]) {
  const result = await call(first, '/ck-suite/modules', {
    id: 'session-subagent-models-host', option: 'maxActiveSubagents', value,
  })
  check(result.status === 400, `option value ${JSON.stringify(value)} is rejected`)
}
check(first.settingsWrites.length === 0, 'rejected values never reach settings.update')
const good = await call(first, '/ck-suite/modules', {
  id: 'session-subagent-models-host', option: 'maxActiveSubagents', value: 4,
})
check(good.status === 200 && good.data.value === 4, 'plain number is accepted')

// 4. Applying an update clears the cached candidate.
const { apply: applyUpdateCase } = await loadPlugin('apply')
const applied = fixture()
applyUpdateCase(applied.ctx)
await settle()
const before = await call(applied, '/ck-suite/modules', undefined, 'GET')
check(before.data.update?.latest === '1.9.1', 'candidate exists before apply')
const appliedResult = await call(applied, '/ck-suite/update', { action: 'apply' })
check(appliedResult.data.application === 'applied', 'apply reports success')
const after = await call(applied, '/ck-suite/modules', undefined, 'GET')
check(after.data.update?.latest === null, 'candidate is cleared after apply')
check(applied.updates.length === 1, 'updateBundle is called exactly once')

console.error = originalError
if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — configEditor reminders, restart idempotency and strict option validation passed')
