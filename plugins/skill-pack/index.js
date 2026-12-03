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
 */
import { readFile } from 'node:fs/promises'
import { dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROVIDER, RANK, SOURCE, parseSkill, scanSkillRoot } from './skill-source.js'

export const inject = ['skills']

/** Repo pack root: `skills/` next to this package directory. */
export const SKILL_ROOT = fileURLToPath(new URL('../../skills/', import.meta.url))

/** Persistent failures never clear by retrying; they are reported once per file. */
function persistent(error) {
  return error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
}

function summaryOf(skill) {
  // Forward slashes keep the resource hint portable across platforms; DSH
  // renders it into model-facing text, not into a filesystem call.
  const directory = dirname(skill.file).split(sep).join('/')
  return {
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse.length > 0 ? { whenToUse: skill.whenToUse } : {}),
    invocation: skill.invocation,
    provider: PROVIDER,
    source: SOURCE,
    rank: RANK,
    path: skill.file,
    resourceBase: { kind: 'directory', path: directory },
    locator: skill.file,
  }
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - context carrying `skills`.
 */
export function apply(ctx) {
  /** One log line per distinct failure, not one per catalog read. */
  const reported = new Map()

  function report(errors) {
    for (const failure of errors) {
      const message = `${failure.file}: ${failure.message}`
      if (reported.has(failure.file) && reported.get(failure.file) === message) continue
      reported.set(failure.file, message)
      ctx.logger?.warn?.(`[skill-pack] ${message}`)
    }
  }

  ctx.skills.registerProvider(control => ({
    name: PROVIDER,
    async list(options) {
      const { skills, errors, complete } = await scanSkillRoot(SKILL_ROOT, options)
      report(errors)
      return { candidates: skills.map(summaryOf), complete }
    },
    async get(candidate, options) {
      const file = typeof candidate.locator === 'string' ? candidate.locator : candidate.path
      if (typeof file !== 'string' || file.length === 0) return undefined
      let raw
      try {
        raw = await readFile(file, { encoding: 'utf8', signal: options.signal })
      } catch (error) {
        if (options.signal?.aborted === true) throw error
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
      const { rank: _rank, locator: _locator, ...summary } = summaryOf({ ...skill, file })
      return { ...summary, content: skill.content }
    },
  }))
}
