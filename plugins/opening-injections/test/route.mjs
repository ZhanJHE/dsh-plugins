/**
 * Route checks for the context insight endpoint.
 * Mock SessionQuery and web server; no DSH runtime.
 * Run: node plugins/opening-injections/test/route.mjs
 */
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

let events = [
  { type: 'turn/start', seq: 1, data: { turn: 1 } },
  { type: 'step/start', seq: 2, data: { turn: 1, step: 1 } },
  {
    type: 'request/header',
    seq: 3,
    data: { header: { config: { provider: 'p', model: 'm' }, system: 'system prompt', tools: [{ name: 'bash', description: 'shell', parameters: { type: 'object' } }] } },
  },
  { type: 'request/context', seq: 4, data: { provider: 'p', model: 'm', contextWindow: 8192 } },
  { type: 'user/message', seq: 5, data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] } },
  {
    type: 'assistant/message',
    seq: 6,
    data: { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'text', text: 'answer' }] }, usage: { inputTokens: 90, outputTokens: 10, totalTokens: 100 } },
  },
]

const routes = []
const ctx = {
  effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  get(name) {
    if (name === 'webServer') return ctx.webServer
    if (name === 'connection') return { requestRejection: () => undefined }
    if (name === 'sessionQuery') return ctx.sessionQuery
    if (name === 'sessions') return { get: () => undefined }
    return undefined
  },
  webServer: {
    getOrigin: () => 'http://127.0.0.1:27843',
    register(route) { routes.push(route); return () => {} },
  },
  sessionQuery: {
    async readSession() { return { session: { id: 's1', cwd: 'C:/work' }, inheritedEventCount: 0, events } },
    async readTitle() { return { title: 'demo session' } },
  },
}

const { apply } = await import(pathToFileURL(join(root, 'plugins/opening-injections/index.js')).href)
apply(ctx)

function routeFor(path) {
  const route = routes.find(item => item.path === path)
  if (!route) throw new Error(`route ${path} was not registered`)
  return route
}

async function call(path, query) {
  const req = { url: `${path}${query}`, method: 'GET', headers: {} }
  const res = {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(value) { this.body = value ?? '' },
  }
  await routeFor(path).handler(req, res)
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') }
}

const summary = await call('/dsh-opening-injections/context', '?session=s1&view=summary')
check(summary.status === 200, `summary status is 200 (got ${summary.status})`)
check(summary.data.session.title === 'demo session', 'summary carries the Session title')
check(summary.data.steps?.length === 1, 'summary carries one step')
check(summary.data.steps?.[0]?.promptTokens === 90, 'summary carries the actual prompt tokens')
check(summary.data.window?.contextWindow === 8192, 'summary carries the context window')

const detail = await call('/dsh-opening-injections/context', '?session=s1&view=step&seq=6')
check(detail.status === 200, `detail status is 200 (got ${detail.status})`)
check(detail.data.step?.seq === 6, 'detail carries the requested step')
check(Array.isArray(detail.data.categories) && detail.data.categories.length > 0, 'detail carries categories')

const legacyOpening = await call('/dsh-opening-injections/inspect', '?session=s1')
check(legacyOpening.status === 200, 'legacy opening report returns 200')
check(legacyOpening.data.systemPrompt?.text === 'system prompt', 'legacy request/header.system still fills the opening prompt')
const schemaChars = JSON.stringify(events[2].data.header.tools[0]).length
check(legacyOpening.data.totals?.toolChars === schemaChars,
  'tool characters measure the complete schema, not just the tool name array')
check(legacyOpening.data.totals?.toolChars > JSON.stringify(['bash']).length,
  'schema measurement includes descriptions and parameters')
check(legacyOpening.data.revision === 6, 'opening report exposes the last durable sequence')
check(summary.data.revision === '6:6', 'context summary exposes a revision derived from events and last sequence')

// Current DSH shape: the prompt arrives in system/message sections before the
// first request/header and request/header no longer carries a system field.
events = [
  { type: 'turn/start', seq: 1, data: { turn: 1 } },
  { type: 'step/start', seq: 2, data: { turn: 1, step: 1 } },
  {
    type: 'system/message',
    seq: 3,
    data: {
      turn: 1,
      step: 1,
      message: {
        role: 'system',
        content: [{ type: 'text', text: 'workspace' }, { type: 'text', text: 'persona' }],
        source: {
          kind: 'system-prompt',
          sections: [
            { name: 'workspace', order: 1, state: 'active', contentIndex: 0 },
            { name: 'persona', order: 2, state: 'active', contentIndex: 1 },
          ],
        },
      },
    },
  },
  {
    type: 'request/header',
    seq: 4,
    data: { header: { config: { provider: 'p', model: 'm' }, tools: [] } },
  },
  {
    type: 'system/message',
    seq: 5,
    data: {
      turn: 1,
      step: 1,
      message: {
        role: 'system',
        content: [{ type: 'text', text: 'persona v2' }],
        source: {
          kind: 'system-prompt',
          sections: [{ name: 'persona', order: 2, state: 'active', contentIndex: 0 }],
        },
      },
    },
  },
]
const opening = await call('/dsh-opening-injections/inspect', '?session=s1')
check(opening.status === 200, 'section-based opening report returns 200')
check(opening.data.openingState === 'captured', 'a first request/header captures the opening')
check(opening.data.systemPrompt?.text === 'workspace\n\npersona',
  'opening prompt uses pre-request system/message sections, not later updates')

const missing = await call('/dsh-opening-injections/context', '?view=summary')
check(missing.status === 400, 'missing session is rejected')

const badView = await call('/dsh-opening-injections/context', '?session=s1&view=nope')
check(badView.status === 400, 'unknown view is rejected')

const missingStep = await call('/dsh-opening-injections/context', '?session=s1&view=step&seq=999')
check(missingStep.status === 404, 'unknown step is a 404')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — context summary/detail route validates, reads and rejects as expected')
