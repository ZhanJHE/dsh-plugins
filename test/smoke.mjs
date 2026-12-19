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
const { PRESETS, SUBPACKAGES, TOGGLABLE_IDS, packageNameOf } = await import(pathToFileURL(join(root, 'architecture', 'contract.mjs')).href)

// 1. Root manifest is the bundle: one patch declaring the independent rows;
// each nested package carries its own Host/client/display metadata.
const manifest = readJson('package.json')
check(manifest.name === '@zhanjhe/dsh-plugins', 'root package name')
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'root bundle patch')
check(manifest.dsh?.client === undefined, 'root bundle no longer declares a merged web client')
check(manifest.exports?.['./client'] === undefined, 'root bundle no longer exports a merged client')
check(!existsSync(join(root, 'client.js')), 'retired root client.js is absent')
check(!existsSync(join(root, 'index.js')), 'retired root index.js is absent')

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
  typeof entry.version === 'string' &&
  typeof entry.source?.commit === 'string' && /^[0-9a-f]{40}$/u.test(entry.source.commit) &&
  (entry.recommendedDsh === undefined || typeof entry.recommendedDsh === 'string') &&
  (entry.engines?.dsh === undefined || typeof entry.engines.dsh === 'string')),
  'market entries carry published version, full source commit and advisory DSH metadata')
check((manifest.files ?? []).includes('docs'), 'files[] includes the detail document')

// 3. Patch rows: ids, nested package names and one row per feature/preset.
const patch = readText('cordis.patch.yml')
const rows = []
for (const block of patch.split(/^    - id: /mu).slice(1)) {
  const id = block.split(/\r?\n/u)[0].trim()
  const name = /^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/mu.exec(block)?.[1]
  rows.push({ id, name, disabled: /^ {6}disabled:\s*true\s*$/mu.test(block), block })
}
check(rows.length === SUBPACKAGES.length + PRESETS.length,
  `patch rows: got ${rows.length}, expected ${SUBPACKAGES.length + PRESETS.length}`)
check(new Set(rows.map(row => row.id)).size === rows.length, 'patch row ids are unique')
for (const entry of SUBPACKAGES) {
  const row = rows.find(item => item.id === entry.rowId)
  const expectedName = `./plugins/${entry.dir}/index.js`
  check(row?.name === expectedName, `${entry.rowId} targets ${expectedName}`)
  check(row?.disabled === false, `${entry.rowId} is enabled by default in the bundle patch`)
  check(row !== undefined && existsSync(join(root, 'plugins', entry.dir, 'index.js')),
    `${entry.rowId} target exists`)
  check(!/^\s+config:\s*$/mu.test(row?.block ?? ''), `${entry.rowId} carries no legacy feature flags`)
}
for (const preset of PRESETS) {
  const row = rows.find(item => item.id === preset.rowId)
  check(row?.name === preset.rowName, `${preset.rowId} targets ${preset.rowName}`)
  check(new RegExp(`^\\s+id:\\s*${preset.id}\\s*$`, 'mu').test(row?.block ?? ''),
    `${preset.rowId} declares id ${preset.id}`)
  check(row?.block.includes(`name: ${preset.name}`), `${preset.rowId} declares display name ${preset.name}`)
  check(new RegExp(`^\\s+order:\\s*${preset.order}\\s*$`, 'mu').test(row?.block ?? ''),
    `${preset.rowId} declares order ${preset.order}`)
  check((preset.skillFile === undefined) === (preset.skillName === undefined),
    `${preset.rowId} declares skillName and skillFile together`)
  if (preset.skillFile !== undefined) {
    check(existsSync(join(root, preset.skillFile)), `${preset.rowId} skill file exists`)
  }
  if (preset.referencesDir !== undefined) {
    check(existsSync(join(root, preset.referencesDir)), `${preset.rowId} reference directory exists`)
  }
  for (const pkg of preset.requiredPackages) {
    check(row?.block.includes(`name: '${pkg}'`), `${preset.rowId} includes ${pkg}`)
  }
  for (const pkg of preset.excludedPackages) {
    check(!row?.block.includes(`name: '${pkg}'`), `${preset.rowId} excludes ${pkg}`)
  }
}

// 4. Feature subpackages are nested packages with their own manifests.
const pluginDirs = readdirSync(join(root, 'plugins'), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
check(pluginDirs.length === SUBPACKAGES.length, `feature module count: got ${pluginDirs.length}, contract ${SUBPACKAGES.length}`)
for (const dir of pluginDirs) {
  check(existsSync(join(root, 'plugins', dir, 'index.js')), `${dir}/index.js exists`)
  const pkg = readJson(`plugins/${dir}/package.json`)
  check(pkg.name === packageNameOf(dir), `${dir} package name matches its client id`)
  check(pkg.dsh?.bundle === undefined, `${dir} is a component, not a nested bundle`)
}
const quickfillClient = readText('plugins/prompt-quickfill/client.js')
check(quickfillClient.includes("'conversation.composer.dock'"), 'quickfill registers the composer dock slot')
check(quickfillClient.includes("'shell.overlay'"), 'quickfill registers the overlay slot')
const tokenClient = readText('plugins/token-usage/client.js')
check(/const SHELL_BOTTOM_PRIORITY = [1-9]\d*/u.test(tokenClient)
  && /ctx\.slots\.inject\('shell\.bottom'[\s\S]*?ctx\.slots\.register\(\{[\s\S]*?priority: SHELL_BOTTOM_PRIORITY/u.test(tokenClient),
'token-usage shell.bottom registration uses a non-zero priority to avoid a single-slot clash')

// 5. Control panel wiring.
check(existsSync(join(root, 'shared', 'modules.js')), 'shared/modules.js exists')
const control = readText('plugins/ck-control/index.js')
check(control.includes("path: PATH") && control.includes("'/ck-suite/modules'"), 'control Host API route')
check(control.includes('ctx.pluginManager.listPlugins('), 'control Host reads actual Loader rows')
check(control.includes('ctx.pluginManager.setPluginEnabled('), 'control Host toggles Loader rows through pluginManager')
check(!control.includes('CONFIG_KEY_OF') && !control.includes('ckSuiteLoadErrors'),
  'control Host no longer reads removed config flags or the root load-error context')
check(/export const inject = \[[^\]]*'configEditor'[^\]]*\]/u.test(control),
  'control Host declares configEditor in its inject list')
check(/export const inject = \[[^\]]*'profileContext'[^\]]*\]/u.test(control),
  'control Host declares profileContext in its inject list')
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
check(!controlClient.includes('CONFIG_KEY_OF') && !controlClient.includes('__CK_SET_FLAGS__'),
  'control Client no longer writes removed root config flags')

// 6. A previously exported plugin stays out of the bundle.
check(!existsSync(join(root, 'plugins', 'plugin-exporter')), 'plugin-exporter removed')
// The custom subagent model override was removed in favor of the official DSH settings page.
check(!existsSync(join(root, 'plugins', 'subagent-model')), 'custom subagent-model feature removed')
check(!/^\s+subagentModel:\s*/mu.test(patch), 'custom subagent-model flag removed')
// The custom MCP management panel was removed in 0.5.1 in favor of DSH's connector UI.
check(!existsSync(join(root, 'plugins', 'mcp-console')), 'custom mcp-console feature removed')
check(!/^\s+mcpConsole:\s*/mu.test(patch), 'custom mcpConsole flag removed')
check(!control.includes('mcpConsole') && !control.includes("'mcp-console'"),
  'control Host has no mcp-console mapping')
check(!controlClient.includes('mcpConsole') && !controlClient.includes("'mcp-console'"),
  'control Client has no mcp-console mapping')
const removedMcpConsole = /mcp[-_]?console/iu
for (const [label, source] of [
  ['shared catalog', readText('shared/catalog.js')],
  ['shared modules', readText('shared/modules.js')],
  ['package scripts', JSON.stringify(manifest.scripts)],
]) {
  check(!removedMcpConsole.test(source), `${label} has no mcp-console residue`)
}
// 0.5.3 removed the repository MCP pack after moving its servers to official
// Connectors profile rows; keep the removal covered as well.
check(!existsSync(join(root, 'plugins', 'mcp-pack')), 'repository mcp-pack feature removed')
check(!/^\s+mcpPack:\s*/mu.test(patch), 'mcpPack flag removed')
check(!existsSync(join(root, 'mcp', 'servers.json')), 'repository MCP server catalog removed')
check(!JSON.stringify(manifest.files).includes('"mcp"'), 'package files no longer include the MCP catalog')
const removedMcpPack = /mcp[-_]?pack|mcpPack/iu
for (const [label, source] of [
  ['shared catalog', readText('shared/catalog.js')],
  ['shared modules', readText('shared/modules.js')],
  ['package scripts', JSON.stringify(manifest.scripts)],
  ['ck-control Host', control],
  ['ck-control Client', controlClient],
]) {
  check(!removedMcpPack.test(source), `${label} has no mcp-pack residue`)
}

// 6b. The control panel lists exactly the ten togglable Loader rows.
const { MODULES } = await import(pathToFileURL(join(root, 'shared', 'modules.js')).href)
for (const module of MODULES) {
  check(TOGGLABLE_IDS.includes(module.id), `module ${module.id} maps to an independently togglable Loader row`)
}
check(MODULES.length === TOGGLABLE_IDS.length,
  `togglable modules: got ${MODULES.length}, contract ${TOGGLABLE_IDS.length}`)
check(JSON.stringify(MODULES.map(module => module.id).sort()) === JSON.stringify([...TOGGLABLE_IDS].sort()),
  'control panel module ids equal the togglable contract rows')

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
check(memoryClient.includes('sectionBytes') && memoryClient.includes('maxSectionBytes'),
  'memory editor uses the reported prompt-section byte budget')
check(!memoryClient.includes('instructionBudgetBytes'), 'memory editor no longer reads the removed AGENTS instruction budget')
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

// 6e. The Skills panel can list the global catalog or the current workspace,
// and edits expose the two independent invocation switches.
const skillsHost = stripComments(readText('plugins/skills-manager/index.js'))
check(skillsHost.includes('return ctx.skills.list()'), 'skills-manager still supports the global catalog')
check(skillsHost.includes('ctx.skills.list({ cwd: view.cwd })'), 'skills-manager lists workspace skills with a cwd')
const skillsClient = stripComments(readText('plugins/skills-manager/client.js'))
check(skillsClient.includes('scopeWorkspace') && skillsClient.includes('workspacePath'),
  'skills-manager Client renders a workspace scope')
check(skillsClient.includes('modelInvocable') && skillsClient.includes('userInvocable')
  && skillsClient.includes("action: 'setInvocation'"),
'skills-manager Client exposes two invocation switches through setInvocation')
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
for (const file of pluginJs.filter(item => item.endsWith('client.js'))) {
  const code = stripComments(readFileSync(file, 'utf8'))
  const injected = new Set()
  for (const match of code.matchAll(/inject\s*:\s*\[([^\]]*)\]/gu)) {
    for (const token of match[1].match(/['"]([^'"]+)['"]/gu) ?? []) injected.add(token.slice(1, -1))
  }
  const used = new Set([...code.matchAll(/\bctx\.remote\.([A-Za-z0-9_]+)/gu)].map(match => match[1]))
  for (const name of used) {
    check(injected.has(`remote.${name}`),
      `${file.replace(root, '.')} injects remote.${name} for ctx.remote.${name}`)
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
