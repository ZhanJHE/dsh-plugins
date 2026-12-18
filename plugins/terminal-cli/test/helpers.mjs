export { clip, contentText, formatTurnEnd, modelList, optionList, renderTable, sanitizeTerminal } from '../render.js'
export { readNdjson } from '../cli-lib.js'
export function stripRecommendedForTest(value) {
  return String(value).replace(/\s*[（(]Recommended[）)]\s*$/iu, '').trim()
}
