/**
 * Pure limits and normalizers for the agent-memory model. No filesystem or
 * DSH imports live here so the legacy migration parser, the exporter and the
 * host store can share exactly the same rules.
 */

export const STORE_VERSION = 1
export const MAX_ENTRIES = 200
export const MAX_TEXT_CHARS = 500
export const MAX_SECTION_BYTES = 32768
export const MEMORY_DIR_NAME = 'ck-plugin-suite'
export const MEMORY_FILE_NAME = 'memory.json'

export const ENTRY_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/u
const ID_PATTERN = /^m(\d+)$/u
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u

/** Normalize one memory entry to one line; returns undefined when invalid. */
export function normalizeMemoryText(value) {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/\s+/gu, ' ').trim()
  if (text === '' || text.length > MAX_TEXT_CHARS) return undefined
  return text
}

export function isValidMemoryId(value) {
  return typeof value === 'string' && ENTRY_ID_PATTERN.test(value)
}

/** A calendar date in the stored YYYY-MM-DD shape. */
export function isValidMemoryDate(value) {
  if (typeof value !== 'string') return false
  const match = DATE_PATTERN.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= monthDays[month - 1]
}

function dateStamp(now) {
  const date = now instanceof Date ? now : new Date(now)
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Local calendar date used when a new entry is saved. */
export function memoryDateStamp(now) {
  return dateStamp(now)
}

export function nowDate(now) {
  return now instanceof Date ? now : new Date(now)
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

export function cloneEntry(entry) {
  return { id: entry.id, date: entry.date, text: entry.text }
}

export function cloneEntries(entries) {
  return entries.map(cloneEntry)
}

export function sameEntry(left, right) {
  return left?.id === right?.id && left?.date === right?.date && left?.text === right?.text
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}