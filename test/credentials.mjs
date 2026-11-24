/**
 * Credential migration checks. Runs with mocks only; no DSH runtime needed.
 * Run: node test/credentials.mjs
 */
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const tick = () => new Promise(resolveTick => setImmediate(resolveTick))

function mockCtx(overrides = {}) {
  const state = { set: [], update: [], registered: [] }
  const services = {
    webServer: { getOrigin: () => 'http://127.0.0.1:2360', register: route => { state.registered.push(route); return () => {} } },
    connection: { requestRejection: () => undefined },
    settings: {
      describe: () => [{
        ns: 'mcp-manager',
        revision: 3,
        value: { servers: { demo: { transport: 'stdio', command: 'node', env: { DEMO_TOKEN: 'literal-secret' } } } },
      }],
      update: async (ns, patch, revision) => { state.update.push([ns, patch, revision]) },
    },
    credentials: {
      describe: async ref => ({ configured: false, writable: true }),
      set: async (ref, value) => { state.set.push([ref, value]) },
      modifyRecord: async (key, mutate) => mutate(undefined),
    },
    ...overrides,
  }
  return {
    state,
    ctx: {
      get: name => services[name],
      effect: fn => fn() || (() => {}),
      on: () => () => {},
      webServer: services.webServer,
      settings: services.settings,
      credentials: services.credentials,
      connection: services.connection,
      ...overrides.ctx,
    },
    services,
  }
}

// --- mcp-console: literal secrets move into the credential store first. ---
const home = mkdtempSync(join(tmpdir(), 'ck-credentials-'))
process.env.DSH_HOME = home
try {
  const { apply } = await import(`${asUrl('plugins/mcp-console/index.js')}?credentials-test=${Date.now()}`)
  const { ctx, state } = mockCtx()
  apply(ctx)
  await tick()
  await tick()

  check(state.set.length === 1 && state.set[0][0] === 'DEMO_TOKEN' && state.set[0][1] === 'literal-secret',
    'literal env value is stored as a credential')
  check(state.update.length === 1 && state.update[0][2] === 3, 'settings.update uses the describe revision')
  const saved = state.update[0]?.[1]?.servers?.demo?.env?.DEMO_TOKEN
  check(saved === '${credential:DEMO_TOKEN}', 'config now carries a template, not the value')
  check(existsSync(join(home, 'dsh-mcp-console-credentials-migrated.json')), 'migration marker written')

  // A second activation is a no-op.
  const second = mockCtx()
  apply(second.ctx)
  await tick()
  await tick()
  check(second.state.set.length === 0 && second.state.update.length === 0, 'migration runs once')
} finally {
  process.env.DSH_HOME = undefined
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}

// --- local-cli-bridge: legacy token file is imported into a credential record. ---
const cliHome = mkdtempSync(join(tmpdir(), 'ck-cli-token-'))
process.env.DSH_HOME = cliHome
const legacy = join(cliHome, '.local-cli-token')
writeFileSync(legacy, 'legacy-token-value\n')
let record
try {
  const { apply } = await import(`${asUrl('plugins/local-cli-bridge/index.js')}?credentials-test=${Date.now()}`)
  const bridge = mockCtx()
  bridge.services.sessionController = { list: async () => ({ items: [] }) }
  bridge.services.credentials.modifyRecord = async (key, mutate) => {
    check(key === 'local-cli-bridge/token', 'bridge token key')
    record = await mutate(undefined)
    return record
  }
  apply(bridge.ctx)
  await tick()
  await tick()

  check(record?.kind === 'api-key' && record.key === 'legacy-token-value', 'legacy token imported')
  check(existsSync(`${legacy}.imported`), 'legacy token file archived, not deleted')
  check(!existsSync(legacy), 'legacy token file no longer readable at old path')
} finally {
  process.env.DSH_HOME = undefined
  try { rmSync(cliHome, { recursive: true, force: true }) } catch {}
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — credential migration and token import checks passed')
