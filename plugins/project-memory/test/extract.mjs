/**
 * Extraction prompt, parsing, evidence and auto-save policy checks.
 * Run: node plugins/project-memory/test/extract.mjs
 */
import {
  buildExtractionPrompt, contentHash, detectExplicitMemorySignal, isAutoSaveEligible,
  isSensitiveText, parseExtractionJson, validateCandidates,
} from '../extract.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const messages = [
  { seq: 10, role: 'user', text: '这个项目以后默认用中文回答，记住这一点。' },
  { seq: 11, role: 'assistant', text: '好的。' },
  { seq: 12, role: 'user', text: '我们已经决定采用 PostgreSQL，不使用 SQLite。' },
]

check(detectExplicitMemorySignal('记住，以后默认用中文') === true, 'Chinese remember signals are detected')
check(detectExplicitMemorySignal('from now on, always use this convention') === true, 'English memory signals are detected')
check(detectExplicitMemorySignal('今天的测试结果怎么样') === false, 'ordinary questions are not explicit signals')
check(isSensitiveText('api_key: sk-abcdefghijklmnop') === true, 'credential-like values are detected')
check(isSensitiveText('项目用中文回答') === false, 'ordinary preferences are not sensitive')

const prompt = buildExtractionPrompt({
  projectName: '论文', memoryMode: 'project-only', instructions: '只引用全文',
  messages, existingMemories: [{ id: 'mem_old', kind: 'preference', title: '语言', content: '中文' }],
  allowGlobal: false,
})
check(prompt.includes('[user seq=10]') && prompt.includes('[assistant seq=11]'), 'prompt labels message seqs')
check(prompt.includes('只引用全文') && prompt.includes('mem_old'), 'prompt includes instructions and existing memory summaries')

const parsed = parseExtractionJson('```json\n{"memories":[{"kind":"preference","content":"中文"}]}\n```')
check(parsed.ok === true && parsed.memories.length === 1, 'fenced JSON extraction parses')
check(parseExtractionJson('not json').ok === false, 'invalid JSON is rejected')
check(parseExtractionJson('{"memories":"bad"}').ok === false, 'non-array memories are rejected')

const candidateInputs = [
  {
    action: 'add', scope: 'project', kind: 'preference', title: '回答语言',
    content: '以后默认用中文回答。', confidence: 'high', reason: '用户明确提出',
    evidence: [{ seq: 10, quote: '以后默认用中文回答' }],
  },
  {
    action: 'add', scope: 'project', kind: 'fact', title: '不存在的引用',
    content: '编造的内容', confidence: 'high', reason: '无',
    evidence: [{ seq: 10, quote: '这句话不在原文里' }],
  },
  {
    action: 'add', scope: 'global', kind: 'preference', title: '全局偏好',
    content: '项目专用模式禁止全局', confidence: 'high', reason: '测试',
    evidence: [{ seq: 10, quote: '记住这一点' }],
  },
  {
    action: 'add', scope: 'project', kind: 'fact', title: '密钥',
    content: 'password: secret12345', confidence: 'high', reason: '敏感',
    evidence: [{ seq: 10, quote: '记住这一点' }],
  },
  {
    action: 'update', scope: 'project', kind: 'decision', title: '数据库',
    content: '决定采用 PostgreSQL。', confidence: 'high', reason: '用户决定',
    evidence: [{ seq: 12, quote: '决定采用 PostgreSQL' }], targetMemoryId: 'missing_target',
  },
  {
    action: 'add', scope: 'project', kind: 'decision', title: '助手推断',
    content: '助手说的决定', confidence: 'high', reason: '仅助手',
    evidence: [{ seq: 11, quote: '好的' }],
  },
  {
    action: 'noop', scope: 'project', kind: 'fact', title: '无操作',
    content: '不应保存', confidence: 'high', reason: '无需更新',
    evidence: [{ seq: 10, quote: '记住这一点' }],
  },
]
const candidates = validateCandidates(candidateInputs, {
  messages, memoryMode: 'project-only', existingMemories: [], allowGlobal: false,
  projectId: 'workspaceA', sessionId: 'session1',
})
check(candidates.length === 3, `validated candidates keep only verified safe entries (got ${candidates.length})`)
const language = candidates.find(item => item.title === '回答语言')
check(language?.evidence[0]?.role === 'user' && language.evidence[0].seq === 10, 'evidence seq is verified and role derived')
check(candidates.find(item => item.title === '数据库')?.action === 'add', 'unknown update target degrades to add')
check(!candidates.some(item => item.title === '全局偏好'), 'project-only rejects global candidates')
check(!candidates.some(item => item.title === '密钥'), 'sensitive candidates are dropped')
check(!candidates.some(item => item.title === '不存在的引用'), 'fabricated evidence is dropped')
check(!candidates.some(item => item.title === '无操作'), 'noop model actions never become memories')
const assistantOnly = candidates.find(item => item.title === '助手推断')
check(assistantOnly !== undefined && assistantOnly.evidence[0].role === 'assistant', 'assistant-only evidence is retained as a candidate')

const candidate = { ...language, projectId: 'workspaceA' }
const settings = {
  memoryEnabled: true, autoExtract: true, autoSaveProject: true,
}
check(isAutoSaveEligible(candidate, { settings, project: { memoryMode: 'project-only' } }) === true,
  'high-confidence project candidate with user evidence is auto-save eligible')
check(isAutoSaveEligible(candidate, { settings: { ...settings, autoSaveProject: false }, project: { memoryMode: 'project-only' } }) === false,
  'auto-save disabled blocks automatic save')
check(isAutoSaveEligible({ ...candidate, confidence: 'medium' }, { settings, project: { memoryMode: 'project-only' } }) === false,
  'medium confidence is not auto-saved')
check(isAutoSaveEligible({ ...candidate, evidence: [{ role: 'assistant', seq: 11, quote: '好的' }] },
  { settings, project: { memoryMode: 'project-only' } }) === false, 'assistant-only evidence is not auto-saved')
check(isAutoSaveEligible(candidate, { settings, project: { memoryMode: 'project-only' }, duplicate: true }) === false,
  'duplicate candidates are not auto-saved')
check(contentHash('preference', '回答语言', '以后默认用中文回答。') === contentHash('preference', '回答语言', '以后默认用中文回答。'),
  'content hash is deterministic')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — extraction prompts, evidence validation, sensitive filtering and auto-save policy passed')
