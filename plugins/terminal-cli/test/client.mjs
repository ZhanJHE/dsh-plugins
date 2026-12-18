import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
assert.equal(clientSource.includes('Bearer'), false, 'the desktop client must never receive a CLI token')
const captured = {}
globalThis.window = {
  __ModuleLoader__: { load(entry) { captured.id = entry.id; captured.factory = entry.factory } },
}
eval(clientSource)
assert.equal(captured.id, '@local/terminal-cli')
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useCallback: fn => fn,
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useState: value => [value, () => {}],
  useSyncExternalStore: (subscribe, get) => get(),
}
const mod = captured.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected module ${name}`)
})
assert.deepEqual(mod.inject, ['slots', 'locale'])

let source
class FakeEventSource {
  constructor(url) { this.url = url; source = this; this.closed = false }
  close() { this.closed = true }
}
globalThis.EventSource = FakeEventSource

const registrations = []
const disposed = []
const ctx = {
  effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  locale: { register() { return () => {} }, bind: () => key => key },
  slots: {
    inject(name, factory) { return factory() },
    register(entry, component) {
      assert.equal(typeof component, 'function')
      registrations.push(entry)
      return () => disposed.push(entry)
    },
  },
}
mod.apply(ctx)
assert.match(source.url, /^\/ck-suite\/terminal-cli\/stream\?clientId=ui-/u)
assert.deepEqual(registrations.map(entry => entry.name).sort(), [
  'conversation.composer.dock', 'conversation.session.header.actions', 'sidebar.session.row.trailing',
])
assert.equal(registrations.find(entry => entry.name === 'conversation.composer.dock').id, 'terminal-cli.open-reporter')

// The Host's snapshot installs the chain selector only while a terminal owns a Session.
source.onmessage({ data: JSON.stringify({ type: 'snapshot', leases: [
  { sessionId: 's1', ownerKind: 'cli', ownerIds: ['cli-x'], waiters: [], pending: 0 },
  { sessionId: 's2', ownerKind: 'ui', ownerIds: ['ui-x'], waiters: [], pending: 0 },
] }) })
const locked = registrations.find(entry => entry.name === 'conversation.composer')
assert.equal(locked.priority, -100)
assert.notEqual(locked.select({ sessionId: 's1' }), null)
assert.equal(locked.select({ sessionId: 's2' }), null)
assert.equal(locked.select({ sessionId: 'other' }), null)

// Releasing the terminal removes our entry so DSH's native composer and
// approval/question cards return immediately.
source.onmessage({ data: JSON.stringify({ type: 'lease', lease: {
  sessionId: 's1', ownerKind: null, ownerIds: [], waiters: [], pending: 0,
} }) })
assert.equal(disposed.includes(locked), true)
source.onmessage({ data: JSON.stringify({ type: 'lease', lease: {
  sessionId: 's1', ownerKind: 'ui', ownerIds: ['ui-x'], waiters: [], pending: 0,
} }) })
assert.equal(registrations.filter(entry => entry.name === 'conversation.composer').length, 1)

delete globalThis.EventSource
delete globalThis.window
console.log('OK — terminal-cli desktop client: lease stream, native composer replacement, cleanup')
