/**
 * subagent-model wiring checks: agent/created pinning, origin filter, live
 * sync on activation, and the declared inject surface. Mock ctx, no runtime.
 * Run: node plugins/subagent-model/test/wiring.mjs
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'ck-subagent-model-wiring-'))
process.env.DSH_HOME = home
mkdirSync(join(home, 'ck-plugin-suite'), { recursive: true })
const file = join(home, 'ck-plugin-suite', 'subagent-model.json')
const mod = await import(new URL('../index.js', import.meta.url))

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function makeCtx(liveAgents = []) {
  const handlers = {}
  const routes = []
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on(event, handler) { handlers[event] = handler; return () => {} },
    get(name) {
      if (name === 'webServer') return ctx.webServer
      if (name === 'connection') return { requestRejection: () => undefined }
      return undefined
    },
    webServer: { getOrigin: () => 'http://127.0.0.1:23998', register(r) { routes.push(r); return () => {} } },
    settings: {
      describe() { return [{ ns: 'subagent-model-selection-settings', value: { enabled: false, allowedModels: [] }, revision: 1 }] },
      async update() {},
    },
    llm: {
      resolveCallConfig: async () => ({}),
      listProviders: () => [],
      listModels: async () => [],
      resolveModelInfo: async () => ({}),
    },
    agents: { list: () => liveAgents },
  }
  return { ctx, handlers, routes }
}

function agent(origin, id) {
  const calls = []
  return {
    session: { id, header: { origin } },
    model: { select(sel) { calls.push(sel) } },
    calls,
  }
}

// --- inject surface ---
check(JSON.stringify(mod.inject) === JSON.stringify(['webServer', 'connection', 'settings', 'llm', 'agents']),
  'inject declares the five required services')

// --- enabled pin: created subagents get selected, others do not ---
{
  writeFileSync(file, JSON.stringify({ version: 1, enabled: true, provider: 'p1', model: 'm1', reasoningEffort: 'high', nativePolicyBackup: null }))
  const resident = agent('subagent', 'resident')
  const env = makeCtx([resident])
  mod.apply(env.ctx)
  check(resident.calls.length === 1 && resident.calls[0].model === 'm1', 'activation syncs live subagents')

  const handler = env.handlers['agent/created']
  check(typeof handler === 'function', 'agent/created listener registered')

  const spawn = agent('subagent', 'spawn')
  handler({ agent: spawn, source: 'create' })
  check(spawn.calls.length === 1, 'spawn child selected')
  check(spawn.calls[0].provider === 'p1' && spawn.calls[0].model === 'm1' && spawn.calls[0].reasoningEffort === 'high', 'selection carries the full pin')

  const fork = agent('subagent', 'fork')
  handler({ agent: fork, source: 'resume' })
  check(fork.calls.length === 1, 'cold-resumed fork child selected too')

  const top = agent('user', 'top')
  handler({ agent: top, source: 'create' })
  check(top.calls.length === 0, 'non-subagent untouched')

  const noEffort = agent('subagent', 'no-effort')
  writeFileSync(file, JSON.stringify({ version: 1, enabled: true, provider: 'p1', model: 'm1', nativePolicyBackup: null }))
  // The closure keeps its own store; re-apply to pick up the effort-less pin.
  const env2 = makeCtx()
  mod.apply(env2.ctx)
  env2.handlers['agent/created']({ agent: noEffort, source: 'create' })
  check(noEffort.calls.length === 1 && !('reasoningEffort' in noEffort.calls[0]), 'absent effort omitted from selection')
}

// --- disabled pin: nothing is selected ---
{
  writeFileSync(file, JSON.stringify({ version: 1, enabled: false, provider: '', model: '', nativePolicyBackup: null }))
  const resident = agent('subagent', 'resident')
  const env = makeCtx([resident])
  mod.apply(env.ctx)
  check(resident.calls.length === 0, 'disabled pin does not sync live agents')
  const child = agent('subagent', 'child')
  env.handlers['agent/created']({ agent: child, source: 'create' })
  check(child.calls.length === 0, 'disabled pin does not select on created')
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — subagent-model wiring checks passed')