/**
 * mcp-console settings and runtime-view checks. No DSH runtime needed.
 * Run: node plugins/mcp-console/test/settings.mjs
 */
import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..', '..')
const routePath = '/mcp-console/api'
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

class MockReq extends EventEmitter {
  constructor(body, method) {
    super()
    this.method = method
    this.url = routePath
    this.headers = { 'content-type': 'application/json' }
    this.body = body === undefined ? '' : JSON.stringify(body)
  }
}

async function fixture() {
  const settings = {
    servers: {
      alpha: {
        transport: 'stdio', command: 'alpha', args: ['old'], headers: { Authorization: 'literal' },
      },
    },
    revision: 1,
    writes: [],
  }
  const routes = []
  const live = [
    { name: 'alpha', configured: true, status: { state: 'ready' } },
    { name: 'pack-server', configured: true, status: { state: 'ready' } },
  ]
  const webServer = {
    register(route) { routes.push(route); return () => {} },
  }
  const ctx = {
    settings: {
      describe: () => [{ ns: 'mcp-manager', value: { servers: structuredClone(settings.servers) }, revision: settings.revision }],
      async replace(ns, section, revision) {
        settings.writes.push(['replace', ns, revision])
        if (ns !== 'mcp-manager' || revision !== settings.revision) throw new Error('unexpected replace')
        settings.servers = structuredClone(section.servers)
        settings.revision += 1
      },
      async update() { throw new Error('mcp-console must use settings.replace for deletions') },
    },
    mcpManager: {
      list: async () => live.map(item => ({ ...item })),
      async restart() {},
      async probe() { return { ok: true } },
    },
    pluginManager: { async listPlugins() { return [] } },
    get(name) {
      if (name === 'webServer') return webServer
      return undefined
    },
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    webServer,
  }
  const { apply } = await import(`${pathToFileURL(resolve(root, 'plugins/mcp-console/index.js')).href}?settings=${Date.now()}-${Math.random()}`)
  apply(ctx)
  const route = routes.find(item => item.path === routePath)
  check(route !== undefined, 'register the MCP console route')

  async function call(method, body) {
    const req = new MockReq(body, method)
    const res = { statusCode: 0, body: '', setHeader() {}, end(value) { this.body = value ?? '' } }
    const pending = route.handler(req, res)
    if (method === 'POST') {
      req.emit('data', req.body)
      req.emit('end')
    }
    await pending
    return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
  }

  return { ctx, settings, live, call }
}

const { settings, call } = await fixture()

const initial = await call('GET')
check(initial.status === 200 && initial.data.ok === true, 'GET returns the merged server view')
const alpha = initial.data.servers.find(row => row.name === 'alpha')
const runtimeOnly = initial.data.servers.find(row => row.name === 'pack-server')
check(alpha?.configured === true, 'a settings server is editable')
check(runtimeOnly !== undefined, 'a runtime-only manager entry is still listed')
check(runtimeOnly?.configured === false, 'a runtime-only manager entry is not marked editable')

const rejected = await call('POST', { action: 'toggle', name: 'pack-server', enabled: false })
check(rejected.status === 400 && rejected.data.ok === false, 'runtime-only entries cannot be toggled through settings')

const saved = await call('POST', {
  action: 'save', name: 'alpha', transport: 'stdio', command: 'alpha-next', args: [], headers: {}, enabled: true,
})
check(saved.status === 200 && saved.data.ok === true, 'saving a settings server succeeds')
check(settings.servers.alpha?.command === 'alpha-next', 'save writes the new command')
check(Object.hasOwn(settings.servers.alpha ?? {}, 'args') === false, 'save clearing args removes the old arrays')
check(Object.hasOwn(settings.servers.alpha ?? {}, 'headers') === false, 'save clearing headers removes the old headers')
check(settings.writes.every(([, ns]) => ns === 'mcp-manager'), 'all writes target the MCP settings namespace')

const removed = await call('POST', { action: 'delete', name: 'alpha' })
check(removed.status === 200 && removed.data.ok === true, 'deleting a settings server succeeds')
check(Object.hasOwn(settings.servers, 'alpha') === false, 'delete actually removes the server from settings')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — mcp-console settings replace and runtime-view checks passed')
