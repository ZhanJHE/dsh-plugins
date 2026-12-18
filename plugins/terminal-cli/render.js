/** Terminal-safe rendering helpers; model and tool output is never trusted as ANSI. */
import { sanitizeTerminal } from '../../shared/terminal-text.js'
export { sanitizeTerminal }

export function clip(value, limit = 300) {
  const text = sanitizeTerminal(value).trim()
  return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`
}

export function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('')
}

export function eventText(event) {
  return contentText(event?.data?.message?.content ?? event?.data?.content)
}

export function isUserEvent(event) {
  return event?.type === 'user/message' && (event.data?.message?.source?.kind === 'user' ||
    event.data?.source?.kind === 'user' || event.data?.message?.role === 'user' && !event.data?.message?.source)
}

export function eventTime(value) {
  const date = new Date(Number(value) || 0)
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return ''
  return date.toLocaleString(undefined, { hour12: false })
}

export function modelList(catalog) {
  const result = []
  const effortsOf = model => {
    const rawEfforts = Array.isArray(model.reasoningEfforts)
      ? model.reasoningEfforts
      : Array.isArray(model.reasoning)
        ? model.reasoning
        : Array.isArray(model.reasoning?.efforts) ? model.reasoning.efforts : []
    return rawEfforts.filter(effort => typeof effort === 'string' && effort !== '')
  }
  const displayName = (name, id) => (typeof name === 'string' && name !== '' ? name : id)
  // Already-normalized Host DTO: `{ provider, model, name, reasoningEfforts }`.
  if (Array.isArray(catalog)) {
    for (const item of catalog) {
      if (!item || typeof item.provider !== 'string' || item.provider === '' ||
          typeof item.model !== 'string' || item.model === '') continue
      result.push({
        provider: item.provider,
        model: item.model,
        name: displayName(item.name, item.model),
        reasoningEfforts: effortsOf(item),
      })
    }
    return result
  }
  // DSH 0.3 ModelCatalog: provider group `id` plus each model's `reasoning.efforts`.
  const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
  for (const group of groups) {
    if (!group || typeof group.id !== 'string' || group.id === '' || !Array.isArray(group.models)) continue
    for (const model of group.models) {
      if (!model || typeof model.id !== 'string' || model.id === '') continue
      result.push({
        provider: group.id,
        model: model.id,
        name: displayName(model.name, model.id),
        reasoningEfforts: effortsOf(model),
      })
    }
  }
  return result
}

export function optionList(catalog) {
  const roots = Array.isArray(catalog) ? catalog : catalog?.options ?? catalog?.presets ?? catalog?.items ?? []
  if (!Array.isArray(roots)) return []
  return roots.map(item => ({
    id: String(item?.value ?? item?.id ?? item?.name ?? ''),
    name: String(item?.name ?? item?.value ?? item?.id ?? ''),
    description: clip(item?.description ?? item?.summary ?? '', 240),
  })).filter(item => item.id)
}

export function renderTable(rows, columns, width = 140) {
  if (rows.length === 0) return ''
  const widths = columns.map(column => Math.min(column.max ?? 40, Math.max(column.title.length, ...rows.map(row => String(column.value(row) ?? '').length))))
  const line = row => columns.map((column, index) => String(row === null ? column.title : column.value(row) ?? '').padEnd(widths[index])).join('  ').slice(0, width).trimEnd()
  return [line(null), ...rows.map(line)].join('\n')
}

export function formatTurnEnd(event) {
  const reason = event?.data?.reason
  const kind = typeof reason === 'string' ? reason : reason?.kind ?? 'unknown'
  if (kind === 'completed') return '回合完成。'
  if (kind === 'aborted') return '回合已取消。'
  if (kind === 'error') {
    const message = reason?.error?.message ?? reason?.message ?? '模型调用失败。'
    return `回合失败：${message}`
  }
  return `回合结束（${kind}）。`
}

export function summarizeArgs(raw, limit = 100) {
  if (typeof raw !== 'string' || raw.trim() === '') return ''
  try {
    const value = JSON.parse(raw)
    if (value && typeof value === 'object') {
      const entries = Object.entries(value).slice(0, 4).map(([key, item]) => {
        const text = typeof item === 'string' ? item : JSON.stringify(item)
        return `${key}=${clip(text ?? '', 45)}`
      })
      return entries.join(' ')
    }
  } catch { /* show raw below */ }
  return clip(raw, limit)
}
