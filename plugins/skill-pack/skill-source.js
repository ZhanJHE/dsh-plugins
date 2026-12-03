/**
 * Repository skill source.
 *
 * Host-side only. Reads the checked-in `skills/` directory and turns it into
 * skill-registry candidates. The frontmatter contract mirrors DSH's own
 * filesystem provider: required `name` (kebab-case) and `description`, optional
 * `whenToUse`, and the two invocation keys. Discovery is one level deep, so
 * `skills/pool/` (leaf skills referenced by the group skills) is never
 * registered as a skill of its own.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Mirrors `BUNDLED_SKILL_RANK` in @deepseek-ai/dsh-skill. */
export const RANK = 600
/** Provider label shown in the skill catalog payloads. */
export const PROVIDER = 'ck-pack'
/** Discovery source label; `bundled` keeps the repo pack below every user root. */
export const SOURCE = 'bundled'

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const TRUE_WORDS = new Set(['true', 'yes', 'on', '1'])
const FALSE_WORDS = new Set(['false', 'no', 'off', '0'])
/** A skill file is either a directory bundle or a flat file at the root. */
const MARKDOWN_SUFFIX = /\.md$/iu

function unquote(raw) {
  const text = raw.trim()
  if (text.length < 2) return text
  const first = text[0]
  const last = text[text.length - 1]
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) return text.slice(1, -1)
  return text
}

/** Strict boolean grammar: a rejected spelling drops the skill instead of permitting a surface. */
function booleanOf(key, raw, file) {
  const value = raw.trim().toLowerCase()
  if (TRUE_WORDS.has(value)) return true
  if (FALSE_WORDS.has(value)) return false
  throw new Error(`${file}: frontmatter ${key} must be a boolean, got ${JSON.stringify(raw.trim())}`)
}

/**
 * Parse one SKILL.md: frontmatter fields plus the instruction body.
 * @param {string} text - full file contents.
 * @param {string} file - path used in diagnostics.
 */
export function parseSkill(text, file = 'SKILL.md') {
  const lines = text.split(/\r?\n/u)
  if (lines[0]?.trim() !== '---') throw new Error(`${file}: no YAML frontmatter`)
  let close = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      close = index
      break
    }
  }
  if (close < 0) throw new Error(`${file}: unterminated YAML frontmatter`)

  const fields = {}
  for (let index = 1; index < close; index += 1) {
    const line = lines[index]
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    // Only top-level `key: value` lines are read; nested mappings stay opaque.
    const match = /^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/u.exec(line)
    if (!match) continue
    const key = match[1]
    const value = match[2] ?? ''
    if (/^[|>][+-]?$/u.test(value.trim())) {
      const block = []
      let next = index + 1
      for (; next < close; next += 1) {
        if (lines[next].trim() === '') {
          block.push('')
          continue
        }
        if (!/^\s/u.test(lines[next])) break
        block.push(lines[next].trim())
      }
      fields[key] = block.join(value.trim().startsWith('>') ? ' ' : '\n').trim()
      index = next - 1
      continue
    }
    fields[key] = unquote(value)
  }

  const name = fields.name ?? ''
  if (!KEBAB.test(name)) throw new Error(`${file}: invalid skill name ${JSON.stringify(name)}`)
  const description = (fields.description ?? '').trim()
  if (description.length === 0) throw new Error(`${file}: no description`)
  const whenToUse = (fields.whenToUse ?? '').trim()
  const modelInvocable = fields['disable-model-invocation'] === undefined
    ? true
    : !booleanOf('disable-model-invocation', fields['disable-model-invocation'], file)
  const userInvocable = fields['user-invocable'] === undefined
    ? true
    : booleanOf('user-invocable', fields['user-invocable'], file)

  return {
    name,
    description,
    whenToUse,
    invocation: { modelInvocable, userInvocable },
    content: lines.slice(close + 1).join('\n').trim(),
  }
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * List the skill files directly under one root: `<name>/SKILL.md` bundles plus
 * `<name>.md` flat files. A directory without SKILL.md is not a skill.
 * @param {string} root - absolute skills directory.
 */
export async function listSkillFiles(root) {
  const entries = await readdir(root, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const file = join(root, entry.name, 'SKILL.md')
      if (await isFile(file)) files.push({ name: entry.name, file })
      continue
    }
    if (entry.isFile() && MARKDOWN_SUFFIX.test(entry.name)) {
      files.push({ name: entry.name.replace(MARKDOWN_SUFFIX, ''), file: join(root, entry.name) })
    }
  }
  files.sort((left, right) => left.name.localeCompare(right.name))
  return files
}

/**
 * Discover every skill under the repository root.
 *
 * A missing file or invalid frontmatter is a persistent skip: the catalog stays
 * complete and the skill simply does not exist. Any other I/O failure makes the
 * observation incomplete so the registry retries it on the next lookup.
 * @param {string} root - absolute skills directory.
 * @param {{ signal?: AbortSignal }} [options] - cancellation signal.
 */
export async function scanSkillRoot(root, options = {}) {
  const files = await listSkillFiles(root)
  const skills = []
  const errors = []
  let complete = true
  const seen = new Map()
  for (const entry of files) {
    if (options.signal?.aborted === true) throw options.signal.reason ?? new Error('aborted')
    let raw
    try {
      raw = await readFile(entry.file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue
      complete = false
      errors.push({ file: entry.file, message: String(error?.message ?? error) })
      continue
    }
    let skill
    try {
      skill = parseSkill(raw, entry.file)
    } catch (error) {
      errors.push({ file: entry.file, message: String(error?.message ?? error) })
      continue
    }
    const previous = seen.get(skill.name)
    if (previous !== undefined) {
      errors.push({ file: entry.file, message: `duplicate skill name ${skill.name} (already ${previous})` })
      continue
    }
    seen.set(skill.name, entry.file)
    skills.push({ ...skill, file: entry.file })
  }
  return { skills, errors, complete }
}
