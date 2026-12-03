/**
 * Client wiring checks for the model-quickpick module: the standalone
 * `window.__ModuleLoader__` factory is executed with stub services, then its
 * apply() must publish the panel bridge and register the composer row.
 * No browser and no DSH runtime needed.
 * Run: node plugins/model-quickpick/test/client-wiring.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const source = readFileSync(join(root, 'plugins', 'model-quickpick', 'client.js'), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const noop = () => {}
const React = {
  createElement: () => ({}),
  useState: value => [value, noop],
  useEffect: noop,
  useMemo: fn => fn(),
  useCallback: fn => fn,
  useRef: () => ({ current: null }),
  useSyncExternalStore: (_subscribe, get) => get(),
  Fragment: 'Fragment',
}

const captured = { load: null }
const previousWindow = globalThis.window
const windowStub = {
  __ModuleLoader__: { load(entry) { captured.load = entry } },
}
// The module reads and publishes `window` inside apply(), so the stub stays
// installed for the whole run and is restored by the last block.
globalThis.window = windowStub
try {
  // eslint-disable-next-line no-eval
  eval(source)
} catch (error) {
  check(false, `the client factory parses: ${error.message}`)
}

check(captured.load?.id === '@local/model-quickpick', `factory id is @local/model-quickpick (got ${captured.load?.id})`)
const factory = captured.load?.factory
check(typeof factory === 'function', 'factory is registered')

const module = typeof factory === 'function' ? factory(name => (name === 'react' ? React : {})) : undefined
check(typeof module?.apply === 'function', 'module exports apply')
check(Array.isArray(module?.inject), 'module declares an inject array')
for (const name of ['slots', 'locale', 'remote.session']) {
  check((module?.inject ?? []).includes(name), `module injects ${name}`)
}

// --- stub services -------------------------------------------------------
const directoryState = { current: null, groups: [], failures: [], status: 'ready', pending: null, error: null }
const directory = {
  store: {
    subscribe: () => () => {},
    getSnapshot: () => directoryState,
  },
  load: async () => directoryState,
  select: async (selection) => {
    captured.selection = selection
    return { ok: true, value: undefined }
  },
}
const catalogGroups = [{
  id: 'deepseek-account',
  name: 'DeepSeek',
  models: [{ id: 'v4-flash', name: 'V4 Flash', reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' } }],
}]

const registration = { options: null, component: null }
const scope = {
  effect: fn => fn(),
  slots: {
    inject: (_name, run) => run(),
    register: (options, component) => {
      registration.options = options
      registration.component = component
      return () => {}
    },
  },
  modelDirectories: {
    directoryFor: (sessionId) => {
      captured.sessionId = sessionId
      return directory
    },
  },
  sessions: { subagentAddress: () => undefined },
}

const ctx = {
  effect: fn => fn(),
  inject: (_names, callback) => callback(scope),
  locale: { register: () => () => {}, bind: () => key => key },
  remote: {
    session: {
      modelCatalog: async () => ({ ok: true, value: { groups: catalogGroups } }),
    },
  },
}

module.apply(ctx)

// --- the panel bridge ----------------------------------------------------
const bridge = globalThis.window.__CK_MODEL_QUICKPICKS__
check(bridge !== undefined && bridge !== null, 'apply publishes the panel bridge')
for (const name of ['subscribe', 'getState', 'ensure', 'refresh', 'save', 'catalog']) {
  check(typeof bridge?.[name] === 'function', `bridge exposes ${name}`)
}
check(bridge?.maxPins === 6, 'bridge reports the six-pin cap')
check(bridge?.getState().status === 'idle', 'the bridge starts idle')

// --- the composer row registration --------------------------------------
check(registration.options?.name === 'conversation.input.dock', 'registers the composer dock slot')
check(registration.options?.order === 10, 'registers with order 10')
check(registration.options?.locale === 'model-quickpick', 'registers its locale namespace')
check(typeof registration.component === 'function', 'registers a component')

const face = registration.options.inject('session-1')
check(face.sessionId === 'session-1', 'the inject face carries the session id')
check(face.available === true, 'an ordinary session is selectable')
check(face.directory === directory.store, 'the row reads the shared directory store')
check(face.bridge === bridge, 'the row and the panel share one bridge')
face.load()
await face.select({ provider: 'deepseek-account', model: 'v4-flash', reasoningEffort: 'high' })
check(captured.selection?.reasoningEffort === 'high', 'select forwards the reasoning effort')

// A subagent-addressed session is not selectable.
scope.sessions.subagentAddress = () => ({ mode: 'continuable' })
const childFace = registration.options.inject('session-2')
check(childFace.available === false, 'a subagent session is unavailable')
check((await childFace.select({ provider: 'a', model: 'b' })) === undefined, 'a subagent session resolves no selection')
scope.sessions.subagentAddress = () => undefined

// --- HTTP round trips ----------------------------------------------------
const calls = []
const previousFetch = globalThis.fetch
globalThis.fetch = async (url, options = {}) => {
  calls.push({ url, options })
  const body = options.body === undefined ? null : JSON.parse(options.body)
  if (options.method === 'POST' && body.baseRevision === 1) {
    return {
      ok: false,
      status: 409,
      json: async () => ({ ok: false, code: 'stale-revision', message: 'conflict' }),
    }
  }
  if (options.method === 'POST') {
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, revision: body.baseRevision + 1, pins: body.pins }),
    }
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      revision: 2,
      pins: [{ id: 'p1', provider: 'deepseek-account', model: 'v4-flash', reasoningEffort: 'high' }],
    }),
  }
}
try {
  await bridge.ensure()
  check(calls[0]?.url === '/dsh-model-quickpick' && calls[0]?.options.method === 'GET', 'ensure reads the sidecar')
  check(bridge.getState().status === 'ready', 'a successful read settles the bridge')
  check(bridge.getState().pins.length === 1, 'the read carries the pins')
  check(bridge.getState().revision === 2, 'the read carries the revision')

  const saved = await bridge.save([{ provider: 'deepseek-account', model: 'v4-flash' }], 2)
  const post = calls[1]
  check(post?.options.method === 'POST', 'save posts the list')
  check(post?.options.body.includes('"action":"replace"'), 'save uses the replace action')
  check(post?.options.body.includes('"baseRevision":2'), 'save sends the base revision')
  check(saved.pins.length === 1 && saved.revision === 3, 'save adopts the returned list and revision')

  let staleCode = 'no-error'
  try {
    await bridge.save([], 1)
  } catch (error) {
    staleCode = error?.code ?? 'unknown'
  }
  check(staleCode === 'stale-revision', 'a conflicted save reports stale-revision')

  const catalog = await bridge.catalog()
  check(catalog.groups?.[0]?.models?.[0]?.id === 'v4-flash', 'the panel catalog reads the Host catalog')
} finally {
  globalThis.fetch = previousFetch
}

// Cleanup removes the published bridge.
if (typeof module?.apply === 'function') {
  const disposers = []
  module.apply({
    ...ctx,
    inject: (_names, callback) => {
      const disposer = callback({ ...scope, effect: (fn) => { const value = fn(); if (typeof value === 'function') disposers.push(value); return value } })
      if (typeof disposer === 'function') disposers.push(disposer)
    },
  })
  for (const dispose of disposers) dispose()
  check(globalThis.window.__CK_MODEL_QUICKPICKS__ === undefined, 'disposal removes the panel bridge')
}

globalThis.window = previousWindow

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — quick-pick client wiring checks passed')
