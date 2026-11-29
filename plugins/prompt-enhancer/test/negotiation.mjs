/**
 * Branch checks for the right-click negotiation helpers.
 * Run: node plugins/prompt-enhancer/test/negotiation.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ACTION_VALUES, PROTOCOL, assessImplementability, cardFrom, clampText,
  createStore, detectConflicts, normalizeAnswers, normalizeQuestions, recentDigest,
  reviewDetail, slugify, viewOf,
} from '../negotiate.js'

const checks = []
const check = (name, fn) => {
  try { fn(); checks.push([name, true]) }
  catch (error) { checks.push([name, false, error]) }
}
const checkAsync = async (name, fn) => {
  try { await fn(); checks.push([name, true]) }
  catch (error) { checks.push([name, false, error]) }
}

check('impact filtering and id rewriting', () => {
  const result = normalizeQuestions([
    { question: '交付什么格式？', title: '交付物', impact: 'nice-to-know' },
    { question: '要不要登录？', title: '范围', impact: 'changes-output', options: [{ label: '要' }, { label: '不要' }] },
    { question: '', title: '空题' },
  ])
  assert.equal(result.questions.length, 1)
  assert.equal(result.questions[0].id, 'q1')
  assert.match(result.note, /nice-to-know/)
  assert.match(result.note, /空问题/)
})

check('question cap and option cap', () => {
  const result = normalizeQuestions(Array.from({ length: 8 }, (_, index) => ({ question: `第 ${index} 题` })))
  assert.equal(result.questions.length, 3)
  assert.match(result.note, /超过上限/)
})

check('answer normalization clamps fields', () => {
  const answers = normalizeAnswers([{ id: 'q1', selected: ['A', '', 'B'], custom: 'x'.repeat(3000) }])
  assert.equal(answers.length, 1)
  assert.deepEqual(answers[0].selected, ['A', 'B'])
  assert.ok(answers[0].custom.startsWith('x'.repeat(2000)))
  assert.match(answers[0].custom, /已截断/)
})

check('card builder appends assumptions, open items and checklist', () => {
  const card = cardFrom({
    brief: '做一个导出工具', assumptions: ['沿用现有样式'], open: ['导出目录待定'],
    checklist: ['PDF 能打开', '页数正确'],
  })
  assert.match(card, /\*\*关键假设\*\*/)
  assert.match(card, /- 沿用现有样式/)
  assert.match(card, /\*\*待定\*\*/)
  assert.match(card, /- \[ \] PDF 能打开/)
})

check('same-topic answers conflict is hard', () => {
  const conflicts = detectConflicts(
    [{ id: 'q1', selected: ['PDF'] }, { id: 'q2', selected: ['CSV'] }],
    [{ id: 'q1', topic: '交付物' }, { id: 'q2', topic: '交付物' }],
  )
  assert.ok(conflicts.some(item => item.code === 'TOPIC_CONFLICT' && item.severity === 'error'))
})

check('mixed negation is a warning', () => {
  const conflicts = detectConflicts(
    [{ id: 'q1', selected: ['不要改样式'] }, { id: 'q2', selected: ['采用现有样式'] }], [],
  )
  assert.ok(conflicts.some(item => item.code === 'MIXED_NEGATION' && item.severity === 'warn'))
})

check('one negating answer is not a mixed-negation conflict', () => {
  for (const phrase of ['不要做登录页', '无需使用旧样式', 'do not use the old style']) {
    const conflicts = detectConflicts([{ id: 'q1', selected: [phrase] }], [])
    assert.ok(!conflicts.some(item => item.code === 'MIXED_NEGATION'), `false positive for ${phrase}`)
  }
})

check('implementability blocks missing sections', () => {
  const result = assessImplementability('随便弄一下', [], [])
  assert.equal(result.ok, false)
  const codes = result.issues.map(item => item.code)
  for (const code of ['NO_GOAL', 'NO_DELIVERABLE', 'NO_CHECKLIST']) assert.ok(codes.includes(code))
})

check('implementability passes an actionable card', () => {
  const result = assessImplementability(
    '目标是导出月度报表，交付物是一个 8 页 A4 PDF，验收方式是逐页核对。',
    ['PDF 能打开', '页数为 8', '图注齐全'], [],
  )
  assert.equal(result.ok, true)
  assert.ok(result.score >= 75)
})

check('vague checklist item is flagged', () => {
  const result = assessImplementability(
    '目标是导出报表，交付物是 PDF，验收方式人工确认。', ['页面要好看'], [],
  )
  assert.ok(result.issues.some(item => item.code === 'VAGUE_CRITERION'))
})

check('an actionable English card passes implementability', () => {
  const result = assessImplementability(
    'Goal: export the monthly report. Deliverable: an 8 page A4 PDF. Acceptance: verify each page.',
    ['8 page PDF opens', 'each page is checked', 'captions are complete'], [],
  )
  assert.equal(result.ok, true)
  assert.ok(result.score >= 75)
})

check('view clears approval when brief is empty', () => {
  const view = viewOf({ enabled: true, brief: '', approvedAt: 123 })
  assert.equal(view.approved, false)
  assert.equal(view.approvedAt, null)
})

check('digest only quotes recent cards as reference', () => {
  const cards = Array.from({ length: 6 }, (_, index) => ({
    title: `卡 ${index}`, brief: '内容'.repeat(200), approvedAt: 1700000000000,
  }))
  const digest = recentDigest(cards)
  assert.match(digest, /只作参考/)
  assert.match(digest, /卡 0/)
  assert.ok(!digest.includes('卡 3'))
})

check('review detail lists asked questions', () => {
  const detail = reviewDetail('正文', [{ question: '交付什么？' }])
  assert.match(detail, /这一轮问过/)
  assert.match(detail, /交付什么/)
})

check('slugify keeps Chinese and drops forbidden characters', () => {
  assert.equal(slugify(' Reports: 2026/11 '), 'Reports-202611')
  assert.equal(slugify('<>:"|?*'), '需求卡')
})

check('clampText normalizes line breaks and truncates', () => {
  assert.equal(clampText(' a\r\nb ', 100), 'a\nb')
  assert.match(clampText('x'.repeat(100), 10), /已截断/)
})

check('protocol keeps the handoff rule', () => {
  for (const phrase of ['最多两轮', '只读不写', 'approved=true', '验收清单', '新会话']) {
    assert.ok(PROTOCOL.includes(phrase), `missing ${phrase}`)
  }
})

check('storage-error is a declared brief action', () => {
  assert.ok(ACTION_VALUES.includes('storage-error'))
})

const originalHome = process.env.DSH_HOME
const tempHome = mkdtempSync(join(tmpdir(), 'pe-negotiation-'))
const blockerHome = join(tmpdir(), `pe-blocked-${Date.now()}-${process.pid}`)
try {
  process.env.DSH_HOME = tempHome
  await checkAsync('approve persists, adopt copies, card history stays unique', async () => {
    const store = createStore()
    await store.set('s1', { enabled: true })
    await store.approve('s1', '目标是 X，交付物是 Y，验收方式 Z', { checklist: ['页面 1 可打开'], title: 'T' })
    const source = store.peek('s1')
    assert.equal(source.approved, true)
    assert.equal(store.cards().length, 1)
    const saved = await store.adopt('s2', source)
    assert.equal(saved.value.approved, true)
    assert.equal(saved.persist.ok, true)
    assert.equal(store.peek('s2').brief, source.brief)
    assert.equal(store.peek('s2').enabled, true)
    assert.equal(store.cards().length, 1)
    assert.equal(createStore().peek('s2').approved, true)
  })
  await checkAsync('a failed state write rejects approval and leaves memory unchanged', async () => {
    writeFileSync(blockerHome, 'not a directory')
    const good = createStore()
    await good.set('s-fail', { enabled: true })
    process.env.DSH_HOME = blockerHome
    const broken = createStore()
    await assert.rejects(
      () => broken.approve('s-fail', 'brief', {}),
      error => error?.code === 'persist-failed',
    )
    assert.equal(good.peek('s-fail').approved, false)
    assert.deepEqual(good.lastError(), null)
  })
} finally {
  if (originalHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalHome
  rmSync(tempHome, { recursive: true, force: true })
  rmSync(blockerHome, { force: true })
}

const failures = checks.filter(item => !item[1])
for (const [name, ok, error] of checks) {
  if (!ok) console.error(`FAIL ${name}: ${error?.message || ''}`)
}
if (failures.length > 0) process.exit(1)
console.log(`ALL PASS — ${checks.length} negotiation branch checks`)
