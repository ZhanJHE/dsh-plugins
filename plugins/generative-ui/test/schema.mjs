/**
 * genui/v1 protocol, component whitelist, normalization and fallback checks.
 * Run: node plugins/generative-ui/test/schema.mjs
 */
import {
  buildUiPrompt, countComponents, GENUI_SYSTEM_PROMPT, normalizeComponent, normalizeUiSpec,
  parseUiResponse, UI_COMPONENT_TYPES, UI_SCHEMA,
} from '../schema.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const messages = [
  { seq: 1, role: 'user', text: '比较三个方案。' },
  { seq: 2, role: 'assistant', text: '方案 A 最快，方案 B 最稳，方案 C 成本最低。' },
  { seq: 3, role: 'tool', text: 'ignore this tool output' },
]
const components = [
  {
    type: 'card', title: 'Summary', body: 'Body', badges: ['one', 'two'], tone: 'info',
    html: '<script>alert(1)</script>', url: 'https://example.com',
  },
  { type: 'stat', label: 'Speed', value: 42, unit: 'ms', delta: '+5%', trend: 'up', tone: 'success' },
  { type: 'bar-chart', title: 'Bars', data: [{ label: 'A', value: 1 }, { label: 'B', value: 2.5 }], unit: 'x' },
  { type: 'line-chart', title: 'Lines', series: [{ name: 's1', points: [{ x: 'a', y: 1 }, { x: 'b', y: 3 }] }], unit: 'u' },
  {
    type: 'table', title: 'Table',
    columns: [
      { key: 'name', label: 'Name' }, { key: 'bad key', label: 'Dropped' },
      { key: '__proto__', label: 'Proto' }, { key: 'constructor', label: 'Constructor' },
      { key: 'toString', label: 'ToString' },
    ],
    rows: [{ name: 'A', extra: 'ignored', constructor: 'bad', toString: 'bad' }],
  },
  {
    type: 'tabs', title: 'Tabs',
    tabs: [
      {
        id: 'one', label: 'One', components: [
          { type: 'slider', label: 'Load', min: 0, max: 100, step: 5, value: 30, unit: '%' },
          { type: 'progress', label: 'Done', value: 72, tone: 'success' },
        ],
      },
      { id: 'two', label: 'Two', components: [{ type: 'callout', title: 'Note', body: 'Take care', tone: 'warning' }] },
    ],
  },
  {
    type: 'steps', title: 'Steps',
    steps: [
      { label: 'Done', status: 'done' }, { label: 'Now', status: 'active' },
      { label: 'Invalid', status: 'nonsense' },
    ],
  },
]
const spec = normalizeUiSpec({
  schema: UI_SCHEMA, title: 'Comparison', layout: 'grid', fallbackText: 'Summary text', components,
})
check(spec !== null && spec.schema === UI_SCHEMA && spec.layout === 'grid', 'valid genui/v1 spec is accepted')
check(spec.components.length === components.length, 'all whitelisted root components survive normalization')
check(spec.components[0].html === undefined && spec.components[0].url === undefined,
  'unknown executable/URL fields are stripped')
check(spec.components[4].columns.length === 1 && spec.components[4].columns[0].key === 'name'
  && spec.components[4].rows[0].extra === undefined
  && !Object.prototype.hasOwnProperty.call(spec.components[4].rows[0], 'constructor')
  && !Object.prototype.hasOwnProperty.call(spec.components[4].rows[0], 'toString'),
  'table columns and row fields are whitelisted and prototype-chain keys are rejected')
check(spec.components[6].steps.map(step => step.status).join(',') === 'done,active,pending',
  'step statuses normalize to the allowed set')
check(countComponents(spec) === 10, 'component count includes nested tab components')

const long = normalizeUiSpec({
  schema: UI_SCHEMA, title: 'T'.repeat(300), layout: 'weird', components: [
    { type: 'card', title: 'X', body: 'B'.repeat(3000), badges: ['a', 'b', 'c', 'd', 'e'] },
  ],
})
check(long.title.length === 120 && long.components[0].body.length === 1000 && long.components[0].badges.length === 4,
  'oversized strings and badge arrays are bounded')
check(long.layout === 'stack', 'unknown layout falls back to stack')

const manyBars = normalizeUiSpec({
  schema: UI_SCHEMA, components: [{
    type: 'bar-chart', title: 'Many', data: Array.from({ length: 20 }, (_, index) => ({ label: `L${index}`, value: index })),
  }],
})
check(manyBars.components[0].data.length === 8, 'bar chart points are capped at eight')
const manySeries = normalizeUiSpec({
  schema: UI_SCHEMA, components: [{
    type: 'line-chart', title: 'Series', series: Array.from({ length: 8 }, (_, index) => ({
      name: `S${index}`, points: Array.from({ length: 20 }, (__, point) => ({ x: String(point), y: point })),
    })),
  }],
})
check(manySeries.components[0].series.length === 4 && manySeries.components[0].series[0].points.length === 12,
  'line series and points are capped')
const manyTabs = normalizeUiSpec({
  schema: UI_SCHEMA, components: [{
    type: 'tabs', tabs: Array.from({ length: 8 }, (_, index) => ({
      id: `t${index}`, label: `T${index}`, components: [{ type: 'card', title: 'C' }],
    })),
  }],
})
check(manyTabs.components[0].tabs.length === 5, 'tabs are capped at five')
check(normalizeComponent({
  type: 'tabs', tabs: [{ id: 'nested', label: 'Nested', components: [{ type: 'tabs', tabs: [{ label: 'Too deep', components: [{ type: 'card', title: 'X' }] }] }] }],
}, 1) === null, 'nested tabs are rejected')
check(normalizeComponent({ type: 'slider', label: 'Bad', min: 10, max: 1, step: 1, value: 5 }) === null,
  'slider with an invalid range is rejected')
check(normalizeComponent({ type: 'slider', label: 'Coerced', min: 0, max: 10, step: 1, value: true }) === null,
  'slider rejects coerced boolean values')
check(normalizeComponent({ type: 'progress', label: 'Coerced', value: '50' }) === null,
  'progress requires a real finite number')
check(normalizeComponent({
  type: 'bar-chart', data: [{ label: 'A', value: '5' }, { label: 'B', value: true }],
}) === null, 'bar charts reject string and boolean numeric coercion')
check(normalizeComponent({
  type: 'line-chart', series: [{ name: 'Extreme', points: [{ x: 'a', y: 1e308 }, { x: 'b', y: -1e308 }] }],
}) === null, 'line charts reject out-of-range coordinates that would overflow SVG scaling')
check(normalizeComponent({ type: 'progress', label: 'High', value: 200 }).value === 100, 'progress values are clamped')
check(normalizeComponent({ type: 'html', html: '<b>no</b>' }) === null, 'unknown component type is rejected')
check(normalizeUiSpec({ schema: UI_SCHEMA, components: [{ type: 'html' }] }) === null,
  'a spec with no whitelisted components is rejected')
check(normalizeUiSpec({ schema: 'other/v1', components: [{ type: 'card', title: 'X' }] }) === null,
  'wrong schema version is rejected')
const duplicateTabs = normalizeUiSpec({
  schema: UI_SCHEMA, components: [{
    type: 'tabs', tabs: [
      { id: 'tab-2', label: 'First', components: [{ type: 'card', title: 'A' }] },
      { label: 'Fallback collision', components: [{ type: 'card', title: 'B' }] },
      { id: 'tab-2', label: 'Third', components: [{ type: 'card', title: 'C' }] },
    ],
  }],
})
const tabIds = duplicateTabs.components[0].tabs.map(tab => tab.id)
check(tabIds.length === 3 && new Set(tabIds).size === 3 && tabIds[0] === 'tab-2' && tabIds[1] === 'tab-2-2',
  'tabs generate unique fallback ids when ids collide')

check(UI_COMPONENT_TYPES.length === 10 && GENUI_SYSTEM_PROMPT.includes('useUi:false') && GENUI_SYSTEM_PROMPT.includes('genui/v1'),
  'protocol documents all component types and the useUi switch')
const prompt = buildUiPrompt({ messages })
check(prompt.includes('[user seq=1]') && prompt.includes('[assistant seq=2]') && !prompt.includes('tool output'),
  'UI prompt includes dialogue and excludes tool output')
check(prompt.length < 6500, 'UI prompt is bounded')
check(buildUiPrompt({ messages: [] }) === '', 'empty dialogue produces no UI prompt')

const noUi = parseUiResponse(JSON.stringify({ useUi: false, summary: 'No UI needed' }))
check(noUi.ok === true && noUi.useUi === false && noUi.spec === null, 'valid useUi:false is a successful no-UI decision')
const ready = parseUiResponse('prefix\n```json\n' + JSON.stringify({ useUi: true, summary: 'Ready summary', spec }) + '\n```')
check(ready.ok === true && ready.useUi === true && ready.spec !== null && ready.summary === 'Ready summary',
  'fenced useUi:true response is parsed and validated')
const direct = parseUiResponse(JSON.stringify(spec))
check(direct.ok === true && direct.spec !== null, 'a direct genui/v1 object is accepted')
const invalid = parseUiResponse(JSON.stringify({
  useUi: true, summary: 'Short text fallback', spec: { schema: UI_SCHEMA, components: [{ type: 'html' }] },
}))
check(invalid.ok === false && invalid.useUi === true && invalid.spec === null && invalid.summary === 'Short text fallback',
  'invalid spec keeps a short text fallback but exposes no UI')
const badJson = parseUiResponse('not json')
check(badJson.ok === false && badJson.spec === null, 'invalid JSON is rejected without a UI')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — genui/v1 parsing, component whitelist, normalization, bounds and fallback rules passed')
