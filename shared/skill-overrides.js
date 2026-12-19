/**
 * Host-only persistent invocation overrides for repository-pack skills.
 *
 * The file lives at `$DSH_HOME/ck-plugin-suite/skill-overrides.json` and has
 * the logical format `{ version: 1, overrides: { [key]: { modelInvocable,
 * userInvocable } } }`. A key contains the provider and skill name in its
 * prefix and a SHA-256 digest of provider, name and the normalized path
 * relative to the pack root. Moving or reinstalling the pack therefore keeps
 * the same key while the checked-in `skills/` files stay untouched.
 *
 * All writes take the shared file-store lock for the whole read-modify-write
 * and replace the file atomically. Reads only observe complete committed JSON.
 */
import { createHash } from 'node:crypto'
import { isAbsolute, join, relative, sep } from 'node:path'
import { dshHome } from './compat.js'
import {
  STORE_STATUS,
  atomicWriteFile,
  jsonText,
  readJsonFile,
  readTextFile,
  storeError,
  withStoreLock,
} from './file-store.js'

export const SKILL_OVERRIDES_VERSION = 1
export const SKILL_OVERRIDES_FILE = 'skill-overrides.json'
/** Cordis event emitted after an override write so providers drop cached catalogs. */
export const SKILL_OVERRIDES_CHANGED_EVENT = 'ck-plugin-suite/skill-overrides-changed'

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function corrupt(message) {
  return storeError(STORE_STATUS.corrupt, 'store-corrupt', message)
}

function emptyDocument() {
  return { version: SKILL_OVERRIDES_VERSION, overrides: {} }
}

function defineEntry(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  })
}

/** Default override file under the DSH home. */
export function skillOverridesPath(home = dshHome()) {
  return join(home, 'ck-plugin-suite', SKILL_OVERRIDES_FILE)
}

/**
 * Validate one complete invocation policy read from a durable boundary.
 * @param {unknown} value
 * @param {string} [subject]
 */
export function normalizeInvocation(value, subject = 'invocation') {
  if (!isPlainObject(value)
    || typeof value.modelInvocable !== 'boolean'
    || typeof value.userInvocable !== 'boolean') {
    throw new TypeError(`${subject} 必须包含布尔值 modelInvocable 与 userInvocable。`)
  }
  return { modelInvocable: value.modelInvocable, userInvocable: value.userInvocable }
}

function normalizeRelativePath(relativePath) {
  if (typeof relativePath !== 'string') throw new TypeError('relativePath 必须是字符串。')
  let normalized = relativePath.replaceAll('\\', '/')
  while (normalized.startsWith('./')) normalized = normalized.slice(2)
  if (normalized.length === 0
    || normalized.startsWith('/')
    || /^[A-Za-z]:\//u.test(normalized)
    || normalized.split('/').some(segment => segment.length === 0 || segment === '..')) {
    throw new TypeError(`技能相对路径无效：${JSON.stringify(relativePath)}`)
  }
  return normalized
}

/**
 * Stable override key for a pack skill. The prefix names the provider; the
 * digest covers provider, skill name and normalized relative path, so neither
 * a renamed install root nor another skill with the same path can collide.
 * @param {{provider: string, name: string, relativePath: string}} identity
 */
export function skillOverrideKey(identity) {
  const { provider, name, relativePath } = identity ?? {}
  if (typeof provider !== 'string' || provider.length === 0) {
    throw new TypeError('provider 必须是非空字符串。')
  }
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('name 必须是非空字符串。')
  }
  const normalized = normalizeRelativePath(relativePath)
  const digest = createHash('sha256')
    .update(JSON.stringify([provider, name, normalized]))
    .digest('hex')
  return `@${provider}/${digest}`
}

/**
 * Compute the override key for an absolute skill file when it is inside the
 * given pack root; paths outside the root are not override-backed.
 * @param {{provider: string, name: string, root: string, file: string}} input
 * @returns {string | null}
 */
export function skillOverrideKeyForFile({ provider, name, root, file }) {
  if (typeof root !== 'string' || root.length === 0
    || typeof file !== 'string' || file.length === 0) return null
  const rel = relative(root, file)
  if (rel.length === 0 || isAbsolute(rel)) return null
  const normalized = rel.split(sep).join('/')
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) return null
  return skillOverrideKey({ provider, name, relativePath: normalized })
}

/**
 * Validate a loaded override document and return a defensive plain copy.
 * Unknown versions, malformed entries and non-boolean policies are corrupt.
 * @param {unknown} value
 */
export function normalizeOverridesDocument(value) {
  if (!isPlainObject(value)) throw corrupt('技能覆盖表格式无效：根对象必须是 JSON 对象，未做任何写入。')
  if (value.version !== SKILL_OVERRIDES_VERSION) {
    throw corrupt(`技能覆盖表版本不受支持：${String(value.version)}，未做任何写入。`)
  }
  if (!isPlainObject(value.overrides)) {
    throw corrupt('技能覆盖表格式无效：overrides 必须是对象，未做任何写入。')
  }
  const overrides = {}
  for (const [key, entry] of Object.entries(value.overrides)) {
    if (key.length === 0) throw corrupt('技能覆盖表包含空键，未做任何写入。')
    if (!isPlainObject(entry)
      || typeof entry.modelInvocable !== 'boolean'
      || typeof entry.userInvocable !== 'boolean') {
      throw corrupt(`技能覆盖表条目无效：${key}，未做任何写入。`)
    }
    defineEntry(overrides, key, {
      modelInvocable: entry.modelInvocable,
      userInvocable: entry.userInvocable,
    })
  }
  return { version: SKILL_OVERRIDES_VERSION, overrides }
}

/**
 * Read the override document. A missing file is an empty version-1 table;
 * corrupt JSON, a wrong version or malformed entries throw `store-corrupt`.
 * @param {string} [file]
 */
export async function readSkillOverrides(file = skillOverridesPath()) {
  const { value, text } = await readJsonFile(file)
  if (text === null) return emptyDocument()
  return normalizeOverridesDocument(value)
}

function normalizeInitialEntries(initial) {
  if (!isPlainObject(initial)) throw new TypeError('initial overrides 必须是对象。')
  const entries = {}
  for (const [key, policy] of Object.entries(initial)) {
    if (key.length === 0) throw new TypeError('override key 必须是非空字符串。')
    defineEntry(entries, key, normalizeInvocation(policy, `覆盖条目 ${key}`))
  }
  return entries
}

/**
 * Create the first-version override table only when the file does not exist.
 * Existing files are validated and returned untouched, so later pack updates
 * never reseed over earlier choices.
 * @param {string} file
 * @param {Record<string, {modelInvocable: boolean, userInvocable: boolean}>} initial
 */
export async function seedSkillOverridesIfMissing(file, initial) {
  const entries = normalizeInitialEntries(initial)
  return withStoreLock(file, async () => {
    const { value, text } = await readJsonFile(file)
    if (text !== null) return normalizeOverridesDocument(value)
    const document = { version: SKILL_OVERRIDES_VERSION, overrides: entries }
    await atomicWriteFile(file, jsonText(document), { mode: 0o600 })
    return document
  })
}

/**
 * Read the override table, seeding it once from `initial` when absent.
 * @param {string} file
 * @param {Record<string, {modelInvocable: boolean, userInvocable: boolean}>} initial
 */
export async function readOrSeedSkillOverrides(file, initial) {
  const { text } = await readTextFile(file)
  if (text !== null) return readSkillOverrides(file)
  return seedSkillOverridesIfMissing(file, initial)
}

/**
 * Apply a partial invocation change to one override entry under the store
 * lock. A missing entry starts from `basePolicy` (the checked-in frontmatter);
 * an existing entry is merged so concurrent writers changing different flags
 * do not overwrite each other.
 * @param {string} file
 * @param {string} key
 * @param {{modelInvocable?: boolean, userInvocable?: boolean}} patch
 * @param {{modelInvocable: boolean, userInvocable: boolean}} [basePolicy]
 */
export async function applySkillOverride(file, key, patch, basePolicy) {
  if (typeof key !== 'string' || key.length === 0) throw new TypeError('override key 必须是非空字符串。')
  if (!isPlainObject(patch)) throw new TypeError('调用设置的修改必须是对象。')
  const normalizedPatch = {}
  for (const field of ['modelInvocable', 'userInvocable']) {
    if (patch[field] === undefined) continue
    if (typeof patch[field] !== 'boolean') throw new TypeError(`${field} 必须是布尔值。`)
    normalizedPatch[field] = patch[field]
  }
  if (Object.keys(normalizedPatch).length === 0) {
    throw new TypeError('至少需要设置 modelInvocable 或 userInvocable 之一。')
  }
  const normalizedBase = basePolicy === undefined
    ? undefined
    : normalizeInvocation(basePolicy, 'base invocation')

  return withStoreLock(file, async () => {
    const { value, text } = await readJsonFile(file)
    const document = text === null ? emptyDocument() : normalizeOverridesDocument(value)
    const existing = hasOwn(document.overrides, key) ? document.overrides[key] : undefined
    const base = existing ?? normalizedBase
    if (base === undefined) {
      throw new TypeError(`覆盖条目 ${key} 没有基础 invocation，无法创建或更新。`)
    }
    const invocation = {
      modelInvocable: normalizedPatch.modelInvocable ?? base.modelInvocable,
      userInvocable: normalizedPatch.userInvocable ?? base.userInvocable,
    }
    const overrides = {}
    for (const [entryKey, entry] of Object.entries(document.overrides)) {
      defineEntry(overrides, entryKey, { ...entry })
    }
    defineEntry(overrides, key, invocation)
    const next = { version: SKILL_OVERRIDES_VERSION, overrides }
    await atomicWriteFile(file, jsonText(next), { mode: 0o600 })
    return { key, invocation: { ...invocation }, created: existing === undefined, document: next }
  })
}

/** Whether a stored override exists for this key and is complete. */
export function invocationOverride(overrides, key) {
  if (!isPlainObject(overrides) || typeof key !== 'string') return undefined
  const entry = hasOwn(overrides, key) ? overrides[key] : undefined
  return entry === undefined ? undefined : { ...entry }
}

/**
 * Tell registered providers that a committed override file changed. Cordis
 * dispatches emit listeners synchronously, so a following registry read sees
 * the fresh catalog before the route responds.
 * @param {object} ctx
 * @param {{file?: string, key?: string, invocation?: {modelInvocable: boolean, userInvocable: boolean}}} [detail]
 */
export function announceSkillOverridesChanged(ctx, detail = {}) {
  if (typeof ctx?.emit !== 'function') return
  try {
    ctx.emit(SKILL_OVERRIDES_CHANGED_EVENT, detail)
  } catch (error) {
    const message = error?.message ?? String(error)
    if (typeof ctx?.logger?.warn === 'function') {
      ctx.logger.warn(`[skill-overrides] 变更通知失败：${message}`)
    }
  }
}