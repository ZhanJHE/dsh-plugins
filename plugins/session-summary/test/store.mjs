/**
 * Session-summary cache and handoff-file checks. Runs against a scratch
 * directory under the OS temp directory.
 * Run: node plugins/session-summary/test/store.mjs
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  CACHE_VERSION,
  createSummaryStore,
  handoffFile,
  MAX_RECORDS,
  parseCache,
  readCache,
} from '../store.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-session-summary-'))
const cacheFile = join(scratch, 'session-summaries.json')
const handoffDir = join(scratch, 'handoffs')
let clock = Date.UTC(2026, 0, 2, 0, 0, 0)
const store = createSummaryStore({ cacheFile, handoffDir, now: () => clock })
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function errorCode(promise) {
  try {
    await promise
    return 'no-error'
  } catch (error) {
    return error?.code ?? error?.name ?? 'unknown'
  }
}

function record(sessionId, index = 0) {
  return {
    version: CACHE_VERSION,
    sessionId,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    summary: {
      goal: ['goal'],
      recentReplies: [],
      tools: [],
      files: [],
      errors: [],
      unfinished: [],
      stats: { events: 0 },
    },
  }
}

check(await store.get('missing') === null, 'missing cache reads as null')
check(!existsSync(cacheFile), 'reading does not create the cache file')

await store.save(record('s1', 1))
check((await store.get('s1'))?.sessionId === 's1', 'saved record can be read')
await store.save(record('s1', 2))
check((await store.get('s1'))?.createdAt === record('s1', 2).createdAt, 'saving the same session replaces the record')

await Promise.all([store.save(record('s2', 3)), store.save(record('s3', 4))])
check((await store.get('s2'))?.sessionId === 's2' && (await store.get('s3'))?.sessionId === 's3',
  'concurrent saves both persist')

// Cache document validation.
check(parseCache({ version: CACHE_VERSION, records: [] }).records.length === 0, 'empty cache parses')
check(await errorCode(store.save({ ...record('bad'), version: 99 })) === 'invalid-record', 'invalid record is rejected')

// Bounded record count.
const seeded = Array.from({ length: MAX_RECORDS }, (_, index) => record(`seed-${index}`, index))
writeFileSync(cacheFile, `${JSON.stringify({ version: CACHE_VERSION, records: seeded }, null, 2)}\n`, 'utf8')
await store.save(record('newest', MAX_RECORDS + 10))
const bounded = await readCache(cacheFile)
check(bounded.records.length === MAX_RECORDS, `cache keeps ${MAX_RECORDS} records (got ${bounded.records.length})`)
check(!bounded.records.some(item => item.sessionId === 'seed-0'), 'oldest record is dropped')
check(bounded.records.some(item => item.sessionId === 'newest'), 'new record is retained')

// Corrupt cache is reported and never overwritten.
writeFileSync(cacheFile, '{broken', 'utf8')
check(await errorCode(store.get('s1')) === 'store-corrupt', 'corrupt cache fails reads')
check(await errorCode(store.save(record('s4', 20))) === 'store-corrupt', 'corrupt cache blocks writes')
check(readFileSync(cacheFile, 'utf8') === '{broken', 'corrupt cache stays byte-identical')
writeFileSync(cacheFile, `${JSON.stringify({ version: CACHE_VERSION, records: [] }, null, 2)}\n`, 'utf8')

// Handoff file names are safe and distinguish odd session ids.
const odd = handoffFile('../a:b*c', handoffDir)
check(!basename(odd).includes(':'), 'handoff file name has no reserved colon')
check(!basename(odd).includes('*'), 'handoff file name has no wildcard')
check(odd.endsWith('.md'), 'handoff file ends with .md')
check(handoffFile('a:b', handoffDir) !== handoffFile('a/b', handoffDir), 'hash separates distinct odd ids')

const first = await store.writeHandoff('session/one', '# first\n')
check(existsSync(first), 'handoff file is created')
check(readFileSync(first, 'utf8') === '# first\n', 'handoff content is exact')
check(first === handoffFile('session/one', handoffDir), 'returned handoff path is deterministic')
const second = await store.writeHandoff('session/one', '# second\n')
check(first === second && readFileSync(second, 'utf8') === '# second\n', 'same session handoff is replaced atomically')
check(readdirSync(handoffDir).filter(name => name.endsWith('.tmp')).length === 0, 'no handoff temp files remain')
check(readdirSync(handoffDir).filter(name => name.endsWith('.md')).length === 3,
  'each handoff keeps a timestamped snapshot beside the latest file')
const removed = await store.remove('session/one')
check(removed.removedFiles === 3, 'session removal deletes latest and snapshot handoffs')
check(readdirSync(handoffDir).filter(name => name.endsWith('.md')).length === 0,
  'no handoff for the removed session remains')
await store.save(record('to-clear', 30))
await store.writeHandoff('to-clear', '# clear me\n')
const cleared = await store.clearAll()
check(cleared.removedRecords === 1 && cleared.removedFiles === 2, 'clearAll removes summary records and handoff files')

if (process.platform !== 'win32') {
  check((statSync(cacheFile).mode & 0o777) === 0o600, 'cache file mode is 0600')
  check((statSync(first).mode & 0o777) === 0o600, 'handoff file mode is 0600')
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — session summary store and handoff checks passed')
