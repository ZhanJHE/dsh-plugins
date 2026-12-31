/**
 * Remote-relay Client compatibility and lifecycle checks.
 * Executes the browser factory with a minimal hooks runtime against both DSH
 * timer shapes and a missing timer service.
 * Run: node plugins/remote-relay/test/client.mjs
 */
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

try {
  new Function(source)
  check(true, 'client bundle parses as JavaScript')
} catch (error) {
  check(false, `client bundle syntax: ${error?.message || error}`)
}
const executableSource = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '')
check(!/ctx\.(?:timer|interval|timeout)\b/u.test(executableSource),
  'client never directly reads/binds timer services without inject')
check(!/\bsetInterval\s*\(/u.test(source), 'client does not fall back to the browser global setInterval')
check(source.includes("ctx.get(name)") && source.includes("['std:timer', 'timer']"),
  'client resolves both DSH service names only through optional ctx.get')
check(!/from ['"]\.\.\/\.\.\/shared/u.test(source), 'client remains a standalone browser package')

// Minimal React hooks runtime: effects run immediately, hooks keep their
// initial values (these components only need the first render for setup).
let pendingEffects = []
const React = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
  useCallback(fn) { return fn },
  useEffect(fn) { pendingEffects.push(fn) },
  useRef(value) { return { current: value } },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
}

const previousWindow = globalThis.window
const previousFetch = globalThis.fetch
let module
try {
  let captured
  globalThis.window = {
    __ModuleLoader__: {
      load(entry) { captured = entry },
    },
  }
  eval(source)
  module = captured.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected client module: ${name}`)
  })
} finally {
  globalThis.window = previousWindow
}
check(module !== undefined, 'client factory exports a plugin')
check(JSON.stringify(module.inject) === JSON.stringify(['slots', 'locale']),
  'client inject is only slots/locale, never the version-specific timer service')

function render(component, props = {}) {
  pendingEffects = []
  let tree = component(props)
  // Icon returns h(PanelIcon, ...); run the nested function component once.
  if (tree && typeof tree.type === 'function') tree = tree.type(tree.props)
  const cleanups = pendingEffects.map(effect => effect())
  return { tree, cleanups }
}

function createTimerService(style = 'function') {
  const state = { intervalCalls: [], timeoutCalls: 0, disposed: 0 }
  const makeDisposer = () => {
    if (style === 'object') {
      return {
        dispose() { state.disposed += 1 },
      }
    }
    return () => { state.disposed += 1 }
  }
  return {
    state,
    interval(callback, delay) {
      state.intervalCalls.push({ callback, delay })
      return makeDisposer()
    },
    timeout() {
      state.timeoutCalls += 1
      return makeDisposer()
    },
  }
}

function createClientContext(get) {
  const registrations = []
  const disposedRegistrations = []
  const ctx = {
    get,
    get timer() {
      throw new Error('direct ctx.timer read without inject must not happen')
    },
    get interval() {
      throw new Error('direct ctx.interval read without inject must not happen')
    },
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: {
      register() { return () => {} },
      bind() { return key => key },
    },
    slots: {
      inject(_name, callback) { return callback() },
      register(entry, component) {
        registrations.push({ entry, component })
        return () => { disposedRegistrations.push(entry) }
      },
    },
  }
  return { ctx, registrations, disposedRegistrations }
}

async function exerciseShape(name, client, service) {
  const { ctx, registrations } = client
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, connected: false, events: [], cursor: 0, gap: false }),
  })
  module.apply(ctx)
  check(registrations.length === 2, `${name}: apply registers main and sidebar slots`)
  const sidebar = registrations.find(registration => registration.entry.name === 'sidebar.panellist')
  const main = registrations.find(registration => registration.entry.name === 'main')
  check(sidebar !== undefined && main !== undefined, `${name}: sidebar and main entries are present`)

  const sidebarRender = render(sidebar.component, { size: 18, active: true })
  const mainRender = render(main.component)
  const delays = service.state.intervalCalls.map(call => call.delay)
  check(delays.includes(2500) && delays.includes(1200),
    `${name}: sidebar status and main feed register intervals through the timer service (got ${delays.join(',')})`)
  check(service.state.intervalCalls.every(call => typeof call.callback === 'function'),
    `${name}: registered interval callbacks are functions`)
  check(service.state.disposed === 0, `${name}: intervals stay live while the components are mounted`)
  for (const cleanup of [...sidebarRender.cleanups, ...mainRender.cleanups]) cleanup()
  // Disposers are idempotent even if a cleanup runs twice.
  for (const cleanup of [...sidebarRender.cleanups, ...mainRender.cleanups]) cleanup()
  check(service.state.disposed === 2 && service.state.intervalCalls.length === 2,
    `${name}: component cleanup releases each registered interval exactly once`)
}

// DSH 0.3: service name `timer`, resolved by optional lookup only. Direct
// ctx.timer/ctx.interval accessors throw to prove no un-injected read occurs.
{
  const service = createTimerService('function')
  const client = createClientContext(name => name === 'timer' ? service : undefined)
  await exerciseShape('0.3 ctx.get(timer)', client, service)
}

// DSH 0.4: service name `std:timer`, no ctx.timer mixed in, and a guarded
// service proxy that forwards calls to the real service.
{
  const service = createTimerService('function')
  const guarded = new Proxy(service, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      return (...args) => Reflect.apply(value, target, args)
    },
  })
  const client = createClientContext(name => name === 'std:timer' ? guarded : undefined)
  await exerciseShape('0.4 guarded ctx.get(std:timer)', client, service)
}

// 0.4/other timer builds returning a DisposableTimer object still release.
{
  const service = createTimerService('object')
  const client = createClientContext(name => name === 'std:timer' ? service : undefined)
  await exerciseShape('0.4 DisposableTimer object', client, service)
}

// Missing timer: the plugin still activates and its slots render, polling is a
// safe no-op, and no browser-global interval is touched.
{
  const service = createTimerService('function')
  const client = createClientContext(() => undefined)
  const { ctx, registrations } = client
  const realSetInterval = globalThis.setInterval
  let globalIntervalCalls = 0
  globalThis.setInterval = (...args) => {
    globalIntervalCalls += 1
    return realSetInterval(...args)
  }
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ ok: true, connected: false, events: [], cursor: 0, gap: false }),
    })
    module.apply(ctx)
    check(registrations.length === 2, 'missing timer: slots still register and activation succeeds')
    const sidebar = registrations.find(registration => registration.entry.name === 'sidebar.panellist')
    const main = registrations.find(registration => registration.entry.name === 'main')
    const sidebarRender = render(sidebar.component, { size: 18, active: true })
    const mainRender = render(main.component)
    check(globalIntervalCalls === 0, 'missing timer: no browser-global setInterval fallback is used')
    check(service.state.intervalCalls.length === 0, 'missing timer: no timer service interval is registered')
    for (const cleanup of [...sidebarRender.cleanups, ...mainRender.cleanups]) cleanup()
  } finally {
    globalThis.setInterval = realSetInterval
  }
}

globalThis.fetch = previousFetch

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — remote-relay client resolves DSH 0.3/0.4 timers through ctx.get, releases intervals on dispose, and fails closed when no timer is available')
