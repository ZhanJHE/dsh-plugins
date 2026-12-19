/**
 * Legacy 0.7.x AGENTS.md managed-block helpers.
 *
 * These functions exist only for the one-time, idempotent migration and the
 * offline rollback exporter. Normal reads, writes and prompt injection never
 * depend on AGENTS.md or its markers. Byte offsets are preserved so content
 * outside the block (including CRLF and multi-byte UTF-8) stays byte-exact.
 */
import { Buffer } from 'node:buffer'
import {
  MAX_ENTRIES,
  isValidMemoryDate,
  normalizeMemoryText,
} from './model.js'

export const BEGIN_MARKER = '<!-- ck-memory:begin（由插件包管理，勿删标记） -->'
export const END_MARKER = '<!-- ck-memory:end -->'
export const MEMORY_HEADING = '## 智能体记忆'
export const ENTRY_PATTERN = /^- \[([A-Za-z0-9_-]{1,40})\] \((\d{4}-\d{2}-\d{2})\) (.+)$/u

/** A documented reason why a legacy block cannot be migrated safely. */
export class LegacyBlockError extends Error {
  constructor(reason, message) {
    super(message)
    this.name = 'LegacyBlockError'
    this.reason = reason
  }
}

export function formatEntry(entry) {
  return `- [${entry.id}] (${entry.date}) ${entry.text}`
}

export function detectLineEnding(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8')
  return buffer.includes(0x0d) && buffer.includes(Buffer.from('\r\n', 'ascii')) ? '\r\n' : '\n'
}

/** The exact block bytes 0.7.x wrote: begin marker, heading, bullets, end marker. */
export function buildManagedBlock(entries, eol = '\n') {
  return [BEGIN_MARKER, MEMORY_HEADING, ...entries.map(formatEntry), END_MARKER].join(eol)
}

function splitByteLines(raw) {
  const lines = []
  let start = 0
  while (start < raw.length) {
    const newline = raw.indexOf(0x0a, start)
    if (newline === -1) {
      let contentEnd = raw.length
      if (contentEnd > start && raw[contentEnd - 1] === 0x0d) contentEnd -= 1
      lines.push({ start, contentEnd, lineEnd: raw.length, body: raw.subarray(start, contentEnd) })
      break
    }
    let contentEnd = newline
    if (contentEnd > start && raw[contentEnd - 1] === 0x0d) contentEnd -= 1
    lines.push({ start, contentEnd, lineEnd: newline + 1, body: raw.subarray(start, contentEnd) })
    start = newline + 1
  }
  return lines
}

/**
 * Locate and parse the legacy managed block on a byte buffer.
 *
 * - No marker anywhere: `{ present: false, entries: [] }`.
 * - A valid block: entries plus byte offsets for removal/replacement.
 * - Malformed/duplicated/unpaired markers, duplicate ids, invalid entries or
 *   unexpected non-blank lines inside the block: throws LegacyBlockError.
 *   The caller must leave AGENTS.md untouched and stop injecting.
 * @param {Buffer|string} input
 */
export function parseManagedBlock(input) {
  const raw = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8')
  const lines = splitByteLines(raw)
  let begin = -1
  let end = -1
  for (let index = 0; index < lines.length; index += 1) {
    const body = lines[index].body.toString('utf8')
    const trimmed = body.trim()
    const beginsLikeMarker = body.includes('ck-memory:begin')
    const endsLikeMarker = body.includes('ck-memory:end')
    if (beginsLikeMarker && trimmed !== BEGIN_MARKER) {
      throw new LegacyBlockError('malformed-marker', `第 ${index + 1} 行的 ck-memory 开始标记不合法。`)
    }
    if (endsLikeMarker && trimmed !== END_MARKER) {
      throw new LegacyBlockError('malformed-marker', `第 ${index + 1} 行的 ck-memory 结束标记不合法。`)
    }
    if (trimmed === BEGIN_MARKER) {
      if (begin !== -1) throw new LegacyBlockError('duplicate-marker', 'ck-memory 开始标记出现了多次。')
      begin = index
    }
    if (trimmed === END_MARKER) {
      if (end !== -1) throw new LegacyBlockError('duplicate-marker', 'ck-memory 结束标记出现了多次。')
      end = index
    }
  }
  if (begin === -1 && end === -1) {
    return {
      present: false,
      entries: [],
      beginIndex: -1,
      endIndex: -1,
      blockStart: -1,
      blockEnd: -1,
      raw,
    }
  }
  if (begin === -1 || end === -1) {
    throw new LegacyBlockError('unpaired-marker', 'ck-memory 开始标记与结束标记没有成对出现。')
  }
  if (end <= begin) {
    throw new LegacyBlockError('misordered-marker', 'ck-memory 结束标记位于开始标记之前。')
  }

  const entries = []
  const seen = new Set()
  for (let index = begin + 1; index < end; index += 1) {
    const trimmed = lines[index].body.toString('utf8').trim()
    if (trimmed === '' || trimmed === MEMORY_HEADING) continue
    const match = ENTRY_PATTERN.exec(trimmed)
    if (match === null) {
      throw new LegacyBlockError('unexpected-content', `第 ${index + 1} 行不是合法的 ck-memory 条目。`)
    }
    const [, id, date, rawText] = match
    if (!isValidMemoryDate(date)) {
      throw new LegacyBlockError('invalid-entry-date', `第 ${index + 1} 行的日期不合法。`)
    }
    const text = normalizeMemoryText(rawText)
    if (text === undefined) {
      throw new LegacyBlockError('invalid-entry-text', `第 ${index + 1} 行的正文为空或超过 500 个字符。`)
    }
    if (seen.has(id)) {
      throw new LegacyBlockError('duplicate-id', `ck-memory 块中存在重复 id：${id}。`)
    }
    seen.add(id)
    entries.push({ id, date, text })
  }
  if (entries.length > MAX_ENTRIES) {
    throw new LegacyBlockError('too-many-entries', `ck-memory 块包含超过 ${MAX_ENTRIES} 条记忆。`)
  }
  return {
    present: true,
    entries,
    beginIndex: begin,
    endIndex: end,
    blockStart: lines[begin].start,
    blockEnd: lines[end].contentEnd,
    raw,
  }
}

/** Remove exactly the managed block bytes; every byte outside stays intact. */
export function removeManagedBlock(rawInput, parsed) {
  const raw = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(rawInput, 'utf8')
  if (!parsed.present) return raw
  return Buffer.concat([raw.subarray(0, parsed.blockStart), raw.subarray(parsed.blockEnd)])
}

/**
 * Replace an existing block with `blockText`, or append one using the old
 * store's separator rule. Bytes outside the block are never re-encoded.
 */
export function replaceOrAppendManagedBlock(rawInput, blockText) {
  const raw = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(rawInput, 'utf8')
  const parsed = parseManagedBlock(raw)
  const replacement = Buffer.from(blockText, 'utf8')
  if (parsed.present) {
    return Buffer.concat([raw.subarray(0, parsed.blockStart), replacement, raw.subarray(parsed.blockEnd)])
  }
  if (raw.length === 0) return replacement
  const text = raw.toString('utf8')
  const separator = text.endsWith('\n') ? '' : detectLineEnding(raw)
  return Buffer.concat([raw, Buffer.from(separator, 'utf8'), replacement])
}
