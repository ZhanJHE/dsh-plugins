/**
 * GitHub update check, manual refresh, exact DSH-engine filtering and
 * once-per-version reminders.
 * Run: node test/auto-update.mjs
 */
import { dirname, resolve } from 'node:path'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const { DSH_VERSION_AT_CREATION } = await import(asUrl('shared/catalog.js'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const SHA = 'b14bc0e17189089677d1550d6d310955c259fa3a'
const settle = async () => {
  await new Promise(done => setTimeout(done, 100))
  for (let index = 0; index < 6; index += 1) await new Promise(done => setImmediate(done))
}

function indexDoc(versions, engines = {}, yanked = []) {
  return {
    format: 1,
    plugins: [{
      name: '@zhanjhe/dsh-plugins',
      versions: versions.map(version => ({
        version,
        engines: { dsh: engines[version] ?? DSH_VERSION_AT_CREATION },
        recommendedDsh: engines[version] ?? DSH_VERSION_AT_CREATION,
        source: {
          type: 'git',
          url: 'https://github.com/ZhanJHE/dsh-plugins.git',
          commit: SHA,
        },
      })),
      yanked: yanked.map(item => ({
        ...item,
        source: item.source ?? {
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

const homes = []
async function fixture({ versions = ['1.8.4'], engines = {}, yanked = [], bundle, reminders = [], memory = false, updateResult = { from: '1.8.4', to: '1.8.5', step: 'install', result: { application: 'applied' } }, failFetch = false, failNetwork = false, failRaw = false, invalidIndex = false, deferFirst = false }) {
  const home = mkdtempSync(join(tmpdir(), 'ck-auto-update-'))
  homes.push(home)
  process.env.DSH_HOME = home
  const stateFile = join(home, 'ck-plugin-suite', 'update-state.json')
  if (memory) {
    mkdirSync(join(home, 'ck-plugin-suite'), { recursive: true })
    writeFileSync(join(home, 'ck-plugin-suite', 'memory.json'), '{"version":1,"revision":1,"entries":[]}\n', 'utf8')
  }
  let fetches = 0
  const urls = []
  let releaseFirst = () => {}
  const firstGate = deferFirst ? new Promise(resolve => { releaseFirst = resolve }) : null
  globalThis.fetch = async givenUrl => {
    fetches += 1
    urls.push(String(givenUrl))
    if (fetches === 1 && firstGate !== null) await firstGate
    if (failFetch) throw Object.assign(new Error('offline'), { name: 'AbortError' })
    if (failNetwork) throw new TypeError('fetch failed')
    if (failRaw && String(givenUrl).startsWith('https://raw.githubusercontent.com/')) throw new TypeError('fetch failed')
    if (invalidIndex) return { ok: true, text: async () => '{}' }
    return { ok: true, text: async () => JSON.stringify(indexDoc(versions, engines, yanked)) }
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
    profileContext: { name: 'web' },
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
    stateFile,
    readState: () => JSON.parse(readFileSync(stateFile, 'utf8')),
    stateExists: () => existsSync(stateFile),
    releaseFirst,
    get fetches() { return fetches },
    get urls() { return urls },
    get reminders() { return reminders },
  }
}

const gitBundle = { name: '@zhanjhe/dsh-plugins', version: '1.8.4', source: 'git+https://github.com/ZhanJHE/dsh-plugins.git#a14bc0e17189089677d1550d6d310955c259fa3a', update: 'git' }
const linkBundle = { name: '@zhanjhe/dsh-plugins', version: '1.8.4', source: 'link:C:/test', update: undefined }

// One startup fetch advertises a newer version and records it once.
const newer = await fixture({ versions: ['1.8.4', '1.8.5'], bundle: gitBundle })
const newerStatus = await newer.status()
check(newer.fetches === 1, 'check runs once at activation')
check(newerStatus.data.update?.latest === '1.8.5', 'newer version is advertised')
check(newer.readState().remindedVersions.includes('1.8.5'), 'reminder is persisted in the durable update state')
check(newer.settingsWrites.length === 0, 'reminder no longer writes the settings form')
check((await newer.status()).data.update?.latest === '1.8.5', 'panel reads the cached status')
check(newer.fetches === 1, 'reading status never re-fetches')

// A persisted reminder suppresses the duplicate config write, not the update:
// after a reload/next activation the fresh instance must still advertise the
// candidate and allow one-click apply without a manual check.
const reminded = await fixture({ versions: ['1.8.4', '1.8.5'], bundle: gitBundle, reminders: ['1.8.5'] })
check((await reminded.status()).data.update?.latest === '1.8.5',
  'already-reminded version remains available after a fresh activation')
check(reminded.settingsWrites.length === 0, 'no duplicate reminder write')
const remindedApply = await reminded.post('apply')
check(remindedApply.status === 200 && reminded.updates.length === 1,
  'one-click apply works directly for an already-reminded candidate after reload')

const same = await fixture({ versions: ['1.8.3', '1.8.4'], bundle: gitBundle })
check((await same.status()).data.update?.latest === null, 'same version is not advertised')

// Yanked releases never become candidates. The current yanked install stays
// visible with its reason and the best lower active release is offered as an
// offline rollback command for the running profile.
const withheld = await fixture({
  versions: ['1.8.3'],
  bundle: { ...gitBundle, version: '1.8.4' },
  yanked: [{ version: '1.8.4', yankedAt: '2026-12-19T00:00:00.000Z', reason: 'broken cache migration', replacedBy: '1.8.5' }],
})
const withheldStatus = await withheld.status()
check(withheldStatus.data.update?.latest === null, 'a newer yanked version is not offered')
check(withheldStatus.data.update?.yankedCurrent?.version === '1.8.4', 'the installed yanked version is reported')
check(withheldStatus.data.update?.yankedCurrent?.reason === 'broken cache migration', 'the withdrawal reason is visible')
check(withheldStatus.data.update?.rollback?.version === '1.8.3', 'the best lower active release is the rollback target')
check(withheldStatus.data.update?.rollback?.commit === SHA
  && withheldStatus.data.update.rollback.command.startsWith('dsh plugin --profile web add git+https://github.com/ZhanJHE/dsh-plugins.git#')
  && withheldStatus.data.update.rollback.command.endsWith(SHA),
'the rollback command pins the previous commit and names the profile')
const withheldNoRollback = await fixture({
  versions: ['1.8.4'],
  bundle: { ...gitBundle, version: '1.8.4' },
  yanked: [{ version: '1.8.4', reason: '' }],
})
check((await withheldNoRollback.status()).data.update?.rollback === null, 'no lower active version means no rollback target')
const rollbackWithMemory = await fixture({
  versions: ['0.7.1'],
  memory: true,
  bundle: { ...gitBundle, version: '0.8.1' },
  yanked: [{ version: '0.8.1', reason: '' }],
})
const rollbackMemoryStatus = await rollbackWithMemory.status()
check(typeof rollbackMemoryStatus.data.update?.rollback?.prepareCommand === 'string'
  && rollbackMemoryStatus.data.update.rollback.prepareCommand.includes('export-legacy-memory.mjs'),
'rollback below 0.8.0 exports memory to the legacy AGENTS.md block first')
const mixed = await fixture({ versions: ['1.8.4', '1.8.5'], bundle: gitBundle, yanked: [{ version: '1.8.5', reason: 'bad' }] })
check((await mixed.status()).data.update?.error === 'invalid_index', 'a version in both active and yanked lists is invalid')

const offline = await fixture({ bundle: gitBundle, failFetch: true })
check((await offline.status()).data.update?.error === 'timeout', 'offline check reports a stable code')

// Transport failures are reported as network errors, not an invalid index.
const network = await fixture({ bundle: gitBundle, failNetwork: true })
check((await network.status()).data.update?.error === 'network', 'network failure is reported as network')
check(network.fetches === 2, 'network failures try both trusted index URLs')
const invalid = await fixture({ bundle: gitBundle, invalidIndex: true })
check((await invalid.status()).data.update?.error === 'invalid_index', 'invalid index content is reported as invalid_index')

// A blocked raw host falls back to the official GitHub Pages copy.
const fallback = await fixture({ versions: ['1.8.5'], bundle: gitBundle, failRaw: true })
const fallbackStatus = await fallback.status()
check(fallback.fetches === 2
  && fallback.urls[0].startsWith('https://raw.githubusercontent.com/ZhanJHE/dsh-plugins/main/market/index.json')
  && fallback.urls[1].startsWith('https://zhanjhe.github.io/dsh-plugins/market/index.json'),
'raw failure falls back to the official GitHub Pages index')
check(fallbackStatus.data.update?.latest === '1.8.5' && fallbackStatus.data.update?.error === null,
  'fallback index result is used')
const clientSource = readFileSync(resolve(root, 'plugins/ck-control/client.js'), 'utf8')
check((clientSource.match(/updateErrNetwork:/gu) ?? []).length === 2,
  'network error message is localized in both languages')

// A manual check bypasses the startup cache and re-reads GitHub.
const manual = await fixture({ versions: ['1.8.5'], bundle: gitBundle })
const manualResult = await manual.post('check')
check(manualResult.status === 200 && manualResult.data.update?.latest === '1.8.5', 'manual check returns the available update')
check(manual.fetches === 2, 'manual check re-fetches after the startup check')

// A manually requested check still re-reads the index when the candidate was
// already reminded; it neither drops the offer nor repeats the reminder write.
const remindedManual = await fixture({ versions: ['1.8.5'], bundle: gitBundle, reminders: ['1.8.5'] })
check((await remindedManual.status()).data.update?.latest === '1.8.5', 'startup check keeps the reminded candidate available')
const remindedChecked = await remindedManual.post('check')
check(remindedChecked.status === 200 && remindedChecked.data.update?.latest === '1.8.5',
  'manual check shows an already-reminded candidate')
check(remindedManual.settingsWrites.length === 0, 'manual check does not duplicate the reminder write')

// A manual check issued while the startup fetch is in flight re-checks after it.
const raced = await fixture({ versions: ['1.8.5'], bundle: gitBundle, reminders: ['1.8.5'], deferFirst: true })
check(raced.fetches === 1, 'startup fetch can still be in flight')
const racedPending = raced.post('check')
raced.releaseFirst()
const racedResult = await racedPending
check(racedResult.status === 200 && racedResult.data.update?.latest === '1.8.5',
  'manual check during the startup fetch re-checks and shows an already-reminded candidate')
check(raced.fetches === 2, 'manual check runs a fresh fetch after the in-flight startup request')

// A newer release with a different DSH recommendation is still offered and
// the recommendation is shown as advice, never as a blocking gate.
const recommendedElsewhere = await fixture({ versions: ['1.8.4', '1.8.5'], engines: { '1.8.5': '0.3.1' }, bundle: gitBundle })
const recommendedElsewhereStatus = await recommendedElsewhere.status()
check(recommendedElsewhereStatus.data.update?.latest === '1.8.5', 'newer release is offered when its DSH recommendation differs')
check(recommendedElsewhereStatus.data.update?.latestRecommendedDsh === '0.3.1', 'panel reports the candidate recommended DSH version')
const recommendedElsewhereApply = await recommendedElsewhere.post('apply')
check(recommendedElsewhereApply.status === 200 && recommendedElsewhere.updates.length === 1,
  'DSH recommendation mismatch does not block an update')

const applied = await fixture({ versions: ['1.8.5'], bundle: gitBundle })
const applyResult = await applied.post('apply')
check(applied.updates.length === 1, 'apply calls updateBundle once')
check(applied.updates[0][0] === '@zhanjhe/dsh-plugins' && applied.updates[0][1] === '1.8.5', 'apply uses the remote version')
check(applied.updates[0][2]?.spec === `git+https://github.com/ZhanJHE/dsh-plugins.git#${SHA}`, 'apply pins the exact commit')
check(applyResult.data.application === 'applied' && applyResult.data.needsRestart === false, 'apply result is reported')
const applyState = applied.readState()
check(applyState.pendingUpdate === null, 'pending update marker is cleared after apply')
check(applyState.history.some(item => item.version === '1.8.4' && item.source.includes('#a14bc0e17189089677d1550d6d310955c259fa3a')),
  'previous installed version and source are recorded for offline rollback')

const restart = await fixture({ versions: ['1.8.5'], bundle: gitBundle, updateResult: { from: '1.8.4', to: '1.8.5', step: 'install', result: { application: 'restart-required' } } })
check((await restart.post('apply')).data.needsRestart === true, 'restart-required is surfaced')

const failedUpdate = await fixture({
  versions: ['1.8.5'],
  bundle: gitBundle,
  updateResult: {
    from: '1.8.4', to: '1.8.5', step: 'install',
    result: {
      changed: false, application: 'failed', stage: 'install', target: '@zhanjhe/dsh-plugins',
      error: { code: 'operation-error' },
    },
  },
})
const failedApply = await failedUpdate.post('apply')
const failedStatus = await failedUpdate.status()
check(failedApply.data.ok === false && failedApply.status >= 400, 'failed updateBundle result is reported as an error')
check(failedApply.data.application === undefined, 'failed update is not reported as applied')
check(failedStatus.data.update?.latest === '1.8.5', 'failed update keeps the pending candidate')

const restoreFailed = await fixture({
  versions: ['1.8.5'],
  bundle: gitBundle,
  updateResult: {
    from: '1.8.4', to: '1.8.5', step: 'install',
    result: { application: 'failed' },
    restore: { application: 'failed' },
  },
})
const restoreFailedResult = await restoreFailed.post('apply')
check(restoreFailedResult.status >= 400 && String(restoreFailedResult.data.error).includes('旧版本也未能恢复'),
  'a failed restore is reported distinctly')

const restoreApplied = await fixture({
  versions: ['1.8.5'],
  bundle: gitBundle,
  updateResult: {
    from: '1.8.4', to: '1.8.5', step: 'install',
    result: { application: 'failed' },
    restore: { application: 'applied' },
  },
})
const restoreAppliedResult = await restoreApplied.post('apply')
check(restoreAppliedResult.status >= 400 && String(restoreAppliedResult.data.error).includes('更新未生效')
  && !String(restoreAppliedResult.data.error).includes('旧版本也未能恢复'),
'a successful restore still reports that the target update failed')

const linked = await fixture({ versions: ['1.8.5'], bundle: linkBundle })
const linkedApply = await linked.post('apply')
check(linkedApply.status === 400 && linked.updates.length === 0, 'local-link install cannot apply')

const shorthand = await fixture({
  versions: ['1.8.5'],
  bundle: {
    ...gitBundle,
    source: 'github:ZhanJHE/dsh-plugins#a14bc0e17189089677d1550d6d310955c259fa3a',
  },
})
const shorthandStatus = await shorthand.status()
check(shorthandStatus.data.update?.sourceKind === 'git' && shorthandStatus.data.update?.updatable === true,
  'a github: install is treated as a git update source')
check(shorthandStatus.data.update?.latest === '1.8.5', 'a github: install is offered the update')
const shorthandApply = await shorthand.post('apply')
check(shorthandApply.status === 200 && shorthand.updates.length === 1, 'a github: install can apply the pinned update')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — GitHub update check, manual refresh, DSH filtering and reminders passed')
for (const home of homes) rmSync(home, { recursive: true, force: true })
