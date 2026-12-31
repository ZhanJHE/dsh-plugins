#!/usr/bin/env node
/**
 * Executable architecture audit for ZhanJH的插件包.
 *
 * Run from anywhere:
 *   node audit/run.mjs              # errors fail, waived findings are listed
 *   node audit/run.mjs --strict     # ignore waivers, list every finding
 *   node audit/run.mjs --baseline   # write current findings to architecture/baseline.json
 *   node audit/run.mjs --json       # machine-readable report
 *
 * Zero dependencies. All lists come from architecture/contract.mjs; this file
 * only implements checks and never hardcodes a subpackage id or count.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ALLOW_UNUSED_CATALOG, BASELINE_REASONS, CLIENT_SUBPACKAGES, CONTRACT_CHANGELOG_MARKER,
  CONTRACT_VERSION, HEX_ALLOW_FILES, HTTP_OWNERS, HUMAN_ONLY_CATALOG_TABLES,
  PATH_OWNERS, ROOT, RULE_SEVERITY, SUBPACKAGES, packageNameOf,
  PRESETS,
} from '../architecture/contract.mjs'
import {
  EVENT_TYPES, SESSION_FIELDS, SERVICE_METHODS, SLOTS, TOUCHPOINTS,
} from '../shared/catalog.js'
import {
  DOC_COUNT_FILES, countBlock, extractCountBlock,
} from '../scripts/doc-counts.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const strict = args.has('--strict')
const jsonMode = args.has('--json')
const baselineMode = args.has('--baseline')
const baselineFile = join(root, 'architecture', 'baseline.json')
const findings = []

const rel = path => relative(root, path).split(sep).join('/')
const text = file => readFileSync(join(root, file), 'utf8')
const json = file => JSON.parse(text(file))
const lineOf = (source, index) => index < 0 ? 0 : source.slice(0, index).split('\n').length

function add(rule, file, line, message) {
  if (findings.some(item => item.rule === rule && item.file === file && item.line === line && item.message === message)) return
  findings.push({ rule, severity: RULE_SEVERITY[rule] ?? 'error', file, line, message })
}

/** Strip // and /* * / comments without touching string literals. */
function stripComments(source) {
  let out = ''
  let state = 'code'
  for (let i = 0; i < source.length;) {
    const ch = source[i]
    const next = source[i + 1]
    if (state === 'code') {
      if (ch === '/' && next === '*') { state = 'block'; out += '  '; i += 2; continue }
      if (ch === '/' && next === '/') { state = 'line'; out += '  '; i += 2; continue }
      if (ch === "'" || ch === '"' || ch === '`') { state = ch; out += ch; i += 1; continue }
      out += ch
      i += 1
      continue
    }
    if (state === 'line') {
      if (ch === '\n') { state = 'code'; out += ch } else out += ' '
      i += 1
      continue
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; out += '  '; i += 2; continue }
      out += ch === '\n' ? '\n' : ' '
      i += 1
      continue
    }
    if (ch === '\\') { out += ch + (next ?? ''); i += 2; continue }
    if (ch === state) { state = 'code'; out += ch; i += 1; continue }
    out += ch
    i += 1
  }
  return out
}

function walk(dir) {
  const out = []
  const visit = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (['node_modules', '.git'].includes(entry.name)) continue
      const target = join(current, entry.name)
      if (entry.isDirectory()) visit(target)
      else out.push(target)
    }
  }
  visit(dir)
  return out
}

const pluginFiles = walk(join(root, 'plugins'))
const pluginJs = pluginFiles.filter(file => file.endsWith('.js') && !file.includes(`${sep}test${sep}`))
const clientJs = pluginJs.filter(file => file.endsWith('client.js'))
const hostJs = pluginJs.filter(file => !file.endsWith('client.js'))
const sharedJs = walk(join(root, 'shared')).filter(file => /\.(?:js|mjs)$/u.test(file))
const catalogText = text('shared/catalog.js')
const corpusFiles = [...pluginJs, ...sharedJs].filter(file => !file.endsWith(`${sep}catalog.js`))
const corpus = corpusFiles.map(file => stripComments(readFileSync(file, 'utf8'))).join('\n')

function parsePatch(source) {
  const rows = []
  for (const block of source.split(/^    - id: /mu).slice(1)) {
    const id = block.split(/\r?\n/u)[0].trim()
    const name = /^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/mu.exec(block)?.[1]
    rows.push({
      id,
      name,
      // Row fields sit at six spaces; nested preset plugin entries have their own
      // disabled expressions (including literal true) and must not mark the row.
      disabled: /^ {6}disabled:\s*true\s*$/mu.test(block),
      block,
    })
  }
  return rows
}

const patchRows = parsePatch(text(ROOT.patch))
const pluginDirs = Array.from(readdirSync(join(root, 'plugins'), { withFileTypes: true }))
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()

/* ------------------------------------------------------------------ *
 * STRUCT — container, subpackages and patch rows
 * ------------------------------------------------------------------ */

{
  const manifest = json('package.json')
  if (manifest.name !== ROOT.name) add('STRUCT-01', 'package.json', 0, `name is ${manifest.name}, expected ${ROOT.name}`)
  if (manifest.dsh?.client !== undefined || manifest.exports?.['./client'] !== undefined) {
    add('STRUCT-01', 'package.json', 0, 'root bundle must not declare a merged client; each component owns its client')
  }
  for (const retired of ['client.js', 'index.js']) {
    if (existsSync(join(root, retired))) add('STRUCT-01', retired, 0, 'retired merged root entry still exists')
  }
  if (manifest.dsh?.bundle?.patch !== ROOT.patch) add('STRUCT-01', 'package.json', 0, `dsh.bundle.patch must be ${ROOT.patch}`)
  const requiredFiles = ['package.json', ROOT.patch.slice(2), 'locale/*.json', 'icon.svg', 'README.md', 'plugins', 'presets', 'shared', 'test', '开发文档']
  for (const entry of requiredFiles) {
    if (!manifest.files?.includes(entry)) add('STRUCT-01', 'package.json', 0, `files[] missing ${entry}`)
  }
  for (const retired of ['index.js', 'client.js']) {
    if (manifest.files?.includes(retired)) add('STRUCT-01', 'package.json', 0, `files[] still lists retired ${retired}`)
  }
  if (!existsSync(join(root, ROOT.patch))) add('STRUCT-01', ROOT.patch.slice(2), 0, 'patch file is missing')
}

{
  const expected = SUBPACKAGES.map(item => item.dir).sort()
  for (const dir of expected) {
    if (!pluginDirs.includes(dir)) add('STRUCT-02', 'plugins', 0, `contract feature module ${dir} has no directory`)
  }
  for (const dir of pluginDirs) {
    if (!expected.includes(dir)) add('STRUCT-02', `plugins/${dir}`, 0, 'directory is not registered in architecture/contract.mjs')
  }
  for (const entry of SUBPACKAGES) {
    const dir = `plugins/${entry.dir}`
    const manifestPath = `${dir}/package.json`
    if (!existsSync(join(root, dir, 'index.js'))) add('STRUCT-02', `${dir}/index.js`, 0, 'feature module index.js is missing')
    if (!existsSync(join(root, dir, 'locale', 'zh.json'))) add('STRUCT-02', `${dir}/locale/zh.json`, 0, 'component zh locale is missing')
    if (!existsSync(join(root, dir, 'locale', 'en.json'))) add('STRUCT-02', `${dir}/locale/en.json`, 0, 'component en locale is missing')
    if (!existsSync(join(root, dir, 'icon.svg'))) add('STRUCT-02', `${dir}/icon.svg`, 0, 'component icon is missing')
    let pkg
    try { pkg = json(manifestPath) } catch { add('STRUCT-02', manifestPath, 0, 'component manifest is unreadable'); continue }
    if (pkg.name !== packageNameOf(entry.dir)) add('STRUCT-02', manifestPath, 0, `manifest name must be ${packageNameOf(entry.dir)}`)
    for (const [key, value] of [['.', './index.js'], ['./locale/*.json', './locale/*.json'], ['./icon', './icon.svg']]) {
      if (pkg.exports?.[key] !== value) add('STRUCT-02', manifestPath, 0, `exports["${key}"] must be ${value}`)
    }
    if (entry.client) {
      if (pkg.exports?.['./client'] !== './client.js') add('STRUCT-02', manifestPath, 0, 'client package must export ./client')
      if (pkg.dsh?.client?.platform !== 'web') add('STRUCT-02', manifestPath, 0, 'client package must declare dsh.client.platform web')
      if (pkg.dsh?.client?.immediately !== true) add('STRUCT-02', manifestPath, 0, 'client package must prefetch immediately')
      // dsh.client.inject names packages to load before this client, not services.
      for (const dep of ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-client-locale',
        '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-sidebar']) {
        if (!pkg.dsh?.client?.inject?.includes(dep)) add('STRUCT-02', manifestPath, 0, `client inject must include ${dep}`)
      }
      if (!pkg.files?.includes('client.js')) add('STRUCT-02', manifestPath, 0, 'files[] must include client.js')
    } else {
      if (pkg.dsh?.client !== undefined) add('STRUCT-02', manifestPath, 0, 'host-only component must not declare dsh.client')
      if (pkg.exports?.['./client'] !== undefined) add('STRUCT-02', manifestPath, 0, 'host-only component must not export ./client')
    }
  }
}

{
  const expectedRows = SUBPACKAGES.length + PRESETS.length
  if (patchRows.length !== expectedRows) {
    add('STRUCT-03', ROOT.patch.slice(2), 0, `expected ${expectedRows} Loader rows, got ${patchRows.length}`)
  }
  for (const entry of SUBPACKAGES) {
    const row = patchRows.find(item => item.id === entry.rowId)
    const expectedName = `./plugins/${entry.dir}/index.js`
    if (row === undefined) {
      add('STRUCT-03', ROOT.patch.slice(2), 0, `component row ${entry.rowId} is missing`)
      continue
    }
    if (row.name !== expectedName) add('STRUCT-03', ROOT.patch.slice(2), 0, `${entry.rowId} must name ${expectedName} (got ${row.name})`)
    if (row.disabled) add('STRUCT-03', ROOT.patch.slice(2), 0, `${entry.rowId} must be enabled in the bundle patch`)
    if (!existsSync(join(root, 'plugins', entry.dir, 'index.js'))) add('STRUCT-03', ROOT.patch.slice(2), 0, `${entry.rowId} row target is missing`)
    if (/^\s+config:\s*$/mu.test(row.block)) add('STRUCT-03', ROOT.patch.slice(2), 0, `${entry.rowId} must not carry legacy feature flags in config`)
  }
  for (const preset of PRESETS) {
    const presetRow = patchRows.find(item => item.id === preset.rowId)
    if (presetRow === undefined) {
      add('STRUCT-03', ROOT.patch.slice(2), 0, `preset row ${preset.rowId} is missing`)
      continue
    }
    if (presetRow.name !== preset.rowName) {
      add('STRUCT-03', ROOT.patch.slice(2), 0, `${preset.rowId} must name ${preset.rowName} (got ${presetRow.name})`)
    }
    if (presetRow.disabled) add('STRUCT-03', ROOT.patch.slice(2), 0, `${preset.rowId} must not be disabled in the bundle patch`)
    for (const [field, value] of [['id', preset.id], ['name', preset.name], ['order', String(preset.order)]]) {
      if (!new RegExp(`^\\s+${field}:\\s*${String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s*$`, 'mu').test(presetRow.block)) {
        add('STRUCT-03', ROOT.patch.slice(2), 0, `${preset.rowId} config.${field} must be ${value}`)
      }
    }
    if ((preset.skillFile === undefined) !== (preset.skillName === undefined)) {
      add('STRUCT-03', ROOT.patch.slice(2), 0, `${preset.rowId} must declare skillName and skillFile together`)
    }
    if (preset.skillFile !== undefined && !existsSync(join(root, preset.skillFile))) {
      add('STRUCT-03', preset.skillFile, 0, 'preset skill file is missing')
    }
    if (preset.referencesDir !== undefined && !existsSync(join(root, preset.referencesDir))) {
      add('STRUCT-03', preset.referencesDir, 0, 'preset reference directory is missing')
    }
    for (const pkg of preset.requiredPackages) {
      if (!presetRow.block.includes(`name: '${pkg}'`)) {
        add('STRUCT-03', ROOT.patch.slice(2), 0, `${preset.rowId} is missing ${pkg}`)
      }
    }
    for (const pkg of preset.excludedPackages) {
      if (presetRow.block.includes(`name: '${pkg}'`)) {
        add('STRUCT-03', ROOT.patch.slice(2), 0, `${preset.rowId} must not include ${pkg}`)
      }
    }
  }
  for (const patchRow of patchRows) {
    if (!SUBPACKAGES.some(entry => entry.rowId === patchRow.id) && !PRESETS.some(preset => preset.rowId === patchRow.id)) {
      add('STRUCT-03', ROOT.patch.slice(2), 0, `unexpected Loader row ${patchRow.id}`)
    }
  }
}

/* ------------------------------------------------------------------ *
 * CLIENT — every client-capable package registers its own factory id
 * ------------------------------------------------------------------ */

{
  for (const entry of SUBPACKAGES.filter(item => item.client)) {
    const file = `plugins/${entry.dir}/client.js`
    if (!existsSync(join(root, file))) {
      add('CLIENT-01', file, 0, 'contract declares a client for this subpackage but client.js is missing')
      continue
    }
    const source = readFileSync(join(root, file), 'utf8')
    const id = packageNameOf(entry.dir)
    if (!source.includes(`window.__ModuleLoader__.load({`) || !new RegExp(`\\bid:\\s*'${id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}'`, 'u').test(source)) {
      add('CLIENT-01', file, 0, `client factory must register id ${id}`)
    }
  }
  for (const file of clientJs) {
    const dir = rel(file).split('/')[1]
    if (!SUBPACKAGES.some(entry => entry.dir === dir && entry.client)) {
      add('CLIENT-01', rel(file), 0, 'client.js belongs to no client-capable contract subpackage')
    }
  }
}

/* ------------------------------------------------------------------ *
 * SYNC — every list must name the same subpackages
 * ------------------------------------------------------------------ */

{
  for (const dir of pluginDirs) {
    if (!SUBPACKAGES.some(item => item.dir === dir)) {
      add('SYNC-01', `plugins/${dir}`, 0, 'directory is absent from the contract, so no list can register it')
    }
  }

  const readme = text('README.md')
  if (!readme.includes('单包') && !readme.includes('single bundle')) {
    add('SYNC-01', 'README.md', 0, 'README must describe the single-package bundle')
  }

  const touched = new Set(TOUCHPOINTS.map(item => item.plugin))
  for (const entry of SUBPACKAGES) {
    if (!touched.has(entry.dir) && !touched.has(entry.id)) {
      add('SYNC-01', 'shared/catalog.js', 0, `TOUCHPOINTS is missing ${entry.dir}`)
    }
  }

  const checklist = text('开发文档/升级检查表.md')
  for (const entry of SUBPACKAGES) {
    const rowPattern = new RegExp(`^\\|\\s*(?:${entry.id}|${entry.dir})\\s*\\|`, 'mu')
    if (!rowPattern.test(checklist)) {
      add('SYNC-01', '开发文档/升级检查表.md', 0, `sensitive-surface table is missing ${entry.dir}`)
    }
  }

  const baselineDoc = text('开发文档/测试基线.md')
  const firstHeading = /^## .*$/mu.exec(baselineDoc)
  let currentBaseline = baselineDoc
  if (firstHeading !== null) {
    const rest = baselineDoc.slice(firstHeading.index + firstHeading[0].length)
    const nextHeading = /^## /mu.exec(rest)
    currentBaseline = baselineDoc.slice(
      firstHeading.index,
      nextHeading === null ? undefined : firstHeading.index + firstHeading[0].length + nextHeading.index,
    )
  }
  for (const match of currentBaseline.matchAll(/(\d+)\s+rows,\s*(\d+)\s+subpackages/gu)) {
    if (Number(match[1]) !== patchRows.length || Number(match[2]) !== pluginDirs.length) {
      add('SYNC-01', '开发文档/测试基线.md', lineOf(baselineDoc, baselineDoc.indexOf(match[0])), `current baseline counts ${match[1]}/${match[2]} differ from ${patchRows.length}/${pluginDirs.length}`)
    }
  }
}

/* ------------------------------------------------------------------ *
 * CAT — version-sensitive strings remain referenced
 * ------------------------------------------------------------------ */

{
  const tables = { SLOTS, EVENT_TYPES, SESSION_FIELDS, SERVICE_METHODS }
  for (const [tableName, table] of Object.entries(tables)) {
    if (HUMAN_ONLY_CATALOG_TABLES[tableName] !== undefined) continue
    for (const [key, value] of Object.entries(table)) {
      if (key.toLowerCase().includes('retired')) continue
      for (const literal of Array.isArray(value) ? value : [value]) {
        if (corpus.includes(literal)) continue
        if (ALLOW_UNUSED_CATALOG[literal] !== undefined) continue
        add('CAT-01', 'shared/catalog.js', lineOf(catalogText, catalogText.indexOf(literal)), `${tableName}.${key} = ${literal} is not used in source`)
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * DOC — stale numbers and paths in the written rules
 * ------------------------------------------------------------------ */

{
  for (const document of ['开发文档/模块结构.md', '开发文档/架构审计.md']) {
    const structure = text(document)
    for (const match of structure.matchAll(/(\d+)\s*个\s*`?client\.js`?/gu)) {
      if (Number(match[1]) !== CLIENT_SUBPACKAGES.length) {
        add('DOC-01', document, lineOf(structure, match.index), `claims ${match[1]} client.js files, actual ${CLIENT_SUBPACKAGES.length}`)
      }
    }
  }

  for (const file of ['开发文档/升级检查表.md', '开发文档/模块结构.md', 'README.md']) {
    const source = text(file)
    const at = source.indexOf('rawlog.js')
    if (at >= 0) add('DOC-01', file, lineOf(source, at), 'rawlog.js was deleted in 1.7.0 and must not be listed as a current file')
  }

  const actualZ = new Set()
  for (const file of clientJs) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/\bzIndex\s*:\s*['"]?(\d+)['"]?|\bz-index\s*:\s*(\d+)/gu)) {
      actualZ.add(match[1] ?? match[2])
    }
  }
  const checklist = text('开发文档/升级检查表.md')
  for (const match of checklist.matchAll(/z-index\s+(\d{3,4})/gu)) {
    if (!actualZ.has(match[1])) {
      add('DOC-01', '开发文档/升级检查表.md', lineOf(checklist, match.index), `z-index ${match[1]} does not appear in any client.js`)
    }
  }

  const readme = text('README.md')
  const insertEntries = (text(ROOT.patch).match(/^-\s+insert:/gmu) ?? []).length
  for (const match of readme.matchAll(/(\d+)\s*条\s*`?insert`?/gu)) {
    if (Number(match[1]) !== insertEntries) {
      add('DOC-01', 'README.md', lineOf(readme, match.index), `claims ${match[1]} insert entries, actual ${insertEntries}`)
    }
  }

  // A stated count of plugins, features or subpackages must follow the contract.
  for (const [unit, expectedCount] of [['插件', SUBPACKAGES.length], ['功能', SUBPACKAGES.length], ['子包', SUBPACKAGES.length]]) {
    const pattern = new RegExp(`(\\d+)\\s*个\\s*${unit}`, 'gu')
    for (const file of ['README.md', '开发文档/模块结构.md', '开发文档/升级检查表.md']) {
      const source = text(file)
      for (const match of source.matchAll(pattern)) {
        if (Number(match[1]) !== expectedCount) {
          add('DOC-01', file, lineOf(source, match.index), `claims ${match[1]} 个${unit}, contract has ${expectedCount}`)
        }
      }
    }
  }

  const expectedCountBlock = countBlock()
  for (const document of DOC_COUNT_FILES) {
    const source = text(document)
    const found = extractCountBlock(source)
    if (!found.ok) {
      add('DOC-01', document, 0, found.message)
    } else if (found.content !== expectedCountBlock) {
      add('DOC-01', document, lineOf(source, found.index),
        'generated suite-counts block is stale; run npm run docs:sync')
    }
  }

  if (CONTRACT_VERSION > 1 && !text('开发文档/CHANGELOG.md').includes(CONTRACT_CHANGELOG_MARKER)) {
    add('DOC-01', '开发文档/CHANGELOG.md', 0, `contract version ${CONTRACT_VERSION} needs a CHANGELOG entry containing ${CONTRACT_CHANGELOG_MARKER}`)
  }
}

/* ------------------------------------------------------------------ *
 * BOUND — layer boundaries and private seams
 * ------------------------------------------------------------------ */

{
  const allowedExternal = new Set(['react'])
  for (const file of clientJs) {
    const source = text(rel(file))
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\(\s*)['"]([^'"]+)['"]/gu)) {
      const spec = match[1]
      if (allowedExternal.has(spec)) continue
      if (/^\.\/|^\.\.\/(?!.*shared)/u.test(spec)) continue
      add('BOUND-01', rel(file), lineOf(source, match.index), `client module imports ${spec}; cross-package and shared imports are forbidden`)
    }
  }

  for (const file of [...pluginJs, ...sharedJs]) {
    const name = rel(file)
    if (PATH_OWNERS.includes(name) || HTTP_OWNERS.includes(name) || name === 'shared/catalog.js') continue
    const source = stripComments(readFileSync(file, 'utf8'))
    for (const match of source.matchAll(/\b(?:DSH_HOME|DSH_INSTALL_DIR|DSH_USER_AGENT_SUFFIX|homedir\s*\()/gu)) {
      add('BOUND-02', name, lineOf(source, match.index), `${match[0]} belongs in shared/compat.js`)
    }
    for (const match of source.matchAll(/\b(?:const|function)\s+(?:sendJson|sendFailure|readJsonBody)\b/gu)) {
      add('BOUND-02', name, lineOf(source, match.index), `${match[1] ?? match[0]} duplicates shared/http.js`)
    }
  }
}

/* ------------------------------------------------------------------ *
 * LIFE — registration ownership and declared dependencies
 * ------------------------------------------------------------------ */

{
  for (const file of pluginJs) {
    const name = rel(file)
    const source = readFileSync(file, 'utf8')
    const code = stripComments(source)
    const generator = /ctx\.slots\.inject\s*\([^,]*,\s*function\s*\*/u.exec(code)
    if (generator !== null) {
      add('LIFE-01', name, lineOf(source, generator.index), 'slots.inject callback must be an arrow function, not a generator')
    }
    if (hostJs.includes(file) && /export\s+function\s+apply/u.test(code)) {
      for (const match of source.matchAll(/^let\s+([A-Za-z_$][\w$]*)\b/gmu)) {
        add('LIFE-01', name, lineOf(source, match.index), `module-level mutable state "${match[1]}" survives plugin unload; keep it inside the apply effect`)
      }
      // A bare `new Map()` / `new Set()` at module scope is a mutable cache
      // that outlives every activation (literal initializers such as lookup
      // tables are read-only by convention and are not reported here).
      for (const match of code.matchAll(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+(?:Map|Set|WeakMap|WeakSet)\s*\(\s*\)/gmu)) {
        add('LIFE-01', name, lineOf(code, match.index), `module-level mutable state "${match[1]}" survives plugin unload; keep it inside the apply effect`)
      }
    }
  }

  for (const entry of SUBPACKAGES) {
    const prefix = join(root, 'plugins', entry.dir) + sep
    const files = hostJs.filter(file => file.startsWith(prefix))
    const code = files.map(file => stripComments(readFileSync(file, 'utf8'))).join('\n')
    const injected = new Set()
    for (const match of code.matchAll(/(?:export\s+const\s+inject\s*=|\.inject\s*\()\s*\[([^\]]*)\]/gu)) {
      for (const token of match[1].match(/['"]([^'"]+)['"]/gu) ?? []) injected.add(token.slice(1, -1))
    }
    const used = new Set()
    for (const match of code.matchAll(/\bctx\.get\(\s*['"]([^'"]+)['"]\s*\)/gu)) used.add(match[1])
    for (const name of used) {
      if (!injected.has(name)) add('LIFE-02', `plugins/${entry.dir}`, 0, `ctx.get('${name}') is not declared in inject (${[...injected].join(',') || 'none'})`)
    }
    for (const file of files) {
      const fileCode = stripComments(readFileSync(file, 'utf8'))
      for (const match of fileCode.matchAll(/\b(?:\w+\.)?ctx\s*\[/gu)) {
        add('LIFE-02', rel(file), lineOf(fileCode, match.index), 'bracket access on ctx bypasses Cordis injection; use ctx.get for optional services')
      }
    }
    if (/registerSecureRoute\s*\(/u.test(code) && !injected.has('webServer')) {
      add('WEB-01', `plugins/${entry.dir}`, 0, 'secure routes require webServer in inject')
    }
    if (/registerTokenRoute\s*\(/u.test(code) && !(injected.has('webServer') && injected.has('credentials'))) {
      add('WEB-01', `plugins/${entry.dir}`, 0, 'token routes require webServer and credentials in inject')
    }
  }

  for (const file of clientJs) {
    const name = rel(file)
    const code = stripComments(readFileSync(file, 'utf8'))
    const injected = new Set()
    for (const match of code.matchAll(/\binject\s*:\s*\[([^\]]*)\]/gu)) {
      for (const token of match[1].match(/['"]([^'"]+)['"]/gu) ?? []) injected.add(token.slice(1, -1))
    }
    for (const match of code.matchAll(/\bctx\.remote\.([A-Za-z0-9_]+)/gu)) {
      if (!injected.has(`remote.${match[1]}`)) add('LIFE-02', name, 0, `remote.${match[1]} is used but not injected`)
    }
  }
}

/* ------------------------------------------------------------------ *
 * WEB — route registration and error redaction
 * ------------------------------------------------------------------ */

{
  for (const file of pluginJs) {
    const name = rel(file)
    const source = readFileSync(file, 'utf8')
    const code = stripComments(source)
    if (code.includes('webServer.register(')) {
      add('WEB-01', name, 0, 'exact routes must register through shared/http.js helpers')
    }
    for (const [index, line] of source.split(/\r?\n/u).entries()) {
      if (/\bsend(?:Json|Failure)\s*\(/u.test(line) && /(?:error\??\.message|String\s*\(\s*error)/u.test(line)) {
        add('WEB-01', name, index + 1, 'route response leaks error.message; use a stable code and publicMessage')
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * DATA / UI — client data flow and presentation rules
 * ------------------------------------------------------------------ */

{
  for (const file of clientJs) {
    const name = rel(file)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/\bsetInterval\s*\(/gu)) {
      add('DATA-01', name, lineOf(source, match.index), 'client polling bypasses durable events and wire.view')
    }
    for (const match of source.matchAll(/\$on\s*\(\s*['"]api-session\/status['"]/gu)) {
      add('DATA-01', name, lineOf(source, match.index), 'client subscribes to api-session/status instead of reading the published view')
    }
    for (const match of source.matchAll(/\bsnapshot\.(?:groups|current)\b/gu)) {
      add('DATA-01', name, lineOf(source, match.index), 'client folds a Host projection; move the fold into wire.view')
    }
    const code = stripComments(source)
    if (/\bdocument\.body\b/u.test(code)) {
      add('UI-01', name, 0, 'client must not write outside its slot; document.body is forbidden')
    }
    for (const match of source.matchAll(/\bzIndex\s*:\s*['"]?(\d+)['"]?/gu)) {
      add('UI-01', name, lineOf(source, match.index), `literal zIndex ${match[1]}; use the overlay slot and host stacking`)
    }
    for (const match of source.matchAll(/\bz-index\s*:\s*['"]?(\d+)['"]?/gu)) {
      add('UI-01', name, lineOf(source, match.index), `literal CSS z-index ${match[1]}; use the overlay slot and host stacking`)
    }
    if (!HEX_ALLOW_FILES.includes(name)) {
      for (const match of source.matchAll(/#[0-9a-fA-F]{3,8}['"]/gu)) {
        add('UI-01', name, lineOf(source, match.index), 'literal colour outside a declared chart palette; use --dsw-alias-* tokens')
      }
    }
    for (const match of source.matchAll(/ctx\.locale\.register\s*\(\s*NS\s*,\s*['"]/gu)) {
      add('UI-02', name, lineOf(source, match.index), 'locale.register uses the per-locale signature; the suite convention is (NS, { zh, en })')
    }
  }
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : []
for (const item of baseline) {
  if (typeof item.reason !== 'string' || item.reason.trim() === '' || !Number.isFinite(Date.parse(item.expires))) {
    add('DOC-01', 'architecture/baseline.json', 0, `waiver for ${item.rule}|${item.file} needs a reason and a valid expires date`)
  }
  if (typeof item.message !== 'string' || item.message.trim() === '') {
    add('DOC-01', 'architecture/baseline.json', 0, `waiver for ${item.rule}|${item.file} needs the exact finding message`)
  }
}
// Waive an exact finding, not every future finding in the same file. Line
// numbers are intentionally excluded so code shifts do not invalidate waivers.
const keyOf = finding => `${finding.rule}|${finding.file}|${finding.message ?? ''}`
const waivedKeys = new Set(baseline.filter(item => !Number.isFinite(Date.parse(item.expires)) || Date.parse(item.expires) > Date.now()).map(keyOf))
const expiredKeys = new Set(baseline.filter(item => Number.isFinite(Date.parse(item.expires)) && Date.parse(item.expires) <= Date.now()).map(keyOf))
for (const finding of findings) {
  finding.waived = !strict && waivedKeys.has(keyOf(finding))
  if (expiredKeys.has(keyOf(finding)) && !strict) finding.message += ' [WAIVER EXPIRED]'
}

if (baselineMode) {
  const known = new Set()
  for (const item of baseline) {
    const key = keyOf(item)
    if (known.has(key)) {
      console.error(`ARCH — duplicate waiver in architecture/baseline.json: ${key}`)
      process.exit(1)
    }
    known.add(key)
  }
  const additions = []
  for (const finding of findings) {
    const key = keyOf(finding)
    if (known.has(key)) continue
    known.add(key)
    const expires = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    additions.push({
      rule: finding.rule,
      file: finding.file,
      message: finding.message,
      reason: BASELINE_REASONS[finding.rule] ?? '待补充理由',
      expires,
    })
  }
  const merged = [...baseline, ...additions].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
  writeFileSync(baselineFile, `${JSON.stringify(merged, null, 2)}\n`)
  console.log(`OK — wrote ${additions.length} new waivers (${merged.length} total) to architecture/baseline.json`)
  process.exit(0)
}

const activeErrors = findings.filter(item => item.severity === 'error' && !item.waived)
const activeWarnings = findings.filter(item => item.severity === 'warn' && !item.waived)
const waived = findings.filter(item => item.waived)

if (jsonMode) {
  console.log(JSON.stringify({
    contractVersion: CONTRACT_VERSION,
    mode: strict ? 'strict' : 'normal',
    subpackages: SUBPACKAGES.length,
    patchRows: patchRows.length,
    counts: { errors: activeErrors.length, warnings: activeWarnings.length, waived: waived.length },
    findings,
  }, null, 2))
} else {
  for (const item of [...activeErrors, ...activeWarnings, ...waived]) {
    const location = item.line > 0 ? `${item.file}:${item.line}` : item.file
    const tag = item.waived ? 'waived ' : ''
    console.log(`${tag}${item.severity.toUpperCase()} ${item.rule} ${location} — ${item.message}`)
  }
  console.log(`ARCH — ${activeErrors.length} errors, ${activeWarnings.length} warnings, ${waived.length} waived (contract v${CONTRACT_VERSION})`)
}

const failed = strict ? findings.length > 0 : activeErrors.length > 0
process.exit(failed ? 1 : 0)
