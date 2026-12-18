/**
 * Pure extraction checks for session-export. Uses DSH-shaped durable events.
 * Run: node plugins/session-export/test/extract.mjs
 */
import assert from 'node:assert/strict'
import { buildExportDocument, contentText, EXPORT_MODEL_VERSION } from '../extract.js'

const log = {
  session: { id: 's1', createdAt: 1700000000000, cwd: 'C:\\work\\demo', agentPreset: 'standard' },
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 }, time: 1000 },
    {
      seq: 1,
      type: 'user/message',
      time: 1100,
      data: {
        role: 'user',
        content: [{ type: 'image', attachment: { id: 'img' } }, { type: 'text', text: '  请总结导出功能  ' }],
        source: { kind: 'user' },
      },
    },
    {
      seq: 2,
      type: 'user/message',
      time: 1200,
      data: { role: 'user', content: [{ type: 'text', text: 'AGENTS.md 注入内容' }], source: { kind: 'agent-instructions' } },
    },
    {
      seq: 3,
      type: 'user/message',
      time: 1250,
      data: { role: 'user', content: [{ type: 'text', text: '审批通知' }], source: { kind: 'user-approval' } },
    },
    {
      seq: 4,
      type: 'assistant/message',
      time: 1300,
      data: {
        turn: 1,
        step: 1,
        message: {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: '完整思考过程不应进入导出' },
            { type: 'tool-call', callId: 'c1', name: 'read', argsRaw: '{"file_path":"secret.txt"}' },
            { type: 'text', text: '先读一遍文件。' },
            { type: 'text', text: '再给出结论。' },
          ],
        },
      },
    },
    { seq: 5, type: 'tool/call', time: 1400, data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{"file_path":"secret.txt"}' } },
    {
      seq: 6,
      type: 'tool/result',
      time: 1450,
      data: { turn: 1, step: 1, message: { role: 'tool', content: [{ type: 'text', text: '工具结果原文' }], source: { kind: 'tool', callId: 'c1' } } },
    },
    {
      seq: 7,
      type: 'assistant/message',
      time: 1500,
      data: {
        turn: 1,
        step: 2,
        message: { role: 'assistant', content: [{ type: 'text', text: '最终回答：正文 **保留 Markdown**。' }] },
      },
    },
    { seq: 8, type: 'workspace/changes', time: 1600, data: { turn: 1 } },
    { seq: 9, type: 'turn/end', time: 6000, data: { turn: 1, reason: { kind: 'completed' } } },
    // A newer changes announcement for the same turn wins, even after turn/end.
    { seq: 10, type: 'workspace/changes', time: 1700, data: { turn: 1 } },

    // A reasoning-only turn with no text and no changes is omitted.
    { seq: 11, type: 'turn/start', data: { turn: 2 }, time: 7000 },
    {
      seq: 12,
      type: 'assistant/message',
      time: 7100,
      data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'reasoning', text: '只有思考' }, { type: 'text', text: '   ' }] } },
    },
    { seq: 13, type: 'turn/end', time: 7200, data: { turn: 2, reason: { kind: 'completed' } } },

    // Stopped turn: duration is not displayed.
    { seq: 14, type: 'turn/start', data: { turn: 3 }, time: 8000 },
    { seq: 15, type: 'user/message', time: 8100, data: { role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } } },
    { seq: 16, type: 'turn/end', time: 9000, data: { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } } },

    // Failed turn: no duration, status failed.
    { seq: 17, type: 'turn/start', data: { turn: 4 }, time: 10000 },
    { seq: 18, type: 'turn/end', time: 12000, data: { turn: 4, reason: { kind: 'error', error: { message: 'provider failed' } } } },

    // Interrupted turn also maps to stopped.
    { seq: 19, type: 'turn/start', data: { turn: 5 }, time: 13000 },
    {
      seq: 20,
      type: 'assistant/message',
      time: 13100,
      data: { turn: 5, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '被中断前已显示的片段' }] } },
    },
    { seq: 21, type: 'turn/end', time: 13200, data: { turn: 5, reason: { kind: 'interrupted' } } },

    // Open turn (no turn/end yet), with a sub-second span that must clamp to 1s when it later completes.
    { seq: 22, type: 'turn/start', data: { turn: 6 }, time: 41000 },
    {
      seq: 23,
      type: 'assistant/message',
      time: 41100,
      data: { turn: 6, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '还在生成的回答' }] } },
    },
    { seq: 24, type: 'session/title', time: 42000, data: { title: '日志里的标题' } },
  ],
}

// contentText only keeps text blocks and trims the joined value.
assert.equal(contentText([{ type: 'text', text: ' A ' }, { type: 'image' }, { type: 'text', text: 'B' }]), 'A \n\nB')
assert.equal(contentText('  plain  '), 'plain')
assert.equal(contentText([{ kind: 'text', text: 'legacy kind' }]), 'legacy kind')
assert.equal(contentText([{ type: 'text', text: '   ' }]), '')

const doc = buildExportDocument(log, { title: '导出功能增强' })
assert.equal(doc.version, EXPORT_MODEL_VERSION)
assert.equal(doc.version, 1)
assert.deepEqual(doc.session, {
  id: 's1',
  title: '导出功能增强',
  cwd: 'C:\\work\\demo',
  createdAt: 1700000000000,
})
assert.deepEqual(doc.turns.map(turn => turn.turn), [1, 3, 4, 5, 6])

const first = doc.turns[0]
assert.equal(first.status, 'completed')
assert.equal(first.durationMs, 5000)
assert.equal(first.changesSeq, 10)
assert.deepEqual(first.messages, [
  { role: 'user', text: '请总结导出功能' },
  { role: 'assistant', text: '先读一遍文件。\n\n再给出结论。' },
  { role: 'assistant', text: '最终回答：正文 **保留 Markdown**。' },
])
const serialized = JSON.stringify(doc)
for (const forbidden of ['完整思考过程', '工具结果原文', 'AGENTS.md 注入内容', '审批通知', 'secret.txt', 'tool-call', 'reasoning']) {
  assert.equal(serialized.includes(forbidden), false, `export document must not contain ${forbidden}`)
}

// The same raw log with an explicit current-surface set excludes replaced
// messages and changes-only completed turns while keeping visible replies.
const visible = buildExportDocument({
  session: { id: 'surface' },
  events: [
    { seq: 0, type: 'turn/start', time: 1000, data: { turn: 1 } },
    { seq: 1, type: 'user/message', time: 1001, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '已撤回的问题' }] } },
    { seq: 2, type: 'assistant/message', time: 1002, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '已撤回的回答' }] } } },
    { seq: 3, type: 'workspace/changes', time: 1003, data: { turn: 1 } },
    { seq: 4, type: 'user/message', time: 1004, data: { role: 'user', source: { kind: 'compact-checkpoint' }, content: [{ type: 'text', text: '压缩检查点' }] }, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 3 } },
    { seq: 5, type: 'assistant/message', time: 1005, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '当前可见回答' }] } } },
    { seq: 6, type: 'turn/end', time: 2000, data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 7, type: 'turn/start', time: 3000, data: { turn: 2 } },
    { seq: 8, type: 'assistant/message', time: 3100, data: { turn: 2, message: { role: 'assistant', content: [{ type: 'text', text: '仅被隐藏的旧回答' }] } } },
    { seq: 9, type: 'turn/end', time: 3200, data: { turn: 2, reason: { kind: 'completed' } } },
  ],
}, { visibleSeqs: new Set([5]) })
assert.equal(visible.turns.length, 1, 'turns with only shadowed content are omitted from a visible export')
assert.deepEqual(visible.turns[0].messages, [{ role: 'assistant', text: '当前可见回答' }])
assert.equal(visible.turns[0].changesSeq, 3, 'change metadata for a still-visible turn is retained')
assert.equal(JSON.stringify(visible).includes('已撤回'), false)
assert.equal(JSON.stringify(visible).includes('仅被隐藏'), false)
assert.equal(JSON.stringify(visible).includes('压缩检查点'), false)

assert.equal(doc.turns[1].status, 'stopped')
assert.equal(doc.turns[1].durationMs, null)
assert.deepEqual(doc.turns[1].messages, [{ role: 'user', text: '继续' }])
assert.equal(doc.turns[2].status, 'failed')
assert.equal(doc.turns[2].durationMs, null)
assert.deepEqual(doc.turns[2].messages, [])
assert.equal(doc.turns[3].status, 'stopped')
assert.equal(doc.turns[3].durationMs, null)
assert.deepEqual(doc.turns[3].messages, [{ role: 'assistant', text: '被中断前已显示的片段' }])
assert.equal(doc.turns[4].status, 'open')
assert.equal(doc.turns[4].durationMs, null)
assert.deepEqual(doc.turns[4].messages, [{ role: 'assistant', text: '还在生成的回答' }])

// Completed turn shorter than 1s clamps duration to 1000ms, like the Chat UI.
const fast = buildExportDocument({
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 }, time: 1000 },
    { seq: 1, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'ok' }] } }, time: 1100 },
    { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: 1500 },
  ],
})
assert.equal(fast.turns[0].durationMs, 1000)
assert.equal(fast.session.id, '')
assert.equal(fast.session.cwd, null)
assert.equal(fast.session.createdAt, null)

// Title falls back to the latest session/title event when readTitle yields nothing.
const fallbackTitle = buildExportDocument(log)
assert.equal(fallbackTitle.session.title, '日志里的标题')
const normalizedTitle = buildExportDocument(log, { title: '  多行\n标题\t  ' })
assert.equal(normalizedTitle.session.title, '多行 标题')
const longTitle = buildExportDocument(log, { title: 'x'.repeat(400) })
assert.equal(longTitle.session.title.length, 300)

// Legacy / loose human messages before any turn are retained in a turn=null bucket.
const loose = buildExportDocument({
  events: [
    { seq: 0, type: 'user/message', time: 100, data: { content: '没有回合边界的人类输入', source: { kind: 'user' } } },
  ],
})
assert.equal(loose.turns.length, 1)
assert.equal(loose.turns[0].turn, null)
assert.equal(loose.turns[0].status, 'none')
assert.deepEqual(loose.turns[0].messages, [{ role: 'user', text: '没有回合边界的人类输入' }])

// System / developer / context / command / runtime events never enter the document.
const noise = buildExportDocument({
  events: [
    { seq: 0, type: 'system/message', data: { content: [{ type: 'text', text: 'system prompt' }] } },
    { seq: 1, type: 'developer/message', data: { message: { content: [{ type: 'text', text: 'developer text' }] } } },
    { seq: 2, type: 'request/header', data: { system: 'hidden' } },
    { seq: 3, type: 'command/run', data: { name: 'export' } },
    { seq: 4, type: 'session/event', data: { text: 'runtime' } },
  ],
})
assert.deepEqual(noise.turns, [])

// Every non-completed rc4 turn end must stay visible and never look successful.
for (const [kind, expected] of [
  ['error', 'failed'], ['blocked', 'failed'], ['max-tokens', 'failed'], ['unknown-reason', 'failed'],
  ['aborted', 'stopped'], ['interrupted', 'stopped'], ['forked', 'stopped'], ['completed', 'completed'],
]) {
  const result = buildExportDocument({
    events: [
      { seq: 0, type: 'turn/start', data: { turn: 1 }, time: 1000 },
      { seq: 1, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'text' }] } }, time: 2000 },
      { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind } }, time: 9000 },
    ],
  })
  assert.equal(result.turns[0].status, expected, `reason ${kind}`)
  if (expected !== 'completed') assert.equal(result.turns[0].durationMs, null, `reason ${kind} hides duration`)
  else assert.equal(result.turns[0].durationMs, 8000)
}

// A failed turn without visible text or file changes is still a failed entry.
const failedOnly = buildExportDocument({
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 }, time: 1000 },
    { seq: 1, type: 'turn/end', data: { turn: 1, reason: { kind: 'max-tokens' } }, time: 3000 },
  ],
})
assert.equal(failedOnly.turns.length, 1)
assert.equal(failedOnly.turns[0].status, 'failed')
assert.deepEqual(failedOnly.turns[0].messages, [])

// A log with no events is still a valid empty document.
assert.deepEqual(buildExportDocument({}).turns, [])
assert.equal(buildExportDocument(undefined).version, 1)

console.log('OK — session-export extraction checks passed')
