/**
 * turn-chime Host branch tests. Zero dependencies, no runtime mutation.
 * Run: node plugins/turn-chime/test/host-branches.mjs
 */
const failures = []
let checks = 0
const check = (ok, message) => { checks += 1; if (!ok) failures.push(message) }

const { apply, inject } = await import('../index.js')
check(JSON.stringify(inject) === JSON.stringify(['webServer']),
  'Host inject declares webServer for the secure route')

const effects = []
const listeners = new Map()
const routes = []
const ctx = {
  get(name) {
    if (name === 'webServer') {
      return { register: route => { routes.push(route); return () => {} } }
    }
    if (name === 'connection') return { requestRejection: () => undefined }
    return undefined
  },
  on(event, handler) {
    listeners.set(event, handler)
    return () => {}
  },
  effect(fn, label) {
    effects.push({ fn, label })
    return () => {}
  },
}

apply(ctx)
check(effects.some(entry => entry.label === 'turn-chime: turn/end collector'), 'turn/end collector effect is registered')
check(effects.some(entry => entry.label === 'turn-chime:turns'), 'authenticated route effect is registered')

for (const entry of effects) entry.fn()
check(routes.length === 1, `exactly one exact route is registered (got ${routes.length})`)
check(routes[0]?.kind === 'exact', 'route uses the exact kind')
check(routes[0]?.path === '/dsh-turn-chime/turns', 'route path is stable')
check(typeof routes[0]?.handler === 'function', 'route handler is installed')

const onSessionEvent = listeners.get('session/event')
check(typeof onSessionEvent === 'function', 'Host listens to session/event')

const readRoute = async () => {
  const res = {
    statusCode: 0,
    headers: {},
    body: undefined,
    writableEnded: false,
    setHeader(key, value) { this.headers[key] = value },
    end(body) { this.body = body },
  }
  await routes[0].handler({ headers: {}, method: 'GET', url: routes[0].path }, res)
  return {
    status: res.statusCode,
    contentType: res.headers['content-type'],
    payload: res.body === undefined ? undefined : JSON.parse(res.body),
  }
}

const initial = await readRoute()
check(initial.status === 200, `route answers 200 (got ${initial.status})`)
check(typeof initial.contentType === 'string' && initial.contentType.includes('application/json'), 'route answers JSON')
check(initial.payload?.ok === true && Array.isArray(initial.payload.turns), 'route envelope is ok + turns[]')
check(initial.payload.turns.length === 0, 'no turn/end records before any event')

onSessionEvent({ id: 's1' }, { type: 'user/message', seq: 1, time: 1, data: {} })
check((await readRoute()).payload.turns.length === 0, 'non turn/end events are ignored')

onSessionEvent({ id: 's1' }, { type: 'turn/end', seq: 2, time: 2, data: { reason: 'complete', turn: 3 } })
const after = await readRoute()
check(after.payload.turns.length === 1, 'a turn/end event is collected')
check(after.payload.turns[0].sessionId === 's1', 'collected record carries the session id')
check(after.payload.turns[0].seq === 2, 'collected record carries the durable seq')
check(after.payload.turns[0].reason === 'complete', 'collected record carries the reason')

onSessionEvent({ id: 's1' }, { type: 'turn/end', seq: 3, time: 3, data: { reason: 'error' } })
const replaced = await readRoute()
check(replaced.payload.turns.length === 1, 'only the latest turn per Session is kept')
check(replaced.payload.turns[0].seq === 3 && replaced.payload.turns[0].reason === 'error',
  'latest durable record replaces the older one')

onSessionEvent({ id: 's2' }, { type: 'turn/end', seq: 1, time: 4, data: {} })
check((await readRoute()).payload.turns.length === 2, 'different Sessions are tracked independently')

// DSH 0.3 turn/end reasons are objects with a kind; older string reasons remain readable.
onSessionEvent({ id: 's3' }, {
  type: 'turn/end', seq: 4, time: 5,
  data: { reason: { kind: 'error', error: { message: 'model failed' } }, turn: 2 },
})
const errorTurn = (await readRoute()).payload.turns.find(item => item.sessionId === 's3')
check(errorTurn?.reason === 'error', 'object-shaped failed turn/end reason carries its kind')
onSessionEvent({ id: 's4' }, {
  type: 'turn/end', seq: 5, time: 6,
  data: { reason: { kind: 'completed' }, turn: 1 },
})
const completedTurn = (await readRoute()).payload.turns.find(item => item.sessionId === 's4')
check(completedTurn?.reason === 'completed', 'object-shaped completed turn/end reason carries its kind')

for (let i = 0; i < 250; i += 1) {
  onSessionEvent({ id: `bulk-${i}` }, { type: 'turn/end', seq: i, time: i, data: {} })
}
check((await readRoute()).payload.turns.length <= 200, 'record map is bounded to 200 entries')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`OK — turn-chime host branches: ${checks} checks passed`)
