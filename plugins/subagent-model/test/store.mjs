/**
 * subagent-model Host store/route/policy checks. Zero dependencies, mock ctx.
 * Run: node plugins/subagent-model/test/store.mjs
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'ck-subagent-model-'))
process.env.DSH_HOME = home
const file = join(home, 'ck-plugin-suite', 'subagent-model.json')
const mod = await import(new URL('../index.js', import.meta.url))

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const ORIGIN = 'http://127.0.0.1:23999'

function makeRes() {
  return {
    statusCode: 0, headers: {}, body: '', writableEnded: false,
    setHeader(k, v) { this.headers[k] = v },
    end(b) { this.body = b; this.writableEnded = true },
  }
}
function makeReq(method, body) {
  const req = new EventEmitter()
  req.method = method
  req.headers = { origin: ORIGIN, 'content-type': 'application/json' }
  queueMicrotask(() => {
    if (body !== undefined) req.emit('data', JSON.stringify(body))
    req.emit('end')
  })
  return req
}

const POLICY_NS = 'subagent-model-selection-settings'
const originalPolicy = { enabled: true, allowedModels: [{ provider: 'p-old', model: 'm-old' }] }

function makeCtx(options = {}) {
  const routes = []
  const disposers = []
  const handlers = {}
  const selects = []
  const updates = []
  let revision = 1
  let policyValue = { ...originalPolicy, allowedModels: [...originalPolicy.allowedModels] }
  const liveAgents = options.liveAgents ?? []
  const resolveImpl = options.resolveImpl ?? (async () => ({}))
  const updateImpl = options.updateImpl
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    on(event, handler) { handlers[event] = handler; return () => {} },
    get(name) {
      if (name === 'webServer') return ctx.webServer
      if (name === 'connection') return { requestRejection: () => undefined }
      return undefined
    },
    webServer: { getOrigin: () => ORIGIN, register(route) { routes.push(route); return () => {} } },
    settings: {
      describe() { return [{ ns: POLICY_NS, value: { ...policyValue }, revision }] },
      async update(ns, patch, rev) {
        updates.push([ns, patch, rev])
        if (rev !== revision) { const e = new Error('stale'); e.code = 'SETTINGS_CONFLICT'; throw e }
        if (updateImpl) await updateImpl(ns, patch, rev)
        policyValue = { ...policyValue, ...patch }
        revision += 1
      },
    },
    llm: {
      resolveCallConfig: resolveImpl,
      listProviders: () => [{ id: 'p1', name: 'Provider One' }],
      listModels: async () => [{ id: 'm1', name: 'Model One' }],
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'high', name: 'High' }] } }),
    },
    agents: { list: () => liveAgents },
  }
  return { ctx, routes, disposers, handlers, selects, updates, policy: () => policyValue }
}

function subagent(id) {
  return { session: { id, header: { origin: 'subagent' } }, model: { select(sel) { this.last = sel } } }
}

async function call(route, method, body) {
  const res = makeRes()
  await route.handler(makeReq(method, body), res)
  return { status: res.statusCode, json: JSON.parse(res.body || '{}') }
}

// --- 1. Default pin is disabled; save pins route, backs up and syncs policy ---
{
  const child = subagent('child-1')
  const env = makeCtx({ liveAgents: [child, { session: { header: { origin: 'user' } }, model: { select() { throw new Error('must not select non-subagent') } } }] })
  mod.apply(env.ctx)
  const pinRoute = env.routes.find(r => r.path === '/ck-suite/subagent-model')
  const catalogRoute = env.routes.find(r => r.path === '/ck-suite/subagent-model/catalog')
  check(pinRoute !== undefined && catalogRoute !== undefined, 'both routes registered')

  const get0 = await call(pinRoute, 'GET')
  check(get0.status === 200 && get0.json.pin.enabled === false, 'default pin disabled')

  const save = await call(pinRoute, 'POST', { action: 'save', enabled: true, provider: 'p1', model: 'm1', reasoningEffort: 'high' })
  check(save.status === 200 && save.json.ok === true, 'save accepted')
  check(save.json.liveSynced === 1, 'only the subagent synced')
  check(child.model.last?.provider === 'p1' && child.model.last?.model === 'm1' && child.model.last?.reasoningEffort === 'high', 'live subagent selected pin')
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  check(stored.version === 1 && stored.enabled === true && stored.provider === 'p1', 'sidecar persisted')
  check(stored.nativePolicyBackup?.enabled === true && stored.nativePolicyBackup.allowedModels[0].model === 'm-old', 'pre-install policy backed up')
  check(env.policy().enabled === true && env.policy().allowedModels.length === 1 && env.policy().allowedModels[0].model === 'm1', 'native policy synced to single route')

  const catalog = await call(catalogRoute, 'GET')
  check(catalog.status === 200 && catalog.json.groups[0].models[0].efforts[0].id === 'high', 'catalog carries efforts')

  // Disable restores the backup.
  const off = await call(pinRoute, 'POST', { action: 'save', enabled: false })
  check(off.status === 200, 'disable accepted')
  check(env.policy().enabled === true && env.policy().allowedModels[0].model === 'm-old', 'disable restored pre-install policy')

  // Unload restore is a no-op safe path (backup already restored value).
  for (const dispose of env.disposers) dispose()
}

// --- 2. Invalid route is rejected before anything is persisted ---
{
  writeFileSync(file, JSON.stringify({ version: 1, enabled: false, provider: '', model: '', nativePolicyBackup: null }))
  const env = makeCtx({ resolveImpl: async () => { throw new Error('unknown model') } })
  mod.apply(env.ctx)
  const route = env.routes.find(r => r.path === '/ck-suite/subagent-model')
  const before = readFileSync(file, 'utf8')
  const bad = await call(route, 'POST', { action: 'save', enabled: true, provider: 'p1', model: 'nope' })
  check(bad.status === 400, 'invalid route rejected with 400')
  check(readFileSync(file, 'utf8') === before, 'sidecar untouched on preflight failure')
  check(env.updates.length === 0, 'policy untouched on preflight failure')
  const missing = await call(route, 'POST', { action: 'save', enabled: true, provider: '', model: '' })
  check(missing.status === 400, 'enabled pin requires provider and model')
  const unknown = await call(route, 'POST', { action: 'nope' })
  check(unknown.status === 400, 'unknown action rejected')
}

// --- 3. Native policy failure leaves the sidecar and policy unchanged ---
{
  writeFileSync(file, JSON.stringify({ version: 1, enabled: false, provider: '', model: '', nativePolicyBackup: null }))
  const env = makeCtx({ updateImpl: async () => { throw new Error('settings unavailable') } })
  mod.apply(env.ctx)
  const route = env.routes.find(r => r.path === '/ck-suite/subagent-model')
  const before = readFileSync(file, 'utf8')
  const result = await call(route, 'POST', { action: 'save', enabled: true, provider: 'p1', model: 'm1' })
  check(result.status === 500, 'native policy failure returns an error')
  check(readFileSync(file, 'utf8') === before, 'native policy failure leaves sidecar unchanged')
  check(env.policy().enabled === originalPolicy.enabled && env.policy().allowedModels[0].model === 'm-old',
    'native policy failure leaves policy unchanged')
}

// --- 3. Corrupt or foreign-version store is never overwritten ---
{
  writeFileSync(file, '{broken json')
  const env = makeCtx()
  mod.apply(env.ctx)
  const route = env.routes.find(r => r.path === '/ck-suite/subagent-model')
  const get = await call(route, 'GET')
  check(get.json.storeCorrupt === true && get.json.pin.enabled === false, 'corrupt store reported and disabled')
  const save = await call(route, 'POST', { action: 'save', enabled: true, provider: 'p1', model: 'm1' })
  check(save.status === 500 && save.json.code === 'store-corrupt', 'corrupt store refuses save')
  check(readFileSync(file, 'utf8') === '{broken json', 'corrupt file not overwritten')

  writeFileSync(file, JSON.stringify({ version: 99, enabled: true, provider: 'x', model: 'y' }))
  const env2 = makeCtx()
  mod.apply(env2.ctx)
  const route2 = env2.routes.find(r => r.path === '/ck-suite/subagent-model')
  const get2 = await call(route2, 'GET')
  check(get2.json.storeCorrupt === true, 'foreign version reported corrupt')
}

// --- 4. Concurrent saves serialize; final file stays valid ---
{
  writeFileSync(file, JSON.stringify({ version: 1, enabled: false, provider: '', model: '', nativePolicyBackup: null }))
  const env = makeCtx()
  mod.apply(env.ctx)
  const route = env.routes.find(r => r.path === '/ck-suite/subagent-model')
  const [a, b] = await Promise.all([
    call(route, 'POST', { action: 'save', enabled: true, provider: 'p1', model: 'm1' }),
    call(route, 'POST', { action: 'save', enabled: true, provider: 'p1', model: 'm1', reasoningEffort: 'high' }),
  ])
  check(a.status === 200 && b.status === 200, 'concurrent saves both succeed')
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  check(stored.enabled === true && stored.provider === 'p1', 'final store valid after concurrent saves')
}

// --- 5. Method guard ---
{
  const env = makeCtx()
  mod.apply(env.ctx)
  const route = env.routes.find(r => r.path === '/ck-suite/subagent-model')
  const res = makeRes()
  await route.handler(makeReq('DELETE'), res)
  check(res.statusCode === 405, 'DELETE rejected')
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — subagent-model store, route, preflight and policy checks passed')
