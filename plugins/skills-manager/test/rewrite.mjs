/**
 * Host pure-function regressions for @local/skills-manager.
 * These run outside a Host: only the two exported helpers are exercised.
 *
 * Run: node plugins/skills-manager/test/rewrite.mjs
 */
const PLUGIN = new URL('../index.js', import.meta.url).href
const { rewriteEnabled, readRoots, isWritableFile } = await import(PLUGIN)

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    console.log(`ok   ${name}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
  }
}
function rejects(name, fn, fragment) {
  try {
    fn()
  } catch (error) {
    check(name, typeof error?.message === 'string' && error.message.includes(fragment), true)
    return
  }
  check(name, 'did not throw', `error containing ${fragment}`)
}

// 1. Both keys change, body and siblings stay verbatim.
{
  const input = ['---', 'name: demo', 'description: Demo',
    'disable-model-invocation: true', 'user-invocable: false', '---', '', 'Body line', ''].join('\n')
  const expected = ['---', 'name: demo', 'description: Demo',
    'disable-model-invocation: false', 'user-invocable: true', '---', '', 'Body line', ''].join('\n')
  check('enable rewrites both invocation keys', rewriteEnabled(input, true), expected)
  check('disable restores the original values', rewriteEnabled(expected, false), input)
}

// 2. CRLF files keep their line endings.
{
  const input = ['---', 'disable-model-invocation: true', 'user-invocable: false', '---', 'body'].join('\r\n')
  const expected = ['---', 'disable-model-invocation: false', 'user-invocable: true', '---', 'body'].join('\r\n')
  check('CRLF line endings are preserved', rewriteEnabled(input, true), expected)
}

// 3. Trailing comments survive, including tabs and multi-space gaps.
{
  const input = ['---',
    'disable-model-invocation: true   # keep me',
    'user-invocable: false\t# tab comment',
    '---', 'body'].join('\n')
  const expected = ['---',
    'disable-model-invocation: false   # keep me',
    'user-invocable: true\t# tab comment',
    '---', 'body'].join('\n')
  check('inline comments and their spacing are preserved', rewriteEnabled(input, true), expected)
}

// 4. A # inside a quoted value is data, not a comment.
{
  const input = ['---', 'disable-model-invocation: "true # x"', '---', 'body'].join('\n')
  const expected = ['---', 'user-invocable: false', 'disable-model-invocation: true', '---', 'body'].join('\n')
  check('quoted hash is not mistaken for a comment', rewriteEnabled(input, false), expected)
}

// 5. Missing keys are inserted at the top of the frontmatter.
{
  const input = ['---', 'name: demo', 'description: Demo', '---', 'body'].join('\n')
  const expected = ['---', 'user-invocable: false', 'disable-model-invocation: true',
    'name: demo', 'description: Demo', '---', 'body'].join('\n')
  check('missing keys are inserted', rewriteEnabled(input, false), expected)
}

// 6. An indented same-name key is not the top-level policy field.
{
  const input = ['---', 'name: demo',
    'meta:', '  disable-model-invocation: true',
    'disable-model-invocation: true', 'user-invocable: false', '---', 'body'].join('\n')
  const expected = ['---', 'name: demo',
    'meta:', '  disable-model-invocation: true',
    'disable-model-invocation: false', 'user-invocable: true', '---', 'body'].join('\n')
  check('nested same-name keys are left alone', rewriteEnabled(input, true), expected)
}

// 7. Malformed frontmatter is rejected without writing.
rejects('missing opening --- is rejected',
  () => rewriteEnabled('name: demo\n---\nbody', true), 'frontmatter')
rejects('missing closing --- is rejected',
  () => rewriteEnabled('---\nname: demo\nbody', true), '结束的 ---')

// 8. readRoots matches the namespace exactly and drops empty/non-string entries.
{
  const ctx = {
    settings: {
      describe: () => [
        { ns: 'other', value: { customSkillDirs: ['/wrong'] }, revision: 1 },
        { ns: 'skill-filesystem-2', value: { customSkillDirs: ['/also-wrong'] }, revision: 2 },
        { ns: 'skill-filesystem', value: { customSkillDirs: ['/a', '', 3, '/b'] }, revision: 7 },
      ],
    },
  }
  check('readRoots selects the exact namespace and cleans entries', readRoots(ctx), {
    ns: 'skill-filesystem', customSkillDirs: ['/a', '/b'], revision: 7,
  })
}

// 9. No matching row, no settings service, and a throwing describe all degrade to empty.
check('readRoots without a matching row',
  readRoots({ settings: { describe: () => [{ ns: 'other', value: {}, revision: 0 }] } }),
  { ns: '', customSkillDirs: [] })
check('readRoots without the settings service', readRoots({}), { ns: '', customSkillDirs: [] })
check('readRoots when describe throws',
  readRoots({ settings: { describe: () => { throw new Error('down') } } }),
  { ns: '', customSkillDirs: [] })

// 10. Writability is probed on the file, not inferred from the source label.
{
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'skills-manager-'))
  const file = join(dir, 'SKILL.md')
  await writeFile(file, '---\nname: demo\n---\n')
  check('a writable instruction file is toggleable', await isWritableFile(file), true)
  check('a missing file is not toggleable', await isWritableFile(join(dir, 'gone.md')), false)
  check('a virtual skill without a path is not toggleable', await isWritableFile(''), false)
  check('a non-string path is not toggleable', await isWritableFile(undefined), false)
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
