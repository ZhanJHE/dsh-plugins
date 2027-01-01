/**
 * Client factory, slot registration and memory-list filter checks.
 * Run: node plugins/project-memory/test/client.mjs
 */
let definition
globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
await import('../client.js')

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
check(definition?.id === '@local/project-memory', 'client module id matches the package name')

const React = {
  createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
  useCallback: value => value,
  useEffect() {},
  useMemo: callback => callback(),
  useState(initial) { return [initial, () => {}] },
}
const api = definition.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected import ${name}`)
})
check(JSON.stringify(api.inject) === JSON.stringify(['slots', 'locale']), 'client injects slots and locale')

const memories = [
  { id: 'm1', scope: 'project', projectId: 'ws-a', origin: 'auto', status: 'active', title: 'Auto decision', content: 'Use dataset A', tags: ['data'] },
  { id: 'm2', scope: 'project', projectId: 'ws-a', origin: 'manual', status: 'paused', title: 'Manual note', content: 'Paused manual', tags: [] },
  { id: 'm3', scope: 'project', projectId: 'ws-b', origin: 'auto', status: 'active', title: 'Other project', content: 'Do not leak', tags: [] },
  { id: 'm4', scope: 'global', projectId: null, origin: 'manual', status: 'active', title: 'Global preference', content: 'Answer in Chinese', tags: [] },
]
const filtered = api.__test.filterMemories(memories, {
  workspaceId: 'ws-a', scope: 'project', status: 'all', source: 'auto', search: '',
})
check(filtered.length === 1 && filtered[0].id === 'm1', 'all-auto filter selects only the project auto memory')
const paused = api.__test.filterMemories(memories, {
  workspaceId: 'ws-a', scope: 'project', status: 'paused', source: 'all', search: '',
})
check(paused.length === 1 && paused[0].id === 'm2', 'status filter shows paused memories')
const searched = api.__test.filterMemories(memories, {
  workspaceId: 'ws-a', scope: 'project', status: 'all', source: 'all', search: 'dataset',
})
check(searched.length === 1 && searched[0].id === 'm1', 'text search filters memories')
const global = api.__test.filterMemories(memories, {
  workspaceId: 'ws-a', scope: 'global', status: 'active', source: 'all', search: '',
})
check(global.length === 1 && global[0].id === 'm4', 'global scope filter shows global memory')
const both = api.__test.filterMemories(memories, {
  workspaceId: 'ws-a', scope: 'all', status: 'all', source: 'all', search: '',
})
check(both.length === 3 && !both.some(memory => memory.id === 'm3'), 'all scope never includes another project')
check(api.__test.scopeForProject('project-only', 'global') === 'project', 'project-only hides the global scope')
check(api.__test.scopeForProject('project-only', 'all') === 'project', 'project-only hides the combined scope')
check(api.__test.scopeForProject('default', 'global') === 'global', 'default mode keeps the global scope selectable')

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
const settingsForm = {
  memoryEnabled: true, autoExtract: false, autoSaveProject: true, referenceSavedMemories: true,
  referenceChatHistory: true, autoIndex: true, injectBudgetChars: 4000,
  extractionEveryTurns: 4, maxExtractionCallsPerHour: 12,
}
const controls = api.__test.settingsControls(settingsForm, () => () => {}, key => key)
const checkboxes = find(controls, node => node.type === 'input' && node.props.type === 'checkbox')
const numbers = find(controls, node => node.type === 'input' && node.props.type === 'number')
check(checkboxes.length === 6 && checkboxes[1].props.checked === false, 'settings controls render the six switches with form values')
check(numbers.length === 3 && numbers.some(input => input.props.value === 4000),
  'settings controls render the three bounded numeric fields')

const registered = []
const ctx = {
  effect(fn) { fn() },
  locale: { register() {}, bind: () => key => key },
  slots: {
    inject(name, register) {
      check(['main', 'sidebar.panellist', 'plugins.bundle.config', 'plugins.row.config'].includes(name),
        `known slot ${name}`)
      return register()
    },
    register(spec, component) { registered.push({ spec, component }); return () => {} },
  },
}
api.apply(ctx)
check(registered.some(item => item.spec.name === 'main' && item.spec.key === 'project-memory'), 'main panel registers under project-memory')
check(registered.some(item => item.spec.name === 'sidebar.panellist' && item.spec.id === 'project-memory'), 'sidebar entry registers under project-memory')
const bundleConfig = registered.find(item => item.spec.name === 'plugins.bundle.config')
const rowConfig = registered.find(item => item.spec.name === 'plugins.row.config')
check(bundleConfig?.spec.key === '@zhanjhe/dsh-plugins', 'bundle settings registers under the bundle package name')
check(rowConfig?.spec.key === '@zhanjhe/dsh-plugins#project-memory', 'row settings registers under the project-memory row key')
check(typeof bundleConfig?.spec.inject === 'function' && typeof bundleConfig.spec.inject().translate === 'function'
  && typeof rowConfig?.spec.inject === 'function' && typeof rowConfig.spec.inject().translate === 'function',
'plugin-manager settings entries inject translate')
check(registered.every(item => typeof item.component === 'function'), 'slot registrations use components')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — project-memory client factory, memory filters and slot registration passed')
