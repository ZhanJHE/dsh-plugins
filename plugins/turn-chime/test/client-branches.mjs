/**
 * turn-chime Client branch tests. Zero dependencies, no runtime mutation.
 * Run: node plugins/turn-chime/test/client-branches.mjs
 *
 * The real client bundle is loaded through a mocked `window.__ModuleLoader__`,
 * so the tests exercise shipped code without a browser.
 */
const failures = []
let checks = 0
const check = (ok, message) => { checks += 1; if (!ok) failures.push(message) }

const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = fn => realSetTimeout(fn, 0)
const flush = () => new Promise(resolve => realSetTimeout(resolve, 10))
const setAway = away => {
  document.visibilityState = away ? 'hidden' : 'visible'
  document.hasFocus = () => !away
}
const resetAudio = () => {
  const gesture = effects.find(entry => entry.label === 'turn-chime: gesture unlock')
  const cleanup = gesture.fn()
  cleanup()
  gesture.fn()
}

let definition
const windowListeners = new Map()
const debugMessages = []
const notices = []

class FakeAudioContext {
  constructor() {
    this.state = 'running'
    this.currentTime = 0
    this.destination = {}
  }
  createOscillator() {
    return {
      type: '',
      frequency: { setValueAtTime() {} },
      connect() {},
      start() {},
      stop() {},
    }
  }
  createGain() {
    return {
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
    }
  }
  resume() { this.state = 'running'; return Promise.resolve() }
  close() { this.state = 'closed'; return Promise.resolve() }
}

class StalledAudioContext {
  constructor() {
    this.state = 'suspended'
    this.currentTime = 0
    this.destination = {}
  }
  createOscillator() { throw new Error('should not schedule tones') }
  createGain() { throw new Error('should not schedule tones') }
  resume() { return Promise.reject(new Error('blocked by background policy')) }
  close() {}
}

globalThis.window = {
  __ModuleLoader__: { load: def => { definition = def } },
  AudioContext: FakeAudioContext,
  addEventListener: (type, fn) => windowListeners.set(type, fn),
  removeEventListener: (type, fn) => { if (windowListeners.get(type) === fn) windowListeners.delete(type) },
  focus: () => {},
}
globalThis.document = {
  visibilityState: 'visible',
  hidden: false,
  hasFocus: () => true,
}
globalThis.Notification = class {
  constructor(title, options) {
    this.title = title
    this.options = options
    notices.push({ title, options })
  }
  close() {}
}
Notification.permission = 'granted'
Notification.requestPermission = () => Promise.resolve('granted')

let fetchQueue = []
const fetchUrls = []
globalThis.fetch = async url => {
  fetchUrls.push(url)
  const body = fetchQueue.length > 0 ? fetchQueue.shift() : { ok: true, turns: [] }
  return { ok: true, json: async () => body }
}

const originalDebug = console.debug
console.debug = (...args) => debugMessages.push(args.join(' '))

await import('../client.js')
check(definition !== undefined, 'client bundle registered a definition')
check(definition?.id === '@local/turn-chime', 'client module id equals package name')

const stubReact = {
  createElement(type, props, ...children) { return { type, props, children } },
  useState(initial) { return [initial, () => {}] },
  useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
}
const api = definition.factory(name => {
  if (name === 'react') return stubReact
  throw new Error(`unexpected import ${name}`)
})
check(api !== undefined && typeof api.apply === 'function', 'factory returns an API with apply')
check(JSON.stringify(api.inject) === JSON.stringify(['slots', 'locale', 'remote']), 'inject declares slots, locale and remote')

const effects = []
let onStatus
let stopStatus = 0
const registeredSlots = []
const ctx = {
  locale: {
    bind: () => key => key,
    register: () => () => {},
  },
  effect(fn, label) { effects.push({ fn, label }); return () => {} },
  slots: {
    inject(name, register) {
      check(name === 'shell.overlay', 'notice registers in the shell overlay slot')
      return register()
    },
    register(spec, component) {
      registeredSlots.push({ spec, component })
      return () => {}
    },
  },
  remote: {
    $on: (event, handler) => {
      check(event === 'api-session/activity', 'subscribes to the forwarded durable activity signal')
      onStatus = handler
      return () => { stopStatus += 1 }
    },
  },
}
api.apply(ctx)
for (const entry of effects) entry.fn()
check(typeof onStatus === 'function', 'activity signal handler was installed')
check(windowListeners.has('pointerdown') && windowListeners.has('keydown'), 'gesture listeners were installed')
const noticeSlot = registeredSlots.find(entry => entry.spec?.id === 'turn-chime.notice')
check(noticeSlot !== undefined, 'permission notice slot is registered')
Notification.permission = 'denied'
windowListeners.get('pointerdown')?.()
await flush()
const noticeView = noticeSlot?.component()
check(JSON.stringify(noticeView ?? null).includes('notice.denied'),
  'denied permission renders a visible dismissible notice')
Notification.permission = 'granted'
windowListeners.get('pointerdown')?.()
await flush()
check(noticeSlot?.component() === null, 'granted permission hides the notice')

const heartbeat = (sessionId) => {
  onStatus(sessionId, Date.now())
  return flush()
}

const turn = (sessionId, seq, reason = 'complete') => ({ sessionId, seq, reason, time: 1, turn: 1 })

// 1. A durable turn/end record is pulled and notified on running=false.
setAway(true)
fetchQueue = [{ ok: true, turns: [turn('session-a', 1)] }]
notices.length = 0
await heartbeat('session-a', false)
check(fetchUrls.includes('/dsh-turn-chime/turns'), 'pulls the authenticated turns route')
check(notices.length === 1, `turn/end emits one notification (got ${notices.length})`)
check(notices[0]?.options?.body === 'notify.body', 'successful turn uses the completion copy')
check(notices[0]?.options?.silent === true, 'audible Web Audio keeps the notification silent')

// 2. Rapid activity for one Session is debounced into a single pull.
const before = fetchUrls.length
setAway(true)
fetchQueue = [{ ok: true, turns: [turn('session-debounce', 2)] }]
notices.length = 0
onStatus('session-debounce', 100)
onStatus('session-debounce', 101)
await flush()
check(fetchUrls.length - before === 1, 'rapid activity coalesces to one pull')
check(notices.length === 1, 'the coalesced pull notifies once')
setAway(false)

// 3. The same durable record is not notified twice. Retries consume the same
// stale record up to the bounded count, then stop.
fetchQueue = [
  { ok: true, turns: [turn('session-a', 1)] },
  { ok: true, turns: [turn('session-a', 1)] },
  { ok: true, turns: [turn('session-a', 1)] },
]
notices.length = 0
await heartbeat('session-a', false)
check(notices.length === 0, 'a seen turn/end seq is not duplicated')
for (let turn = 0; turn < 10; turn += 1) await flush() // drain bounded stale-record retries

// 4. A different Session is independent while running.
fetchQueue = [{ ok: true, turns: [turn('session-b', 2)] }]
notices.length = 0
setAway(false)
await heartbeat('session-b', false)
check(notices.length === 0, 'focused page does not notify')

// 5. A hidden page notifies and filters by sessionId.
setAway(true)
fetchQueue = [{ ok: true, turns: [turn('session-c', 3), turn('session-d', 4)] }]
notices.length = 0
await heartbeat('session-c', false)
check(notices.length === 1, `hidden page notifies only for the signalled Session (got ${notices.length})`)
setAway(false)

// 6. A failed reason switches the copy.
fetchQueue = [{ ok: true, turns: [turn('session-e', 5, 'error')] }]
setAway(true)
notices.length = 0
await heartbeat('session-e', false)
check(notices[0]?.options?.body === 'notify.body.failure', 'failed turn uses the failure copy')
setAway(false)

for (const [index, reason] of ['aborted', 'blocked', 'interrupted', 'max-tokens', 'forked'].entries()) {
  const sessionId = `session-fail-${index}`
  fetchQueue = [{ ok: true, turns: [turn(sessionId, 20 + index, reason)] }]
  setAway(true)
  notices.length = 0
  await heartbeat(sessionId, false)
  check(notices[0]?.options?.body === 'notify.body.failure', `${reason} turn uses the failure copy`)
  setAway(false)
}

// 7. Denied permission suppresses the notification.
fetchQueue = [{ ok: true, turns: [turn('session-f', 6)] }]
setAway(true)
Notification.permission = 'denied'
notices.length = 0
await heartbeat('session-f', false)
check(notices.length === 0, 'denied notification permission suppresses the notice')
Notification.permission = 'granted'
setAway(false)

// 8. Missing AudioContext keeps the notification audible.
delete window.AudioContext
delete window.webkitAudioContext
resetAudio()
fetchQueue = [{ ok: true, turns: [turn('session-g', 7)] }]
setAway(true)
notices.length = 0
await heartbeat('session-g', false)
check(notices.length === 1, 'missing AudioContext still notifies')
check(notices[0]?.options?.silent === false, 'missing AudioContext makes the notification audible')
window.AudioContext = FakeAudioContext
setAway(false)

// 9. A rejected resume keeps the notification audible.
window.AudioContext = StalledAudioContext
resetAudio()
fetchQueue = [{ ok: true, turns: [turn('session-h', 8)] }]
setAway(true)
notices.length = 0
await heartbeat('session-h', false)
check(notices[0]?.options?.silent === false, 'rejected resume makes the notification audible')
window.AudioContext = FakeAudioContext
setAway(false)

// 10. An early status signal retries until the durable record commits.
const callsBefore = fetchUrls.length
fetchQueue = [{ ok: true, turns: [] }, { ok: true, turns: [turn('session-i', 9)] }]
setAway(true)
notices.length = 0
await heartbeat('session-i', false)
await flush()
check(fetchUrls.length - callsBefore === 2, 'an empty pull is retried once')
check(notices.length === 1, 'the retried pull emits the notification')
setAway(false)

// 10b. A previous completed turn in the same session is not a reason to give
// up retrying: the new turn's durable record can still commit late.
const previousRecordCalls = fetchUrls.length
fetchQueue = [{ ok: true, turns: [turn('session-i', 9)] }, { ok: true, turns: [turn('session-i', 10)] }]
setAway(true)
notices.length = 0
await heartbeat('session-i', false)
await flush()
check(fetchUrls.length - previousRecordCalls === 2, 'an existing older record still retries for the new turn')
check(notices.length === 1, 'the delayed new record emits a notification after the old record')
check(fetchUrls.length - previousRecordCalls === 2
  && notices[0]?.options?.body === 'notify.body', 'the delayed new turn uses completion copy')
setAway(false)

// 11. The signal subscription is disposed by its effect cleanup.
const signalEffect = effects.find(entry => entry.label === 'turn-chime: completion signal')
check(signalEffect !== undefined, 'completion signal effect is labelled')
const cleanup = signalEffect.fn()
check(typeof cleanup === 'function', 'signal effect returns a disposer')
cleanup()
check(stopStatus === 1, 'cleanup stops the remote subscription')

console.debug = originalDebug

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`OK — turn-chime client branches: ${checks} checks passed`)
