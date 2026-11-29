/**
 * reasoning-effort Host branch tests. Zero dependencies, no runtime mutation.
 * Run: node plugins/reasoning-effort/test/host-branches.mjs
 *
 * The real Host module is loaded with a mocked Cordis context, so the shipped
 * route handlers, catalogue cache and shadow lifecycle are exercised directly.
 */
import { Readable } from 'node:stream'

const failures = []
let checks = 0
const check = (ok, message) => { checks += 1; if (!ok) failures.push(message) }

const { apply, inject } = await import('../index.js')
check(Array.isArray(inject) && ['webServer', 'connection', 'sessionController', 'llm', 'agents', 'sessions', 'agentDefaultModel'].every(name => inject.includes(name)),
  'Host inject declares every service the routes and fallback reads')

const effects = []
const listeners = new Map()
const routes = []
const selectCalls = []
let efforts = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High', description: 'deep thinking' }]
let defaultEffort = null
let currentEffort = 'low'
let resolveCalls = 0

const ctx = {
  get(name) {
    if (name === 'webServer') {
      return {
        register: route => { routes.push(route); return () => {} },
        getOrigin: () => 'http://localhost',
      }
    }
    if (name === 'connection') return { requestRejection: () => undefined }
    if (name === 'sessionController') {
      return {
        async projections(request) {
          if (request?.sessionId === 'hang') return new Promise(() => {})
          if (!request || request.sessionId !== 's1') return null
          return {
            kind: 'sequenced',
            values: {
              modelSelection: {
                next: { provider: 'deepseek', model: 'v4', reasoningEffort: currentEffort },
              },
            },
          }
        },
        async selectModel(request) {
          // Deliberately leave `currentEffort` unchanged: the durable fold is
          // allowed to lag, which is exactly why the Host keeps a shadow.
          selectCalls.push(request)
        },
      }
    }
    if (name === 'agents') return { get: () => undefined }
    if (name === 'sessions') return { get: () => undefined }
    if (name === 'agentDefaultModel') return { currentSelection: () => undefined }
    return undefined
  },
  llm: {
    async resolveModelInfo() {
      resolveCalls += 1
      return { name: 'DeepSeek V4', reasoning: { efforts, defaultEffort } }
    },
  },
  on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, [])
    listeners.get(event).push(handler)
    return () => {}
  },
  effect(fn, label) {
    effects.push({ fn, label })
    return () => {}
  },
}

apply(ctx)
for (const entry of effects) entry.fn()

check(routes.length === 3, `three exact routes are registered (got ${routes.length})`)
check(routes.every(route => route.kind === 'exact'), 'every route keeps the exact kind')
check(['/dsh-reasoning/state', '/dsh-reasoning/set', '/dsh-reasoning/probe'].every(path => routes.some(route => route.path === path)),
  'state, set and probe paths are stable')

async function call(path, options = {}) {
  const { method = 'GET', url = path, body } = options
  const res = {
    statusCode: 0,
    headers: {},
    body: undefined,
    writableEnded: false,
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value; this.writableEnded = true },
  }
  const headers = method === 'GET' ? {} : { 'content-type': 'application/json' }
  const req = method === 'GET'
    ? { headers, method, url }
    : Object.assign(Readable.from([JSON.stringify(body)]), { headers, method, url })
  const route = routes.find(item => item.path === path)
  await route.handler(req, res)
  return {
    status: res.statusCode,
    contentType: res.headers['content-type'],
    payload: res.body === undefined ? undefined : JSON.parse(res.body),
  }
}

const probeMissing = await call('/dsh-reasoning/probe')
check(probeMissing.status === 400, `probe rejects a missing route (got ${probeMissing.status})`)

const probe = await call('/dsh-reasoning/probe', {
  url: '/dsh-reasoning/probe?provider=deepseek&model=v4',
})
check(probe.status === 200 && probe.contentType.includes('application/json'), 'probe answers JSON 200')
check(probe.payload.supported === true && probe.payload.efforts.length === 2, 'probe lists the adapter efforts')
check(probe.payload.defaultEffort === undefined, 'a null defaultEffort stays undefined, not the string "null"')
check(probe.payload.efforts[1].description === 'deep thinking', 'effort description survives mapping')

const stateMissing = await call('/dsh-reasoning/state')
check(stateMissing.status === 400, `state rejects a missing session (got ${stateMissing.status})`)

const state = await call('/dsh-reasoning/state', { url: '/dsh-reasoning/state?session=s1' })
check(state.status === 200, 'state answers 200 for a known session')
check(state.payload.provider === 'deepseek' && state.payload.model === 'v4', 'state reports the projected route')
check(state.payload.current === 'low' && state.payload.source === 'next', 'state reports the current effort from the projection')
check(resolveCalls === 1, 'the catalogue cache serves the second read without a second resolveModelInfo call')

const badType = await call('/dsh-reasoning/set', { method: 'POST', body: { session: 's1', effort: 3 } })
check(badType.status === 400 && selectCalls.length === 0, 'set rejects a non-string effort before any write')

const unsupported = await call('/dsh-reasoning/set', { method: 'POST', body: { session: 's1', effort: 'max' } })
check(unsupported.status === 400 && selectCalls.length === 0, 'set rejects an effort the adapter did not declare')

const picked = await call('/dsh-reasoning/set', { method: 'POST', body: { session: 's1', effort: 'high' } })
check(picked.status === 200, 'set accepts a declared effort')
check(selectCalls.length === 1 && selectCalls[0].reasoningEffort === 'high', 'set records the effort through selectModel')
check(picked.payload.current === 'high' && picked.payload.source === 'pending', 'the shadow makes the pick visible before the fold catches up')

currentEffort = 'high'
const settled = await call('/dsh-reasoning/state', { url: '/dsh-reasoning/state?session=s1' })
check(settled.payload.current === 'high' && settled.payload.source === 'next', 'state switches to the fold and stops shadowing once it agrees')

const toDefault = await call('/dsh-reasoning/set', { method: 'POST', body: { session: 's1', effort: null } })
check(toDefault.status === 200, 'set accepts a null effort for the provider default')
check(selectCalls.length === 2 && !('reasoningEffort' in selectCalls[1]), 'the default pick omits reasoningEffort entirely')
check(toDefault.payload.current === undefined, 'the default pick shows an empty current effort')

efforts = [{ id: 'medium', name: 'Medium' }]
defaultEffort = 'medium'
const stillCached = await call('/dsh-reasoning/probe', {
  url: '/dsh-reasoning/probe?provider=deepseek&model=v4',
})
check(stillCached.payload.efforts[0].id === 'low', 'an unchanged catalogue is served from cache')

const forProvider = listeners.get('llm/models-updated')?.[0]
check(typeof forProvider === 'function', 'llm/models-updated is observed')
forProvider('deepseek')
const refreshed = await call('/dsh-reasoning/probe', {
  url: '/dsh-reasoning/probe?provider=deepseek&model=v4',
})
check(refreshed.payload.efforts.length === 1 && refreshed.payload.efforts[0].id === 'medium',
  'models-updated drops cached efforts for that provider only')
check(refreshed.payload.defaultEffort === 'medium', 'defaultEffort is re-read with the catalogue')

efforts = [{ id: 'max', name: 'Max' }]
defaultEffort = undefined
const onAdapters = listeners.get('llm/adapters-updated')?.[0]
check(typeof onAdapters === 'function', 'llm/adapters-updated is observed')
onAdapters()
const afterAdapters = await call('/dsh-reasoning/probe', {
  url: '/dsh-reasoning/probe?provider=deepseek&model=v4',
})
check(afterAdapters.payload.efforts[0].id === 'max', 'adapters-updated clears the whole cache')

const debugState = await call('/dsh-reasoning/state', { url: '/dsh-reasoning/state?session=s1&debug=1' })
check(debugState.payload.diag && debugState.payload.diag.projectionKind === 'sequenced',
  'debug=1 exposes the projection read diagnostics')

for (const name of ['session/disposed', 'agent/error', 'agent/request-error']) {
  check(typeof listeners.get(name)?.[0] === 'function', `${name} is observed for shadow cleanup`)
}

// Fast-forward the 5s projection timeout; a hung remote read must not hang the route.
const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...rest) => {
  const timer = realSetTimeout(fn, ms >= 5000 ? 0 : ms, ...rest)
  // The production timer is unref'd; keep this short-lived test timer ref'd
  // so Node does not exit before its callback settles the awaited route.
  if (ms >= 5000) timer.unref = () => timer
  return timer
}
try {
  const hung = await call('/dsh-reasoning/state', { url: '/dsh-reasoning/state?session=hang&debug=1' })
  check(hung.status === 200, 'a hung projection still produces a state response')
  check(hung.payload.diag?.projectionError === 'Projection read timed out.',
    'the timeout is exposed through diagnostics and the fallback chain continues')
} finally {
  globalThis.setTimeout = realSetTimeout
}

if (failures.length) {
  console.error(`FAIL ${failures.length}/${checks}`)
  for (const item of failures) console.error(`  - ${item}`)
  process.exit(1)
}
console.log(`OK — ${checks} checks passed`)
