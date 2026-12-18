/**
 * agent-memory Host wiring checks with a mock Cordis context. No files are
 * touched: the store only opens AGENTS.md when a route or tool action runs.
 * Run: node plugins/agent-memory/test/wiring.mjs
 */
import { apply, ROUTE_PATH } from '../index.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const registeredTools = []
const registeredRoutes = []
const guards = []
const listeners = new Map()
const removed = []

const ctx = {
  effect(fn) {
    const dispose = fn()
    return dispose
  },
  on(name, listener) {
    listeners.set(name, [...(listeners.get(name) ?? []), listener])
    return () => {}
  },
  get(name) {
    if (name === 'webServer') return ctx.webServer
    return undefined
  },
  tools: {
    register(tool) {
      registeredTools.push(tool)
      return () => removed.push(`tool:${tool.name}`)
    },
    guard(guard) {
      guards.push(guard)
      return () => removed.push('guard')
    },
  },
  logger: { warn() {} },
  webServer: {
    register(route) {
      registeredRoutes.push(route)
      return () => removed.push(`route:${route.path}`)
    },
  },
}

apply(ctx)

check(registeredTools.length === 1, 'apply registers one tool')
check(registeredTools[0]?.name === 'memory', 'registered tool is named memory')
check(registeredTools[0]?.output?.render !== undefined, 'tool has an output renderer')
check(registeredRoutes.length === 1, 'apply registers one route')
check(registeredRoutes[0]?.path === ROUTE_PATH, 'route path is /ck-suite/memory')
check(registeredRoutes[0]?.auth === 'required', 'route requires DSH authentication')
check(typeof registeredRoutes[0]?.handler === 'function', 'route has a handler')
check(registeredTools[0].parameters.properties.action.enum.includes('list'), 'tool exposes the action field')
check(typeof guards[0] === 'function', 'apply registers a global memory guard')
check(typeof listeners.get('agent/created')?.[0] === 'function', 'apply listens for newly entered Agent scopes')

const wisherRestrictions = []
const wisherAgent = {
  id: 'wisher-session',
  session: { header: { agentPreset: 'wisher' } },
  ctx: {
    effect(fn) { return fn() },
    tools: { restrict(filter) { wisherRestrictions.push(filter); return () => {} } },
  },
}
listeners.get('agent/created')[0]({ agent: wisherAgent })
check(wisherRestrictions.length === 1 && JSON.stringify(wisherRestrictions[0]) === JSON.stringify({ deny: ['memory'] }),
  'wisher Agent scope hides the global memory tool')
check(guards[0]({ name: 'memory', arguments: { action: 'list' }, agent: wisherAgent })?.includes('许愿者模式只读'),
  'guard independently denies wisher calls')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-memory wiring checks passed')
