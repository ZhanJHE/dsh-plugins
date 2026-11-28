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

// 1. Root manifest is a bundle container, not a plugin row or client module.
const manifest = readJson('package.json')
check(manifest.name === '@local/ck-plugin-suite', 'root package name')
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'root bundle patch')
check(manifest.dsh?.client === undefined, 'root must not declare dsh.client')

// 2. Display metadata.
for (const [locale, title] of [['en', 'ZhanJH plugin suite'], ['zh', 'ZhanJH的插件包']]) {
  const meta = readJson(`locale/${locale}.json`).meta
  check(meta?.title === title, `locale/${locale}.json meta.title`)
  check(typeof meta?.description === 'string' && meta.description.length > 0, `locale/${locale}.json meta.description`)
}
for (const locale of ['en', 'zh']) {
  const meta = readJson(`locale/${locale}.json`).meta
  check(meta?.detail === 'docs/DETAIL.md', `locale/${locale}.json meta.detail`)
}
check(existsSync(join(root, 'docs/DETAIL.md')), 'bundle detail document exists')
check(existsSync(join(root, 'icon.svg')), 'icon.svg exists')
check(typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.startsWith('>='), 'engines.dsh declares a compatible range')
check((manifest.files ?? []).includes('docs'), 'files[] includes the detail document')

// 3. Patch rows: ids, relative names, disabled set, ollama config.
const patch = readText('cordis.patch.yml')
const rows = []
for (const block of patch.split(/^    - id: /mu).slice(1)) {
  const id = block.split(/\r?\n/u)[0].trim()
  const name = /^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/mu.exec(block)?.[1]
  rows.push({ id, name, disabled: /^\s+disabled:\s*true\s*$/mu.test(block), block })
}
const expected = [
  ['turn-chime', false],
  ['prompt-enhancer', false],
  ['svg-figure', true],
  ['token-usage', false],
  ['skills-manager', false],
  ['mcp-console', false],
  ['ps-inventory', false],
  ['opening-injections', false],
  ['model-selector-bigger', false],
  ['model-atlas', false],
  ['session-subagent-models-host', false],
  ['reasoning-effort', true],
  ['llm-ollama-local', true],
  ['local-cli-bridge', true],
  ['ck-control', false],
]
check(rows.length === expected.length, `patch row count: got ${rows.length}, expected ${expected.length}`)
for (const [id, disabled] of expected) {
  const row = rows.find(item => item.id === id)
  check(row !== undefined, `patch row ${id}`)
  if (row !== undefined) {
    check(row.disabled === disabled, `patch row ${id} disabled=${disabled}`)
    check(row.name?.startsWith('./plugins/'), `patch row ${id} uses a relative name`)
    check(existsSync(join(root, row.name)), `patch row ${id} target directory exists`)
  }
}
const ollama = rows.find(item => item.id === 'llm-ollama-local')
check(ollama?.block.includes('provider: ollama-local'), 'ollama config: provider')
check(ollama?.block.includes('qwen3.5-local:4b'), 'ollama config: models')

// 4. Subpackages: names, client ids, locale and icon exports.
const pluginDirs = readdirSync(join(root, 'plugins'), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
check(pluginDirs.length === 15, `subpackage count: got ${pluginDirs.length}`)
let clientCount = 0
for (const dir of pluginDirs) {
  const base = join(root, 'plugins', dir)
  check(existsSync(join(base, 'package.json')), `${dir}/package.json`)
  const pkg = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8'))
  check(typeof pkg.name === 'string' && pkg.name.startsWith('@local/'), `${dir} package name`)
  check(pkg.dsh?.bundle === undefined, `${dir} must not declare dsh.bundle.patch`)
  const hasClient = pkg.dsh?.client !== undefined
  const clientFile = join(base, 'client.js')
  if (hasClient) {
    clientCount++
    check(existsSync(clientFile), `${dir} client.js exists`)
    const source = readFileSync(clientFile, 'utf8')
    check(source.includes(`id: '${pkg.name}'`) || source.includes(`id: "${pkg.name}"`),
      `${dir} client module id equals package name`)
  }
}
check(clientCount === 13, `client subpackages: got ${clientCount}, expected 13`)

// 5. Control panel wiring.
check(existsSync(join(root, 'shared', 'modules.js')), 'shared/modules.js exists')
const control = readText('plugins/ck-control/index.js')
check(control.includes("path: PATH") && control.includes("'/ck-suite/modules'"), 'control Host API route')
check(control.includes('setPluginEnabled'), 'control Host calls plugin manager')
check(control.includes("'settings'"), 'control Host injects settings')
check(control.includes('settings.update'), 'control Host writes settings')
const controlClient = readText('plugins/ck-control/client.js')
check(controlClient.includes('ckctl-section'), 'control Client uses per-subpackage sections')
check(controlClient.includes("'sidebar.panellist'"), 'control Client sidebar slot')
check(controlClient.includes("key: PANEL_KEY"), 'control Client main panel slot')
check(controlClient.includes("fetch(API"), 'control Client calls the Host API')

// 6. session-subagent-models: storageDomain policy + one-time legacy sidecar import.
const policy = readText('plugins/session-subagent-models/index.js')
check(!policy.includes('session.append('), 'session-subagent-models no longer appends session events')
check(policy.includes('ctx.storageDomain.open(POLICY_SPEC)'), 'session-subagent-models opens the policy storageDomain')
check(policy.includes('const POLICY_SPEC') && policy.includes('tables:') && policy.includes("TABLE_NAME = 'policies'"),
  'session-subagent-models declares POLICY_SPEC with the policies table')
check(policy.includes("import { dshHome, importLegacySidecar } from '../../shared/compat.js'"),
  'session-subagent-models imports importLegacySidecar from shared/compat.js')
check(policy.includes('await importLegacySidecar({'), 'session-subagent-models runs the one-time sidecar import')
check(policy.includes("'dsh-subagent-models-policies.json'"), 'legacy sidecar path is kept for migration')
check(!existsSync(join(root, 'plugins', 'plugin-exporter')), 'plugin-exporter removed')

// 6b. The control panel list and the patch rows must name the same togglable modules.
const { MODULES, entryIdOf } = await import(pathToFileURL(join(root, 'shared', 'modules.js')).href)
const moduleIds = MODULES.map(module => module.id).sort()
const patchIds = rows.map(row => row.id).filter(id => id !== 'ck-control').sort()
check(JSON.stringify(moduleIds) === JSON.stringify(patchIds), 'modules.js ids match patch rows')
check(entryIdOf('turn-chime') === 'include:turn-chime', 'entryIdOf uses the include prefix')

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

// 6c. Exact routes register through the shared authenticated helper only.
const pluginJs = []
const collectJs = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '备份'].includes(entry.name)) continue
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
check(readText('shared/http.js').includes('connection.requestRejection'),
  'shared/http.js owns connection authentication')

// 6d. A Host plugin that declares `kind: 'exact'` must declare the auth inputs in
//     its inject array: 'connection', or 'webServer' + 'credentials' for token routes.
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
  check(injected.has('connection') || (injected.has('webServer') && injected.has('credentials')),
    `${dir} exact-route inject declares connection or webServer+credentials (got ${[...injected].join(',') || 'none'})`)
  if (dir === 'local-cli-bridge') {
    check(code.includes('registerTokenRoute('), 'local-cli-bridge uses the token route helper')
  }
}
for (const dir of ['local-cli-bridge', 'opening-injections', 'prompt-enhancer', 'reasoning-effort']) {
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
for (const key of ['diagnose-windows-sandbox-acl', 'dsh-doc', 'semantic-scholar',
  'office', 'office-docx', 'office-pptx', 'office-xlsx']) {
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

// 6g. Brand primary is near-white in the dark theme: never pair it with white text.
for (const file of pluginJs.filter(item => item.endsWith('client.js'))) {
  const code = stripComments(readFileSync(file, 'utf8'))
  check(!/color\s*:\s*['"]#fff(?:f)?['"]/iu.test(code),
    `${file.replace(root, '.')} has no white text on the brand button`)
}
for (const dir of ['mcp-console', 'skills-manager']) {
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
    if (['node_modules', '.git', '备份'].includes(entry.name)) continue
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
