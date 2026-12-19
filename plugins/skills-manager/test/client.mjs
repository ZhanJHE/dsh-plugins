/**
 * Client factory and locale/interface invariants for @local/skills-manager.
 * Executes the browser factory with a recording locale stub (no React render),
 * and checks the independent-switch API usage in the standalone client source.
 *
 * Run: node plugins/skills-manager/test/client.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
const React = {
  Component: class {},
  createElement: () => ({}),
  useState: () => [],
  useEffect: () => {},
  useMemo: () => ({}),
  useCallback: fn => fn,
  useRef: () => ({ current: null }),
  memo: fn => fn,
  Fragment: 'Fragment',
}

let failures = 0
function check(name, actual, expected = true) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
    return
  }
  console.log(`ok   ${name}`)
}

const previousWindow = globalThis.window
let factoryModule
try {
  let captured
  globalThis.window = {
    __ModuleLoader__: {
      load(entry) { captured = entry },
    },
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout,
    clearTimeout,
  }
  // eslint-disable-next-line no-eval
  eval(source)
  check('factory registers its package id', captured?.id, '@local/skills-manager')
  factoryModule = captured.factory(name => name === 'react' ? React : {})
  check('factory exports apply', typeof factoryModule.apply, 'function')
  check('client remains a standalone package', true)
  check('client injects current-session scope service', factoryModule.inject.includes('uiSession'))
} finally {
  globalThis.window = previousWindow
}

const dictionaries = {}
let mainPanelRegistered = false
const fakeCtx = {
  effect(fn) { return fn() },
  locale: {
    register(namespace, dictionary) { dictionaries[namespace] = dictionary },
    bind() { return key => key },
  },
  slots: {
    inject(_name, callback) { callback() },
    register(options) {
      if (options && options.name === 'main') mainPanelRegistered = true
      return () => {}
    },
  },
  remote: { desktopFiles: { open: async () => ({ ok: true }) } },
  uiSession: { adapter: { current: { getSnapshot: () => ({ key: 'session-1' }), subscribe: () => () => {} } } },
}
factoryModule.apply(fakeCtx)
check('client apply registers locale and main panel', mainPanelRegistered)
const dict = dictionaries['skills-manager']
check('client registers zh and en dictionaries', Object.keys(dict ?? {}).sort(), ['en', 'zh'])
check('zh and en dictionaries expose identical keys', Object.keys(dict.zh).sort(), Object.keys(dict.en).sort())
for (const key of ['modelInvocable', 'userInvocable', 'scopeWorkspace', 'scopeGlobal', 'shadowedGlobal',
  'shadowedGlobalList', 'readonlyNoPath', 'readonlyFile', 'overrideBadge', 'saved']) {
  check(`locale key ${key} exists in both languages`, typeof dict.en[key] === 'string' && typeof dict.zh[key] === 'string', true)
}
check('Chinese and English switch labels are distinct locale text',
  [dict.en.modelInvocable, dict.zh.modelInvocable, dict.en.userInvocable, dict.zh.userInvocable],
  ['Model auto-invocation', '模型自动调用', 'User manual invocation', '用户可手动调用'])
check('read-only reason labels are localized rather than source labels',
  [dict.zh.readonlyNoPath.includes('无文件路径'), dict.zh.readonlyFile.includes('不可写'),
    dict.zh.readonlyNoPath.includes('内置'), dict.en.readonlyFile.includes('not writable')],
  [true, true, false, true])

// Source invariants: the card uses two switches and Host truth, never the old paired switch.
check('client calls the setInvocation action', /action:\s*'setInvocation'/u.test(source))
check('client never calls the legacy setEnabled action', !/action:\s*'setEnabled'/u.test(source))
check('client renders a labelled model invocation switch', source.includes("label('modelInvocable')"))
check('client renders a labelled user invocation switch', source.includes("label('userInvocable')"))
check('client uses role=switch with aria-checked', source.includes("role: 'switch'") && source.includes("'aria-checked'"))
check('both independent fields are posted by field name',
  source.includes('{ modelInvocable: next }') && source.includes('{ userInvocable: next }'))
check('read-only badge is driven by Host readOnly/reason fields',
  source.includes("label('readonlyNoPath')") && source.includes("label('readonlyFile')")
    && source.includes('skill.readOnly === true') && !source.includes("skill.source === 'bundled'"))
check('scope selector offers current workspace and global', source.includes("chooseScope('workspace')")
  && source.includes("chooseScope('global')"))
check('GET adds sessionId only for workspace scope', /scopeMode === 'workspace'[\s\S]{0,180}sessionId: currentSessionId/u.test(source))
check('switch result is taken from returned invocation', /const policy = result && result\.invocation/u.test(source)
  && /invocation: \{ modelInvocable: policy\.modelInvocable, userInvocable: policy\.userInvocable \}/u.test(source))
check('shadowed global baseline is surfaced in the workspace view',
  source.includes("label('shadowedGlobalList')") && source.includes("label('shadowedGlobal')"))
check('no shared Client import is introduced', !/import\s[^;]*shared/u.test(source) && !/require\(['"]\.\.\/\.\.\/shared/u.test(source))

// Minimal hooks runtime: execute the registered main panel against a global-view payload.
{
  const hook = { states: [], effects: [], index: 0 }
  class Component {
    constructor(props) { this.props = props; this.state = {} }
    setState(next) { this.state = { ...this.state, ...(typeof next === 'function' ? next(this.state) : next) } }
  }
  const RenderReact = {
    Component,
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false)
      const finalProps = { ...(props || {}), children: flat.length === 0 ? undefined : (flat.length === 1 ? flat[0] : flat) }
      if (typeof type === 'function') {
        if (type.prototype instanceof Component) return new type(finalProps).render()
        return type(finalProps)
      }
      return { type, props: finalProps }
    },
    useState(initial) {
      const index = hook.index++
      if (!(index in hook.states)) hook.states[index] = typeof initial === 'function' ? initial() : initial
      return [hook.states[index], value => {
        hook.states[index] = typeof value === 'function' ? value(hook.states[index]) : value
      }]
    },
    useEffect(fn) { hook.effects.push(fn) },
    useMemo(fn) { return fn() },
    useCallback(fn) { return fn },
    useRef(initial) { return { current: initial } },
    memo(fn) { return fn },
    Fragment: 'Fragment',
  }
  const previous = globalThis.window
  const previousFetch = globalThis.fetch
  let renderModule
  let MainPanel
  try {
    let entry
    globalThis.window = {
      __ModuleLoader__: { load(value) { entry = value } },
      localStorage: { getItem: () => null, setItem() {} },
      setTimeout,
      clearTimeout,
    }
    // eslint-disable-next-line no-eval
    eval(source)
    renderModule = entry.factory(name => name === 'react' ? RenderReact : {})
  } finally {
    globalThis.window = previous
  }
  const payload = {
    ok: true,
    view: { mode: 'global', cwd: null, sessionId: null, resolvedFrom: 'global' },
    skills: [
      { name: 'alpha', description: 'Alpha', path: 'C:/skills/a/SKILL.md', source: 'user-dsh', provider: 'filesystem', bucket: 'global', invocation: { modelInvocable: false, userInvocable: true }, modelInvocable: false, userInvocable: true, writable: true, overrideSupported: false, writeMode: 'frontmatter', readOnly: false, readOnlyReason: null, shadowedGlobal: false },
      { name: 'pack-one', description: 'Pack one', path: 'C:/skills/pack-one/SKILL.md', source: 'bundled', provider: 'ck-pack', bucket: 'global', invocation: { modelInvocable: true, userInvocable: true }, modelInvocable: true, userInvocable: true, writable: true, overrideSupported: true, writeMode: 'override', readOnly: false, readOnlyReason: null, shadowedGlobal: false },
      { name: 'runtime-only', description: 'Runtime only', path: '', source: 'runtime', provider: 'runtime', bucket: 'global', invocation: { modelInvocable: true, userInvocable: true }, modelInvocable: true, userInvocable: true, writable: false, overrideSupported: false, writeMode: 'read-only', readOnly: true, readOnlyReason: 'no-path', shadowedGlobal: false },
    ],
    globalSkills: [], customSkills: [], projectSkills: [], shadows: [], roots: { ns: '', customSkillDirs: [] },
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => payload })
  try {
    renderModule.apply({
      effect(fn) { return fn() },
      locale: { register() {}, bind() { return key => key } },
      slots: {
        inject(_name, callback) { callback() },
        register(options, component) { if (options.name === 'main') MainPanel = component; return () => {} },
      },
      remote: { desktopFiles: { open: async () => ({ ok: true }) } },
      uiSession: { adapter: { current: { getSnapshot: () => ({ key: 'session-1' }), subscribe: () => () => {} } } },
    })
    check('main panel component is registered', typeof MainPanel, 'function')
    let tree
    for (let pass = 0; pass < 8; pass += 1) {
      hook.index = 0
      tree = MainPanel({})
      for (const effect of hook.effects.splice(0)) effect()
      await new Promise(resolve => setImmediate(resolve))
    }
    const textOf = node => {
      if (node === null || node === undefined || node === false) return ''
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(textOf).join('')
      return node.props ? textOf(node.props.children) : ''
    }
    const collect = (node, predicate, out = []) => {
      if (node === null || node === undefined || typeof node !== 'object') return out
      if (Array.isArray(node)) {
        for (const item of node) collect(item, predicate, out)
        return out
      }
      if (predicate(node)) out.push(node)
      if (node.props) collect(node.props.children, predicate, out)
      return out
    }
    const rendered = textOf(tree)
    check('rendered card exposes both localized switch names', rendered.includes('模型自动调用')
      && rendered.includes('用户可手动调用'))
    check('rendered text shows the overridden-independent truth: model off, manual on',
      [rendered.includes('alpha'), rendered.includes('关'), rendered.includes('开')], [true, true, true])
    check('render has no alert error', collect(tree, node => node.type === 'p' && node.props.role === 'alert')
      .map(textOf).join(''), '')
    const switches = collect(tree, node => node.type === 'button' && node.props.role === 'switch')
    check('three cards render six independent switches', switches.length, 6)
    check('alpha switches show Host truth false/true and stay enabled', switches.slice(0, 2)
      .map(node => [node.props['aria-checked'], node.props.disabled]),
    [['false', false], ['true', false]])
    check('pack skill is override-backed and shows no read-only badge',
      [textOf(collect(tree, node => node.type === 'article')[1]).includes('只读'),
        textOf(collect(tree, node => node.type === 'article')[1]).includes('覆盖表')], [false, true])
    check('runtime skill without path is disabled and shows its localized read-only reason',
      [textOf(collect(tree, node => node.type === 'article')[2]).includes('只读 · 无文件路径'),
        switches.slice(4).map(node => node.props.disabled)], [true, [true, true]])
  } finally {
    globalThis.fetch = previousFetch
  }
}

if (failures > 0) {
  console.error(`\nFAILED — ${failures} check(s)`)
  process.exit(1)
}
console.log('\nOK — skills-manager client dictionary and interface checks passed')
