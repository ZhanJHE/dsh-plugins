/**
 * Host half of the right-click negotiation mode inside @local/prompt-enhancer.
 *
 * Prompt text states the convention; the pending queue, review gate, route
 * auth and atomic writes are the enforcement. This module registers its own
 * section, tools and routes on the owning plugin context.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import {
  registerSecureRoute, readJsonBody, sendJson, sendFailure,
  STATUS_BY_CODE as HTTP_STATUS,
} from '../../shared/http.js'

export const NEGOTIATION_BASE = '/dsh-prompt-enhance/negotiation'
const SECTION_NAME = 'prompt-enhancer-negotiation'
const SECTION_ORDER = 2965
const MAX_BODY_BYTES = 96 * 1024
const MAX_QUESTIONS = 3
const MAX_OPTIONS = 6
const MAX_CHECKLIST = 6
const MAX_BRIEF_CHARS = 8000
const MAX_DIGEST_CARDS = 3
const DIGEST_CHARS = 300
const CLIENT_GRACE_MS = 15000
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000
const MAX_RECORDS = 300
const MAX_CARDS = 8
const TITLE = '需求协商'

const STATUS_VALUES = ['answered', 'off', 'skipped', 'dismissed', 'timeout', 'no_client', 'busy', 'invalid']
const ACTION_VALUES = ['approved', 'needs_more', 'dismissed', 'skipped', 'off', 'no_client', 'invalid', 'storage-error']
const IMPACT_VALUES = ['changes-output', 'changes-wording', 'nice-to-know']
const KIND_VALUES = ['goal', 'deliverable', 'constraint', 'criteria', 'context', 'scope']

const PROTOCOL = [
  '开工前需求协商已开启。先复述你理解的目标、用途与交付物，再开始提问。',
  '能自己查的（仓库、文档、历史会话）先查，只问答案会改变做法的问题。',
  '用 `negotiate_ask` 提问：默认只问 1 个最关键的；只有彼此独立且都卡住下一步时才 2–3 个，最多 3 个。',
  '每题给 2–4 个具体选项，第一个是推荐值；选项要具体到能直接开工。另给 `topic`、`kind`、`impact` 与可选的 `focus`。',
  '`impact` 只有 `changes-output` 会被保留；写 `changes-wording` 或 `nice-to-know` 的题会被工具丢弃。',
  '`kind=goal` 的题只在动手前问；一旦开始写文件，这类题会被丢弃。',
  '拿到答案后，用 `negotiate_challenge` 把互相矛盾的答案、需要权衡的选择和仍不明确的点交回面板，让用户来回修改。',
  '最多两轮提问；第二轮之后必须交需求卡，宁可带写明的假设开工。',
  '用户说「你定 / 随便 / 都行」时立刻替他定，写进关键假设，不再问第二遍。',
  '用户说「别问了，直接做」时停止协商，把这句记成假设后开工。',
  '用 `negotiate_brief` 提交需求卡：目标 / 交付物 / 必须满足 / 明确不做 / 关键假设 / 验收方式 / 验收清单（3–5 条可勾选）/ 待定项。',
  '验收清单写进 `checklist`，条目必须能被第三方独立勾选，不要写「好看」「快」这类口号。',
  '协商阶段只读不写：不写文件、不改代码、不跑构建、不生成交付物。',
  '只有 `negotiate_brief` 返回 `approved=true` 才完成协商；`needs_more` 再问一轮并重新提交。',
  '批准之后当前会话会被归档，最终需求卡作为首条消息发进一个新会话，后续施工在新会话里进行。',
  '执行中的追问、对上次结果的小修改，不重走协商流程。',
].join('\n')

function approvedSection(card, assessment) {
  const gate = assessment && assessment.ok === false
    ? '\n验收条目尚未全部可独立勾选；完成前逐条说明实际结果。'
    : ''
  return [
    '本会话处于需求协商模式。下面是用户批准过的需求卡，照它施工。',
    '换对象、换交付物、说「下一个」「再来一个」都是新任务，必须重新协商。',
    '对上一次结果的修改与追问直接做，不必重新确认。',
    '发现与新信息冲突时，先说明冲突与建议，再动手。',
    `完成时按验收清单逐条说明做没做到。${gate}`,
    '',
    '--- 已批准需求卡 ---',
    card,
    '--- 需求卡结束 ---',
  ].join('\n')
}

function clampText(value, max) {
  const text = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : ''
  return text.length > max ? `${text.slice(0, max)}…（内容过长，已截断）` : text
}

function textBlock(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : '' }]
}

function normalizeQuestions(input) {
  const raw = Array.isArray(input) ? input : []
  const questions = []
  const note = []
  for (const item of raw) {
    if (questions.length >= MAX_QUESTIONS) {
      note.push('问题数超过上限，多余的已丢弃。')
      break
    }
    const record = item && typeof item === 'object' ? item : {}
    const impact = IMPACT_VALUES.includes(record.impact) ? record.impact : 'changes-output'
    if (impact !== 'changes-output') {
      note.push(`题「${String(record.title || record.question || '').slice(0, 30)}」被丢弃：impact=${impact} 不改变做法。`)
      continue
    }
    const kind = KIND_VALUES.includes(record.kind) ? record.kind : 'context'
    const question = clampText(record.question, 600)
    if (question === '') {
      note.push('空问题已丢弃。')
      continue
    }
    const options = (Array.isArray(record.options) ? record.options : [])
      .map(option => ({
        label: clampText(option && typeof option === 'object' ? option.label : option, 160),
        description: clampText(option && typeof option === 'object' ? option.description : '', 300),
      }))
      .filter(option => option.label !== '')
      .slice(0, MAX_OPTIONS)
    questions.push({
      id: `q${questions.length + 1}`,
      title: clampText(record.title, 80),
      question,
      detail: clampText(record.detail, 1200),
      kind,
      impact,
      topic: clampText(record.topic, 80),
      options,
      allowCustom: record.allowCustom !== false,
    })
  }
  return { ok: questions.length > 0, questions, note: note.join(' ') }
}

function normalizeAnswers(input) {
  if (!Array.isArray(input)) return []
  return input.slice(0, MAX_QUESTIONS).map((item, index) => {
    const record = item && typeof item === 'object' ? item : {}
    return {
      id: clampText(record.id, 40) || `q${index + 1}`,
      selected: (Array.isArray(record.selected) ? record.selected : [])
        .map(value => clampText(value, 300))
        .filter(value => value !== '')
        .slice(0, MAX_OPTIONS),
      custom: clampText(record.custom, 2000),
    }
  })
}

function cardFrom(args) {
  const brief = clampText(args?.brief, MAX_BRIEF_CHARS)
  const checklist = (Array.isArray(args?.checklist) ? args.checklist : [])
    .map(item => clampText(typeof item === 'string' ? item : '', 300))
    .filter(item => item !== '')
    .slice(0, MAX_CHECKLIST)
  const open = (Array.isArray(args?.open) ? args.open : [])
    .map(item => clampText(typeof item === 'string' ? item : '', 300))
    .filter(item => item !== '')
    .slice(0, MAX_CHECKLIST)
  const assumptions = (Array.isArray(args?.assumptions) ? args.assumptions : [])
    .map(item => clampText(typeof item === 'string' ? item : '', 300))
    .filter(item => item !== '')
    .slice(0, MAX_CHECKLIST)
  const parts = [brief]
  if (assumptions.length > 0) parts.push(`\n**关键假设**\n${assumptions.map(item => `- ${item}`).join('\n')}`)
  if (open.length > 0) parts.push(`\n**待定**\n${open.map(item => `- ${item}`).join('\n')}`)
  if (checklist.length > 0) parts.push(`\n**验收清单**\n${checklist.map(item => `- [ ] ${item}`).join('\n')}`)
  return parts.join('\n')
}

function reviewDetail(card, questions) {
  const asked = (Array.isArray(questions) ? questions : [])
    .slice(0, 8)
    .map(item => `- ${clampText(item?.question ?? item, 200)}`)
    .join('\n')
  return asked === '' ? card : `${card}\n\n---\n这一轮问过：\n${asked}`
}

function recentDigest(cards) {
  const list = Array.isArray(cards) ? cards.slice(0, MAX_DIGEST_CARDS) : []
  if (list.length === 0) return ''
  const lines = list.map(card => {
    const title = clampText(card?.title || '需求卡', 60).replace(/\s+/g, ' ')
    const date = typeof card?.approvedAt === 'number'
      ? new Date(card.approvedAt).toISOString().slice(0, 10)
      : '未知日期'
    const body = clampText(card?.brief || '', DIGEST_CHARS).replace(/\s+/g, ' ')
    return `- ${title}（${date}）：${body}`
  })
  return `\n\n以下是最近批准过的需求卡，只作参考：已定的事不要再问；它们不是本次任务的需求。\n${lines.join('\n')}`
}

const VAGUE_TERMS = ['好看', '美观', '高级', '友好', '流畅', '高效', '合理', '优化好', '快一点', '更好', 'nice', 'good', 'fast', 'better', 'clean']
const NEGATION = /(不[要做用]|禁止|排除|别|无需|不要|not\s|no\s|without|exclude)/iu
const AFFIRMATION = /(要[做用]|使用|采用|包含|保留|with|include|use)/iu
// Review labels are a wire contract with the Client panel; keep them in one place here.
const REVIEW = Object.freeze({ approve: '确认开工', again: '还要再问', edit: '我自己改' })

function detectConflicts(answers, questions) {
  const issues = []
  const byId = new Map((Array.isArray(questions) ? questions : []).map(item => [item?.id, item]))
  const groups = new Map()
  for (const answer of normalizeAnswers(answers)) {
    const question = byId.get(answer.id)
    const topic = typeof question?.topic === 'string' ? question.topic.trim() : ''
    if (topic === '') continue
    const value = [...answer.selected, answer.custom].filter(Boolean).join(' / ')
    if (value === '') continue
    if (!groups.has(topic)) groups.set(topic, [])
    groups.get(topic).push(value)
  }
  for (const [topic, values] of groups) {
    if (values.length > 1 && new Set(values).size > 1) {
      issues.push({
        code: 'TOPIC_CONFLICT', severity: 'error',
        message: `「${topic}」收到互相不同的答案：${values.join('；')}`,
      })
    }
  }
  // Judge each answer value on its own. A single sentence such as「不要做X」contains
  // both「不要」and「要做」as substrings; treating the concatenated text as one string
  // would report a conflict that does not exist. A real conflict needs one value that
  // only negates and another that only affirms.
  const values = normalizeAnswers(answers)
    .flatMap(answer => [...answer.selected, answer.custom])
    .map(value => String(value).trim())
    .filter(value => value !== '')
  const negatives = values.filter(value => NEGATION.test(value))
  const positives = values.filter(value => !NEGATION.test(value) && AFFIRMATION.test(value))
  if (negatives.length > 0 && positives.length > 0) {
    issues.push({
      code: 'MIXED_NEGATION', severity: 'warn',
      message: '答案里同时出现「要做」与「不要做」的表述，需要确认边界。',
    })
  }
  return issues
}

function assessImplementability(brief, checklist, open) {
  const body = typeof brief === 'string' ? brief : ''
  const items = Array.isArray(checklist) ? checklist.filter(item => typeof item === 'string' && item.trim() !== '') : []
  const issues = []
  let score = 0

  if (/目标|要做|解决|目的|goal/i.test(body)) score += 30
  else issues.push({ code: 'NO_GOAL', severity: 'error', message: '需求卡缺少明确目标。' })

  if (/交付物|产物|输出|结果|文件|页面|deliverable/i.test(body)) score += 25
  else issues.push({ code: 'NO_DELIVERABLE', severity: 'error', message: '需求卡缺少明确交付物。' })

  if (/验收|完成标准|成功标准|通过|acceptance/i.test(body)) score += 20
  else issues.push({ code: 'NO_CRITERIA', severity: 'warn', message: '需求卡缺少验收方式的文字说明。' })

  const good = items.filter(item => {
    const text = item.trim()
    const vague = VAGUE_TERMS.some(term => text.toLowerCase().includes(term))
    const concrete = /\d|[\\/]|\.|[A-Za-z]{3}/u.test(text)
    return concrete && !vague
  })
  if (items.length === 0) {
    issues.push({ code: 'NO_CHECKLIST', severity: 'error', message: '需求卡没有验收清单。' })
  } else {
    score += Math.round((good.length / items.length) * 25)
    for (const item of items) {
      if (VAGUE_TERMS.some(term => item.toLowerCase().includes(term))) {
        issues.push({
          code: 'VAGUE_CRITERION', severity: 'warn',
          message: `验收条目可能不可独立勾选：「${item.trim().slice(0, 60)}」`,
        })
      }
    }
  }
  if (Array.isArray(open) && open.length > 3) {
    issues.push({ code: 'TOO_MANY_OPEN', severity: 'warn', message: '待定项超过 3 条，建议先收敛。' })
  }
  return { ok: !issues.some(issue => issue.severity === 'error'), score, issues }
}

function viewOf(record) {
  if (!record || typeof record !== 'object') {
    return { enabled: false, brief: '', approvedAt: null, approved: false, round: 0 }
  }
  const brief = typeof record.brief === 'string' ? record.brief : ''
  const approvedAt = typeof record.approvedAt === 'number' ? record.approvedAt : null
  return {
    enabled: record.enabled === true,
    brief,
    approvedAt: brief === '' ? null : approvedAt,
    approved: brief !== '' && approvedAt !== null,
    round: Number.isInteger(record.round) ? record.round : 0,
    checklist: Array.isArray(record.checklist) ? record.checklist : [],
    open: Array.isArray(record.open) ? record.open : [],
    assumptions: Array.isArray(record.assumptions) ? record.assumptions : [],
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
  }
}

function createStore() {
  const dir = join(dshHome(), 'prompt-enhancer', 'negotiation')
  const file = join(dir, 'state.json')
  const cardsFile = join(dir, 'cards.json')
  const data = { records: {}, cards: [], loaded: false }
  const runtime = { chain: Promise.resolve(), lastError: null }

  function load() {
    if (data.loaded) return
    data.loaded = true
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      const records = parsed?.records && typeof parsed.records === 'object' && !Array.isArray(parsed.records)
        ? parsed.records : {}
      for (const [key, value] of Object.entries(records)) {
        if (value && typeof value === 'object') data.records[key] = viewOf(value)
      }
      const entries = Object.entries(data.records).sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
      for (const [key] of entries.slice(MAX_RECORDS)) delete data.records[key]
    } catch {
      data.records = {}
    }
    try {
      const parsed = JSON.parse(readFileSync(cardsFile, 'utf8'))
      data.cards = Array.isArray(parsed?.cards) ? parsed.cards.slice(0, MAX_CARDS) : []
    } catch {
      data.cards = []
    }
  }

  /** Atomically write a candidate snapshot; report per-file success instead of swallowing errors. */
  function persist(source) {
    const write = (target, body) => {
      const temp = `${target}.${process.pid}.${Date.now().toString(36)}.tmp`
      try {
        writeFileSync(temp, JSON.stringify(body, null, 2), 'utf8')
        renameSync(temp, target)
        return true
      } catch (error) {
        console.error('[prompt-enhancer:negotiation] failed to persist:', error)
        try { if (existsSync(temp)) renameSync(temp, `${temp}.failed`) } catch { /* best effort */ }
        return false
      }
    }
    let stateOk = false
    let cardsOk = false
    try {
      mkdirSync(dir, { recursive: true })
      stateOk = write(file, { records: source.records })
      cardsOk = write(cardsFile, { cards: source.cards })
    } catch (error) {
      console.error('[prompt-enhancer:negotiation] failed to create state directory:', error)
    }
    return { ok: stateOk && cardsOk, stateOk, cardsOk }
  }

  /**
   * Apply a change to a candidate copy and commit only after both files are saved.
   * A failed state.json write rejects the caller and keeps the in-memory data unchanged.
   * `detailed` returns `{ value, persist }` so the approval path can surface a partial
   * (state-only) success to the user.
   */
  function mutate(change, detailed = false, sessionId = '') {
    const result = runtime.chain.then(async () => {
      load()
      const candidate = { records: { ...data.records }, cards: [...data.cards] }
      const value = change(candidate)
      const saved = persist(candidate)
      if (!saved.stateOk) {
        const error = new Error('negotiation state could not be saved')
        error.code = 'persist-failed'
        error.persist = saved
        runtime.lastError = { code: 'persist-failed', sessionId, at: Date.now() }
        throw error
      }
      data.records = candidate.records
      data.cards = candidate.cards
      runtime.lastError = null
      return detailed ? { value, persist: saved } : value
    })
    runtime.chain = result.then(() => undefined, error => {
      console.error('[prompt-enhancer:negotiation] state write failed:', error)
      return undefined
    })
    return result
  }

  return {
    load,
    peek(sessionId) { load(); return viewOf(data.records[sessionId]) },
    digest() { load(); return recentDigest(data.cards) },
    cards() { load(); return data.cards },
    lastError() { return runtime.lastError },
    set(sessionId, patch) {
      return mutate(data => {
        const next = { ...viewOf(data.records[sessionId]), ...patch, updatedAt: Date.now() }
        if (next.brief === '') next.approvedAt = null
        data.records[sessionId] = next
        return viewOf(next)
      }, false, sessionId)
    },
    clear(sessionId) {
      return mutate(data => {
        delete data.records[sessionId]
        return viewOf(undefined)
      }, false, sessionId)
    },
    approve(sessionId, card, args) {
      return mutate(data => {
        const at = Date.now()
        const next = {
          enabled: viewOf(data.records[sessionId]).enabled,
          brief: card, approvedAt: at, round: 0,
          checklist: Array.isArray(args?.checklist) ? args.checklist.slice(0, MAX_CHECKLIST) : [],
          open: Array.isArray(args?.open) ? args.open.slice(0, MAX_CHECKLIST) : [],
          assumptions: Array.isArray(args?.assumptions) ? args.assumptions.slice(0, MAX_CHECKLIST) : [],
          updatedAt: at,
        }
        data.records[sessionId] = next
        data.cards.unshift({
          id: `${at}-${sessionId}`,
          title: clampText(args?.title || TITLE, 60),
          brief: card, approvedAt: at,
        })
        data.cards = data.cards.slice(0, MAX_CARDS)
        return viewOf(next)
      }, true, sessionId)
    },
    /** Copy an approved record to the handed-off session without duplicating card history. */
    adopt(sessionId, source) {
      return mutate(data => {
        const at = Date.now()
        const next = {
          enabled: true,
          brief: source.brief, approvedAt: at, round: 0,
          checklist: Array.isArray(source.checklist) ? source.checklist.slice(0, MAX_CHECKLIST) : [],
          open: Array.isArray(source.open) ? source.open.slice(0, MAX_CHECKLIST) : [],
          assumptions: Array.isArray(source.assumptions) ? source.assumptions.slice(0, MAX_CHECKLIST) : [],
          updatedAt: at,
        }
        data.records[sessionId] = next
        return viewOf(next)
      }, true, sessionId)
    },
  }
}

function slugify(text) {
  return String(text || '需求卡')
    .replace(/[<>:"\\/|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || '需求卡'
}

function writeCardFile(cwd, title, card, sessionId) {
  if (typeof cwd !== 'string' || cwd === '') return ''
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  const base = slugify(title)
  const dir = join(cwd, '.dsh', 'prompt-enhancer')
  let target = join(dir, `card-${stamp}-${base}.md`)
  try {
    mkdirSync(dir, { recursive: true })
    for (let index = 2; existsSync(target) && index < 1000; index += 1) {
      target = join(dir, `card-${stamp}-${base}-${index}.md`)
    }
    const body = [
      `# ${title}`, '',
      `- 批准时间：${now.toISOString()}`,
      `- 会话：${sessionId}`, '',
      card.replace(/^#\s+[^\n]+\n+/, ''), '',
    ].join('\n')
    const temp = `${target}.${process.pid}.${Date.now().toString(36)}.tmp`
    writeFileSync(temp, body, 'utf8')
    renameSync(temp, target)
    return target
  } catch (error) {
    console.error('[prompt-enhancer:negotiation] card file write failed:', error)
    return ''
  }
}

function createInterviewer(store) {
  const runtime = { pendings: new Map(), seen: new Map(), counter: 0 }

  function touch(sessionId) {
    if (typeof sessionId === 'string' && sessionId !== '') runtime.seen.set(sessionId, Date.now())
  }

  function alive(sessionId) {
    const at = runtime.seen.get(sessionId)
    return typeof at === 'number' && Date.now() - at < CLIENT_GRACE_MS
  }

  function settle(sessionId, status, extra = {}) {
    const pending = runtime.pendings.get(sessionId)
    if (!pending) return false
    clearTimeout(pending.timer)
    runtime.pendings.delete(sessionId)
    touch(sessionId)
    pending.resolve({ status, answers: extra.answers ?? [], note: extra.note ?? '', ...extra })
    return true
  }

  function ask(sessionId, payload, exec, timeoutMs) {
    const view = store.peek(sessionId)
    if (view.enabled !== true) {
      return Promise.resolve({ status: 'off', answers: [], note: '本会话未开启需求协商。' })
    }
    if (runtime.pendings.has(sessionId)) {
      return Promise.resolve({ status: 'busy', answers: [], note: '本会话已有一组问题在等待回答。' })
    }
    if (alive(sessionId)) {
      return new Promise(resolve => {
        runtime.counter += 1
        const id = `ask-${Date.now().toString(36)}-${runtime.counter.toString(36)}`
        const timer = setTimeout(() => {
          settle(sessionId, 'timeout', { note: '用户一直没有回答；本轮不施工，把问题贴到回复里等用户。' })
        }, timeoutMs)
        timer.unref?.()
        runtime.pendings.set(sessionId, { id, payload, createdAt: Date.now(), resolve, timer })
      })
    }
    return legacyAsk(sessionId, payload, exec)
  }

  async function legacyAsk(sessionId, payload, exec) {
    const service = exec?.agent?.ctx?.get?.('userQuestions') ?? undefined
    const questions = Array.isArray(payload?.questions) ? payload.questions : []
    if (!service || typeof service.ask !== 'function' || questions.length === 0 || !exec?.agent) {
      return { status: 'no_client', answers: [], note: '没有可用面板，也没有原生提问通道。把问题贴在回复里等用户。' }
    }
    const answers = []
    for (const question of questions) {
      try {
        const reply = await service.ask({
          questions: [{
            id: question.id,
            question: question.title ? `${question.title}：${question.question}` : question.question,
            detail: question.detail,
            header: question.title,
            options: (question.options || []).map(option => ({ label: option.label, description: option.description })),
          }],
          agent: exec.agent,
        })
        const item = reply?.answers?.[0]
        if (item) answers.push(normalizeAnswers([item])[0])
      } catch {
        return { status: 'no_client', answers: [], note: '原生提问通道不可用；把问题贴在回复里等用户。' }
      }
    }
    return { status: 'answered', answers, note: '通过原生提问通道逐题收集；本轮不在面板里展示。' }
  }

  function answer(sessionId, id, answers) {
    const pending = runtime.pendings.get(sessionId)
    if (!pending || pending.id !== id) return false
    return settle(sessionId, 'answered', { answers: normalizeAnswers(answers) })
  }

  function cancel(sessionId, id, reason) {
    const pending = runtime.pendings.get(sessionId)
    if (!pending || pending.id !== id) return false
    const status = reason === 'skipped' ? 'skipped' : (reason === 'needs_more' ? 'needs_more' : 'dismissed')
    const note = status === 'skipped'
      ? '这是「你定」：用推荐默认值补假设后开工。'
      : (status === 'needs_more' ? '用户要求继续协商；不要施工，再问一轮并重新提交需求卡。' : '这是中断，不是拒绝；本轮结束。')
    return settle(sessionId, status, { note })
  }

  function pendingView(sessionId) {
    const pending = runtime.pendings.get(sessionId)
    if (!pending) return null
    return { id: pending.id, kind: pending.payload?.kind || 'questions', createdAt: pending.createdAt, ...pending.payload }
  }

  function waiting() {
    return [...runtime.pendings.entries()]
      .map(([session, pending]) => ({
        session, id: pending.id, kind: pending.payload?.kind || 'questions',
        createdAt: pending.createdAt,
        count: Array.isArray(pending.payload?.questions) ? pending.payload.questions.length : 1,
      }))
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  return {
    ask, answer, cancel, touch, pendingView, waiting,
    closeAll(reason) {
      for (const sessionId of [...runtime.pendings.keys()]) {
        settle(sessionId, reason === 'unloaded' ? 'dismissed' : reason, { note: '插件已卸载，等待已结束。' })
      }
    },
  }
}

function sessionIdOf(ctx, raw) {
  if (typeof raw !== 'string' || raw === '') return ''
  try {
    return ctx.get('sessions')?.get(raw) ? raw : ''
  } catch {
    return ''
  }
}

function workingDirOf(ctx, sessionId) {
  try {
    const session = ctx.get('sessions')?.get(sessionId)
    const cwd = ctx.get('workingDirectory')?.get?.(session)
    return typeof cwd === 'string' ? cwd : ''
  } catch {
    return ''
  }
}

function sectionContextId(context) {
  const candidate = context?.session?.id ?? context?.agent?.session?.id ?? context?.sessionId
  return typeof candidate === 'string' ? candidate : ''
}

/** Register all negotiation surface on the owning plugin context. */
export function applyNegotiation(ctx) {
  const store = createStore()
  store.load()
  const interviewer = createInterviewer(store)
  const askedQuestions = new WeakMap()
  /** Last workspace card-file result, read through GET /state so the panel can warn. */
  let lastCardWrite = { sessionId: '', ok: true, at: 0 }

  ctx.effect(() => () => interviewer.closeAll('unloaded'))

  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    text: context => {
      const sessionId = sectionContextId(context)
      if (sessionId === '') return ''
      const entry = store.peek(sessionId)
      if (entry.enabled !== true) return ''
      if (entry.approved && entry.brief !== '') {
        const assessment = assessImplementability(entry.brief, entry.checklist, entry.open)
        return approvedSection(entry.brief, assessment) + store.digest()
      }
      return PROTOCOL + store.digest()
    },
  }))

  const askOutput = {
    schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: STATUS_VALUES },
        answers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              selected: { type: 'array', items: { type: 'string' } },
              custom: { type: 'string' },
            },
            required: ['id', 'selected', 'custom'],
            additionalProperties: false,
          },
        },
        note: { type: 'string' },
      },
      required: ['status', 'answers', 'note'],
      additionalProperties: false,
    },
    render(args, value) {
      const questions = askedQuestions.get(args) ?? []
      const listed = questions.map(question => `【${question.title || question.id}】${question.question}`).join('\n')
      const result = value && typeof value === 'object' ? value : {}
      return textBlock(`${result.note || ''}\n状态：${result.status || 'unknown'}\n${listed}`.trim())
    },
  }

  ctx.effect(() => ctx.tools.register({
    name: 'negotiate_ask',
    description: 'Ask the user to resolve requirement ambiguities through a per-question negotiation panel. Only questions whose answer changes the work are kept.',
    parameters: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          description: '1–3 questions with title, question, topic, kind, impact and 2–4 concrete options.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              question: { type: 'string' },
              detail: { type: 'string' },
              topic: { type: 'string' },
              kind: { type: 'string', enum: KIND_VALUES },
              impact: { type: 'string', enum: IMPACT_VALUES },
              options: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { label: { type: 'string' }, description: { type: 'string' } },
                  required: ['label'], additionalProperties: false,
                },
              },
              allowCustom: { type: 'boolean' },
            },
            required: ['question'], additionalProperties: false,
          },
        },
        mode: { type: 'string', enum: ['quick', 'full'] },
        focus: { type: 'string' },
      },
      required: ['questions'], additionalProperties: false,
    },
    output: askOutput,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id ?? ''
      const normalized = normalizeQuestions(args?.questions)
      if (!normalized.ok) return { status: 'invalid', answers: [], note: normalized.note || '没有有效问题。' }
      let questions = normalized.questions
      let note = normalized.note
      if (args?.mode === 'quick' && questions.length > 1) {
        note = `${note} 快问模式只问 1 题，${questions.length - 1} 题已丢弃。`.trim()
        questions = questions.slice(0, 1)
      }
      if (typeof args?.focus === 'string' && args.focus !== '') note = `${note} 只问：${clampText(args.focus, 80)}`.trim()
      const shown = questions.map(question => ({ ...question, focus: clampText(args?.focus, 80) }))
      askedQuestions.set(args, shown)
      const view = store.peek(sessionId)
      let result
      if (view.enabled === true && view.round >= 2 && questions.some(question => question.kind === 'goal')) {
        result = { status: 'invalid', answers: [], note: '已达两轮上限且会话已开工，目标类问题已丢弃。' }
      } else {
        result = await interviewer.ask(sessionId, {
          kind: 'questions', title: TITLE, questions: shown,
          mode: args?.mode === 'quick' ? 'quick' : 'full',
          focus: clampText(args?.focus, 80), round: view.round + 1,
        }, exec, DEFAULT_TIMEOUT_MS)
      }
      if (result.status === 'answered') {
        await store.set(sessionId, { round: view.round + 1 })
        const conflicts = detectConflicts(result.answers, shown)
        const conflictNote = conflicts.map(issue => `${issue.severity === 'error' ? '冲突' : '提醒'}：${issue.message}`).join(' ')
        result = { ...result, note: [result.note, conflictNote].filter(Boolean).join(' ') }
      }
      return result
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'negotiate_challenge',
    description: 'Bring contradictions, trade-offs and remaining unknowns back to the user for another round before finalizing the requirement card.',
    parameters: {
      type: 'object',
      properties: {
        tensions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              question: { type: 'string' },
              detail: { type: 'string' },
              topic: { type: 'string' },
              options: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { label: { type: 'string' }, description: { type: 'string' } },
                  required: ['label'], additionalProperties: false,
                },
              },
            },
            required: ['question'], additionalProperties: false,
          },
        },
        focus: { type: 'string' },
      },
      required: ['tensions'], additionalProperties: false,
    },
    output: askOutput,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id ?? ''
      const normalized = normalizeQuestions(
        (Array.isArray(args?.tensions) ? args.tensions : []).map(item => ({ ...item, kind: 'context', impact: 'changes-output' })),
      )
      if (!normalized.ok) return { status: 'invalid', answers: [], note: '没有需要回问的矛盾或权衡。' }
      const shown = normalized.questions
      askedQuestions.set(args, shown)
      const result = await interviewer.ask(sessionId, {
        kind: 'challenge', title: '再想一层', questions: shown, focus: clampText(args?.focus, 80),
      }, exec, DEFAULT_TIMEOUT_MS)
      const view = store.peek(sessionId)
      if (result.status === 'answered') await store.set(sessionId, { round: view.round + 1 })
      return result
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'negotiate_brief',
    description: 'Submit the final requirement card for user confirmation. Only an explicit approval completes the negotiation and hands it to a new conversation.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        brief: { type: 'string' },
        checklist: { type: 'array', items: { type: 'string' } },
        open: { type: 'array', items: { type: 'string' } },
        assumptions: { type: 'array', items: { type: 'string' } },
        questions: { type: 'array', items: { type: 'object' } },
      },
      required: ['brief'], additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          approved: { type: 'boolean' },
          action: { type: 'string', enum: ACTION_VALUES },
          feedback: { type: 'string' },
          note: { type: 'string' },
          cardPath: { type: 'string' },
          assessment: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              score: { type: 'number' },
              issues: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    code: { type: 'string' },
                    severity: { type: 'string' },
                    message: { type: 'string' },
                  },
                  required: ['code', 'severity', 'message'], additionalProperties: false,
                },
              },
            },
            required: ['ok', 'score', 'issues'], additionalProperties: false,
          },
        },
        required: ['approved', 'action', 'feedback', 'note', 'cardPath', 'assessment'],
        additionalProperties: false,
      },
      render(args, value) {
        const result = value && typeof value === 'object' ? value : {}
        const lines = [`需求卡：${result.approved === true ? '已批准，将转入新会话' : '未批准，不要施工'}`, result.note || '']
        if (Array.isArray(result.assessment?.issues)) {
          for (const issue of result.assessment.issues) lines.push(`${issue.severity}：${issue.message}`)
        }
        if (result.cardPath) lines.push(`需求卡已落盘：${result.cardPath}`)
        return textBlock(lines.filter(Boolean).join('\n'))
      },
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id ?? ''
      const brief = clampText(args?.brief, MAX_BRIEF_CHARS)
      const checklist = (Array.isArray(args?.checklist) ? args.checklist : []).map(item => clampText(item, 300)).filter(Boolean)
      const open = (Array.isArray(args?.open) ? args.open : []).map(item => clampText(item, 300)).filter(Boolean)
      const assessment = assessImplementability(brief, checklist, open)
      const empty = {
        approved: false, action: 'invalid', feedback: '', note: '空需求卡。', cardPath: '', assessment,
      }
      if (brief === '') return empty
      const view = store.peek(sessionId)
      if (view.enabled !== true) {
        return {
          approved: true, action: 'off', feedback: '', note: '会话未开启协商，按理解执行。', cardPath: '', assessment,
        }
      }
      const card = cardFrom(args)
      const result = await interviewer.ask(sessionId, {
        kind: 'review', title: '需求卡确认',
        question: '这份需求卡可以开工吗？',
        detail: reviewDetail(card, Array.isArray(args?.questions) ? args.questions : []),
        card, assessment,
        options: [
          { label: REVIEW.approve, description: '批准这张卡，转入新会话开始施工' },
          { label: REVIEW.again, description: '回到协商，继续追问' },
          { label: REVIEW.edit, description: '在下方文本域写下要改的内容' },
        ],
        allowCustom: true,
      }, exec, DEFAULT_TIMEOUT_MS)

      const selected = result.answers?.find(answer => answer.id === 'review')
      const chosen = Array.isArray(selected?.selected) ? selected.selected : []
      const custom = typeof selected?.custom === 'string' ? selected.custom : ''
      let action = result.status
      if (result.status === 'answered') {
        action = chosen.includes(REVIEW.approve) && custom.trim() === '' ? 'approved' : 'needs_more'
      }
      const feedback = custom !== '' ? custom : chosen.filter(item => item !== REVIEW.approve).join(' / ')
      if (action !== 'approved') {
        return {
          approved: false, action, feedback, note: result.note || '需求卡未批准，不要施工。', cardPath: '', assessment,
        }
      }
      let saved
      try {
        saved = await store.approve(sessionId, card, args)
      } catch (error) {
        if (error && error.code === 'persist-failed') {
          return {
            approved: false, action: 'storage-error', feedback: '',
            note: '需求卡状态写入失败，未批准，也不要施工。请稍后重新提交需求卡。',
            cardPath: '', assessment,
          }
        }
        throw error
      }
      const cardPath = writeCardFile(
        workingDirOf(ctx, sessionId), clampText(args?.title || TITLE, 60), card, sessionId,
      )
      lastCardWrite = { sessionId, ok: cardPath !== '', at: Date.now() }
      const notes = ['需求卡已批准。当前会话将归档，最终需求会发进一个新会话。']
      if (saved.persist && saved.persist.cardsOk === false) {
        notes.push('批准状态已保存，但卡片历史副本写入失败。')
      }
      if (cardPath === '') {
        notes.push('工作区需求卡副本写入失败，请检查 .dsh/prompt-enhancer 目录。')
      }
      return {
        approved: true, action: 'approved', feedback: '',
        note: notes.join(' '), cardPath, assessment,
      }
    },
  }))

  ctx.inject(['webServer', 'connection'], child => {
    const routes = [
      {
        path: `${NEGOTIATION_BASE}/state`, method: 'GET',
        run: (ctxRef, req, res) => {
          const session = sessionIdOf(ctxRef, new URL(req.url || '/', 'http://localhost').searchParams.get('session'))
          const view = store.peek(session)
          sendJson(res, 200, {
            ok: true, session, enabled: view.enabled, approved: view.approved,
            approvedAt: view.approvedAt, brief: view.brief, round: view.round,
            cwd: workingDirOf(ctxRef, session),
            assessment: assessImplementability(view.brief, view.checklist, view.open),
            lastError: store.lastError(),
            cardFileWarning: lastCardWrite.sessionId === session && lastCardWrite.ok === false,
          })
        },
      },
      {
        path: `${NEGOTIATION_BASE}/pending`, method: 'GET',
        run: (ctxRef, req, res) => {
          const session = sessionIdOf(ctxRef, new URL(req.url || '/', 'http://localhost').searchParams.get('session'))
          interviewer.touch(session)
          const view = store.peek(session)
          sendJson(res, 200, {
            ok: true, session, enabled: view.enabled, approved: view.approved,
            pending: interviewer.pendingView(session),
          })
        },
      },
      {
        path: `${NEGOTIATION_BASE}/answer`, method: 'POST',
        run: async (ctxRef, req, res) => {
          const body = await readJsonBody(req, MAX_BODY_BYTES)
          const session = sessionIdOf(ctxRef, body.session)
          if (session === '' || !interviewer.answer(session, body.id, body.answers)) {
            sendFailure(res, HTTP_STATUS.conflict, 'no-pending', 'No matching pending question.')
            return
          }
          sendJson(res, 200, { ok: true })
        },
      },
      {
        path: `${NEGOTIATION_BASE}/cancel`, method: 'POST',
        run: async (ctxRef, req, res) => {
          const body = await readJsonBody(req, MAX_BODY_BYTES)
          const session = sessionIdOf(ctxRef, body.session)
          if (session === '' || !interviewer.cancel(session, body.id, body.reason)) {
            sendFailure(res, HTTP_STATUS.conflict, 'no-pending', 'No matching pending question.')
            return
          }
          sendJson(res, 200, { ok: true })
        },
      },
      {
        path: `${NEGOTIATION_BASE}/toggle`, method: 'POST',
        run: async (ctxRef, req, res) => {
          const body = await readJsonBody(req, MAX_BODY_BYTES)
          const session = sessionIdOf(ctxRef, body.session)
          if (session === '') {
            sendFailure(res, HTTP_STATUS.badRequest, 'bad-session', 'Unknown session.')
            return
          }
          const view = await store.set(session, { enabled: body.enabled === true })
          sendJson(res, 200, { ok: true, enabled: view.enabled })
        },
      },
      {
        path: `${NEGOTIATION_BASE}/clear`, method: 'POST',
        run: async (ctxRef, req, res) => {
          const body = await readJsonBody(req, MAX_BODY_BYTES)
          const session = sessionIdOf(ctxRef, body.session)
          if (session === '') {
            sendFailure(res, HTTP_STATUS.badRequest, 'bad-session', 'Unknown session.')
            return
          }
          await store.clear(session)
          sendJson(res, 200, { ok: true })
        },
      },
      {
        // Migrate the approved record to the session created by the handoff, so
        // systemPrompt.section keeps constraining work in the new conversation.
        path: `${NEGOTIATION_BASE}/adopt`, method: 'POST',
        run: async (ctxRef, req, res) => {
          const body = await readJsonBody(req, MAX_BODY_BYTES)
          const target = sessionIdOf(ctxRef, body.session)
          const from = sessionIdOf(ctxRef, body.from)
          if (target === '' || from === '' || target === from) {
            sendFailure(res, HTTP_STATUS.badRequest, 'bad-session', 'Unknown target or source session.')
            return
          }
          const source = store.peek(from)
          if (source.approved !== true || source.brief === '') {
            sendFailure(res, HTTP_STATUS.conflict, 'not-approved', 'Source session has no approved card.')
            return
          }
          const existing = store.peek(target)
          if (existing.approved === true && existing.brief === source.brief) {
            sendJson(res, 200, { ok: true, enabled: true, approved: true, reused: true })
            return
          }
          try {
            const view = await store.adopt(target, source)
            sendJson(res, 200, { ok: true, enabled: view.enabled, approved: view.approved })
          } catch (error) {
            if (error && error.code === 'persist-failed') {
              sendFailure(res, HTTP_STATUS.internal, 'persist-failed', 'Approved state could not be saved.')
              return
            }
            throw error
          }
        },
      },
      {
        path: `${NEGOTIATION_BASE}/waiting`, method: 'GET',
        run: (_ctxRef, _req, res) => sendJson(res, 200, { ok: true, sessions: interviewer.waiting() }),
      },
      {
        path: `${NEGOTIATION_BASE}/health`, method: 'GET',
        run: (_ctxRef, _req, res) => sendJson(res, 200, {
          ok: true, version: '1.0.0',
          pending: interviewer.waiting().length, cards: store.cards().length,
          surfaces: { section: true, tools: 3, routes: routes.length },
        }),
      },
    ]
    for (const route of routes) {
      ctx.effect(() => registerSecureRoute(child, {
        kind: 'exact',
        path: route.path,
        handler: (req, res) => {
          if (req.method !== route.method) {
            sendFailure(res, HTTP_STATUS.methodNotAllowed, 'method-not-allowed', 'Method not allowed.')
            return
          }
          return route.run(ctx, req, res)
        },
      }, { label: `prompt-enhancer: ${route.method} ${route.path}` }))
    }
  })
}

export {
  ACTION_VALUES, PROTOCOL, assessImplementability, cardFrom, clampText,
  createStore, detectConflicts, normalizeAnswers, normalizeQuestions, recentDigest,
  reviewDetail, slugify, viewOf,
}
