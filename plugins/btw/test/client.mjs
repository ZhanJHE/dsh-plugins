/**
 * Browser behavior checks for `btw`, with a minimal module-loader stub.
 * Run: node plugins/btw/test/client.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const source = readFileSync(join(root, 'plugins', 'btw', 'client.js'), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

let captured
new Function('window', source)({
  __ModuleLoader__: {
    load(entry) { captured = entry },
  },
})
check(captured?.id === '@local/btw', 'module loader id is @local/btw')
check(typeof captured?.factory === 'function', 'module loader receives a factory')
const plugin = captured.factory(() => ({}))
check(Array.isArray(plugin?.inject), 'factory returns an inject array')
check(plugin.inject.includes('locale') && plugin.inject.includes('sidebarRight'),
  'Client inject declares locale and sidebarRight')
check(typeof plugin.apply === 'function', 'factory returns apply')

function makeHarness() {
  const disposers = []
  const listeners = []
  const opened = []
  const dictionaries = []
  let localeRegistered = false
  let throwOnOpen = false
  const warnings = []
  const ctx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    locale: {
      register(ns, dicts) {
        dictionaries.push({ ns, dicts })
        localeRegistered = true
        return () => { localeRegistered = false }
      },
    },
    on(name, listener) {
      const record = { name, listener, active: true }
      listeners.push(record)
      return () => { record.active = false }
    },
    sidebarRight: {
      openResource(address, options) {
        if (throwOnOpen) throw new Error('sidebar unavailable')
        opened.push({ address, options })
      },
    },
  }
  plugin.apply(ctx)
  return {
    opened,
    dictionaries,
    listeners,
    warnings,
    get localeRegistered() { return localeRegistered },
    set throwOnOpen(value) { throwOnOpen = value },
    emit(name, ...args) {
      for (const record of listeners) {
        if (record.active && record.name === name) record.listener(...args)
      }
    },
    dispose() { for (const disposer of disposers) disposer() },
  }
}

{
  const harness = makeHarness()
  check(harness.dictionaries.length === 1 && harness.dictionaries[0].ns === 'btw',
    'apply registers the btw locale namespace once')
  check(harness.dictionaries[0]?.dicts?.zh?.title === '旁支对话'
    && harness.dictionaries[0]?.dicts?.en?.title === 'Side conversation',
  'Client registers both Chinese and English copy')
  check(harness.listeners.length === 1 && harness.listeners[0].name === 'command/executed',
    'apply subscribes once to the local command/executed event')

  harness.emit('command/executed', 'source', 'other', {
    kind: 'success', text: 'Side conversation foreign-child opened.',
  })
  check(harness.opened.length === 0, 'other commands never open a side conversation')

  harness.emit('command/executed', 'source', 'btw', { kind: 'success', text: 'not our result' })
  harness.emit('command/executed', 'source', 'btw', { kind: 'success' })
  harness.emit('command/executed', 'source', 'btw', null)
  harness.emit('command/executed', 'source', 'btw', { kind: 'success', text: 'Side conversation  opened.' })
  check(harness.opened.length === 0, 'unrecognized or malformed result text opens nothing')

  harness.emit('command/executed', 'source', 'btw', {
    kind: 'success', text: 'Side conversation side-1 opened.',
  })
  check(harness.opened.length === 1, 'successful /btw opens one right-Sidebar chat')
  check(harness.opened[0]?.address === 'dsh-resource://subagentchat/session/side-1',
    'opened address uses the root-Session subagentchat resource')
  check(JSON.stringify(harness.opened[0]?.options) ===
    JSON.stringify({ kind: 'subagentchat', preferNewPane: true }),
  'opened tab requests the subagentchat kind and prefers a new pane')

  harness.emit('command/executed', 'source', 'btw', {
    kind: 'error',
    text: 'Side conversation side-2 opened. The question was not accepted: busy',
  })
  harness.emit('command/executed', 'source', 'btw', {
    kind: 'success', text: 'Side conversation side-3 opened, but extra text',
  })
  check(harness.opened.length === 3, 'error results that created a child still open it')
  check(harness.opened[1]?.address.endsWith('/side-2') && harness.opened[2]?.address.endsWith('/side-3'),
    'both period and comma result variants parse the exact child id')

  harness.emit('command/executed', 'source', 'btw', {
    kind: 'error', text: 'Cannot open a side conversation: no started turn',
  })
  check(harness.opened.length === 3, 'command errors without a created child open nothing')

  harness.emit('command/executed', 'source', 'btw', {
    kind: 'success', text: 'Side conversation side:4/test opened.',
  })
  check(harness.opened[3]?.address === 'dsh-resource://subagentchat/session/side%3A4%2Ftest',
    'child id is URI-encoded in the resource address')

  harness.throwOnOpen = true
  const originalWarn = console.warn
  const warned = []
  console.warn = (...args) => { warned.push(args) }
  try {
    harness.emit('command/executed', 'source', 'btw', {
      kind: 'success', text: 'Side conversation side-fail opened.',
    })
  } finally {
    console.warn = originalWarn
    harness.throwOnOpen = false
  }
  check(warned.length === 1, 'a failing right-Sidebar open is caught and logged once')
  check(String(warned[0]?.[0]).includes('[btw]'), 'open failure warning is namespaced')

  harness.dispose()
  check(harness.localeRegistered === false, 'disposing unregisters the locale dictionary')
  check(harness.listeners.every(record => record.active === false),
    'disposing removes the command/executed listener')
  const before = harness.opened.length
  harness.emit('command/executed', 'source', 'btw', {
    kind: 'success', text: 'Side conversation side-after-dispose opened.',
  })
  check(harness.opened.length === before, 'disposed Client no longer opens Sidebar tabs')
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — /btw Client event handling, result parsing, Sidebar open and disposal passed')
