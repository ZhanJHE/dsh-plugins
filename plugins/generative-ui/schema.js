/**
 * Generative UI protocol (genui/v1).
 *
 * The model only supplies a bounded JSON description. The Client never runs
 * generated code, HTML, scripts or URLs: it renders these normalized component
 * kinds with fixed React code and theme tokens. Unknown or malformed entries
 * are dropped; if no usable component remains the caller degrades to text.
 */
import { recentDialogue } from '../../shared/llm.js'

export const UI_SCHEMA = 'genui/v1'
export const GENUI_MAX_TOKENS = 800
export const MAX_UI_PROMPT_CHARS = 6000
export const MAX_ROOT_COMPONENTS = 8
export const MAX_TAB_COMPONENTS = 4
export const MAX_RECORD_FALLBACK_CHARS = 400

export const UI_COMPONENT_TYPES = Object.freeze([
  'card', 'stat', 'bar-chart', 'line-chart', 'table', 'tabs',
  'slider', 'progress', 'callout', 'steps',
])

const TONES = ['neutral', 'info', 'success', 'warning', 'danger']
const LAYOUTS = ['stack', 'grid', 'row']
const TONE_SET = new Set(TONES)
const LAYOUT_SET = new Set(LAYOUTS)

export const GENUI_SYSTEM_PROMPT = [
  '你是生成式界面（Generative UI）设计器。主模型已经完成对用户问题的回答；请判断一个可视化界面是否能帮助用户理解，若有用则输出 genui/v1 描述。',
  '只输出合法 JSON，不要输出 Markdown、解释或思考过程。',
  '不需要界面时返回 {"useUi":false}。需要时返回 {"useUi":true,"summary":"给纯文本回退用的简短摘要","spec":{...}}。',
  'spec 必须是 {"schema":"genui/v1","title":"...","layout":"stack|grid|row","components":[...]}。最多 8 个顶层组件。',
  '可用组件：card（title/body/badges/tone）；stat（label/value/unit/delta/trend/tone）；bar-chart（title/data:[{label,value}]/unit，最多 8 点）；line-chart（title/series:[{name,points:[{x,y}]}]/unit，最多 4 条序列、每条 2–12 点）；table（title/columns:[{key,label}]/rows，最多 6 列、10 行）；tabs（title/tabs:[{id,label,components}]，顶层最多 5 页签、每个最多 4 个组件，禁止嵌套 tabs）；slider（label/min/max/step/value/unit/description/tone，min/max 在 -10000 到 10000）；progress（label/value 0–100/detail/tone）；callout（title/body/tone）；steps（title/steps:[{label,description,status}]，status 为 pending/active/done/error）。',
  'tone 只能是 neutral、info、success、warning、danger。layout 只能是 stack、grid、row。所有文本使用用户最后提问的语言，简洁具体；根标题最多 120 字符，组件标题和大部分标签最多 80 字符，页签/表格列标签最多 40 字符，badges 每项最多 24 字符，正文/callout body 最多 1000 字符，description/detail 最多 200 字符，unit 最多 16 字符；超出会被归一化截断，请保持简短。',
  '数据只能来自主回答或用户明确提供的内容，不要编造数字、来源或结论。只使用白名单组件和文本/SVG 图形；不要提供 HTML、JavaScript、URL、图片、iframe 或可执行代码。',
  '适合图表时优先用 bar-chart、line-chart、table；适合解释时用 card、callout、steps；需要演示控件时用 slider 或 tabs；没有可视化价值时返回 useUi:false。',
].join('\n')

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clip(value, max) {
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`
}

function plain(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return ''
  return clip(String(value).replace(/\r\n?/gu, '\n').trim(), max)
}

function line(value, max) {
  return plain(value, max).replace(/\s+/gu, ' ').trim()
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function tone(value) {
  return typeof value === 'string' && TONE_SET.has(value) ? value : 'neutral'
}

function textList(value, maxItems, maxChars) {
  if (!Array.isArray(value)) return []
  return value.slice(0, maxItems).map(item => line(item, maxChars)).filter(Boolean)
}

function normalizeCard(raw) {
  const title = line(raw.title, 80)
  const body = plain(raw.body, 1000)
  const badges = textList(raw.badges, 4, 24)
  if (title === '' && body === '' && badges.length === 0) return null
  return { type: 'card', title, body, badges, tone: tone(raw.tone) }
}

function normalizeStat(raw) {
  const label = line(raw.label, 80)
  const value = line(raw.value, 40)
  if (label === '' || value === '') return null
  return {
    type: 'stat', label, value,
    unit: line(raw.unit, 16),
    delta: line(raw.delta, 24),
    trend: ['up', 'down', 'flat'].includes(raw.trend) ? raw.trend : 'flat',
    tone: tone(raw.tone),
  }
}

function normalizeBarChart(raw) {
  const data = []
  for (const item of Array.isArray(raw.data) ? raw.data.slice(0, 8) : []) {
    if (!isObject(item)) continue
    const label = line(item.label, 24)
    const value = item.value
    if (label !== '' && finiteNumber(value) && value >= 0 && value <= 1e12) data.push({ label, value })
  }
  if (data.length === 0) return null
  return { type: 'bar-chart', title: line(raw.title, 80), data, unit: line(raw.unit, 16) }
}

function normalizeLineChart(raw) {
  const series = []
  for (const [index, item] of (Array.isArray(raw.series) ? raw.series.slice(0, 4) : []).entries()) {
    if (!isObject(item)) continue
    const points = []
    for (const point of Array.isArray(item.points) ? item.points.slice(0, 12) : []) {
      if (!isObject(point)) continue
      const x = line(point.x, 24)
      const y = point.y
      if (x !== '' && finiteNumber(y) && Math.abs(y) <= 1e12) points.push({ x, y })
    }
    if (points.length >= 2) series.push({ name: line(item.name, 32) || `Series ${index + 1}`, points })
  }
  if (series.length === 0) return null
  return { type: 'line-chart', title: line(raw.title, 80), series, unit: line(raw.unit, 16) }
}

function normalizeTable(raw) {
  const columns = []
  const seen = new Set()
  for (const item of Array.isArray(raw.columns) ? raw.columns.slice(0, 6) : []) {
    if (!isObject(item)) continue
    const key = line(item.key, 30)
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,29}$/u.test(key) || seen.has(key)
      || Object.prototype.hasOwnProperty.call(Object.prototype, key)) continue
    seen.add(key)
    columns.push({ key, label: line(item.label, 40) || key })
  }
  if (columns.length === 0) return null
  const rows = []
  for (const item of Array.isArray(raw.rows) ? raw.rows.slice(0, 10) : []) {
    if (!isObject(item)) continue
    const row = Object.create(null)
    for (const column of columns) row[column.key] = line(item[column.key], 80)
    rows.push(row)
  }
  if (rows.length === 0) return null
  return { type: 'table', title: line(raw.title, 80), columns, rows }
}

function normalizeProgress(raw) {
  const label = line(raw.label, 80)
  const value = raw.value
  if (label === '' || !finiteNumber(value)) return null
  return {
    type: 'progress', label, value: Math.max(0, Math.min(100, value)),
    detail: plain(raw.detail, 200), tone: tone(raw.tone),
  }
}

function normalizeCallout(raw) {
  const title = line(raw.title, 80)
  const body = plain(raw.body, 1000)
  if (title === '' && body === '') return null
  return { type: 'callout', title, body, tone: tone(raw.tone) }
}

function normalizeSteps(raw) {
  const steps = []
  for (const item of Array.isArray(raw.steps) ? raw.steps.slice(0, 8) : []) {
    if (!isObject(item)) continue
    const label = line(item.label, 80)
    if (label === '') continue
    steps.push({
      label,
      description: plain(item.description, 200),
      status: ['pending', 'active', 'done', 'error'].includes(item.status) ? item.status : 'pending',
    })
  }
  if (steps.length === 0) return null
  return { type: 'steps', title: line(raw.title, 80), steps }
}

function normalizeSlider(raw) {
  const label = line(raw.label, 80)
  const min = raw.min
  const max = raw.max
  const step = raw.step === undefined ? 1 : raw.step
  let value = raw.value === undefined ? min : raw.value
  if (label === '' || !finiteNumber(min) || !finiteNumber(max)
    || min < -10000 || max > 10000 || max <= min
    || !finiteNumber(step) || step <= 0 || step > max - min
    || !finiteNumber(value)) return null
  value = Math.max(min, Math.min(max, value))
  return {
    type: 'slider', label, min, max, step, value,
    unit: line(raw.unit, 16), description: plain(raw.description, 200), tone: tone(raw.tone),
  }
}

function normalizeTabs(raw, depth) {
  if (depth !== 0) return null
  const seen = new Set()
  const tabs = []
  for (const [index, item] of (Array.isArray(raw.tabs) ? raw.tabs.slice(0, 5) : []).entries()) {
    if (!isObject(item)) continue
    const label = line(item.label, 40)
    if (label === '') continue
    const components = (Array.isArray(item.components) ? item.components.slice(0, MAX_TAB_COMPONENTS) : [])
      .map(component => normalizeComponent(component, depth + 1))
      .filter(Boolean)
    if (components.length === 0) continue
    const baseId = line(item.id, 32).replace(/[^A-Za-z0-9_-]/gu, '-') || `tab-${index + 1}`
    let id = baseId
    let suffix = 2
    while (seen.has(id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    seen.add(id)
    tabs.push({ id, label, components })
  }
  if (tabs.length === 0) return null
  return { type: 'tabs', title: line(raw.title, 80), tabs }
}

export function normalizeComponent(raw, depth = 0) {
  if (!isObject(raw) || !UI_COMPONENT_TYPES.includes(raw.type)) return null
  switch (raw.type) {
    case 'card': return normalizeCard(raw)
    case 'stat': return normalizeStat(raw)
    case 'bar-chart': return normalizeBarChart(raw)
    case 'line-chart': return normalizeLineChart(raw)
    case 'table': return normalizeTable(raw)
    case 'tabs': return normalizeTabs(raw, depth)
    case 'slider': return normalizeSlider(raw)
    case 'progress': return normalizeProgress(raw)
    case 'callout': return normalizeCallout(raw)
    case 'steps': return normalizeSteps(raw)
    default: return null
  }
}

export function normalizeUiSpec(raw) {
  if (!isObject(raw) || raw.schema !== UI_SCHEMA) return null
  const layout = typeof raw.layout === 'string' && LAYOUT_SET.has(raw.layout) ? raw.layout : 'stack'
  const components = (Array.isArray(raw.components) ? raw.components.slice(0, MAX_ROOT_COMPONENTS) : [])
    .map(component => normalizeComponent(component, 0))
    .filter(Boolean)
  if (components.length === 0) return null
  return {
    schema: UI_SCHEMA,
    title: line(raw.title, 120),
    layout,
    fallbackText: plain(raw.fallbackText, MAX_RECORD_FALLBACK_CHARS),
    components,
  }
}

function stripJsonFence(text) {
  let source = String(text ?? '').trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(source)
  if (fence) source = fence[1].trim()
  if (!source.startsWith('{') || !source.endsWith('}')) {
    const open = source.indexOf('{')
    const close = source.lastIndexOf('}')
    if (open >= 0 && close > open) source = source.slice(open, close + 1)
  }
  return source
}

/**
 * Parse the model response. `ok:false` means unusable output; a valid
 * `useUi:false` response is `ok:true` with no spec and no UI to render.
 */
export function parseUiResponse(text) {
  const source = stripJsonFence(text)
  let value
  try {
    value = JSON.parse(source)
  } catch (error) {
    return { ok: false, useUi: false, summary: '', spec: null, error: `invalid JSON: ${error.message}` }
  }
  if (!isObject(value)) {
    return { ok: false, useUi: false, summary: '', spec: null, error: 'root must be an object' }
  }
  if (value.useUi === false) {
    return { ok: true, useUi: false, summary: plain(value.summary, MAX_RECORD_FALLBACK_CHARS), spec: null, error: null }
  }
  const rawSpec = value.useUi === true ? value.spec : (value.schema === UI_SCHEMA ? value : null)
  if (!rawSpec) return { ok: false, useUi: false, summary: plain(value.summary, MAX_RECORD_FALLBACK_CHARS), spec: null, error: 'missing spec' }
  const spec = normalizeUiSpec(rawSpec)
  const summary = plain(value.summary ?? rawSpec.fallbackText, MAX_RECORD_FALLBACK_CHARS)
  if (!spec) {
    return { ok: false, useUi: true, summary, spec: null, error: 'invalid UI spec' }
  }
  return { ok: true, useUi: true, summary, spec, error: null }
}

export function countComponents(spec) {
  if (!isObject(spec) || !Array.isArray(spec.components)) return 0
  let count = 0
  const visit = components => {
    if (!Array.isArray(components)) return
    for (const component of components) {
      if (!isObject(component)) continue
      count += 1
      if (component.type === 'tabs' && Array.isArray(component.tabs)) {
        for (const tab of component.tabs) visit(tab?.components)
      }
    }
  }
  visit(spec.components)
  return count
}

export function buildUiPrompt({ messages }) {
  const dialogue = recentDialogue(messages, { maxChars: MAX_UI_PROMPT_CHARS, maxMessageChars: 2200 })
  if (dialogue === '') return ''
  return [
    '下面是当前这一轮用户问题与主模型回答：',
    dialogue,
    '请判断是否需要生成式界面。若不需要，返回 {"useUi":false}；若需要，按系统要求返回 {"useUi":true,"summary":"...","spec":{...}}。',
  ].join('\n\n')
}
