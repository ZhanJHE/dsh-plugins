/**
 * Repository-pack override behavior regressions.
 * Uses real temporary pack roots and the real Host-only override store; no
 * DSH Host process is needed.
 *
 * Run: node plugins/skill-pack/test/overrides.mjs
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createSkillPackProvider, apply } from '../index.js'
import {
  SKILL_OVERRIDES_CHANGED_EVENT,
  announceSkillOverridesChanged,
  applySkillOverride,
  readSkillOverrides,
  skillOverrideKeyForFile,
  skillOverridesPath,
} from '../../../shared/skill-overrides.js'

const scratch = await mkdtemp(join(tmpdir(), 'skill-pack-overrides-'))
const previousHome = process.env.DSH_HOME
let failures = 0
const passed = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
    return
  }
  passed.push(name)
}
function checkTrue(name, value) {
  check(name, Boolean(value), true)
}
async function rejects(name, operation, fragment) {
  try {
    await operation()
  } catch (error) {
    if (!String(error?.message ?? '').includes(fragment)) {
      failures += 1
      console.error(`FAIL ${name}: unexpected message ${error?.message}`)
      return
    }
    passed.push(name)
    return
  }
  failures += 1
  console.error(`FAIL ${name}: did not reject`)
}
const byName = (rows, name) => rows.find(row => row.name === name)
const memoryLogger = messages => ({ warn: message => { messages.push(message) } })

async function writeSkill(root, relative, lines) {
  const file = join(root, ...relative.split('/'))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, lines.join('\n'), 'utf8')
  return file
}

try {
  const rootA = join(scratch, 'install-a')
  const rootB = join(scratch, 'second-root', 'install-b')
  const alphaA = await writeSkill(rootA, 'alpha/SKILL.md', [
    '---', 'name: alpha', 'description: Alpha original',
    'disable-model-invocation: true', 'user-invocable: false', '---', '# Alpha v1', '',
  ])
  await writeSkill(rootA, 'beta/SKILL.md', [
    '---', 'name: beta', 'description: Beta original', '---', '# Beta v1', '',
  ])
  const flatA = await writeSkill(rootA, 'flat.md', [
    '---', 'name: flat', 'description: Flat original',
    'disable-model-invocation: false', 'user-invocable: true', '---', '# Flat v1', '',
  ])

  // 1. First provider read seeds the missing table from current frontmatter.
  process.env.DSH_HOME = join(scratch, 'home-a')
  const fileA = skillOverridesPath()
  check('override file does not exist before first activation', await readFile(fileA, 'utf8').then(() => true, () => false), false)
  const warningsA = []
  const controlA = { invalidated: 0, invalidate() { this.invalidated += 1 } }
  const providerA = createSkillPackProvider({ logger: memoryLogger(warningsA) }, controlA, { root: rootA })
  const firstObservation = await providerA.list({})
  check('first list is complete and warning-free', firstObservation.complete, true)
  check('first list has no warnings', warningsA, [])
  check('frontmatter invocations are effective before overrides', firstObservation.candidates.map(candidate => [candidate.name, candidate.invocation]),
    [['alpha', { modelInvocable: false, userInvocable: false }],
      ['beta', { modelInvocable: true, userInvocable: true }],
      ['flat', { modelInvocable: true, userInvocable: true }]])
  const seeded = await readSkillOverrides(fileA)
  const alphaKey = skillOverrideKeyForFile({ provider: 'ck-pack', name: 'alpha', root: rootA, file: alphaA })
  const betaKey = skillOverrideKeyForFile({ provider: 'ck-pack', name: 'beta', root: rootA, file: join(rootA, 'beta', 'SKILL.md') })
  const flatKey = skillOverrideKeyForFile({ provider: 'ck-pack', name: 'flat', root: rootA, file: flatA })
  check('seed captured every current invocation under its stable key', seeded, {
    version: 1,
    overrides: {
      [alphaKey]: { modelInvocable: false, userInvocable: false },
      [betaKey]: { modelInvocable: true, userInvocable: true },
      [flatKey]: { modelInvocable: true, userInvocable: true },
    },
  })
  const alphaDefinitionA = await providerA.get(firstObservation.candidates[0], {})
  check('get() merges the same effective invocation as list()', alphaDefinitionA.invocation,
    { modelInvocable: false, userInvocable: false })
  checkTrue('get() still returns the body', alphaDefinitionA.content.includes('# Alpha v1'))
  check('provider read does not invalidate itself merely by seeding', controlA.invalidated, 0)

  // 2. A panel-style partial override persists across a different install root and a frontmatter update.
  await applySkillOverride(fileA, alphaKey, { modelInvocable: false, userInvocable: true })
  await writeSkill(rootB, 'alpha/SKILL.md', [
    '---', 'name: alpha', 'description: Alpha updated',
    'disable-model-invocation: false', 'user-invocable: false', '---', '# Alpha v2', '',
  ])
  await writeSkill(rootB, 'beta/SKILL.md', [
    '---', 'name: beta', 'description: Beta updated',
    'disable-model-invocation: true', 'user-invocable: false', '---', '# Beta v2', '',
  ])
  await writeSkill(rootB, 'flat.md', [
    '---', 'name: flat', 'description: Flat updated', '---', '# Flat v2', '',
  ])
  await writeSkill(rootB, 'gamma/SKILL.md', [
    '---', 'name: gamma', 'description: Gamma new skill',
    'disable-model-invocation: true', 'user-invocable: false', '---', '# Gamma v1', '',
  ])
  const gammaPath = join(rootB, 'gamma', 'SKILL.md')
  const alphaB = join(rootB, 'alpha', 'SKILL.md')
  const alphaKeyB = skillOverrideKeyForFile({ provider: 'ck-pack', name: 'alpha', root: rootB, file: alphaB })
  const gammaKeyB = skillOverrideKeyForFile({ provider: 'ck-pack', name: 'gamma', root: rootB, file: gammaPath })
  check('moving the pack root keeps the stable override key', alphaKeyB, alphaKey)
  const overrideBytesBeforeUpdate = await readFile(fileA, 'utf8')
  const warningsB = []
  const providerB = createSkillPackProvider({ logger: memoryLogger(warningsB) }, { invalidate() {} }, { root: rootB })
  const upgraded = await providerB.list({})
  check('upgraded pack lists successfully', upgraded.complete, true)
  check('upgraded pack has no warnings', warningsB, [])
  check('updated pack keeps the overridden invocation instead of the new frontmatter', byName(upgraded.candidates, 'alpha').invocation,
    { modelInvocable: false, userInvocable: true })
  check('an initially seeded entry also keeps its initial value after a frontmatter update',
    byName(upgraded.candidates, 'beta').invocation, { modelInvocable: true, userInvocable: true })
  check('a new pack skill uses its frontmatter because seeding happens once', byName(upgraded.candidates, 'gamma').invocation,
    { modelInvocable: false, userInvocable: false })
  const upgradedDoc = await readSkillOverrides(fileA)
  check('the new skill is not retroactively inserted into the first-run table',
    Object.prototype.hasOwnProperty.call(upgradedDoc.overrides, gammaKeyB), false)
  check('reading an upgraded pack does not rewrite the override file',
    await readFile(fileA, 'utf8'), overrideBytesBeforeUpdate)
  const alphaDefinitionB = await providerB.get(byName(upgraded.candidates, 'alpha'), {})
  check('get() on the upgraded pack merges the persistent override', alphaDefinitionB.invocation,
    { modelInvocable: false, userInvocable: true })
  checkTrue('get() returns the updated body from the new root', alphaDefinitionB.content.includes('# Alpha v2'))
  checkTrue('get() keeps the updated description', alphaDefinitionB.description === 'Alpha updated')
  await applySkillOverride(fileA, betaKey, { modelInvocable: false })
  check('get() sees a later override write on its next read',
    (await providerB.get(byName(upgraded.candidates, 'beta'), {})).invocation,
    { modelInvocable: false, userInvocable: true })

  // 3. Missing table on get() seeds by scanning once, not only through list().
  process.env.DSH_HOME = join(scratch, 'home-c')
  const providerC = createSkillPackProvider({ logger: memoryLogger([]) }, { invalidate() {} }, { root: rootA })
  const alphaDefinitionC = await providerC.get({ name: 'alpha', locator: alphaA }, {})
  check('get() without an earlier list still seeds the override table', alphaDefinitionC.invocation,
    { modelInvocable: false, userInvocable: false })
  check('get() seeding captured every skill, not only the requested one',
    Object.keys((await readSkillOverrides(skillOverridesPath())).overrides).length, 3)
  check('get() still drops a mismatched candidate name',
    await providerC.get({ name: 'other', locator: alphaA }, {}), undefined)

  // 4. A corrupt override table falls back to frontmatter without being overwritten.
  process.env.DSH_HOME = join(scratch, 'home-corrupt')
  const corruptFile = skillOverridesPath()
  await mkdir(dirname(corruptFile), { recursive: true })
  await writeFile(corruptFile, '{ nope', 'utf8')
  const warningsD = []
  const providerD = createSkillPackProvider({ logger: memoryLogger(warningsD) }, { invalidate() {} }, { root: rootA })
  const corruptObservation = await providerD.list({})
  check('corrupt override table leaves pack candidates usable', corruptObservation.candidates.length, 3)
  check('corrupt override table is reported as incomplete', corruptObservation.complete, false)
  check('corrupt override table falls back to the current frontmatter invocation', byName(corruptObservation.candidates, 'alpha').invocation,
    { modelInvocable: false, userInvocable: false })
  check('corrupt table produces one deduplicated warning', warningsD.length, 1)
  checkTrue('warning names the override table file', warningsD[0].includes(corruptFile))
  await providerD.list({})
  check('a repeated corrupt read does not repeat the warning', warningsD.length, 1)
  check('corrupt override bytes are never overwritten', await readFile(corruptFile, 'utf8'), '{ nope')
  const corruptDefinition = await providerD.get(corruptObservation.candidates[0], {})
  check('get() also falls back to frontmatter when the table is corrupt', corruptDefinition.invocation,
    { modelInvocable: false, userInvocable: false })

  // 5. apply() wires the shared change event to the provider's control.invalidate().
  process.env.DSH_HOME = join(scratch, 'home-event')
  const warningsE = []
  const listeners = new Map()
  let registeredProvider
  let invalidations = 0
  const effectDisposers = []
  const fakeCtx = {
    logger: memoryLogger(warningsE),
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') effectDisposers.push(dispose)
      return dispose
    },
    on(name, listener) {
      listeners.set(name, listener)
      return () => { listeners.delete(name) }
    },
    emit(name, ...args) {
      listeners.get(name)?.(...args)
    },
    skills: {
      registerProvider(create) {
        registeredProvider = create({
          signal: new AbortController().signal,
          invalidate() { invalidations += 1 },
        })
        return () => {}
      },
    },
  }
  apply(fakeCtx)
  checkTrue('apply() registers a provider', registeredProvider !== undefined)
  checkTrue('apply() listens for override changes', listeners.has(SKILL_OVERRIDES_CHANGED_EVENT))
  const wired = await registeredProvider.list({})
  check('wired provider lists the checked-in pack', wired.candidates.length > 20, true)
  announceSkillOverridesChanged(fakeCtx, { file: skillOverridesPath() })
  check('override announcement synchronously invalidates the registered provider cache', invalidations, 1)
  for (const dispose of effectDisposers) dispose()
  check('apply() effect disposer removes the override listener', listeners.has(SKILL_OVERRIDES_CHANGED_EVENT), false)

  if (failures > 0) {
    console.error(`\nFAILED — ${failures} check(s)`)
    process.exitCode = 1
  } else {
    console.log(`OK — skill-pack override checks passed (${passed.length} checks)`)
    for (const name of passed) console.log(`ok   ${name}`)
  }
} finally {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(scratch, { recursive: true, force: true })
}
