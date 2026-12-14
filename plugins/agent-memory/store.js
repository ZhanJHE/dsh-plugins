/**
 * AGENTS.md-backed memory store for the agent-memory feature.
 *
 * Memories are ordinary Markdown bullets inside one managed block in the
 * user-global `$DSH_HOME/AGENTS.md`. The block markers and their content are
 * owned by this plugin; every byte outside the block is preserved exactly.
 * Writes use a same-directory temporary file plus rename. A corrupt or
 * ambiguous marker pair is reported and never silently rewritten.
 *
 * The byte quota is a conservative write allowance derived from the approved
 * 64KB user-global instruction cap: it counts the whole `~/.agents/AGENTS.md`
 * file plus 2048 bytes reserved for DSH framing. DSH's own renderer applies
 * per-chain rendering, deduplication and truncation; this store does not claim
 * to reproduce those exact results.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { agentsHome, dshHome } from '../../shared/compat.js'
import { STATUS_BY_CODE } from '../../shared/http.js'

export const BEGIN_MARKER = '<!-- ck-memory:begin（由插件包管理，勿删标记） -->'
export const END_MARKER = '<!-- ck-memory:end -->'
export const MEMORY_HEADING = '## 智能体记忆'
export const MEMORY_FILE_NAME = 'AGENTS.md'
export const MAX_ENTRIES = 200
export const MAX_TEXT_CHARS = 500
export const INSTRUCTION_BUDGET_BYTES = 65536
export const BUDGET_RESERVE_BYTES = 2048
export const ENTRY_PATTERN = /^- \[([A-Za-z0-9_-]{1,40})\] \((\d{4}-\d{2}-\d{2})\) (.+)$/u
const ID_PATTERN = /^m(\d+)$/u

/** A memory operation failure with a stable HTTP/tool code and public message. */
export class MemoryError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
    this.publicMessage = message
  }
}

const corrupt = () => new MemoryError(
  STATUS_BY_CODE.internal,
  'memory-block-corrupt',
  'AGENTS.md 中的 ck-memory 标记损坏，未做任何写入。请修复或删除该标记块。',
)
const unreadable = () => new MemoryError(
  STATUS_BY_CODE.internal,
  'memory-file-unreadable',
  'AGENTS.md 无法读取，未做任何写入。',
)
const unwritable = () => new MemoryError(
  STATUS_BY_CODE.internal,
  'memory-file-unwritable',
  'AGENTS.md 保存失败，请重试。',
)

export function memoryFilePath() {
  return join(dshHome(), MEMORY_FILE_NAME)
}

export function sharedAgentsFilePath() {
  return join(agentsHome(), MEMORY_FILE_NAME)
}

function dateStamp(now) {
  const date = now instanceof Date ? now : new Date(now)
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Normalize one memory entry to one line; returns undefined when invalid. */
export function normalizeMemoryText(value) {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/\s+/gu, ' ').trim()
  if (text === '' || text.length > MAX_TEXT_CHARS) return undefined
  return text
}

function requireId(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new MemoryError(STATUS_BY_CODE.badRequest, 'invalid-memory-id', '记忆 id 必须是非空字符串。')
  }
  return value.trim()
}

function requireText(value) {
  const text = normalizeMemoryText(value)
  if (text === undefined) {
    throw new MemoryError(
      STATUS_BY_CODE.badRequest,
      'invalid-memory-text',
      `记忆内容必须是 1 到 ${MAX_TEXT_CHARS} 个字符的文本。`,
    )
  }
  return text
}

/** Split text into lines while keeping offsets for byte-preserving edits. */
function splitLines(text) {
  const lines = []
  let start = 0
  while (start < text.length) {
    const newline = text.indexOf('\n', start)
    if (newline === -1) {
      const body = text.slice(start)
      lines.push({
        start,
        contentEnd: text.length,
        lineEnd: text.length,
        body: body.endsWith('\r') ? body.slice(0, -1) : body,
        eol: '',
      })
      break
    }
    let contentEnd = newline
    let eol = '\n'
    if (contentEnd > start && text[contentEnd - 1] === '\r') {
      contentEnd -= 1
      eol = '\r\n'
    }
    lines.push({
      start,
      contentEnd,
      lineEnd: newline + 1,
      body: text.slice(start, contentEnd),
      eol,
    })
    start = newline + 1
  }
  return lines
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function formatEntry(entry) {
  return `- [${entry.id}] (${entry.date}) ${entry.text}`
}

function buildBlock(entries, eol) {
  return [BEGIN_MARKER, MEMORY_HEADING, ...entries.map(formatEntry), END_MARKER].join(eol)
}

/**
 * Locate and parse the managed block. Missing markers mean no block; a
 * malformed, duplicated, or unpaired marker is a hard error.
 */
export function parseManagedBlock(text) {
  const lines = splitLines(text)
  let begin = -1
  let end = -1
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].body
    const trimmed = raw.trim()
    const beginsLikeMarker = raw.includes('ck-memory:begin')
    const endsLikeMarker = raw.includes('ck-memory:end')
    if (beginsLikeMarker && trimmed !== BEGIN_MARKER) throw corrupt()
    if (endsLikeMarker && trimmed !== END_MARKER) throw corrupt()
    if (trimmed === BEGIN_MARKER) {
      if (begin !== -1) throw corrupt()
      begin = index
    }
    if (trimmed === END_MARKER) {
      if (end !== -1) throw corrupt()
      end = index
    }
  }
  if (begin === -1 && end === -1) {
    return { present: false, lines, entries: [], blockStart: -1, blockEnd: -1, outsideText: text }
  }
  if (begin === -1 || end === -1 || end <= begin) throw corrupt()

  const entries = []
  const seen = new Set()
  for (let index = begin + 1; index < end; index += 1) {
    const match = ENTRY_PATTERN.exec(lines[index].body.trim())
    if (match === null) continue
    const [, id, date, entryText] = match
    if (seen.has(id)) throw corrupt()
    seen.add(id)
    entries.push({ id, date, text: entryText, lineIndex: index })
  }
  const blockStart = lines[begin].start
  const blockEnd = lines[end].contentEnd
  return {
    present: true,
    lines,
    beginIndex: begin,
    endIndex: end,
    entries,
    blockStart,
    blockEnd,
    outsideText: text.slice(0, blockStart) + text.slice(blockEnd),
  }
}

/** Public usage numbers for the UI and tool results. */
export function usageFrom(parsed, mainText, agentsBytes) {
  const blockBytes = parsed.present ? Buffer.byteLength(mainText.slice(parsed.blockStart, parsed.blockEnd), 'utf8') : 0
  const outsideText = parsed.present ? parsed.outsideText : mainText
  const outsideBytes = Buffer.byteLength(outsideText, 'utf8')
  const availableBytes = Math.max(0, INSTRUCTION_BUDGET_BYTES - outsideBytes - agentsBytes - BUDGET_RESERVE_BYTES)
  return {
    entryCount: parsed.entries.length,
    maxEntries: MAX_ENTRIES,
    maxEntryChars: MAX_TEXT_CHARS,
    blockBytes,
    availableBytes,
    outsideBytes,
    agentsBytes,
    instructionBudgetBytes: INSTRUCTION_BUDGET_BYTES,
    reserveBytes: BUDGET_RESERVE_BYTES,
    overBudget: blockBytes > availableBytes,
  }
}

/** Next unused mNNN id; never invents an existing id. */
export function nextEntryId(entries) {
  let highest = 0
  const used = new Set(entries.map(entry => entry.id))
  for (const entry of entries) {
    const match = ID_PATTERN.exec(entry.id)
    if (match !== null) highest = Math.max(highest, Number(match[1]))
  }
  let next = highest + 1
  let id = `m${String(next).padStart(3, '0')}`
  while (used.has(id)) {
    next += 1
    id = `m${String(next).padStart(3, '0')}`
  }
  return id
}

function publicEntries(parsed) {
  return parsed.entries.map(({ id, date, text }) => ({ id, date, text }))
}

async function readMain(file) {
  let info
  try {
    info = await stat(file)
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, text: '', mode: 0o600 }
    throw unreadable()
  }
  if (!info.isFile()) throw unreadable()
  try {
    return { exists: true, text: await readFile(file, 'utf8'), mode: info.mode & 0o777 }
  } catch {
    throw unreadable()
  }
}

async function readAgentsBytes(file) {
  try {
    return (await readFile(file)).length
  } catch (error) {
    if (error?.code === 'ENOENT') return 0
    throw new MemoryError(
      STATUS_BY_CODE.internal,
      'memory-budget-unreadable',
      '无法读取 ~/.agents/AGENTS.md，无法计算保守写入预算。',
    )
  }
}

async function writeMain(file, text, mode) {
  const dir = dirname(file)
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
  } catch {
    throw unwritable()
  }
  const temp = join(dir, `${basename(file)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, text, { encoding: 'utf8', mode: mode === 0 ? 0o600 : mode })
    await rename(temp, file)
  } catch {
    try { await unlink(temp) } catch { /* the temp file may already be gone */ }
    throw unwritable()
  }
}

function budgetError(usage) {
  return new MemoryError(
    STATUS_BY_CODE.badRequest,
    'memory-budget-exceeded',
    `记忆块超出保守写入预算（基于 64KB 用户全局指令上限）：可用 ${usage.availableBytes} 字节，写入后 ${usage.blockBytes} 字节。请先删减旧记忆或 AGENTS.md 中的其他内容。`,
  )
}

/**
 * Create one serialized memory store. Every operation re-reads AGENTS.md and
 * its sibling shared chain file, so external edits are seen and a corrupt file
 * is never overwritten. A save/update must fit the budget; a shrinking update,
 * forget, or clear is allowed so an over-budget file can be repaired.
 */
export function createMemoryStore({
  file = memoryFilePath(),
  sharedFile = sharedAgentsFilePath(),
  now = () => new Date(),
} = {}) {
  let chain = Promise.resolve()
  const serialize = (operation) => {
    const run = chain.then(operation, operation)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  async function load() {
    const main = await readMain(file)
    const agentsBytes = await readAgentsBytes(sharedFile)
    const parsed = parseManagedBlock(main.text)
    return { main, agentsBytes, parsed }
  }

  function stateOf(loaded, parsed = loaded.parsed) {
    const usage = usageFrom(parsed, loaded.main.text, loaded.agentsBytes)
    return { entries: publicEntries(parsed), usage }
  }

  async function commit(candidate, loaded, usageCheck) {
    const parsed = parseManagedBlock(candidate)
    const usage = usageFrom(parsed, candidate, loaded.agentsBytes)
    if (usageCheck) usageCheck(usage, loaded.parsed)
    await writeMain(file, candidate, loaded.main.exists ? loaded.main.mode : 0o600)
    return stateOf({ ...loaded, main: { ...loaded.main, exists: true, text: candidate } }, parsed)
  }

  return {
    file,
    sharedFile,
    async list() {
      const loaded = await load()
      return stateOf(loaded)
    },
    save(text) {
      return serialize(async () => {
        const value = requireText(text)
        const loaded = await load()
        const parsed = loaded.parsed
        if (parsed.entries.length >= MAX_ENTRIES) {
          throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-list-full', `最多保存 ${MAX_ENTRIES} 条记忆，请先合并或删除旧条目。`)
        }
        const id = nextEntryId(parsed.entries)
        const entry = { id, date: dateStamp(now()), text: value }
        const eol = detectEol(loaded.main.text)
        let candidate
        if (parsed.present) {
          const endLine = parsed.lines[parsed.endIndex]
          const insertAt = endLine.start
          candidate = `${loaded.main.text.slice(0, insertAt)}${formatEntry(entry)}${eol}${loaded.main.text.slice(insertAt)}`
        } else {
          const block = buildBlock([entry], eol)
          const separator = loaded.main.text !== '' && !loaded.main.text.endsWith('\n') ? eol : ''
          candidate = `${loaded.main.text}${separator}${block}`
        }
        const saved = await commit(candidate, loaded, (usage) => {
          if (usage.blockBytes > usage.availableBytes) throw budgetError(usage)
        })
        return { ...saved, entry }
      })
    },
    update(id, text) {
      return serialize(async () => {
        const entryId = requireId(id)
        const value = requireText(text)
        const loaded = await load()
        const index = loaded.parsed.entries.findIndex(entry => entry.id === entryId)
        if (index < 0) throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-not-found', `记忆 ${entryId} 不存在，刷新后重试。`)
        const entry = loaded.parsed.entries[index]
        const line = loaded.parsed.lines[entry.lineIndex]
        const updated = { id: entry.id, date: entry.date, text: value }
        const candidate = `${loaded.main.text.slice(0, line.start)}${formatEntry(updated)}${loaded.main.text.slice(line.contentEnd)}`
        const currentBlockBytes = Buffer.byteLength(loaded.main.text.slice(loaded.parsed.blockStart, loaded.parsed.blockEnd), 'utf8')
        const saved = await commit(candidate, loaded, (usage) => {
          if (usage.blockBytes > usage.availableBytes && usage.blockBytes > currentBlockBytes) throw budgetError(usage)
        })
        return { ...saved, entry: updated }
      })
    },
    forget(id) {
      return serialize(async () => {
        const entryId = requireId(id)
        const loaded = await load()
        const index = loaded.parsed.entries.findIndex(entry => entry.id === entryId)
        if (index < 0) throw new MemoryError(STATUS_BY_CODE.badRequest, 'memory-not-found', `记忆 ${entryId} 不存在，刷新后重试。`)
        const line = loaded.parsed.lines[loaded.parsed.entries[index].lineIndex]
        const candidate = `${loaded.main.text.slice(0, line.start)}${loaded.main.text.slice(line.lineEnd)}`
        const saved = await commit(candidate, loaded)
        return { ...saved, id: entryId }
      })
    },
    clear() {
      return serialize(async () => {
        const loaded = await load()
        if (!loaded.parsed.present) return { ...stateOf(loaded), cleared: false }
        const candidate = `${loaded.main.text.slice(0, loaded.parsed.blockStart)}${loaded.main.text.slice(loaded.parsed.blockEnd)}`
        const saved = await commit(candidate, loaded)
        return { ...saved, cleared: true }
      })
    },
  }
}

export { formatEntry }
