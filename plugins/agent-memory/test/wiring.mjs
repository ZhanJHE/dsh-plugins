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
const removed = []

const ctx = {
  effect(fn) {
    const dispose = fn()
    return dispose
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
  },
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

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-memory wiring checks passed')
