/**
 * Host-side branch checks for @local/dsh-svg-figure.
 *
 * Runs outside a Host: Cordis services are stubbed so the tool's real execute()
 * path is exercised (argument handling, containment, sanitize, archive write).
 *
 * Run: node plugins/svg-figure/test/svg-figure.mjs
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sanitizeSvg } from '../../../shared/svg.js'

const mod = await import(new URL('../index.js', import.meta.url).href)

let failures = 0
async function check(name, run) {
  try {
    await run()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures += 1
    console.log(`FAIL ${name}\n  ${error && error.stack ? error.stack : error}`)
  }
}

function harness(cwd, { signal, session = {} } = {}) {
  mkdirSync(cwd, { recursive: true })
  let tool
  const ctx = {
    get(name) {
      if (name === 'workingDirectory') {
        return { get: () => cwd, defaultDirectory: cwd }
      }
      return undefined
    },
    effect(factory) {
      factory()
      return () => {}
    },
    systemPrompt: { section: () => () => {} },
    tools: {
      register(definition) {
        tool = definition
        return () => {}
      },
    },
  }
  mod.apply(ctx)
  return {
    tool,
    exec: { agent: { session }, signal },
  }
}

async function codeOf(promise) {
  try {
    await promise
  } catch (error) {
    return error.code
  }
  return undefined
}

const root = mkdtempSync(join(tmpdir(), 'dsh-svg-figure-'))
try {
  // ---------------------------------------------------------------- sanitizer
  await check('sanitizer: script, onload, foreignObject and external href are dropped', () => {
    const dirty = '<svg onload="alert(1)"><script>alert(1)</script>'
      + '<foreignObject><div>x</div></foreignObject>'
      + '<a xlink:href="https://example.com">x</a><rect width="10" height="10"/></svg>'
    const clean = sanitizeSvg(dirty)
    assert.ok(clean.includes('<svg'))
    assert.ok(clean.includes('<rect'))
    assert.ok(!clean.includes('script'))
    assert.ok(!clean.includes('onload'))
    assert.ok(!clean.includes('foreignObject'))
    assert.ok(!clean.includes('example.com'))
  })

  await check('sanitizer: encoded javascript: still removed', () => {
    const clean = sanitizeSvg('<svg><rect style="fill:java&#115;cript:alert(1)"/></svg>')
    assert.ok(!clean.includes('javascript'))
  })

  await check('sanitizer: bare & in text becomes &amp;', () => {
    assert.equal(
      sanitizeSvg('<svg><text>A & B</text></svg>'),
      '<svg><text>A &amp; B</text></svg>',
    )
    assert.equal(
      sanitizeSvg('<svg><text>1 &lt; 2 &amp; 3</text></svg>'),
      '<svg><text>1 &lt; 2 &amp; 3</text></svg>',
    )
  })

  await check('sanitizer: <style> CSS loses active URLs and imports', () => {
    const clean = sanitizeSvg(
      '<svg><style>.x{fill:url(http://evil/x);stroke:red}@import url(x);</style><rect class="x"/></svg>',
    )
    assert.ok(clean.includes('<style>'))
    assert.ok(!clean.includes('url(http'))
    assert.ok(!clean.includes('@import'))
    assert.ok(clean.includes('stroke:red'))
  })

  await check('sanitizer: use / symbol / fragment href survive', () => {
    const clean = sanitizeSvg('<svg><defs><symbol id="s"><rect/></symbol></defs>'
      + '<use href="#s"/><a xlink:href="#s">x</a></svg>')
    assert.ok(clean.includes('<use href="#s"/>'))
    assert.ok(clean.includes('<symbol'))
    assert.ok(clean.includes('<a xlink:href="#s">'))
  })

  await check('sanitizer: non-svg root is rejected', () => {
    assert.equal(sanitizeSvg('<div xmlns="http://www.w3.org/1999/xhtml">x</div>'), '')
  })

  await check('sanitizer: Host and Client whitelists stay in sync', () => {
    const host = readFileSync(new URL('../../../shared/svg.js', import.meta.url), 'utf8')
    const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    const extract = (source, name) => {
      const match = new RegExp(`${name}\\s*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`).exec(source)
      assert.ok(match, `${name} not found`)
      return new Set(Array.from(match[1].matchAll(/'([^']+)'/g), (item) => item[1]))
    }
    for (const name of ['ALLOWED_TAGS', 'ALLOWED_ATTRS']) {
      assert.deepEqual([...extract(host, name)].sort(), [...extract(client, name)].sort(), name)
    }
  })

  // ---------------------------------------------------------------- execute
  await check('execute: inline source is archived and result is structured', async () => {
    const cwd = join(root, 'inline')
    const { tool, exec } = harness(cwd)
    const value = await tool.execute({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>x</script><rect width="1" height="1"/></svg>',
    }, exec)
    assert.equal(typeof value, 'object')
    assert.equal(value.path, '')
    assert.match(value.archived, /^\.figures\/fig-/u)
    assert.ok(Number.isInteger(value.bytes) && value.bytes > 0)
    assert.equal(value.source, '')
    const dir = join(cwd, '.figures')
    assert.equal(readdirSync(dir).length, 1)
    const archived = readFileSync(join(dir, value.archived.slice('.figures/'.length)), 'utf8')
    assert.ok(archived.includes('<rect'))
    assert.ok(!archived.includes('<script'))
  })

  await check('execute: model-visible render text carries no SVG body', async () => {
    const { tool } = harness(root)
    const text = tool.output.render({}, {
      path: 'a.svg', archived: '.figures/fig-x.svg', bytes: 12, source: '<svg>secret</svg>',
    })[0].text
    assert.match(text, /^图已渲染：\.figures\/fig-x\.svg（/u)
    assert.ok(!text.includes('<svg'))
  })

  await check('execute: presentationMeta exposes bounded source', async () => {
    const { tool } = harness(root)
    const meta = tool.output.presentationMeta({}, {
      path: 'a.svg', archived: '.figures/fig-x.svg', bytes: 12, source: '<svg><rect/></svg>',
    })
    assert.deepEqual(meta, {
      archived: '.figures/fig-x.svg', bytes: 12, source: '<svg><rect/></svg>',
    })
  })

  await check('execute: absolute path => PATH_OUTSIDE_WORKSPACE', async () => {
    const { tool, exec } = harness(root)
    assert.equal(await codeOf(tool.execute({ path: join(root, 'x.svg') }, exec)), 'PATH_OUTSIDE_WORKSPACE')
  })

  await check('execute: .. traversal => PATH_OUTSIDE_WORKSPACE', async () => {
    const { tool, exec } = harness(root)
    assert.equal(await codeOf(tool.execute({ path: '..\\outside.svg' }, exec)), 'PATH_OUTSIDE_WORKSPACE')
  })

  await check('execute: missing file => SVG_NOT_FOUND', async () => {
    const { tool, exec } = harness(join(root, 'missing'))
    assert.equal(await codeOf(tool.execute({ path: 'nope.svg' }, exec)), 'SVG_NOT_FOUND')
  })

  await check('execute: non-.svg file => SVG_REJECTED', async () => {
    const cwd = join(root, 'ext')
    const { tool, exec } = harness(cwd)
    writeFileSync(join(cwd, 'a.txt'), '<svg><rect/></svg>', 'utf8')
    assert.equal(await codeOf(tool.execute({ path: 'a.txt' }, exec)), 'SVG_REJECTED')
  })

  await check('execute: both svg and path => ARGS_CONFLICT', async () => {
    const { tool, exec } = harness(root)
    assert.equal(await codeOf(tool.execute({ svg: '<svg/>', path: 'a.svg' }, exec)), 'ARGS_CONFLICT')
  })

  await check('execute: path mode provides bounded source for the card', async () => {
    const cwd = join(root, 'echo')
    const { tool, exec } = harness(cwd)
    writeFileSync(join(cwd, 'a.svg'), '<svg><circle r="1"/></svg>', 'utf8')
    const value = await tool.execute({ path: 'a.svg' }, exec)
    assert.equal(value.path, 'a.svg')
    assert.ok(value.source.includes('<svg><circle r="1"/></svg>'))
  })

  await check('execute: size limit counts UTF-8 bytes => SVG_TOO_LARGE', async () => {
    const { tool, exec } = harness(root)
    const huge = '<svg><text>' + '图'.repeat(400_000) + '</text></svg>'
    assert.equal(await codeOf(tool.execute({ svg: huge }, exec)), 'SVG_TOO_LARGE')
  })

  await check('execute: preview limit counts UTF-8 bytes', async () => {
    const cwd = join(root, 'echo-bytes')
    const { tool, exec } = harness(cwd)
    const body = '图'.repeat(200_000) // 200k code units, ~600k bytes
    writeFileSync(join(cwd, 'big.svg'), `<svg><text>${body}</text></svg>`, 'utf8')
    const value = await tool.execute({ path: 'big.svg' }, exec)
    assert.match(value.archived, /^\.figures\//u)
    assert.equal(value.source, '')
  })

  await check('execute: aborted signal throws AbortError before any write', async () => {
    const cwd = join(root, 'abort')
    const controller = new AbortController()
    controller.abort(new Error('cancelled by test'))
    const { tool, exec } = harness(cwd, { signal: controller.signal })
    await assert.rejects(
      () => tool.execute({ svg: '<svg><rect/></svg>' }, exec),
      (error) => error.name === 'AbortError',
    )
    assert.throws(() => readdirSync(join(cwd, '.figures')))
  })

  await check('execute: falls back to workingDirectory.defaultDirectory', async () => {
    const cwd = join(root, 'default-dir')
    const { tool, exec } = harness(cwd, { session: undefined })
    const value = await tool.execute({ svg: '<svg><rect/></svg>' }, exec)
    assert.match(value.archived, /^\.figures\//u)
    assert.equal(readdirSync(join(cwd, '.figures')).length, 1)
  })
} finally {
  rmSync(root, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
