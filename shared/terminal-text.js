/**
 * Node-only terminal text sanitizer used by the remote-relay dsh-remote CLI.
 * Model, tool and remote-session output is data, never terminal control flow.
 */
const ANSI_CSI = /\x1b\[[0-?]*[ -/]*[@-~]/gu
const ANSI_OSC = /\x1b\][^\x07]*(?:\x07|\x1b\\)/gu
const ANSI_OTHER = /\x1b[@-_]/gu
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/gu
const BIDI = /[\u202a-\u202e\u2066-\u2069]/gu

/** @param {unknown} value @returns {string} */
export function sanitizeTerminal(value) {
  return String(value ?? '')
    .replace(ANSI_OSC, '')
    .replace(ANSI_CSI, '')
    .replace(ANSI_OTHER, '')
    .replace(BIDI, '')
    .replace(/\r\n?/gu, '\n')
    .replace(CONTROL, '')
}

/** @param {unknown} value @param {number} [limit] @returns {string} */
export function clipTerminalText(value, limit = 12000) {
  const text = sanitizeTerminal(value).trim()
  if (limit <= 0) return ''
  return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`
}
