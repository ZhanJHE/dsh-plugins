/**
 * Pure prompt, parsing and question-shaping helpers for follow-up suggestions.
 * The Host performs the model call; this module keeps validation deterministic.
 */
import { recentDialogue } from '../../shared/llm.js'

export const MAX_FOLLOW_UP_QUESTIONS = 3
export const MAX_QUESTION_CHARS = 120
export const MAX_PROMPT_CHARS = 6000
export const FOLLOW_UP_MAX_TOKENS = 300

export const FOLLOW_UP_SYSTEM_PROMPT = [
  '你是后续提问推荐器。主模型已经完成对用户问题的回答，请只根据当前这一轮对话，给出用户接下来最可能问的问题。',
  '输出格式必须是合法 JSON：{"questions":["问题1","问题2"]}，不要输出 Markdown、解释或思考过程。',
  '最多 3 个问题，每个问题不超过 120 个字符；每个问题应该完整、具体、可以直接发送。',
  '使用用户最后提问的语言；不要重复原问题或回答中的整句；不要编造回答未涉及的事实。',
  '优先给出能推进任务、核实关键结论、补充下一步或展开重要细节的问题。',
  '如果没有值得推荐的后续问题，返回 {"questions":[]}。',
].join('\n')

function oneLine(value) {
  return String(value ?? '').replace(/\r\n?/gu, '\n').replace(/\s+/gu, ' ').trim()
}

export function buildFollowUpPrompt({ messages, maxQuestions = MAX_FOLLOW_UP_QUESTIONS } = {}) {
  const dialogue = recentDialogue(messages, { maxChars: MAX_PROMPT_CHARS, maxMessageChars: 2200 })
  if (dialogue === '') return ''
  return [
    '下面是当前这一轮对话：',
    dialogue,
    `请给出最多 ${Math.max(1, Math.min(MAX_FOLLOW_UP_QUESTIONS, Number(maxQuestions) || MAX_FOLLOW_UP_QUESTIONS))} 条后续问题。`,
    '只返回 JSON：{"questions":[...]}。',
  ].join('\n\n')
}

function cleanQuestion(value) {
  let question = oneLine(value)
  question = question.replace(/^(?:[-*•]\s+|\d{1,2}[.)、:：]\s*)/u, '').trim()
  if (question.length < 2) return ''
  return question.length <= MAX_QUESTION_CHARS
    ? question
    : `${question.slice(0, MAX_QUESTION_CHARS - 1)}…`
}

/**
 * Extract the JSON object even when the model wrapped it in a code fence or
 * added a short prefix. Invalid or non-string items are dropped.
 */
export function parseFollowUpJson(text, maxQuestions = MAX_FOLLOW_UP_QUESTIONS) {
  let source = String(text ?? '').trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(source)
  if (fence) source = fence[1].trim()
  if (!source.startsWith('{') || !source.endsWith('}')) {
    const open = source.indexOf('{')
    const close = source.lastIndexOf('}')
    if (open < 0 || close <= open) return { ok: false, questions: [], error: 'no JSON object' }
    source = source.slice(open, close + 1)
  }
  let value
  try {
    value = JSON.parse(source)
  } catch (error) {
    return { ok: false, questions: [], error: `invalid JSON: ${error.message}` }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.questions)) {
    return { ok: false, questions: [], error: 'missing questions array' }
  }
  const limit = Math.max(1, Math.min(MAX_FOLLOW_UP_QUESTIONS, Number(maxQuestions) || MAX_FOLLOW_UP_QUESTIONS))
  const seen = new Set()
  const questions = []
  for (const raw of value.questions) {
    if (typeof raw !== 'string') continue
    const question = cleanQuestion(raw)
    const key = question.toLowerCase()
    if (question === '' || seen.has(key)) continue
    seen.add(key)
    questions.push(question)
    if (questions.length >= limit) break
  }
  return { ok: true, questions, error: null }
}

export function questionCount(record) {
  return Array.isArray(record?.questions) ? record.questions.length : 0
}
