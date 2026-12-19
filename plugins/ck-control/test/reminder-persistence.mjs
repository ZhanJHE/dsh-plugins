/**
 * ck-control subpackage test: durable update-state reminders, activation and
 * post-update state, corrupt-state reporting and pending-update recovery.
 * Run: node plugins/ck-control/test/reminder-persistence.mjs
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const entryUrl = pathToFileURL(resolve(root, 'plugins/ck-control/index.js')).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const SHA = 'c14bc0e17189089677d1550d6d310955c259fa3a'
const settle = async () => {
  await new Promise(done => setTimeout(done, 100))
  for (let index = 0; index < 8; index += 1) await new Promise(done => setImmediate(done))
}
const loadPlugin = tag => import(`${entryUrl}?case=${tag}-${Date.now()}-${Math.random()}`)
const scratch = mkdtempSync(join(tmpdir(), 'ck-reminder-state-'))
let fixtureIndex = 0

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

function fixture({
  seededState,
  version = '1.9.1',
  installed = '1.9.0',
  source = `git+https://github.com/ZhanJHE/dsh-plugins.git#a14bc0e17189089677d1550d6d310955c259fa3a`,
  update = 'git',
  updateResult = { from: '1.9.0', to: '1.9.1', step: 'install', result: { application: 'applied' } },
} = {}) {
  fixtureIndex += 1
  const home = join(scratch, `home-${fixtureIndex}`)
  mkdirSync(join(home, 'ck-plugin-suite'), { recursive: true })
  process.env.DSH_HOME = home
  const stateFile = join(home, 'ck-plugin-suite', 'update-state.json')
  if (seededState !== undefined) {
    writeFileSync(stateFile, typeof seededState === 'string' ? seededState : `${JSON.stringify(seededState, null, 2)}\n`, 'utf8')
  }
  const routes = []
  const updates = []
  const webServer = {
    register(route) { routes.push(route); return () => {} },
    getOrigin: () => 'http://127.0.0.1:20504',
  }
  const ctx = {
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    on: () => () => {},
    get(name) {
      if (name === 'webServer') return webServer
      return undefined
    },
    profileContext: { name: 'web' },
    settings: { describe: () => [] },
    pluginManager: {
      listPlugins: async () => [],
      setPluginEnabled: async () => ({ application: 'applied' }),
      listBundles: async () => [{ name: '@zhanjhe/dsh-plugins', version: installed, source, update }],
      updateBundle: async (...args) => { updates.push(args); return updateResult },
    },
    logger: { warn() {}, error() {} },
  }
  globalThis.fetch = async () => ({
    ok: true,
    text: async () => JSON.stringify({
      format: 1,
      plugins: [{
        name: '@zhanjhe/dsh-plugins',
        versions: [{ version, recommendedDsh: '0.3.0-rc.4', source: { type: 'git', url: 'https://github.com/ZhanJHE/dsh-plugins.git', commit: SHA } }],
      }],
    }),
  })
  return { ctx, routes, updates, stateFile, readState: () => JSON.parse(readFileSync(stateFile, 'utf8')) }
}

async function call(instance, path, body, method = 'POST') {
  const route = instance.routes.find(item => item.path === path)
  const req = new MockReq(body, method)
  const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text ?? '' } }
  const pending = route.handler(req, res)
  if (method === 'POST') { req.emit('data', req.body); req.emit('end') }
  await pending
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const originalError = console.error
console.error = () => {}
try {
  // 1. Startup check records once in the state file, not in profile config.
  const first = fixture()
  const { apply: applyFirst } = await loadPlugin('first')
  applyFirst(first.ctx)
  await settle()
  const status1 = await call(first, '/ck-suite/modules', undefined, 'GET')
  check(status1.data.update?.latest === '1.9.1', 'newer version is advertised')
  check(first.readState().remindedVersions.includes('1.9.1'), 'reminder is persisted in update-state.json')
  check(first.updates.length === 0, 'checking does not update')

  // 2. State survives a fresh activation: candidate remains actionable and is
  // not appended to remindedVersions again.
  const persisted = fixture({
    version: '1.9.2',
    installed: '1.9.1',
    seededState: { version: 1, remindedVersions: ['1.9.2'], history: [], pendingUpdate: null },
  })
  const { apply: applyRestart } = await loadPlugin('restart')
  applyRestart(persisted.ctx)
  await settle()
  const status2 = await call(persisted, '/ck-suite/modules', undefined, 'GET')
  check(status2.data.update?.latest === '1.9.2', 'persisted reminder keeps a fresh activation actionable')
  check(persisted.readState().remindedVersions.join(',') === '1.9.2', 'no duplicate reminder entry after restart')
  const restartedApply = await call(persisted, '/ck-suite/update', { action: 'apply' })
  check(restartedApply.status === 200 && restartedApply.data.application === 'applied',
    'apply works after a fresh activation')
  check(persisted.updates.length === 1 && persisted.updates[0][1] === '1.9.2',
    'the fresh activation updates to the advertised candidate')

  // 3. Applying records the previous pinned source and clears the candidate.
  const applied = fixture()
  const { apply: applyCase } = await loadPlugin('apply')
  applyCase(applied.ctx)
  await settle()
  const before = await call(applied, '/ck-suite/modules', undefined, 'GET')
  check(before.data.update?.latest === '1.9.1', 'candidate exists before apply')
  const appliedResult = await call(applied, '/ck-suite/update', { action: 'apply' })
  check(appliedResult.data.application === 'applied', 'apply reports success')
  const after = await call(applied, '/ck-suite/modules', undefined, 'GET')
  check(after.data.update?.latest === null, 'candidate is cleared after apply')
  check(applied.updates.length === 1, 'updateBundle is called exactly once')
  check(applied.readState().history.some(item => item.version === '1.9.0'), 'previous installed version is saved')
  check(applied.readState().pendingUpdate === null, 'pending marker is cleared after success')

  // 4. A corrupt state file is reported, never silently overwritten.
  const corrupt = fixture({ seededState: '{broken' })
  const { apply: applyCorrupt } = await loadPlugin('corrupt')
  applyCorrupt(corrupt.ctx)
  await settle()
  const corruptStatus = await call(corrupt, '/ck-suite/modules', undefined, 'GET')
  check(corruptStatus.data.update?.error === 'state_corrupt', 'corrupt update state is reported')
  check(readFileSync(corrupt.stateFile, 'utf8') === '{broken', 'corrupt state file stays untouched')

  // 5. A pending update left by an interrupted activation reconciles against
  // the actually installed version.
  const recovered = fixture({
    installed: '1.9.1',
    version: '1.9.1',
    seededState: {
      version: 1,
      remindedVersions: ['1.9.1'],
      history: [],
      pendingUpdate: {
        from: { version: '1.9.0', source: `git+https://github.com/ZhanJHE/dsh-plugins.git#${SHA}` },
        toVersion: '1.9.1',
        toCommit: SHA,
        startedAt: '2026-12-19T00:00:00.000Z',
      },
    },
  })
  const { apply: applyRecovered } = await loadPlugin('recovered')
  applyRecovered(recovered.ctx)
  await settle()
  const recoveredState = recovered.readState()
  check(recoveredState.pendingUpdate === null, 'pending update marker is cleared after reconciliation')
  check(recoveredState.history.some(item => item.version === '1.9.0'), 'completed update adds its previous version to history')
} finally {
  console.error = originalError
  rmSync(scratch, { recursive: true, force: true })
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — durable update reminders, restart idempotency, corruption and recovery passed')
