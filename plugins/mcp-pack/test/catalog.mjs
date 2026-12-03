/**
 * Pure-function regressions for @local/mcp-pack catalog loading.
 *
 * Run: node plugins/mcp-pack/test/catalog.mjs
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCatalog, normalizeEntry } from '../catalog.js'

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

async function fixture(catalog, overlay) {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-pack-'))
  const catalogPath = join(dir, 'servers.json')
  await writeFile(catalogPath, JSON.stringify(catalog))
  const overlayPath = join(dir, 'servers.local.json')
  if (overlay !== undefined) await writeFile(overlayPath, JSON.stringify(overlay))
  return { catalogPath, overlayPath }
}

// 1. A stdio entry normalizes to the registration shape; `enabled` is dropped.
{
  const { servers, errors } = loadCatalog(await fixture({
    servers: {
      github: {
        transport: 'stdio',
        command: 'node',
        args: ['server.js'],
        env: { TOKEN: '${credential:T}' },
        startupTimeoutMs: 30000,
        enabled: true,
      },
    },
  }))
  check('no diagnostics', errors, [])
  check('entry shape', servers.github, {
    transport: 'stdio',
    command: 'node',
    args: ['server.js'],
    env: { TOKEN: '${credential:T}' },
    startupTimeoutMs: 30000,
  })
  check('enabled never reaches register()', Object.hasOwn(servers.github, 'enabled'), false)
}

// 2. Disabled entries are not registered at all.
{
  const { servers } = loadCatalog(await fixture({
    servers: {
      context7: { transport: 'streamable-http', url: 'https://example.test/mcp', enabled: false },
    },
  }))
  check('disabled entry skipped', servers, {})
}

// 3. The overlay replaces one entry and adds another.
{
  const { servers } = loadCatalog(await fixture(
    { servers: { arxiv: { transport: 'stdio', command: 'uvx', args: ['a'], enabled: true } } },
    { servers: { arxiv: { transport: 'stdio', command: 'C:\\other\\uvx.exe', args: ['a'] }, extra: { transport: 'streamable-http', url: 'https://x.test/mcp' } } },
  ))
  check('overlay replaces one entry', servers.arxiv.command, 'C:\\other\\uvx.exe')
  check('overlay can add an entry', servers.extra.url, 'https://x.test/mcp')
}

// 4. Invalid entries are dropped and reported; valid siblings survive.
{
  const { servers, errors } = loadCatalog(await fixture({
    servers: {
      good: { transport: 'stdio', command: 'node' },
      noTransport: { command: 'node' },
      noCommand: { transport: 'stdio' },
      'bad.name': { transport: 'stdio', command: 'node' },
      badArgs: { transport: 'stdio', command: 'node', args: [1] },
    },
  }))
  check('valid sibling survives', Object.keys(servers), ['good'])
  check('four diagnostics', errors.length, 4)
  check('bad name named in diagnostics', errors.some(line => line.startsWith('bad.name: invalid server name')), true)
}

// 5. A negative or fractional budget is refused instead of clamped.
{
  const errors = []
  normalizeEntry('srv', { transport: 'stdio', command: 'node', startupTimeoutMs: 1.5 }, errors)
  check('fractional budget refused', errors.length, 1)
}

// 6. A missing catalog is an error for the caller to log, not a crash on load.
{
  let thrown = ''
  try {
    loadCatalog({ catalogPath: join(tmpdir(), 'definitely-missing', 'servers.json') })
  } catch (error) {
    thrown = error.message
  }
  check('missing catalog throws', thrown.includes('catalog not found'), true)
}

if (failures > 0) {
  console.error(`\nFAILED — ${failures} check(s)`)
  process.exitCode = 1
} else {
  console.log('\nOK — mcp-pack catalog checks passed')
}
