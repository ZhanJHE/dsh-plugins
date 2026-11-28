/**
 * Delegation gate: a first subagent call asks the user to pick model routes.
 * Run: node test/subagent-gate.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const tick = () => new Promise(done => setImmediate(done))

const home = mkdtempSync(join(tmpdir(), 'ck-subagent-gate-'))
process.env.DSH_HOME = home
try {
  const { apply } = await import(`${asUrl('plugins/session-subagent-models/index.js')}?gate-test=${Date.now()}`)

  function fixture(answer) {
    const store = new Map()
    const listeners = new Map()
    const state = { asks: [], stored: () => store, nextCalls: 0 }
    const domain = {
      table: () => ({
        get: key => store.get(key),
        put: async (key, value) => { store.set(key, value) },
      }),
      close: async () => {},
    }
    const services = {
      storageDomain: { open: async () => domain },
      llm: {
        listProviders: () => [{ id: 'alpha' }, { id: 'beta' }],
        listModels: async id => id === 'alpha' ? [{ id: 'fast' }, { id: 'slow' }] : [{ id: 'tiny' }],
        resolveModelInfo: async () => ({}),
      },
    }
    const ctx = {
      get: name => services[name],
      storageDomain: services.storageDomain,
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      on(name, handler) {
        const bucket = listeners.get(name) ?? []
        bucket.push(handler)
        listeners.set(name, bucket)
        return () => {}
      },
      commands: { register: () => () => {} },
      tools: { register: () => () => {} },
      userQuestions: { ask: async request => { state.asks.push(request); return answer } },
      logger: { info() {}, warn() {}, error() {} },
    }
    apply(ctx)
    return { state, listeners }
  }

  const agentFor = (id, origin = 'human') => ({ session: { id, header: { origin } } })
  const execFor = (name, agent) => ({ name, agent, arguments: {}, signal: new AbortController().signal })
  const next = state => async () => { state.nextCalls += 1; return { kind: 'allow' } }

  // First delegation shows the model picker and writes the policy once.
  const first = fixture({ answers: [{ id: 'subagent-models', selected: ['alpha/fast'] }] })
  await tick()
  const gate = first.listeners.get('tools/pre-execute')[0]
  const decision = await gate(execFor('subagent', agentFor('s1')), next(first.state))
  check(decision.kind === 'allow', 'delegation resumes after selection')
  check(first.state.asks.length === 1, 'user was asked exactly once')
  check(first.state.asks[0].questions[0].multiSelect === true, 'picker is multi-select')
  check(first.state.asks[0].questions[0].options.length === 3, 'picker lists all live routes')
  const saved = first.state.stored().get('s1')
  check(saved?.allowedModels?.[0]?.model === 'fast', 'selected route is persisted as the session policy')

  // Later delegations reuse the policy without asking again.
  const second = await gate(execFor('subagent', agentFor('s1')), next(first.state))
  check(second.kind === 'allow' && first.state.asks.length === 1, 'policy is written once per session')

  // Empty selection cancels the call with a stable error identity.
  const empty = fixture({ answers: [{ id: 'subagent-models', selected: [] }] })
  await tick()
  const emptyGate = empty.listeners.get('tools/pre-execute')[0]
  const blocked = await emptyGate(execFor('subagent', agentFor('s2')), next(empty.state))
  check(blocked.kind === 'deny' && blocked.info?.code === 'no_routes', 'empty selection denies the delegation')
  check(empty.state.nextCalls === 0, 'denied call never reaches the tool body')

  // Subagents and the policy tool itself bypass the gate.
  const bypass = fixture({ answers: [] })
  await tick()
  const bypassGate = bypass.listeners.get('tools/pre-execute')[0]
  await bypassGate(execFor('subagent', agentFor('s3', 'subagent')), next(bypass.state))
  await bypassGate(execFor('subagent_models', agentFor('s4')), next(bypass.state))
  check(bypass.state.nextCalls === 2 && bypass.state.asks.length === 0, 'subagents and policy tools are not gated')
} finally {
  process.env.DSH_HOME = undefined
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — delegation gate asks once and respects policy')
