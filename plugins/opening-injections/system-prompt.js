/**
 * Fold DSH system-prompt sections into the effective instruction text.
 *
 * DSH 0.3 retired `request/header.system`; system prompts are now carried by
 * `system/message` admission nodes. Their `source.sections` list active or
 * retired sections with `contentIndex` pointing at text blocks in the same
 * message. This mirrors the effective text of the host's `systemSections`
 * projection: active sections sorted by order, joined by blank lines.
 *
 * Replacement/retirement notices are model-visible system-message updates, but
 * they are not effective instructions, so this fold excludes them. Legacy
 * whole-prompt `system/message` events and `request/header.system` remain
 * supported as fallback text.
 */

/** Empty accumulator for the current effective system prompt. */
export function createSystemPromptState() {
  return { sectioned: false, sections: new Map(), legacy: '', origin: '' }
}

function joinTextContent(value) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  const parts = []
  for (const block of value) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

function messageText(message) {
  return joinTextContent(message && Array.isArray(message.content) ? message.content : [])
}

function textAt(message, index) {
  if (!Number.isInteger(index) || index < 0) return ''
  const content = message && Array.isArray(message.content) ? message.content : []
  const block = content[index]
  return block && block.type === 'text' && typeof block.text === 'string' ? block.text : ''
}

/** Current effective system prompt text. */
export function systemPromptText(state) {
  if (!state.sectioned) return state.legacy
  return [...state.sections.values()]
    .sort((left, right) => left.order - right.order
      || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .map(section => section.text.trim())
    .filter(text => text.length > 0)
    .join('\n\n')
}

/** Where the current prompt text was accumulated from. */
export function systemPromptOrigin(state) {
  return state.origin || 'system/message'
}

/** Apply a legacy full-prompt value (request/header.system). */
export function applyLegacySystemPrompt(state, value) {
  if (typeof value !== 'string' && !Array.isArray(value)) return false
  const before = systemPromptText(state)
  state.sectioned = false
  state.sections = new Map()
  state.legacy = joinTextContent(value)
  state.origin = 'request/header'
  return before !== systemPromptText(state)
}

/** Apply one system/message admission or delta; returns whether the effective text changed. */
export function applySystemMessage(state, message) {
  const before = systemPromptText(state)
  const source = message && message.source
  const sections = source && Array.isArray(source.sections) ? source.sections : undefined
  if (sections === undefined) {
    state.sectioned = false
    state.sections = new Map()
    state.legacy = messageText(message)
    state.origin = 'system/message'
    return before !== systemPromptText(state)
  }

  const base = source.reset === true || !state.sectioned
    ? new Map()
    : new Map(state.sections)
  for (const section of sections) {
    if (!section || typeof section.name !== 'string' || section.name === '') continue
    if (section.state === 'retired') {
      base.delete(section.name)
      continue
    }
    if (section.state !== 'active') continue
    const order = Number(section.order)
    if (!Number.isFinite(order)) continue
    base.set(section.name, {
      name: section.name,
      order,
      text: textAt(message, Number(section.contentIndex)),
    })
  }
  state.sectioned = true
  state.sections = base
  state.legacy = ''
  state.origin = 'system/message'
  return before !== systemPromptText(state)
}
