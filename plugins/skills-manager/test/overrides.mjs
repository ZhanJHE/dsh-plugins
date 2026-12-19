/**
 * Shared Host-only skill override table regressions.
 * Run: node plugins/skills-manager/test/overrides.mjs
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MODULE = pathToFileURL(join(process.cwd(), 'shared', 'skill-overrides.js')).href
const {
  SKILL_OVERRIDES_CHANGED_EVENT,
  SKILL_OVERRIDES_VERSION,
  announceSkillOverridesChanged,
  applySkillOverride,
  invocationOverride,
  normalizeOverridesDocument,
  readOrSeedSkillOverrides,
  readSkillOverrides,
  seedSkillOverridesIfMissing,
  skillOverrideKey,
  skillOverrideKeyForFile,
  skillOverridesPath,
} = await import(MODULE)

let failures = 0
const checks = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
    return
  }
  checks.push(name)
}
async function rejectsWith(name, operation, code, fragment) {
  try {
    await operation()
  } catch (error) {
    const ok = (code === undefined || error?.code === code)
      && (fragment === undefined || String(error?.message).includes(fragment))
    if (!ok) {
      failures += 1
      console.error(`FAIL ${name}: wrong error ${JSON.stringify({ code: error?.code, message: error?.message })}`)
      return
    }
    checks.push(name)
    return
  }
  failures += 1
  console.error(`FAIL ${name}: did not reject`)
}

const scratch = await mkdtemp(join(tmpdir(), 'skill-overrides-'))
try {
  // 1. Keys include provider/name in the prefix and a hash of provider, name and relative path.
  const rootA = join(scratch, 'install-a')
  const rootB = join(scratch, 'elsewhere', 'install-b')
  const identity = { provider: 'ck-pack', name: 'demo-skill', relativePath: 'demo-skill/SKILL.md' }
  const key = skillOverrideKey(identity)
  check('key prefix names the provider', key.startsWith('@ck-pack/'), true)
  check('key digest is 64 hex characters', /^@ck-pack\/[0-9a-f]{64}$/u.test(key), true)
  check('key is deterministic across calls', skillOverrideKey({ ...identity }), key)
  check('slash and backslash relative paths hash the same',
    skillOverrideKey({ ...identity, relativePath: 'demo-skill\\SKILL.md' }), key)
  check('different names produce different keys',
    skillOverrideKey({ ...identity, name: 'other-skill' }) !== key, true)
  check('different paths produce different keys',
    skillOverrideKey({ ...identity, relativePath: 'other/SKILL.md' }) !== key, true)
  check('different providers produce different keys',
    skillOverrideKey({ ...identity, provider: 'filesystem' }) !== key, true)
  check('the same relative path under two install roots produces the same key',
    skillOverrideKeyForFile({ provider: 'ck-pack', name: 'demo-skill', root: rootA, file: join(rootA, 'demo-skill', 'SKILL.md') }),
    skillOverrideKeyForFile({ provider: 'ck-pack', name: 'demo-skill', root: rootB, file: join(rootB, 'demo-skill', 'SKILL.md') }))
  check('an absolute file outside the pack root is not override-backed',
    skillOverrideKeyForFile({ provider: 'ck-pack', name: 'demo-skill', root: rootA, file: join(rootB, 'demo-skill', 'SKILL.md') }), null)
  await rejectsWith('an absolute relativePath is rejected',
    async () => skillOverrideKey({ ...identity, relativePath: '/etc/passwd' }), undefined, '相对路径无效')
  await rejectsWith('a parent-traversal relativePath is rejected',
    async () => skillOverrideKey({ ...identity, relativePath: '../escape/SKILL.md' }), undefined, '相对路径无效')
  check('default path lives under DSH home ck-plugin-suite',
    skillOverridesPath('C:/home-test').replaceAll('\\', '/'), 'C:/home-test/ck-plugin-suite/skill-overrides.json')

  // 2. Missing file reads as an empty v1 table.
  const file = join(scratch, 'home', 'ck-plugin-suite', 'skill-overrides.json')
  check('missing store reads as empty version 1', await readSkillOverrides(file),
    { version: SKILL_OVERRIDES_VERSION, overrides: {} })
  check('schema version constant is 1', SKILL_OVERRIDES_VERSION, 1)

  // 3. First read seeds current values; later seeds never overwrite choices.
  const initial = {
    [key]: { modelInvocable: false, userInvocable: true },
    [skillOverrideKey({ ...identity, name: 'second' })]: { modelInvocable: true, userInvocable: false },
  }
  const seeded = await readOrSeedSkillOverrides(file, initial)
  check('seed creates both initial entries', seeded, { version: 1, overrides: initial })
  const onDisk = JSON.parse(await readFile(file, 'utf8'))
  check('seed writes the documented JSON shape', onDisk, { version: 1, overrides: initial })
  const mode = (await stat(file)).mode & 0o777
  if (process.platform === 'win32') {
    checks.push('override file exists; Windows does not expose POSIX 0600 mode bits')
  } else {
    check('seeded override file is owner-only (0600)', mode, 0o600)
  }
  const reseeded = await readOrSeedSkillOverrides(file, {
    [key]: { modelInvocable: true, userInvocable: true },
    'another-key': { modelInvocable: false, userInvocable: false },
  })
  check('a later seed returns existing entries and never overwrites them', reseeded, { version: 1, overrides: initial })
  check('seeding an existing file again leaves disk bytes unchanged',
    await readFile(file, 'utf8'), `${JSON.stringify({ version: 1, overrides: initial }, null, 2)}\n`)

  // 4. Partial writes merge into the existing entry and preserve sibling entries.
  const firstPatch = await applySkillOverride(file, key, { modelInvocable: true })
  check('override patch merges the other flag from the existing entry',
    firstPatch.invocation, { modelInvocable: true, userInvocable: true })
  check('override patch reports created=false for an existing entry', firstPatch.created, false)
  const secondPatch = await applySkillOverride(file, key, { userInvocable: false })
  check('a second independent patch keeps the first change',
    secondPatch.invocation, { modelInvocable: true, userInvocable: false })
  const merged = await readSkillOverrides(file)
  check('sibling entry remains untouched', merged.overrides[skillOverrideKey({ ...identity, name: 'second' })],
    { modelInvocable: true, userInvocable: false })
  check('invocationOverride returns the stored complete entry', invocationOverride(merged.overrides, key),
    { modelInvocable: true, userInvocable: false })
  check('invocationOverride returns undefined for unknown keys', invocationOverride(merged.overrides, 'none'), undefined)

  // 5. Missing entries come from the frontmatter base policy.
  const freshFile = join(scratch, 'fresh', 'skill-overrides.json')
  const created = await applySkillOverride(freshFile, key, { userInvocable: false },
    { modelInvocable: false, userInvocable: true })
  check('a missing entry starts from the base policy', created.invocation,
    { modelInvocable: false, userInvocable: false })
  check('a missing entry reports created=true', created.created, true)
  await rejectsWith('a missing entry without a base policy is rejected',
    async () => applySkillOverride(join(scratch, 'no-base', 'skill-overrides.json'), key, { modelInvocable: true }), undefined, '没有基础 invocation')
  await rejectsWith('an empty override patch is rejected',
    async () => applySkillOverride(freshFile, key, {}), undefined, '至少需要设置')
  await rejectsWith('a non-boolean override patch is rejected',
    async () => applySkillOverride(freshFile, key, { userInvocable: 'false' }), undefined, '必须是布尔值')

  // 6. Corrupt, wrong-version and malformed files are never overwritten.
  for (const [label, text] of [
    ['corrupt JSON', '{ nope'],
    ['wrong version', JSON.stringify({ version: 2, overrides: {} })],
    ['malformed overrides', JSON.stringify({ version: 1, overrides: [] })],
    ['malformed entry', JSON.stringify({ version: 1, overrides: { [key]: { modelInvocable: true } } })],
  ]) {
    const badFile = join(scratch, 'bad', `${label.replaceAll(' ', '-')}.json`)
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(scratch, 'bad'), { recursive: true })
    await writeFile(badFile, text, 'utf8')
    await rejectsWith(`${label} rejects with store-corrupt`, async () => readSkillOverrides(badFile), 'store-corrupt')
    await rejectsWith(`${label} refuses a write`, async () =>
      applySkillOverride(badFile, key, { modelInvocable: true }), 'store-corrupt')
    await rejectsWith(`${label} refuses to seed over it`, async () =>
      seedSkillOverridesIfMissing(badFile, { [key]: { modelInvocable: true, userInvocable: true } }), 'store-corrupt')
    check(`${label} bytes remain untouched`, await readFile(badFile, 'utf8'), text)
  }
  await rejectsWith('normalize rejects a non-object root', async () => normalizeOverridesDocument([]), 'store-corrupt')

  // 7. In-process concurrent partial writes serialize; neither flag is lost.
  const concurrentFile = join(scratch, 'concurrent', 'skill-overrides.json')
  const concurrentBase = { modelInvocable: true, userInvocable: true }
  await Promise.all([
    applySkillOverride(concurrentFile, key, { modelInvocable: false }, concurrentBase),
    applySkillOverride(concurrentFile, key, { userInvocable: false }, concurrentBase),
  ])
  check('two in-process concurrent patches keep both changes',
    (await readSkillOverrides(concurrentFile)).overrides[key], { modelInvocable: false, userInvocable: false })

  // 8. Separate processes use the same on-disk lock and keep both changes.
  const processFile = join(scratch, 'processes', 'skill-overrides.json')
  await seedSkillOverridesIfMissing(processFile, { [key]: concurrentBase })
  const worker = ([patch]) => [
    `import { applySkillOverride } from ${JSON.stringify(MODULE)}`,
    `await applySkillOverride(${JSON.stringify(processFile)}, ${JSON.stringify(key)}, ${JSON.stringify(patch)}, ${JSON.stringify(concurrentBase)})`,
  ].join('\n')
  const exitOf = child => new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', code => resolve(code))
  })
  const children = [
    spawn(process.execPath, ['--input-type=module', '-e', worker([{ modelInvocable: false }])], { stdio: 'inherit' }),
    spawn(process.execPath, ['--input-type=module', '-e', worker([{ userInvocable: false }])], { stdio: 'inherit' }),
  ]
  const codes = await Promise.all(children.map(exitOf))
  check('both cross-process writers exit cleanly', codes, [0, 0])
  check('two processes changing different flags keep both changes',
    (await readSkillOverrides(processFile)).overrides[key], { modelInvocable: false, userInvocable: false })

  // 9. Announcements use the shared event name synchronously.
  const events = []
  const fakeCtx = { emit: (name, detail) => events.push([name, detail]), logger: { warn() {} } }
  announceSkillOverridesChanged(fakeCtx, { file, key })
  check('announcement emits the shared Cordis event name', events, [[SKILL_OVERRIDES_CHANGED_EVENT, { file, key }]])
  check('announcement ignores contexts without emit', (announceSkillOverridesChanged({}), undefined), undefined)
} finally {
  await rm(scratch, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`\nFAILED — ${failures} check(s)`)
  process.exit(1)
}
console.log(`OK — skill override store checks passed (${checks.length} checks)`)
for (const name of checks) console.log(`ok   ${name}`)
