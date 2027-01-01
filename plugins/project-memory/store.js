/**
 * Local Project + Memory store. One JSON document contains project settings,
 * saved memories, candidates, activity and token usage. Indexes are separate
 * rebuildable caches handled by indexer.js.
 */
import { readJsonFile, StoreError, storeError, STORE_STATUS, updateJsonFile } from '../../shared/file-store.js'

export const STORE_VERSION = 1
export const MAX_MEMORY_TITLE = 120
export const MAX_MEMORY_CONTENT = 4000
export const MAX_DESCRIPTION = 1000
export const MAX_INSTRUCTIONS = 4000
export const MAX_MEMORIES = 1000
export const MAX_CANDIDATES = 100
export const MAX_ACTIVITY = 300
export const MAX_SUPPRESSIONS = 500
export const MEMORY_KINDS = Object.freeze(['fact', 'decision', 'constraint', 'preference', 'open_question'])
export const MEMORY_STATUSES = Object.freeze(['active', 'paused', 'archived', 'superseded', 'expired'])
export const MEMORY_SCOPES = Object.freeze(['project', 'global'])
export const MEMORY_MODES = Object.freeze(['default', 'project-only'])

export const DEFAULT_SETTINGS = Object.freeze({
  memoryEnabled: true,
  autoExtract: true,
  autoSaveProject: true,
  referenceSavedMemories: true,
  referenceChatHistory: true,
  autoIndex: true,
  injectBudgetChars: 4000,
  extractionEveryTurns: 4,
  maxExtractionCallsPerHour: 12,
})

const BOOLEAN_SETTINGS = [
  'memoryEnabled', 'autoExtract', 'autoSaveProject', 'referenceSavedMemories',
  'referenceChatHistory', 'autoIndex',
]

function corrupt(message) {
  return storeError(STORE_STATUS.corrupt, 'store-corrupt', `项目与记忆存储损坏：${message}`)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nowMs(value, fallback = Date.now()) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback
}

function textOf(value, max, field, allowEmpty = true) {
  if (value === undefined || value === null) {
    if (!allowEmpty) throw corrupt(`${field} 缺失`)
    return ''
  }
  if (typeof value !== 'string') throw corrupt(`${field} 必须是字符串`)
  const text = value.replace(/\r\n?/gu, '\n').trim()
  if (!allowEmpty && text === '') throw corrupt(`${field} 不能为空`)
  if (text.length > max) throw corrupt(`${field} 超过 ${max} 字符`)
  return text
}

function normalizeUsage(value) {
  const source = isObject(value) ? value : {}
  const count = key => {
    const number = Number(source[key])
    return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0
  }
  return {
    extractionCalls: count('extractionCalls'),
    inputTokens: count('inputTokens'),
    outputTokens: count('outputTokens'),
    failedCalls: count('failedCalls'),
    lastExtractionAt: source.lastExtractionAt === null || source.lastExtractionAt === undefined
      ? null
      : nowMs(source.lastExtractionAt),
  }
}

export function normalizeSettings(value) {
  if (value !== undefined && !isObject(value)) throw corrupt('settings 必须是对象')
  const source = value ?? {}
  const settings = { ...DEFAULT_SETTINGS }
  for (const key of BOOLEAN_SETTINGS) {
    if (source[key] !== undefined) {
      if (typeof source[key] !== 'boolean') throw corrupt(`settings.${key} 必须是布尔值`)
      settings[key] = source[key]
    }
  }
  for (const [key, min, max] of [
    ['injectBudgetChars', 500, 12000],
    ['extractionEveryTurns', 1, 20],
    ['maxExtractionCallsPerHour', 1, 120],
  ]) {
    if (source[key] !== undefined) {
      const number = Number(source[key])
      if (!Number.isInteger(number) || number < min || number > max) throw corrupt(`settings.${key} 超出范围`)
      settings[key] = number
    }
  }
  return settings
}

function normalizeProject(workspaceId, value) {
  if (!isObject(value)) throw corrupt(`projects.${workspaceId} 必须是对象`)
  const created = nowMs(value.createdAt)
  const project = {
    workspaceId,
    description: textOf(value.description, MAX_DESCRIPTION, `projects.${workspaceId}.description`),
    instructions: textOf(value.instructions, MAX_INSTRUCTIONS, `projects.${workspaceId}.instructions`),
    memoryMode: value.memoryMode === undefined ? 'default' : value.memoryMode,
    createdAt: created,
    updatedAt: nowMs(value.updatedAt, created),
    usage: normalizeUsage(value.usage),
  }
  if (!MEMORY_MODES.includes(project.memoryMode)) throw corrupt(`projects.${workspaceId}.memoryMode 无效`)
  return project
}

function normalizeEvidence(value) {
  if (!isObject(value)) throw corrupt('candidate evidence 必须是对象')
  const seq = Number(value.seq)
  if (!Number.isSafeInteger(seq) || seq < 0) throw corrupt('candidate evidence.seq 无效')
  const quote = textOf(value.quote, 2000, 'candidate evidence.quote', false)
  const role = value.role === 'assistant' ? 'assistant' : 'user'
  return { role, seq, quote }
}

function normalizeMemory(value, index) {
  if (!isObject(value)) throw corrupt(`memories[${index}] 必须是对象`)
  const id = textOf(value.id, 100, `memories[${index}].id`, false)
  const scope = value.scope ?? 'project'
  if (!MEMORY_SCOPES.includes(scope)) throw corrupt(`memories[${index}].scope 无效`)
  const projectId = scope === 'project'
    ? textOf(value.projectId, 160, `memories[${index}].projectId`, false)
    : null
  const kind = value.kind
  if (!MEMORY_KINDS.includes(kind)) throw corrupt(`memories[${index}].kind 无效`)
  const status = value.status ?? 'active'
  if (!MEMORY_STATUSES.includes(status)) throw corrupt(`memories[${index}].status 无效`)
  const created = nowMs(value.createdAt)
  const source = isObject(value.source) ? value.source : {}
  const memory = {
    id,
    scope,
    projectId,
    kind,
    title: textOf(value.title, MAX_MEMORY_TITLE, `memories[${index}].title`),
    content: textOf(value.content, MAX_MEMORY_CONTENT, `memories[${index}].content`, false),
    pinned: value.pinned === true,
    tags: Array.isArray(value.tags)
      ? value.tags.filter(tag => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean).slice(0, 12)
      : [],
    status,
    origin: value.origin === 'auto' ? 'auto' : 'manual',
    source: {
      type: ['manual', 'auto', 'candidate', 'import'].includes(source.type) ? source.type : 'manual',
      ...(typeof source.sessionId === 'string' ? { sessionId: source.sessionId } : {}),
      ...(Number.isSafeInteger(Number(source.seq)) ? { seq: Number(source.seq) } : {}),
      ...(typeof source.quote === 'string' ? { quote: source.quote.slice(0, 2000) } : {}),
    },
    editedByUser: value.editedByUser === true,
    createdAt: created,
    updatedAt: nowMs(value.updatedAt, created),
    supersededBy: typeof value.supersededBy === 'string' ? value.supersededBy : null,
    expiresAt: value.expiresAt === null || value.expiresAt === undefined ? null : nowMs(value.expiresAt),
    doNotMention: value.doNotMention === true,
  }
  if (memory.title === '' && memory.content !== '') memory.title = memory.content.slice(0, 60)
  return memory
}

function normalizeCandidate(value, index) {
  if (!isObject(value)) throw corrupt(`candidates[${index}] 必须是对象`)
  const id = textOf(value.id, 100, `candidates[${index}].id`, false)
  const scope = value.scope ?? 'project'
  if (!MEMORY_SCOPES.includes(scope)) throw corrupt(`candidates[${index}].scope 无效`)
  const projectId = textOf(value.projectId, 160, `candidates[${index}].projectId`, false)
  const kind = value.kind
  if (!MEMORY_KINDS.includes(kind)) throw corrupt(`candidates[${index}].kind 无效`)
  if (!Array.isArray(value.evidence) || value.evidence.length === 0) throw corrupt(`candidates[${index}].evidence 缺失`)
  const action = value.action === 'update' ? 'update' : 'add'
  return {
    id,
    projectId,
    scope,
    kind,
    title: textOf(value.title, MAX_MEMORY_TITLE, `candidates[${index}].title`),
    content: textOf(value.content, MAX_MEMORY_CONTENT, `candidates[${index}].content`, false),
    confidence: ['high', 'medium', 'low'].includes(value.confidence) ? value.confidence : 'medium',
    reason: textOf(value.reason, 1000, `candidates[${index}].reason`),
    action,
    targetMemoryId: typeof value.targetMemoryId === 'string' ? value.targetMemoryId : null,
    evidence: value.evidence.slice(0, 8).map(normalizeEvidence),
    sourceSessionId: typeof value.sourceSessionId === 'string' ? value.sourceSessionId : null,
    origin: 'auto',
    status: 'pending',
    createdAt: nowMs(value.createdAt),
  }
}

function normalizeActivity(value, index) {
  if (!isObject(value)) throw corrupt(`activity[${index}] 必须是对象`)
  const id = textOf(value.id, 100, `activity[${index}].id`, false)
  const type = textOf(value.type, 80, `activity[${index}].type`, false)
  return {
    id,
    at: nowMs(value.at),
    type,
    workspaceId: typeof value.workspaceId === 'string' ? value.workspaceId : null,
    memoryId: typeof value.memoryId === 'string' ? value.memoryId : null,
    candidateId: typeof value.candidateId === 'string' ? value.candidateId : null,
    title: textOf(value.title, MAX_MEMORY_TITLE, `activity[${index}].title`),
    summary: textOf(value.summary, 1000, `activity[${index}].summary`),
    undone: value.undone === true,
  }
}

function normalizeSuppression(value, index) {
  if (!isObject(value)) throw corrupt(`suppressions[${index}] 必须是对象`)
  const id = textOf(value.id, 100, `suppressions[${index}].id`, false)
  const projectId = textOf(value.projectId, 160, `suppressions[${index}].projectId`, false)
  const contentHash = textOf(value.contentHash, 128, `suppressions[${index}].contentHash`, false)
  return { id, projectId, kind: typeof value.kind === 'string' ? value.kind : null, contentHash, createdAt: nowMs(value.createdAt) }
}

export function defaultState() {
  return {
    version: STORE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    projects: {},
    memories: [],
    candidates: [],
    activity: [],
    suppressions: [],
    usage: normalizeUsage(),
  }
}

export function parseState(value) {
  if (value === undefined) return defaultState()
  if (!isObject(value)) throw corrupt('根节点必须是对象')
  if (value.version !== STORE_VERSION) throw corrupt(`不支持的版本 ${String(value.version)}`)
  const projects = {}
  if (value.projects !== undefined) {
    if (!isObject(value.projects)) throw corrupt('projects 必须是对象')
    for (const [workspaceId, project] of Object.entries(value.projects)) {
      if (typeof workspaceId !== 'string' || workspaceId === '') throw corrupt('project workspaceId 无效')
      projects[workspaceId] = normalizeProject(workspaceId, project)
    }
  }
  const readArray = (name, normalizer, max) => {
    const raw = value[name] ?? []
    if (!Array.isArray(raw)) throw corrupt(`${name} 必须是数组`)
    if (raw.length > max) throw corrupt(`${name} 超过 ${max} 条`)
    return raw.map(normalizer)
  }
  return {
    version: STORE_VERSION,
    settings: normalizeSettings(value.settings),
    projects,
    memories: readArray('memories', normalizeMemory, MAX_MEMORIES),
    candidates: readArray('candidates', normalizeCandidate, MAX_CANDIDATES),
    activity: readArray('activity', normalizeActivity, MAX_ACTIVITY),
    suppressions: readArray('suppressions', normalizeSuppression, MAX_SUPPRESSIONS),
    usage: normalizeUsage(value.usage),
  }
}

export function createProjectMemoryStore({ file, lockOptions = {}, hooks } = {}) {
  if (typeof file !== 'string' || file === '') throw new TypeError('file is required')
  let state = defaultState()
  let loaded = false
  let healthy = false

  async function refresh() {
    try {
      const { value } = await readJsonFile(file, { validate: parseState })
      state = value === undefined ? defaultState() : parseState(value)
      loaded = true
      healthy = true
      return state
    } catch (error) {
      healthy = false
      throw error
    }
  }

  async function mutate(mutator) {
    try {
      const result = await updateJsonFile(file, tx => {
        const current = tx.value === undefined ? defaultState() : parseState(tx.value)
        const next = mutator(current)
        return parseState(next ?? current)
      }, {
        validate: parseState,
        lock: lockOptions,
        ...(hooks === undefined ? {} : { hooks }),
      })
      state = parseState(result.value)
      loaded = true
      healthy = true
      return state
    } catch (error) {
      // Business validation and conflicts reject the mutation but leave the
      // on-disk document intact. Only actual store failures should stop
      // context injection until the next refresh.
      if (error instanceof StoreError) healthy = false
      throw error
    }
  }

  return {
    file,
    refresh,
    mutate,
    snapshot() {
      return healthy && loaded ? state : null
    },
    state() {
      return state
    },
  }
}
