/**
 * Pure extraction of the visible conversation outline for session-export.
 *
 * The Host route serves this structured document; the browser applies the
 * localized presentation and the changed-file summary. Only direct human
 * messages, user-facing Assistant text blocks, turn status metadata and the
 * latest changed-files announcement are kept. Reasoning blocks, tool calls,
 * tool results, context injections, commands and runtime events never enter
 * the document.
 */

export const EXPORT_MODEL_VERSION = 1
export const MAX_SESSION_ID = 512

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asTurnNumber(value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : undefined
}

function asTime(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Collect the text blocks of one message content value, keeping their order.
 * Durable logs store blocks as `{ type: 'text', text }`; older fixtures and
 * projected content use `kind`. Both shapes are accepted.
 */
export function contentText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!isObject(block)) continue
    if (block.type !== 'text' && block.kind !== 'text') continue
    if (typeof block.text !== 'string' || block.text.trim() === '') continue
    parts.push(block.text)
  }
  return parts.join('\n\n').trim()
}

function isDirectUserMessage(data) {
  return isObject(data) && (data.source?.kind === 'user' || data.source === undefined)
}

function reasonKindOf(reason) {
  if (typeof reason === 'string' && reason.trim() !== '') return reason.trim()
  if (isObject(reason) && typeof reason.kind === 'string' && reason.kind.trim() !== '') return reason.kind.trim()
  return 'unknown'
}

function newTurn(turn, startedAt) {
  return {
    turn,
    startedAt,
    endedAt: null,
    ended: false,
    reasonKind: null,
    messages: [],
    changesSeq: null,
  }
}

function finalizeTurn(entry) {
  let status = 'open'
  let durationMs = null
  if (entry.turn === null) {
    status = 'none'
  } else if (!entry.ended) {
    status = 'open'
  } else if (entry.reasonKind === 'completed') {
    status = 'completed'
    if (entry.startedAt !== null && entry.endedAt !== null) {
      durationMs = Math.max(1000, entry.endedAt - entry.startedAt)
    }
  } else if (['aborted', 'interrupted', 'forked'].includes(entry.reasonKind)) {
    status = 'stopped'
  } else {
    // `error`, `blocked`, `max-tokens`, and any reason kind this build does
    // not know must not be reported as a successful completion.
    status = 'failed'
  }
  return {
    turn: entry.turn,
    status,
    durationMs,
    messages: entry.messages.map(message => ({ role: message.role, text: message.text })),
    changesSeq: entry.changesSeq,
  }
}

/**
 * Build the deterministic export document from one validated session log.
 * @param {{ events?: unknown[], session?: object, header?: object }} log
 * @param {{ sessionId?: string, title?: string, visibleSeqs?: Set<number> | number[] | null }} [options]
 * @returns {{
 *   version: number,
 *   session: { id: string, title: string, cwd: string | null, createdAt: number | null },
 *   turns: Array<{
 *     turn: number | null,
 *     status: 'open' | 'completed' | 'stopped' | 'failed' | 'none',
 *     durationMs: number | null,
 *     messages: Array<{ role: 'user' | 'assistant', text: string }>,
 *     changesSeq: number | null,
 *   }>,
 * }}
 */
export function buildExportDocument(log = {}, options = {}) {
  const events = Array.isArray(log?.events) ? log.events : []
  const header = isObject(log?.session) ? log.session : isObject(log?.header) ? log.header : {}
  const visible = options.visibleSeqs instanceof Set
    ? options.visibleSeqs
    : Array.isArray(options.visibleSeqs) ? new Set(options.visibleSeqs) : null
  const turns = []
  const byNumber = new Map()
  const changesByNumber = new Map()
  let current = null
  let loose = null
  let fallbackTitle = ''

  for (const event of events) {
    if (!isObject(event)) continue
    const type = typeof event.type === 'string' ? event.type : ''
    const data = isObject(event.data) ? event.data : {}

    if (type === 'session/title') {
      if (typeof data.title === 'string' && data.title.trim() !== '') fallbackTitle = data.title.trim()
      continue
    }

    if (type === 'turn/start') {
      const turn = asTurnNumber(data.turn)
      if (turn === undefined) continue
      const entry = newTurn(turn, asTime(event.time))
      turns.push(entry)
      byNumber.set(turn, entry)
      current = entry
      continue
    }

    if (type === 'turn/end') {
      const turn = asTurnNumber(data.turn)
      const target = turn === undefined ? undefined : byNumber.get(turn)
      if (target !== undefined) {
        target.ended = true
        target.endedAt = asTime(event.time)
        target.reasonKind = reasonKindOf(data.reason)
      }
      if (current !== null && (turn === undefined || current.turn === turn)) current = null
      continue
    }

    if (type === 'user/message') {
      if (!isDirectUserMessage(data)) continue
      if (visible !== null && !visible.has(event.seq)) continue
      const text = contentText(data.content)
      if (text === '') continue
      let target = current
      if (target === null) {
        if (loose === null) {
          loose = newTurn(null, null)
          turns.push(loose)
        }
        target = loose
      }
      target.messages.push({ role: 'user', text })
      continue
    }

    if (type === 'assistant/message') {
      if (visible !== null && !visible.has(event.seq)) continue
      const turn = asTurnNumber(data.turn)
      let target = turn === undefined ? undefined : byNumber.get(turn)
      if (target === undefined && current !== null && (turn === undefined || current.turn === turn)) target = current
      if (target === undefined && turn !== undefined) {
        target = newTurn(turn, null)
        turns.push(target)
        byNumber.set(turn, target)
      }
      if (target === undefined) continue
      const message = isObject(data.message) ? data.message : {}
      const text = contentText(message.content)
      if (text === '') continue
      target.messages.push({ role: 'assistant', text })
      continue
    }

    if (type === 'workspace/changes') {
      const turn = asTurnNumber(data.turn)
      if (turn !== undefined && Number.isSafeInteger(event.seq) && event.seq >= 0) {
        changesByNumber.set(turn, event.seq)
      }
    }
  }

  for (const [turn, seq] of changesByNumber) {
    const target = byNumber.get(turn)
    if (target !== undefined) target.changesSeq = seq
  }

  const providedTitle = typeof options.title === 'string' ? options.title.trim() : ''
  const title = (providedTitle || fallbackTitle).replace(/\s+/gu, ' ').trim().slice(0, 300)
  const id = typeof header.id === 'string' && header.id !== ''
    ? header.id
    : typeof options.sessionId === 'string' ? options.sessionId : ''
  const cwd = typeof header.cwd === 'string' && header.cwd.trim() !== '' ? header.cwd : null
  const createdAt = typeof header.createdAt === 'number' && Number.isFinite(header.createdAt)
    ? header.createdAt
    : null

  return {
    version: EXPORT_MODEL_VERSION,
    session: { id, title, cwd, createdAt },
    turns: turns
      .filter(entry => visible === null
        ? entry.messages.length > 0 || entry.changesSeq !== null || (entry.ended && entry.reasonKind !== 'completed')
        : entry.messages.length > 0 || (entry.ended && entry.reasonKind !== 'completed'))
      .map(entry => finalizeTurn(
        visible !== null && entry.messages.length === 0 ? { ...entry, changesSeq: null } : entry,
      )),
  }
}
