/**
 * Startup-only GitHub update check with once-per-version reminders.
 * Run: node test/auto-update.mjs
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const SHA = 'b14bc0e17189089677d1550d6d310955c259fa3a'
const settle = async () => { for (let index = 0; index < 6; index += 1) await new Promise(done => setImmediate(done)) }

function indexDoc(versions) {
  return {
    format: 1,
    plugins: [{
      name: '@local/ck-plugin-suite',
      versions: versions.map(version => ({
        version,
        source: {
          type: 'git',
          url: 'https://github.com/ZhanJHE/dsh-plugins.git',
          commit: SHA,
        },
      })),
    }],
  }
}

class MockReq {
  constructor(body, method = 'POST') {
    this.headers = { 'content-type': 'application/json' }
    this.method = method
    this.body = body
    this.handlers = new Map()
  }
  on(event, callback) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), callback])
    return this
  }
  emit(event, ...args) { for (const callback of this.handlers.get(event) ?? []) callback(...args) }
  resume() {}
}

async function fixture({ versions = ['1.8.4'], bundle, reminders = [], updateResult = { application: 'applied' }, failFetch = false }) {
  let fetches = 0
  globalThis.fetch = async () => {
    fetches += 1
    if (failFetch) throw Object.assign(new Error('offline'), { name: 'AbortError' })
    return { ok: true, text: async () => JSON.stringify(indexDoc(versions)) }
  }
  const routes = []
  const updates = []
  const settingsWrites = []
  let revision = 1
  const webServer = {
    register(route) { routes.push(route); return () => {} },
    getOrigin: () => 'http://127.0.0.1:2360',
  }
  const settings = {
    describe: () => [{
      ns: 'ck-control',
      revision,
      value: { remindedVersions: [...reminders] },
    }],
    async update(ns, patch, expectedRevision) {
      settingsWrites.push([ns, patch, expectedRevision])
      if (expectedRevision !== revision) {
        const error = new Error('conflict')
        error.code = 'SETTINGS_CONFLICT'
        throw error
      }
      revision += 1
      reminders = [...(patch.remindedVersions ?? reminders)]
    },
  }
  const ctx = {
    get: name => name === 'webServer' ? webServer
      : name === 'connection' ? { requestRejection: () => undefined }
        : undefined,
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    on: () => () => {},
    settings,
    pluginManager: {
      listPlugins: async () => [],
      setPluginEnabled: async () => ({ application: 'applied' }),
      listBundles: async () => [bundle],
      updateBundle: async (...args) => { updates.push(args); return updateResult },
    },
    webServer,
    connection: { requestRejection: () => undefined },
    logger: { warn() {}, error() {} },
  }
  const { apply } = await import(`${asUrl('plugins/ck-control/index.js')}?auto-update=${Date.now()}-${Math.random()}`)
  apply(ctx)
  await settle()
  const route = path => routes.find(item => item.path === path)
  async function call(entry, method = 'POST') {
    const req = new MockReq(entry === undefined ? undefined : JSON.stringify(entry), method)
    const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text ?? '' } }
    const pending = route(method === 'GET' ? '/ck-suite/modules' : '/ck-suite/update').handler(req, res)
    if (method === 'POST') {
      req.emit('data', req.body)
      req.emit('end')
    }
    await pending
    return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
  }
  return {
    status: () => call(undefined, 'GET'),
    post: action => call({ action }),
    updates,
    settingsWrites,
    get fetches() { return fetches },
    get reminders() { return reminders },
  }
}

const gitBundle = { name: '@local/ck-plugin-suite', version: '1.8.4', source: 'git+https://github.com/ZhanJHE/dsh-plugins.git#a14bc0e17189089677d1550d6d310955c259fa3a', update: 'git' }
const linkBundle = { name: '@local/ck-plugin-suite', version: '1.8.4', source: 'link:C:/test', update: undefined }

// One startup fetch advertises a newer version and records it once.
const newer = await fixture({ versions: ['1.8.4', '1.8.5'], bundle: gitBundle })
const newerStatus = await newer.status()
check(newer.fetches === 1, 'check runs once at activation')
check(newerStatus.data.update?.latest === '1.8.5', 'newer version is advertised')
check(newer.settingsWrites.some(([, patch]) => patch.remindedVersions?.includes('1.8.5')), 'reminder is persisted')
check((await newer.status()).data.update?.latest === '1.8.5', 'panel reads the cached status')
check(newer.fetches === 1, 'reading status never re-fetches')

// An already-reminded version stays silent on the next activation.
const reminded = await fixture({ versions: ['1.8.4', '1.8.5'], bundle: gitBundle, reminders: ['1.8.5'] })
check((await reminded.status()).data.update?.latest === null, 'reminded version is not shown again')
check(reminded.settingsWrites.length === 0, 'no duplicate reminder write')

const same = await fixture({ versions: ['1.8.3', '1.8.4'], bundle: gitBundle })
check((await same.status()).data.update?.latest === null, 'same version is not advertised')

const offline = await fixture({ bundle: gitBundle, failFetch: true })
check((await offline.status()).data.update?.error === 'timeout', 'offline check reports a stable code')

// Manual checks are gone; apply uses the cached startup result only.
const manual = await fixture({ versions: ['1.8.5'], bundle: gitBundle })
check((await manual.post('check')).status === 400, 'manual check action is rejected')
check(manual.fetches === 1, 'manual check did not fetch')

const applied = await fixture({ versions: ['1.8.5'], bundle: gitBundle })
const applyResult = await applied.post('apply')
check(applied.updates.length === 1, 'apply calls updateBundle once')
check(applied.updates[0][0] === '@local/ck-plugin-suite' && applied.updates[0][1] === '1.8.5', 'apply uses the remote version')
check(applied.updates[0][2]?.spec === `git+https://github.com/ZhanJHE/dsh-plugins.git#${SHA}`, 'apply pins the exact commit')
check(applyResult.data.application === 'applied' && applyResult.data.needsRestart === false, 'apply result is reported')

const restart = await fixture({ versions: ['1.8.5'], bundle: gitBundle, updateResult: { application: 'restart-required' } })
check((await restart.post('apply')).data.needsRestart === true, 'restart-required is surfaced')

const linked = await fixture({ versions: ['1.8.5'], bundle: linkBundle })
const linkedApply = await linked.post('apply')
check(linkedApply.status === 400 && linked.updates.length === 0, 'local-link install cannot apply')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — startup-only update check and once-per-version reminders passed')
