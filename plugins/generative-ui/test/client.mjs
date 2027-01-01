/**
 * Generative UI client factory, helpers, component state markup and slot
 * registration checks. Uses a minimal descriptor React so no browser is needed.
 * Run: node plugins/generative-ui/test/client.mjs
 */
let definition
globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
await import('../client.js')

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
check(definition?.id === '@local/generative-ui', 'client module id matches the package name')

function createElement(type, props, ...children) {
  return { type, props: props ?? {}, children }
}
const React = {
  createElement,
  useEffect() {},
  useState(initial) { return [initial, () => {}] },
}
const api = definition.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected import ${name}`)
})
check(JSON.stringify(api.inject) === JSON.stringify(['slots', 'locale']), 'client injects slots and locale')
check(api.__test.hasUsableSpec({ schema: 'genui/v1', components: [{ type: 'card', title: 'X' }] }),
  'usable spec is accepted')
check(!api.__test.hasUsableSpec({ schema: 'genui/v1', components: [] }), 'empty spec is rejected')
check(!api.__test.hasUsableSpec({ schema: 'other', components: [{ type: 'card' }] }), 'wrong schema is rejected')
check(api.__test.tone('danger') === 'danger' && api.__test.tone('not-a-tone') === 'neutral', 'tone allowlist is enforced')
check(api.__test.formatTokens(140.9) === '140' && api.__test.formatTokens(undefined) === '0', 'token formatting is bounded')
check(api.__test.isCompletedTurn({ status: 'closed', end: { data: { reason: { kind: 'completed' } } } }),
  'completed closed turn is accepted')
check(!api.__test.isCompletedTurn({ status: 'closed', end: { data: { reason: { kind: 'error' } } } }),
  'errored turn is rejected')

const fallback = api.__test.fallbackCard({ fallbackText: '已降级', usage: { totalTokens: 12 } }, key => key)
check(fallback?.props?.['data-generative-ui'] === 'fallback', 'fallback card carries the plain-text fallback marker')

const sliderTree = api.__test.SliderView({
  component: {
    label: 'Load', min: 0, max: 100, step: 5, value: 35, unit: '%', tone: 'info', description: 'Pick load',
  },
  translate: key => key,
})
function find(node, predicate, output = []) {
  if (!node || typeof node !== 'object') return output
  if (Array.isArray(node)) {
    for (const item of node) find(item, predicate, output)
    return output
  }
  if (predicate(node)) output.push(node)
  for (const child of node.children ?? []) find(child, predicate, output)
  return output
}
const range = find(sliderTree, node => node.type === 'input')[0]
check(range?.props?.type === 'range' && range.props.min === 0 && range.props.max === 100
  && range.props.step === 5 && range.props.value === 35 && range.props['aria-valuetext'] === '35%'
  && typeof range.props.onChange === 'function',
  'slider renders a bounded range control with local change handling')

const progressTree = api.__test.ProgressView({
  component: { label: 'Done', value: 72, detail: 'Almost there', tone: 'success' },
  translate: key => key,
})
const progress = find(progressTree, node => node.props?.role === 'progressbar')[0]
check(progress?.props?.['aria-valuenow'] === 72 && progress.props['aria-valuemin'] === 0
  && progress.props['aria-valuemax'] === 100 && progress.props['aria-label'] === 'Done',
  'progress renders progressbar semantics with bounded values')

const tabsTree = api.__test.TabsView({
  component: {
    title: 'Tabs', tabs: [
      { id: 'a', label: 'A', components: [{ type: 'card', title: 'One' }] },
      { id: 'b', label: 'B', components: [{ type: 'callout', title: 'Two' }] },
    ],
  },
  translate: key => key,
})
const tabButtons = find(tabsTree, node => node.type === 'button' && node.props.role === 'tab')
check(tabButtons.length === 2 && tabButtons[0].props['aria-selected'] === true && tabButtons[1].props['aria-selected'] === false,
  'tabs render accessible buttons with local active state')
check(tabButtons[0].props.tabIndex === 0 && tabButtons[1].props.tabIndex === -1,
  'tabs use roving tabindex')
let prevented = false
let focusedIndex = -1
tabButtons[0].props.onKeyDown({
  key: 'ArrowRight',
  preventDefault() { prevented = true },
  currentTarget: {
    parentElement: {
      querySelectorAll: () => [0, 1].map(index => ({ focus() { focusedIndex = index } })),
    },
  },
})
check(prevented && focusedIndex === 1, 'ArrowRight moves tab focus to the next tab')
const panels = find(tabsTree, node => node.props?.role === 'tabpanel')
check(panels.length === 2 && panels[0].props.hidden === false && panels[1].props.hidden === true,
  'inactive tab panels stay mounted but hidden')

const registered = []
const ctx = {
  effect(fn) { return fn() },
  locale: { register() {}, bind: () => key => key },
  slots: {
    inject(name, register) {
      check(name === 'conversation.chat.turnTail', `known slot ${name}`)
      return register()
    },
    register(spec, component) { registered.push({ spec, component }); return () => {} },
  },
}
api.apply(ctx)
check(registered.length === 1, 'one turn-tail registration is installed')
const entry = registered[0]
check(entry?.spec.name === 'conversation.chat.turnTail' && entry?.spec.id === 'generative-ui',
  'generative UI registers in conversation.chat.turnTail under its own id')
check(entry?.spec.order === 90 && entry?.spec.locale === 'generative-ui', 'registration carries order and locale')
check(typeof entry?.component === 'function' && typeof entry?.spec.inject === 'function'
  && typeof entry.spec.inject().translate === 'function', 'registration injects a translate function and component')
const noOp = entry.component({
  turn: { status: 'closed', turn: 1, end: { data: { reason: { kind: 'aborted' } } } },
  sessionId: 's1', translate: key => key,
})
check(noOp === null, 'aborted turn renders nothing')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — generative-ui client factory, helpers, slider/tabs state markup and turn-tail registration passed')
