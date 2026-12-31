/**
 * Single source of truth for current suite counts written into documents.
 * `architecture/contract.mjs` owns the lists; this module formats the generated
 * block and the description counts. Run `npm run docs:sync` after contract
 * changes, or `npm run docs:check` to verify without writing.
 */
import {
  CLIENT_SUBPACKAGES,
  PRESETS,
  SUBPACKAGES,
  TOGGLABLE_IDS,
} from '../architecture/contract.mjs'

export const COUNT_BLOCK_START = '<!-- suite-counts:start -->'
export const COUNT_BLOCK_END = '<!-- suite-counts:end -->'

export const DOC_COUNT_FILES = [
  'README.md',
  '开发文档/功能总览.md',
  '开发文档/模块结构.md',
  '开发文档/升级检查表.md',
  '开发文档/架构审计.md',
  '开发文档/测试基线.md',
]

/**
 * @typedef {{ features: number, switchable: number, presets: number,
 *   loaderRows: number, clientPackages: number }} SuiteCounts
 * @typedef {{ ok: true, index: number, end: number, content: string } | { ok: false, message: string }} BlockLookup
 */

/** @returns {SuiteCounts} */
export function suiteCounts() {
  return {
    features: SUBPACKAGES.length,
    switchable: TOGGLABLE_IDS.length,
    presets: PRESETS.length,
    loaderRows: SUBPACKAGES.length + PRESETS.length,
    clientPackages: CLIENT_SUBPACKAGES.length,
  }
}

/** @returns {string} */
export function countBlock() {
  const counts = suiteCounts()
  return [
    COUNT_BLOCK_START,
    `当前计数（由 \`npm run docs:sync\` 从 \`architecture/contract.mjs\` 生成）：功能 ${counts.features} 项（可独立开关 ${counts.switchable} 项）、Agent 预设 ${counts.presets} 个、顶层 Loader 行 ${counts.loaderRows} 条（功能 ${counts.features} 条 + 预设 ${counts.presets} 条）、功能子包 ${counts.features} 个、独立 Client 包 ${counts.clientPackages} 个。`,
    COUNT_BLOCK_END,
  ].join('\n')
}

/**
 * Locate the one generated block in a document.
 * @param {string} source
 * @returns {BlockLookup}
 */
export function extractCountBlock(source) {
  const starts = [...source.matchAll(/<!-- suite-counts:start -->/gu)]
  const ends = [...source.matchAll(/<!-- suite-counts:end -->/gu)]
  if (starts.length === 0 && ends.length === 0) return { ok: false, message: 'missing generated suite-counts block' }
  if (starts.length !== 1 || ends.length !== 1 || ends[0].index < starts[0].index) {
    return { ok: false, message: 'generated suite-counts block markers must appear exactly once and in order' }
  }
  const end = ends[0].index + COUNT_BLOCK_END.length
  return { ok: true, index: starts[0].index, end, content: source.slice(starts[0].index, end).replace(/\r\n/gu, '\n') }
}

/** @param {string} source @returns {string} */
export function replaceCountBlock(source) {
  const found = extractCountBlock(source)
  if (!found.ok) throw new Error(found.message)
  if (found.content === countBlock()) return source
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  return `${source.slice(0, found.index)}${countBlock().replace(/\n/gu, eol)}${source.slice(found.end)}`
}

/**
 * Update the feature/preset counts in package and locale descriptions.
 * @param {string} source
 * @param {{ kind: 'package' | 'zh' | 'en' }} options
 * @returns {string}
 */
export function syncDescriptionCounts(source, { kind }) {
  const counts = suiteCounts()
  if (kind === 'package') {
    return source
      .replace(/：\d+ 项功能（\d+ 项可独立开关），另含 \d+ 项 Agent 预设：/u,
        `：${counts.features} 项功能（${counts.switchable} 项可独立开关），另含 ${counts.presets} 项 Agent 预设：`)
  }
  if (kind === 'zh') {
    return source
      .replace(/：\d+ 项 DSH 功能（\d+ 项可独立开关），另含 \d+ 项 Agent 预设：/u,
        `：${counts.features} 项 DSH 功能（${counts.switchable} 项可独立开关），另含 ${counts.presets} 项 Agent 预设：`)
  }
  if (kind === 'en') {
    return source
      .replace(/Harness: \d+ DSH features \(\d+ independently switchable\) plus \d+ Agent presets:/u,
        `Harness: ${counts.features} DSH features (${counts.switchable} independently switchable) plus ${counts.presets} Agent presets:`)
  }
  throw new Error(`unknown description kind: ${kind}`)
}
