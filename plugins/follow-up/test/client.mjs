/**
 * Follow-up client factory, helpers and turn-tail registration checks.
 * Run: node plugins/follow-up/test/client.mjs
 */
let definition
globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
await import('../client.js')

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
check(definition?.id === '@local/follow-up', 'client module id matches the package name')

const React = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useEffect() {},
  useState(initial) { return [initial, () => {}] },
}
const api = definition.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected import ${name}`)
})
check(JSON.stringify(api.inject) === JSON.stringify(['slots', 'locale']), 'client injects slots and locale')
check(api.__test.isCompletedTurn({ status: 'closed', end: { data: { reason: { kind: 'completed' } } } }),
  'completed closed turn is accepted')
check(api.__test.isCompletedTurn({ status: 'closed', end: { data: { reason: 'completed' } } }), 'legacy string reason is accepted')
check(!api.__test.isCompletedTurn({ status: 'closed', end: { data: { reason: { kind: 'aborted' } } } }),
  'aborted turn is rejected')
check(!api.__test.isCompletedTurn({ status: 'open', end: undefined }), 'open turn is rejected')
check(api.__test.formatTokens(140.9) === '140' && api.__test.formatTokens(undefined) === '0', 'token formatting is bounded to integers')
const questions = api.__test.questionList({ questions: ['  为什么？ ', '', '下一步？', 42, '第三问？', '第四问？'] })
check(questions.length === 3 && questions[0] === '为什么？' && questions[1] === '下一步？',
  'questionList trims, filters and caps suggestions')

function find(node, predicate, output = []) {
  if (!node || typeof node !== 'object') return output
  if (Array.isArray(node)) {
    for (const item of node) find(item, predicate, output)
    return output
  }
  if (predicate(node)) output.push(node)
  for (const child of node.children ?? []) find(child, predicate, output)
  return output
}
const picks = []
const readyCard = api.__test.SuggestionCard({
  record: { status: 'ready', questions: ['为什么这样修复？', '下一步？'], usage: { totalTokens: 140 } },
  canFill: true, translate: key => key, onPick: question => picks.push(question), filled: '',
})
const buttons = find(readyCard, node => node.type === 'button')
check(readyCard?.props?.['data-follow-up'] === 'ready' && buttons.length === 2,
  'ready card renders one button per suggestion')
check(buttons[0].props['aria-label'].includes('fillHint') && buttons[0].props.title === 'fillHint'
  && buttons[0].props.disabled === false, 'suggestion accessible name includes the fill-only hint')
buttons[0].props.onClick()
check(picks[0] === '为什么这样修复？', 'suggestion click delegates only to the draft-fill handler')
const disabledCard = api.__test.SuggestionCard({
  record: { status: 'ready', questions: ['为什么？'], usage: { totalTokens: 0 } },
  canFill: false, translate: key => key, onPick: () => {}, filled: '',
})
const disabled = find(disabledCard, node => node.type === 'button')[0]
check(disabled?.props?.disabled === true && disabled.props.title === 'cannotFill',
  'unfillable suggestions are disabled with an explicit reason')
const failedCard = api.__test.SuggestionCard({
  record: { status: 'failed', questions: [], usage: { totalTokens: 0 } },
  canFill: true, translate: key => key, onPick: () => {}, filled: '',
})
check(failedCard?.props?.['data-follow-up'] === 'failed'
  && find(failedCard, node => node.type === 'button').length === 0,
'failed terminal record renders a plain failure hint without suggestion buttons')
check(api.__test.SuggestionCard({
  record: { status: 'empty', questions: [], usage: { totalTokens: 140 } },
  canFill: true, translate: key => key, onPick: () => {}, filled: '',
}) === null, 'empty terminal record renders nothing')

const registered = []
const ctx = {
  effect(fn) { const dispose = fn(); return dispose },
  locale: { register() {}, bind: () => key => key },
  slots: {
    inject(name, register) {
      check(name === 'conversation.chat.turnTail', `known slot ${name}`)
      return register()
    },
    register(spec, component) { registered.push({ spec, component }); return () => {} },
  },
}
api.apply(ctx)
check(registered.length === 1, 'one turn-tail registration is installed')
const entry = registered[0]
check(entry?.spec.name === 'conversation.chat.turnTail' && entry?.spec.id === 'follow-up',
  'follow-up registers in conversation.chat.turnTail under its own id')
check(entry?.spec.order === 110 && entry?.spec.locale === 'follow-up', 'registration carries order and locale')
check(typeof entry?.component === 'function' && typeof entry?.spec.inject === 'function'
  && typeof entry.spec.inject().translate === 'function', 'registration injects a translate function and component')
const noOp = entry.component({
  turn: { status: 'closed', turn: 1, end: { data: { reason: { kind: 'aborted' } } } },
  sessionId: 's1', inputActions: { setDraft() {} }, translate: key => key,
})
check(noOp === null, 'aborted turn renders nothing')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — follow-up client factory, turn helpers and turn-tail registration passed')
