/**
 * Host behavior checks for `/btw`, with no DSH installation or model call.
 * Run: node plugins/btw/test/host.mjs
 */
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const moduleUrl = pathToFileURL(join(root, 'plugins', 'btw', 'index.js')).href
const { apply, executeBtw, inject, openedResult, RESULT_PREFIX } = await import(moduleUrl)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function makeHarness({
  forks = [],
  fallbackForks = [],
  forkSessionResults = [],
  forkSession = false,
  promptError,
  sidechat = true,
} = {}) {
  const forkQueue = [...forks]
  const fallbackQueue = [...fallbackForks]
  const forkSessionQueue = [...forkSessionResults]
  const forkCalls = []
  const fallbackForkCalls = []
  const forkSessionCalls = []
  const planCalls = []
  const promptCalls = []
  const registrations = []
  const disposers = []
  const pendingSidechat = []
  let disposed = 0
  const ctx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(deps, callback) {
      if (!deps.includes('sidechat')) return
      if (sidechat) callback(scope)
      else pendingSidechat.push(() => callback(scope))
    },
    commands: {
      register(definition) {
        registrations.push(definition)
        return () => { disposed += 1 }
      },
    },
    sidechat: {
      async fork(request) {
        forkCalls.push(request)
        const next = forkQueue.shift()
        if (next instanceof Error) throw next
        return next
      },
    },
    sessionController: {
      async fork(request) {
        fallbackForkCalls.push(request)
        const next = fallbackQueue.shift()
        if (next instanceof Error) throw next
        return next
      },
      ...(forkSession ? {
        async forkSession(sessionId, plan) {
          forkSessionCalls.push({ sessionId, plan })
          const next = forkSessionQueue.shift()
          if (next instanceof Error) throw next
          const observation = { header: { id: sessionId } }
          let planned
          try {
            planned = plan(observation)
          } catch (error) {
            planCalls.push({ sessionId, observation, error })
            throw error
          }
          const result = await planned
          planCalls.push({ sessionId, observation, result })
          return next
        },
      } : {}),
      async prompt(request, signal) {
        promptCalls.push({ request, signal })
        if (promptError !== undefined) throw promptError
        return { accepted: true }
      },
    },
  }
  const scope = ctx
  apply(ctx)
  return {
    ctx,
    definition: registrations.length === 1 ? registrations[0] : undefined,
    registrations,
    forkCalls,
    fallbackForkCalls,
    forkSessionCalls,
    planCalls,
    promptCalls,
    get disposed() { return disposed },
    enableSidechat() {
      while (pendingSidechat.length > 0) pendingSidechat.shift()()
    },
    dispose() { for (const disposer of disposers) disposer() },
  }
}

check(Array.isArray(inject), 'inject is an array')
for (const service of ['commands', 'sessionController']) {
  check(inject.includes(service), `inject declares ${service}`)
}
check(!inject.includes('sidechat'), 'optional sidechat is not a hard inject dependency')
check(inject.length === 2, 'inject declares exactly the required services')
check(openedResult('side-1') === `${RESULT_PREFIX}side-1 opened.`, 'openedResult emits the stable Client-readable text')

{
  const harness = makeHarness()
  const definition = harness.definition
  check(harness.registrations.length === 1, 'apply registers one command')
  check(definition?.name === 'btw', 'command name is btw')
  check(typeof definition?.description === 'string' && definition.description.length > 0,
    'command has a description')
  check(definition?.input?.hint === '[question]', 'command advertises the optional question hint')
  check(definition?.input?.attachments !== true, 'command does not declare attachment support')
  check(typeof definition?.handler === 'function', 'command has a handler')
  harness.dispose()
  check(harness.disposed === 1, 'disposing the plugin unregisters the command')
}

{
  const signal = new AbortController().signal
  const harness = makeHarness({ forks: [{ sessionId: 'side-empty' }] })
  const result = await harness.definition.handler({
    agent: { id: 'main-1', session: { header: {} } },
    rawInput: '   ',
    signal,
  })
  check(harness.forkCalls.length === 1, 'blank /btw forks once')
  check(JSON.stringify(harness.forkCalls[0]) === JSON.stringify({ sessionId: 'main-1' }),
    'fork targets the exact receiving Session and does not invent a title prefix')
  check(harness.fallbackForkCalls.length === 0, 'available sidechat service is preferred')
  check(harness.forkSessionCalls.length === 0, 'available sidechat does not use forkSession')
  check(harness.promptCalls.length === 0, 'blank /btw does not submit an empty prompt')
  check(result.kind === 'success' && result.text === 'Side conversation side-empty opened.',
    'blank /btw returns the opened marker for the Client')
}

{
  const signal = new AbortController().signal
  const harness = makeHarness({ forks: [{ sessionId: 'side-question' }] })
  const result = await harness.definition.handler({
    agent: { id: 'main-2', session: { header: { origin: undefined } } },
    rawInput: '   Why did you choose this approach?  ',
    signal,
  })
  check(harness.forkCalls.length === 1, '/btw with a question forks once')
  check(harness.fallbackForkCalls.length === 0 && harness.forkSessionCalls.length === 0,
    'question path keeps sidechat ahead of both sessionController fallbacks')
  check(harness.promptCalls.length === 1, '/btw with a question submits exactly one prompt')
  const call = harness.promptCalls[0]
  check(call?.signal === signal, 'prompt call forwards the command cancellation signal')
  check(call?.request?.sessionId === 'side-question', 'prompt is addressed to the new side conversation')
  check(call?.request?.mode === 'queue', 'prompt uses ordinary queue mode')
  check(/^btw-[0-9a-f-]{36}$/u.test(call?.request?.requestId ?? ''), 'prompt uses a unique btw requestId')
  check(JSON.stringify(call?.request?.content) ===
    JSON.stringify([{ type: 'text', text: 'Why did you choose this approach?' }]),
  'prompt trims only the separator and outer whitespace')
  check(result.kind === 'success' && result.text === 'Side conversation side-question opened.',
    'question path returns the opened marker')
}

{
  const harness = makeHarness({ forks: [{ sessionId: 'side-missing-signal' }] })
  const result = await harness.definition.handler({
    agent: { id: 'main-no-signal', session: { header: {} } },
    rawInput: 'Explain this line',
    signal: undefined,
  })
  check(harness.promptCalls.length === 1 && harness.promptCalls[0].signal instanceof AbortSignal,
    'missing command signal falls back to a live AbortSignal')
  check(result.kind === 'success', 'missing command signal does not break prompt submission')
}

{
  const harness = makeHarness({ sidechat: false, fallbackForks: [{ sessionId: 'fallback-empty' }] })
  const result = await harness.definition.handler({
    agent: { id: 'main-without-sidechat', session: { header: {} } },
    rawInput: '',
    signal: new AbortController().signal,
  })
  check(harness.fallbackForkCalls.length === 1 && harness.forkSessionCalls.length === 0,
    '0.3 without sidechat falls back to sessionController.fork')
  check(JSON.stringify(harness.fallbackForkCalls[0]) ===
    JSON.stringify({ sessionId: 'main-without-sidechat', origin: 'side' }),
  'fallback fork explicitly requests side origin')
  check(result.kind === 'success' && result.text === 'Side conversation fallback-empty opened.',
    'fallback fork returns the opened marker')
}

{
  const harness = makeHarness({
    sidechat: false,
    fallbackForks: [{ sessionId: 'fallback-question' }],
  })
  const result = await harness.definition.handler({
    agent: { id: 'main-fallback-question', session: { header: {} } },
    rawInput: 'What changed here?',
    signal: new AbortController().signal,
  })
  check(harness.fallbackForkCalls.length === 1 && harness.forkSessionCalls.length === 0,
    '0.3 fallback fork runs once for an argued command')
  check(harness.promptCalls.length === 1 && harness.promptCalls[0].request.sessionId === 'fallback-question',
    'fallback fork still submits the question to the child')
  check(result.kind === 'success', 'fallback question path succeeds')
}

{
  const harness = makeHarness({
    sidechat: true,
    forkSession: true,
    forks: [{ sessionId: 'sidechat-preferred-child' }],
    forkSessionResults: [{ sessionId: 'forkSession-must-not-run' }],
    fallbackForks: [{ sessionId: 'fork-must-not-run' }],
  })
  const result = await harness.definition.handler({
    agent: { id: 'sidechat-preferred-source', session: { header: {} } },
    rawInput: '',
  })
  check(harness.forkCalls.length === 1 && harness.forkSessionCalls.length === 0
    && harness.fallbackForkCalls.length === 0,
  'sidechat stays ahead of forkSession and fork even when both are available')
  check(result.kind === 'success' && result.text === 'Side conversation sidechat-preferred-child opened.',
    'sidechat-preferred path returns its own child id')
}

{
  const harness = makeHarness({
    sidechat: false,
    forkSession: true,
    forkSessionResults: [{ sessionId: 'forkSession-question' }],
    fallbackForks: [{ sessionId: 'fork-must-not-run' }],
  })
  const result = await harness.definition.handler({
    agent: { id: 'main-forkSession-question', session: { header: {} } },
    rawInput: 'What changed here?',
    signal: new AbortController().signal,
  })
  check(harness.forkSessionCalls.length === 1 && harness.fallbackForkCalls.length === 0,
    '0.4 without sidechat calls forkSession once and never fork')
  check(harness.forkSessionCalls[0].sessionId === 'main-forkSession-question',
    '0.4 forkSession receives the exact receiving Session id')
  check(typeof harness.forkSessionCalls[0].plan === 'function',
    '0.4 forkSession receives a planner function')
  check(harness.planCalls.length === 1
    && harness.planCalls[0].sessionId === 'main-forkSession-question'
    && harness.planCalls[0].observation.header.id === 'main-forkSession-question',
  '0.4 planner observes the source Session selected by the parent id')
  const plan = harness.planCalls[0].result
  check(JSON.stringify(plan) ===
    JSON.stringify({ cut: { kind: 'latest-completed-turn' }, meta: { origin: 'side' } }),
  '0.4 planner returns the exact completed-turn cut and side origin')
  check(plan?.cut?.kind === 'latest-completed-turn'
    && JSON.stringify(plan?.meta) === JSON.stringify({ origin: 'side' }),
  '0.4 plan directly records latest-completed-turn and meta.origin=side')
  check(harness.promptCalls.length === 1 && harness.promptCalls[0].request.sessionId === 'forkSession-question',
    '0.4 forkSession still submits the question to the child')
  check(result.kind === 'success' && result.text === 'Side conversation forkSession-question opened.',
    '0.4 forkSession path returns the opened marker')
}

{
  const harness = makeHarness({
    sidechat: false,
    forkSession: true,
    forkSessionResults: [{ sessionId: 'forkSession-empty' }],
    fallbackForks: [{ sessionId: 'fork-must-not-run' }],
  })
  const result = await harness.definition.handler({
    agent: { id: 'main-forkSession-empty', session: { header: {} } },
    rawInput: '   ',
    signal: new AbortController().signal,
  })
  check(harness.forkSessionCalls.length === 1 && harness.promptCalls.length === 0
    && harness.fallbackForkCalls.length === 0,
  '0.4 blank /btw forks through forkSession and sends no prompt')
  check(result.kind === 'success' && result.text === 'Side conversation forkSession-empty opened.',
    '0.4 blank /btw returns the opened marker')
}

{
  const harness = makeHarness({
    sidechat: false,
    forkSession: true,
    forkSessionResults: [new Error('source has no completed turn')],
    fallbackForks: [{ sessionId: 'fork-must-not-run' }],
  })
  const result = await harness.definition.handler({
    agent: { id: 'main-forkSession-error', session: { header: {} } },
    rawInput: 'question',
    signal: new AbortController().signal,
  })
  check(harness.promptCalls.length === 0 && harness.fallbackForkCalls.length === 0,
    '0.4 forkSession failure sends no prompt and never falls through to fork')
  check(result.kind === 'error' && result.text ===
    'Cannot open a side conversation: source has no completed turn',
  '0.4 forkSession failure returns the standard error result')
}

{
  const harness = makeHarness({
    sidechat: false,
    fallbackForks: [new Error('source has no completed turn')],
  })
  const result = await harness.definition.handler({
    agent: { id: 'main-fallback-error', session: { header: {} } },
    rawInput: '',
  })
  check(result.kind === 'error' && result.text ===
    'Cannot open a side conversation: source has no completed turn',
  'fallback fork failure is reported like the primary path')
}

{
  const harness = makeHarness({
    sidechat: false,
    forkSession: true,
    forks: [{ sessionId: 'late-sidechat-child' }],
    forkSessionResults: [{ sessionId: 'forkSession-must-not-run' }],
    fallbackForks: [{ sessionId: 'fallback-must-not-run' }],
  })
  harness.enableSidechat()
  const result = await harness.definition.handler({
    agent: { id: 'main-late-sidechat', session: { header: {} } },
    rawInput: '',
  })
  check(harness.forkCalls.length === 1 && harness.forkSessionCalls.length === 0
    && harness.fallbackForkCalls.length === 0,
    'sidechat service that arrives later becomes the preferred fork path')
  check(result.kind === 'success' && result.text === 'Side conversation late-sidechat-child opened.',
    'late optional service uses the primary result text')
}

for (const origin of ['side', 'subagent']) {
  const harness = makeHarness({ forks: [{ sessionId: 'must-not-exist' }] })
  const result = await harness.definition.handler({
    agent: { id: `${origin}-origin`, session: { header: { origin } } },
    rawInput: 'quick question',
    signal: new AbortController().signal,
  })
  check(harness.forkCalls.length === 0, `/${origin} source is rejected before fork`)
  check(harness.promptCalls.length === 0, `/${origin} source sends no prompt`)
  check(result.kind === 'error' && result.text.includes('only available in a main conversation'),
    `${origin} source receives a clear error`)
}

{
  const harness = makeHarness({ forks: [new Error('session has no started turn')] })
  const result = await harness.definition.handler({
    agent: { id: 'blank-main', session: { header: {} } },
    rawInput: 'question',
    signal: new AbortController().signal,
  })
  check(harness.promptCalls.length === 0, 'failed fork sends no prompt')
  check(result.kind === 'error' && result.text ===
    'Cannot open a side conversation: session has no started turn',
  'fork failure is reported as an error result with its reason')
}

{
  const publicError = Object.assign(new Error('internal details'), { publicMessage: 'public failure' })
  const harness = makeHarness({ forks: [publicError] })
  const result = await harness.definition.handler({
    agent: { id: 'public-error-source', session: { header: {} } },
    rawInput: 'question',
  })
  check(result.kind === 'error' && result.text.endsWith('public failure')
    && !result.text.includes('internal details'),
  'fork error prefers publicMessage over internal message')
}

{
  const thrown = 'x'.repeat(700)
  const harness = makeHarness({ forks: [thrown] })
  const result = await harness.definition.handler({
    agent: { id: 'long-error-source', session: { header: {} } },
    rawInput: '',
  })
  check(result.kind === 'error' && result.text.length <= 531, 'non-Error failure text is bounded')
  check(!result.text.includes('undefined'), 'non-Error failure text does not stringify undefined detail')
}

for (const forked of [{}, { sessionId: '' }, null]) {
  const harness = makeHarness({ forks: [forked] })
  const result = await harness.definition.handler({
    agent: { id: 'empty-id-source', session: { header: {} } },
    rawInput: 'question',
  })
  check(harness.promptCalls.length === 0, 'missing fork id does not send a prompt')
  check(result.kind === 'error' && result.text.includes('returned no side-conversation id'),
    'missing fork id returns an explicit error')
}

for (const runtime of ['0.4', '0.3']) {
  for (const forked of [{}, { sessionId: '' }, { sessionId: 42 }, null, undefined, 'side-id']) {
    const harness = runtime === '0.4'
      ? makeHarness({
        sidechat: false,
        forkSession: true,
        forkSessionResults: [forked],
        fallbackForks: [{ sessionId: 'fork-must-not-run' }],
      })
      : makeHarness({ sidechat: false, fallbackForks: [forked] })
    const result = await harness.definition.handler({
      agent: { id: `invalid-${runtime}-source`, session: { header: {} } },
      rawInput: 'question',
    })
    check(harness.promptCalls.length === 0,
      `${runtime} invalid fork result does not send a prompt`)
    check(result.kind === 'error' && result.text.includes('returned no side-conversation id'),
      `${runtime} invalid fork result returns an explicit error`)
    if (runtime === '0.4') {
      check(harness.forkSessionCalls.length === 1 && harness.fallbackForkCalls.length === 0,
        '0.4 invalid forkSession result never falls through to fork')
    }
  }
}

for (const runtime of ['0.4', '0.3']) {
  const publicError = Object.assign(new Error('internal details'), { publicMessage: 'public failure' })
  const harness = runtime === '0.4'
    ? makeHarness({ sidechat: false, forkSession: true, forkSessionResults: [publicError] })
    : makeHarness({ sidechat: false, fallbackForks: [publicError] })
  const result = await harness.definition.handler({
    agent: { id: `public-error-${runtime}-source`, session: { header: {} } },
    rawInput: 'question',
  })
  check(result.kind === 'error' && result.text.endsWith('public failure')
    && !result.text.includes('internal details'),
  `${runtime} fork error prefers publicMessage over internal message`)
}

for (const runtime of ['0.4', '0.3']) {
  const thrown = 'x'.repeat(700)
  const harness = runtime === '0.4'
    ? makeHarness({ sidechat: false, forkSession: true, forkSessionResults: [thrown] })
    : makeHarness({ sidechat: false, fallbackForks: [thrown] })
  const result = await harness.definition.handler({
    agent: { id: `long-error-${runtime}-source`, session: { header: {} } },
    rawInput: '',
  })
  check(result.kind === 'error' && result.text.length <= 531,
    `${runtime} non-Error failure text is bounded`)
  check(!result.text.includes('undefined'),
    `${runtime} non-Error failure text does not stringify undefined detail`)
}

{
  const harness = makeHarness({
    forks: [{ sessionId: 'side-prompt-error' }],
    promptError: new Error('prompt rejected'),
  })
  const result = await harness.definition.handler({
    agent: { id: 'main-prompt-error', session: { header: {} } },
    rawInput: 'Explain the risk',
    signal: new AbortController().signal,
  })
  check(result.kind === 'error', 'prompt rejection is reported as a command error')
  check(result.text === 'Side conversation side-prompt-error opened. The question was not accepted: prompt rejected',
    'prompt rejection still carries the opened marker and the side Session id')
}

{
  const direct = await executeBtw({
    sidechat: { async fork() { return { sessionId: 'direct-child' } } },
    sessionController: { async prompt() { return { accepted: true } } },
  }, {
    agent: { id: 'direct-parent', session: { header: {} } },
    rawInput: 'direct call',
    signal: new AbortController().signal,
  }, { async fork({ sessionId }) {
    if (sessionId !== 'direct-parent') throw new Error('wrong direct parent')
    return { sessionId: 'direct-child' }
  } })
  check(direct.kind === 'success' && direct.text === 'Side conversation direct-child opened.',
    'exported executor is directly testable')
}

{
  const result = await executeBtw({}, { rawInput: 'no agent' })
  check(result.kind === 'error' && result.text.includes('without an active conversation'),
    'missing agent returns an explicit error')
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — /btw Host command registration, fork, question delivery and failure paths passed')
