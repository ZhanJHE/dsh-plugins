/**
 * Repository-pack override behavior regressions.
 * Uses real temporary pack roots and the real Host-only override store; no
 * DSH Host process is needed.
 *
 * Run: node plugins/skill-pack/test/overrides.mjs
 */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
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
const byName = (rows, name) => rows.find(row => row.name === name)
const memoryLogger = messages => ({ warn: message => { messages.push(message) } })

async function writeSkill(root, relative, lines) {
  const file = join(root, ...relative.split('/'))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, lines.join('\n'), 'utf8')
  return file
}

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  return Boolean(await predicate())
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

  // 4. A corrupt override table fails closed from first startup, for every
  // pack skill and for both list() and get(), without being overwritten.
  process.env.DSH_HOME = join(scratch, 'home-corrupt')
  const corruptFile = skillOverridesPath()
  await mkdir(dirname(corruptFile), { recursive: true })
  const firstRunCorruptBytes = '{ nope'
  await writeFile(corruptFile, firstRunCorruptBytes, 'utf8')
  const warningsD = []
  const providerD = createSkillPackProvider({ logger: memoryLogger(warningsD) }, { invalidate() {} }, { root: rootA })
  const corruptObservation = await providerD.list({})
  check('corrupt override table still lists the pack skills', corruptObservation.candidates.length, 3)
  check('corrupt override table is reported as incomplete', corruptObservation.complete, false)
  check('first-start corrupt table disables both invocation surfaces for every pack skill',
    corruptObservation.candidates.map(candidate => [candidate.name, candidate.invocation]),
    [['alpha', { modelInvocable: false, userInvocable: false }],
      ['beta', { modelInvocable: false, userInvocable: false }],
      ['flat', { modelInvocable: false, userInvocable: false }]])
  check('corrupt table produces one deduplicated warning', warningsD.length, 1)
  checkTrue('warning names the override table file', warningsD[0].includes(corruptFile))
  checkTrue('warning announces fail-closed policy', warningsD[0].includes('故障关闭'))
  await providerD.list({})
  check('a repeated corrupt read does not repeat the warning', warningsD.length, 1)
  check('corrupt override bytes are never overwritten on first startup', await readFile(corruptFile, 'utf8'), firstRunCorruptBytes)
  const corruptBeta = byName(corruptObservation.candidates, 'beta')
  const corruptDefinition = await providerD.get(corruptBeta, {})
  check('get() fail-closes the same skill that list() disabled', corruptDefinition.invocation,
    { modelInvocable: false, userInvocable: false })
  checkTrue('get() still returns the body while fail-closed', corruptDefinition.content.includes('# Beta v1'))
  const manualCandidateDefinition = await providerD.get({ name: 'alpha', locator: alphaA, path: alphaA }, {})
  check('get() fail-closes a manually constructed candidate for the same skill path',
    manualCandidateDefinition.invocation, { modelInvocable: false, userInvocable: false })
  check('a reloaded provider keeps the corrupt first-start policy fail-closed',
    (await createSkillPackProvider({ logger: memoryLogger([]) }, { invalidate() {} }, { root: rootA }).list({}))
      .candidates.map(candidate => candidate.invocation).every(item => item.modelInvocable === false && item.userInvocable === false),
    true)
  check('first-start corrupt bytes stay untouched after list/get and reload',
    await readFile(corruptFile, 'utf8'), firstRunCorruptBytes)

  // 4b. User choices disabled through a valid table stay protected: corrupting
  // that table disables everything, restoring valid bytes re-enables only the
  // restored policy, and later override edits are observed on the next read.
  process.env.DSH_HOME = join(scratch, 'home-disabled-then-corrupt')
  const disabledFile = skillOverridesPath()
  const warningsAfter = []
  const providerAfter = createSkillPackProvider({ logger: memoryLogger(warningsAfter) }, { invalidate() {} }, { root: rootA })
  await providerAfter.list({})
  await applySkillOverride(disabledFile, betaKey, { modelInvocable: false })
  await applySkillOverride(disabledFile, flatKey, { userInvocable: false })
  check('user disabled one switch on beta and the other switch on flat',
    (await readSkillOverrides(disabledFile)).overrides,
    {
      [alphaKey]: { modelInvocable: false, userInvocable: false },
      [betaKey]: { modelInvocable: false, userInvocable: true },
      [flatKey]: { modelInvocable: true, userInvocable: false },
    })
  const disabledValidBytes = await readFile(disabledFile, 'utf8')
  const disabledCorruptBytes = '{"version":1,"overrides":'
  await writeFile(disabledFile, disabledCorruptBytes, 'utf8')
  const reloadedCorrupt = createSkillPackProvider(
    { logger: memoryLogger([]) }, { invalidate() {} }, { root: rootA },
  )
  const afterCorrupt = await reloadedCorrupt.list({})
  check('corrupting a valid table disables both switches even where frontmatter or saved choices allowed them',
    afterCorrupt.candidates.map(candidate => candidate.invocation),
    Array.from({ length: 3 }, () => ({ modelInvocable: false, userInvocable: false })))
  check('corrupt table after prior valid choices is incomplete', afterCorrupt.complete, false)
  check('corrupt bytes from a previously valid table are preserved',
    await readFile(disabledFile, 'utf8'), disabledCorruptBytes)
  const afterCorruptGet = await reloadedCorrupt.get(byName(afterCorrupt.candidates, 'flat'), {})
  check('get() after corruption matches list() for a skill whose saved model flag was on',
    afterCorruptGet.invocation, { modelInvocable: false, userInvocable: false })
  checkTrue('get() after corruption still returns the skill body', afterCorruptGet.content.includes('# Flat v1'))

  // 4c. Unknown format/version is also unknown permission state, not a fallback.
  const unknownVersionBytes = JSON.stringify({ version: 2, overrides: {} })
  await writeFile(disabledFile, unknownVersionBytes, 'utf8')
  const unknownVersionObservation = await reloadedCorrupt.list({})
  check('unsupported override version disables all pack skills',
    unknownVersionObservation.candidates.map(candidate => candidate.invocation),
    Array.from({ length: 3 }, () => ({ modelInvocable: false, userInvocable: false })))
  check('unsupported override version is incomplete', unknownVersionObservation.complete, false)
  check('unsupported override version bytes are preserved',
    await readFile(disabledFile, 'utf8'), unknownVersionBytes)
  check('get() on an unsupported version fails closed',
    (await reloadedCorrupt.get(byName(unknownVersionObservation.candidates, 'beta'), {})).invocation,
    { modelInvocable: false, userInvocable: false })

  // 4d. Restoring a valid table applies its policy on the next list/get.
  await writeFile(disabledFile, disabledValidBytes, 'utf8')
  const restoredObservation = await reloadedCorrupt.list({})
  check('restored valid override is complete again', restoredObservation.complete, true)
  check('restored saved choices re-enable exactly the user policy',
    restoredObservation.candidates.map(candidate => [candidate.name, candidate.invocation]),
    [['alpha', { modelInvocable: false, userInvocable: false }],
      ['beta', { modelInvocable: false, userInvocable: true }],
      ['flat', { modelInvocable: true, userInvocable: false }]])
  check('get() follows the restored policy',
    (await reloadedCorrupt.get(byName(restoredObservation.candidates, 'beta'), {})).invocation,
    { modelInvocable: false, userInvocable: true })
  await applySkillOverride(disabledFile, betaKey, { modelInvocable: true, userInvocable: false })
  await applySkillOverride(disabledFile, flatKey, { modelInvocable: false })
  const changedObservation = await reloadedCorrupt.list({})
  check('later override changes refresh list() to the new valid policy',
    changedObservation.candidates.map(candidate => [candidate.name, candidate.invocation]),
    [['alpha', { modelInvocable: false, userInvocable: false }],
      ['beta', { modelInvocable: true, userInvocable: false }],
      ['flat', { modelInvocable: false, userInvocable: false }]])
  check('later override changes refresh get() to the new valid policy',
    (await reloadedCorrupt.get(byName(changedObservation.candidates, 'flat'), {})).invocation,
    { modelInvocable: false, userInvocable: false })

  // 4e. Two concurrent independent switch edits keep both changes.
  process.env.DSH_HOME = join(scratch, 'home-concurrent-independent')
  const concurrentFile = skillOverridesPath()
  await applySkillOverride(concurrentFile, betaKey, { modelInvocable: true, userInvocable: true },
    { modelInvocable: true, userInvocable: true })
  await Promise.all([
    applySkillOverride(concurrentFile, betaKey, { modelInvocable: false }),
    applySkillOverride(concurrentFile, betaKey, { userInvocable: false }),
  ])
  const concurrentProvider = createSkillPackProvider(
    { logger: memoryLogger([]) }, { invalidate() {} }, { root: rootA },
  )
  const concurrentObservation = await concurrentProvider.list({})
  check('concurrent independent switch edits keep both flags in the provider',
    byName(concurrentObservation.candidates, 'beta').invocation,
    { modelInvocable: false, userInvocable: false })
  check('concurrent independent switch edits while valid stay complete', concurrentObservation.complete, true)

  // 4f. An unreadable override path (here a directory in place of the file)
  // is also fail-closed and left untouched.
  process.env.DSH_HOME = join(scratch, 'home-unreadable')
  const unreadableFile = skillOverridesPath()
  await mkdir(unreadableFile, { recursive: true })
  const warningsUnreadable = []
  const unreadableProvider = createSkillPackProvider(
    { logger: memoryLogger(warningsUnreadable) }, { invalidate() {} }, { root: rootA },
  )
  const unreadableObservation = await unreadableProvider.list({})
  check('unreadable override path disables both switches for every pack skill',
    unreadableObservation.candidates.map(candidate => candidate.invocation),
    Array.from({ length: 3 }, () => ({ modelInvocable: false, userInvocable: false })))
  check('unreadable override path is incomplete', unreadableObservation.complete, false)
  check('unreadable override path produces a warning naming the path',
    warningsUnreadable.length === 1 && warningsUnreadable[0].includes(unreadableFile), true)
  check('unreadable override path is not replaced by a file',
    (await stat(unreadableFile)).isDirectory(), true)
  check('get() on an unreadable override path fails closed',
    (await unreadableProvider.get(byName(unreadableObservation.candidates, 'beta'), {})).invocation,
    { modelInvocable: false, userInvocable: false })

  // 4g. External corruption/repair of the override file invalidates the cached
  // registry observation so an old complete cache cannot keep permissions on.
  process.env.DSH_HOME = join(scratch, 'home-watch')
  const watchFile = skillOverridesPath()
  const watchAbort = new AbortController()
  const watchControl = {
    signal: watchAbort.signal,
    invalidated: 0,
    invalidate() { this.invalidated += 1 },
  }
  const providerWatch = createSkillPackProvider(
    { logger: memoryLogger([]) }, watchControl, { root: rootA, watchDebounceMs: 10 },
  )
  const watchBefore = await providerWatch.list({})
  check('watched provider starts from a valid complete policy',
    [watchBefore.complete, byName(watchBefore.candidates, 'beta').invocation],
    [true, { modelInvocable: true, userInvocable: true }])
  const watchValidBytes = await readFile(watchFile, 'utf8')
  const watchCorruptBytes = '{"version":1,"overrides":'
  await writeFile(watchFile, watchCorruptBytes, 'utf8')
  check('external corruption invalidates the registry cache', await waitFor(() => watchControl.invalidated >= 1), true)
  const watchCorrupt = await providerWatch.list({})
  check('after external corruption the next observation fails closed',
    watchCorrupt.candidates.map(candidate => candidate.invocation),
    Array.from({ length: 3 }, () => ({ modelInvocable: false, userInvocable: false })))
  check('after external corruption the observation is incomplete', watchCorrupt.complete, false)
  check('external corruption bytes are preserved', await readFile(watchFile, 'utf8'), watchCorruptBytes)
  await writeFile(watchFile, watchValidBytes, 'utf8')
  check('external repair invalidates the registry cache again',
    await waitFor(() => watchControl.invalidated >= 2), true)
  const watchRestored = await providerWatch.list({})
  check('after external repair the cached policy is replaced by the valid table',
    [watchRestored.complete, byName(watchRestored.candidates, 'beta').invocation],
    [true, { modelInvocable: true, userInvocable: true }])
  watchAbort.abort()

  // 5. apply() wires the shared change event to the provider's control.invalidate().
  process.env.DSH_HOME = join(scratch, 'home-event')
  const warningsE = []
  const listeners = new Map()
  let registeredProvider
  let invalidations = 0
  const eventAbort = new AbortController()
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
          signal: eventAbort.signal,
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
  eventAbort.abort()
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
