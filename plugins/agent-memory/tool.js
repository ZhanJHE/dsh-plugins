/**
 * The model-facing `memory` tool. The definition is a raw DSH ToolDefinition:
 * the package has no dependency on DSH's TypeScript tool helper, so argument
 * validation and the small canonical output schema are explicit here.
 *
 * Actions and parameter names stay compatible with 0.7.x. Results now carry
 * the store `revision` plus the new section usage numbers; the Agent scope
 * table lives in scope.js and is shared with host prompt injection.
 */
import {
  MEMORY_SCOPE_SUMMARY,
  MEMORY_TOOL_ACCESS,
  memoryAccessDenial,
  memoryAccessOf,
  memoryScopeOf,
} from './scope.js'

export const MEMORY_TOOL_NAME = 'memory'
export const MEMORY_ACTIONS = Object.freeze(['save', 'update', 'forget', 'list'])
export const MEMORY_WRITE_ACTIONS = Object.freeze(['save', 'update', 'forget'])

export {
  MEMORY_SCOPE_SUMMARY,
  MEMORY_TOOL_ACCESS,
  memoryAccessDenial,
  memoryAccessOf,
  memoryScopeOf,
}

/** Global tool guard: deny before dispatch, independently of the tool body. */
export function guardMemoryExecution(execution) {
  if (execution?.name !== MEMORY_TOOL_NAME) return undefined
  const action = execution?.arguments !== null && typeof execution?.arguments === 'object'
    ? execution.arguments.action
    : undefined
  return memoryAccessDenial(execution?.agent, action) ?? undefined
}

const ENTRY_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    date: { type: 'string' },
    text: { type: 'string' },
  },
  required: ['id', 'date', 'text'],
})

const USAGE_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    entryCount: { type: 'integer' },
    maxEntries: { type: 'integer' },
    maxEntryChars: { type: 'integer' },
    sectionBytes: { type: 'integer' },
    maxSectionBytes: { type: 'integer' },
    overBudget: { type: 'boolean' },
    scope: {
      type: 'object',
      additionalProperties: false,
      properties: {
        inject: { type: 'boolean' },
        toolAccess: { type: 'string', enum: ['write', 'list', 'none'] },
      },
      required: ['inject', 'toolAccess'],
    },
  },
  required: [
    'entryCount', 'maxEntries', 'maxEntryChars', 'sectionBytes', 'maxSectionBytes', 'overBudget',
  ],
})

const OUTPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    action: { type: 'string' },
    revision: { type: 'integer' },
    id: { type: 'string' },
    entry: ENTRY_SCHEMA,
    entries: { type: 'array', items: ENTRY_SCHEMA },
    usage: USAGE_SCHEMA,
  },
  required: ['ok', 'action', 'revision', 'usage'],
})

const DESCRIPTION = [
  '保存、更新、删除或列出长期记忆。记忆保存在 DSH 用户目录的独立长期记忆存储中，按 Agent 作用域注入提示词：符合策略的主 Agent 会在下一次组装时自动收到最新内容，子代理只可列出，许愿者不可用。',
  '只在信息长期有效、非敏感且用户没有要求忘记时调用 save/update。用户明确说“记住/记下/忘掉/删除……”时必须执行对应操作。',
  '不要记录短期事务、当前任务进度、论文原文或大段材料；不要主动记录健康、政治、宗教、精确住址、账号凭据等敏感信息，除非用户明确要求。',
  '不要在调用 save/update 并确认成功之前声称“我记住了”。update 或 forget 前先用 list 确认 id。',
].join('\n')

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function scopedUsage(usage, agent) {
  const scope = memoryScopeOf(agent)
  return {
    ...usage,
    scope: { inject: scope.inject, toolAccess: scope.toolAccess },
  }
}

function usageTail(usage, revision) {
  const over = usage.overBudget === true ? ' 注意：当前记忆段落已超出上限，请删减或缩短条目。' : ''
  const version = Number.isInteger(revision) ? ` 当前版本 ${revision}。` : ''
  return `当前记忆 ${usage.entryCount}/${usage.maxEntries} 条，注入段落 ${usage.sectionBytes}/${usage.maxSectionBytes} 字节。${over}${version}`
}

/**
 * Create the tool definition bound to one memory store. The host registers
 * one store for both this tool and the panel route.
 * @param {ReturnType<import('./store.js').createMemoryStore>} store
 */
export function createMemoryTool(store) {
  return {
    name: MEMORY_TOOL_NAME,
    host: 'independent',
    description: DESCRIPTION,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: [...MEMORY_ACTIONS],
          description: 'save: 新增一条；update: 改写一条；forget: 删除一条；list: 列出全部条目与用量。',
        },
        id: {
          type: 'string',
          description: '记忆条目的 id；update 和 forget 必填，先通过 list 获取。',
        },
        text: {
          type: 'string',
          description: '记忆正文；save 和 update 必填，尽量一句话，最多 500 个字符。',
        },
      },
      required: ['action'],
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render(_args, value) {
        const usage = value.usage
        if (value.action === 'list') {
          const entries = Array.isArray(value.entries) ? value.entries : []
          const lines = entries.map(entry => `- [${entry.id}] (${entry.date}) ${entry.text}`)
          return [{
            type: 'text',
            text: `${lines.length === 0 ? '当前没有记忆。' : `当前记忆条目：\n${lines.join('\n')}`}\n${usageTail(usage, value.revision)}`,
          }]
        }
        if (value.action === 'save' && value.entry) {
          return [{
            type: 'text',
            text: `已保存记忆 [${value.entry.id}] (${value.entry.date}) ${value.entry.text}。${usageTail(usage, value.revision)}`,
          }]
        }
        if (value.action === 'update' && value.entry) {
          return [{
            type: 'text',
            text: `已更新记忆 [${value.entry.id}] (${value.entry.date}) ${value.entry.text}。${usageTail(usage, value.revision)}`,
          }]
        }
        if (value.action === 'forget') {
          return [{
            type: 'text',
            text: `已删除记忆 ${value.id}。${usageTail(usage, value.revision)}`,
          }]
        }
        return [{ type: 'text', text: usageTail(usage, value.revision) }]
      },
    },
    async execute(args, exec) {
      const input = isObject(args) ? args : {}
      const action = input.action
      if (!MEMORY_ACTIONS.includes(action)) {
        throw new Error('invalid arguments: action must be one of save, update, forget, list')
      }
      const denial = memoryAccessDenial(exec?.agent, action)
      if (denial !== null) throw new Error(denial)
      if (action === 'save') {
        if (typeof input.text !== 'string') throw new Error('invalid arguments: text is required for save')
        const result = await store.save(input.text)
        return {
          ok: true,
          action,
          revision: result.revision,
          id: result.entry.id,
          entry: result.entry,
          usage: scopedUsage(result.usage, exec?.agent),
        }
      }
      if (action === 'update') {
        if (typeof input.id !== 'string' || input.id.trim() === '') {
          throw new Error('invalid arguments: id is required for update')
        }
        if (typeof input.text !== 'string') throw new Error('invalid arguments: text is required for update')
        const result = await store.update(input.id, input.text)
        return {
          ok: true,
          action,
          revision: result.revision,
          id: result.entry.id,
          entry: result.entry,
          usage: scopedUsage(result.usage, exec?.agent),
        }
      }
      if (action === 'forget') {
        if (typeof input.id !== 'string' || input.id.trim() === '') {
          throw new Error('invalid arguments: id is required for forget')
        }
        const result = await store.forget(input.id)
        return {
          ok: true,
          action,
          revision: result.revision,
          id: result.id,
          usage: scopedUsage(result.usage, exec?.agent),
        }
      }
      const result = await store.list()
      return {
        ok: true,
        action: 'list',
        revision: result.revision,
        entries: result.entries,
        usage: scopedUsage(result.usage, exec?.agent),
      }
    },
  }
}

export { OUTPUT_SCHEMA, USAGE_SCHEMA }