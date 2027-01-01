/**
 * Prompt selection and bounded rendering checks.
 * Run: node plugins/project-memory/test/prompt.mjs
 */
import { renderProjectContext, selectMemories } from '../prompt.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const now = 1_793_000_000_000
const workspace = { id: 'ws-a', title: 'Thesis' }
const project = {
  workspaceId: 'ws-a', description: 'Write a thesis', instructions: 'Use full-text citations',
  memoryMode: 'default', updatedAt: now,
}
const settings = {
  memoryEnabled: true, autoSaveProject: true, referenceSavedMemories: true, referenceChatHistory: true,
  autoIndex: true, injectBudgetChars: 2000,
}
const state = {
  memories: [
    {
      id: 'm1', scope: 'project', projectId: 'ws-a', kind: 'fact', title: 'Dataset',
      content: 'Dataset A', pinned: false, status: 'active', doNotMention: false, updatedAt: now,
    },
    {
      id: 'm2', scope: 'project', projectId: 'ws-a', kind: 'constraint', title: 'Rule',
      content: 'Cite pages', pinned: true, status: 'active', doNotMention: false, updatedAt: now - 1,
    },
    {
      id: 'm3', scope: 'project', projectId: 'other', kind: 'fact', title: 'Other project',
      content: 'must not leak', pinned: true, status: 'active', doNotMention: false, updatedAt: now,
    },
    {
      id: 'm4', scope: 'global', projectId: null, kind: 'preference', title: 'Language',
      content: 'Answer in Chinese', pinned: false, status: 'active', doNotMention: false, updatedAt: now,
    },
    {
      id: 'm5', scope: 'project', projectId: 'ws-a', kind: 'fact', title: 'Paused',
      content: 'Paused fact', pinned: false, status: 'paused', doNotMention: false, updatedAt: now,
    },
    {
      id: 'm6', scope: 'project', projectId: 'ws-a', kind: 'fact', title: 'Hidden',
      content: 'Do not mention', pinned: false, status: 'active', doNotMention: true, updatedAt: now,
    },
  ],
}
const selected = selectMemories({
  memories: state.memories, workspaceId: 'ws-a', project, settings, query: 'Dataset', now,
})
check(selected.project[0].id === 'm2', 'pinned project memory is selected first')
check(!selected.project.some(memory => memory.id === 'm3'), 'other project memories are excluded')
check(!selected.project.some(memory => memory.id === 'm5'), 'paused memory is excluded')
check(!selected.project.some(memory => memory.id === 'm6'), 'do-not-mention memory is excluded')
check(selected.global.length === 1 && selected.global[0].id === 'm4', 'global memory is selected in default mode')

const projectOnly = { ...project, memoryMode: 'project-only' }
const only = selectMemories({ memories: state.memories, workspaceId: 'ws-a', project: projectOnly, settings, query: '', now })
check(only.global.length === 0, 'project-only mode excludes global memories')

const rendered = renderProjectContext({
  workspace, project, settings, state, now, query: 'Dataset',
  cache: {
    query: 'Dataset',
    indexSnippets: [{ path: 'notes.md', startLine: 2, endLine: 4, text: 'Dataset A is the chosen source.' }],
    historySnippets: [{ sessionId: 's-prev', title: 'Previous chat', time: now, seq: 5, role: 'user', text: 'We talked about Dataset A.' }],
  },
})
check(rendered.includes('项目：Thesis') && rendered.includes('Use full-text citations'), 'rendered section includes project identity and instructions')
check(rendered.includes('Cite pages') && rendered.includes('Dataset A'), 'rendered section includes active project memories')
check(rendered.includes('Answer in Chinese'), 'rendered section includes global memory in default mode')
check(rendered.includes('notes.md:2-4') && rendered.includes('Previous chat'), 'rendered section includes index and history snippets')
check(!rendered.includes('must not leak') && !rendered.includes('Paused fact'), 'rendered section does not leak other project or paused memories')
check(rendered.length <= settings.injectBudgetChars + 200, 'rendered context stays near the budget')

const disabled = renderProjectContext({
  workspace, project, settings: { ...settings, memoryEnabled: false, referenceChatHistory: true },
  state, now, cache: { indexSnippets: [{ path: 'notes.md', startLine: 1, endLine: 1, text: 'Indexed context' }] },
})
check(disabled.includes('Use full-text citations') && disabled.includes('Indexed context'), 'memory off still keeps project instructions and content index')
check(!disabled.includes('Answer in Chinese') && !disabled.includes('Cite pages'), 'memory off suppresses saved memory injection')

const noIndex = renderProjectContext({
  workspace, project, settings: { ...settings, autoIndex: false }, state, now,
  cache: { indexSnippets: [{ path: 'notes.md', startLine: 1, endLine: 1, text: 'Indexed context' }] },
})
check(!noIndex.includes('Indexed context'), 'autoIndex off suppresses content snippets')
const noGlobal = renderProjectContext({
  workspace, project, settings: { ...settings, referenceSavedMemories: false }, state, now,
})
check(!noGlobal.includes('Answer in Chinese'), 'referenceSavedMemories off suppresses global saved memories')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — project-memory prompt selection, isolation, budget and switches passed')
