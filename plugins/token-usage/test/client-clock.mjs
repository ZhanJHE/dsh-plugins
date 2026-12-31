/**
 * R14: deterministic fake-clock checks for the shipped Client bundle.
 * Loads plugins/token-usage/client.js in a VM with a tiny hook runtime, fake
 * timers, fake fetch and fake EventSource. Covers continuous visibility across
 * local midnight, background recovery, multiple mounted consumers, timezone
 * changes, DST-day runs and unload cleanup. No real waiting or browser.
 * Run: node plugins/token-usage/test/client-clock.mjs
 */
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(resolve(root, 'client.js'), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const realSetImmediate = setImmediate

function createClock(start) {
  let current = start
  let nextId = 1
  const timers = new Map()
  const setTimeoutFn = (fn, delay) => {
    const id = nextId++
    const wait = Math.max(0, Number(delay) || 0)
    timers.set(id, { fn, at: current + wait, delay: wait })
    return id
  }
  const clearTimeoutFn = (id) => { timers.delete(id) }
  const advance = (ms) => {
    const target = current + ms
    let guard = 0
    for (;;) {
      let chosen = null
      for (const [id, timer] of timers) {
        if (timer.at > target) continue
        if (!chosen || timer.at < chosen.at || (timer.at === chosen.at && id < chosen.id)) {
          chosen = { id, at: timer.at, fn: timer.fn }
        }
      }
      if (!chosen) break
      current = chosen.at
      timers.delete(chosen.id)
      chosen.fn()
      guard += 1
      if (guard > 200_000) throw new Error('fake timer loop did not converge')
    }
    current = target
  }
  return {
    now: () => current,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    advance,
    set(value) { current = value },
    pending: () => [...timers.values()].map(timer => ({ delay: timer.delay, at: timer.at })),
  }
}

/**
 * Date that shares the fake timer clock. With a mutable offsetRef it also
 * models an OS timezone change while the page stays open.
 */
function createDateClass(clock, offsetRef) {
  const RealDate = Date
  const zone = offsetRef || null
  class ClockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(clock.now())
      } else if (args.length === 1) {
        super(args[0])
      } else if (zone) {
        const [year, month = 0, day = 1, hour = 0, minute = 0, second = 0, ms = 0] = args
        super(RealDate.UTC(year, month, day, hour, minute, second, ms) - zone.ms)
      } else {
        super(...args)
      }
    }
    getFullYear() {
      return zone ? new RealDate(this.getTime() + zone.ms).getUTCFullYear() : super.getFullYear()
    }
    getMonth() {
      return zone ? new RealDate(this.getTime() + zone.ms).getUTCMonth() : super.getMonth()
    }
    getDate() {
      return zone ? new RealDate(this.getTime() + zone.ms).getUTCDate() : super.getDate()
    }
  }
  ClockDate.now = () => clock.now()
  ClockDate.UTC = RealDate.UTC
  ClockDate.parse = RealDate.parse
  return ClockDate
}

function localDayKey(DateClass, ms) {
  const date = new DateClass(ms)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function createReact() {
  const instances = new Set()
  let current = null
  let scheduled = false
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const React = {
    createElement(type, props, ...children) {
      const nextProps = props ? { ...props } : {}
      if (children.length === 1) nextProps.children = children[0]
      else if (children.length > 1) nextProps.children = children
      return { type, props: nextProps }
    },
    useState(initial) {
      const instance = current
      const index = instance.index++
      if (!(index in instance.hooks)) {
        instance.hooks[index] = typeof initial === 'function' ? initial() : initial
      }
      const setState = (update) => {
        const previous = instance.hooks[index]
        const next = typeof update === 'function' ? update(previous) : update
        if (Object.is(previous, next)) return
        instance.hooks[index] = next
        instance.dirty = true
        scheduleFlush()
      }
      return [instance.hooks[index], setState]
    },
    useEffect(effect, deps) {
      const instance = current
      const index = instance.index++
      const previous = instance.effects[index]
      if (previous && deps !== undefined && sameDeps(previous.deps, deps)) return
      instance.pendingEffects.push({ index, effect, deps })
    },
    useRef(initial) {
      const instance = current
      const index = instance.index++
      if (!(index in instance.hooks)) instance.hooks[index] = { current: initial }
      return instance.hooks[index]
    },
    Component: class {
      constructor(props) {
        this.props = props || {}
        this.state = {}
      }
      setState(update) {
        const patch = typeof update === 'function' ? update(this.state) : update
        this.state = { ...this.state, ...patch }
      }
    },
  }

  function flush() {
    let rounds = 0
    for (;;) {
      const dirty = [...instances].filter(instance => instance.dirty)
      if (dirty.length === 0) break
      rounds += 1
      if (rounds > 50) throw new Error('React test render loop did not converge')
      for (const instance of dirty) {
        instance.dirty = false
        current = instance
        instance.index = 0
        instance.pendingEffects = []
        instance.component(instance.props)
        for (const pending of instance.pendingEffects) {
          const previous = instance.effects[pending.index]
          if (previous && pending.deps !== undefined && sameDeps(previous.deps, pending.deps)) continue
          if (previous && typeof previous.cleanup === 'function') previous.cleanup()
          const result = pending.effect()
          instance.effects[pending.index] = {
            deps: pending.deps,
            cleanup: typeof result === 'function' ? result : undefined,
          }
        }
      }
    }
    current = null
  }

  function scheduleFlush() {
    if (scheduled) return
    scheduled = true
    Promise.resolve().then(() => {
      scheduled = false
      flush()
    })
  }

  function mount(component) {
    const instance = {
      component,
      props: {},
      hooks: [],
      effects: [],
      pendingEffects: [],
      dirty: true,
      index: 0,
    }
    instances.add(instance)
    flush()
    return instance
  }

  function unmount(instance) {
    for (const effect of instance.effects) {
      if (effect && typeof effect.cleanup === 'function') effect.cleanup()
    }
    instances.delete(instance)
  }

  return { React, mount, unmount, flush }
}

async function settle(react) {
  for (let round = 0; round < 8; round += 1) {
    await Promise.resolve()
    react.flush()
    await new Promise(resolveImpl => realSetImmediate(resolveImpl))
    react.flush()
  }
}

function createEnvironment(options = {}) {
  const clock = createClock(options.start)
  const DateClass = createDateClass(clock, options.offsetRef)
  const react = createReact()
  const fetchLog = []
  const bodyFor = (url) => {
    const day = localDayKey(DateClass, clock.now())
    if (url.startsWith('/dsh-token-usage/today')) {
      return {
        day,
        inputMiss: 1, inputHit: 2, output: 3, cacheWrite: 4, total: 10,
        inputChars: 5, outputChars: 6, chars: 11, tokensPerChar: 10 / 11,
        sessions: 1, sources: [], models: [],
        scanning: false, updatedAt: 1, remapNeeded: false, revision: 1,
        scan: { status: 'ok' }, unattributedAttempts: 0, unattributed: { tokens: 0, requests: 0 },
      }
    }
    return {
      from: day,
      to: day,
      days: 30,
      points: [],
      endpoints: [],
      models: [],
      totals: {
        inputMiss: 0, inputHit: 0, output: 0, cacheWrite: 0, total: 0,
        inputChars: 0, outputChars: 0, chars: 0, requests: 0,
        tokensPerChar: 0, dailyAverage: 0,
      },
      scanning: false, updatedAt: 1, remapNeeded: false, revision: 1,
      scan: { status: 'ok' }, unattributedAttempts: 0, unattributed: { tokens: 0, requests: 0 },
    }
  }
  const fetch = (url) => {
    fetchLog.push(String(url))
    const body = bodyFor(String(url))
    return Promise.resolve({ ok: true, async json() { return body } })
  }
  const documentListeners = new Map()
  const document = {
    visibilityState: 'visible',
    addEventListener(type, listener) {
      const list = documentListeners.get(type) || []
      list.push(listener)
      documentListeners.set(type, list)
    },
    removeEventListener(type, listener) {
      const list = documentListeners.get(type) || []
      const index = list.indexOf(listener)
      if (index >= 0) list.splice(index, 1)
      documentListeners.set(type, list)
    },
    dispatch(type) {
      for (const listener of [...(documentListeners.get(type) || [])]) listener({ type })
    },
    listenerCount(type) {
      return (documentListeners.get(type) || []).length
    },
  }
  const eventSources = []
  class FakeEventSource {
    constructor(url) {
      this.url = url
      this.listeners = new Map()
      this.closed = false
      this.onmessage = null
      eventSources.push(this)
    }
    addEventListener(type, listener) {
      const list = this.listeners.get(type) || []
      list.push(listener)
      this.listeners.set(type, list)
    }
    removeEventListener(type, listener) {
      const list = this.listeners.get(type) || []
      const index = list.indexOf(listener)
      if (index >= 0) list.splice(index, 1)
      this.listeners.set(type, list)
    }
    close() { this.closed = true }
    emitRevision(body) {
      const event = { data: JSON.stringify(body) }
      for (const listener of [...(this.listeners.get('revision') || [])]) listener(event)
      if (typeof this.onmessage === 'function') this.onmessage(event)
    }
  }

  let definition
  const sandbox = {
    window: { __ModuleLoader__: { load(entry) { definition = entry } } },
    document,
    fetch,
    EventSource: FakeEventSource,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Date: DateClass,
    console,
  }
  const context = vm.createContext(sandbox)
  vm.runInContext(source, context, { filename: 'plugins/token-usage/client.js' })
  if (!definition) throw new Error('client bundle did not register with __ModuleLoader__')
  const module = definition.factory((spec) => {
    if (spec === 'react') return react.React
    throw new Error(`unexpected require(${spec})`)
  })
  const listeners = new Map()
  const effects = []
  const registrations = []
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') effects.push(cleanup)
      return cleanup
    },
    on(name, listener) {
      const list = listeners.get(name) || []
      list.push(listener)
      listeners.set(name, list)
      return () => {
        const currentList = listeners.get(name) || []
        const index = currentList.indexOf(listener)
        if (index >= 0) currentList.splice(index, 1)
      }
    },
    emit(name, ...args) {
      for (const listener of [...(listeners.get(name) || [])]) listener(...args)
    },
    remote: {
      $on(name, listener) {
        const list = listeners.get(`remote:${name}`) || []
        list.push(listener)
        listeners.set(`remote:${name}`, list)
        return () => {}
      },
    },
    locale: {
      register() { return () => {} },
      bind() { return key => key },
    },
    layout: { selectPanel() {} },
    slots: {
      inject(_name, fn) { return fn() },
      register(entry, component) {
        registrations.push({ ...entry, component })
        return () => {}
      },
    },
  }
  module.apply(ctx)
  const strip = registrations.find(entry => entry.name === 'shell.bottom')?.component
  const guarded = registrations.find(entry => entry.name === 'main')?.component
  if (!strip || !guarded) throw new Error('strip or panel registration missing')
  // GuardedPanel is a hook-free wrapper; unwrap its child Panel element.
  const panel = guarded().props.children.type
  return {
    clock, DateClass, fetchLog, document, eventSources, ctx, react, module, strip, panel, effects,
    mountStrip() { return react.mount(strip) },
    mountPanel() { return react.mount(panel) },
    cleanup() {
      for (const cleanupEffect of [...effects].reverse()) {
        try { cleanupEffect() } catch {}
      }
    },
  }
}

function fetchesOf(env, prefix) {
  return env.fetchLog.filter(url => url.startsWith(prefix)).length
}

async function testMidnightAndVisibility() {
  const start = new Date(2026, 11, 31, 23, 59, 59, 500).getTime()
  const env = createEnvironment({ start })
  const strip = env.mountStrip()
  const panel = env.mountPanel()
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 1
    && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 1,
  'initial strip and panel each load once')
  check(env.clock.pending().length === 1 && env.document.visibilityState === 'visible',
    'one day-boundary timer is armed while both consumers stay visible')

  // No turn/end, SSE frame, visibility event or new model activity. Only local
  // midnight passes; both mounted windows must refresh once each.
  env.clock.advance(800)
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 2
    && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 2,
  'continuous visibility across local midnight refreshes every mounted window once')
  check(env.clock.pending().length === 1,
    'midnight refresh leaves exactly one next-day timer, not a timer storm')
  const afterMidnight = env.clock.pending()[0]?.delay
  check(afterMidnight <= 60_000,
    'the next wake-up is a bounded local-day health check, not a fixed 24h timer')
  check(localDayKey(env.DateClass, env.clock.now()) === localDayKey(env.DateClass, start + 800),
    'fake clock crossed the local date boundary')

  // Same-day health checks must not fetch by themselves.
  env.clock.advance(60_000)
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 2
    && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 2,
  'same-day health checks do not re-fetch usage data')

  // A hidden tab catches up on becoming visible after local date changed.
  env.react.unmount(strip)
  env.react.unmount(panel)
  env.cleanup()
  check(env.clock.pending().length === 0 && env.eventSources.every(source => source.closed)
    && env.document.listenerCount('visibilitychange') === 0,
  'unload clears the day timer, debounce timer, EventSource and visibility listener')
}

async function testBackgroundRecovery() {
  const start = new Date(2026, 11, 31, 23, 59, 0, 0).getTime()
  const env = createEnvironment({ start })
  env.mountStrip()
  env.mountPanel()
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 1
    && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 1,
  'background test starts from one load per window')
  // Simulate a throttled hidden tab: wall time jumps past midnight without
  // firing the pending timers.
  env.document.visibilityState = 'hidden'
  env.clock.set(new Date(2027, 0, 1, 0, 0, 5, 0).getTime())
  env.document.visibilityState = 'visible'
  env.document.dispatch('visibilitychange')
  env.clock.advance(200)
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 2
    && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 2,
  'background recovery across midnight refreshes each visible consumer once')
  env.cleanup()
  check(env.clock.pending().length === 0 && env.eventSources.every(source => source.closed),
    'background recovery cleanup leaves no timer or SSE connection')
}

async function testTimezoneChange() {
  // 2027-01-01T04:00Z is Jan 1 in UTC+8 but Dec 31 in UTC-5. Switching the
  // zone while the tab stays visible must refresh after the bounded check.
  const offsetRef = { ms: 8 * 3600_000 }
  const start = Date.UTC(2027, 0, 1, 4, 0, 0)
  const env = createEnvironment({ start, offsetRef })
  env.mountStrip()
  env.mountPanel()
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 1,
    'timezone test starts on its initial local day')
  offsetRef.ms = -5 * 3600_000
  env.clock.advance(61_000)
  await settle(env.react)
  check(fetchesOf(env, '/dsh-token-usage/today') === 2
    && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 2,
  'an OS timezone change with the tab visible refreshes the dated windows')
  env.cleanup()
  check(env.clock.pending().length === 0, 'timezone-change scenario cleans its timers')
}

async function testCleanupWhileRefreshPending() {
  const start = new Date(2026, 11, 31, 23, 59, 59, 900).getTime()
  const env = createEnvironment({ start })
  env.mountStrip()
  env.mountPanel()
  await settle(env.react)
  env.document.visibilityState = 'visible'
  env.document.dispatch('visibilitychange')
  check(env.clock.pending().length >= 2,
    'visibility refresh has a debounce timer plus the day timer before unload')
  env.cleanup()
  check(env.clock.pending().length === 0,
    'unloading while a refresh is pending clears every fake timer')
  check(env.eventSources.length === 1 && env.eventSources.every(source => source.closed),
    'unloading closes the authenticated EventSource')
  check(env.document.listenerCount('visibilitychange') === 0,
    'unloading removes the visibilitychange listener')
}

function runSuite() {
  return (async () => {
    await testMidnightAndVisibility()
    await testBackgroundRecovery()
    await testTimezoneChange()
    await testCleanupWhileRefreshPending()

    if (process.env.TOKEN_CLIENT_CHILD === '1' && process.env.TZ === 'America/New_York') {
      const springDay = new Date(2027, 2, 15, 0, 0, 0, 0).getTime() - new Date(2027, 2, 14, 0, 0, 0, 0).getTime()
      const fallDay = new Date(2027, 10, 8, 0, 0, 0, 0).getTime() - new Date(2027, 10, 7, 0, 0, 0, 0).getTime()
      check(springDay === 23 * 3600_000, 'America/New_York DST spring-forward day is 23 hours')
      check(fallDay === 25 * 3600_000, 'America/New_York DST fall-back day is 25 hours')
      const dstStart = new Date(2027, 2, 14, 23, 59, 59, 500).getTime()
      const env = createEnvironment({ start: dstStart })
      env.mountStrip()
      env.mountPanel()
      await settle(env.react)
      env.clock.advance(800)
      await settle(env.react)
      check(fetchesOf(env, '/dsh-token-usage/today') === 2
        && fetchesOf(env, '/dsh-token-usage/sources?days=30') === 2,
      'a 23-hour DST day still refreshes at its local midnight')
      env.cleanup()
      check(env.clock.pending().length === 0, 'DST-day scenario leaves no timers')
    }
  })()
}

await runSuite()

if (process.env.TOKEN_CLIENT_CHILD !== '1') {
  for (const tz of ['America/New_York', 'Asia/Shanghai']) {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, TZ: tz, TOKEN_CLIENT_CHILD: '1' },
      encoding: 'utf8',
    })
    if (result.status !== 0) {
      failures.push(`timezone ${tz} child failed (status ${result.status}): ${result.stderr || result.stdout}`)
    }
  }
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — token-usage client fake clock: midnight, visibility recovery, multi-window refresh, timezone/DST children and unload cleanup passed')
