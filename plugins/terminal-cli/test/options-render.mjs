import assert from 'node:assert/strict'
import { parseArgs, parseModelChoice } from '../options.js'
import {
  clip, contentText, formatTurnEnd, modelList, optionList, readNdjson, renderTable,
  sanitizeTerminal, stripRecommendedForTest,
} from './helpers.mjs'

assert.equal(parseArgs(['--help']).help, true)
assert.equal(parseArgs(['exec', '--json', '-m', 'p/m', 'fix', 'it']).command, 'exec')
const exec = parseArgs(['exec', '--json', '-m', 'p/m', 'fix', 'it'])
assert.deepEqual(exec.prompt, ['fix', 'it'])
assert.equal(exec.model, 'p/m')
assert.equal(exec.json, true)
assert.equal(parseArgs(['exec', 'resume', 'abc', 'continue']).resume, 'abc')
assert.equal(parseArgs(['--resume']).resumeRequested, true)
assert.equal(parseArgs(['--fork', 'abc']).fork, 'abc')
assert.equal(parseArgs(['--yolo']).error.includes('DSH'), true)
assert.equal(parseArgs(['--resume', 'a', '--last']).error.includes('--last'), true)

assert.deepEqual(parseModelChoice('p/m', []), { provider: 'p', model: 'm' })
assert.equal(parseModelChoice('m', [{ provider: 'p', model: 'm' }]).provider, 'p')
assert.match(parseModelChoice('m', [{ provider: 'p', model: 'm' }, { provider: 'q', model: 'm' }]).error, /多个提供商/u)

assert.equal(sanitizeTerminal('\x1b[31mred\x1b[0m\x1b]52;c;abc\x07\u202eok\u0007'), 'redok')
assert.equal(clip('a'.repeat(20), 10).length, 10)
assert.equal(contentText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'ab')
assert.equal(formatTurnEnd({ data: { reason: 'completed' } }), '回合完成。')
assert.equal(formatTurnEnd({ data: { reason: { kind: 'error', error: { message: 'bad' } } } }), '回合失败：bad')
const catalog = modelList({
  default: { provider: 'p', model: 'm1' },
  routableProviders: ['p'],
  failures: [],
  groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm1', name: 'Model one', reasoning: { efforts: ['low', 'high'] } }] }],
})
assert.equal(catalog.length, 1)
assert.deepEqual(catalog[0], { provider: 'p', model: 'm1', name: 'Model one', reasoningEfforts: ['low', 'high'] })
// The Host returns the normalized DTO; running the same helper over it is idempotent.
assert.deepEqual(modelList(catalog), catalog)
assert.deepEqual(optionList({ options: [{ value: 'custom-key', name: 'Custom label', description: 'Preset' }] })[0], {
  id: 'custom-key', name: 'Custom label', description: 'Preset',
})
assert.match(renderTable([{ a: 'x' }], [{ title: 'A', value: row => row ? row.a : 'A' }]), /A.*\n.*x/u)

const encoder = new TextEncoder()
const body = new ReadableStream({ start(controller) { controller.enqueue(encoder.encode('{"a":1}\n{"b":')); controller.enqueue(encoder.encode('2}\n')); controller.close() } })
const seen = []
await readNdjson(body, value => seen.push(value))
assert.deepEqual(seen, [{ a: 1 }, { b: 2 }])

console.log('OK — terminal-cli options and safe rendering')
