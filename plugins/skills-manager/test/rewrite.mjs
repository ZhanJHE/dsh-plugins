/**
 * Host pure-function regressions for @local/skills-manager.
 * These run outside a Host: YAML frontmatter rewriting, effective-policy
 * reading, writability probes and read-only root discovery.
 *
 * Run: node plugins/skills-manager/test/rewrite.mjs
 */
const PLUGIN = new URL('../index.js', import.meta.url).href
const { rewriteInvocation, rewriteEnabled, readInvocationPolicy, readRoots, isWritableFile } = await import(PLUGIN)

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
    check(name, typeof error?.message === 'string' && error.message.includes(fragment)
      && (error.publicMessage === error.message || error.publicMessage === undefined),
    true)
    return
  }
  check(name, 'did not throw', `error containing ${fragment}`)
}

// 1. Both keys change through the legacy helper; body and siblings stay verbatim.
{
  const input = ['---', 'name: demo', 'description: Demo',
    'disable-model-invocation: true', 'user-invocable: false', '---', '', 'Body line', ''].join('\n')
  const expected = ['---', 'name: demo', 'description: Demo',
    'disable-model-invocation: false', 'user-invocable: true', '---', '', 'Body line', ''].join('\n')
  check('enable rewrites both invocation keys', rewriteEnabled(input, true), expected)
  check('disable restores the original values', rewriteEnabled(expected, false), input)
}

// 2. Each invocation switch changes only its own key.
{
  const input = ['---', 'name: demo',
    'disable-model-invocation: true', 'user-invocable: false', '---', 'body'].join('\n')
  const modelOnly = rewriteInvocation(input, { modelInvocable: true })
  check('model-only change leaves user-invocable untouched', modelOnly, ['---', 'name: demo',
    'disable-model-invocation: false', 'user-invocable: false', '---', 'body'].join('\n'))
  const userOnly = rewriteInvocation(input, { userInvocable: true })
  check('user-only change leaves disable-model-invocation untouched', userOnly, ['---', 'name: demo',
    'disable-model-invocation: true', 'user-invocable: true', '---', 'body'].join('\n'))
  check('readInvocationPolicy sees the independent booleans',
    readInvocationPolicy(userOnly), { modelInvocable: false, userInvocable: true })
  check('all four combinations are representable', [false, true].flatMap(modelInvocable =>
    [false, true].map(userInvocable => {
      const out = rewriteInvocation(modelOnly, { modelInvocable, userInvocable })
      return [modelInvocable, userInvocable, readInvocationPolicy(out)]
    })).every(([modelInvocable, userInvocable, policy]) =>
    policy.modelInvocable === modelInvocable && policy.userInvocable === userInvocable), true)
  check('setting the current value again is a byte-for-byte no-op',
    rewriteInvocation(modelOnly, { modelInvocable: true }), modelOnly)
}

// 3. CRLF files keep their line endings and body bytes.
{
  const input = ['---', 'disable-model-invocation: true', 'user-invocable: false', '---', 'body'].join('\r\n')
  const expected = ['---', 'disable-model-invocation: false', 'user-invocable: true', '---', 'body'].join('\r\n')
  check('CRLF line endings are preserved', rewriteEnabled(input, true), expected)
}

// 4. Trailing comments, tabs and multi-space gaps survive.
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

// 5. Null invocation values are filled at their exact YAML position.
{
  const input = ['---', 'name: demo', 'disable-model-invocation:', 'user-invocable:', '---', 'body'].join('\n')
  const expected = ['---', 'name: demo', 'disable-model-invocation: false', 'user-invocable: true', '---', 'body'].join('\n')
  const out = rewriteInvocation(input, { modelInvocable: true, userInvocable: true })
  check('empty null values gain a space and legal booleans', out, expected)
  check('empty null values parse as the requested policy', readInvocationPolicy(out),
    { modelInvocable: true, userInvocable: true })

  const spaced = ['---',
    'disable-model-invocation:   # keep me',
    'user-invocable:\t# tab comment',
    '---', 'body'].join('\n')
  const spacedExpected = ['---',
    'disable-model-invocation: true   # keep me',
    'user-invocable: false\t# tab comment',
    '---', 'body'].join('\n')
  const spacedOut = rewriteInvocation(spaced, { modelInvocable: false, userInvocable: false })
  check('null insertion keeps the existing comment gap', spacedOut, spacedExpected)
  check('null insertion with comments parses', readInvocationPolicy(spacedOut),
    { modelInvocable: false, userInvocable: false })

  const explicit = ['---', 'disable-model-invocation: ~', 'user-invocable: null # c', '---', 'body'].join('\n')
  const explicitOut = rewriteInvocation(explicit, { modelInvocable: true, userInvocable: true })
  check('explicit YAML null tokens are replaced in place', explicitOut,
    ['---', 'disable-model-invocation: false', 'user-invocable: true # c', '---', 'body'].join('\n'))
}

// 6. Quoted hashes are not comments, and invalid boolean spellings are rejected.
{
  const input = ['---', 'disable-model-invocation: "false"', 'user-invocable: true', '---', 'body'].join('\n')
  check('a quoted boolean is recognized then normalized when changed',
    rewriteInvocation(input, { modelInvocable: false }),
    ['---', 'disable-model-invocation: true', 'user-invocable: true', '---', 'body'].join('\n'))
  rejects('a quoted value that is not a boolean is rejected, not guessed as a comment',
    () => rewriteInvocation(['---', 'disable-model-invocation: "true # x"', '---', 'body'].join('\n'),
      { modelInvocable: true }), '必须是布尔值')
  rejects('unknown boolean spelling is rejected',
    () => rewriteInvocation(['---', 'disable-model-invocation: maybe', '---', 'body'].join('\n'),
      { modelInvocable: false }), '必须是布尔值')
  rejects('a mapping value is not a boolean scalar',
    () => rewriteInvocation(['---', 'user-invocable:', '  nested: true', '---', 'body'].join('\n'),
      { userInvocable: true }), '布尔标量')
}

// 7. Loose DSH boolean words decode correctly and are normalized only when changed.
{
  const input = ['---', 'disable-model-invocation: off', 'user-invocable: YES', '---', 'body'].join('\n')
  check('loose boolean words decode like DSH',
    readInvocationPolicy(input), { modelInvocable: true, userInvocable: true })
  const changed = rewriteInvocation(input, { modelInvocable: false })
  check('only the changed loose scalar is normalized', changed,
    ['---', 'disable-model-invocation: true', 'user-invocable: YES', '---', 'body'].join('\n'))
  check('the untouched loose scalar still resolves to the same value',
    readInvocationPolicy(changed), { modelInvocable: false, userInvocable: true })
}

// 8. Missing keys are inserted at the top with the file's newline and root indent.
{
  const input = ['---', 'name: demo', 'description: Demo', '---', 'body'].join('\n')
  const expected = ['---', 'user-invocable: false', 'disable-model-invocation: true',
    'name: demo', 'description: Demo', '---', 'body'].join('\n')
  check('missing keys are inserted at the top', rewriteEnabled(input, false), expected)

  const crlf = ['---', 'name: demo', '---', 'body'].join('\r\n')
  check('inserted lines use CRLF', rewriteInvocation(crlf, { userInvocable: false }),
    ['---', 'user-invocable: false', 'name: demo', '---', 'body'].join('\r\n'))

  const indented = ['---', '  name: demo', '  description: Demo', '---', 'body'].join('\n')
  const indentedOut = rewriteInvocation(indented, { userInvocable: false })
  check('inserted lines use the root mapping indentation', indentedOut,
    ['---', '  user-invocable: false', '  name: demo', '  description: Demo', '---', 'body'].join('\n'))
  check('indented insertion still parses', readInvocationPolicy(indentedOut),
    { modelInvocable: true, userInvocable: false })
}

// 9. An indented same-name key belongs to another mapping and is left alone.
{
  const input = ['---', 'name: demo',
    'meta:', '  disable-model-invocation: true', '  user-invocable: false',
    'disable-model-invocation: true', 'user-invocable: false', '---', 'body'].join('\n')
  const expected = ['---', 'name: demo',
    'meta:', '  disable-model-invocation: true', '  user-invocable: false',
    'disable-model-invocation: false', 'user-invocable: true', '---', 'body'].join('\n')
  check('nested same-name keys are left alone', rewriteEnabled(input, true), expected)
}

// 10. Unsafe YAML structures are rejected with readable errors.
{
  const duplicate = ['---', 'name: demo', 'user-invocable: true', 'user-invocable: false', '---', 'body'].join('\n')
  rejects('duplicate top-level keys are rejected', () => rewriteInvocation(duplicate, { modelInvocable: true }), '重复')
  rejects('an anchored/aliased invocation is rejected',
    () => rewriteInvocation(['---', 'disable-model-invocation: &flag true', 'user-invocable: *flag', '---', 'body'].join('\n'),
      { modelInvocable: true }), '锚点或别名')
  rejects('an anchor anywhere in the frontmatter is rejected',
    () => rewriteInvocation(['---', 'meta: &m', '  owner: nobody', 'user-invocable: true', '---', 'body'].join('\n'),
      { userInvocable: false }), '锚点或别名')
  rejects('a flow-style root mapping is rejected',
    () => rewriteInvocation(['---', '{name: demo, disable-model-invocation: true}', '---', 'body'].join('\n'),
      { modelInvocable: true }), '流式映射')
  rejects('scalar frontmatter is rejected',
    () => rewriteInvocation(['---', 'hello', '---', 'body'].join('\n'), { modelInvocable: true }), '块式 YAML 映射')
  rejects('a sequence root is rejected',
    () => rewriteInvocation(['---', '- a', '- b', '---', 'body'].join('\n'), { modelInvocable: true }), '块式 YAML 映射')
  rejects('invalid YAML syntax is rejected',
    () => rewriteInvocation(['---', 'name: [demo', '---', 'body'].join('\n'), { modelInvocable: true }), 'YAML')
}

// 11. Malformed frontmatter and invalid patches are rejected before any rewrite.
rejects('missing opening --- is rejected',
  () => rewriteEnabled('name: demo\n---\nbody', true), 'frontmatter')
rejects('missing closing --- is rejected',
  () => rewriteEnabled('---\nname: demo\nbody', true), '结束的 ---')
rejects('non-boolean patch values are rejected',
  () => rewriteInvocation(['---', 'name: demo', '---', 'body'].join('\n'), { modelInvocable: 'false' }), '必须是布尔值')
rejects('an empty patch is rejected',
  () => rewriteInvocation(['---', 'name: demo', '---', 'body'].join('\n'), {}), '至少需要设置')

// 12. Effective defaults match DSH when keys are absent.
check('absent invocation keys default to both true',
  readInvocationPolicy(['---', 'name: demo', 'description: Demo', '---', 'body'].join('\n')),
  { modelInvocable: true, userInvocable: true })
rejects('a null scalar is not a valid effective policy until rewritten',
  () => readInvocationPolicy(['---', 'disable-model-invocation:', '---'].join('\n')), '必须是布尔值')

// 13. readRoots matches the namespace exactly and drops empty/non-string entries.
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

// 14. No matching row, no settings service, and a throwing describe all degrade to empty.
check('readRoots without a matching row',
  readRoots({ settings: { describe: () => [{ ns: 'other', value: {}, revision: 0 }] } }),
  { ns: '', customSkillDirs: [] })
check('readRoots without the settings service', readRoots({}), { ns: '', customSkillDirs: [] })
check('readRoots when describe throws',
  readRoots({ settings: { describe: () => { throw new Error('down') } } }),
  { ns: '', customSkillDirs: [] })

// 15. Writability is probed on the file, not inferred from the source label.
{
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'skills-manager-'))
  try {
    const file = join(dir, 'SKILL.md')
    await writeFile(file, '---\nname: demo\n---\n')
    check('a writable instruction file is toggleable', await isWritableFile(file), true)
    check('a missing file is not toggleable', await isWritableFile(join(dir, 'gone.md')), false)
    check('a virtual skill without a path is not toggleable', await isWritableFile(''), false)
    check('a non-string path is not toggleable', await isWritableFile(undefined), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)