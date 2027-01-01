/**
 * Host route and auto-memory integration checks with deterministic fakes.
 * Run: node plugins/project-memory/test/host.mjs
 */
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjectMemoryStore } from '../store.js'
import { createProjectIndexer } from '../indexer.js'
import { createProjectMemoryHandler, createProjectMemoryServices } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'project-memory-host-'))
const workspaceRoot = join(root, 'workspace')
const failures = []
const warnings = []
const check = (ok, message) => {
  if (!ok) { failures.push(message); console.error(`FAIL ${message}`) }
}
const store = createProjectMemoryStore({ file: join(root, 'state.json') })
const indexer = createProjectIndexer({ directory: join(root, 'index') })
const workspace = {
  id: 'ws-a', title: 'Thesis', defaultEnvironmentId: 'env-a', sessionIds: ['s1'],
  getSessionHeaders: () => [{ id: 's1' }, { id: 's0' }],
}
const workspaceRegistry = {
  list: () => [workspace],
  environments: { mainDirectory: () => workspaceRoot },
  resolveBySession: id => (id === 's1' || id === 's0' ? workspace : undefined),
  get: id => (id === 'ws-a' ? workspace : undefined),
}

function request(handler, method, body) {
  const req = new EventEmitter()
  req.method = method
  req.headers = body ? { 'content-type': 'application/json' } : {}
  req.resume = () => {}
  const res = {
    statusCode: 0, headers: {}, writableEnded: false,
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value; this.writableEnded = true },
  }
  const pending = handler(req, res)
  if (body !== undefined) {
    req.emit('data', JSON.stringify(body))
    req.emit('end')
  }
  return Promise.resolve(pending).then(() => ({
    status: res.statusCode,
    body: JSON.parse(res.body || '{}'),
  }))
}

try {
  mkdirSync(workspaceRoot, { recursive: true })
  writeFileSync(join(workspaceRoot, 'notes.md'), 'alpha project memory context\n', 'utf8')
  const handler = createProjectMemoryHandler({ store, indexer, workspaceRegistry })

  const initial = await request(handler, 'GET')
  check(initial.status === 200 && initial.body.projects.length === 1, 'GET derives one project from one workspace')
  check(initial.body.projects[0].workspaceId === 'ws-a' && initial.body.settings.autoSaveProject === true,
    'derived project and defaults are returned')

  const updated = await request(handler, 'POST', {
    action: 'project.update', workspaceId: 'ws-a', description: 'Thesis project',
    instructions: 'Use full-text citations', memoryMode: 'project-only',
  })
  check(updated.status === 200 && updated.body.projects[0].memoryMode === 'project-only', 'project settings update')

  const forbiddenGlobal = await request(handler, 'POST', {
    action: 'memory.save', workspaceId: 'ws-a', scope: 'global', kind: 'preference',
    title: 'Global preference', content: 'Use English everywhere.',
  })
  check(forbiddenGlobal.status === 409 && forbiddenGlobal.body.code === 'project-only',
    'project-only rejects manual global saves through the API')

  const manual = await request(handler, 'POST', {
    action: 'memory.save', workspaceId: 'ws-a', scope: 'project', kind: 'preference',
    title: 'Language', content: 'Use Chinese', pinned: true, tags: ['style', 'language'],
  })
  check(manual.status === 200 && manual.body.memories.length === 1, 'manual project memory saves')
  const manualMemory = manual.body.memories[0]
  check(manualMemory.origin === 'manual' && manualMemory.source.type === 'manual' && manualMemory.pinned === true, 'manual memory metadata is preserved')

  const edited = await request(handler, 'POST', {
    action: 'memory.update', id: manualMemory.id, title: 'Language preference', content: 'Use Chinese only.',
  })
  check(edited.status === 200 && edited.body.memories[0].editedByUser === true, 'editing a memory marks it user-edited')

  const paused = await request(handler, 'POST', { action: 'memory.pause', id: manualMemory.id })
  check(paused.status === 200 && paused.body.memories[0].status === 'paused', 'pause is persisted')
  const resumed = await request(handler, 'POST', { action: 'memory.resume', id: manualMemory.id })
  check(resumed.status === 200 && resumed.body.memories[0].status === 'active', 'resume is persisted')

  const sensitive = await request(handler, 'POST', {
    action: 'memory.save', workspaceId: 'ws-a', scope: 'project', kind: 'fact',
    title: 'secret', content: 'api_key: sk-abcdefghijklmnopqrstuvwx',
  })
  check(sensitive.status === 400 && sensitive.body.code === 'sensitive-content', 'sensitive manual memory is rejected')

  // Auto extraction: high-confidence project preference stated by the user.
  let nextMemories = [{
    action: 'add', scope: 'project', kind: 'preference', title: 'Response style',
    content: 'Keep answers concise.', confidence: 'high', reason: '用户明确偏好',
    evidence: [{ seq: 10, quote: '以后回答保持简洁' }],
  }]
  const llm = {
    async prepareCall(config) {
      return {
        config: { provider: config.provider, model: config.model, maxTokens: config.maxTokens, temperature: 0 },
        stream: async function* stream() {
          yield { type: 'text-delta', text: JSON.stringify({ memories: nextMemories }) }
          yield { type: 'usage', usage: { inputTokens: 123, outputTokens: 45 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const sessionQuery = {
    searchSessions: async () => ({ items: [] }),
    readSession: async () => ({ events: [] }),
    readTitle: async () => undefined,
  }
  const ctx = { get: () => undefined, logger: { warn(...args) { warnings.push(args.join(' ')) } } }
  const services = createProjectMemoryServices({
    store, indexer, workspaceRegistry, sessionQuery, llm, ctx,
  })
  const session = {
    id: 's1', header: { id: 's1', cwd: workspaceRoot },
    requestHeader: () => ({ config: { provider: 'test', model: 'test-model' } }),
  }
  const messages = [
    { seq: 10, role: 'user', text: '以后回答保持简洁，记住。' },
    { seq: 11, role: 'assistant', text: '好的，后续回答会尽量简洁清晰。' },
  ]
  // Drive the real session/event entry: tracker -> completed turn/end ->
  // asynchronous extraction. This guards the user-text shape used by track().
  services.track(session, { type: 'user/message', seq: 10, data: { content: messages[0].text } })
  services.track(session, { type: 'assistant/message', seq: 11, data: { message: { content: messages[1].text } } })
  services.track(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ((await store.refresh()).usage.extractionCalls >= 1) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const afterAuto = await request(handler, 'GET')
  const autoMemory = afterAuto.body.memories.find(memory => memory.title === 'Response style')
  check(autoMemory !== undefined && autoMemory.origin === 'auto', 'high-confidence user preference is auto-saved')
  check(autoMemory?.source?.sessionId === 's1' && autoMemory.source.type === 'auto', 'auto memory keeps session provenance')
  check(afterAuto.body.usage.extractionCalls === 1 && afterAuto.body.usage.inputTokens === 123
    && afterAuto.body.usage.outputTokens === 45, 'extraction usage is recorded')

  // Incomplete turns must not trigger extraction or consume the hourly budget.
  services.track(session, { type: 'user/message', seq: 12, data: { content: '以后回答保持简洁，记住。' } })
  services.track(session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  await new Promise(resolve => setTimeout(resolve, 60))
  check((await store.refresh()).usage.extractionCalls === 1, 'aborted turns do not trigger extraction')

  // Prime context and render the injected section.
  await services.prime(session, 'alpha context')
  const context = services.contextFor(session)
  check(context.includes('Thesis project') && context.includes('Use full-text citations'), 'context includes project description and instructions')
  check(context.includes('Response style') && context.includes('Keep answers concise'), 'context includes auto-saved project memory')
  check(/notes\.md:1-\d+[：:]/.test(context) && context.includes('alpha project memory context'), 'context includes indexed workspace snippet')

  // Medium confidence goes to candidate review instead of auto-save.
  nextMemories = [{
    action: 'add', scope: 'project', kind: 'fact', title: 'Maybe source',
    content: 'Maybe dataset B.', confidence: 'medium', reason: '不确定',
    evidence: [{ seq: 10, quote: '以后回答保持简洁' }],
  }]
  await services.maybeExtract({
    sessionId: 's1', session, messages, userText: messages[0].text, assistantText: messages[1].text,
  })
  const afterCandidate = await request(handler, 'GET')
  check(afterCandidate.body.candidates.length === 1, 'medium-confidence candidate is queued')
  const candidateId = afterCandidate.body.candidates[0].id
  const accepted = await request(handler, 'POST', { action: 'candidate.accept', id: candidateId })
  check(accepted.status === 200 && accepted.body.candidates.length === 0
    && accepted.body.memories.some(memory => memory.title === 'Maybe source' && memory.source.type === 'candidate'),
  'candidate acceptance saves a provenance-bearing memory')

  // The auto-saved activity can be undone; a manual memory is excluded.
  const autoActivity = afterAuto.body.activity.find(entry => entry.type === 'auto-saved' && entry.title === 'Response style')
  const undone = await request(handler, 'POST', { action: 'activity.undo', id: autoActivity.id })
  check(undone.status === 200 && !undone.body.memories.some(memory => memory.id === autoMemory.id),
    'undo removes a still-unedited auto-saved memory')
  check(undone.body.activity.find(entry => entry.id === autoActivity.id)?.undone === true,
    'undo is recorded on the activity entry')

  const settingsUpdate = await request(handler, 'POST', {
    action: 'settings.update', settings: { autoExtract: false, referenceChatHistory: false },
  })
  check(settingsUpdate.status === 200 && settingsUpdate.body.settings.autoExtract === false,
    'memory settings update is persisted')
  const badSettings = await request(handler, 'POST', {
    action: 'settings.update', settings: { injectBudgetChars: 1 },
  })
  check(badSettings.status === 400 && badSettings.body.code === 'invalid-settings', 'invalid settings are rejected')

  services.cleanup()
} catch (error) {
  check(false, `host test threw: ${error?.stack ?? error}`)
} finally {
  if (warnings.length > 0) console.error(`DEBUG warnings:\n${warnings.join('\n')}`)
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — project-memory route, project mapping, auto-save, candidate, context and undo checks passed')
