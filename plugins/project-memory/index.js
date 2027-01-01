/**
 * Host half of Project + Memory.
 *
 * Projects are derived from DSH workspaces. The Host stores owner-local
 * project settings, saved memories, extraction candidates and audit activity;
 * it indexes workspace text for bounded context retrieval, injects a
 * per-session project section, and runs bounded post-turn memory extraction
 * through the DSH LLM service.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import {
  readJsonBody, registerSecureRoute, sendFailure, sendJson, sendRequestBodyFailure,
  STATUS_BY_CODE,
} from '../../shared/http.js'
import { StoreError } from '../../shared/file-store.js'
import { isDirectUserMessage } from '../../shared/llm.js'
import {
  createProjectMemoryStore, normalizeSettings,
  MAX_ACTIVITY, MAX_CANDIDATES, MAX_INSTRUCTIONS, MAX_MEMORIES, MAX_MEMORY_CONTENT,
  MAX_MEMORY_TITLE, MEMORY_KINDS, MEMORY_MODES, MEMORY_STATUSES,
} from './store.js'
import { createProjectIndexer, scoreText, termsOf } from './indexer.js'
import {
  buildExtractionPrompt, contentHash, contentText, detectExplicitMemorySignal,
  EXTRACTION_SYSTEM_PROMPT, isAutoSaveEligible, isSensitiveText, MAX_EXTRACT_OUTPUT_TOKENS,
  parseExtractionJson, validateCandidates,
} from './extract.js'
import { renderProjectContext, SECTION_NAME, SECTION_ORDER } from './prompt.js'

export const inject = ['webServer', 'systemPrompt', 'llm', 'workspaceRegistry', 'sessionQuery', 'agentDefaultModel']
export const ROUTE_PATH = '/project-memory/api'
export const STORE_FILE_NAME = 'project-memory.json'
export const INDEX_DIR_NAME = 'project-memory-index'
const BODY_LIMIT = 512 * 1024
const MAX_EXTRACT_MEMORIES = 8
const MAX_HISTORY_SNIPPETS = 3
const MAX_INDEX_SNIPPETS = 3

function badRequest(code, message) {
  const error = new Error(message)
  error.code = code
  error.status = STATUS_BY_CODE.badRequest
  error.publicMessage = message
  return error
}

function notFound(code, message) {
  const error = new Error(message)
  error.code = code
  error.status = STATUS_BY_CODE.notFound
  error.publicMessage = message
  return error
}

function conflict(code, message) {
  const error = new Error(message)
  error.code = code
  error.status = STATUS_BY_CODE.conflict
  error.publicMessage = message
  return error
}

function newId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/gu, '').slice(0, 16)}`
}

function dataDirectory() {
  return join(dshHome(), 'ck-plugin-suite')
}

function textField(value, max, code, label, allowEmpty = true) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw badRequest(code, `${label}必须是字符串。`)
  const text = value.replace(/\r\n?/gu, '\n').trim()
  if (!allowEmpty && text === '') throw badRequest(code, `${label}不能为空。`)
  if (text.length > max) throw badRequest(code, `${label}超过 ${max} 字符。`)
  return text
}

function cleanTags(value) {
  if (!Array.isArray(value)) return []
  return value.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean).slice(0, 12)
}

export function isEligibleHeader(header) {
  if (!header || typeof header !== 'object') return false
  if (header.origin === 'subagent' || header.origin === 'side') return false
  if (Number.isInteger(header.delegationDepth) && header.delegationDepth > 0) return false
  return true
}

function ensureProjectRecord(state, workspaceId, now = Date.now()) {
  if (!workspaceId) return null
  if (state.projects[workspaceId] === undefined) {
    state.projects[workspaceId] = {
      workspaceId,
      description: '',
      instructions: '',
      memoryMode: 'default',
      createdAt: now,
      updatedAt: now,
      usage: { extractionCalls: 0, inputTokens: 0, outputTokens: 0, failedCalls: 0, lastExtractionAt: null },
    }
  }
  return state.projects[workspaceId]
}

function workspacesOf(registry) {
  try {
    const list = registry?.list?.()
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function workspacePath(registry, workspace) {
  try {
    return registry.environments.mainDirectory(workspace.defaultEnvironmentId)
  } catch {
    return ''
  }
}

function resolveWorkspaceForSession(registry, sessionId) {
  try {
    return registry?.resolveBySession?.(sessionId) ?? undefined
  } catch {
    return undefined
  }
}

function addActivity(state, fields, now = Date.now()) {
  state.activity.push({
    id: newId('act'),
    at: now,
    type: fields.type,
    workspaceId: fields.workspaceId ?? null,
    memoryId: fields.memoryId ?? null,
    candidateId: fields.candidateId ?? null,
    title: fields.title ?? '',
    summary: fields.summary ?? '',
    undone: false,
  })
  while (state.activity.length > MAX_ACTIVITY) state.activity.shift()
}

function cleanStaleNow(now) {
  return Number.isFinite(now) && now > 0 ? now : Date.now()
}

function memoryFromInput(body, state, now, { origin = 'manual', source = { type: 'manual' }, projectId } = {}) {
  const scope = body.scope === 'global' ? 'global' : 'project'
  const targetProjectId = scope === 'project' ? (projectId ?? body.projectId) : null
  if (scope === 'global' && typeof projectId === 'string'
    && state.projects[projectId]?.memoryMode === 'project-only') {
    throw conflict('project-only', '此项目处于仅项目记忆模式，不能保存全局记忆。')
  }
  if (scope === 'project' && (typeof targetProjectId !== 'string' || targetProjectId === '')) {
    throw badRequest('project-required', '项目记忆需要项目 ID。')
  }
  if (scope === 'project' && state.projects[targetProjectId] === undefined) {
    throw notFound('unknown-project', '这个项目不存在。')
  }
  const kind = body.kind
  if (!MEMORY_KINDS.includes(kind)) throw badRequest('invalid-kind', '记忆类型无效。')
  const content = textField(body.content, MAX_MEMORY_CONTENT, 'invalid-content', '记忆正文', false)
  const title = textField(body.title, MAX_MEMORY_TITLE, 'invalid-title', '记忆标题') || content.slice(0, 60)
  if (isSensitiveText(`${title}\n${content}`)) {
    throw badRequest('sensitive-content', '记忆内容包含疑似密码、令牌或密钥，已拒绝保存。')
  }
  if (state.memories.length >= MAX_MEMORIES) throw conflict('memory-limit', '已保存记忆达到上限，请先清理旧记忆。')
  return {
    id: newId('mem'),
    scope,
    projectId: targetProjectId,
    kind,
    title,
    content,
    pinned: body.pinned === true,
    tags: cleanTags(body.tags),
    status: 'active',
    origin,
    source: {
      type: source.type,
      ...(typeof source.sessionId === 'string' ? { sessionId: source.sessionId } : {}),
      ...(Number.isSafeInteger(Number(source.seq)) ? { seq: Number(source.seq) } : {}),
      ...(typeof source.quote === 'string' ? { quote: source.quote.slice(0, 2000) } : {}),
    },
    editedByUser: false,
    createdAt: now,
    updatedAt: now,
    supersededBy: null,
    expiresAt: body.expiresAt === null || body.expiresAt === undefined ? null : cleanStaleNow(Number(body.expiresAt)),
    doNotMention: false,
  }
}

function projectUpdateFields(body, current) {
  const next = { ...current }
  if (body.description !== undefined) {
    next.description = textField(body.description, 1000, 'invalid-description', '项目说明')
  }
  if (body.instructions !== undefined) {
    next.instructions = textField(body.instructions, MAX_INSTRUCTIONS, 'invalid-instructions', '项目指令')
  }
  if (body.memoryMode !== undefined) {
    if (!MEMORY_MODES.includes(body.memoryMode)) throw badRequest('invalid-memory-mode', '记忆模式无效。')
    next.memoryMode = body.memoryMode
  }
  next.updatedAt = Date.now()
  return next
}

export function createProjectMemoryHandler({ store, indexer, workspaceRegistry, now = Date.now }) {
  async function snapshot() {
    const workspaces = workspacesOf(workspaceRegistry)
    let state = await store.refresh()
    const missing = workspaces.filter(workspace => state.projects[workspace.id] === undefined)
    if (missing.length > 0) {
      state = await store.mutate(next => {
        for (const workspace of missing) ensureProjectRecord(next, workspace.id)
        return next
      })
    }
    await Promise.all(workspaces.map(workspace => indexer.load(workspace.id).catch(() => null)))
    const projects = workspaces.map(workspace => {
      const project = state.projects[workspace.id] ?? ensureProjectRecord(state, workspace.id)
      const path = workspacePath(workspaceRegistry, workspace)
      const projectMemories = state.memories.filter(memory => memory.scope === 'project' && memory.projectId === workspace.id)
      const candidates = state.candidates.filter(candidate => candidate.projectId === workspace.id)
      return {
        workspaceId: workspace.id,
        title: workspace.title || path || workspace.id,
        path,
        description: project.description,
        instructions: project.instructions,
        memoryMode: project.memoryMode,
        updatedAt: project.updatedAt,
        usage: project.usage,
        sessionCount: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.length : 0,
        index: indexer.summary(workspace.id),
        counts: {
          activeMemories: projectMemories.filter(memory => memory.status === 'active' && !memory.doNotMention).length,
          autoSaved: projectMemories.filter(memory => memory.origin === 'auto').length,
          pendingCandidates: candidates.filter(candidate => candidate.status === 'pending'
            && (candidate.scope !== 'global' || project.memoryMode !== 'project-only')).length,
        },
      }
    })
    return {
      ok: true,
      path: store.file,
      settings: state.settings,
      projects,
      memories: state.memories,
      candidates: state.candidates.filter(candidate => candidate.status === 'pending'),
      activity: state.activity.slice().reverse(),
      usage: state.usage,
    }
  }

  async function update(action, body) {
    if (action === 'index.refresh') {
      const workspace = workspacesOf(workspaceRegistry).find(item => item.id === body.workspaceId)
      if (!workspace) throw notFound('unknown-project', '这个项目不存在。')
      const root = workspacePath(workspaceRegistry, workspace)
      if (root === '') throw badRequest('workspace-path-unavailable', '无法读取该工作区路径。')
      await indexer.refresh(workspace.id, root)
      return null
    }
    return store.mutate(state => {
      const at = cleanStaleNow(now())
      if (action === 'project.update') {
        const project = ensureProjectRecord(state, body.workspaceId, at)
        if (!project) throw badRequest('workspace-required', '缺少项目工作区。')
        state.projects[body.workspaceId] = projectUpdateFields(body, project)
        return state
      }
      if (action === 'settings.update') {
        if (!body.settings || typeof body.settings !== 'object' || Array.isArray(body.settings)) {
          throw badRequest('invalid-settings', '设置必须是对象。')
        }
        try {
          state.settings = normalizeSettings({ ...state.settings, ...body.settings })
        } catch (error) {
          throw badRequest('invalid-settings', error?.publicMessage ?? error?.message ?? '设置无效。')
        }
        return state
      }
      if (action === 'memory.save') {
        const memory = memoryFromInput(body, state, at, { projectId: body.workspaceId })
        state.memories.push(memory)
        addActivity(state, {
          type: 'manual-saved', workspaceId: memory.scope === 'project' ? memory.projectId : (body.workspaceId ?? null),
          memoryId: memory.id, title: memory.title, summary: memory.content.slice(0, 200),
        }, at)
        return state
      }
      if (action === 'memory.update') {
        const memory = state.memories.find(item => item.id === body.id)
        if (!memory) throw notFound('unknown-memory', '这条记忆已不存在。')
        const next = { ...memory }
        let edited = false
        if (body.title !== undefined) {
          next.title = textField(body.title, MAX_MEMORY_TITLE, 'invalid-title', '记忆标题')
          edited = true
        }
        if (body.content !== undefined) {
          next.content = textField(body.content, MAX_MEMORY_CONTENT, 'invalid-content', '记忆正文', false)
          edited = true
        }
        if (body.kind !== undefined) {
          if (!MEMORY_KINDS.includes(body.kind)) throw badRequest('invalid-kind', '记忆类型无效。')
          next.kind = body.kind
          edited = true
        }
        if (edited && isSensitiveText(`${next.title}\n${next.content}`)) {
          throw badRequest('sensitive-content', '记忆内容包含疑似密码、令牌或密钥，已拒绝保存。')
        }
        if (edited) {
          if (next.title === '') next.title = next.content.slice(0, 60)
          next.editedByUser = true
          next.updatedAt = at
        }
        if (body.pinned !== undefined) next.pinned = body.pinned === true
        if (body.tags !== undefined) next.tags = cleanTags(body.tags)
        if (body.status !== undefined) {
          if (!MEMORY_STATUSES.includes(body.status)) throw badRequest('invalid-status', '记忆状态无效。')
          next.status = body.status
          next.updatedAt = at
        }
        if (body.doNotMention !== undefined) {
          next.doNotMention = body.doNotMention === true
          next.updatedAt = at
        }
        if (body.expiresAt !== undefined) {
          next.expiresAt = body.expiresAt === null ? null : cleanStaleNow(Number(body.expiresAt))
          next.updatedAt = at
        }
        const index = state.memories.findIndex(item => item.id === memory.id)
        state.memories[index] = next
        addActivity(state, {
          type: 'memory-updated', workspaceId: next.scope === 'project' ? next.projectId : (body.workspaceId ?? null),
          memoryId: next.id, title: next.title, summary: edited ? '用户编辑了这条记忆' : '更新了记忆属性',
        }, at)
        return state
      }
      if (action === 'memory.pause') {
        const memory = state.memories.find(item => item.id === body.id)
        if (!memory) throw notFound('unknown-memory', '这条记忆已不存在。')
        memory.status = 'paused'
        memory.updatedAt = at
        addActivity(state, { type: 'memory-paused', workspaceId: memory.scope === 'project' ? memory.projectId : null,
          memoryId: memory.id, title: memory.title, summary: '记忆已停用' }, at)
        return state
      }
      if (action === 'memory.suppress') {
        const memory = state.memories.find(item => item.id === body.id)
        if (!memory) throw notFound('unknown-memory', '这条记忆已不存在。')
        memory.status = 'paused'
        memory.doNotMention = true
        memory.updatedAt = at
        addActivity(state, { type: 'memory-suppressed', workspaceId: memory.scope === 'project' ? memory.projectId : null,
          memoryId: memory.id, title: memory.title, summary: '以后不再提及或注入这条记忆' }, at)
        return state
      }
      if (action === 'memory.resume') {
        const memory = state.memories.find(item => item.id === body.id)
        if (!memory) throw notFound('unknown-memory', '这条记忆已不存在。')
        memory.status = 'active'
        memory.doNotMention = false
        memory.updatedAt = at
        addActivity(state, { type: 'memory-resumed', workspaceId: memory.scope === 'project' ? memory.projectId : null,
          memoryId: memory.id, title: memory.title, summary: '记忆已恢复使用' }, at)
        return state
      }
      if (action === 'memory.delete') {
        const indexOfMemory = state.memories.findIndex(item => item.id === body.id)
        if (indexOfMemory < 0) throw notFound('unknown-memory', '这条记忆已不存在。')
        const [memory] = state.memories.splice(indexOfMemory, 1)
        addActivity(state, { type: 'memory-deleted', workspaceId: memory.scope === 'project' ? memory.projectId : null,
          memoryId: memory.id, title: memory.title, summary: '记忆已删除' }, at)
        return state
      }
      if (action === 'candidate.accept') {
        const indexOfCandidate = state.candidates.findIndex(item => item.id === body.id)
        if (indexOfCandidate < 0) throw notFound('unknown-candidate', '这条候选记忆已不存在。')
        const candidate = state.candidates[indexOfCandidate]
        const project = ensureProjectRecord(state, candidate.projectId, at)
        if (candidate.scope === 'global' && project?.memoryMode === 'project-only') {
          throw conflict('project-only', '此项目处于仅项目记忆模式，不能保存全局记忆。')
        }
        const firstUser = candidate.evidence.find(item => item.role === 'user') ?? candidate.evidence[0]
        const memory = memoryFromInput({
          scope: candidate.scope,
          projectId: candidate.projectId,
          kind: candidate.kind,
          title: candidate.title,
          content: candidate.content,
          pinned: body.pinned === true,
        }, state, at, {
          origin: 'auto',
          source: {
            type: 'candidate', sessionId: firstUser?.sessionId ?? candidate.sourceSessionId,
            seq: firstUser?.seq, quote: firstUser?.quote,
          },
        })
        if (candidate.action === 'update' && typeof candidate.targetMemoryId === 'string') {
          const target = state.memories.find(item => item.id === candidate.targetMemoryId)
          if (target) {
            target.status = 'superseded'
            target.supersededBy = memory.id
            target.updatedAt = at
          }
        }
        state.memories.push(memory)
        state.candidates.splice(indexOfCandidate, 1)
        addActivity(state, { type: 'candidate-saved', workspaceId: memory.scope === 'project' ? memory.projectId : null,
          memoryId: memory.id, candidateId: candidate.id, title: memory.title, summary: '用户确认了候选记忆' }, at)
        return state
      }
      if (action === 'candidate.reject') {
        const indexOfCandidate = state.candidates.findIndex(item => item.id === body.id)
        if (indexOfCandidate < 0) throw notFound('unknown-candidate', '这条候选记忆已不存在。')
        const [candidate] = state.candidates.splice(indexOfCandidate, 1)
        if (body.suppress === true) {
          state.suppressions.push({
            id: newId('sup'), projectId: candidate.projectId, kind: candidate.kind,
            contentHash: contentHash(candidate.kind, candidate.title, candidate.content), createdAt: at,
          })
          while (state.suppressions.length > 500) state.suppressions.shift()
        }
        addActivity(state, { type: 'candidate-rejected', workspaceId: candidate.projectId, candidateId: candidate.id,
          title: candidate.title, summary: body.suppress === true ? '忽略且以后不再建议同类内容' : '忽略本次候选' }, at)
        return state
      }
      if (action === 'activity.undo') {
        const entry = state.activity.find(item => item.id === body.id)
        if (!entry) throw notFound('unknown-activity', '这条活动不存在。')
        if (entry.type !== 'auto-saved' || entry.undone === true) {
          throw conflict('undo-unavailable', '只有尚未撤销的自动保存可以撤销。')
        }
        const indexOfMemory = state.memories.findIndex(item => item.id === entry.memoryId)
        if (indexOfMemory < 0) throw conflict('undo-unavailable', '这条记忆已被删除或清理。')
        const memory = state.memories[indexOfMemory]
        if (memory.editedByUser === true) throw conflict('undo-edited', '这条记忆已被编辑，不能再自动撤销。')
        state.memories.splice(indexOfMemory, 1)
        entry.undone = true
        addActivity(state, { type: 'auto-undone', workspaceId: entry.workspaceId, memoryId: memory.id,
          title: memory.title, summary: '自动保存已撤销' }, at)
        return state
      }
      throw badRequest('bad-action', '不支持这个操作。')
    }).then(next => {
      // Keep the snapshot usable immediately even when the caller only waits on
      // a mutation and does not re-fetch.
      return { state: next }
    })
  }

  return async function handle(req, res) {
    try {
      if (req.method === 'GET') {
        sendJson(res, 200, await snapshot())
        return
      }
      if (req.method !== 'POST') {
        sendFailure(res, STATUS_BY_CODE.methodNotAllowed, 'method-not-allowed', 'Use GET or POST.')
        return
      }
      let body
      try {
        body = await readJsonBody(req, BODY_LIMIT)
      } catch (error) {
        sendRequestBodyFailure(res, error)
        return
      }
      const action = body.action
      if (action === 'index.refresh') {
        await update(action, body)
        sendJson(res, 200, await snapshot())
        return
      }
      await update(action, body)
      sendJson(res, 200, await snapshot())
    } catch (error) {
      if (error instanceof StoreError || Number.isInteger(error?.status)) {
        sendFailure(res, Number.isInteger(error.status) ? error.status : 500,
          typeof error.code === 'string' ? error.code : 'internal',
          error.publicMessage ?? error.message ?? '项目与记忆操作失败。')
        return
      }
      throw error
    }
  }
}

function currentModelConfig(ctx, session) {
  try {
    const header = session?.requestHeader?.()
    const config = header?.config
    if (config && typeof config.provider === 'string' && typeof config.model === 'string') {
      return { provider: config.provider, model: config.model }
    }
  } catch {
    // Fall through to the configured default.
  }
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    // No model is available.
  }
  return null
}

function latestUserText(messages) {
  if (!Array.isArray(messages)) return ''
  const parts = []
  for (const message of messages) {
    if (!message || message.role !== 'user' || !isDirectUserMessage(message)) continue
    // Derived session messages carry `content`, while the bounded turn
    // tracker stores simplified `{role, text}` entries. Accept both shapes so
    // turn/end retries read the same user evidence as pre-step retrieval.
    const text = typeof message.text === 'string' ? message.text : contentText(message.content)
    if (text.trim() !== '') parts.push(text)
  }
  return parts.join('\n').trim()
}

function messageFields(events, currentSessionId) {
  const hits = []
  for (const event of events) {
    const type = event?.type
    if (type !== 'user/message' && type !== 'assistant/message') continue
    if (type === 'user/message' && !isDirectUserMessage(event.data)) continue
    const text = type === 'user/message'
      ? contentText(event.data?.content)
      : contentText(event.data?.message?.content)
    if (!text || text.trim() === '') continue
    hits.push({
      seq: event.seq,
      time: event.time,
      role: type === 'user/message' ? 'user' : 'assistant',
      text: text.trim(),
      sessionId: currentSessionId,
    })
  }
  return hits
}

function snippetAround(text, terms, limit = 700) {
  const lower = text.toLowerCase()
  let best = -1
  for (const term of terms) {
    const at = lower.indexOf(term)
    if (at >= 0 && (best < 0 || at < best)) best = at
  }
  const start = Math.max(0, (best < 0 ? 0 : best) - 100)
  return `${start > 0 ? '…' : ''}${text.slice(start, start + limit)}${start + limit < text.length ? '…' : ''}`
}

export function createProjectMemoryServices({
  store, indexer, workspaceRegistry, sessionQuery, llm, ctx,
}) {
  const sessionCache = new Map()
  const trackers = new Map()
  const completedCounts = new Map()
  const callTimes = []
  const controllers = new Set()

  function cacheSet(sessionId, value) {
    sessionCache.set(sessionId, value)
    while (sessionCache.size > 200) {
      const oldest = sessionCache.keys().next().value
      sessionCache.delete(oldest)
    }
  }

  async function historySnippets(workspace, currentSessionId, query) {
    if (!sessionQuery || typeof sessionQuery.searchSessions !== 'function'
      || typeof sessionQuery.readSession !== 'function') return []
    const headers = typeof workspace.getSessionHeaders === 'function' ? workspace.getSessionHeaders() : []
    const ids = (Array.isArray(headers) ? headers : [])
      .filter(header => header.id !== currentSessionId && isEligibleHeader(header))
      .map(header => header.id).slice(0, 30)
    if (ids.length === 0) return []
    const terms = termsOf(query)
    if (terms.length === 0) return []
    let page
    try {
      page = await sessionQuery.searchSessions({
        query: query.slice(0, 800), sessionFilters: [{ kind: 'id', values: ids }], limit: 3,
      })
    } catch {
      return []
    }
    const hits = Array.isArray(page?.items) ? page.items : []
    const snippets = []
    for (const hit of hits) {
      const sessionId = hit?.header?.id ?? hit?.sessionId ?? hit?.bestMatch?.sessionId
      if (typeof sessionId !== 'string') continue
      try {
        const log = await sessionQuery.readSession(sessionId)
        const title = (await sessionQuery.readTitle?.(sessionId))?.title ?? sessionId
        const messages = messageFields(log?.events ?? [], sessionId)
          .map(message => ({ ...message, score: scoreText(message.text, terms) }))
          .filter(message => message.score > 0)
          .sort((left, right) => right.score - left.score)
          .slice(0, 2)
        for (const message of messages) {
          snippets.push({
            sessionId, title, seq: message.seq, time: message.time, role: message.role,
            text: snippetAround(message.text, terms),
            score: message.score,
          })
        }
      } catch {
        // A stale search hit is skipped; the current turn stays functional.
      }
      if (snippets.length >= MAX_HISTORY_SNIPPETS) break
    }
    return snippets.sort((left, right) => right.score - left.score).slice(0, MAX_HISTORY_SNIPPETS)
  }

  async function prime(session, query) {
    const state = await store.refresh().catch(() => null)
    if (!state) return
    const workspace = resolveWorkspaceForSession(workspaceRegistry, session.id)
    if (!workspace) return
    let project = state.projects[workspace.id]
    if (!project) {
      project = (await store.mutate(next => {
        ensureProjectRecord(next, workspace.id)
        return next
      })).projects[workspace.id]
    }
    if (!project) return
    const previous = sessionCache.get(session.id)
    if (previous && previous.query === query) return
    let indexSnippets = []
    let history = []
    const root = workspacePath(workspaceRegistry, workspace)
    if (state.settings.autoIndex && root !== '') {
      try {
        await indexer.ensure(workspace.id, root)
        indexSnippets = indexer.search(workspace.id, query, MAX_INDEX_SNIPPETS)
      } catch {
        indexSnippets = []
      }
    }
    if (state.settings.memoryEnabled && state.settings.referenceChatHistory) {
      history = await historySnippets(workspace, session.id, query)
    }
    cacheSet(session.id, { query, indexSnippets, historySnippets: history, at: Date.now() })
  }

  function contextFor(session) {
    const state = store.snapshot()
    if (!state || !session || !isEligibleHeader(session.header)) return ''
    const workspace = resolveWorkspaceForSession(workspaceRegistry, session.id)
    if (!workspace) return ''
    const project = state.projects[workspace.id]
    if (!project) return ''
    const cache = sessionCache.get(session.id) ?? {}
    return renderProjectContext({
      workspace, project, settings: state.settings, state, cache,
      query: cache.query ?? latestUserTextFromSession(session),
    })
  }

  function latestUserTextFromSession(session) {
    try {
      const messages = session.deriveMessages?.() ?? []
      return latestUserText(messages)
    } catch {
      return ''
    }
  }

  async function callModel(llmService, model, prompt, signal) {
    if (!llmService || typeof llmService.prepareCall !== 'function') throw new Error('LLM service unavailable')
    const prepared = await llmService.prepareCall({
      provider: model.provider, model: model.model, maxTokens: MAX_EXTRACT_OUTPUT_TOKENS, temperature: 0,
    }, signal)
    const config = prepared.config ?? {}
    const stream = prepared.stream({
      ...config,
      provider: config.provider ?? model.provider,
      model: config.model ?? model.model,
      maxTokens: Math.min(Number(config.maxTokens) || MAX_EXTRACT_OUTPUT_TOKENS, MAX_EXTRACT_OUTPUT_TOKENS),
      temperature: config.temperature ?? 0,
      system: EXTRACTION_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      purpose: 'project-memory.extract',
      signal,
    })
    let text = ''
    let usage = null
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') text += chunk.text ?? ''
      else if (chunk?.type === 'usage') usage = chunk.usage ?? usage
      else if (chunk?.type === 'finish') {
        const kind = chunk.reason?.kind
        if (kind === 'error' || kind === 'aborted') {
          const error = new Error(kind === 'aborted' ? 'extraction aborted' : (chunk.reason?.failure?.message ?? 'extraction failed'))
          error.code = kind
          throw error
        }
      }
    }
    return { text, usage }
  }

  async function maybeExtract({ sessionId, session, messages, userText, assistantText }) {
    if (!session || !userText || userText.length + assistantText.length < 20) return
    const state = await store.refresh().catch(() => null)
    if (!state || !state.settings.memoryEnabled || !state.settings.autoExtract) return
    const workspace = resolveWorkspaceForSession(workspaceRegistry, sessionId)
    if (!workspace) return
    let project = state.projects[workspace.id]
    if (!project) {
      project = (await store.mutate(next => {
        ensureProjectRecord(next, workspace.id)
        return next
      })).projects[workspace.id]
    }
    if (!project) return
    const count = (completedCounts.get(sessionId) ?? 0) + 1
    completedCounts.set(sessionId, count)
    const explicit = detectExplicitMemorySignal(userText)
    if (!explicit && count % state.settings.extractionEveryTurns !== 0) return
    const now = Date.now()
    while (callTimes.length > 0 && now - callTimes[0] > 60 * 60 * 1000) callTimes.shift()
    if (callTimes.length >= state.settings.maxExtractionCallsPerHour) return
    const model = currentModelConfig(ctx, session)
    if (!model) return
    const existing = state.memories.filter(memory => memory.status === 'active'
      && ((memory.scope === 'project' && memory.projectId === workspace.id)
        || (memory.scope === 'global' && project.memoryMode !== 'project-only'))).slice(-40)
    const allowGlobal = project.memoryMode !== 'project-only' && state.settings.referenceSavedMemories
    const prompt = buildExtractionPrompt({
      projectName: workspace.title || workspace.id,
      memoryMode: project.memoryMode,
      instructions: project.instructions,
      messages,
      existingMemories: existing,
      allowGlobal,
    })
    callTimes.push(now)
    const controller = new AbortController()
    controllers.add(controller)
    let result
    try {
      result = await callModel(llm, model, prompt, controller.signal)
    } catch (error) {
      if (error?.code !== 'aborted') ctx.logger?.warn?.('[project-memory] extraction failed:', error?.message ?? error)
      controllers.delete(controller)
      return
    }
    controllers.delete(controller)
    const parsed = parseExtractionJson(result.text)
    const usage = result.usage ?? {}
    const inputTokens = Number(usage.inputTokens) || 0
    const outputTokens = Number(usage.outputTokens) || 0
    const candidates = parsed.ok
      ? validateCandidates(parsed.memories, {
        messages, memoryMode: project.memoryMode, existingMemories: state.memories,
        allowGlobal, projectId: workspace.id, sessionId,
      })
      : []
    try {
      await store.mutate(next => {
        const currentProject = ensureProjectRecord(next, workspace.id, now)
        const settings = next.settings
        next.usage.extractionCalls += 1
        next.usage.inputTokens += inputTokens
        next.usage.outputTokens += outputTokens
        next.usage.lastExtractionAt = now
        currentProject.usage.extractionCalls += 1
        currentProject.usage.inputTokens += inputTokens
        currentProject.usage.outputTokens += outputTokens
        currentProject.usage.lastExtractionAt = now
        if (!parsed.ok) next.usage.failedCalls += 1
        currentProject.usage.failedCalls = next.usage.failedCalls
        for (const candidate of candidates.slice(0, MAX_EXTRACT_MEMORIES)) {
          const hash = contentHash(candidate.kind, candidate.title, candidate.content)
          const duplicate = next.memories.some(memory => memory.status === 'active'
            && memory.scope === candidate.scope
            && (candidate.scope === 'global' || memory.projectId === workspace.id)
            && contentHash(memory.kind, memory.title, memory.content) === hash)
          const suppressed = next.suppressions.some(item => item.projectId === workspace.id && item.contentHash === hash)
          if (duplicate || suppressed) continue
          if (isAutoSaveEligible(candidate, {
            settings, project: next.projects[workspace.id] ?? currentProject, duplicate, suppressed,
          })) {
            const firstUser = candidate.evidence.find(item => item.role === 'user') ?? candidate.evidence[0]
            const memory = memoryFromInput({
              scope: candidate.scope, projectId: workspace.id, kind: candidate.kind,
              title: candidate.title, content: candidate.content,
            }, next, now, {
              origin: 'auto',
              source: { type: 'auto', sessionId, seq: firstUser.seq, quote: firstUser.quote },
            })
            next.memories.push(memory)
            addActivity(next, {
              type: 'auto-saved', workspaceId: workspace.id, memoryId: memory.id,
              title: memory.title, summary: memory.content.slice(0, 200),
            }, now)
          } else {
            next.candidates.push({
              id: newId('cand'), ...candidate, evidence: candidate.evidence,
              createdAt: now, status: 'pending',
            })
          }
        }
        while (next.candidates.length > MAX_CANDIDATES) next.candidates.shift()
        return next
      })
    } catch (error) {
      ctx.logger?.warn?.('[project-memory] candidate commit failed:', error?.message ?? error)
    }
  }

  return {
    prime,
    contextFor,
    maybeExtract,
    historySnippets,
    cleanup() {
      for (const controller of controllers) controller.abort()
      controllers.clear()
      sessionCache.clear()
      trackers.clear()
      completedCounts.clear()
      callTimes.length = 0
    },
    track(session, event) {
      if (!session || !event || !isEligibleHeader(session.header)) return
      const sessionId = session.id
      if (event.type === 'user/message') {
        if (!isDirectUserMessage(event.data)) return
        const text = contentText(event.data?.content)
        if (text.trim() === '') return
        let tracker = trackers.get(sessionId)
        if (!tracker) {
          tracker = { messages: [] }
          trackers.set(sessionId, tracker)
        }
        tracker.messages.push({ seq: event.seq, role: 'user', text: text.trim() })
        return
      }
      if (event.type === 'assistant/message') {
        const text = contentText(event.data?.message?.content)
        if (text.trim() === '') return
        let tracker = trackers.get(sessionId)
        if (!tracker) {
          tracker = { messages: [] }
          trackers.set(sessionId, tracker)
        }
        tracker.messages.push({ seq: event.seq, role: 'assistant', text: text.trim() })
        return
      }
      if (event.type !== 'turn/end') return
      const tracker = trackers.get(sessionId)
      if (!tracker) return
      trackers.delete(sessionId)
      const reason = typeof event.data?.reason === 'string' ? event.data.reason : event.data?.reason?.kind
      if (reason !== 'completed') return
      const messages = tracker.messages
      if (messages.length === 0) return
      const userText = latestUserText(messages)
      const assistantText = messages.filter(message => message.role === 'assistant').map(message => message.text).join('\n')
      if (userText === '' && assistantText === '') return
      void maybeExtract({ sessionId, session, messages, userText, assistantText })
        .catch(error => ctx.logger?.warn?.('[project-memory] extraction error:', error?.message ?? error))
    },
    dropSession(sessionId) {
      sessionCache.delete(sessionId)
      trackers.delete(sessionId)
      completedCounts.delete(sessionId)
    },
  }
}

export function apply(ctx) {
  const dir = dataDirectory()
  const store = createProjectMemoryStore({ file: join(dir, STORE_FILE_NAME) })
  const indexer = createProjectIndexer({ directory: join(dir, INDEX_DIR_NAME) })
  const workspaceRegistry = ctx.get('workspaceRegistry')
  const sessionQuery = ctx.get('sessionQuery')
  const llm = ctx.get('llm')
  const services = createProjectMemoryServices({
    store, indexer, workspaceRegistry, sessionQuery, llm, ctx,
  })

  const handler = createProjectMemoryHandler({ store, indexer, workspaceRegistry })
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler,
  }, { label: 'project-memory: route' })

  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    interpolate: false,
    replacement: '项目上下文已更新，以本次内容为准。',
    retirement: '项目上下文已停用。',
    text: context => context?.session ? services.contextFor(context.session) : '',
  }), 'project-memory: prompt section')

  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    try {
      const session = payload?.agent?.session
      if (session && isEligibleHeader(session.header)) {
        const query = latestUserText(payload?.messages)
        if (query !== '') await services.prime(session, query)
      }
    } catch (error) {
      ctx.logger?.warn?.('[project-memory] pre-step retrieval failed:', error?.message ?? error)
    }
    return next()
  }), 'project-memory: pre-step retrieval')

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    services.track(session, event)
  }), 'project-memory: session events')

  ctx.effect(() => ctx.on('session/disposed', session => {
    services.dropSession(session?.id)
  }), 'project-memory: session cleanup')

  ctx.effect(() => () => {
    services.cleanup()
  }, 'project-memory: cleanup')

  // Warm the store, ensure records for workspaces, and start bounded text
  // indexing without blocking plugin activation.
  void (async () => {
    const state = await store.refresh()
    const workspaces = workspacesOf(workspaceRegistry)
    if (workspaces.length > 0) {
      await store.mutate(next => {
        for (const workspace of workspaces) ensureProjectRecord(next, workspace.id)
        return next
      })
    }
    if (state.settings.autoIndex) {
      for (const workspace of workspaces) {
        const root = workspacePath(workspaceRegistry, workspace)
        if (root === '') continue
        void indexer.ensure(workspace.id, root).catch(error => {
          ctx.logger?.warn?.('[project-memory] index failed:', error?.message ?? error)
        })
      }
    }
  })().catch(error => {
    ctx.logger?.warn?.('[project-memory] initialization failed:', error?.message ?? error)
  })
}
