/**
 * Memory tool definition, Agent scope policy and execute/render checks against
 * scratch stores. Run: node plugins/agent-memory/test/tool.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createMemoryStore, usageFrom } from '../store.js'
import {
  MEMORY_SCOPE_SUMMARY,
  OUTPUT_SCHEMA,
  USAGE_SCHEMA,
  createMemoryTool,
  guardMemoryExecution,
  memoryAccessOf,
  memoryScopeOf,
} from '../tool.js'
import { BEGIN_MARKER, END_MARKER, MEMORY_HEADING } from '../legacy.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-agent-memory-tool-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const now = () => new Date(2026, 11, 14, 12, 0, 0)
let sequence = 0
const freshHome = (label) => {
  sequence += 1
  const home = join(scratch, `${label}-${sequence}`)
  mkdirSync(home, { recursive: true })
  return home
}

const execFor = header => ({ agent: { id: 'session-1', session: { header } } })
const mainExec = execFor({ agentPreset: 'standard' })
const researcherExec = execFor({ agentPreset: 'researcher' })
const writerExec = execFor({ agentPreset: 'writer' })
const customExec = execFor({ agentPreset: 'my-main-preset' })
const sideExec = execFor({ origin: 'side' })
const plainExec = execFor({})
const subagentExec = execFor({ agentPreset: 'researcher', origin: 'subagent', delegationDepth: 1 })
const depthExec = execFor({ agentPreset: 'standard', delegationDepth: 1 })
const wisherExec = execFor({ agentPreset: 'wisher' })
const unknownAgents = [{}, { id: 'no-header', session: {} }, { id: 'null-header', session: { header: null } }, { id: 'array', session: { header: [] } }]

async function errorOf(promise) {
  try {
    await promise
    return null
  } catch (error) {
    return error
  }
}

try {
  // -------------------------------------------------------------------------
  // One centralized scope table.
  // -------------------------------------------------------------------------
  const scopeCases = [
    ['ordinary session without preset fields', plainExec.agent, { known: true, inject: true, toolAccess: 'write' }],
    ['standard preset', mainExec.agent, { known: true, inject: true, toolAccess: 'write' }],
    ['researcher', researcherExec.agent, { known: true, inject: true, toolAccess: 'write' }],
    ['writer', writerExec.agent, { known: true, inject: true, toolAccess: 'write' }],
    ['custom main preset', customExec.agent, { known: true, inject: true, toolAccess: 'write' }],
    ['side conversation', sideExec.agent, { known: true, inject: true, toolAccess: 'write' }],
    ['wisher', wisherExec.agent, { known: true, inject: false, toolAccess: 'none' }],
    ['subagent origin', subagentExec.agent, { known: true, inject: false, toolAccess: 'list' }],
    ['delegation depth', depthExec.agent, { known: true, inject: false, toolAccess: 'list' }],
    ['missing identity', {}, { known: false, inject: false, toolAccess: 'none' }],
  ]
  for (const [label, agent, expected] of scopeCases) {
    const scope = memoryScopeOf(agent)
    check(scope.known === expected.known && scope.inject === expected.inject && scope.toolAccess === expected.toolAccess,
      `memoryScopeOf: ${label}`)
  }
  for (const agent of unknownAgents) check(memoryScopeOf(agent).known === false, 'malformed session identity is unknown')
  check(memoryScopeOf(execFor({ agentPreset: 'wisher', origin: 'subagent', delegationDepth: 1 })).toolAccess === 'none',
    'wisher wins over subagent and remains without tool access')
  check(memoryAccessOf(mainExec.agent).preset === 'standard', 'the existing memoryAccessOf write boundary is re-exported')
  check(memoryAccessOf(unknownAgents[0]) === null, 'memoryAccessOf still rejects a missing header')
  check(memoryScopeOf(mainExec.agent) !== memoryScopeOf(mainExec.agent), 'scope table snapshots are independently frozen values')
  check(typeof MEMORY_SCOPE_SUMMARY === 'string' && MEMORY_SCOPE_SUMMARY.includes('子代理'), 'scope summary describes the policy')

  // -------------------------------------------------------------------------
  // Tool schema and description.
  // -------------------------------------------------------------------------
  const home = freshHome('tool')
  const store = createMemoryStore({ home, now })
  const tool = createMemoryTool(store)
  check(tool.name === 'memory', 'tool name is memory')
  check(tool.host === 'independent', 'memory is independent of the execution host')
  check(tool.parameters.properties.action.enum.join(',') === 'save,update,forget,list', 'action schema stays compatible')
  check(tool.parameters.required.join(',') === 'action', 'action is required')
  check(tool.output.schema.required.includes('usage') && tool.output.schema.required.includes('revision'),
    'output schema requires usage and revision')
  check(typeof tool.output.render === 'function', 'output render is a function')
  check(!tool.parameters.properties.expectedRevision, 'tool parameters stay action/id/text only')
  check(tool.description.includes('不要在调用 save/update 并确认成功之前声称'), 'description documents save confirmation')
  check(tool.description.includes('独立长期记忆存储') && tool.description.includes('下一次组装'), 'description explains independent storage and dynamic injection')
  check(!/AGENTS\.md|64\s*KB|65536|instructionBudget|availableBytes|outsideBytes|blockBytes/u.test(tool.description),
    'tool description has no legacy AGENTS.md or 64KB-budget wording')
  const usageKeys = Object.keys(USAGE_SCHEMA.properties).sort().join(',')
  check(usageKeys === 'entryCount,maxEntries,maxEntryChars,maxSectionBytes,overBudget,scope,sectionBytes', 'usage schema has only new section fields')
  for (const retired of ['blockBytes', 'availableBytes', 'outsideBytes', 'agentsBytes', 'instructionBudgetBytes', 'reserveBytes']) {
    check(!(retired in USAGE_SCHEMA.properties), `usage schema removed ${retired}`)
  }
  check(Object.values(OUTPUT_SCHEMA.properties).some(property => property.type === 'integer'), 'output schema is explicit JSON')

  // -------------------------------------------------------------------------
  // Normal read/write actions and rendered output.
  // -------------------------------------------------------------------------
  const initial = await tool.execute({ action: 'list' }, mainExec)
  check(initial.ok === true && initial.action === 'list' && initial.entries.length === 0 && initial.revision === 0,
    'initial list is empty at revision 0')
  check(initial.usage.entryCount === 0 && initial.usage.sectionBytes === 0
    && initial.usage.maxSectionBytes === 32768 && initial.usage.scope.inject === true
    && initial.usage.scope.toolAccess === 'write', 'initial list reports new usage and caller scope')
  const initialRender = tool.output.render({ action: 'list' }, initial)[0].text
  check(initialRender.includes('当前没有记忆') && initialRender.includes('注入段落') && initialRender.includes('版本 0'),
    'empty list renders new section usage and revision')
  check(!/AGENTS\.md|64KB|65536|instructionBudget|记忆块/u.test(initialRender), 'rendered output avoids old storage and budget wording')

  const saved = await tool.execute({ action: 'save', text: '用户偏好中文。' }, mainExec)
  check(saved.action === 'save' && saved.revision === 1 && saved.id === 'm001', 'save returns revision and new id')
  check(saved.entry.text === '用户偏好中文。' && saved.entry.date === '2026-12-14', 'save returns the entry and local date')
  check(saved.usage.entryCount === 1 && saved.usage.maxSectionBytes === 32768 && saved.usage.scope.toolAccess === 'write',
    'save reports updated usage and scope')
  const savedRender = tool.output.render({}, saved)[0].text
  check(savedRender.includes('已保存记忆 [m001]') && savedRender.includes('当前版本 1')
    && savedRender.includes('注入段落'), 'save render has the entry, section usage and revision')

  const second = await tool.execute({ action: 'save', text: '第二条含 {{unknown}} 字面量。' }, mainExec)
  check(second.revision === 2 && second.id === 'm002', 'second save is revision 2')
  check(store.sectionText().includes('{{unknown}}'), 'memory text keeps literal interpolation syntax for the section')
  const listed = await tool.execute({ action: 'list' }, mainExec)
  check(listed.entries.length === 2 && listed.revision === 2 && listed.entries[1].id === 'm002',
    'list returns all entries and the latest revision')
  const listedRender = tool.output.render({}, listed)[0].text
  check(listedRender.includes('[m001] (2026-12-14) 用户偏好中文。') && listedRender.includes('2/200 条'),
    'list render shows entries and count usage')
  check(listedRender.includes('当前版本 2') && !/AGENTS\.md|64KB|65536|instructionBudget|记忆块/u.test(listedRender),
    'list render reports revision without old wording')

  for (const [label, exec] of [['researcher', researcherExec], ['writer', writerExec], ['custom', customExec], ['side', sideExec], ['ordinary', plainExec]]) {
    const allowed = await tool.execute({ action: 'list' }, exec)
    check(allowed.ok === true && allowed.usage.scope.inject === true && allowed.usage.scope.toolAccess === 'write',
      `${label} can read memory with its write scope`)
  }

  const updated = await tool.execute({ action: 'update', id: 'm001', text: '用户偏好中文回答。' }, mainExec)
  check(updated.revision === 3 && updated.id === 'm001' && updated.entry.text === '用户偏好中文回答。',
    'update returns the updated entry and revision')
  check(updated.entry.date === '2026-12-14', 'update keeps the original date')
  check(tool.output.render({}, updated)[0].text.includes('已更新记忆 [m001]'), 'update render names the entry')

  const sideSaved = await tool.execute({ action: 'save', text: '侧边会话写入' }, sideExec)
  check(sideSaved.revision === 4 && sideSaved.id === 'm003', 'side origin retains its existing write permission')
  const forgotten = await tool.execute({ action: 'forget', id: 'm002' }, mainExec)
  check(forgotten.revision === 5 && forgotten.id === 'm002' && forgotten.usage.entryCount === 2, 'forget reports usage and revision')
  check(tool.output.render({}, forgotten)[0].text.includes('已删除记忆 m002'), 'forget render names the id')
  const forgotSide = await tool.execute({ action: 'forget', id: 'm003' }, mainExec)
  check(forgotSide.revision === 6 && forgotSide.usage.entryCount === 1, 'main can forget another entry')

  // -------------------------------------------------------------------------
  // Permission denials at both execute and guard.
  // -------------------------------------------------------------------------
  async function rejects(args, pattern, exec = mainExec) {
    try {
      await tool.execute(args, exec)
      return false
    } catch (error) {
      return pattern.test(String(error?.message ?? error))
    }
  }

  check(await rejects({ action: 'save' }, /text is required for save/u), 'save without text is rejected')
  check(await rejects({ action: 'update', id: 'm001' }, /text is required for update/u), 'update without text is rejected')
  check(await rejects({ action: 'update', text: 'x' }, /id is required for update/u), 'update without id is rejected')
  check(await rejects({ action: 'forget' }, /id is required for forget/u), 'forget without id is rejected')
  check(await rejects({ action: 'clear' }, /action must be/u), 'tool does not expose clear')
  check(await rejects({ action: 'save', text: 'x'.repeat(501) }, /记忆内容必须是/u), 'store validation errors propagate')
  check(await rejects({ action: 'nope' }, /action must be/u), 'unknown action is rejected')

  const subListed = await tool.execute({ action: 'list' }, subagentExec)
  check(subListed.entries.length === 1 && subListed.usage.scope.inject === false && subListed.usage.scope.toolAccess === 'list',
    'subagent list remains readable and reports its scope')
  check((await tool.execute({ action: 'list' }, depthExec)).entries.length === 1, 'delegation-depth agent may list')
  for (const action of [
    { action: 'list' },
    { action: 'save', text: '不应写入' },
    { action: 'update', id: 'm001', text: '不应写入' },
    { action: 'forget', id: 'm001' },
  ]) {
    check(await rejects(action, /许愿者模式/u, wisherExec), `wisher is denied memory ${action.action}`)
  }
  check(await rejects({ action: 'save', text: '子代理不应写入' }, /子代理不能修改/u, subagentExec), 'subagent save is denied')
  check(await rejects({ action: 'update', id: 'm001', text: '子代理不应写入' }, /子代理不能修改/u, subagentExec), 'subagent update is denied')
  check(await rejects({ action: 'forget', id: 'm001' }, /子代理不能修改/u, subagentExec), 'subagent forget is denied')
  for (const agent of unknownAgents) {
    check(await rejects({ action: 'list' }, /无法确认当前 Agent/u, { agent }), 'unknown identity is denied list')
    check(await rejects({ action: 'save', text: '不应写入' }, /无法确认当前 Agent/u, { agent }), 'unknown identity is denied save')
  }

  check(guardMemoryExecution({ name: 'write', arguments: {}, agent: wisherExec.agent }) === undefined, 'guard ignores other tools')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'list' }, agent: wisherExec.agent })?.includes('许愿者模式') === true,
    'guard denies wisher list')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'save' }, agent: wisherExec.agent })?.includes('许愿者模式') === true,
    'guard denies wisher save')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'list' }, agent: subagentExec.agent }) === undefined,
    'guard allows subagent list')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'save' }, agent: subagentExec.agent })?.includes('子代理不能修改') === true,
    'guard denies subagent writes')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'list' }, agent: {}})?.includes('无法确认当前 Agent') === true,
    'guard denies an unidentifiable Agent')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'save' }, agent: mainExec.agent }) === undefined,
    'guard allows normal main-agent save')
  check(guardMemoryExecution({ name: 'memory', arguments: { action: 'list' }, agent: sideExec.agent }) === undefined,
    'guard keeps the existing side-conversation read permission')

  // Assessment: a blocked migration error surfaced through the tool also avoids AGENTS.md wording.
  const blockedHome = freshHome('tool-blocked')
  const blockedAgents = join(blockedHome, 'AGENTS.md')
  mkdirSync(dirname(blockedAgents), { recursive: true })
  writeFileSync(blockedAgents, `${BEGIN_MARKER}\n${MEMORY_HEADING}\n- [m001] (2026-12-14) x\n`, 'utf8')
  const blockedStore = createMemoryStore({ home: blockedHome, now })
  const blockedTool = createMemoryTool(blockedStore)
  const blockedError = await errorOf(blockedTool.execute({ action: 'list' }, mainExec))
  check(blockedError?.code === 'memory-migration-blocked', 'tool exposes blocked migration as an error')
  check(!/AGENTS\.md/u.test(String(blockedError?.message)), 'tool error text does not mention AGENTS.md')
  check(blockedStore.status().diagnostic?.path === blockedAgents, 'blocking path remains available in the store diagnostic')

  // Budget error via the tool also has only the new semantics.
  const budgetHome = freshHome('tool-budget')
  const tinyEntry = { id: 'm001', date: '2026-12-14', text: 'x'.repeat(80) }
  const budgetStore = createMemoryStore({ home: budgetHome, now, maxSectionBytes: usageFrom([tinyEntry]).sectionBytes - 1 })
  const budgetTool = createMemoryTool(budgetStore)
  const budgetError = await errorOf(budgetTool.execute({ action: 'save', text: 'x'.repeat(80) }, mainExec))
  check(budgetError?.code === 'memory-budget-exceeded', 'tool surfaces section-budget rejection')
  check(!/AGENTS\.md|64KB|65536|instructionBudget|保守写入预算/u.test(String(budgetError?.message)),
    'budget error has no AGENTS.md or 64KB wording')

  check(OUTPUT_SCHEMA.properties.entries.type === 'array', 'list output supports entries')
  check(OUTPUT_SCHEMA.properties.entry.type === 'object', 'write output supports the entry object')
} finally {
  try { rmSync(scratch, { recursive: true, force: true }) } catch { /* best-effort test cleanup */ }
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-memory tool, scope policy and permission checks passed')
