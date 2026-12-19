/**
 * Host half of `skill-pack`.
 *
 * Registers the checked-in `skills/` directory as one provider on DSH's own
 * skill registry. Nothing is copied into DSH_HOME: the pack is whatever the
 * repository ships, so `git pull` is the update path.
 *
 * Rank 600 mirrors the bundled rank, so a skill under a project or user root
 * still wins over a same-name skill in this pack. The pack therefore never
 * shadows a local skill; it only fills names nobody else defines.
 *
 * Invocation choices for pack skills live in the Host-only override table
 * `$DSH_HOME/ck-plugin-suite/skill-overrides.json`. On the first read, when
 * that table is missing, every current frontmatter invocation is captured as
 * the initial override value. Later pack updates with the same provider, name
 * and relative path keep those overrides. `list()` and `get()` merge the
 * override into the effective invocation returned to the registry.
 */
import { readFile } from 'node:fs/promises'
import { dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readTextFile } from '../../shared/file-store.js'
import {
  SKILL_OVERRIDES_CHANGED_EVENT,
  invocationOverride,
  readOrSeedSkillOverrides,
  readSkillOverrides,
  skillOverrideKeyForFile,
  skillOverridesPath,
} from '../../shared/skill-overrides.js'
import { PROVIDER, RANK, SOURCE, parseSkill, scanSkillRoot } from './skill-source.js'

export const inject = ['skills']

/** Repo pack root: `skills/` next to this package directory. */
export const SKILL_ROOT = fileURLToPath(new URL('../../skills/', import.meta.url))

/** Persistent failures never clear by retrying; they are reported once per file. */
function persistent(error) {
  return error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
}

function initialOverrides(skills, root) {
  const entries = {}
  for (const skill of skills) {
    const key = skillOverrideKeyForFile({
      provider: PROVIDER,
      name: skill.name,
      root,
      file: skill.file,
    })
    if (key === null) continue
    Object.defineProperty(entries, key, {
      value: {
        modelInvocable: skill.invocation.modelInvocable,
        userInvocable: skill.invocation.userInvocable,
      },
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return entries
}

/**
 * Build one provider observation for the pack. The options are internal test
 * seams; production `apply()` uses the checked-in root and DSH home path.
 * @param {object} ctx
 * @param {{invalidate: () => void, signal?: AbortSignal}} control
 * @param {{root?: string, overridesFile?: string, logger?: {warn?: Function}}} [settings]
 */
export function createSkillPackProvider(ctx, control, settings = {}) {
  const root = settings.root ?? SKILL_ROOT
  const fileFor = () => settings.overridesFile ?? skillOverridesPath()
  const logger = settings.logger ?? ctx?.logger
  /** One log line per distinct failure, not one per catalog read. */
  const reported = new Map()

  function remember(key, message) {
    if (reported.get(key) === message) return
    reported.set(key, message)
    logger?.warn?.(`[skill-pack] ${message}`)
  }

  function report(errors) {
    for (const failure of errors) remember(failure.file, `${failure.file}: ${failure.message}`)
  }

  function reportStoreFailure(file, error) {
    const message = error?.publicMessage ?? error?.message ?? String(error)
    remember(`store:${file}`, `技能覆盖表 ${file} 无法读取，暂按 frontmatter 默认值：${message}`)
  }

  function summaryOf(skill, entries) {
    const key = skillOverrideKeyForFile({
      provider: PROVIDER,
      name: skill.name,
      root,
      file: skill.file,
    })
    const override = invocationOverride(entries, key)
    const invocation = override === undefined
      ? { ...skill.invocation }
      : { modelInvocable: override.modelInvocable, userInvocable: override.userInvocable }
    // Forward slashes keep the resource hint portable across platforms; DSH
    // renders it into model-facing text, not into a filesystem call.
    const directory = dirname(skill.file).split(sep).join('/')
    return {
      name: skill.name,
      description: skill.description,
      ...(skill.whenToUse.length > 0 ? { whenToUse: skill.whenToUse } : {}),
      invocation,
      provider: PROVIDER,
      source: SOURCE,
      rank: RANK,
      path: skill.file,
      resourceBase: { kind: 'directory', path: directory },
      locator: skill.file,
    }
  }

  async function loadOverrides(file, seedSkills, lookup) {
    if (seedSkills !== undefined) return readOrSeedSkillOverrides(file, initialOverrides(seedSkills, root))
    const { text } = await readTextFile(file)
    if (text !== null) return readSkillOverrides(file)
    const seeded = await scanSkillRoot(root, lookup)
    report(seeded.errors)
    return readOrSeedSkillOverrides(file, initialOverrides(seeded.skills, root))
  }

  return {
    name: PROVIDER,
    async list(lookup = {}) {
      const { skills, errors, complete } = await scanSkillRoot(root, lookup)
      report(errors)
      const file = fileFor()
      let entries = {}
      let overridesOk = true
      try {
        entries = (await loadOverrides(file, skills, lookup)).overrides
      } catch (error) {
        overridesOk = false
        reportStoreFailure(file, error)
      }
      return { candidates: skills.map(skill => summaryOf(skill, entries)), complete: complete && overridesOk }
    },
    async get(candidate, lookup = {}) {
      const file = typeof candidate.locator === 'string' ? candidate.locator : candidate.path
      if (typeof file !== 'string' || file.length === 0) return undefined
      let raw
      try {
        raw = await readFile(file, { encoding: 'utf8', signal: lookup.signal })
      } catch (error) {
        if (lookup.signal?.aborted === true) throw error
        if (!persistent(error)) throw error
        // The file was removed after discovery: drop the catalog so the next
        // read stops advertising it.
        control.invalidate()
        reported.delete(file)
        return undefined
      }
      let skill
      try {
        skill = parseSkill(raw, file)
      } catch (error) {
        // A body that no longer parses is reported and removed from the catalog.
        report([{ file, message: String(error?.message ?? error) }])
        control.invalidate()
        return undefined
      }
      reported.delete(file)
      // A rename between discovery and load invalidates the selection.
      if (skill.name !== candidate.name) {
        control.invalidate()
        return undefined
      }
      const overrideFile = fileFor()
      let entries = {}
      try {
        entries = (await loadOverrides(overrideFile, undefined, lookup)).overrides
      } catch (error) {
        reportStoreFailure(overrideFile, error)
      }
      const { rank: _rank, locator: _locator, ...summary } = summaryOf({ ...skill, file }, entries)
      return { ...summary, content: skill.content }
    },
  }
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - context carrying `skills`.
 */
export function apply(ctx) {
  let invalidateCurrent = () => {}
  if (typeof ctx.effect === 'function' && typeof ctx.on === 'function') {
    ctx.effect(() => ctx.on(SKILL_OVERRIDES_CHANGED_EVENT, () => {
      invalidateCurrent()
    }))
  }
  ctx.skills.registerProvider(control => {
    invalidateCurrent = () => control.invalidate()
    return createSkillPackProvider(ctx, control)
  })
}