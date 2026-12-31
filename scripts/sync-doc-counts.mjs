#!/usr/bin/env node
/**
 * Sync current counts from architecture/contract.mjs into generated doc blocks
 * and locale/package descriptions. `--check` only verifies without writing.
 *
 * Run: npm run docs:sync | npm run docs:check
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DOC_COUNT_FILES,
  extractCountBlock,
  countBlock,
  replaceCountBlock,
  syncDescriptionCounts,
} from './doc-counts.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const checkOnly = process.argv.includes('--check')
/** @type {string[]} */
const failures = []
let changed = 0

/** @param {string} file @param {(source: string) => string} transform */
function updateFile(file, transform) {
  const path = join(repo, file)
  const before = readFileSync(path, 'utf8')
  const after = transform(before)
  if (after === before) return
  changed += 1
  if (!checkOnly) writeFileSync(path, after)
  else failures.push(file)
}

for (const file of DOC_COUNT_FILES) {
  updateFile(file, source => {
    const found = extractCountBlock(source)
    if (!found.ok) throw new Error(`${file}: ${found.message}`)
    if (found.content === countBlock()) return source
    return replaceCountBlock(source)
  })
}

/** @type {Array<[string, 'package' | 'zh' | 'en']>} */
const descriptionTargets = [
  ['package.json', 'package'],
  ['locale/zh.json', 'zh'],
  ['locale/en.json', 'en'],
]
for (const [file, kind] of descriptionTargets) {
  updateFile(file, source => syncDescriptionCounts(source, { kind }))
}

if (failures.length > 0) {
  console.error(`FAIL — generated counts are stale in: ${failures.join(', ')}. Run \`npm run docs:sync\`.`)
  process.exit(1)
}
console.log(`OK — suite counts are ${checkOnly ? 'current' : `synced (${changed} file(s) updated)`}`)
