/**
 * Client checks for session-export. Loads the real browser bundle through the
 * mocked module loader so the shipped pure helpers and export controller are
 * exercised without a Host or browser.
 * Run: node plugins/session-export/test/client.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'client.js'), 'utf8')
let definition
const fakeWindow = {
  __ModuleLoader__: { load(value) { definition = value } },
  setTimeout,
  clearTimeout,
}
new Function('window', source)(fakeWindow)
assert.ok(definition, 'client registers a module definition')
assert.equal(definition.id, '@local/session-export')

const ReactStub = {
  createElement(...args) { return { args } },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
  useEffect() {},
  useRef(value) { return { current: value } },
}
const mod = definition.factory(name => (name === 'react' ? ReactStub : {}))
assert.equal(typeof mod.apply, 'function')
assert.deepEqual(mod.inject, ['slots', 'locale'])
const T = mod.__test

// ---------- locale strings and turn labels ----------

const tZh = T.makeTranslator('zh')
const tEn = T.makeTranslator('en')
assert.equal(tZh('exportSession'), '导出会话')
assert.equal(tZh('menuMarkdown'), '导出会话正文为Markdown')
assert.equal(tZh('menuImage'), '导出会话正文为长图片')
assert.equal(tEn('exportSession'), 'Export conversation')
assert.equal(tZh('changesTitle', { count: 3 }), '已编辑 3 个文件')
assert.equal(T.formatDuration(494000, tZh), '8分14秒')
assert.equal(T.formatDuration(59000, tZh), '59秒')
assert.equal(T.formatDuration(60000, tZh), '1分0秒')
assert.equal(T.formatDuration(3661000, tZh), '1小时1分1秒')
assert.equal(T.formatDuration(494000, tEn), '8m 14s')
assert.equal(T.formatDuration(3661000, tEn), '1h 1m 1s')
assert.equal(T.turnStatusLabel({ status: 'completed', durationMs: 494000 }, tZh), '已完成，用时 8分14秒')
assert.equal(T.turnStatusLabel({ status: 'completed', durationMs: null }, tZh), '已完成')
assert.equal(T.turnStatusLabel({ status: 'stopped', durationMs: 9000 }, tZh), '已停止')
assert.equal(T.turnStatusLabel({ status: 'failed', durationMs: 9000 }, tZh), '处理失败')
assert.equal(T.turnStatusLabel({ status: 'open', durationMs: null }, tZh), '进行中')
assert.equal(T.turnStatusLabel({ status: 'none', durationMs: null }, tZh), '')
assert.equal(T.formatTimestamp(new Date(2026, 11, 18, 9, 5)), '2026-12-18 09:05')

// ---------- view, Markdown and HTML output ----------

const changesBySeq = new Map([[9, T.normalizeChanges({
  total: 2,
  added: 10,
  deleted: 3,
  files: [
    { display: 'src/a.js', path: '/work/src/a.js', added: 7, deleted: 2 },
    { display: 'docs/readme.md', path: '/work/docs/readme.md', added: 3, deleted: 1 },
  ],
})]])
const view = T.buildView({
  version: 1,
  session: { id: 's1', title: '  导出\n功能增强  ', cwd: 'C:\\work', createdAt: 1 },
  turns: [
    {
      turn: 1,
      status: 'completed',
      durationMs: 494000,
      messages: [
        { role: 'user', text: '请总结\n第二行' },
        { role: 'assistant', text: '## 结论\n\n**导出** 已实现。' },
        { role: 'assistant', text: '补充：`code`' },
      ],
      changesSeq: 9,
    },
    {
      turn: 2,
      status: 'failed',
      durationMs: null,
      messages: [{ role: 'user', text: '再试一次' }],
      changesSeq: null,
    },
    {
      turn: 3,
      status: 'open',
      durationMs: null,
      messages: [{ role: 'assistant', text: '生成中' }],
      changesSeq: null,
    },
    { turn: null, status: 'none', durationMs: null, messages: [], changesSeq: null },
  ],
}, changesBySeq, { now: new Date(2026, 11, 18, 9, 5), t: tZh })

assert.equal(view.title, '导出 功能增强')
assert.deepEqual(view.meta, ['导出时间：2026-12-18 09:05', '工作目录：C:\\work'])
assert.equal(view.turns.length, 3)
assert.equal(view.turns[0].changes.title, '已编辑 2 个文件')
assert.deepEqual(view.turns[0].changes.totals, [{ text: '+10', tone: 'add' }, { text: '-3', tone: 'del' }])
assert.deepEqual(view.turns[0].changes.files, [
  { path: 'src/a.js', stat: '+7 -2' },
  { path: 'docs/readme.md', stat: '+3 -1' },
])

const markdown = T.buildMarkdown(view)
assert.equal(markdown, [
  '# 导出 功能增强',
  '',
  '- 导出时间：2026-12-18 09:05',
  '- 工作目录：C:\\work',
  '',
  '## 用户',
  '',
  '> 请总结',
  '> 第二行',
  '',
  '## 助手',
  '',
  '**已完成，用时 8分14秒**',
  '',
  '## 结论',
  '',
  '**导出** 已实现。',
  '',
  '补充：`code`',
  '',
  '**已编辑 2 个文件 +10 -3**',
  '',
  '- `src/a.js` +7 -2',
  '- `docs/readme.md` +3 -1',
  '',
  '## 用户',
  '',
  '> 再试一次',
  '',
  '## 助手',
  '',
  '**处理失败**',
  '',
  '## 助手',
  '',
  '**进行中**',
  '',
  '生成中',
  '',
].join('\n'))

// Missing changed-files summaries omit the block without dropping the text.
const noChanges = T.buildView({
  version: 1,
  session: { id: 's1', title: '', cwd: null, createdAt: null },
  turns: [{ turn: 1, status: 'completed', durationMs: null, messages: [{ role: 'assistant', text: '回答' }], changesSeq: 9 }],
}, new Map([[9, null]]), { now: new Date(2026, 11, 18, 9, 5), t: tZh })
assert.equal(noChanges.title, '未命名会话')
assert.deepEqual(noChanges.meta, ['导出时间：2026-12-18 09:05'])
assert.equal(T.buildMarkdown(noChanges).includes('已编辑'), false)
assert.equal(T.buildMarkdown(noChanges).includes('**已完成**'), true)

// Inline Markdown becomes visible plain text without markers.
assert.equal(
  T.stripInlineMarkdown('**粗体** 和 *斜体* 与 ~~删除~~ 和 `a < b` 与 [链接](https://example.com/x) 与 ![图](x.png) 与 <https://example.com/y>'),
  '粗体 和 斜体 与 删除 和 a < b 与 链接 与 图 与 https://example.com/y',
)
assert.equal(T.stripInlineMarkdown('snake_case_name and 2 * 3'), 'snake_case_name and 2 * 3')
assert.equal(T.stripInlineMarkdown('\\*literal\\*'), '*literal*')
// Raw HTML stays literal text; Canvas draws it as characters and never interprets it.
assert.equal(T.stripInlineMarkdown('<script>alert(1)</script>'), '<script>alert(1)</script>')

// Markdown block parsing feeds the Canvas layout.
const parsedBlocks = T.parseMarkdownBlocks([
  '## 标题 <script>alert(1)</script>',
  '',
  '第一段',
  '第二行',
  '',
  '- 项 `a < b && c > d` 和 **粗体** 与 [链接](https://example.com/x)',
  '- 第二项',
  '',
  '```html',
  '<script>bad()</script>',
  '```',
  '',
  '| A | B |',
  '| --- | ---: |',
  '| 1 | 2 |',
  '',
  '> 引用',
  '',
  '~~删除~~ 与 *斜体* 与 ![图](x.png)',
].join('\n'))
assert.deepEqual(parsedBlocks.map(block => block.type), [
  'heading', 'paragraph', 'list', 'code', 'table', 'quote', 'paragraph',
])
assert.equal(parsedBlocks[0].level, 2)
assert.equal(parsedBlocks[2].ordered, false)
assert.deepEqual(parsedBlocks[2].items, [
  '项 `a < b && c > d` 和 **粗体** 与 [链接](https://example.com/x)',
  '第二项',
])
assert.equal(parsedBlocks[3].text, '<script>bad()</script>')
assert.deepEqual(parsedBlocks[4].aligns, ['left', 'right'])
assert.deepEqual(parsedBlocks[4].rows, [['1', '2']])
const nested = T.parseMarkdownBlocks('3. third\n   - child\n     - grand\n   - second\n4) fourth')
assert.equal(nested.length, 1)
assert.deepEqual(nested[0].itemMeta, [
  { level: 0, marker: 'ordered', number: 3, delimiter: '.' },
  { level: 1, marker: 'bullet', number: null, delimiter: '' },
  { level: 2, marker: 'bullet', number: null, delimiter: '' },
  { level: 1, marker: 'bullet', number: null, delimiter: '' },
  { level: 0, marker: 'ordered', number: 4, delimiter: ')' },
])

// Canvas layout uses measured widths only; no DOM, SVG or third-party renderer.
const stubMeasure = (text, fontSpec) => {
  const sizeMatch = /(\d+(?:\.\d+)?)px/u.exec(fontSpec)
  const size = sizeMatch === null ? 16 : Number(sizeMatch[1])
  let width = 0
  for (const ch of Array.from(String(text))) {
    width += /[\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u3000-\u303F]/u.test(ch)
      ? size
      : size * 0.55
  }
  return width
}
const layout = T.layoutExportView(view, stubMeasure)
assert.ok(layout.height > 500)
assert.ok(layout.ops.some(op => op.kind === 'text'))
assert.ok(layout.ops.some(op => op.kind === 'rect' && op.fill === T.COLORS.changesBg))
assert.ok(layout.ops.some(op => op.kind === 'line'))
const visibleText = layout.ops.filter(op => op.kind === 'text').map(op => op.text).join(' ')
for (const expected of [
  '导出 功能增强', '导出时间：2026-12-18 09:05', '工作目录：C:\\work',
  '用户', '请总结', '第二行', '已完成，用时 8分14秒', '结论', '导出 已实现。',
  '补充：code', '已编辑 2 个文件', '+10', '-3', 'src/a.js', '+7 -2',
  'docs/readme.md', '+3 -1', '再试一次', '处理失败', '进行中', '生成中',
]) {
  assert.ok(visibleText.includes(expected), `layout should draw ${expected}`)
}
assert.equal(visibleText.includes('**'), false)
assert.equal(visibleText.includes('## 结论'), false)

// Ordered-list start numbers and indentation survive the Canvas rendering path.
const nestedView = T.buildView({
  version: 1,
  session: { id: 'nested', title: 'Nested list', cwd: null, createdAt: null },
  turns: [{
    turn: 1,
    status: 'completed',
    durationMs: 1000,
    messages: [{ role: 'assistant', text: '3. third\n   - child\n   - second\n4) fourth' }],
    changesSeq: null,
  }],
})
const nestedOps = T.layoutExportView(nestedView, stubMeasure).ops.filter(op => op.kind === 'text')
const markerOps = nestedOps.filter(op => ['3.', '4)', '•'].includes(op.text))
assert.deepEqual(markerOps.map(op => op.text), ['3.', '•', '•', '4)'])
assert.ok(markerOps[1].x > markerOps[0].x, 'nested bullet is indented relative to its parent')
assert.equal(markerOps[1].x, markerOps[2].x, 'siblings at the same depth align')

// Long words and CJK split without losing characters; wide lines stay within bounds.
const longText = '这是一个很长的中文段落，用来检查 Canvas 的换行逻辑。\nSupercalifragilisticexpialidocious'
const wrapped = T.wrapPlainText(longText, 120, '400 16px sans-serif', stubMeasure)
assert.ok(wrapped.length > 4)
assert.equal(
  wrapped.join('').replace(/\s+/gu, ''),
  longText.replace(/\s+/gu, ''),
)
assert.ok(wrapped.every(line => stubMeasure(line, '400 16px sans-serif') <= 120))
assert.equal(
  T.wrapPlainText('  keep   spaces', 400, '400 13.5px monospace', stubMeasure, true)[0],
  '  keep   spaces',
)

// Changed-file normalization tolerates missing and invalid fields.
assert.equal(T.normalizeChanges(null), null)
assert.equal(T.normalizeChanges({ files: [] }), null)
assert.deepEqual(T.normalizeChanges({
  total: 1,
  files: [{ display: 'a.bin', added: 0, deleted: 0, binary: true }],
}), {
  total: 1,
  added: 0,
  deleted: 0,
  files: [{ path: 'a.bin', added: 0, deleted: 0, binary: true, oversized: false }],
})
const binaryView = T.buildView({
  version: 1,
  session: { id: 's', title: 'T', cwd: null, createdAt: null },
  turns: [{ turn: 1, status: 'completed', durationMs: 1000, messages: [{ role: 'assistant', text: 'x' }], changesSeq: 1 }],
}, new Map([[1, T.normalizeChanges({ total: 1, added: 0, deleted: 0, files: [{ display: 'a.bin', added: 0, deleted: 0, binary: true }] })]]), { t: tZh })
assert.equal(binaryView.turns[0].changes.files[0].stat, '二进制')

// ---------- document validation ----------

assert.equal(T.validateExportDocument(null), null)
assert.equal(T.validateExportDocument({ ok: true, document: { version: 2, turns: [] } }), null)
assert.equal(T.validateExportDocument({ ok: true, document: { version: 1, turns: 'bad' } }), null)
const validated = T.validateExportDocument({
  ok: true,
  document: {
    version: 1,
    session: { title: 'T' },
    turns: [
      {
        turn: 1,
        status: 'bogus',
        durationMs: -1,
        changesSeq: 5,
        messages: [
          { role: 'user', text: 'hi' },
          { role: 'tool', text: 'no' },
          { role: 'assistant', text: '   ' },
        ],
      },
      {
        turn: null,
        status: 'completed',
        messages: [{ role: 'assistant', text: 'loose' }],
        changesSeq: 5,
      },
    ],
  },
})
assert.deepEqual(validated.session, { id: '', title: 'T', cwd: null, createdAt: null })
assert.equal(validated.turns[0].status, 'completed')
assert.equal(validated.turns[0].durationMs, null)
assert.deepEqual(validated.turns[0].messages, [{ role: 'user', text: 'hi' }])
assert.equal(validated.turns[0].changesSeq, 5)
assert.equal(validated.turns[1].turn, null)
assert.equal(validated.turns[1].status, 'none')
assert.equal(validated.turns[1].changesSeq, null)

// ---------- controller transfers ----------

function makeDocument(overrides = {}) {
  return {
    version: 1,
    session: { id: 's1', title: '导出测试', cwd: 'C:/work', createdAt: 1 },
    turns: [{
      turn: 1,
      status: 'completed',
      durationMs: 494000,
      messages: [{ role: 'user', text: '问题' }, { role: 'assistant', text: '回答' }],
      changesSeq: 42,
    }],
    ...overrides,
  }
}

function fetcherFor({ document = makeDocument(), changesStatus = 200, changesBody, gate, fail } = {}) {
  const calls = []
  const fetcher = async (url, init = {}) => {
    calls.push({ url, signal: init.signal })
    if (gate !== undefined) await gate
    if (fail !== undefined) throw fail
    if (init.signal !== undefined && init.signal.aborted) {
      const error = new Error('Aborted')
      error.name = 'AbortError'
      throw error
    }
    if (url.startsWith('api/changes.summary?')) {
      if (changesStatus !== 200) return { ok: false, status: changesStatus, json: async () => ({}) }
      return {
        ok: true,
        status: 200,
        json: async () => changesBody ?? {
          turn: 1,
          cwd: 'C:/work',
          total: 2,
          added: 10,
          deleted: 3,
          files: [
            { path: '/work/src/a.js', display: 'src/a.js', added: 7, deleted: 2 },
            { path: '/work/docs/b.md', display: 'docs/b.md', added: 3, deleted: 1 },
          ],
        },
      }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, document }) }
  }
  return { fetcher, calls }
}

function makeClipboard({ available = true, deferred = false, rejectDeferred = false, rejectResolved = false } = {}) {
  const calls = { deferred: [], deferredBlobs: [], resolved: [] }
  return {
    calls,
    available: () => available,
    supportsDeferred: () => deferred,
    writeDeferred(mime, blobPromise) {
      calls.deferred.push({ mime })
      return blobPromise.then((blob) => {
        calls.deferredBlobs.push(blob)
        if (rejectDeferred) throw new Error('deferred rejected')
        return blob
      })
    },
    async writeResolved(result) {
      calls.resolved.push(result)
      if (rejectResolved) throw new Error('resolved rejected')
    },
  }
}

function controllerFor({ clipboard, fetcher, renderImage, now } = {}) {
  return T.createExportController({
    t: tZh,
    fetcher,
    renderImage: renderImage ?? (async () => new Blob(['png'], { type: 'image/png' })),
    clipboard: clipboard ?? makeClipboard({ deferred: true }),
    now: now ?? (() => new Date(2026, 11, 18, 9, 5)),
  })
}

// Deferred clipboard write: Markdown reaches the clipboard after both routes return.
{
  const clipboard = makeClipboard({ deferred: true })
  const { fetcher, calls } = fetcherFor()
  const controller = controllerFor({ clipboard, fetcher })
  const states = []
  const unsubscribe = controller.subscribe(state => states.push(state))
  await controller.run('s1', 'markdown')
  assert.equal(calls.length, 2)
  assert.ok(calls[0].url.startsWith('/ck-suite/session-export?session=s1'))
  assert.ok(calls[1].url.startsWith('api/changes.summary?sessionId=s1&seq=42'))
  assert.equal(clipboard.calls.deferred.length, 1)
  assert.equal(clipboard.calls.deferred[0].mime, 'text/plain')
  assert.equal(clipboard.calls.resolved.length, 0)
  assert.equal(clipboard.calls.deferredBlobs.length, 1)
  const text = await clipboard.calls.deferredBlobs[0].text()
  assert.ok(text.includes('# 导出测试'))
  assert.ok(text.includes('已完成，用时 8分14秒'))
  assert.ok(text.includes('已编辑 2 个文件 +10 -3'))
  assert.ok(text.includes('- `src/a.js` +7 -2'))
  assert.equal(controller.getState().busy, false)
  assert.equal(controller.getState().notice.key, 'toastMarkdown')
  assert.equal(controller.getState().notice.tone, 'success')
  assert.equal(states[states.length - 1], controller.getState())
  unsubscribe()
}

// Image fallback path: renderImage produces PNG bytes and writeResolved receives them.
{
  const clipboard = makeClipboard({ deferred: false })
  const { fetcher } = fetcherFor()
  let rendered = 0
  const controller = controllerFor({
    clipboard,
    fetcher,
    renderImage: async (view) => {
      rendered += 1
      assert.equal(view.title, '导出测试')
      return new Blob(['fake-png'], { type: 'image/png' })
    },
  })
  await controller.run('s1', 'image')
  assert.equal(rendered, 1)
  assert.equal(clipboard.calls.resolved.length, 1)
  assert.equal(clipboard.calls.resolved[0].mime, 'image/png')
  assert.equal(clipboard.calls.resolved[0].text, null)
  assert.equal(await clipboard.calls.resolved[0].blob.text(), 'fake-png')
  assert.equal(controller.getState().notice.key, 'toastImage')
  assert.equal(controller.getState().notice.tone, 'success')
}

// Deferred write rejection falls back to writing the resolved result.
{
  const clipboard = makeClipboard({ deferred: true, rejectDeferred: true })
  const { fetcher } = fetcherFor()
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(clipboard.calls.deferred.length, 1)
  assert.equal(clipboard.calls.resolved.length, 1)
  assert.equal(clipboard.calls.resolved[0].mime, 'text/plain')
  assert.ok(clipboard.calls.resolved[0].text.startsWith('# 导出测试'))
  assert.equal(controller.getState().notice.key, 'toastMarkdown')
}

// Resolved clipboard failure reports clipboardFailed, never success.
{
  const clipboard = makeClipboard({ available: true, deferred: false, rejectResolved: true })
  const { fetcher } = fetcherFor()
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(controller.getState().notice.key, 'errorClipboard')
  assert.equal(controller.getState().notice.tone, 'error')
  assert.equal(controller.getState().busy, false)
}

// Deferred write failure with a failing resolved fallback also reports clipboard error.
{
  const clipboard = makeClipboard({ deferred: true, rejectDeferred: true, rejectResolved: true })
  const { fetcher } = fetcherFor()
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(controller.getState().notice.key, 'errorClipboard')
  assert.equal(clipboard.calls.resolved.length, 1)
}

// Missing clipboard APIs fail before any fetch.
{
  const clipboard = makeClipboard({ available: false })
  const { fetcher, calls } = fetcherFor()
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(calls.length, 0)
  assert.equal(clipboard.calls.deferred.length, 0)
  assert.equal(controller.getState().notice.key, 'errorClipboard')
}

// Read errors map to errorRead and still settle busy.
{
  const clipboard = makeClipboard({ deferred: true })
  const { fetcher } = fetcherFor({ fail: new Error('network down') })
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(controller.getState().notice.key, 'errorRead')
  assert.equal(controller.getState().notice.tone, 'error')
  assert.equal(controller.getState().busy, false)
  assert.equal(clipboard.calls.resolved.length, 0)
}

// Empty document and malformed Host payloads do not produce a clipboard write.
{
  const clipboard = makeClipboard({ deferred: true })
  const { fetcher } = fetcherFor({ document: makeDocument({ turns: [] }) })
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(controller.getState().notice.key, 'errorEmpty')
  assert.equal(clipboard.calls.resolved.length, 0)

  const badFetcher = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, document: { version: 9 } }) })
  const badClipboard = makeClipboard({ deferred: true })
  const bad = controllerFor({ clipboard: badClipboard, fetcher: badFetcher })
  await bad.run('s1', 'markdown')
  assert.equal(bad.getState().notice.key, 'errorRead')
}

// Renderer failures keep their specific error notices.
for (const [code, key] of [['too-large', 'errorTooLarge'], ['render', 'errorRender']]) {
  const clipboard = makeClipboard({ deferred: true })
  const { fetcher } = fetcherFor()
  const controller = controllerFor({
    clipboard,
    fetcher,
    renderImage: async () => {
      const error = new Error(code)
      error.name = 'ExportError'
      error.code = code
      throw error
    },
  })
  await controller.run('s1', 'image')
  assert.equal(controller.getState().notice.key, key)
  assert.equal(controller.getState().notice.tone, 'error')
  assert.equal(controller.getState().busy, false)
}

// Changed-file summary failure only omits the changes block.
{
  const clipboard = makeClipboard({ deferred: false })
  const { fetcher, calls } = fetcherFor({ changesStatus: 500 })
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  assert.equal(calls.length, 2)
  assert.equal(clipboard.calls.resolved.length, 1)
  const text = clipboard.calls.resolved[0].text
  assert.ok(text.includes('回答'))
  assert.equal(text.includes('已编辑'), false)
  assert.equal(controller.getState().notice.key, 'toastMarkdown')
}

// Only one export runs at a time; a second request joins the pending operation.
{
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const clipboard = makeClipboard({ deferred: false })
  const { fetcher, calls } = fetcherFor({ gate })
  const controller = controllerFor({ clipboard, fetcher })
  const first = controller.run('s1', 'markdown')
  const second = controller.run('s1', 'image')
  assert.equal(first, second)
  assert.equal(controller.getState().busy, true)
  release()
  await first
  assert.equal(calls.filter(call => call.url.startsWith('/ck-suite/session-export')).length, 1)
  assert.equal(clipboard.calls.resolved.length, 1)
  assert.equal(clipboard.calls.resolved[0].mime, 'text/plain')
  assert.equal(controller.getState().notice.key, 'toastMarkdown')
  assert.equal(controller.getState().busy, false)
}

// Disposal aborts the in-flight read and suppresses a late notice.
{
  let aborted = false
  const fetcher = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      aborted = true
      const error = new Error('Aborted')
      error.name = 'AbortError'
      reject(error)
    })
  })
  const clipboard = makeClipboard({ deferred: false })
  const controller = controllerFor({ clipboard, fetcher })
  const running = controller.run('s1', 'markdown')
  await Promise.resolve()
  await controller.dispose()
  await running
  assert.equal(aborted, true)
  assert.equal(controller.getState().notice, null)
  assert.equal(controller.getState().busy, true)
  await controller.run('s1', 'markdown')
  assert.equal(clipboard.calls.resolved.length, 0)
  assert.equal(controller.getState().notice, null)
}

// Dismiss only clears the notice with the same sequence.
{
  const clipboard = makeClipboard({ deferred: false })
  const { fetcher } = fetcherFor()
  const controller = controllerFor({ clipboard, fetcher })
  await controller.run('s1', 'markdown')
  const notice = controller.getState().notice
  controller.dismiss(notice.seq + 1)
  assert.equal(controller.getState().notice, notice)
  controller.dismiss(notice.seq)
  assert.equal(controller.getState().notice, null)
assert.equal(controller.getState().busy, false)
}

// Plugin wiring: locale, controller lifecycle, header button and overlay slots.
{
  const registrations = []
  const effects = []
  const fakeCtx = {
    locale: {
      bind: () => (key) => T.DICT.zh[key] ?? key,
      register(ns, dict) {
        registrations.push({ kind: 'locale', ns, dict })
        return () => registrations.push({ kind: 'locale-dispose', ns })
      },
    },
    effect(factory, label) {
      effects.push({ label, dispose: factory() })
      return () => {}
    },
    slots: {
      inject(name, factory) {
        registrations.push({ kind: 'inject', name })
        return factory()
      },
      register(options, component) {
        registrations.push({ kind: 'slot', options, component })
        return () => registrations.push({ kind: 'slot-dispose', id: options.id })
      },
    },
  }
  mod.apply(fakeCtx)
  assert.deepEqual(registrations.filter(r => r.kind === 'locale').map(r => [r.ns, r.dict.zh, r.dict.en]), [
    ['session-export', T.DICT.zh, T.DICT.en],
  ])
  assert.deepEqual(registrations.filter(r => r.kind === 'slot').map(r => [r.options.name, r.options.id, r.options.order]), [
    ['conversation.session.header.utilities', 'session-export', -20],
    ['shell.overlay', 'session-export.menu', 110],
    ['shell.overlay', 'session-export.toast', 120],
  ])
  assert.deepEqual(effects.map(effect => effect.label), [
    'session-export: client locale',
    'session-export: controller lifecycle',
  ])
  const headerSlot = registrations.find(r => r.kind === 'slot')
  const wrapper = headerSlot.component({ sessionId: 's1' })
  assert.equal(wrapper.args[0], T.ExportButton)
  const renderedButton = wrapper.args[0](wrapper.args[1])
  assert.equal(renderedButton.args[0], 'div')
  const button = renderedButton.args[2]
  assert.equal(button.args[0], 'button')
  assert.equal(button.args[1]['aria-haspopup'], 'menu')
  assert.equal(button.args[1]['aria-expanded'], false)
  assert.equal(button.args[1].disabled, false)
  assert.equal(button.args[2], '导出会话')
  assert.equal(wrapper.args[0]({ ...wrapper.args[1], sessionId: '' }), null)
  assert.equal(typeof effects[0].dispose, 'function')
  effects[0].dispose()
  assert.ok(registrations.some(r => r.kind === 'locale-dispose'))
  await effects[1].dispose()
}

// Image rendering cannot run without a browser document; it fails with render.
{
  await assert.rejects(() => T.renderLongImageBlob(view), error => error?.code === 'render')
}

// The same header menu also drives the deterministic handoff summary.
{
  const clipboard = makeClipboard({ deferred: false })
  const calls = []
  const summaryFetcher = async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body) })
    return { ok: true, status: 200, json: async () => ({ ok: true, markdown: '# 会话交接\n\n- 范围：当前有效会话\n' }) }
  }
  const controller = controllerFor({ clipboard, fetcher: summaryFetcher })
  await controller.runSummary('s1', 'generate')
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.startsWith('/ck-suite/session-summary?session=s1'))
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { action: 'generate' })
  assert.equal(clipboard.calls.resolved.length, 1)
  assert.ok(clipboard.calls.resolved[0].text.includes('# 会话交接'))
  assert.equal(controller.getState().notice.key, 'toastSummaryCopied')
  assert.equal(controller.getState().notice.tone, 'success')
}
{
  const clipboard = makeClipboard({ available: false })
  const controller = controllerFor({
    clipboard,
    fetcher: async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body), { action: 'handoff' })
      return { ok: true, status: 200, json: async () => ({ ok: true, file: '/managed/handoffs/s1.md' }) }
    },
  })
  await controller.runSummary('s1', 'handoff')
  assert.equal(controller.getState().notice.key, 'toastSummarySaved')
  assert.deepEqual(controller.getState().notice.params, { path: '/managed/handoffs/s1.md' })
  assert.equal(clipboard.calls.resolved.length, 0, 'saving a Host handoff file does not require clipboard access')
}
{
  const controller = controllerFor({
    clipboard: makeClipboard({ available: false }),
    fetcher: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  })
  await controller.runSummary('s1', 'handoff')
  assert.equal(controller.getState().notice.key, 'errorSummaryUnavailable')
  assert.equal(controller.getState().notice.tone, 'error')
}

// Interleaved user/assistant messages keep durable order in both renderings.
{
  const interleaved = T.buildView({
    version: 1,
    session: { id: 's1', title: 'Steer', cwd: null, createdAt: null },
    turns: [{
      turn: 1, status: 'completed', durationMs: 1000, changesSeq: null,
      messages: [
        { role: 'user', text: 'U1' },
        { role: 'assistant', text: 'A1' },
        { role: 'user', text: 'U2' },
        { role: 'assistant', text: 'A2' },
      ],
    }],
  }, new Map(), { now: new Date(2026, 11, 18, 9, 5), t: tEn })
  assert.deepEqual(interleaved.turns[0].messages.map(item => item.role), ['user', 'assistant', 'user', 'assistant'])
  const md = T.buildMarkdown(interleaved)
  const order = ['U1', 'A1', 'U2', 'A2'].map(text => md.indexOf(text))
  assert.ok(order.every(index => index >= 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Markdown keeps U1 A1 U2 A2 order')
  assert.equal((md.match(/^## User$/gmu) ?? []).length, 2)
  assert.equal((md.match(/^## Assistant$/gmu) ?? []).length, 2)
  assert.ok(md.indexOf('**Completed in') < md.indexOf('A1'))
  const ops = T.layoutExportView(interleaved, stubMeasure)
  const texts = ops.ops.filter(op => op.kind === 'text').map(op => op.text)
  // Layout ops are emitted top-to-bottom; text-op order is the drawn order.
  const positions = ['U1', 'A1', 'U2', 'A2'].map(text => texts.indexOf(text))
  assert.ok(positions.every(index => index >= 0), 'all messages drawn')
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'Canvas keeps U1 A1 U2 A2 order')

  // A failed turn with no text still renders the failure status in both outputs.
  const emptyFailure = T.buildView({
    version: 1,
    session: { id: 's1', title: 'Empty failure', cwd: null, createdAt: null },
    turns: [{ turn: 1, status: 'failed', durationMs: null, messages: [], changesSeq: null }],
  }, new Map(), { t: tZh })
  assert.equal(emptyFailure.turns.length, 1)
  assert.equal(T.buildMarkdown(emptyFailure).includes('**处理失败**'), true)
  const failureTexts = T.layoutExportView(emptyFailure, stubMeasure).ops.filter(op => op.kind === 'text').map(op => op.text)
  assert.ok(failureTexts.includes('处理失败'), 'Canvas draws the failure status')
}

console.log('OK — session-export client checks passed')
