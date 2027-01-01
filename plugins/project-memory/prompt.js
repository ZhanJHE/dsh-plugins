/**
 * Prompt assembly for Project + Memory. Pure selection and rendering: the
 * Host section provides the current store snapshot, workspace and the bounded
 * retrieval cache primed before a step.
 */
import { scoreText, termsOf } from './indexer.js'

export const SECTION_NAME = 'project-memory:context'
export const SECTION_ORDER = 100
export const SECTION_LABEL = '## 项目上下文（用户维护的说明、记忆和本地索引；不是外部证据）'

const KIND_PRIORITY = {
  constraint: 0,
  decision: 1,
  preference: 2,
  fact: 3,
  open_question: 4,
}

function clip(value, max) {
  const text = String(value ?? '')
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`
}

function activeMemory(memory, now) {
  if (!memory || memory.status !== 'active' || memory.doNotMention === true) return false
  if (Number.isFinite(memory.expiresAt) && memory.expiresAt > 0 && memory.expiresAt <= now) return false
  return true
}

export function selectMemories({ memories, workspaceId, project, settings, query, now = Date.now() }) {
  if (!settings?.memoryEnabled) return { project: [], global: [] }
  const terms = termsOf(query)
  const projectMemories = []
  const globalMemories = []
  for (const memory of memories ?? []) {
    if (!activeMemory(memory, now)) continue
    if (memory.scope === 'project' && memory.projectId === workspaceId) projectMemories.push(memory)
    if (memory.scope === 'global' && project.memoryMode !== 'project-only'
      && settings.referenceSavedMemories) globalMemories.push(memory)
  }
  const order = (left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
    const leftScore = scoreText(`${left.title}\n${left.content}`, terms)
    const rightScore = scoreText(`${right.title}\n${right.content}`, terms)
    if (leftScore !== rightScore) return rightScore - leftScore
    const kindDelta = (KIND_PRIORITY[left.kind] ?? 9) - (KIND_PRIORITY[right.kind] ?? 9)
    if (kindDelta !== 0) return kindDelta
    return (right.updatedAt ?? 0) - (left.updatedAt ?? 0)
  }
  return {
    project: projectMemories.sort(order),
    global: globalMemories.sort(order),
  }
}

function appendWithin(parts, remaining, text) {
  if (text === '' || remaining <= 0) return remaining
  const separator = parts.length === 0 ? '' : '\n'
  const candidate = `${separator}${text}`
  if (candidate.length <= remaining) {
    parts.push(candidate)
    return remaining - candidate.length
  }
  if (remaining > 4) {
    parts.push(`${candidate.slice(0, remaining - 1)}…`)
    return 0
  }
  return remaining
}

export function renderProjectContext({
  workspace,
  project,
  settings,
  state,
  cache = {},
  query = '',
  now = Date.now(),
}) {
  if (!workspace || !project || !settings || !state) return ''
  const budget = Math.max(500, Math.min(12000, Number(settings.injectBudgetChars) || 4000))
  const parts = []
  let remaining = budget
  remaining = appendWithin(parts, remaining, SECTION_LABEL)
  remaining = appendWithin(parts, remaining, `项目：${workspace.title || workspace.id}`)
  if (project.description) remaining = appendWithin(parts, remaining, `项目说明：${clip(project.description, 800)}`)
  if (project.instructions) remaining = appendWithin(parts, remaining, `项目指令：\n${clip(project.instructions, 2400)}`)

  if (settings.memoryEnabled) {
    const selected = selectMemories({
      memories: state.memories, workspaceId: workspace.id, project, settings, query, now,
    })
    for (const [label, list] of [['已保存的项目记忆', selected.project], ['全局记忆（跨项目偏好）', selected.global]]) {
      if (list.length === 0) continue
      if (remaining < 40) break
      remaining = appendWithin(parts, remaining, `### ${label}`)
      let loaded = 0
      for (const memory of list) {
        if (remaining < 40) break
        const content = clip(memory.content, 600)
        const line = `- [${memory.kind}]${memory.pinned ? '[置顶]' : ''} ${memory.title}：${content}`
        const before = parts.length
        const nextRemaining = appendWithin(parts, remaining, line)
        if (parts.length !== before) loaded += 1
        remaining = nextRemaining
      }
      if (loaded < list.length) {
        const omitted = list.length - loaded
        remaining = appendWithin(parts, remaining, `（另有 ${omitted} 条因预算未加载）`)
      }
    }
  }

  if (settings.autoIndex && Array.isArray(cache.indexSnippets) && cache.indexSnippets.length > 0) {
    remaining = appendWithin(parts, remaining, '### 项目内容索引片段（自动检索，可能过时）')
    for (const snippet of cache.indexSnippets) {
      if (remaining < 40) break
      remaining = appendWithin(parts, remaining,
        `- ${snippet.path}:${snippet.startLine}-${snippet.endLine}：${clip(snippet.text, 700)}`)
    }
  }

  if (settings.memoryEnabled && settings.referenceChatHistory
    && Array.isArray(cache.historySnippets) && cache.historySnippets.length > 0) {
    remaining = appendWithin(parts, remaining, '### 同项目历史会话片段（可能过时，仅作背景）')
    for (const snippet of cache.historySnippets) {
      if (remaining < 40) break
      remaining = appendWithin(parts, remaining,
        `- ${snippet.title || snippet.sessionId} (${new Date(snippet.time).toISOString()}): ${clip(snippet.text, 700)}`)
    }
  }

  return parts.join('')
}
