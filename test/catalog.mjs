/**
 * 目录漂移检查：shared/catalog.js 里的 slot / event 字符串必须在源码里出现。
 * Run: node test/catalog.mjs
 * 退出码：0 全部命中；1 存在未使用项（ALLOW_UNUSED 列出的例外除外）。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SLOTS, EVENT_TYPES } from '../shared/catalog.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 合理例外：目录保留、但源码不直接引用的字符串。每条必须写理由。
 * 这里只列个案，不放宽整体检查；新增条目要先确认源码确实不用它。
 */
const ALLOW_UNUSED = Object.freeze({
  // 观察槽：本包既不贡献也不消费，只在目录留档供 DSH 升级时核对。
  'plugins.add.actions': '观察槽，本包不使用；仅作升级核对项',
  // 事件名留档：当前没有插件读写它，升级指南命中时还需靠这条记录核对。
  'turn/end': '留档事件名，当前无插件读写；仅作升级核对项',
})

// catalog.js 自身不算引用，否则每个字符串都会命中自己，检查失去意义。
const sources = []
const walk = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.tmp', '备份'].includes(entry.name)) continue
    const target = join(dir, entry.name)
    if (entry.isDirectory()) { walk(target); continue }
    if (!/\.(?:js|mjs)$/u.test(entry.name)) continue
    if (entry.name === 'catalog.js' && dirname(target) === join(root, 'shared')) continue
    sources.push(readFileSync(target, 'utf8'))
  }
}
walk(join(root, 'plugins'))
walk(join(root, 'shared'))
const corpus = sources.join('\n')

const unused = []
let checked = 0
for (const [group, table] of [['SLOTS', SLOTS], ['EVENT_TYPES', EVENT_TYPES]]) {
  for (const [name, value] of Object.entries(table)) {
    if (name.includes('retired')) continue
    checked += 1
    if (corpus.includes(value)) continue
    if (Object.hasOwn(ALLOW_UNUSED, value)) continue
    unused.push(`${group}.${name} = ${value}`)
  }
}

if (unused.length > 0) {
  console.error(`FAIL — ${unused.length}/${checked} 目录项在源码中未使用：`)
  for (const item of unused) console.error(`  - ${item}`)
  process.exit(1)
}
console.log(`OK — ${checked} 目录项均在源码中使用（例外 ${Object.keys(ALLOW_UNUSED).length} 项）`)
