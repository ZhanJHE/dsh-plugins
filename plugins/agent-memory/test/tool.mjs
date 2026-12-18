/**
 * Memory tool definition and execute/render checks against a scratch store.
 * Run: node plugins/agent-memory/test/tool.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryStore } from '../store.js'
import { createMemoryTool, guardMemoryExecution } from '../tool.js'

const scratch = mkdtempSync(join(tmpdir(), 'ck-agent-memory-tool-'))
const store = createMemoryStore({
  file: join(scratch, 'AGENTS.md'),
  sharedFile: join(scratch, 'shared-AGENTS.md'),
  now: () => new Date(2026, 11, 14, 12, 0, 0),
})
const tool = createMemoryTool(store)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const execFor = header => ({ agent: { id: 'session-1', session: { header } } })
const mainExec = execFor({ agentPreset: 'standard' })
const subagentExec = execFor({ agentPreset: 'researcher', origin: 'subagent', delegationDepth: 1 })
const wisherExec = execFor({ agentPreset: 'wisher' })

check(tool.name === 'memory', 'tool name is memory')
check(tool.host === 'independent', 'memory is independent of the execution host')
check(tool.parameters.properties.action.enum.join(',') === 'save,update,forget,list', 'action schema')
check(tool.parameters.required.join(',') === 'action', 'action is required')
check(tool.output.schema.required.includes('usage'), 'output schema requires usage')
check(typeof tool.output.render === 'function', 'output render is a function')
check(tool.description.includes('不要在调用 save/update 并确认成功之前声称'), 'description documents save confirmation')

const initial = await tool.execute({ action: 'list' }, mainExec)
check(initial.ok === true && initial.entries.length === 0, 'initial list is empty')
check(initial.usage.entryCount === 0, 'initial list reports usage')
check(tool.output.render({ action: 'list' }, initial)[0].text.includes('当前没有记忆'), 'empty list renders empty text')

const saved = await tool.execute({ action: 'save', text: '用户偏好中文。' }, mainExec)
check(saved.action === 'save' && saved.id === 'm001', 'save returns the new id')
check(saved.entry.text === '用户偏好中文。' && saved.entry.date === '2026-12-14', 'save returns the entry')
check(saved.usage.entryCount === 1, 'save reports usage')
check(tool.output.render({}, saved)[0].text.includes('已保存记忆 [m001]'), 'save render names the entry')

const listed = await tool.execute({ action: 'list' }, mainExec)
check(listed.entries.length === 1 && listed.entries[0].id === 'm001', 'list returns the saved entry')
check(tool.output.render({}, listed)[0].text.includes('[m001] (2026-12-14) 用户偏好中文。'), 'list render shows entry')

// Subagents may inspect memory but cannot mutate the user's global instructions.
const subListed = await tool.execute({ action: 'list' }, subagentExec)
check(subListed.entries.length === 1, 'subagent list remains readable')

const updated = await tool.execute({ action: 'update', id: 'm001', text: '用户偏好中文回答。' }, mainExec)
check(updated.id === 'm001' && updated.entry.text === '用户偏好中文回答。', 'update returns the updated entry')
check(updated.entry.date === '2026-12-14', 'update keeps the date')
check(tool.output.render({}, updated)[0].text.includes('已更新记忆 [m001]'), 'update render names the entry')

const forgotten = await tool.execute({ action: 'forget', id: 'm001' }, mainExec)
check(forgotten.id === 'm001' && forgotten.usage.entryCount === 0, 'forget reports usage')
check(tool.output.render({}, forgotten)[0].text.includes('已删除记忆 m001'), 'forget render names the id')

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
check(await rejects({ action: 'list' }, /无法确认当前 Agent/u, {}), 'missing Agent identity fails closed')
for (const action of [
  { action: 'list' },
  { action: 'save', text: '不应写入' },
  { action: 'update', id: 'm001', text: '不应写入' },
  { action: 'forget', id: 'm001' },
]) {
  check(await rejects(action, /许愿者模式只读/u, wisherExec), `wisher is denied memory ${action.action}`)
}
check(await rejects({ action: 'save', text: '子代理不应写入' }, /子代理不能修改/u, subagentExec),
  'subagent save is denied')
check(await rejects({ action: 'forget', id: 'm001' }, /子代理不能修改/u, subagentExec),
  'subagent forget is denied')
check(guardMemoryExecution({ name: 'write', arguments: {}, agent: wisherExec.agent }) === undefined,
  'guard ignores other tools')
check(guardMemoryExecution({ name: 'memory', arguments: { action: 'list' }, agent: wisherExec.agent })
  ?.includes('许愿者模式只读') === true, 'guard denies wisher memory')
check(guardMemoryExecution({ name: 'memory', arguments: { action: 'save' }, agent: subagentExec.agent })
  ?.includes('子代理不能修改') === true, 'guard denies subagent writes')
check(guardMemoryExecution({ name: 'memory', arguments: { action: 'list' }, agent: subagentExec.agent })
  === undefined, 'guard allows subagent list')
check(guardMemoryExecution({ name: 'memory', arguments: { action: 'save' }, agent: mainExec.agent })
  === undefined, 'guard allows normal main-agent save')
check(tool.output.schema.properties.entries.type === 'array', 'list output supports entries')

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
rmSync(scratch, { recursive: true, force: true })
console.log('OK — agent-memory tool checks passed')
