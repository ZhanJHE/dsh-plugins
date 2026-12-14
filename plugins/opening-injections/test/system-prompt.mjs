/**
 * DSH 0.3 system prompt reconstruction checks.
 * Run: node plugins/opening-injections/test/system-prompt.mjs
 */
import { buildContextReport, buildStepDetail } from '../context.js'
import {
  applyLegacySystemPrompt,
  applySystemMessage,
  createSystemPromptState,
  systemPromptOrigin,
  systemPromptText,
} from '../system-prompt.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function systemMessage(seq, content, source) {
  return {
    type: 'system/message',
    seq,
    time: seq,
    data: { turn: 1, step: 1, message: { role: 'system', content, source } },
  }
}

function text(value) {
  return { type: 'text', text: value }
}

// 1. Section admissions, deltas, retirement and reset mirror effective text.
{
  const state = createSystemPromptState()
  const initial = systemMessage(1, [text('workspace text'), text('persona text')], {
    kind: 'system-prompt',
    sections: [
      { name: 'workspace', order: 1, state: 'active', contentIndex: 0 },
      { name: 'persona', order: 2, state: 'active', contentIndex: 1 },
    ],
  })
  check(applySystemMessage(state, initial.data.message) === true, 'initial sections change the prompt')
  check(systemPromptText(state) === 'workspace text\n\npersona text',
    'sections are ordered by order and joined by blank lines')

  const delta = systemMessage(2, [text('The following replaces the earlier instructions.'), text('persona v2')], {
    kind: 'system-prompt',
    sections: [{ name: 'persona', order: 2, state: 'active', contentIndex: 1, noticeIndex: [0] }],
  })
  check(applySystemMessage(state, delta.data.message) === true, 'active section delta changes the prompt')
  check(systemPromptText(state) === 'workspace text\n\npersona v2', 'delta replaces one section')
  check(!systemPromptText(state).includes('replaces the earlier'), 'replacement notice is excluded')

  const retire = systemMessage(3, [text('workspace retired')], {
    kind: 'system-prompt',
    sections: [{ name: 'workspace', state: 'retired', noticeIndex: [0] }],
  })
  check(applySystemMessage(state, retire.data.message) === true, 'retirement changes the prompt')
  check(systemPromptText(state) === 'persona v2', 'retired section leaves the effective prompt')

  const reset = systemMessage(4, [text('rewritten only')], {
    kind: 'system-prompt',
    reset: true,
    sections: [{ name: 'only', order: 1, state: 'active', contentIndex: 0 }],
  })
  check(applySystemMessage(state, reset.data.message) === true, 'reset changes the prompt')
  check(systemPromptText(state) === 'rewritten only', 'reset drops sections not present in the new head')
  check(systemPromptOrigin(state) === 'system/message', 'section prompt origin is system/message')
}

// 2. Legacy whole-prompt system/message and request/header.system still work.
{
  const state = createSystemPromptState()
  applySystemMessage(state, { role: 'system', content: [text('legacy prompt')], source: { kind: 'system-prompt' } })
  check(systemPromptText(state) === 'legacy prompt', 'legacy whole-prompt system/message still works')
  check(applyLegacySystemPrompt(state, 'header prompt') === true, 'legacy header.system changes the prompt')
  check(systemPromptText(state) === 'header prompt', 'legacy header.system becomes the prompt')
  check(systemPromptOrigin(state) === 'request/header', 'legacy header origin is reported')
  check(applyLegacySystemPrompt(state, 123) === false, 'non-text header.system is ignored')
}

// 3. The context fold uses section updates per step, including system-change markers.
{
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'step/start', seq: 2, data: { turn: 1, step: 1 } },
    systemMessage(3, [text('workspace text'), text('persona text')], {
      kind: 'system-prompt',
      sections: [
        { name: 'workspace', order: 1, state: 'active', contentIndex: 0 },
        { name: 'persona', order: 2, state: 'active', contentIndex: 1 },
      ],
    }),
    {
      type: 'request/header',
      seq: 4,
      data: {
        header: {
          config: { provider: 'test-provider', model: 'test-model' },
          tools: [],
        },
        reason: 'initial',
      },
    },
    {
      type: 'user/message',
      seq: 5,
      data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [text('hello')] },
    },
    {
      type: 'assistant/message',
      seq: 6,
      data: {
        turn: 1,
        step: 1,
        message: { id: 'a1', role: 'assistant', content: [text('answer')] },
        usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 },
      },
    },
    systemMessage(7, [text('The following replaces the earlier instructions.'), text('persona v2')], {
      kind: 'system-prompt',
      sections: [{ name: 'persona', order: 2, state: 'active', contentIndex: 1, noticeIndex: [0] }],
    }),
    {
      type: 'user/message',
      seq: 8,
      data: { id: 'u2', role: 'user', source: { kind: 'user' }, content: [text('again')] },
    },
    {
      type: 'assistant/message',
      seq: 9,
      data: {
        turn: 2,
        step: 1,
        message: { id: 'a2', role: 'assistant', content: [text('answer 2')] },
        usage: { inputTokens: 120, outputTokens: 10, totalTokens: 130 },
      },
    },
  ]

  const report = buildContextReport(events)
  check(report.steps.length === 2, 'two steps are reported')
  check(!report.steps[0].markers.includes('system-change'), 'initial system head is not a change marker')
  check(report.steps[1].markers.includes('system-change'), 'later section delta marks the next step')

  const first = buildStepDetail(events, 6)
  const firstSystem = first.categories.find(category => category.key === 'system')
  check(firstSystem?.items?.[0]?.source === 'system/message', 'system detail names system/message as its source')
  check(firstSystem?.items?.[0]?.preview === 'workspace text\n\npersona text', 'first step shows the initial prompt')

  const second = buildStepDetail(events, 9)
  const secondSystem = second.categories.find(category => category.key === 'system')
  check(secondSystem?.items?.[0]?.preview === 'workspace text\n\npersona v2', 'later step shows the updated prompt')
  check(!secondSystem?.items?.[0]?.preview.includes('replaces the earlier'), 'notices are not counted as instructions')
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — DSH 0.3 system prompt section reconstruction checks passed')
