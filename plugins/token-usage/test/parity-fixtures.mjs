/**
 * Deterministic Session fixtures and their independent expected accounting for
 * the real-host token-usage parity gate.
 *
 * Everything here is plain JSON-shaped data with node-builtin-free helpers so
 * the probe bundle can import this module from the temporary DSH_HOME while
 * the test process uses the same rows as the independent oracle.
 *
 * Expected accounting below is authored from the fixture charges, not produced
 * by scan.js. Usage buckets count events at/after the inherited cut; message
 * counters are log-wide as in the existing fold contract.
 */

export const ALPHA = 'fixture-alpha'
export const ALPHA_MODEL = 'fixture-alpha-large'
export const BETA = 'fixture-beta'
export const BETA_MODEL = 'fixture-beta-small'
export const RETRY = 'fixture-retry'
export const RETRY_MODEL = 'fixture-retry-model'
export const CACHE_WRITE = 'fixture-cachewrite'
export const CACHE_WRITE_MODEL = 'fixture-cachewrite-model'
export const FORK_PARENT = 'fixture-fork-parent'
export const FORK_PARENT_MODEL = 'fixture-parent-model'
export const FORK_ALT = 'fixture-fork-alt'
export const FORK_ALT_MODEL = 'fixture-parent-alt-model'
export const FORK_CHILD = 'fixture-fork-child'
export const FORK_CHILD_MODEL = 'fixture-child-model'

export const FIXTURE_IDS = Object.freeze({
  ordinary: 'parity-fixture-ordinary-success',
  retry: 'parity-fixture-retry-attempt',
  cacheWrite: 'parity-fixture-cachewrite-only',
  forkParent: 'parity-fixture-fork-parent',
  forkChild: 'parity-fixture-fork-child',
})

/** Local noon keeps the local calendar day stable in every desktop timezone. */
export function dayStart(day) {
  return new Date(2026, 11, day, 12, 0, 0, 0).getTime()
}

export function dayKey(day) {
  return `2026-12-${String(day).padStart(2, '0')}`
}

function clock(startSeq, day) {
  let seq = startSeq
  let base = dayStart(day)
  let tick = 0
  return {
    atDay(nextDay) {
      base = dayStart(nextDay)
      tick = 0
    },
    peekTime() {
      return base + tick * 1000
    },
    add(type, data, extra = {}) {
      const event = { type, seq: seq++, time: base + tick * 1000, data, ...extra }
      tick += 1
      return event
    },
  }
}

function usage(inputTokens, cacheReadTokens, outputTokens, cacheWriteTokens) {
  return { inputTokens, cacheReadTokens, outputTokens, cacheWriteTokens }
}

function userMessage(id, text) {
  return {
    id,
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text }],
  }
}

function assistantMessage(id, provider, model, text) {
  return {
    id,
    role: 'assistant',
    source: { kind: 'model', provider, model },
    content: [{ type: 'text', text }],
  }
}

function usageStream(time, usageValue, finish = { kind: 'stop' }) {
  return [
    { type: 'chunk', time, chunk: { type: 'usage', usage: { ...usageValue } } },
    { type: 'chunk', time: time + 1, chunk: { type: 'finish', reason: finish } },
  ]
}

function finishOnlyStream(time) {
  return [{ type: 'chunk', time, chunk: { type: 'finish', reason: { kind: 'stop' } } }]
}

function assistantData(turn, step, message, stream, usageValue) {
  return usageValue === undefined
    ? { turn, step, message, stream }
    : { turn, step, message, stream, usage: { ...usageValue } }
}

function ordinaryEvents() {
  const c = clock(0, 1)
  const events = []
  const add = (type, data, extra) => events.push(c.add(type, data, extra))

  add('turn/start', { turn: 1 })
  add('user/message', userMessage('parity-ordinary-user-1', 'fixture ordinary prompt alpha'), { surfaceOp: 'append' })
  add('step/start', { turn: 1, step: 1 })
  add('request/header', { header: { config: { provider: ALPHA, model: ALPHA_MODEL } }, reason: 'initial' })
  const firstUsage = usage(1000, 120, 40, 15)
  let at = c.peekTime()
  add('assistant/message', assistantData(
    1, 1,
    assistantMessage('parity-ordinary-assistant-1', ALPHA, ALPHA_MODEL, 'fixture alpha answer'),
    usageStream(at, firstUsage),
    firstUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 1, step: 1 })
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })

  c.atDay(2)
  add('turn/start', { turn: 2 })
  add('user/message', userMessage('parity-ordinary-user-2', 'fixture ordinary prompt beta'), { surfaceOp: 'append' })
  add('step/start', { turn: 2, step: 1 })
  add('request/header', { header: { config: { provider: BETA, model: BETA_MODEL } }, reason: 'change' })
  const secondUsage = usage(420, 0, 18, 0)
  at = c.peekTime()
  add('assistant/message', assistantData(
    2, 1,
    assistantMessage('parity-ordinary-assistant-2', BETA, BETA_MODEL, 'fixture beta answer'),
    usageStream(at, secondUsage),
    secondUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 2, step: 1 })
  add('step/start', { turn: 2, step: 2 })
  add('assistant/message', assistantData(
    2, 2,
    assistantMessage('parity-ordinary-assistant-3', BETA, BETA_MODEL, 'fixture beta answer without usage'),
    finishOnlyStream(c.peekTime()),
    undefined,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 2, step: 2 })
  add('turn/end', { turn: 2, reason: { kind: 'completed' } })

  return events
}

function retryEvents() {
  const c = clock(0, 3)
  const events = []
  const add = (type, data, extra) => events.push(c.add(type, data, extra))

  add('turn/start', { turn: 1 })
  add('user/message', userMessage('parity-retry-user-1', 'fixture retry prompt'), { surfaceOp: 'append' })
  add('step/start', { turn: 1, step: 1 })
  add('request/header', { header: { config: { provider: RETRY, model: RETRY_MODEL } }, reason: 'initial' })

  const staleUsage = usage(999, 999, 999, 999)
  const failedUsage = usage(111, 22, 7, 9)
  let at = c.peekTime()
  add('assistant/attempt', {
    turn: 1,
    step: 1,
    stream: [
      { type: 'chunk', time: at, chunk: { type: 'usage', usage: staleUsage } },
      { type: 'chunk', time: at + 1, chunk: { type: 'usage', usage: { ...failedUsage } } },
      {
        type: 'chunk',
        time: at + 2,
        chunk: {
          type: 'finish',
          reason: { kind: 'error', failure: { message: 'fixture transient failure', code: 'FIXTURE_RETRYABLE' } },
        },
      },
    ],
  })
  add('llm/retry', {
    retryId: 'parity-retry-1',
    turn: 1,
    step: 1,
    provider: RETRY,
    mode: 'normal',
    policyKey: 'fixture-retry-policy',
    retry: 1,
    maxRetries: 3,
    delayMs: 10,
    failure: { message: 'fixture transient failure', code: 'FIXTURE_RETRYABLE' },
  })
  add('llm/retry-started', { retryId: 'parity-retry-1', turn: 1, step: 1, retry: 1 })

  const successUsage = usage(222, 33, 44, 5)
  at = c.peekTime()
  add('assistant/message', assistantData(
    1, 1,
    assistantMessage('parity-retry-assistant-1', RETRY, RETRY_MODEL, 'fixture retry succeeded'),
    usageStream(at, successUsage),
    successUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 1, step: 1 })
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })

  return events
}

function cacheWriteEvents() {
  const c = clock(0, 4)
  const events = []
  const add = (type, data, extra) => events.push(c.add(type, data, extra))

  add('turn/start', { turn: 1 })
  add('user/message', userMessage('parity-cachewrite-user-1', 'fixture cache write prompt'), { surfaceOp: 'append' })
  add('step/start', { turn: 1, step: 1 })
  add('request/header', { header: { config: { provider: CACHE_WRITE, model: CACHE_WRITE_MODEL } }, reason: 'initial' })
  const cacheOnly = usage(0, 0, 0, 4096)
  let at = c.peekTime()
  add('assistant/message', assistantData(
    1, 1,
    assistantMessage('parity-cachewrite-assistant-1', CACHE_WRITE, CACHE_WRITE_MODEL, 'fixture cache write only'),
    usageStream(at, cacheOnly),
    cacheOnly,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 1, step: 1 })

  add('step/start', { turn: 1, step: 2 })
  const zeroUsage = usage(0, 0, 0, 0)
  at = c.peekTime()
  add('assistant/message', assistantData(
    1, 2,
    assistantMessage('parity-cachewrite-assistant-2', CACHE_WRITE, CACHE_WRITE_MODEL, 'fixture zero token request'),
    usageStream(at, zeroUsage),
    zeroUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 1, step: 2 })
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })

  return events
}

function forkParentEvents() {
  const c = clock(0, 5)
  const events = []
  const add = (type, data, extra) => events.push(c.add(type, data, extra))

  add('turn/start', { turn: 1 })
  add('user/message', userMessage('parity-fork-parent-user-1', 'fixture parent prompt one'), { surfaceOp: 'append' })
  add('step/start', { turn: 1, step: 1 })
  add('request/header', { header: { config: { provider: FORK_PARENT, model: FORK_PARENT_MODEL } }, reason: 'initial' })
  const firstUsage = usage(500, 60, 20, 4)
  let at = c.peekTime()
  add('assistant/message', assistantData(
    1, 1,
    assistantMessage('parity-fork-parent-assistant-1', FORK_PARENT, FORK_PARENT_MODEL, 'fixture parent answer one'),
    usageStream(at, firstUsage),
    firstUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 1, step: 1 })
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })

  c.atDay(6)
  add('turn/start', { turn: 2 })
  add('user/message', userMessage('parity-fork-parent-user-2', 'fixture parent prompt two'), { surfaceOp: 'append' })
  add('step/start', { turn: 2, step: 1 })
  add('request/header', { header: { config: { provider: FORK_ALT, model: FORK_ALT_MODEL } }, reason: 'change' })
  const secondUsage = usage(600, 70, 30, 6)
  at = c.peekTime()
  add('assistant/message', assistantData(
    2, 1,
    assistantMessage('parity-fork-parent-assistant-2', FORK_ALT, FORK_ALT_MODEL, 'fixture parent answer two'),
    usageStream(at, secondUsage),
    secondUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 2, step: 1 })
  add('turn/end', { turn: 2, reason: { kind: 'completed' } })

  return events
}

export function buildChildEvents(startSeq) {
  const c = clock(startSeq, 7)
  const events = []
  const add = (type, data, extra) => events.push(c.add(type, data, extra))

  add('turn/start', { turn: 3 })
  add('user/message', userMessage('parity-fork-child-user-1', 'fixture child prompt'), { surfaceOp: 'append' })
  add('step/start', { turn: 3, step: 1 })
  add('request/header', { header: { config: { provider: FORK_CHILD, model: FORK_CHILD_MODEL } }, reason: 'resume' })
  const childUsage = usage(300, 40, 12, 8)
  let at = c.peekTime()
  add('assistant/message', assistantData(
    3, 1,
    assistantMessage('parity-fork-child-assistant-1', FORK_CHILD, FORK_CHILD_MODEL, 'fixture child answer'),
    usageStream(at, childUsage),
    childUsage,
  ), { surfaceOp: 'append' })
  add('step/end', { turn: 3, step: 1 })
  add('turn/end', { turn: 3, reason: { kind: 'completed' } })

  return events
}

const ORDINARY_EVENTS = ordinaryEvents()
const RETRY_EVENTS = retryEvents()
const CACHE_WRITE_EVENTS = cacheWriteEvents()
const FORK_PARENT_EVENTS = forkParentEvents()
export const FORK_AT = FORK_PARENT_EVENTS.length - 1
export const FORK_CHILD_START_SEQ = FORK_PARENT_EVENTS.length + 1

/**
 * Creation plan consumed by the in-Host probe. Plain rows are created with
 * ctx.sessionData.create + append/flush/close; the child is created with the
 * public SessionData.fork(childId, { at, meta }) API after the parent is flushed.
 */
export const FIXTURES = Object.freeze([
  { id: FIXTURE_IDS.ordinary, title: '普通成功 usage（两个接入点/模型、两个自然日、一条无 usage 的 assistant）', kind: 'plain', createdAt: dayStart(1), events: ORDINARY_EVENTS },
  { id: FIXTURE_IDS.retry, title: '失败重试（assistant/attempt 最后一个 usage chunk + llm/retry-started + assistant/message）', kind: 'plain', createdAt: dayStart(3), events: RETRY_EVENTS },
  { id: FIXTURE_IDS.cacheWrite, title: '仅 cacheWrite 与零 token 请求', kind: 'plain', createdAt: dayStart(4), events: CACHE_WRITE_EVENTS },
  { id: FIXTURE_IDS.forkParent, title: 'fork 父会话（两个模型、两天）', kind: 'fork-parent', createdAt: dayStart(5), events: FORK_PARENT_EVENTS },
  { id: FIXTURE_IDS.forkChild, title: 'fork 子会话（继承父前缀只读不重复计，只计子会话新 usage）', kind: 'fork-child', parentId: FIXTURE_IDS.forkParent, forkAt: FORK_AT, startSeq: FORK_CHILD_START_SEQ, createdAt: dayStart(7) },
])

function bucket(day, endpoint, model, m, h, o, cw, n) {
  return { day: dayKey(day), endpoint, model, m, h, o, cw, n }
}

/** Independent, hand-authored ground truth. No production fold code computes these numbers. */
export const EXPECTED_STATS = Object.freeze({
  [FIXTURE_IDS.ordinary]: {
    requests: 2,
    assistantMessages: 3,
    withoutUsage: 1,
    unattributedAttempts: 0,
    buckets: [
      bucket(1, ALPHA, ALPHA_MODEL, 1000, 120, 40, 15, 1),
      bucket(2, BETA, BETA_MODEL, 420, 0, 18, 0, 1),
    ],
  },
  [FIXTURE_IDS.retry]: {
    requests: 2,
    assistantMessages: 1,
    withoutUsage: 0,
    unattributedAttempts: 0,
    buckets: [
      bucket(3, RETRY, RETRY_MODEL, 333, 55, 51, 14, 2),
    ],
  },
  [FIXTURE_IDS.cacheWrite]: {
    requests: 2,
    assistantMessages: 2,
    withoutUsage: 0,
    unattributedAttempts: 0,
    buckets: [
      bucket(4, CACHE_WRITE, CACHE_WRITE_MODEL, 0, 0, 0, 4096, 2),
    ],
  },
  [FIXTURE_IDS.forkParent]: {
    requests: 2,
    assistantMessages: 2,
    withoutUsage: 0,
    unattributedAttempts: 0,
    buckets: [
      bucket(5, FORK_PARENT, FORK_PARENT_MODEL, 500, 60, 20, 4, 1),
      bucket(6, FORK_ALT, FORK_ALT_MODEL, 600, 70, 30, 6, 1),
    ],
  },
  [FIXTURE_IDS.forkChild]: {
    requests: 1,
    assistantMessages: 3,
    withoutUsage: 0,
    unattributedAttempts: 0,
    buckets: [
      bucket(7, FORK_CHILD, FORK_CHILD_MODEL, 300, 40, 12, 8, 1),
    ],
  },
})

export const EXPECTED_SUMMARY = Object.freeze({
  tokens: 1613 + 453 + 4096 + 1290 + 360,
  requests: 2 + 2 + 2 + 2 + 1,
})
