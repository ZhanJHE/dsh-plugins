/**
 * Pure-function regressions for @local/skill-pack.
 *
 * Covers the frontmatter contract, one-level discovery, and the persistent vs
 * retryable failure split, without a Host.
 *
 * Run: node plugins/skill-pack/test/source.mjs
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSkill, scanSkillRoot } from '../skill-source.js'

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

const SKILL = (extra = '') => ['---', 'name: demo-skill', 'description: "演示技能"', extra, '---', '', '# Body', 'text'].filter(Boolean).join('\n')

// 1. A complete frontmatter parses into name, description and body.
{
  const parsed = parseSkill(SKILL(), 'demo/SKILL.md')
  check('name', parsed.name, 'demo-skill')
  check('description', parsed.description, '演示技能')
  check('invocation defaults to both surfaces', parsed.invocation, { modelInvocable: true, userInvocable: true })
  check('body is trimmed', parsed.content, '# Body\ntext')
}

// 2. Both invocation keys are inverted or honoured exactly.
{
  const parsed = parseSkill(SKILL('disable-model-invocation: true\nuser-invocable: false'), 'demo/SKILL.md')
  check('disable-model-invocation inverts model', parsed.invocation.modelInvocable, false)
  check('user-invocable false stays false', parsed.invocation.userInvocable, false)
  const loose = parseSkill(SKILL('disable-model-invocation: off\nuser-invocable: YES'), 'demo/SKILL.md')
  check('loose boolean words are accepted', loose.invocation, { modelInvocable: true, userInvocable: true })
}

// 3. whenToUse and block scalars are read; nested mappings stay opaque.
{
  const text = ['---', 'name: demo-skill', 'description: >', '  folded long', '  description', 'whenToUse: "用于 x"', 'metadata:', '  owner: nobody', '---', 'body'].join('\n')
  const parsed = parseSkill(text, 'demo/SKILL.md')
  check('folded description', parsed.description, 'folded long description')
  check('whenToUse', parsed.whenToUse, '用于 x')
}

// 4. Invalid entries are rejected with a diagnostic, not silently kept.
{
  rejects('missing frontmatter', () => parseSkill('# no frontmatter'), 'no YAML frontmatter')
  rejects('unterminated frontmatter', () => parseSkill('---\nname: x'), 'unterminated')
  rejects('non-kebab name', () => parseSkill(SKILL().replace('demo-skill', 'Demo_Skill')), 'invalid skill name')
  rejects('empty description', () => parseSkill(['---', 'name: demo-skill', 'description: ""', '---', 'b'].join('\n')), 'no description')
  rejects('bad boolean spelling', () => parseSkill(SKILL('disable-model-invocation: maybe'), 'demo/SKILL.md'), 'must be a boolean')
}

// 5. Discovery is one level deep: bundles, flat files, and an ignored pool.
{
  const root = await mkdtemp(join(tmpdir(), 'skill-pack-'))
  await mkdir(join(root, 'alpha'), { recursive: true })
  await writeFile(join(root, 'alpha', 'SKILL.md'), SKILL().replace('demo-skill', 'alpha'))
  await writeFile(join(root, 'flat.md'), SKILL().replace('demo-skill', 'flat'))
  await mkdir(join(root, 'empty'), { recursive: true })
  await mkdir(join(root, 'pool', 'leaf'), { recursive: true })
  await writeFile(join(root, 'pool', 'leaf', 'SKILL.md'), SKILL().replace('demo-skill', 'leaf'))
  const { skills, errors, complete } = await scanSkillRoot(root)
  check('only direct skills are discovered', skills.map(skill => skill.name), ['alpha', 'flat'])
  check('nested pool skill is not registered', skills.some(skill => skill.name === 'leaf'), false)
  check('no errors on a clean root', errors, [])
  check('observation is complete', complete, true)
}

// 6. Duplicates keep the first and report the second; invalid files are skipped.
{
  const root = await mkdtemp(join(tmpdir(), 'skill-pack-'))
  await mkdir(join(root, 'one'), { recursive: true })
  await mkdir(join(root, 'two'), { recursive: true })
  await writeFile(join(root, 'one', 'SKILL.md'), SKILL())
  await writeFile(join(root, 'two', 'SKILL.md'), SKILL())
  await writeFile(join(root, 'broken.md'), '# no frontmatter')
  const { skills, errors } = await scanSkillRoot(root)
  check('duplicate keeps one candidate', skills.map(skill => skill.name), ['demo-skill'])
  check('duplicate and invalid files are reported', errors.length, 2)
}

if (failures > 0) {
  console.error(`\nFAILED — ${failures} check(s)`)
  process.exitCode = 1
} else {
  console.log('\nOK — skill-pack source checks passed')
}
