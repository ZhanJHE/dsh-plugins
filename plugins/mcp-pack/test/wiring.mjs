/**
 * Wiring regressions for @local/mcp-pack against the real repository catalog.
 *
 * Run: node plugins/mcp-pack/test/wiring.mjs
 */
import { apply, CATALOG_FILE, inject } from '../index.js'
import { join } from 'node:path'

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    console.log(`ok   ${name}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
  }
}

function makeCtx(configured = []) {
  const registered = new Map()
  const disposed = []
  const logs = []
  const effects = []
  const ctx = {
    logger: {
      info: message => logs.push(message),
      warn: message => logs.push(message),
    },
    mcpManager: {
      list: () => configured.map(name => ({ name, configured: true })),
      register: (name, entry) => {
        registered.set(name, entry)
        return () => disposed.push(name)
      },
    },
    effect: fn => {
      effects.push(fn())
      return () => {}
    },
  }
  return { ctx, registered, disposed, logs, effects }
}

check('inject asks only for the mcp manager', inject, ['mcpManager'])
check('catalog file points into the repository', CATALOG_FILE.replaceAll('\\', '/').endsWith('/mcp/servers.json'), true)

// 1. Every enabled catalog entry is registered; `enabled` never reaches the manager.
{
  const { ctx, registered } = makeCtx()
  apply(ctx, { overlayPath: join(CATALOG_FILE, '..', 'absent.local.json') })
  check('four enabled servers registered', [...registered.keys()].sort(), ['arxiv', 'github', 'semantic-scholar', 'tavily'])
  check('disabled context7 is not registered', registered.has('context7'), false)
  check('registrations carry no enabled flag', [...registered.values()].every(entry => !Object.hasOwn(entry, 'enabled')), true)
  check('credential templates survive', registered.get('github').env.GITHUB_PERSONAL_ACCESS_TOKEN, '${credential:GITHUB_PERSONAL_ACCESS_TOKEN}')
}

// 2. A name the profile already configures is skipped, not overridden or fatal.
{
  const { ctx, registered, logs } = makeCtx(['github', 'tavily'])
  apply(ctx, { overlayPath: join(CATALOG_FILE, '..', 'absent.local.json') })
  check('configured names are skipped', [...registered.keys()].sort(), ['arxiv', 'semantic-scholar'])
  check('the skip is logged', logs.filter(line => line.includes('already configured')).length, 2)
}

// 3. Disposing the plugin unregisters every server it contributed.
{
  const { ctx, disposed, effects } = makeCtx()
  apply(ctx, { overlayPath: join(CATALOG_FILE, '..', 'absent.local.json') })
  check('one effect owns the registrations', effects.length, 1)
  effects[0]()
  check('every registration is disposed', disposed.sort(), ['arxiv', 'github', 'semantic-scholar', 'tavily'])
}

if (failures > 0) {
  console.error(`\nFAILED — ${failures} check(s)`)
  process.exitCode = 1
} else {
  console.log('\nOK — mcp-pack wiring checks passed')
}
