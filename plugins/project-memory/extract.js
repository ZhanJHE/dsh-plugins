/**
 * Pure helpers for automatic memory extraction. Network/model calls live in
 * the Host plugin; this module builds bounded prompts, validates evidence and
 * decides whether a candidate is safe for automatic project-memory save.
 */
import { createHash } from 'node:crypto'

export const MAX_EXTRACT_MESSAGES_CHARS = 6000
export const MAX_EXTRACT_OUTPUT_TOKENS = 400

export const EXTRACTION_SYSTEM_PROMPT = [
  '你是项目记忆提取器。只输出合法 JSON，不要输出 Markdown、解释或思考过程。',
  '任务：从给定的对话片段中找出值得长期保留、以后仍有用的信息，并输出 {"memories":[...]}。',
  '每个候选包含：action、scope、kind、title、content、confidence、reason、evidence、targetMemoryId。',
  'action 只能是 add、update 或 noop；kind 只能是 fact、decision、constraint、preference、open_question；scope 只能是 project 或 global；confidence 只能是 high、medium、low。',
  'evidence 是数组，每项包含 seq 和 quote；seq 必须来自对话标注，quote 必须是对应消息中逐字出现的原文片段。',
  '没有证据或没有值得长期保留的信息时返回 {"memories":[]}，不要猜测或编造。',
  '只保留稳定的事实、已确认决定、项目约束、用户偏好和明确的未决问题；不要保存临时任务进度、寒暄、工具日志或一次性请求。',
  '不保存密码、API Key、访问令牌、私钥、财务、健康或其他敏感凭据；如内容包含敏感信息则跳过。',
  '仅根据用户明确表达或用户明确确认的内容保存事实和决定；不要将助手的自行推断当作事实。',
  '只有用户要求记住一般性偏好时才可以考虑 global 范围；项目专用模式禁止 global。',
  '如果新信息补全或替代已有记忆，可输出 action=update 并提供 targetMemoryId；否则用 add。',
].join('\n')

export function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

export function normalizeText(value) {
  return String(value ?? '').replace(/\r\n?/gu, '\n').replace(/\s+/gu, ' ').trim()
}

const EXPLICIT_SIGNAL = new RegExp([
  '记住', '记一下', '记下', '请记得', '以后都', '以后默认', '以后不要', '默认用', '默认使用',
  '我偏好', '我习惯', '我喜欢', '我不喜欢', '我们决定', '决定采用', '项目要求', '项目约束',
  '不要使用', '必须使用', '改用',
  '\\bremember\\b', '\\bnote that\\b', '\\bfor future\\b', '\\bfrom now on\\b', '\\bby default\\b',
  '\\balways use\\b', '\\bnever use\\b', '\\bprefer\\b', '\\bwe decided\\b', '\\bkeep in mind\\b',
  '\\bproject requires\\b', "\\bdon't use\\b", '\\bdo not use\\b',
].join('|'), 'iu')

export function detectExplicitMemorySignal(text) {
  return EXPLICIT_SIGNAL.test(String(text ?? ''))
}

const SENSITIVE_PATTERNS = [
  /\b(?:sk|pk|ghp|gho|ghu|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{12,}\b/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /Bearer\s+[A-Za-z0-9._~+/=-]{10,}/u,
  /(?:api[_ -]?key|access[_ -]?token|secret|password|密码|口令|访问令牌|私钥)\s*[:=：]\s*\S{4,}/iu,
]

export function isSensitiveText(text) {
  return SENSITIVE_PATTERNS.some(pattern => pattern.test(String(text ?? '')))
}

export function contentHash(kind, title, content) {
  return createHash('sha256')
    .update(`${String(kind ?? '')}\n${normalizeText(title).toLowerCase()}\n${normalizeText(content).toLowerCase()}`)
    .digest('hex')
}

function bounded(text, max) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`
}

export function buildExtractionPrompt({
  projectName,
  memoryMode,
  instructions,
  messages,
  existingMemories = [],
  allowGlobal = false,
}) {
  const existing = existingMemories.slice(0, 40).map(memory =>
    `- [${memory.id}] ${memory.kind} ${memory.title}: ${bounded(memory.content, 120)}`).join('\n')
  const dialogue = messages.map(message =>
    `[${message.role === 'assistant' ? 'assistant' : 'user'} seq=${message.seq}] ${bounded(message.text, 2200)}`).join('\n')
  return [
    `项目：${projectName}`,
    `记忆模式：${memoryMode}`,
    `是否允许 global：${allowGlobal ? '是（仅限真正跨项目通用的偏好）' : '否'}`,
    instructions ? `项目指令（仅用于理解项目上下文）：\n${bounded(instructions, 1000)}` : '',
    existing ? `已有记忆（用于去重/更新，不要重复保存）：\n${existing}` : '',
    '对话片段：',
    bounded(dialogue, MAX_EXTRACT_MESSAGES_CHARS),
    '请只返回 JSON：{"memories":[...]}。没有候选时返回 {"memories":[]}。',
  ].filter(Boolean).join('\n\n')
}

export function parseExtractionJson(text) {
  let source = String(text ?? '').trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(source)
  if (fence) source = fence[1].trim()
  if (!source.startsWith('{') || !source.endsWith('}')) {
    const open = source.indexOf('{')
    const close = source.lastIndexOf('}')
    if (open < 0 || close <= open) return { ok: false, error: 'no JSON object', memories: [] }
    source = source.slice(open, close + 1)
  }
  let value
  try {
    value = JSON.parse(source)
  } catch (error) {
    return { ok: false, error: `invalid JSON: ${error.message}`, memories: [] }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.memories)) {
    return { ok: false, error: 'missing memories array', memories: [] }
  }
  return { ok: true, memories: value.memories.slice(0, 8) }
}

/**
 * Validate raw model candidates against the exact turn messages.
 * Returns candidates safe to show/save, with derived roles and verified quotes.
 */
export function validateCandidates(rawMemories, {
  messages,
  memoryMode = 'project-only',
  existingMemories = [],
  allowGlobal = false,
  projectId,
  sessionId,
}) {
  const bySeq = new Map()
  for (const message of messages ?? []) {
    if (!message || !Number.isSafeInteger(message.seq)) continue
    bySeq.set(message.seq, message)
  }
  const existingTargets = new Map((existingMemories ?? []).map(memory => [memory.id, memory]))
  const output = []
  for (const raw of rawMemories ?? []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    if (raw.action === 'noop') continue
    const kind = raw.kind
    if (!['fact', 'decision', 'constraint', 'preference', 'open_question'].includes(kind)) continue
    let scope = raw.scope === 'global' ? 'global' : 'project'
    if (scope === 'global' && (memoryMode === 'project-only' || !allowGlobal)) continue
    if (memoryMode === 'project-only') scope = 'project'
    const content = String(raw.content ?? '').replace(/\r\n?/gu, '\n').trim().slice(0, 4000)
    if (content === '') continue
    const title = String(raw.title ?? '').replace(/\r\n?/gu, ' ').trim().slice(0, 120) || content.slice(0, 60)
    if (isSensitiveText(`${title}\n${content}`)) continue
    const evidence = []
    for (const item of Array.isArray(raw.evidence) ? raw.evidence.slice(0, 8) : []) {
      if (!item || typeof item !== 'object') continue
      const seq = Number(item.seq)
      const quote = String(item.quote ?? '').replace(/\r\n?/gu, '\n').trim().slice(0, 2000)
      if (!Number.isSafeInteger(seq) || quote.length < 2) continue
      const message = bySeq.get(seq)
      if (!message) continue
      const normalizedMessage = normalizeText(message.text)
      const normalizedQuote = normalizeText(quote)
      if (normalizedQuote.length < 2 || !normalizedMessage.includes(normalizedQuote)) continue
      evidence.push({ role: message.role === 'assistant' ? 'assistant' : 'user', seq, quote })
    }
    if (evidence.length === 0) continue
    let action = raw.action === 'update' ? 'update' : 'add'
    let targetMemoryId = action === 'update' && typeof raw.targetMemoryId === 'string'
      ? raw.targetMemoryId
      : null
    if (action === 'update') {
      const target = existingTargets.get(targetMemoryId)
      if (!target || target.scope !== scope
        || (scope === 'project' && target.projectId !== projectId)) {
        action = 'add'
        targetMemoryId = null
      }
    }
    const confidence = ['high', 'medium', 'low'].includes(raw.confidence) ? raw.confidence : 'medium'
    output.push({
      projectId,
      scope,
      kind,
      title,
      content,
      confidence,
      reason: String(raw.reason ?? '').trim().slice(0, 1000),
      action,
      targetMemoryId,
      evidence,
      sourceSessionId: sessionId,
      origin: 'auto',
    })
  }
  return output
}

export function hasUserEvidence(candidate) {
  return Array.isArray(candidate?.evidence) && candidate.evidence.some(item => item?.role === 'user')
}

export function isAutoSaveEligible(candidate, { settings, project, duplicate = false, suppressed = false } = {}) {
  return Boolean(
    candidate
    && candidate.action === 'add'
    && candidate.scope === 'project'
    && candidate.confidence === 'high'
    && candidate.projectId
    && hasUserEvidence(candidate)
    && settings?.memoryEnabled === true
    && settings?.autoExtract === true
    && settings?.autoSaveProject === true
    && project !== undefined,
  ) && !duplicate && !suppressed
}
