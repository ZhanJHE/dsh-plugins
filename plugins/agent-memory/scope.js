/**
 * One centralized Agent scope table for both prompt injection and the
 * `memory` tool. `memoryAccessOf` is the pre-0.8 write boundary and remains
 * authoritative for reads/writes; `memoryScopeOf` adds the injection decision
 * that used to be implicit elsewhere.
 */

export const MEMORY_TOOL_ACCESS = Object.freeze({
  write: 'write',
  list: 'list',
  none: 'none',
})

/**
 * Identify the calling Agent from the live session header DSH attaches to the
 * Agent. Unknown identities are rejected: a missing header must not become a
 * path around the read-only/persistent-memory boundaries. An ordinary session
 * legitimately has no preset/origin/depth fields, so any header object is a
 * known identity; DSH itself says absence of origin means an ordinary session.
 */
export function memoryAccessOf(agent) {
  const header = agent?.session?.header
  if (header === null || typeof header !== 'object' || Array.isArray(header)) return null
  const preset = typeof header.agentPreset === 'string' ? header.agentPreset : ''
  const origin = typeof header.origin === 'string' ? header.origin : ''
  const delegationDepth = Number.isInteger(header.delegationDepth) ? header.delegationDepth : 0
  return {
    preset,
    origin,
    subagent: origin === 'subagent' || delegationDepth > 0,
  }
}

/**
 * The single policy table:
 * - ordinary main Agents (including researcher/writer/custom presets and side
 *   conversations) get injection and read/write tool access;
 * - wisher gets neither prompt text nor a usable tool;
 * - subagents / delegation depth > 0 get no prompt text and only `list`;
 * - an unidentifiable Agent gets neither prompt text nor any tool access.
 * @returns {{known: boolean, inject: boolean, toolAccess: 'write'|'list'|'none', preset: string, origin: string, subagent: boolean}}
 */
export function memoryScopeOf(agent) {
  const access = memoryAccessOf(agent)
  if (access === null) {
    return Object.freeze({
      known: false,
      inject: false,
      toolAccess: MEMORY_TOOL_ACCESS.none,
      preset: '',
      origin: '',
      subagent: false,
    })
  }
  if (access.preset === 'wisher') {
    return Object.freeze({
      known: true,
      inject: false,
      toolAccess: MEMORY_TOOL_ACCESS.none,
      preset: access.preset,
      origin: access.origin,
      subagent: access.subagent,
    })
  }
  if (access.subagent) {
    return Object.freeze({
      known: true,
      inject: false,
      toolAccess: MEMORY_TOOL_ACCESS.list,
      preset: access.preset,
      origin: access.origin,
      subagent: true,
    })
  }
  return Object.freeze({
    known: true,
    inject: true,
    toolAccess: MEMORY_TOOL_ACCESS.write,
    preset: access.preset,
    origin: access.origin,
    subagent: false,
  })
}

/** Return a model-facing denial, or null when the call is allowed. */
export function memoryAccessDenial(agent, action) {
  const scope = memoryScopeOf(agent)
  if (!scope.known) return '无法确认当前 Agent 身份，memory 已拒绝调用。'
  if (scope.preset === 'wisher') return '许愿者模式不提供 memory 工具，已拒绝调用。'
  if (scope.toolAccess === MEMORY_TOOL_ACCESS.none) return '当前 Agent 没有 memory 工具权限，已拒绝调用。'
  if (scope.toolAccess === MEMORY_TOOL_ACCESS.list && action !== 'list') {
    return '子代理不能修改全局记忆；这里只允许 memory list。'
  }
  return null
}

/** Description of the host-level injection scope shown by the panel. */
export const MEMORY_SCOPE_SUMMARY = '普通主 Agent（含 researcher、writer、side 与自定义主预设）自动注入并可读写；子代理不注入且仅可 list；wisher 与未知身份不注入且拒绝 memory 工具。'