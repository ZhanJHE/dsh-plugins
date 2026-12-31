/**
 * Cache invariants: v13 mapping generation, legacy invalidation, dated
 * unattributed migration, lossless payload fields and no lost updates.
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

function entry(now, days = new Map()) {
  return {
    days,
    sizeBytes: 10,
    seen: now,
    surface: undefined,
    assistantMessages: 1,
    noUsageMessages: 0,
    inherited: 0,
    unattributedAttempts: 0,
    unattributedDays: {},
    unattributedUndated: 0,
  }
}

const home = mkdtempSync(join(tmpdir(), 'ck-cache-'))
const file = join(home, 'cache', 'dsh-token-usage.json')
mkdirSync(dirname(file), { recursive: true })
const now = Date.now()

try {
  const { createCache, CACHE_VERSION } = await import(`${asUrl('plugins/token-usage/cache.js')}?cache-test=${Date.now()}`)
  check(CACHE_VERSION === 13, 'cache version is 13')

  // Every older generation is discarded: its buckets may have been folded
  // under the old cw clipping / attribution rules and cannot be mixed with v13.
  // v12 additionally stored only a scalar unattributed count that cannot be
  // attributed to historical days.
  for (const version of [7, 8, 9, 10, 11, 12]) {
    writeFileSync(file, JSON.stringify({
      version,
      fingerprint: 'old-generation',
      sessions: { stale: { z: 1, s: now, a: 1, u: 0, ua: 4, d: {} } },
      endpoints: { 'https://api.example.com': { l: 'Example', a: 'https://api.example.com', p: ['p1'] } },
    }))
    const state = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
    const cache = createCache(null, { state, home, fingerprint: () => 'fp-live', buildEndpoints: () => ({}) })
    const loaded = await cache.load()
    check(loaded?.migrated === true && loaded?.fromVersion === version, `v${version} is reported as a legacy migration`)
    check(loaded?.invalidated === 'version', `v${version} is invalidated as a whole generation`)
    check(loaded?.sessions.size === 0, `v${version} session buckets are discarded`)
    check(loaded?.endpoints?.['https://api.example.com']?.l === 'Example', `v${version} endpoint registry is kept for display`)
    check(loaded?.fingerprint === 'fp-live', `v${version} load returns the live generation`)
  }

  // A v13 file is reusable only for the same key/address/pin fingerprint.
  const day = '2026-12-19'
  const cwOnlyKey = `${day}\tp1\tcw-only`
  const zeroKey = `${day}\tp1\tzero-token-request`
  const cwOnly = { m: 0, h: 0, o: 0, cw: 7, ic: 0, oc: 0, n: 0 }
  const zero = { m: 0, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 }
  const stateA = { sessions: new Map(), dirtyIds: new Set(), dirty: true, fingerprint: 'fp-a' }
  const entryA = entry(now, new Map([[cwOnlyKey, cwOnly], [zeroKey, zero]]))
  entryA.unattributedAttempts = 3
  entryA.unattributedDays = { [day]: 3 }
  stateA.sessions.set('s1', entryA)
  stateA.dirtyIds.add('s1')
  const cacheA = createCache(null, {
    state: stateA,
    home,
    fingerprint: () => 'fp-a',
    buildEndpoints: () => ({ p1: { l: 'Provider One', a: 'https://api.example.com', p: ['p1'] } }),
  })
  await cacheA.save()
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  check(raw.version === 13 && raw.fingerprint === 'fp-a', 'v13 save stores version and mapping fingerprint')
  check(raw.sessions?.s1?.d?.[cwOnlyKey]?.cw === 7 && raw.sessions?.s1?.d?.[cwOnlyKey]?.n === 0,
    'cacheWriteTokens-only sample survives payload pruning')
  check(raw.sessions?.s1?.d?.[zeroKey]?.n === 1, 'zero-token request with n=1 survives payload pruning')
  check(raw.sessions?.s1?.ua === 3, 'unattributed attempt count is persisted')
  check(raw.sessions?.s1?.ud?.[day] === 3, 'unattributed attempts are persisted by event day')

  const stateB = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
  const cacheB = createCache(null, { state: stateB, home, fingerprint: () => 'fp-a', buildEndpoints: () => ({}) })
  const loadedB = await cacheB.load()
  check(loadedB?.invalidated === undefined && loadedB?.sessions?.has('s1'), 'v13 with matching fingerprint is reused')
  const restored = loadedB?.sessions?.get('s1')
  check(restored?.days?.[cwOnlyKey]?.cw === 7 && restored?.days?.[cwOnlyKey]?.n === 0 && restored?.days?.[cwOnlyKey]?.m === 0,
    'save -> load round trip preserves cacheWriteTokens sample')
  check(restored?.days?.[zeroKey]?.n === 1, 'save -> load round trip preserves zero-token request')
  check(restored?.unattributedAttempts === 3, 'save -> load round trip preserves unattributed count')
  check(restored?.unattributedDays?.[day] === 3, 'save -> load round trip preserves dated unattributed buckets')

  // A same-version file that still has only the scalar (or has an inconsistent
  // dated sum) cannot be trusted: the Session is rejected and reread from
  // durable events instead of folding its history into today.
  const scalarOnly = JSON.parse(JSON.stringify(raw))
  delete scalarOnly.sessions.s1.ud
  scalarOnly.sessions.s1.ua = 5
  writeFileSync(file, JSON.stringify(scalarOnly))
  const stateSchema = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
  const cacheSchema = createCache(null, { state: stateSchema, home, fingerprint: () => 'fp-a', buildEndpoints: () => ({}) })
  const loadedSchema = await cacheSchema.load()
  check(loadedSchema?.invalidated === 'unattributed-schema' && loadedSchema?.sessions?.size === 0,
    'v13 scalar-only unattributed state is rejected for a durable rescan')
  writeFileSync(file, JSON.stringify(raw))

  // Same sizeBytes cannot make an older mapping generation valid.
  const stateC = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
  const cacheC = createCache(null, { state: stateC, home, fingerprint: () => 'fp-b', buildEndpoints: () => ({}) })
  const loadedC = await cacheC.load()
  check(loadedC?.invalidated === 'fingerprint' && loadedC?.sessions?.size === 0,
    'fingerprint mismatch discards v13 session buckets even when sizeBytes would match')
  check(loadedC?.endpoints?.p1?.l === 'Provider One', 'fingerprint invalidation keeps the endpoint registry')

  // A v13 file without a fingerprint is not trusted either.
  delete raw.fingerprint
  writeFileSync(file, JSON.stringify(raw))
  const stateD = { sessions: new Map(), dirtyIds: new Set(), dirty: false }
  const cacheD = createCache(null, { state: stateD, home, fingerprint: () => 'fp-a', buildEndpoints: () => ({}) })
  const loadedD = await cacheD.load()
  check(loadedD?.invalidated === 'fingerprint' && loadedD?.sessions?.size === 0,
    'v13 without a fingerprint is invalidated')

  // A session recorded while writeFile/rename is in flight must not be lost.
  writeFileSync(file, JSON.stringify({ version: CACHE_VERSION, fingerprint: 'fp-a', sessions: {}, endpoints: {} }))
  const state = { sessions: new Map(), dirtyIds: new Set(), dirty: false, fingerprint: 'fp-a' }
  const cache = createCache(null, { state, home, fingerprint: () => 'fp-a', buildEndpoints: () => ({}) })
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
console.log('OK — cache v13 fingerprint, legacy/scalar invalidation, cw/n and dated unattributed round trips and save race checks passed')
