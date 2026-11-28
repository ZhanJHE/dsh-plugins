/**
 * Cache invariants: legacy migration and no lost updates during an atomic save.
 * Run: node test/cache.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const asUrl = file => pathToFileURL(resolve(root, file)).href
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const flush = () => new Promise(done => setImmediate(done))

function entry(now) {
  return {
    days: new Map(),
    sizeBytes: 10,
    seen: now,
    surface: undefined,
    assistantMessages: 1,
    noUsageMessages: 0,
  }
}

const home = mkdtempSync(join(tmpdir(), 'ck-cache-'))
const file = join(home, 'cache', 'dsh-token-usage.json')
mkdirSync(dirname(file), { recursive: true })
const now = Date.now()

try {
  const { createCache, CACHE_VERSION } = await import(`${asUrl('plugins/token-usage/cache.js')}?cache-test=${Date.now()}`)

  // v8 (and v7/v9) files migrate instead of being discarded.
  for (const version of [7, 8, 9]) {
    writeFileSync(file, JSON.stringify({
      version,
      sessions: { legacy: { z: 1, s: now, a: 1, u: 0, d: {} } },
      endpoints: {},
    }))
    const state = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
    const cache = createCache(null, { state, home })
    const loaded = await cache.load()
    check(loaded?.migrated === true, `v${version} cache is accepted as legacy`)
    check(loaded?.sessions.has('legacy') === true, `v${version} sessions are kept`)
    check(CACHE_VERSION === 10, 'cache version is 10')
  }

  // A session recorded while writeFile/rename is in flight must not be lost.
  writeFileSync(file, JSON.stringify({ version: CACHE_VERSION, sessions: {}, endpoints: {} }))
  const state = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
  const cache = createCache(null, { state, home, buildEndpoints: () => ({}) })
  state.sessions.set('first', entry(now))
  state.dirty = true
  state.dirtyIds.add('first')
  const saving = cache.save()
  // Timers run before pending I/O callbacks, so this lands after the snapshot
  // but before writeFile/rename settles.
  await new Promise(done => setTimeout(() => {
    state.sessions.set('late', entry(now))
    state.dirtyIds.add('late')
    state.dirty = true
    done()
  }, 0))
  await saving
  await cache.save()
  await flush()
  const persisted = JSON.parse(readFileSync(file, 'utf8'))
  check(persisted.sessions?.late !== undefined, 'update arriving during save survives the next save')
  check(state.dirty === false, 'dirty clears only after the follow-up save')
} finally {
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — cache migration and save race checks passed')
