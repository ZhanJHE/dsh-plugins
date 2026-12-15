/**
 * Regression for the merged client.js: execute the factory with stubs to catch
 * what `node --check` cannot — ReferenceError from a missing top-level symbol
 * that the merge script failed to carry into an IIFE.
 * Run: node test/merged-client.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'client.js'), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const React = {
  Component: class {}, createElement: () => ({}), useState: () => [], useEffect: () => {},
  useMemo: () => ({}), useCallback: fn => fn, useRef: () => ({ current: null }),
  memo: fn => fn, Fragment: 'Fragment',
}
const captured = {}
const previousWindow = globalThis.window
globalThis.window = {
  __ModuleLoader__: { load(entry) { captured.id = entry.id; captured.factory = entry.factory } },
  localStorage: { getItem: () => null, setItem() {} },
  setTimeout, clearTimeout,
}
try {
  // eslint-disable-next-line no-eval
  eval(src)
  check(captured.id === '@local/ck-plugin-suite', `factory id is ${captured.id}`)
  check(typeof captured.factory === 'function', 'factory registered')
  // Module-set membership is audited by CLIENT-01 against the contract.
  if (typeof captured.factory === 'function') {
    let mod
    try {
      mod = captured.factory(name => name === 'react' ? React : {})
      check(true, 'factory executes without throwing')
    } catch (error) {
      check(false, `factory executes without throwing — ${error.message}`)
    }
    if (mod !== undefined) {
      check((mod.inject ?? []).length >= 5, `factory inject has ${(mod.inject ?? []).length} services`)
      check((mod.inject ?? []).includes('remote.desktopFiles'), 'factory injects remote.desktopFiles')
      check(!(mod.inject ?? []).includes('remote.session'), 'factory no longer injects remote.session')
      check(typeof mod.apply === 'function', 'factory exports apply')
    }
  }
} finally {
  globalThis.window = previousWindow
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — merged client factory executes and exports apply')
