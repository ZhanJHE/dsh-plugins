/**
 * Writer preset structure, standard-mode inheritance and entry-skill checks.
 * Zero dependencies. Run: node test/writer-preset.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRESETS } from '../architecture/contract.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const read = file => readFileSync(join(root, file), 'utf8')
const preset = PRESETS.find(item => item.id === 'writer')
check(preset !== undefined, 'contract declares the writer preset')
if (preset === undefined) {
  console.error(failures.join('\n'))
  process.exit(1)
}

const manifest = JSON.parse(read('package.json'))
check(manifest.files?.includes('presets'), 'package files include presets')
check(manifest.exports?.['./package.json'] === './package.json', 'package exports package.json for skill path resolution')
check(preset.inherits === 'standard', 'writer declares inheritance from standard')
check(preset.excludedPackages?.length === 0, 'writer excludes no standard plugin')

const patch = read('cordis.patch.yml')
const rowMarker = '    - id: preset-writer'
const rowStart = patch.indexOf(rowMarker)
check(rowStart >= 0, 'patch has the preset-writer row')
const block = rowStart < 0 ? '' : patch.slice(rowStart).split(/\r?\n    - id: /u)[0]
const pluginsStart = block.indexOf('        plugins:')
const pluginsText = pluginsStart < 0 ? '' : block.slice(pluginsStart)

const pluginIds = [...pluginsText.matchAll(/^\s+- id: (\S+)\s*$/gmu)].map(match => match[1])
check(JSON.stringify(pluginIds) === JSON.stringify(preset.inheritedPluginIds),
  `writer declares exactly the standard plugin ids in order (got ${pluginIds.length}: ${pluginIds.join(', ')})`)
check(pluginIds.length === 33, 'writer carries all 33 standard plugin entries')
check(pluginIds.includes('tool-result-pruner') && pluginIds.includes('workflow-ptc')
  && pluginIds.includes('tool-schedule') && pluginIds.includes('plan-mode')
  && pluginIds.includes('tool-goal') && pluginIds.includes('tool-plugin-manager')
  && pluginIds.includes('tool-plugin-market') && pluginIds.includes('tool-cordis'),
'writer keeps standard goal, schedule, plan mode, workflow, pruner, plugin and Cordis plugins')

const packageNames = [...pluginsText.matchAll(/^\s+name: '([^']+)'\s*$/gmu)].map(match => match[1])
check(JSON.stringify(packageNames) === JSON.stringify(preset.requiredPackages),
  'writer plugin package names and order match the contract')
for (const name of new Set(preset.requiredPackages)) {
  check(new RegExp(`^\\s+name: '${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}'\\s*$`, 'mu').test(pluginsText),
    `writer includes standard package ${name}`)
}

const childBlocks = new Map()
for (const part of pluginsText.split(/^          - id: /mu).slice(1)) {
  const newline = part.indexOf('\n')
  childBlocks.set((newline < 0 ? part : part.slice(0, newline)).trim(), part)
}
const child = id => childBlocks.get(id) ?? ''

for (const [id, pkg] of [
  ['workflow-ptc', '@deepseek-ai/dsh-workflow-ptc'],
  ['tool-workflow', '@deepseek-ai/dsh-tool-workflow'],
]) {
  check(pluginsText.includes(`createRequire(baseUrl).resolve('${pkg}/package.json')`),
    `writer probes whether ${pkg} is installed in the running DSH`)
  check(new RegExp(`- id: ${id}\\r?\\n\\s+name: '${pkg.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}'\\r?\\n\\s+disabled: !!js "[^"]*catch \\{ return true \\}`, 'u').test(pluginsText),
    `writer disables missing optional workflow child ${id} instead of leaving a broken preset`)
}

check(child('tool-bash').includes('disabled: !!js process.platform === \'win32\''), 'writer disables bash on Windows')
check(child('tool-pwsh').includes('disabled: !!js process.platform !== \'win32\''), 'writer enables pwsh off Windows')
check(child('tool-plugin-manager').includes('disabled: !!js "!ctx.get(\'profileContext\')"'), 'writer keeps the profile-gated plugin-manager condition')
check(/^\s+disabled: true\s*$/mu.test(child('tool-plugin-market')), 'writer keeps the standard disabled declaration for market tools')
for (const [plugin, label, snippet] of [
  ['agent-instructions', 'instruction budget', 'maxBytes: 65536'],
  ['tool-fs-search', 'file search', 'sampleOverCapGlobResults: false'],
  ['planning', 'plan mode isolation', 'planMode: true'],
  ['compaction', 'compaction isolation', 'toolResultPruner: true'],
  ['compaction', 'tool result pruner limits', 'thresholdChars: 8192'],
  ['compaction', 'tool result pruner head', 'headChars: 4096'],
  ['compaction', 'tool result pruner tail', 'tailChars: 1024'],
  ['delegation', 'workflow isolation', 'workflowEngine: true'],
  ['delegation', 'workflow provider', 'name: \'@deepseek-ai/dsh-workflow-ptc\''],
  ['delegation', 'subagent interrupt', 'interrupt: false'],
  ['delegation', 'subagent model selection', 'modelSelection: true'],
  ['delegation', 'subagent model discovery', 'modelDiscovery: true'],
  ['delegation', 'subagent spawn provider', 'provider: spawn'],
  ['delegation', 'subagent fork tool name', 'toolName: subagent_fork'],
  ['tool-web', 'web fetch', 'fetch: true'],
  ['tool-web', 'web timeout', 'searchTimeoutMs: 60000'],
  ['tool-todo', 'todo parallelism', 'allowParallelInProgress: true'],
]) {
  check(child(plugin).includes(snippet), `writer keeps standard ${plugin} config: ${label}`)
}
const persona = child('persona')
check(persona.includes('prefix: |') && persona.includes('你是 DeepSeek Harness 的文档写作模式'), 'writer replaces only the persona with writing rules')
check(!persona.includes('你是 DeepSeek Harness 的研究员模式'), 'writer does not reuse the researcher persona')

for (const phrase of ['writer-guide', '全部功能', '作者样本', '结论强度', '不保证或宣称提高 AI 检测分数', '待确认', '位置｜原文｜问题｜改法']) {
  check(persona.includes(phrase), `writer persona keeps: ${phrase}`)
}

const mounts = [...patch.matchAll(/'presets', 'writer', 'skills'/gu)]
check(mounts.length === 1, 'writer skill directory is mounted once')
check(mounts.length === 1 && block.includes("'presets', 'writer', 'skills'"),
  'writer skill directory is mounted inside the preset block')
const skillFilesystem = child('skill-filesystem')
check(skillFilesystem.includes("resolve('@zhanjhe/dsh-plugins/package.json')), 'presets', 'writer', 'skills'"),
  'writer skill directory resolves through the package self-reference')
check(skillFilesystem.includes("resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills'"),
  'writer keeps the official built-in skill directory alongside its own')
check(!patch.replace(block, '').includes('writer-guide'), 'writer skill is absent from every other preset block')

const skill = read(preset.skillFile)
check(skill.startsWith('---\n'), 'entry skill has frontmatter')
check(/^name:\s*writer-guide\s*$/mu.test(skill), 'entry skill name is writer-guide')
check(/^description:\s*.+$/mu.test(skill), 'entry skill has a description')
check(/^whenToUse:\s*.+$/mu.test(skill), 'entry skill has a whenToUse')
for (const phrase of ['学术论文、学位论文', '技术文档', '公文', '科普、博客、个人文章', '先分析样本', '只诊断时', '自检']) {
  check(skill.includes(phrase), `entry skill covers: ${phrase}`)
}
check(!existsSync(join(root, 'skills', 'writer-guide')), 'entry skill is not in the global skills directory')

const skillDir = dirname(join(root, preset.skillFile))
for (const match of skill.matchAll(/`(references\/[^`]+\.md)`/gu)) {
  check(existsSync(resolve(skillDir, match[1])), `entry skill reference exists: ${match[1]}`)
}
for (const reference of ['references/zh-patterns.md', 'references/en-patterns.md']) {
  check(existsSync(resolve(skillDir, reference)), `writer reference exists: ${reference}`)
}
const zhPatterns = read(join(dirname(preset.skillFile), 'references/zh-patterns.md'))
const enPatterns = read(join(dirname(preset.skillFile), 'references/en-patterns.md'))
check(zhPatterns.includes('不是禁词表') && zhPatterns.includes('哪些不要改') && zhPatterns.includes('学术'),
  'zh-patterns distinguishes context-sensitive fixes from a ban list')
check(enPatterns.includes('not a list of forbidden words') && enPatterns.includes('passive voice')
  && enPatterns.includes('What to keep'), 'en-patterns distinguishes context-sensitive fixes from a ban list')
for (const [label, content] of [['entry skill', skill], ['zh-patterns', zhPatterns], ['en-patterns', enPatterns]]) {
  check([...content].length < 8192, `${label} stays below the standard tool-result-pruner threshold`)
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — writer preset inherits the full standard composition and its entry skill passed')
