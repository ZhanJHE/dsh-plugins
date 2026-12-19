/**
 * Pure extraction from a DSH durable session log for the session-summary
 * feature. The output is deliberately deterministic: it records facts found in
 * the event log and never invents decisions or next steps.
 *
 * The feature's stored summary shape is intentionally small:
 *   goal             direct user prompts
 *   recentReplies    the last few assistant text messages
 *   tools            tool names with call counts
 *   files            files touched by successful write/edit/apply_patch calls
 *   errors           failed tool calls and error turns
 *   unfinished       non-completed turns and tool calls with no result
 *   stats            raw event counts
 */

export const MAX_GOALS = 20
export const MAX_REPLIES = 5
export const MAX_FILES = 100
export const MAX_ERRORS = 50
export const MAX_UNFINISHED = 20
export const MAX_TOOL_NAMES = 100
const MAX_GOAL_CHARS = 500
const MAX_REPLY_CHARS = 800
const MAX_ERROR_CHARS = 800

const MUTATING_TOOLS = new Set(['write', 'edit', 'apply_patch'])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Collapse whitespace and newlines so one value stays one Markdown bullet. */
function oneLine(value, limit) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit - 1))}…`
}

/** Extract text blocks from a DSH content array or plain string. */
export function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (isObject(block) && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/** Keep at most `limit` newest values from a growing list. */
function pushBounded(list, value, limit) {
  if (!value) return
  list.push(value)
  while (list.length > limit) list.shift()
}

/** Parse one tool call's JSON arguments, tolerating malformed model input. */
function argumentsOf(raw) {
  if (isObject(raw)) return raw
  if (typeof raw !== 'string' || raw.trim() === '') return {}
  try {
    const parsed = JSON.parse(raw)
    return isObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** File paths in one mutating tool call. */
function filesOfCall(name, args) {
  if (name === 'write' || name === 'edit') {
    const file = args.file_path ?? args.filePath ?? args.path
    return typeof file === 'string' && file.trim() !== '' ? [file.trim()] : []
  }
  if (name !== 'apply_patch') return []
  const patch = typeof args.input === 'string'
    ? args.input
    : typeof args.patch === 'string'
      ? args.patch
      : ''
  if (patch === '') return []
  const files = []
  for (const line of patch.split('\n')) {
    const addOrUpdate = /^\*\*\* (?:Add|Update|Delete) File:\s*(.+?)\s*$/u.exec(line)
    if (addOrUpdate) { files.push(addOrUpdate[1]); continue }
    const move = /^\*\*\* Move to:\s*(.+?)\s*$/u.exec(line)
    if (move) files.push(move[1])
  }
  return files
}

function isErrorResult(data) {
  return data?.message?.isError === true || data?.error !== undefined
}

function toolResultText(data) {
  return contentText(data?.message?.content)
    || (typeof data?.error?.reason === 'string' ? data.error.reason : '')
    || (typeof data?.error?.message === 'string' ? data.error.message : '')
    || (typeof data?.error?.code === 'string' ? data.error.code : '')
}

function isDirectUserMessage(data) {
  return isObject(data) && (data.source?.kind === 'user' || data.source === undefined)
}

function turnEndText(turn, reason) {
  if (typeof reason === 'string') return { kind: reason, text: `回合 ${turn} 结束：${reason}` }
  const kind = typeof reason?.kind === 'string' && reason.kind !== '' ? reason.kind : 'unknown'
  if (kind === 'error') {
    const message = oneLine(
      reason?.error?.message ?? reason?.message ?? reason?.summary ?? '未知错误',
      MAX_ERROR_CHARS,
    )
    return { kind, text: `回合 ${turn} 错误：${message}`, error: true }
  }
  return {
    kind,
    text: `回合 ${turn} 未正常完成：${kind}`,
    unfinished: kind !== 'completed',
  }
}

/**
 * Build a deterministic summary from one durable session log.
 * @param {{ events?: unknown[], inheritedEventCount?: number }} log
 * @param {{ includeInherited?: boolean, visibleSeqs?: Set<number> | number[] | null }} options
 * @returns {{
 *   goal: string[], recentReplies: string[], tools: string[], files: string[],
 *   errors: string[], unfinished: string[], stats: Record<string, number>
 * }}
 */
export function summarizeSession(log = {}, options = {}) {
  const events = Array.isArray(log?.events) ? log.events : []
  const inheritedEvents = Number.isInteger(log?.inheritedEventCount)
    ? Math.max(0, log.inheritedEventCount)
    : 0
  const includeInherited = options.includeInherited === true
  const visible = options.visibleSeqs instanceof Set
    ? options.visibleSeqs
    : Array.isArray(options.visibleSeqs) ? new Set(options.visibleSeqs) : null
  // DSH's current surface contains message nodes, but tool/call and
  // workspace/changes are ancillary events and never appear in readSurface.
  // Keep them when their visible result/turn proves they belong to the
  // current surface instead of dropping every tool call from real summaries.
  const visibleCallIds = new Set()
  const visibleTurns = new Set()
  if (visible !== null) {
    let currentTurn = 0
    for (const event of events) {
      if (!isObject(event)) continue
      const seq = Number(event.seq)
      if (event.type === 'turn/start') {
        const started = Number(event.data?.turn)
        if (Number.isInteger(started) && started > 0) currentTurn = started
      }
      if (!includeInherited && Number.isFinite(seq) && seq < inheritedEvents) continue
      if (!visible.has(seq)) continue
      const data = isObject(event.data) ? event.data : {}
      if (event.type === 'tool/call') {
        if (data.callId !== undefined && data.callId !== null) visibleCallIds.add(String(data.callId))
        continue
      }
      if (event.type === 'tool/result') {
        const resultCallId = data.message?.source?.callId ?? data.message?.source?.callSource?.callId
          ?? data.message?.callSource?.callId ?? data.callId
        if (resultCallId !== undefined && resultCallId !== null) visibleCallIds.add(String(resultCallId))
      }
      const explicitTurn = Number(data.turn)
      const turn = Number.isInteger(explicitTurn) && explicitTurn > 0 ? explicitTurn : currentTurn
      if (turn > 0) visibleTurns.add(turn)
    }
  }
  const selected = events.filter(event => {
    if (!isObject(event)) return false
    const seq = Number(event.seq)
    if (!includeInherited && Number.isFinite(seq) && seq < inheritedEvents) return false
    if (visible === null || visible.has(seq)) return true
    const data = isObject(event.data) ? event.data : {}
    if (event.type === 'tool/call') {
      return data.callId !== undefined && data.callId !== null && visibleCallIds.has(String(data.callId))
    }
    if (event.type === 'workspace/changes') {
      const turn = Number(data.turn)
      return Number.isInteger(turn) && visibleTurns.has(turn)
    }
    if (event.type === 'user/message' || event.type === 'assistant/message' || event.type === 'tool/result') return false
    return true
  })
  const summary = {
    goal: [],
    recentReplies: [],
    tools: [],
    files: [],
    filesSource: 'tool-calls',
    errors: [],
    unfinished: [],
    stats: {
      events: selected.length,
      directMessages: 0,
      assistantMessages: 0,
      toolCalls: 0,
      toolResults: 0,
      errors: 0,
      unfinished: 0,
      inheritedEvents,
      excludedInheritedEvents: includeInherited ? 0 : Math.min(inheritedEvents, events.length),
    },
    changes: [],
  }
  const toolCounts = new Map()
  const pendingCalls = new Map()
  const openTurns = new Set()
  const changesByTurn = new Map()

  for (const event of selected) {
    const type = typeof event.type === 'string' ? event.type : ''
    const data = isObject(event.data) ? event.data : {}

    if (type === 'user/message') {
      if (isDirectUserMessage(data)) {
        summary.stats.directMessages += 1
        pushBounded(summary.goal, oneLine(contentText(data.content), MAX_GOAL_CHARS), MAX_GOALS)
      }
      continue
    }

    if (type === 'assistant/message') {
      summary.stats.assistantMessages += 1
      pushBounded(summary.recentReplies, oneLine(contentText(data.message?.content), MAX_REPLY_CHARS), MAX_REPLIES)
      continue
    }

    if (type === 'workspace/changes') {
      const turn = Number(event.data?.turn)
      if (Number.isInteger(turn) && turn > 0 && Number.isSafeInteger(event.seq) && event.seq >= 0) {
        changesByTurn.set(turn, event.seq)
      }
      continue
    }

    if (type === 'tool/call') {
      summary.stats.toolCalls += 1
      const name = typeof data.name === 'string' && data.name.trim() !== '' ? data.name.trim() : 'unknown'
      toolCounts.set(name, (toolCounts.get(name) ?? 0) + 1)
      const callId = data.callId
      if (callId !== undefined && callId !== null) {
        pendingCalls.set(String(callId), { name, args: argumentsOf(data.arguments) })
      }
      continue
    }

    if (type === 'tool/result') {
      summary.stats.toolResults += 1
      const callId = data.message?.source?.callId ?? data.callId
      const call = callId === undefined || callId === null ? undefined : pendingCalls.get(String(callId))
      if (call !== undefined) pendingCalls.delete(String(callId))
      if (isErrorResult(data)) {
        summary.stats.errors += 1
        const message = oneLine(toolResultText(data) || '工具调用失败', MAX_ERROR_CHARS)
        pushBounded(summary.errors, message, MAX_ERRORS)
      } else if (call !== undefined && MUTATING_TOOLS.has(call.name)) {
        for (const file of filesOfCall(call.name, call.args)) {
          if (!summary.files.includes(file) && summary.files.length < MAX_FILES) summary.files.push(file)
        }
      }
      continue
    }

    if (type === 'turn/start') {
      openTurns.add(Number(data.turn) || 0)
      continue
    }

    if (type === 'turn/end') {
      const turn = Number(data.turn) || 0
      openTurns.delete(turn)
      const result = turnEndText(turn, data.reason)
      if (result.error) {
        summary.stats.errors += 1
        pushBounded(summary.errors, result.text, MAX_ERRORS)
      }
      if (result.unfinished) pushBounded(summary.unfinished, result.text, MAX_UNFINISHED)
    }
  }

  for (const call of pendingCalls.values()) {
    pushBounded(summary.unfinished, `工具调用未返回结果：${call.name}`, MAX_UNFINISHED)
  }
  if (openTurns.size > 0) {
    pushBounded(summary.unfinished, `会话结束时仍有未关闭回合：${[...openTurns].sort((a, b) => a - b).join(', ')}`, MAX_UNFINISHED)
  }

  summary.tools = [...toolCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, MAX_TOOL_NAMES)
    .map(([name, count]) => `${name} × ${count}`)
  summary.stats.unfinished = summary.unfinished.length
  summary.changes = [...changesByTurn.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([turn, seq]) => ({ turn, seq }))
  return summary
}

function markdownList(values) {
  const list = Array.isArray(values) ? values : []
  return list.length === 0 ? '- 无' : list.map(value => `- ${oneLine(value, 2000)}`).join('\n')
}

/**
 * Render a handoff Markdown document. The note at the end makes clear that the
 * content is extracted from the local log, not rewritten by a model.
 */
export function toMarkdown(summary, meta = {}) {
  const stats = summary?.stats ?? {}
  const title = typeof meta.title === 'string' && meta.title.trim() !== ''
    ? `- 标题：${oneLine(meta.title, 300)}\n`
    : ''
  const inherited = meta.scope === 'inherited'
  const scopeLine = inherited
    ? '- 范围：当前有效会话，并包含继承历史（单独标出的继承内容不属于本会话工作）\n'
    : `- 范围：当前有效会话（已排除继承前缀${Number(stats.excludedInheritedEvents) > 0 ? `，共 ${Number(stats.excludedInheritedEvents)} 条事件` : ''}）\n`
  return `# 会话交接

- 会话：${oneLine(meta.sessionId || 'unknown', 300)}
${title}${scopeLine}- 生成时间：${oneLine(meta.createdAt || new Date().toISOString(), 100)}
- 事件数：${Number(stats.events) || 0}

## 目标
${markdownList(summary?.goal)}

## 最近助手回复
${markdownList(summary?.recentReplies)}

## 工具调用
${markdownList(summary?.tools)}

## 修改文件
${markdownList(summary?.files)}
${summary?.filesSource === 'tool-calls'
  ? '\n> 文件清单来自成功完成的 write/edit/apply_patch 工具调用，可能漏掉 shell 命令产生的改动。\n'
  : ''}

## 错误
${markdownList(summary?.errors)}

## 未完成事项
${markdownList(summary?.unfinished)}

## 说明
- 本文件由本地会话日志自动提取，未使用模型改写。
- 关键决策、下一步和未写入日志的内容需要人工补充。
- 文件清单不等同于工作区全部 diff；需要精确统计时请以会话内的「已编辑文件」卡片为准。
`
}
