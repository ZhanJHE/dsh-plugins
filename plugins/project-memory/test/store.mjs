/**
 * Project + Memory store checks.
 * Run: node plugins/project-memory/test/store.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createProjectMemoryStore, DEFAULT_SETTINGS, normalizeSettings, parseState,
} from '../store.js'

const root = mkdtempSync(join(tmpdir(), 'project-memory-store-'))
const file = join(root, 'project-memory.json')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

try {
  const store = createProjectMemoryStore({ file })
  const initial = await store.refresh()
  check(initial.settings.memoryEnabled === true, 'memory is enabled by default')
  check(initial.settings.autoSaveProject === true, 'project auto-save is enabled by default')
  check(initial.projects && initial.memories.length === 0, 'default state has empty projects and memories')
  check(DEFAULT_SETTINGS.injectBudgetChars === 4000, 'default injection budget is bounded')

  const now = 1_793_000_000_000
  await store.mutate(state => {
    state.projects.workspaceA = {
      workspaceId: 'workspaceA', description: 'Thesis', instructions: 'Use citations',
      memoryMode: 'project-only', createdAt: now, updatedAt: now,
    }
    state.memories.push({
      id: 'mem_1', scope: 'project', projectId: 'workspaceA', kind: 'decision',
      title: 'Dataset', content: 'Use dataset A.', pinned: true, tags: ['data'],
      status: 'active', origin: 'auto', source: { type: 'auto', sessionId: 's1', seq: 3, quote: 'Use dataset A.' },
      createdAt: now, updatedAt: now,
    })
    return state
  })
  check(JSON.parse(readFileSync(file, 'utf8')).memories[0].title === 'Dataset', 'memory persists')
  const reloaded = createProjectMemoryStore({ file })
  const loaded = await reloaded.refresh()
  check(loaded.memories.length === 1 && loaded.projects.workspaceA.memoryMode === 'project-only',
    'a second store instance reads persisted project and memory')
  check(reloaded.snapshot()?.settings.autoSaveProject === true, 'snapshot is available after refresh')
  let conflictRejected = false
  try {
    await reloaded.mutate(() => { throw Object.assign(new Error('conflict'), { status: 409, code: 'conflict' }) })
  } catch { conflictRejected = true }
  check(conflictRejected && reloaded.snapshot()?.memories.length === 1,
    'business rejection keeps the last healthy snapshot usable')

  let badSettingsRejected = false
  try { normalizeSettings({ ...DEFAULT_SETTINGS, extractionEveryTurns: 0 }) } catch { badSettingsRejected = true }
  check(badSettingsRejected, 'invalid numeric settings are rejected')

  const badPath = join(root, 'bad.json')
  writeFileSync(badPath, '{"version":99,"settings":{}}\n', 'utf8')
  const badStore = createProjectMemoryStore({ file: badPath })
  let rejected = false
  try { await badStore.refresh() } catch { rejected = true }
  check(rejected, 'unsupported store version is rejected')
  check(readFileSync(badPath, 'utf8').includes('"version":99'), 'corrupt store bytes are not overwritten')

  const malformed = join(root, 'malformed.json')
  writeFileSync(malformed, '{"version":1,"memories":[{"id":"x"}]}\n', 'utf8')
  let malformedError
  try { await createProjectMemoryStore({ file: malformed }).refresh() } catch (error) { malformedError = error }
  check(malformedError?.code === 'store-corrupt', 'malformed memories fail closed as store-corrupt')
  check(parseState(undefined).memories.length === 0, 'missing state parses to defaults')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — project-memory store defaults, persistence, normalization and corruption boundaries passed')
