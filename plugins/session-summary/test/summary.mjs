/**
 * Pure session-summary extraction checks. Uses DSH-shaped durable events.
 * Run: node plugins/session-summary/test/summary.mjs
 */
import assert from 'node:assert/strict'
import { summarizeSession, toMarkdown } from '../summary.js'

const events = [
  { seq: 0, type: 'turn/start', data: { turn: 1 } },
  {
    seq: 1,
    type: 'user/message',
    data: {
      role: 'user',
      content: [{ type: 'text', text: '  调研边缘 NPU 上的智能体推理优化  ' }],
      source: { kind: 'user' },
    },
  },
  {
    seq: 2,
    type: 'user/message',
    data: {
      role: 'user',
      content: [{ type: 'text', text: '<system-reminder>AGENTS.md 注入内容</system-reminder>' }],
      source: { kind: 'agent-instructions' },
    },
  },
  {
    seq: 3,
    type: 'assistant/message',
    data: {
      turn: 1,
      step: 1,
      message: { role: 'assistant', content: [{ type: 'text', text: '先读全文，再评估设备约束。' }], source: { kind: 'model' } },
    },
  },
  {
    seq: 4,
    type: 'tool/call',
    data: { turn: 1, step: 2, callId: 'c1', name: 'read', arguments: '{"file_path":"C:/papers/a.pdf"}' },
  },
  {
    seq: 5,
    type: 'tool/result',
    data: {
      turn: 1,
      step: 2,
      message: { role: 'tool', content: [{ type: 'text', text: 'pdf text' }], source: { kind: 'tool', callId: 'c1' } },
    },
  },
  {
    seq: 6,
    type: 'tool/call',
    data: { turn: 1, step: 3, callId: 'c2', name: 'write', arguments: '{"file_path":"notes/plan.md","content":"x"}' },
  },
  {
    seq: 7,
    type: 'tool/result',
    data: {
      turn: 1,
      step: 3,
      message: { role: 'tool', content: [{ type: 'text', text: 'written' }], source: { kind: 'tool', callId: 'c2' } },
    },
  },
  {
    seq: 8,
    type: 'tool/call',
    data: { turn: 1, step: 4, callId: 'c3', name: 'edit', arguments: '{"file_path":"notes/plan.md"}' },
  },
  {
    seq: 9,
    type: 'tool/result',
    data: {
      turn: 1,
      step: 4,
      message: { role: 'tool', content: [{ type: 'text', text: 'ok' }], source: { kind: 'tool', callId: 'c3' } },
    },
  },
  {
    seq: 10,
    type: 'tool/call',
    data: {
      turn: 1,
      step: 5,
      callId: 'c4',
      name: 'apply_patch',
      arguments: JSON.stringify({ input: '*** Begin Patch\n*** Update File: src/a.js\n@@\n*** Add File: src/b.js\n+new\n*** Move to: src/c.js\n*** End Patch' }),
    },
  },
  {
    seq: 11,
    type: 'tool/result',
    data: {
      turn: 1,
      step: 5,
      message: { role: 'tool', content: [{ type: 'text', text: 'patch applied' }], source: { kind: 'tool', callId: 'c4' } },
    },
  },
  {
    seq: 12,
    type: 'tool/call',
    data: { turn: 1, step: 6, callId: 'c5', name: 'write', arguments: '{"file_path":"failed.md"}' },
  },
  {
    seq: 13,
    type: 'tool/result',
    data: {
      turn: 1,
      step: 6,
      message: {
        role: 'tool',
        isError: true,
        content: [{ type: 'text', text: 'disk full' }],
        source: { kind: 'tool', callId: 'c5' },
      },
      error: { name: 'FsError', code: 'ENOSPC' },
    },
  },
  {
    seq: 14,
    type: 'tool/call',
    data: { turn: 1, step: 7, callId: 'c6', name: 'read', arguments: '{"file_path":"C:/papers/b.pdf"}' },
  },
  { seq: 15, type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } },
  { seq: 16, type: 'turn/start', data: { turn: 2 } },
  {
    seq: 17,
    type: 'turn/end',
    data: { turn: 2, reason: { kind: 'error', error: { message: 'provider unavailable' } } },
  },
]

const result = summarizeSession({ events, inheritedEventCount: 1 })

assert.equal(result.goal.length, 1, 'only direct human prompts become goals')
assert.equal(result.goal[0], '调研边缘 NPU 上的智能体推理优化', 'goal text is trimmed and injected context is excluded')
assert.deepEqual(result.recentReplies, ['先读全文，再评估设备约束。'], 'assistant text is captured')
assert.equal(result.tools.includes('read × 1') || result.tools.includes('read × 2'), true, 'read call count is recorded')
assert.ok(result.tools.includes('write × 2'), 'write calls are counted')
assert.equal(result.files.includes('notes/plan.md'), true, 'successful write/edit paths are captured')
assert.equal(result.files.includes('failed.md'), false, 'failed write leaves the file list')
assert.equal(result.files.includes('src/a.js'), true, 'apply_patch update path is captured')
assert.equal(result.files.includes('src/b.js'), true, 'apply_patch add path is captured')
assert.equal(result.files.includes('src/c.js'), true, 'apply_patch move path is captured')
assert.equal(result.errors.some(error => error.includes('disk full')), true, 'tool error text is captured')
assert.equal(result.errors.some(error => error.includes('provider unavailable')), true, 'turn error is captured')
assert.equal(result.unfinished.some(item => item.includes('回合 1')), true, 'interrupted turn is unfinished')
assert.equal(result.unfinished.some(item => item.includes('read')), true, 'tool call without result is unfinished')
assert.equal(result.stats.directMessages, 1, 'direct message count')
assert.equal(result.stats.assistantMessages, 1, 'assistant message count')
assert.equal(result.stats.toolCalls, 6, 'tool call count')
assert.equal(result.stats.toolResults, 5, 'tool result count')
assert.equal(result.stats.inheritedEvents, 1, 'inherited event count is retained')
assert.equal(result.stats.excludedInheritedEvents, 1, 'excluded inherited count is reported')
assert.equal(result.changes.length, 0, 'no workspace change event was present in this fixture')

// Fork/rewind boundaries and the effective surface are applied by default.
const inherited = summarizeSession({
  inheritedEventCount: 2,
  events: [
    { seq: 0, type: 'user/message', data: { content: '父会话目标', source: { kind: 'user' } } },
    { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '父会话答复' }] } } },
    { seq: 2, type: 'user/message', data: { content: '当前目标', source: { kind: 'user' } } },
    { seq: 3, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已压缩旧答复' }] } } },
    { seq: 4, type: 'turn/start', data: { turn: 1 } },
    { seq: 5, type: 'workspace/changes', data: { turn: 1 } },
    { seq: 6, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ],
}, { visibleSeqs: new Set([2, 5, 6]) })
assert.deepEqual(inherited.goal, ['当前目标'], 'inherited goals are excluded by default')
assert.deepEqual(inherited.recentReplies, [], 'hidden surface replies are excluded')
assert.deepEqual(inherited.changes, [{ turn: 1, seq: 5 }], 'latest workspace change seq is kept')
const inheritedMarkdown = toMarkdown(inherited, { sessionId: 'fork', scope: 'current' })
assert.match(inheritedMarkdown, /已排除继承前缀，共 2 条事件/u, 'markdown states the current-only scope')
const withInherited = summarizeSession({
  inheritedEventCount: 2,
  events: [
    { seq: 0, type: 'user/message', data: { content: '父会话目标', source: { kind: 'user' } } },
    { seq: 2, type: 'user/message', data: { content: '当前目标', source: { kind: 'user' } } },
  ],
}, { includeInherited: true })
assert.deepEqual(withInherited.goal, ['父会话目标', '当前目标'], 'explicit inherited scope keeps both')
assert.match(toMarkdown(withInherited, { sessionId: 'fork', scope: 'inherited' }), /包含继承历史/u,
  'markdown labels the inherited scope')

// DSH readSurface contains message nodes but not tool/call or workspace/changes.
// Visible tool results must keep their calls (and their turn's change marker),
// even when those ancillary seqs are absent from visibleSeqs.
const realSurface = summarizeSession({
  inheritedEventCount: 0,
  events: [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', data: { content: '改文件', source: { kind: 'user' } } },
    { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'c1', name: 'edit', arguments: '{"file_path":"notes/a.md"}' } },
    { seq: 3, type: 'workspace/changes', data: { turn: 1 } },
    { seq: 4, type: 'tool/result', data: { turn: 1, message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
    { seq: 5, type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '完成' }] } } },
    { seq: 6, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ],
}, { visibleSeqs: new Set([1, 4, 5]) })
assert.deepEqual(realSurface.tools, ['edit × 1'], 'visible tool result keeps its non-surface tool call')
assert.deepEqual(realSurface.files, ['notes/a.md'], 'file changes survive the real surface filter')
assert.deepEqual(realSurface.changes, [{ turn: 1, seq: 3 }], 'change marker follows its visible turn')
assert.equal(realSurface.stats.toolCalls, 1, 'visible tool call is counted')
assert.equal(realSurface.stats.toolResults, 1, 'visible tool result is counted')

const empty = summarizeSession({})
assert.deepEqual(empty.goal, [], 'empty log has no goals')
assert.equal(empty.stats.events, 0, 'empty log event count')
const markdown = toMarkdown(result, { sessionId: 's-1', title: 'NPU 调研', createdAt: '2026-12-14T00:00:00.000Z' })
assert.match(markdown, /^# 会话交接/mu, 'markdown starts with the handoff title')
assert.match(markdown, /- 标题：NPU 调研/u, 'markdown contains the session title')
assert.match(markdown, /## 最近助手回复[\s\S]*先读全文/u, 'markdown includes assistant replies')
assert.match(markdown, /未使用模型改写/u, 'markdown says it is deterministic')
assert.match(toMarkdown(empty, { sessionId: 's-empty' }), /## 目标\n- 无/u, 'empty goals render as 无')
console.log('OK — session summary extraction and handoff markdown passed')
