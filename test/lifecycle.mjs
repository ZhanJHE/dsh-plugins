/**
 * Lifecycle check: every feature's apply registers its resources on a context
 * that can dispose them, and disposing calls them without leaving work behind.
 *
 * This runs against a mock context so it works without a DSH installation. It
 * does not replace real-composition verification; it catches the common failure
 * mode where a module registers a route, timer or listener outside an effect.
 *
 * Run: node test/lifecycle.mjs
 */
import { pathToFileURL } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SUBPACKAGES } from '../architecture/contract.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const busHome = mkdtempSync(join(tmpdir(), 'agent-bus-lifecycle-'))
const previousBusHome = process.env.AGENT_BUS_HOME
process.env.AGENT_BUS_HOME = busHome
const dshHome = mkdtempSync(join(tmpdir(), 'dsh-plugin-lifecycle-'))
const previousDshHome = process.env.DSH_HOME
process.env.DSH_HOME = dshHome
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

/** A service stand-in whose methods answer with the shapes features read. */
function fakeService(name) {
  const shapes = {
    describe: () => [],
    list: () => [],
    configuration: () => [],
    entries: () => [],
    getOrigin: () => 'http://127.0.0.1:23728',
    requestRejection: () => undefined,
    resolve: async () => undefined,
    register: () => () => {},
    registerAdapter: () => () => {},
    section: () => () => {},
  }
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'then') return undefined
      if (prop === Symbol.toPrimitive) return () => `[${name}]`
      if (shapes[prop]) return shapes[prop]
      return () => undefined
    },
  })
}

function createMockContext() {
  const recorded = { effects: [], listeners: [], disposers: 0 }
  const services = new Map()
  const ctx = {
    effects: recorded.effects,
    listeners: recorded.listeners,
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') recorded.effects.push(disposer)
      return disposer
    },
    on(name, listener) {
      recorded.listeners.push({ name, listener })
      return () => {}
    },
    inject(_deps, callback) {
      callback(ctx)
    },
    get(name) {
      if (!services.has(name)) services.set(name, fakeService(name))
      return services.get(name)
    },
    provide() {},
    set() {},
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  }
  for (const name of [
    'webServer', 'connection', 'settings', 'pluginManager',
    'skills', 'sessions', 'sessionQuery', 'sessionPersistence', 'sessionProjections',
    'configEditor', 'timer', 'llm', 'tools', 'systemPrompt', 'workingDirectory',
    'agentDefaultModel', 'agents', 'userQuestions', 'userContacts',
    'commands', 'sidechat', 'sessionController',
  ]) {
    Object.defineProperty(ctx, name, { get: () => ctx.get(name), configurable: true })
  }
  return ctx
}

const FEATURES = SUBPACKAGES.map(item => item.dir)

for (const dir of FEATURES) {
  const ctx = createMockContext()
  const module = await import(pathToFileURL(join(root, 'plugins', dir, 'index.js')).href)
  let applied = true
  try {
    module.apply(ctx, {})
  } catch (error) {
    applied = false
    check(false, `${dir}: apply threw — ${error?.message ?? error}`)
  }
  check(typeof module.inject !== 'undefined', `${dir}: declares inject`)
  const registrations = ctx.effects.length + ctx.listeners.length
  // skill-pack registers a provider directly on the skills service. The
  // provider owns no effect or listener in the mock context, so registration
  // is validated by its dedicated wiring test instead.
  check(registrations > 0 || dir === 'skill-pack', `${dir}: apply registered at least one disposable resource`)
  if (applied) {
    let disposed = true
    const returned = []
    try {
      for (const disposer of ctx.effects) {
        const result = disposer()
        returned.push(result)
        await result
      }
    } catch (error) {
      disposed = false
      check(false, `${dir}: disposer threw — ${error?.message ?? error}`)
    }
    check(disposed, `${dir}: every registered effect disposes without throwing`)
    if (['terminal-cli', 'remote-relay', 'token-usage'].includes(dir)) {
      check(returned.some(result => typeof result?.then === 'function'),
        `${dir}: async cleanup returns an awaitable promise`)
    }
  }
}

if (previousBusHome === undefined) delete process.env.AGENT_BUS_HOME
else process.env.AGENT_BUS_HOME = previousBusHome
if (previousDshHome === undefined) delete process.env.DSH_HOME
else process.env.DSH_HOME = previousDshHome
try { rmSync(busHome, { recursive: true, force: true }) } catch {}
try { rmSync(dshHome, { recursive: true, force: true }) } catch {}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — ${FEATURES.length} feature modules register disposable resources and dispose cleanly`)
