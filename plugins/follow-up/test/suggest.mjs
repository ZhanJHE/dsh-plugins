/**
 * Follow-up prompt and parser checks.
 * Run: node plugins/follow-up/test/suggest.mjs
 */
import {
  buildFollowUpPrompt, FOLLOW_UP_SYSTEM_PROMPT, MAX_QUESTION_CHARS, parseFollowUpJson, questionCount,
} from '../suggest.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const messages = [
  { seq: 7, role: 'user', text: '请解释为什么这个测试失败了。' },
  { seq: 8, role: 'assistant', text: '失败原因是测试夹具没有清理临时文件。下一步可以修复清理逻辑。' },
  { seq: 9, role: 'tool', text: 'tool output must be ignored' },
]
const prompt = buildFollowUpPrompt({ messages })
check(prompt.includes('[user seq=7]') && prompt.includes('[assistant seq=8]'), 'prompt labels user and assistant evidence')
check(!prompt.includes('tool output'), 'non-dialogue messages are excluded')
check(prompt.includes('最多 3 条后续问题'), 'prompt enforces the suggestion count')
check(prompt.length < 7000, 'prompt is bounded')
check(buildFollowUpPrompt({ messages: [] }) === '', 'empty messages produce no call prompt')
check(FOLLOW_UP_SYSTEM_PROMPT.includes('{"questions":') && FOLLOW_UP_SYSTEM_PROMPT.includes('最多 3 个问题'),
  'system prompt declares the JSON protocol and cap')

const parsed = parseFollowUpJson('说明如下：\n```json\n{"questions":["1. 为什么测试失败？","为什么测试失败？","- 下一步怎么修复？","  ","不是字符串", 42]}\n```')
check(parsed.ok === true && parsed.questions.length === 3, 'JSON fence, numbering and invalid entries are normalized')
check(parsed.questions[0] === '为什么测试失败？' && parsed.questions[1] === '下一步怎么修复？',
  'leading numbering and list markers are removed')
check(new Set(parsed.questions).size === parsed.questions.length, 'duplicate questions are removed')

const many = parseFollowUpJson(JSON.stringify({ questions: ['一？', '二？', '三？', '四？'] }))
check(many.questions.length === 3, 'questions are capped at three')
const longest = parseFollowUpJson(JSON.stringify({ questions: ['长'.repeat(200)] }))
check(longest.questions[0].length === MAX_QUESTION_CHARS, 'oversized question is clipped to the protocol limit')
check(parseFollowUpJson('{"questions":[]}').ok === true, 'an empty suggestion array is valid')
check(parseFollowUpJson('no object here').ok === false, 'non-JSON output is rejected')
check(parseFollowUpJson('{"questions":"not an array"}').ok === false, 'questions must be an array')
check(questionCount({ questions: ['a', 'b'] }) === 2, 'questionCount returns the record count')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — follow-up prompt bounds, JSON parsing, question normalization and caps passed')
