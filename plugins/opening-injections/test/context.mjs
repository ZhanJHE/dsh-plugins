/**
 * Context fold checks for the opening-injection inspector.
 * Synthetic events only; no Session store, no DSH runtime.
 * Run: node plugins/opening-injections/test/context.mjs
 */
import { buildContextReport, buildStepDetail, CATEGORY_KEYS } from '../context.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function textEvent(type, seq, message) {
  return { type, seq, time: seq, data: message }
}

function assistant(seq, turn, step, usage, content = 'answer') {
  return {
    type: 'assistant/message',
    seq,
    time: seq,
    data: {
      turn,
      step,
      message: { id: `a-${turn}-${step}`, role: 'assistant', content: [{ type: 'text', text: content }] },
      usage,
    },
  }
}

function header(seq, system, tools) {
  return {
    type: 'request/header',
    seq,
    time: seq,
    data: {
      header: {
        config: { provider: 'test-provider', model: 'test-model' },
        system,
        tools,
      },
      reason: 'initial',
    },
  }
}

function user(seq, id, content, kind = 'user') {
  return textEvent('user/message', seq, {
    id,
    role: 'user',
    source: { kind },
    content: [{ type: 'text', text: content }],
  })
}

// 1. Basic composition: provider-reported prompt size wins and categories sum to it.
{
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'step/start', seq: 2, data: { turn: 1, step: 1 } },
    header(3, 'S'.repeat(400), [
      { name: 'bash', description: 'run shell', parameters: { type: 'object' } },
      { name: 'read', description: 'read a file', parameters: { type: 'object' } },
    ]),
    { type: 'request/context', seq: 4, data: { provider: 'test-provider', model: 'test-model', contextWindow: 128000 } },
    user(5, 'u1', 'please inspect the repository'),
    { type: 'tool/call', seq: 6, data: { callId: 'c1', name: 'bash', arguments: { command: 'ls' } } },
    { type: 'tool/result', seq: 7, data: { message: { id: 't1', content: [{ type: 'tool-result', toolCallId: 'c1', content: 'file-a\nfile-b' }] } } },
    assistant(8, 1, 1, { inputTokens: 80, cacheReadTokens: 20, outputTokens: 10, totalTokens: 110 }),
  ]
  const report = buildContextReport(events)
  check(report.steps.length === 1, 'one step reported')
  const step = report.steps[0]
  check(step.promptTokens === 100, `prompt tokens are input+cacheRead (got ${step.promptTokens})`)
  check(step.cacheReadTokens === 20, 'cache read is reported')
  check(step.estimated === false, 'usage makes the step actual')
  check(step.categories.system > 0, 'system category is populated')
  check(step.categories.tools > 0, 'tools category is populated')
  check(step.categories.history > 0, 'history category is populated')
  check(step.categories.toolResults > 0, 'tool result category is populated')
  const sum = Object.values(step.categories).reduce((total, value) => total + value, 0)
  check(sum === 100, `categories sum to the actual prompt (got ${sum})`)
  check(report.window.contextWindow === 128000, 'context window is reported')

  const detail = buildStepDetail(events, 8)
  check(detail !== null, 'step detail is available')
  const detailSum = detail.categories.reduce((total, category) => total + category.tokens, 0)
  check(detailSum === 100, `detail categories sum to the prompt (got ${detailSum})`)
  const toolItems = detail.categories.find(category => category.key === 'tools')?.items ?? []
  check(toolItems.some(item => item.label === 'bash'), 'tool schema item carries its name')
  const resultItems = detail.categories.find(category => category.key === 'toolResults')?.items ?? []
  check(resultItems.some(item => item.label === 'bash'), 'tool result maps back to the tool name')
}

// 2. Missing usage falls back to an estimate and is marked.
{
  const events = [
    header(1, 'system', []),
    user(2, 'u1', 'x'.repeat(300)),
    assistant(3, 1, 1, undefined),
  ]
  const report = buildContextReport(events)
  check(report.steps[0].estimated === true, 'missing usage is marked estimated')
  check(report.steps[0].promptTokens === null, 'missing usage keeps the actual value null')
  const sum = Object.values(report.steps[0].categories).reduce((total, value) => total + value, 0)
  check(sum > 0, 'estimated categories still add up')
}

// 3. Prune removes messages from later steps, and compaction summaries count.
{
  const events = [
    header(1, 'system', []),
    user(2, 'u1', 'old message that will be pruned'),
    { type: 'compaction/prune', seq: 3, data: { shadowedSeqs: [2], shadowedTokenCount: 50 } },
    assistant(4, 1, 1, { inputTokens: 40, outputTokens: 5, totalTokens: 45 }),
    { type: 'compaction/summary', seq: 5, data: { summary: [{ type: 'text', text: 'summary '.repeat(50) }], shadowedTokenCount: 20 } },
    assistant(6, 2, 1, { inputTokens: 30, outputTokens: 5, totalTokens: 35 }),
  ]
  const detail = buildStepDetail(events, 4)
  check(detail !== null, 'pruned step detail exists')
  const historyItems = detail.categories.find(category => category.key === 'history')?.items ?? []
  check(!historyItems.some(item => item.meta?.seq === 2), 'pruned message is absent from the later step')
  const report = buildContextReport(events)
  check(report.totals.compactions >= 1, 'compaction count is reported')
  const markers = report.steps.flatMap(step => step.markers)
  check(markers.includes('compaction/prune'), 'prune marker reaches a step')
  check(markers.includes('compaction/summary'), 'summary marker reaches a step')
  const lastDetail = buildStepDetail(events, 6)
  const compaction = lastDetail?.categories.find(category => category.key === 'compaction')
  check(compaction !== undefined && compaction.tokens > 0, 'compaction summary is counted')
}

// 4. user/message and agent/inbox/spliced duplicates collapse by message id.
{
  const events = [
    header(1, 'system', []),
    user(2, 'u1', 'hello'),
    {
      type: 'agent/inbox/spliced',
      seq: 3,
      data: {
        inserted: [
          { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] },
          { id: 'p1', role: 'user', source: { kind: 'plugin', plugin: 'demo' }, content: [{ type: 'text', text: 'plugin notice' }] },
        ],
      },
    },
    assistant(4, 1, 1, { inputTokens: 50, outputTokens: 5, totalTokens: 55 }),
  ]
  const detail = buildStepDetail(events, 4)
  const allItems = detail.categories.flatMap(category => category.items)
  check(allItems.filter(item => item.meta?.id === 'u1').length === 1, 'duplicate message id is counted once')
  const injectionItems = detail.categories.find(category => category.key === 'injections')?.items ?? []
  check(injectionItems.length === 1, 'plugin injection is kept')
}

// 5. Step cap keeps the newest steps and reports the truncation.
{
  const events = [header(1, 'system', [])]
  for (let index = 0; index < 260; index += 1) {
    const turn = index + 1
    events.push(user(turn * 2, `u-${index}`, `message ${index}`))
    events.push(assistant(turn * 2 + 1, turn, 1, { inputTokens: 20, outputTokens: 2, totalTokens: 22 }))
  }
  const report = buildContextReport(events)
  check(report.steps.length === 200, `step cap keeps 200 steps (got ${report.steps.length})`)
  check(report.totals.steps === 260, 'totals keep the full step count')
  check(report.totals.truncatedSteps === 60, `truncated steps reported (got ${report.totals.truncatedSteps})`)
  const detail = buildStepDetail(events, 5)
  check(detail !== null, 'detail can reach a step older than the summary cap')
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`OK — context fold covers ${CATEGORY_KEYS.length} categories and all step cases`)
