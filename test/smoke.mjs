/**
 * ZhanJH的插件包 — smoke checks. No dependencies, no runtime mutation.
 * Run: node test/smoke.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const readJson = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
const readText = file => readFileSync(join(root, file), 'utf8')

// Every count and default comes from the contract, never from a copied list.
const { BUNDLE_ROW, FEATURES, PRESETS, SUBPACKAGES } = await import(pathToFileURL(join(root, 'architecture', 'contract.mjs')).href)
const { RECOMMENDED_DSH_VERSION } = await import(pathToFileURL(join(root, 'shared', 'catalog.js')).href)
const flagDefaults = Object.fromEntries(FEATURES.map(feature => [feature.flag, feature.default]))
const featureIdToFlag = Object.fromEntries(FEATURES.map(feature => [feature.id, feature.flag]))

// 1. Root manifest is the single bundle: feature + preset rows, one Host entry, one client.
const manifest = readJson('package.json')
check(manifest.name === '@zhanjhe/dsh-plugins', 'root package name')
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'root bundle patch')
check(manifest.dsh?.client?.platform === 'web', 'root declares the merged web client')
check(manifest.exports?.['./client'] === './client.js', 'root exports the merged client')

// 2. Display metadata.
for (const [locale, title] of [['en', 'ZhanJH plugin suite'], ['zh', 'ZhanJH的插件包']]) {
  const meta = readJson(`locale/${locale}.json`).meta
  check(meta?.title === title, `locale/${locale}.json meta.title`)
  check(typeof meta?.description === 'string' && meta.description.length > 0, `locale/${locale}.json meta.description`)
}
for (const [locale, expected] of [['en', 'docs/DETAIL.md'], ['zh', 'docs/DETAIL.zh.md']]) {
  const meta = readJson(`locale/${locale}.json`).meta
  check(meta?.detail === expected, `locale/${locale}.json meta.detail`)
}
check(existsSync(join(root, 'docs/DETAIL.md')), 'bundle detail document exists')
check(existsSync(join(root, 'docs/DETAIL.zh.md')), 'Chinese bundle detail document exists')
for (const file of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  const lines = readText(file).trim().split(/\r?\n/u)
  check(lines.length === 1 && /^!\[[^\]]+\]\(preview\.svg\)$/u.test(lines[0]),
    `${file} is exactly one feature-image line beside preview.svg`)
}
check(existsSync(join(root, 'docs/preview.svg')), 'detail preview image exists beside the detail documents')
check(existsSync(join(root, 'icon.svg')), 'icon.svg exists')
check(manifest.engines?.dsh === undefined, 'manifest has no hard engines.dsh activation gate')
check(!Object.keys(manifest.peerDependencies ?? {}).some(name => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')),
  'manifest has no DSH peer dependency gate')
const market = readJson('market/index.json')
const marketVersions = (market.plugins ?? [])
  .filter(plugin => plugin?.name === manifest.name)
  .flatMap(plugin => Array.isArray(plugin.versions) ? plugin.versions : [])
check(marketVersions.length > 0 && marketVersions.every(entry =>
  entry.recommendedDsh === RECOMMENDED_DSH_VERSION &&
  (entry.engines?.dsh === undefined || entry.engines.dsh === RECOMMENDED_DSH_VERSION)),
  'every market entry carries the recommended DSH version as advisory metadata')
check((manifest.files ?? []).includes('docs'), 'files[] includes the detail document')

// 3. Patch rows: ids, relative names and feature flags.
const patch = readText('cordis.patch.yml')
const rows = []
for (const block of patch.split(/^    - id: /mu).slice(1)) {
  const id = block.split(/\r?\n/u)[0].trim()
  const name = /^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/mu.exec(block)?.[1]
  rows.push({ id, name, disabled: /^\s+disabled:\s*true\s*$/mu.test(block), block })
}
check(rows.length === 1 + PRESETS.length, `patch rows: got ${rows.length}, expected ${1 + PRESETS.length}`)
check(new Set(rows.map(row => row.id)).size === rows.length, 'patch row ids are unique')
const only = rows.find(row => row.id === BUNDLE_ROW.id)
check(only?.name === BUNDLE_ROW.name, `feature row name is ${BUNDLE_ROW.name}`)
check(existsSync(join(root, BUNDLE_ROW.name)), 'feature row target exists')
// Every feature flag lives in the feature row's config; the contract owns the defaults.
for (const [key, value] of Object.entries(flagDefaults)) {
  check(new RegExp(`^\\s+${key}:\\s*${value}\\s*$`, 'mu').test(only?.block ?? ''), `config flag ${key}=${value}`)
}
for (const preset of PRESETS) {
  const row = rows.find(item => item.id === preset.rowId)
  check(row?.name === preset.rowName, `${preset.rowId} targets ${preset.rowName}`)
  check(new RegExp(`^\\s+id:\\s*${preset.id}\\s*$`, 'mu').test(row?.block ?? ''),
    `${preset.rowId} declares id ${preset.id}`)
  check(row?.block.includes(`name: ${preset.name}`), `${preset.rowId} declares display name ${preset.name}`)
  check(new RegExp(`^\\s+order:\\s*${preset.order}\\s*$`, 'mu').test(row?.block ?? ''),
    `${preset.rowId} declares order ${preset.order}`)
  check(existsSync(join(root, preset.skillFile)), `${preset.rowId} skill file exists`)
  for (const pkg of preset.requiredPackages) {
    check(row?.block.includes(`name: '${pkg}'`), `${preset.rowId} includes ${pkg}`)
  }
  for (const pkg of preset.excludedPackages) {
    check(!row?.block.includes(`name: '${pkg}'`), `${preset.rowId} excludes ${pkg}`)
  }
}

// 4. Feature modules stay in plugins/* as source organization, not npm packages.
const pluginDirs = readdirSync(join(root, 'plugins'), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
check(pluginDirs.length === FEATURES.length, `feature module count: got ${pluginDirs.length}, contract ${FEATURES.length}`)
const mergedClient = readText('client.js')
check(mergedClient.includes("id: '@zhanjhe/dsh-plugins'"), 'merged client factory id')
for (const dir of pluginDirs) {
  check(existsSync(join(root, 'plugins', dir, 'index.js')), `${dir}/index.js exists`)
}
// Root index.js imports every feature module and gates each behind a flag.
const rootIndex = readText('index.js')
check(rootIndex.includes('export function apply(ctx, config'), 'root apply receives config')
check(rootIndex.includes('DEFAULTS'), 'root declares flag defaults')
check((rootIndex.match(/\{ id: '[^']+', flag: /gu) ?? []).length === FEATURES.length, 'root feature table lists one entry per feature')
check(rootIndex.includes("{ id: 'prompt-quickfill'"), 'root feature table carries prompt-quickfill')
check(rootIndex.includes('ctx.plugin(') && rootIndex.includes('ckSuiteLoadErrors'),
  'root mounts sub-plugins and publishes load errors')
const quickfillClient = readText('plugins/prompt-quickfill/client.js')
check(quickfillClient.includes("'conversation.composer.dock'"), 'quickfill registers the composer dock slot')
check(quickfillClient.includes("'shell.overlay'"), 'quickfill registers the overlay slot')
const tokenClient = readText('plugins/token-usage/client.js')
check(/const SHELL_BOTTOM_PRIORITY = [1-9]\d*/u.test(tokenClient)
  && /ctx\.slots\.inject\('shell\.bottom'[\s\S]*?ctx\.slots\.register\(\{[\s\S]*?priority: SHELL_BOTTOM_PRIORITY/u.test(tokenClient),
'token-usage shell.bottom registration uses a non-zero priority to avoid a single-slot clash')
check(mergedClient.includes('const SHELL_BOTTOM_PRIORITY = 100')
  && mergedClient.includes('priority: SHELL_BOTTOM_PRIORITY,'),
'merged root client carries the token-usage shell.bottom priority')

// 5. Control panel wiring.
check(existsSync(join(root, 'shared', 'modules.js')), 'shared/modules.js exists')
const control = readText('plugins/ck-control/index.js')
check(control.includes("path: PATH") && control.includes("'/ck-suite/modules'"), 'control Host API route')
check(control.includes('editor.edit('), 'control Host writes feature flags via configEditor')
check(control.includes('CONFIG_KEY_OF'), 'control Host maps module ids to config keys')
check(/export const inject = \[[^\]]*'configEditor'[^\]]*\]/u.test(control),
  'control Host declares configEditor in its inject list')
check(/export const inject = \[[^\]]*'profileContext'[^\]]*\]/u.test(control),
  'control Host declares profileContext in its inject list')
check(control.includes("'prompt-quickfill': 'promptQuickfill'"), 'control Host maps prompt-quickfill')
check(control.includes("'settings'"), 'control Host injects settings')
check(control.includes('settings.update'), 'control Host writes settings')
const controlClient = readText('plugins/ck-control/client.js')
check(controlClient.includes("title: '插件包选项'"), 'control Client title is 插件包选项')
check(controlClient.includes('ckctl-module-row') && controlClient.includes('ckctl-nested'),
  'control Client uses a multi-level list')
check(!controlClient.includes('aria-expanded'), 'control Client has no collapsible rows')
check(controlClient.includes("'sidebar.panellist'"), 'control Client sidebar slot')
check(controlClient.includes("key: PANEL_KEY"), 'control Client main panel slot')
check(controlClient.includes("fetch(API"), 'control Client calls the Host API')
check(controlClient.includes("'prompt-quickfill': 'promptQuickfill'"), 'control Client maps prompt-quickfill')

// 6. A previously exported plugin stays out of the bundle.
check(!existsSync(join(root, 'plugins', 'plugin-exporter')), 'plugin-exporter removed')
// The custom subagent model override was removed in favor of the official DSH settings page.
check(!existsSync(join(root, 'plugins', 'subagent-model')), 'custom subagent-model feature removed')
check(!/^\s+subagentModel:\s*/mu.test(only?.block ?? ''), 'custom subagent-model flag removed')
// The custom MCP management panel was removed in 0.5.1 in favor of DSH's connector UI.
check(!existsSync(join(root, 'plugins', 'mcp-console')), 'custom mcp-console feature removed')
check(!/^\s+mcpConsole:\s*/mu.test(only?.block ?? ''), 'custom mcpConsole flag removed')
check(!rootIndex.includes('mcpConsole') && !rootIndex.includes('mcp-console'),
  'root feature table has no mcp-console wiring')
check(!control.includes('mcpConsole') && !control.includes("'mcp-console'"),
  'control Host has no mcp-console mapping')
check(!controlClient.includes('mcpConsole') && !controlClient.includes("'mcp-console'"),
  'control Client has no mcp-console mapping')
const removedMcpConsole = /mcp[-_]?console/iu
for (const [label, source] of [
  ['shared catalog', readText('shared/catalog.js')],
  ['shared modules', readText('shared/modules.js')],
  ['client merge script', readText('scripts/merge-clients.mjs')],
  ['merged root client', mergedClient],
  ['package scripts', JSON.stringify(manifest.scripts)],
]) {
  check(!removedMcpConsole.test(source), `${label} has no mcp-console residue`)
}
// 0.5.3 removed the repository MCP pack after moving its servers to official
// Connectors profile rows; keep the removal covered as well.
check(!existsSync(join(root, 'plugins', 'mcp-pack')), 'repository mcp-pack feature removed')
check(!/^\s+mcpPack:\s*/mu.test(only?.block ?? ''), 'mcpPack flag removed')
check(!existsSync(join(root, 'mcp', 'servers.json')), 'repository MCP server catalog removed')
check(!JSON.stringify(manifest.files).includes('"mcp"'), 'package files no longer include the MCP catalog')
const removedMcpPack = /mcp[-_]?pack|mcpPack/iu
for (const [label, source] of [
  ['root entry', rootIndex],
  ['shared catalog', readText('shared/catalog.js')],
  ['shared modules', readText('shared/modules.js')],
  ['merged root client', mergedClient],
  ['package scripts', JSON.stringify(manifest.scripts)],
  ['ck-control Host', control],
  ['ck-control Client', controlClient],
]) {
  check(!removedMcpPack.test(source), `${label} has no mcp-pack residue`)
}

// 6b. Every control-panel module maps to a root config flag.
const { MODULES } = await import(pathToFileURL(join(root, 'shared', 'modules.js')).href)
const configKeys = new Set(Object.keys(flagDefaults))
const idToKey = featureIdToFlag
for (const module of MODULES) {
  check(configKeys.has(idToKey[module.id]), `module ${module.id} maps to a root config flag`)
}
check(MODULES.length === FEATURES.filter(feature => feature.id !== 'ck-control').length,
  `togglable modules: got ${MODULES.length}, contract ${FEATURES.filter(feature => feature.id !== 'ck-control').length}`)

// 6b2. ck-control's Host and Client CONFIG_KEY_OF maps must cover every
// togglable module with the contract's flag. A missing key shows the module as
// disabled and rejects its toggle with 400, so the maps are checked against the
// contract, not against a copied list.
for (const [label, file] of [['Host', 'plugins/ck-control/index.js'], ['Client', 'plugins/ck-control/client.js']]) {
  const source = readText(file)
  const mapBody = /CONFIG_KEY_OF\s*=\s*(?:Object\.freeze\()?\{([\s\S]*?)\}/u.exec(source)?.[1]
  check(mapBody !== undefined, `ck-control ${label} declares CONFIG_KEY_OF`)
  const pairs = new Map([...(mapBody ?? '').matchAll(/'([^']+)'\s*:\s*'([^']+)'/gu)].map(match => [match[1], match[2]]))
  for (const module of MODULES) {
    check(pairs.get(module.id) === featureIdToFlag[module.id],
      `ck-control ${label} maps ${module.id} to ${featureIdToFlag[module.id]} (got ${pairs.get(module.id) ?? 'none'})`)
  }
  check(pairs.size === MODULES.length, `ck-control ${label} has no extra CONFIG_KEY_OF mapping`)
}

// Strip // and /* */ comments without touching string literals, so a mention in a
// comment can never satisfy a source assertion.
const stripComments = source => {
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

// 6a2. The memory editor exposes the approved character/byte budget contract.
const memoryClient = stripComments(controlClient)
for (const key of ['memChars', 'memHalfBudget']) {
  const localized = (memoryClient.match(new RegExp(`\\b${key}:`, 'gu')) ?? []).length
  check(localized === 2, `memory editor localizes ${key} in both languages`)
}
check(memoryClient.includes('instructionBudgetBytes'), 'memory editor uses the reported instruction budget')
check(memoryClient.includes('ckctl-mem-fill-warn'), 'memory editor has the half-quota warning style')

// 6c. Exact routes register through the shared authenticated helper only.
const pluginJs = []
const collectJs = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(entry.name)) continue
    const target = join(dir, entry.name)
    if (entry.isDirectory()) collectJs(target)
    else if (entry.name.endsWith('.js')) pluginJs.push(target)
  }
}
collectJs(join(root, 'plugins'))
for (const file of pluginJs) {
  const code = stripComments(readFileSync(file, 'utf8'))
  check(!code.includes('webServer.register('),
    `${file.replace(root, '.')} does not register exact routes directly`)
  if (/register(?:Secure|Token)Route\s*\(/u.test(code)) {
    check(readFileSync(file, 'utf8').includes("from '../../shared/http.js'"),
      `${file.replace(root, '.')} imports route helpers from shared/http.js`)
  }
}
const httpSource = stripComments(readText('shared/http.js'))
check(httpSource.includes("auth: 'required'"),
  'shared/http.js registers routes with DSH required authentication')
check(!httpSource.includes('connection.requestRejection'),
  'shared/http.js does not use the removed pre-0.3 rejection seam')

// 6d. A Host plugin that declares `kind: 'exact'` must declare webServer in its
//     inject array; route authentication itself is owned by the DSH WebServer.
const exactRoutePlugins = []
for (const dir of pluginDirs) {
  const prefix = join(root, 'plugins', dir) + sep
  const code = pluginJs.filter(file => file.startsWith(prefix))
    .map(file => stripComments(readFileSync(file, 'utf8'))).join('\n')
  if (!/\bkind\s*:\s*['"]exact['"]/u.test(code)) continue
  exactRoutePlugins.push(dir)
  const injected = new Set()
  for (const match of code.matchAll(/(?:export const inject\s*=\s*|\.inject\s*\()\s*\[([^\]]*)\]/gu)) {
    for (const token of match[1].match(/['"]([^'"]+)['"]/gu) ?? []) injected.add(token.slice(1, -1))
  }
  check(injected.has('webServer'),
    `${dir} exact-route inject declares webServer (got ${[...injected].join(',') || 'none'})`)
  if (dir === 'prompt-quickfill') {
    check(code.includes('registerSecureRoute('), 'prompt-quickfill uses the secure route helper')
  }
}
for (const dir of ['opening-injections', 'prompt-quickfill']) {
  check(exactRoutePlugins.includes(dir), `${dir} is covered by the exact-route inject check`)
}

// 6e. The Skills panel lists the global catalog, never a session cwd.
const skillsHost = stripComments(readText('plugins/skills-manager/index.js'))
check(skillsHost.includes('await ctx.skills.list()'), 'skills-manager lists skills without a cwd')
check(!skillsHost.includes('resolveCwd') && !skillsHost.includes('workingDirectory'),
  'skills-manager has no working-directory scope')
const skillsClient = stripComments(readText('plugins/skills-manager/client.js'))
check(!skillsClient.includes('data.cwd') && !/\bcwd\s*:/u.test(skillsClient),
  'skills-manager Client does not render a working directory')
check(skillsClient.includes('describeSkill(') && skillsClient.includes('【([^】]+)】'),
  'skills-manager parses the Chinese group and summary from descriptions')
check(skillsClient.includes('BUILTIN_LABELS'),
  'skills-manager gives installed skills a Chinese label')
for (const key of ['diagnose-windows-sandbox-acl', 'dsh-doc', 'dsh-upgrade-plugin', 'semantic-scholar',
  'office']) {
  check(skillsClient.includes(`'${key}':`), `builtin Chinese label for ${key}`)
}
check(skillsClient.includes('cardGrid') && skillsClient.includes("label('builtinGroup')"),
  'skills-manager renders a card grid and labels built-in skills')
check(skillsClient.includes("label('noDescription')"),
  'skills-manager shows the description fallback on cards')

// 6f. A Client proxy only exposes a remote namespace when it is injected by name.
const clientInjectUnion = new Set()
for (const file of pluginJs.filter(item => item.endsWith('client.js'))) {
  const code = stripComments(readFileSync(file, 'utf8'))
  const injected = new Set()
  for (const match of code.matchAll(/inject\s*:\s*\[([^\]]*)\]/gu)) {
    for (const token of match[1].match(/['"]([^'"]+)['"]/gu) ?? []) injected.add(token.slice(1, -1))
  }
  for (const name of injected) clientInjectUnion.add(name)
  const used = new Set([...code.matchAll(/\bctx\.remote\.([A-Za-z0-9_]+)/gu)].map(match => match[1]))
  for (const name of used) {
    check(injected.has(`remote.${name}`),
      `${file.replace(root, '.')} injects remote.${name} for ctx.remote.${name}`)
  }
}
const rootClientCode = stripComments(readText('client.js'))
const rootInjectMatch = [...rootClientCode.matchAll(/inject\s*:\s*\[([^\]]*)\]/gu)].at(-1)
check(Boolean(rootInjectMatch), 'merged root client declares inject')
if (rootInjectMatch) {
  const rootInject = new Set([...rootInjectMatch[1].matchAll(/['"]([^'"]+)['"]/gu)].map(match => match[1]))
  for (const name of clientInjectUnion) {
    check(rootInject.has(name), `merged root client injects ${name}`)
  }
  for (const name of rootInject) {
    check(clientInjectUnion.has(name), `merged root client has no unexpected inject ${name}`)
  }
}
for (const dir of ['skills-manager', 'opening-injections']) {
  const code = stripComments(readText(`plugins/${dir}/client.js`))
  check(code.includes('remote.desktopFiles.open'), `${dir} opens Host paths through desktopFiles/open`)
  check(code.includes('result.ok !== true'), `${dir} checks the desktopFiles RemoteResult`)
  check(!code.includes('remote.session.openWorkspacePath'), `${dir} does not use the removed session open interface`)
}

// 6g. Brand primary is near-white in the dark theme: never pair it with white text.
for (const file of pluginJs.filter(item => item.endsWith('client.js'))) {
  const code = stripComments(readFileSync(file, 'utf8'))
  check(!/color\s*:\s*['"]#fff(?:f)?['"]/iu.test(code),
    `${file.replace(root, '.')} has no white text on the brand button`)
}
for (const dir of ['skills-manager']) {
  const code = stripComments(readText(`plugins/${dir}/client.js`))
  check(code.includes("minHeight: '18px'"),
    `${dir} keeps the status line height stable`)
  // The main slot is a fixed-height flex column with hidden overflow. A panel
  // root that only sets minHeight grows past the viewport and gets clipped, so
  // the root itself must be the scroll container for a long server/skill list.
  const styleObject = /const S = \{[\s\S]*?\n    \}/u.exec(code)?.[0] ?? ''
  const panelRoot = /\b(?:page|root)\s*:\s*\{([\s\S]*?)\n\s*\}/u.exec(styleObject)?.[1] ?? ''
  check(/height\s*:\s*['"]100%['"]/u.test(panelRoot), `${dir} panel root fills the main slot`)
  check(/\bminHeight\s*:\s*0\b/u.test(panelRoot), `${dir} panel root can shrink`)
  check(/boxSizing\s*:\s*['"]border-box['"]/u.test(panelRoot), `${dir} panel root counts padding in its height`)
  check(/overflowX\s*:\s*['"]hidden['"]/u.test(panelRoot), `${dir} panel root avoids a horizontal scrollbar`)
  check(/overflowY\s*:\s*['"]auto['"]/u.test(panelRoot), `${dir} panel root scrolls a long list`)
}

// 7. Syntax check every JS file.
const jsFiles = []
const walk = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // vendor/ holds the ignored official DSH checkout used for compatibility
    // review, not bundle source; syntax-checking it would make counts drift.
    if (['node_modules', '.git', 'vendor'].includes(entry.name)) continue
    const target = join(dir, entry.name)
    if (entry.isDirectory()) walk(target)
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) jsFiles.push(target)
  }
}
walk(root)
for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  check(result.status === 0, `syntax: ${file.replace(root, '.')}${result.stderr ? ` — ${result.stderr.trim()}` : ''}`)
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`OK — ${rows.length} rows, ${pluginDirs.length} subpackages, ${jsFiles.length} JS files checked`)
