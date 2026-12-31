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
 *
 * If the table cannot be read or validated (corrupt JSON, unsupported format
 * or version, unreadable path), the saved choices are unknown: every pack
 * skill affected by the table fails closed with both invocation surfaces
 * disabled. The damaged file is never rewritten or replaced. A file watcher
 * asks the registry to invalidate its cache when the table changes, so a
 * stale catalog cannot keep advertising the pre-failure policy.
 */
import { readFile } from 'node:fs/promises'
import { watch } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, sep } from 'node:path'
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
    remember(`store:${file}`, `技能覆盖表 ${file} 无法读取，按故障关闭禁用全部受影响的仓库技能（模型调用与用户调用）：${message}`)
  }

  function summaryOf(skill, entries, overridesUnavailable) {
    const key = skillOverrideKeyForFile({
      provider: PROVIDER,
      name: skill.name,
      root,
      file: skill.file,
    })
    const override = invocationOverride(entries, key)
    const invocation = overridesUnavailable
      ? { modelInvocable: false, userInvocable: false }
      : (override === undefined
        ? { ...skill.invocation }
        : { modelInvocable: override.modelInvocable, userInvocable: override.userInvocable })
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

  /**
   * Watch the override directory so external corruption, repair or replacement
   * invalidates the registry cache. Reads still revalidate the table directly;
   * the watcher only closes the window where a previously complete cache would
   * otherwise keep serving the old policy.
   */
  let overrideWatcher = null
  let watchTimer = null
  let watcherStarted = false
  let lastSignature
  const watchDebounceMs = Number.isFinite(settings.watchDebounceMs)
    ? Math.max(0, settings.watchDebounceMs)
    : 50

  async function signatureOf(file) {
    try {
      const bytes = await readFile(file)
      return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    } catch (error) {
      if (error?.code === 'ENOENT') return 'missing'
      return `error:${typeof error?.code === 'string' ? error.code : 'unknown'}`
    }
  }

  function closeWatcher() {
    if (watchTimer !== null) {
      clearTimeout(watchTimer)
      watchTimer = null
    }
    if (overrideWatcher !== null) {
      try { overrideWatcher.close() } catch { /* already closed */ }
      overrideWatcher = null
    }
    watcherStarted = false
  }

  function scheduleOverrideCheck() {
    if (watchTimer !== null) return
    watchTimer = setTimeout(async () => {
      watchTimer = null
      const signature = await signatureOf(fileFor())
      if (signature === lastSignature) return
      lastSignature = signature
      try { control.invalidate() } catch { /* the registry is already gone */ }
    }, watchDebounceMs)
    watchTimer.unref?.()
  }

  function ensureWatcher(file) {
    // Without a lifecycle signal there is no safe way to release the watcher,
    // so skip it; list()/get() still re-read and validate the table every time.
    if (watcherStarted || typeof signal?.addEventListener !== 'function' || signal.aborted === true) return
    watcherStarted = true
    try {
      overrideWatcher = watch(dirname(file), { persistent: false }, (_event, filename) => {
        if (typeof filename === 'string' && filename.length > 0
          && basename(filename) !== basename(file)) return
        scheduleOverrideCheck()
      })
      overrideWatcher.on('error', () => { closeWatcher() })
      overrideWatcher.unref?.()
    } catch {
      // Watching is only a cache-invalidation aid; every list/get still
      // re-reads and validates the override table.
      closeWatcher()
    }
  }

  const signal = control?.signal
  if (signal && typeof signal.addEventListener === 'function') {
    if (signal.aborted === true) closeWatcher()
    else signal.addEventListener('abort', closeWatcher, { once: true })
  }

  /**
   * Read the override table for one observation. Any failure is fail-closed:
   * candidates/definitions are still returned (so the permission surfaces can
   * be seen as disabled), but with both invocation flags forced off.
   * @returns {Promise<{ok: boolean, entries: object}>}
   */
  async function readOverrides(file, seedSkills, lookup) {
    let ok = true
    let entries = {}
    try {
      entries = (await loadOverrides(file, seedSkills, lookup)).overrides
      reported.delete(`store:${file}`)
    } catch (error) {
      ok = false
      reportStoreFailure(file, error)
    }
    lastSignature = await signatureOf(file)
    ensureWatcher(file)
    return { ok, entries }
  }

  return {
    name: PROVIDER,
    async list(lookup = {}) {
      const { skills, errors, complete } = await scanSkillRoot(root, lookup)
      report(errors)
      const file = fileFor()
      const overrides = await readOverrides(file, skills, lookup)
      return {
        candidates: skills.map(skill => summaryOf(skill, overrides.entries, !overrides.ok)),
        complete: complete && overrides.ok,
      }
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
      const overrides = await readOverrides(overrideFile, undefined, lookup)
      const { rank: _rank, locator: _locator, ...summary } = summaryOf(
        { ...skill, file },
        overrides.entries,
        !overrides.ok,
      )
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