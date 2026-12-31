/**
 * Fuzz and malformed-input boundary checks for terminal sanitization and the
 * token-usage fold. These functions receive data from logs or remote output and
 * must never leak terminal controls or throw on malformed entries.
 * Run: node test/boundary-inputs.mjs
 */
/* eslint-disable no-control-regex -- hostile control characters are the test input */
import { clipTerminalText, sanitizeTerminal } from '../shared/terminal-text.js'
import { foldEvents } from '../plugins/token-usage/scan.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const UNSAFE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const TIME = Date.UTC(2026, 11, 31, 0, 0, 0)

// Terminal sanitizer: deterministic pseudo-random hostile strings.
let state = 0x12345678
const rand = () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return state / 0x100000000
}
const alphabet = [
  'a', 'Z', '0', ' ', '\n', '\r', '\t',
  '\x1b', '\x07', '\x00', '\x08', '\x7f', '\u202e', '\u2066',
  '[', ']', '2J', 'https://example.test', '中文', '🙂',
]
for (let test = 0; test < 500; test += 1) {
  let input = ''
  const length = Math.floor(rand() * 80)
  for (let index = 0; index < length; index += 1) {
    input += alphabet[Math.floor(rand() * alphabet.length)]
  }
  const output = sanitizeTerminal(input)
  check(!UNSAFE.test(output), 'sanitized terminal text contains no control or bidi characters')
  check(!output.includes('\x1b'), 'sanitized terminal text contains no escape sequences')
  check(sanitizeTerminal(output) === output, 'terminal sanitization is idempotent')
  check(clipTerminalText(input, 12).length <= 12, 'clipped terminal text respects the character limit')
}
check(sanitizeTerminal(null) === '', 'null sanitizes to empty text')
check(sanitizeTerminal(undefined) === '', 'undefined sanitizes to empty text')
check(sanitizeTerminal({ toString: () => 'ok\x1b[31m red' }) === 'ok red', 'non-string values are sanitized through String')
check(clipTerminalText('abc', 0) === '' && clipTerminalText('abc', -2) === '', 'non-positive clip limits return empty text')
check(clipTerminalText('abc', 1) === '…', 'a one-character clip still uses an ellipsis for overflow')
check(clipTerminalText('abc', 3) === 'abc', 'exact-length clip is unchanged')

// Token-usage fold: nulls, primitives, partial events and Infinity must not
// break cold reads, and one valid trailing event must still be counted.
const valid = {
  seq: 10,
  time: TIME,
  type: 'assistant/message',
  surfaceOp: 'append',
  data: {
    turn: 1,
    step: 0,
    usage: { inputTokens: 10, cacheReadTokens: 2, outputTokens: 5, cacheWriteTokens: 0 },
    message: { source: { provider: 'p', model: 'm' }, content: [{ text: 'reply' }] },
  },
}
const malformed = [
  null, undefined, 0, 'bad', [], {},
  { type: 'assistant/message' },
  { type: 'assistant/message', data: null },
  { type: 'assistant/message', data: { message: {}, usage: { inputTokens: 'bad' } }, seq: 'bad', time: 'bad' },
  { type: 'user/message', data: { content: null }, seq: 3 },
  { type: 'tool/call', data: { input: null }, seq: 4 },
  { type: 'chunk', data: { chunk: { type: 'usage', usage: { inputTokens: -1, outputTokens: Infinity } } }, seq: 5 },
]
let folded
try {
  folded = foldEvents([...malformed, valid])
} catch (error) {
  folded = undefined
  check(false, `foldEvents threw on malformed input: ${error.message}`)
}
check(folded !== undefined, 'foldEvents returns a result for malformed input')
if (folded !== undefined) {
  check(folded.assistantMessages >= 1, 'the valid assistant/message still counts after malformed entries')
  check(folded.surface.chars === 5, 'the valid event characters still enter the surface')
  check(folded.days.size > 0, 'the trailing valid event still produces usage buckets')
}
for (const weird of [null, undefined, 42, 'not-an-array', {}]) {
  try {
    check(foldEvents(weird).assistantMessages === 0, 'non-array event input folds to an empty result')
  } catch (error) {
    check(false, `foldEvents threw on non-array input ${String(weird)}: ${error.message}`)
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — terminal sanitizer fuzz and token-usage malformed-input boundaries passed')
