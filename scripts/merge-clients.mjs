/**
 * Mechanically merge the plugin client.js factories into one root client.js.
 * Each source has `window.__ModuleLoader__.load({ id, factory(require) { <BODY> return {...} } })`.
 * We wrap <BODY> + its export in an IIFE receiving the root factory's require,
 * so every module keeps its own const/let namespace.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MODULES = [
  ['turnChime', 'plugins/turn-chime/client.js'],
  ['promptQuickfill', 'plugins/prompt-quickfill/client.js'],
  ['tokenUsage', 'plugins/token-usage/client.js'],
  ['skillsManager', 'plugins/skills-manager/client.js'],
  ['psInventory', 'plugins/ps-inventory/client.js'],
  ['openingInjections', 'plugins/opening-injections/client.js'],
  ['remoteRelay', 'plugins/remote-relay/client.js'],
  ['ckControl', 'plugins/ck-control/client.js'],
]

function extract(file) {
  const src = readFileSync(join(root, file), 'utf8')
  const factoryMatch = src.match(/factory\s*\(([^)]*)\)\s*\{/)
  if (!factoryMatch) throw new Error(`no factory in ${file}`)
  const bodyStart = factoryMatch.index + factoryMatch[0].length
  // Top-level declarations before `load({ id, factory ...})` must move inside
  // the IIFE. Some modules (e.g. model-atlas) define SNAPSHOT/NS/CSS there.
  const loadMatch = src.match(/window\.__ModuleLoader__\.load\s*\(\s*\{/)
  const loadStart = loadMatch?.index ?? src.length
  // Top-level declarations live before the load() call, not inside it.
  let prefix = src.slice(0, loadStart)
  // Drop leading block comments only; keep every real top-level declaration.
  prefix = prefix.replace(/^\s*\/\*[\s\S]*?\*\/\s*/u, '')
  if (/\bwindow\s*\./u.test(prefix)) throw new Error(`unexpected window access in prefix of ${file}`)
  const injectIdx = src.lastIndexOf('inject:')
  if (injectIdx < 0) throw new Error(`no inject in ${file}`)
  const returnIdx = src.lastIndexOf('return {', injectIdx)
  if (returnIdx < bodyStart) throw new Error(`no export return in ${file}`)
  const body = src.slice(bodyStart, returnIdx).trimEnd()
  // Match the export object's closing brace by counting from the `{` after return.
  const openBrace = src.indexOf('{', returnIdx)
  let depth = 0, close = -1
  for (let i = openBrace; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) { close = i; break } }
  }
  const exports = src.slice(openBrace, close + 1)
  const injectMatch = /inject\s*:\s*\[([^\]]*)\]/u.exec(exports)
  if (!injectMatch) throw new Error(`cannot read inject services in ${file}`)
  const inject = [...injectMatch[1].matchAll(/['"]([^'"]+)['"]/gu)].map(match => match[1])
  return { prefix, body, exports, inject }
}

const parts = []
const rootInject = new Set()
for (const [name, file] of MODULES) {
  const { prefix, body, exports, inject } = extract(file)
  for (const service of inject) rootInject.add(service)
  parts.push(`const ${name} = ((require) => {\n${prefix}\n${body}\n  return ${exports}\n})(require);`)
  parts.push(`modules.set('${name}', ${name});`)
}

// The root factory's inject is the only dependency list the Client loader sees:
// child factories are applied by hand, so their own inject arrays are not read.
// Derive the union from those arrays instead of maintaining a second copy.
const preferred = ['slots', 'locale', 'layout', 'remote']
const rootInjectList = [
  ...preferred.filter(service => rootInject.has(service)),
  ...[...rootInject].filter(service => !preferred.includes(service)).sort(),
]

const header = `/**
 * ZhanJH的插件包 — merged Client entry.
 * Generated from ${MODULES.length} functional client.js files by scripts/merge-clients.mjs.
 * Each module lives in its own IIFE so its const/let names never collide; the
 * root factory's require is passed through, so React and builtin modules resolve
 * exactly as they did when each file was a standalone factory.
 */
window.__ModuleLoader__.load({
  id: '@zhanjhe/dsh-plugins',
  factory(require) {
    const modules = new Map()
`

const flagsBlock = `
    // Feature switches mirror the root patch defaults; the control panel writes
    // overrides to localStorage and the Host writes matching config so a reload
    // (triggered by configEditor) makes both halves agree.
    const DEFAULT_FLAGS = {
      turnChime: true, promptQuickfill: true, tokenUsage: true, skillsManager: true,
      psInventory: true, openingInjections: true, remoteRelay: true,
      ckControl: true,
    }
    function readFlags() {
      try {
        const raw = window.localStorage.getItem('ck-plugin-suite.flags')
        return raw ? { ...DEFAULT_FLAGS, ...JSON.parse(raw) } : { ...DEFAULT_FLAGS }
      } catch { return { ...DEFAULT_FLAGS } }
    }
    window.__CK_SET_FLAGS__ = (patch) => {
      try {
        const next = { ...readFlags(), ...patch }
        window.localStorage.setItem('ck-plugin-suite.flags', JSON.stringify(next))
      } catch {}
    }
`

const footer = `
    return {
      inject: [${rootInjectList.map(service => `'${service}'`).join(', ')}],
      apply(ctx) {
        const flags = readFlags()
        for (const [key, mod] of modules) {
          if (flags[key] === false) continue
          if (typeof mod.apply === 'function') mod.apply(ctx)
        }
      },
    }
  },
})
`

const out = header + parts.join('\n\n') + flagsBlock + footer
writeFileSync(join(root, 'client.js'), out)
console.log(`OK — merged ${MODULES.length} client modules into client.js (${out.split('\n').length} lines)`)
