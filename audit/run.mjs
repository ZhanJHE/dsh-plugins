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
  CONTRACT_VERSION, ENTRY_IDS, HEX_ALLOW_FILES, HTTP_OWNERS, HUMAN_ONLY_CATALOG_TABLES,
  PATH_OWNERS, ROOT, RULE_SEVERITY, SUBPACKAGES, TOGGLABLE_IDS, packageNameOf,
} from '../architecture/contract.mjs'
import {
  EVENT_TYPES, SESSION_FIELDS, SERVICE_METHODS, SLOTS, TOUCHPOINTS,
} from '../shared/catalog.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const strict = args.has('--strict')
const jsonMode = args.has('--json')
const baselineMode = args.has('--baseline')
const baselineFile = join(root, 'architecture', 'baseline.json')
const findings = []

const rel = path => relative(root, path).split(sep).join('/')
const text = file => readFileSync(join(root, file), 'utf8')
const maybeText = file => existsSync(join(root, file)) ? text(file) : ''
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
      if (['node_modules', '.git', '.tmp', '备份'].includes(entry.name)) continue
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
      disabled: /^\s+disabled:\s*true\s*$/mu.test(block),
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
  if (manifest.dsh?.client !== undefined) add('STRUCT-01', 'package.json', 0, 'root container must not declare dsh.client')
  if (manifest.dsh?.bundle?.patch !== ROOT.patch) add('STRUCT-01', 'package.json', 0, `dsh.bundle.patch must be ${ROOT.patch}`)
  const requiredFiles = ['package.json', ROOT.patch.slice(2), 'index.js', 'locale/*.json', 'icon.svg', 'README.md', 'plugins', 'shared', 'test', '开发文档']
  for (const entry of requiredFiles) {
    if (!manifest.files?.includes(entry)) add('STRUCT-01', 'package.json', 0, `files[] missing ${entry}`)
  }
  if (!existsSync(join(root, ROOT.patch))) add('STRUCT-01', ROOT.patch.slice(2), 0, 'patch file is missing')
}

{
  const expected = SUBPACKAGES.map(item => item.dir).sort()
  for (const dir of expected) {
    if (!pluginDirs.includes(dir)) add('STRUCT-02', 'plugins', 0, `contract subpackage ${dir} has no directory`)
  }
  for (const dir of pluginDirs) {
    if (!expected.includes(dir)) add('STRUCT-02', `plugins/${dir}`, 0, 'directory is not registered in architecture/contract.mjs')
  }
  for (const entry of SUBPACKAGES) {
    const manifestPath = `plugins/${entry.dir}/package.json`
    if (!existsSync(join(root, manifestPath))) {
      add('STRUCT-02', manifestPath, 0, 'package.json is missing')
      continue
    }
    const pkg = json(manifestPath)
    if (pkg.name !== packageNameOf(entry.dir)) add('STRUCT-02', manifestPath, 0, `name is ${pkg.name}, expected ${packageNameOf(entry.dir)}`)
    if (pkg.dsh?.bundle !== undefined) add('STRUCT-02', manifestPath, 0, 'subpackage must not declare dsh.bundle.patch')
    const hasClient = pkg.dsh?.client !== undefined
    const clientPath = `plugins/${entry.dir}/client.js`
    const clientExists = existsSync(join(root, clientPath))
    if (hasClient !== clientExists) add('STRUCT-02', manifestPath, 0, `dsh.client declaration and client.js disagree (declared=${hasClient}, file=${clientExists})`)
    if (hasClient && !pkg.exports?.['./client']) add('STRUCT-02', manifestPath, 0, `exports["./client"] is missing`)
    if (hasClient && clientExists) {
      const source = text(clientPath)
      const match = /\bid\s*:\s*['"]([^'"]+)['"]/u.exec(source)
      if (match?.[1] !== pkg.name) add('STRUCT-02', clientPath, lineOf(source, match?.index ?? -1), `client id ${match?.[1] ?? 'missing'} does not equal ${pkg.name}`)
    }
  }
  const declaredClients = SUBPACKAGES.filter(entry => entry.client).map(entry => entry.dir).sort()
  for (const dir of declaredClients) {
    if (!CLIENT_SUBPACKAGES.includes(dir)) add('STRUCT-02', 'architecture/contract.mjs', 0, `client flag for ${dir} disagrees with CLIENT_SUBPACKAGES`)
  }
}

{
  const ids = patchRows.map(row => row.id).sort()
  const expected = [...ENTRY_IDS].sort()
  for (const id of expected) {
    if (!ids.includes(id)) add('STRUCT-03', ROOT.patch.slice(2), 0, `missing patch row ${id}`)
  }
  for (const id of ids) {
    if (!expected.includes(id)) add('STRUCT-03', ROOT.patch.slice(2), 0, `patch row ${id} is not in the contract`)
  }
  for (const row of patchRows) {
    const entry = SUBPACKAGES.find(item => item.id === row.id)
    if (entry === undefined) continue
    if (row.disabled !== entry.disabled) add('STRUCT-03', ROOT.patch.slice(2), 0, `patch row ${row.id} disabled=${row.disabled}, expected ${entry.disabled}`)
    if (!row.name?.endsWith('/index.js')) add('STRUCT-03', ROOT.patch.slice(2), 0, `patch row ${row.id} name must end with /index.js (got ${row.name ?? 'missing'})`)
    const target = row.name?.replace(/^\.\//u, '')
    if (!target || !existsSync(join(root, target))) add('STRUCT-03', ROOT.patch.slice(2), 0, `patch row ${row.id} target ${target ?? 'missing'} does not exist`)
  }
  const ollama = patchRows.find(row => row.id === 'llm-ollama-local')
  if (!ollama?.block.includes('provider: ollama-local') || !ollama?.block.includes('qwen3.5-local:4b')) {
    add('STRUCT-03', ROOT.patch.slice(2), 0, 'ollama provider config was not preserved')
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

  const { MODULES } = await import(new URL('../shared/modules.js', import.meta.url).href)
  const moduleIds = MODULES.map(item => item.id).sort()
  const expected = [...TOGGLABLE_IDS].sort()
  if (JSON.stringify(moduleIds) !== JSON.stringify(expected)) {
    add('SYNC-01', 'shared/modules.js', 0, `MODULES ids differ from togglable contract ids (${moduleIds.join(',')})`)
  }
  for (const option of MODULES.flatMap(item => item.options ?? [])) {
    if (typeof option.key !== 'string' || typeof option.namespace !== 'string') {
      add('SYNC-01', 'shared/modules.js', 0, 'an option is missing key or namespace')
    }
  }

  const readme = text('README.md')
  for (const entry of SUBPACKAGES) {
    if (!readme.includes(`plugins/${entry.dir}`)) add('SYNC-01', 'README.md', 0, `README table is missing plugins/${entry.dir}`)
    if (!readme.includes(`\`${entry.id}\``)) add('SYNC-01', 'README.md', 0, `README table is missing row id ${entry.id}`)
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
  for (const match of baselineDoc.matchAll(/(\d+)\s+rows,\s*(\d+)\s+subpackages/gu)) {
    if (Number(match[1]) !== patchRows.length || Number(match[2]) !== pluginDirs.length) {
      add('SYNC-01', '开发文档/测试基线.md', lineOf(baselineDoc, match.index), `recorded counts ${match[1]}/${match[2]} differ from ${patchRows.length}/${pluginDirs.length}`)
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
  const structure = text('开发文档/模块结构.md')
  for (const match of structure.matchAll(/(\d+)\s*个\s*`?client\.js`?/gu)) {
    if (Number(match[1]) !== CLIENT_SUBPACKAGES.length) {
      add('DOC-01', '开发文档/模块结构.md', lineOf(structure, match.index), `claims ${match[1]} client.js files, actual ${CLIENT_SUBPACKAGES.length}`)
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
  for (const match of readme.matchAll(/(\d+)\s*条\s*insert/gu)) {
    if (Number(match[1]) !== patchRows.length) {
      add('DOC-01', 'README.md', lineOf(readme, match.index), `claims ${match[1]} insert rows, actual ${patchRows.length}`)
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
    if (/registerSecureRoute\s*\(/u.test(code) && !(injected.has('webServer') && injected.has('connection'))) {
      add('WEB-01', `plugins/${entry.dir}`, 0, 'secure routes require webServer and connection in inject')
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
