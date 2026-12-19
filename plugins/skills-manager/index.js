/**
 * Host half of `@local/skills-manager`.
 *
 * The exact route `GET/POST /skills-manager/api` reads DSH's own `skills`
 * registry for the global catalog or for a workspace selected by `cwd` /
 * `sessionId`. It reports the global baseline, custom and project ranges, and
 * same-name shadowing. Invocation changes go through `setInvocation`:
 * ordinary writable skills rewrite two boolean frontmatter keys through the
 * YAML document AST; repository-pack skills write the Host-only override table
 * without touching the checked-in `skills/` files. Both paths use the shared
 * file locks and atomic replacement helper. The effective policy returned to
 * the browser is read back from the registry after the write.
 */
import { constants } from 'node:fs'
import { access, readFile, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { isMap, isScalar, parseDocument, visit } from 'yaml'
import { registerSecureRoute, readJsonBody, sendJson, sendRequestBodyFailure, STATUS_BY_CODE } from '../../shared/http.js'
import { atomicWriteFile, withStoreLock } from '../../shared/file-store.js'
import {
  announceSkillOverridesChanged,
  applySkillOverride,
  skillOverrideKeyForFile,
  skillOverridesPath,
} from '../../shared/skill-overrides.js'

export const inject = ['webServer', 'skills', 'settings']

const ROUTE = '/skills-manager/api'
const MAX_BODY = 1_000_000
/** Settings namespace equals the profile entry id of dsh-skill-filesystem. */
const SETTINGS_NAMESPACE = 'skill-filesystem'
/** Provider registered by plugins/skill-pack/index.js. */
const PACK_PROVIDER = 'ck-pack'
/** Checked-in repository pack root shared with skill-pack. */
const PACK_ROOT = fileURLToPath(new URL('../../skills/', import.meta.url))
const REGISTRY_WAIT_MS = 2500
const REGISTRY_POLL_MS = 25

class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code ?? (status === STATUS_BY_CODE.badRequest ? 'badRequest' : 'internal')
    this.publicMessage = message
  }
}

function badRequest(message, code) {
  return new HttpError(STATUS_BY_CODE.badRequest, message, code)
}

/** Only publicMessage may reach the browser; the original error is logged. */
function fail(res, error, fallback) {
  if (!Number.isInteger(error?.status) || error.status >= 500) console.error('[skills-manager]', error)
  const body = {
    ok: false,
    error: typeof error?.publicMessage === 'string' ? error.publicMessage : fallback,
  }
  if (typeof error?.code === 'string') body.code = error.code
  sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal, body)
}

/**
 * Whether this skill's instruction file can actually be rewritten.
 * An app.asar entry is readable but not writable, and a runtime skill has no
 * file at all; both are reported as non-writable.
 * @param {unknown} path - absolute instruction file path from the catalog.
 */
export async function isWritableFile(path) {
  if (typeof path !== 'string' || path.length === 0) return false
  try {
    await access(path, constants.W_OK)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// YAML frontmatter rewriting
// ---------------------------------------------------------------------------

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

const INVOCATION_KEYS = [
  { field: 'modelInvocable', key: 'disable-model-invocation' },
  { field: 'userInvocable', key: 'user-invocable' },
]

function rawForField(field, value) {
  if (field === 'modelInvocable') return value ? 'false' : 'true'
  return value ? 'true' : 'false'
}

function fieldValueFromRaw(field, raw) {
  return field === 'modelInvocable' ? raw !== true : raw
}

function fieldForKey(key) {
  if (key === 'disable-model-invocation') return 'modelInvocable'
  if (key === 'user-invocable') return 'userInvocable'
  return undefined
}

function normalizePatch(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw badRequest('调用设置的修改必须是对象。', 'invalid-invocation')
  }
  const normalized = {}
  for (const { field } of INVOCATION_KEYS) {
    if (patch[field] === undefined) continue
    if (typeof patch[field] !== 'boolean') throw badRequest(`${field} 必须是布尔值。`, 'invalid-invocation')
    normalized[field] = patch[field]
  }
  if (Object.keys(normalized).length === 0) {
    throw badRequest('至少需要设置 modelInvocable 或 userInvocable 之一。', 'missing-invocation')
  }
  return normalized
}

/** Locate the exact byte range of the opening/closing frontmatter fences. */
function locateFrontmatter(text) {
  if (typeof text !== 'string') throw new TypeError('skill text must be a string')
  const openEnd = text.indexOf('\n')
  const firstLine = (openEnd < 0 ? text : text.slice(0, openEnd)).replace(/\r$/u, '')
  if (firstLine.trim() !== '---') {
    throw badRequest('技能文件没有 YAML frontmatter，请先补充 frontmatter 再修改调用设置。', 'no-frontmatter')
  }
  if (openEnd < 0) {
    throw badRequest('技能的 YAML frontmatter 缺少结束的 --- 行，请先补全。', 'unterminated-frontmatter')
  }
  const yamlStart = openEnd + 1
  let lineStart = yamlStart
  while (lineStart <= text.length) {
    const newline = text.indexOf('\n', lineStart)
    const lineEnd = newline < 0 ? text.length : newline
    const line = text.slice(lineStart, lineEnd).replace(/\r$/u, '')
    if (line.trim() === '---') {
      return {
        yamlStart,
        yamlEnd: lineStart,
        bodyStart: newline < 0 ? text.length : newline + 1,
        newline: text[openEnd - 1] === '\r' ? '\r\n' : '\n',
      }
    }
    if (newline < 0) break
    lineStart = newline + 1
  }
  throw badRequest('技能的 YAML frontmatter 缺少结束的 --- 行，请先补全。', 'unterminated-frontmatter')
}

function yamlError(error) {
  if (error?.code === 'DUPLICATE_KEY') {
    return badRequest('技能 frontmatter 含重复键，无法安全局部修改，请先整理为唯一键。', 'duplicate-key')
  }
  if (error instanceof HttpError) return error
  const first = String(error?.message ?? error).split('\n')[0]
  return badRequest(`技能 frontmatter 的 YAML 无法安全解析：${first}。请先整理 frontmatter。`, 'invalid-yaml')
}

/**
 * Parse only the frontmatter as a YAML Document and reject every construct
 * whose local text replacement would not be reliable: duplicate or oddly
 * shaped top-level keys, anchors/aliases anywhere, and non-block root maps.
 */
function inspectFrontmatter(text) {
  const region = locateFrontmatter(text)
  const source = text.slice(region.yamlStart, region.yamlEnd)
  let doc
  try {
    doc = parseDocument(source)
  } catch (error) {
    throw yamlError(error)
  }
  if (Array.isArray(doc.errors) && doc.errors.length > 0) throw yamlError(doc.errors[0])

  let hasAnchor = false
  let hasAlias = false
  visit(doc, {
    Node(_key, node) {
      if (node?.anchor) hasAnchor = true
    },
    Alias() {
      hasAlias = true
    },
  })
  if (hasAnchor || hasAlias) {
    throw badRequest('技能 frontmatter 含 YAML 锚点或别名，无法安全局部修改，请先展开为普通值。', 'unsafe-yaml')
  }

  let map = null
  if (doc.contents !== null && doc.contents !== undefined) {
    if (!isMap(doc.contents) || doc.contents.flow === true || doc.contents.flowStyle === true) {
      throw badRequest('技能 frontmatter 必须是块式 YAML 映射，不能是标量、序列或流式映射。', 'unsupported-yaml')
    }
    map = doc.contents
    const seen = new Set()
    for (const pair of map.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
        throw badRequest('技能 frontmatter 顶层键必须是简单的字符串键，无法安全局部修改。', 'unsupported-key')
      }
      const key = String(pair.key.value)
      if (seen.has(key)) {
        throw badRequest(`技能 frontmatter 顶层键重复：${key}，无法安全局部修改，请先整理。`, 'duplicate-key')
      }
      seen.add(key)
    }
  }
  return { region, doc, map, source }
}

/** Accept exactly the boolean spellings DSH's skill frontmatter parser accepts. */
function booleanNodeValue(node, key) {
  if (!isScalar(node)) {
    throw badRequest(`frontmatter 字段 ${key} 必须是布尔标量，无法安全改写当前写法。`, 'invalid-boolean')
  }
  const value = node.value
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  if (value === 0 || value === '0') return false
  if (typeof value === 'string') {
    switch (value.toLowerCase()) {
      case 'true':
      case 'yes':
      case 'on':
        return true
      case 'false':
      case 'no':
      case 'off':
        return false
      default:
        break
    }
  }
  throw badRequest(`frontmatter 字段 ${key} 必须是布尔值（true/false），无法安全改写当前值。`, 'invalid-boolean')
}

function effectivePolicyFromMap(map) {
  const policy = { modelInvocable: true, userInvocable: true }
  if (map === null) return policy
  for (const pair of map.items) {
    const key = String(pair.key.value)
    const field = fieldForKey(key)
    if (field === undefined) continue
    policy[field] = fieldValueFromRaw(field, booleanNodeValue(pair.value, key))
  }
  return policy
}

function expectedPolicyFromMap(map, patch) {
  const expected = { modelInvocable: true, userInvocable: true }
  if (map === null) {
    for (const field of Object.keys(patch)) expected[field] = patch[field]
    return expected
  }
  for (const pair of map.items) {
    const key = String(pair.key.value)
    const field = fieldForKey(key)
    if (field === undefined) continue
    if (hasOwn(patch, field)) {
      expected[field] = patch[field]
    } else {
      expected[field] = fieldValueFromRaw(field, booleanNodeValue(pair.value, key))
    }
  }
  for (const field of Object.keys(patch)) {
    if (!map.items.some(pair => fieldForKey(String(pair.key.value)) === field)) expected[field] = patch[field]
  }
  return expected
}

function rootIndent(source, map) {
  if (!map || map.items.length === 0) return ''
  const start = map.items[0]?.key?.range?.[0]
  if (!Number.isInteger(start)) return ''
  const lineStart = source.lastIndexOf('\n', start - 1) + 1
  const before = source.slice(lineStart, start)
  return /^[ \t]*$/u.test(before) ? before : ''
}

function colonForPair(source, pair, key) {
  const keyEnd = pair.key?.range?.[1]
  if (!Number.isInteger(keyEnd)) throw badRequest(`无法定位 frontmatter 字段 ${key} 的键范围。`, 'unsafe-yaml')
  const colon = source.indexOf(':', keyEnd)
  if (colon < 0 || !/^[ \t]*$/u.test(source.slice(keyEnd, colon))) {
    throw badRequest(`无法定位 frontmatter 字段 ${key} 的值位置。`, 'unsafe-yaml')
  }
  return colon
}

/**
 * Safely rewrite `disable-model-invocation` / `user-invocable` in a skill's
 * YAML frontmatter. Only the target scalar ranges (or a missing key line) are
 * edited; comments, indentation, CRLF and every other field stay byte-for-byte
 * intact. The result is reparsed before it is returned and both effective
 * values must equal the expected policy.
 * @param {string} text - complete skill file.
 * @param {{modelInvocable?: boolean, userInvocable?: boolean}} rawPatch
 * @returns {string}
 */
export function rewriteInvocation(text, rawPatch) {
  const patch = normalizePatch(rawPatch)
  const { region, map, source } = inspectFrontmatter(text)
  const expected = expectedPolicyFromMap(map, patch)
  const edits = []
  const missing = []

  for (const { field, key } of INVOCATION_KEYS) {
    if (!hasOwn(patch, field)) continue
    const desired = patch[field]
    const pair = map?.items.find(item => String(item.key.value) === key)
    if (pair === undefined) {
      missing.push(`${key}: ${rawForField(field, desired)}`)
      continue
    }
    const node = pair.value
    if (!isScalar(node)) {
      throw badRequest(`frontmatter 字段 ${key} 必须是布尔标量，无法安全改写当前写法。`, 'invalid-boolean')
    }
    if (node.value === null) {
      const raw = source.slice(node.range[0], node.range[1])
      if (raw.length > 0) {
        // Explicit YAML null (`~`, `null`) occupies a real scalar range.
        edits.push({
          start: region.yamlStart + node.range[0],
          end: region.yamlStart + node.range[1],
          text: rawForField(field, desired),
        })
      } else {
        // An empty value has a zero-width scalar range; insert directly after
        // the colon, before any preserved spacing/comment on that line.
        const colon = colonForPair(source, pair, key)
        edits.push({
          start: region.yamlStart + colon + 1,
          end: region.yamlStart + colon + 1,
          text: ` ${rawForField(field, desired)}`,
        })
      }
      continue
    }
    const currentRaw = booleanNodeValue(node, key)
    if (fieldValueFromRaw(field, currentRaw) === desired) continue
    edits.push({
      start: region.yamlStart + node.range[0],
      end: region.yamlStart + node.range[1],
      text: rawForField(field, desired),
    })
  }

  if (missing.length > 0) {
    const indent = rootIndent(source, map)
    // Preserve the historical insertion order: user-invocable, then disable-model-invocation.
    const lines = missing.reverse().map(line => `${indent}${line}`).join(region.newline) + region.newline
    edits.push({ start: region.yamlStart, end: region.yamlStart, text: lines })
  }

  let next = text
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) {
    next = `${next.slice(0, edit.start)}${edit.text}${next.slice(edit.end)}`
  }

  const verified = inspectFrontmatter(next)
  const actual = effectivePolicyFromMap(verified.map)
  if (actual.modelInvocable !== expected.modelInvocable || actual.userInvocable !== expected.userInvocable) {
    throw new Error('技能 frontmatter 写回前校验失败：有效调用设置与期望不一致，未写入文件。')
  }
  return next
}

/** Legacy combined switch, implemented through the same safe AST rewrite. */
export function rewriteEnabled(text, enabled) {
  if (typeof enabled !== 'boolean') throw badRequest('enabled 必须是布尔值。', 'invalid-invocation')
  return rewriteInvocation(text, { modelInvocable: enabled, userInvocable: enabled })
}

/**
 * Read the effective invocation policy directly from one skill file's YAML
 * frontmatter, using the same boolean grammar as DSH.
 * @param {string} text
 */
export function readInvocationPolicy(text) {
  const { map } = inspectFrontmatter(text)
  return effectivePolicyFromMap(map)
}

// ---------------------------------------------------------------------------
// Catalog, scope resolution and read-only reporting
// ---------------------------------------------------------------------------

function readOptionalString(value, label) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw badRequest(`${label} 必须是字符串。`, 'invalid-scope')
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function serviceOf(ctx, name) {
  if (typeof ctx?.get === 'function') {
    try {
      return ctx.get(name)
    } catch {
      return undefined
    }
  }
  return ctx?.[name]
}

function sessionLookupError(error, sessionId) {
  if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND'
    || error?.code === 'SESSION_NOT_FOUND'
    || error?.status === STATUS_BY_CODE.notFound) {
    return badRequest(`找不到会话：${sessionId}`, 'session-not-found')
  }
  return error
}

/**
 * Resolve the working directory recorded for a session. Live sessions may
 * expose a projected current directory; cold sessions still carry `cwd` in
 * their header. `sessionQuery.observeSession` is preferred because it also
 * serves cold sessions without activating an Agent; `readSession` and the
 * sessions/agents registry are fallbacks for minimal hosts and tests.
 * @param {object} ctx
 * @param {string} sessionId
 * @returns {Promise<string>}
 */
export async function resolveSessionDirectory(ctx, sessionId) {
  const query = serviceOf(ctx, 'sessionQuery')
  if (query && typeof query.observeSession === 'function') {
    let observation
    try {
      observation = await query.observeSession(sessionId)
    } catch (error) {
      throw sessionLookupError(error, sessionId)
    }
    try {
      const projected = nonEmpty(observation?.projections?.values?.workingDirectory)
      const cwd = projected
        ?? nonEmpty(observation?.header?.cwd)
        ?? nonEmpty(observation?.session?.cwd)
      if (cwd !== undefined) return cwd
    } finally {
      const dispose = observation?.[Symbol.dispose] ?? observation?.dispose
      if (typeof dispose === 'function') {
        try {
          await dispose.call(observation)
        } catch (error) {
          console.warn('[skills-manager] session observation dispose failed', error)
        }
      }
    }
  }
  if (query && typeof query.readSession === 'function') {
    let log
    try {
      log = await query.readSession(sessionId)
    } catch (error) {
      throw sessionLookupError(error, sessionId)
    }
    const cwd = nonEmpty(log?.session?.cwd) ?? nonEmpty(log?.header?.cwd)
    if (cwd !== undefined) return cwd
  }
  const sessions = serviceOf(ctx, 'sessions')
  if (sessions && typeof sessions.get === 'function') {
    const live = sessions.get(sessionId)
    if (live !== undefined && live !== null) {
      const cwd = nonEmpty(live?.header?.cwd) ?? nonEmpty(live?.session?.header?.cwd)
      if (cwd !== undefined) return cwd
    }
  }
  const agents = serviceOf(ctx, 'agents')
  if (agents && typeof agents.get === 'function') {
    const live = agents.get(sessionId)
    const cwd = nonEmpty(live?.session?.header?.cwd) ?? nonEmpty(live?.header?.cwd)
    if (cwd !== undefined) return cwd
  }
  throw badRequest(`无法解析会话 ${sessionId} 的工作目录，无法读取当前工作区技能。`, 'session-directory-unavailable')
}

/**
 * Resolve GET query / POST body scope fields into one catalog lookup.
 * Accepted fields: `cwd`, `sessionId` (alias `session`), `scope` (`global` or
 * `workspace`). A workspace scope needs either `cwd` or `sessionId`.
 */
export async function resolveSkillView(ctx, rawInput = {}) {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {}
  let cwd = readOptionalString(input.cwd, 'cwd')
  let sessionId = readOptionalString(input.sessionId, 'sessionId')
  if (sessionId === undefined) sessionId = readOptionalString(input.session, 'session')
  let scopeName
  const scope = input.scope
  if (scope !== undefined && scope !== null) {
    if (typeof scope === 'string') {
      scopeName = scope.trim()
      if (scopeName.length === 0) scopeName = undefined
    } else if (typeof scope === 'object' && !Array.isArray(scope)) {
      cwd = cwd ?? readOptionalString(scope.cwd, 'cwd')
      sessionId = sessionId ?? readOptionalString(scope.sessionId ?? scope.session, 'sessionId')
      const mode = scope.mode ?? scope.kind
      if (mode !== undefined) {
        if (typeof mode !== 'string') throw badRequest('scope.mode 必须是字符串。', 'invalid-scope')
        scopeName = mode.trim()
      }
    } else {
      throw badRequest('scope 必须是 global、workspace 或带 cwd/sessionId 的对象。', 'invalid-scope')
    }
  }
  if (scopeName !== undefined && scopeName !== 'global' && scopeName !== 'workspace') {
    throw badRequest('scope 只能是 global 或 workspace。', 'invalid-scope')
  }
  if (cwd !== undefined && sessionId !== undefined) {
    throw badRequest('cwd 与 sessionId 只能提供其中一个。', 'ambiguous-scope')
  }
  if (scopeName === 'global' && (cwd !== undefined || sessionId !== undefined)) {
    throw badRequest('scope=global 时不能同时提供 cwd 或 sessionId。', 'ambiguous-scope')
  }
  if (scopeName === 'workspace' && cwd === undefined && sessionId === undefined) {
    throw badRequest('读取或修改当前工作区技能需要 cwd 或 sessionId。', 'missing-workspace')
  }
  if (cwd !== undefined) {
    return { mode: 'workspace', cwd, sessionId: null, resolvedFrom: 'cwd' }
  }
  if (sessionId !== undefined) {
    const directory = await resolveSessionDirectory(ctx, sessionId)
    return { mode: 'workspace', cwd: directory, sessionId, resolvedFrom: 'session' }
  }
  return { mode: 'global', cwd: null, sessionId: null, resolvedFrom: 'global' }
}

function registryRows(ctx, view) {
  if (typeof ctx.skills?.list !== 'function') throw new Error('Skills service is unavailable')
  if (view.mode === 'workspace') return ctx.skills.list({ cwd: view.cwd })
  return ctx.skills.list()
}

function registryInvocation(value) {
  if (value === null || typeof value !== 'object'
    || typeof value.modelInvocable !== 'boolean'
    || typeof value.userInvocable !== 'boolean') {
    throw new Error('技能注册表返回的 invocation 无效。')
  }
  return { modelInvocable: value.modelInvocable, userInvocable: value.userInvocable }
}

function bucketOfSource(source) {
  if (source.startsWith('project-')) return 'project'
  if (source === 'custom') return 'custom'
  return 'global'
}

function packOverrideKey(provider, name, path) {
  if (provider !== PACK_PROVIDER) return null
  try {
    return skillOverrideKeyForFile({ provider, name, root: PACK_ROOT, file: path })
  } catch {
    return null
  }
}

/**
 * Map one registry row to the browser payload. Read-only state is derived
 * from the actual path probe and override capability, never from `source`.
 */
async function mapSkill(skill, probeWritable) {
  const invocation = registryInvocation(skill.invocation)
  const source = typeof skill.source === 'string' ? skill.source : ''
  const provider = typeof skill.provider === 'string' ? skill.provider : ''
  const path = typeof skill.path === 'string' ? skill.path : ''
  const name = typeof skill.name === 'string' ? skill.name : ''
  const overrideSupported = packOverrideKey(provider, name, path) !== null
  const writable = await probeWritable(path)
  const readOnly = !overrideSupported && !writable
  const readOnlyReason = readOnly ? (path.length === 0 ? 'no-path' : 'not-writable') : null
  return {
    name,
    description: typeof skill.description === 'string' ? skill.description : '',
    whenToUse: typeof skill.whenToUse === 'string' ? skill.whenToUse : '',
    source,
    provider,
    path,
    bucket: bucketOfSource(source),
    invocation,
    modelInvocable: invocation.modelInvocable,
    userInvocable: invocation.userInvocable,
    writable,
    overrideSupported,
    writeMode: overrideSupported ? 'override' : (writable ? 'frontmatter' : 'read-only'),
    readOnly,
    readOnlyReason,
  }
}

function briefSkill(skill) {
  return {
    name: skill.name,
    source: skill.source,
    provider: skill.provider,
    path: skill.path,
    bucket: skill.bucket,
  }
}

/**
 * Locate the settings row by its exact namespace. Fuzzy matches would pick an
 * unrelated row that happens to carry a `customSkillDirs`-like key.
 */
export function readRoots(ctx) {
  let rows = []
  try {
    rows = ctx.settings?.describe?.() ?? []
  } catch {
    // A missing settings service leaves the roots empty but does not break GET.
  }
  if (!Array.isArray(rows)) rows = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const ns = typeof row.ns === 'string' ? row.ns : ''
    if (ns !== SETTINGS_NAMESPACE) continue
    const value = row.value
    const dirs = value && typeof value === 'object' && Array.isArray(value.customSkillDirs)
      ? value.customSkillDirs.filter(item => typeof item === 'string' && item.trim().length > 0)
      : []
    return { ns, customSkillDirs: dirs, revision: row.revision }
  }
  return { ns: '', customSkillDirs: [], revision: undefined }
}

/**
 * Read the global and requested catalog, then report effective winners,
 * the global baseline, custom/project ranges, same-name shadowing and
 * writability/override support. The workspace call always passes `{ cwd }`.
 */
export async function listSkillView(ctx, input = {}) {
  const view = await resolveSkillView(ctx, input)
  const rawRows = await registryRows(ctx, view)
  return buildSkillView(ctx, view, Array.isArray(rawRows) ? rawRows : [])
}

async function buildSkillView(ctx, view, effectiveRowsInput) {
  const rows = Array.isArray(effectiveRowsInput) ? effectiveRowsInput : []
  let globalRows
  let effectiveRows
  if (view.mode === 'global') {
    globalRows = rows
    effectiveRows = rows
  } else {
    globalRows = await registryRows(ctx, { mode: 'global' })
    effectiveRows = rows
  }
  const cache = new Map()
  const probeWritable = async path => {
    if (!cache.has(path)) cache.set(path, await isWritableFile(path))
    return cache.get(path)
  }
  const mapRows = async list => {
    const mapped = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      mapped.push(await mapSkill(item, probeWritable))
    }
    return mapped
  }
  const globalMapped = await mapRows(globalRows)
  const effectiveMapped = view.mode === 'global' ? globalMapped : await mapRows(effectiveRows)
  const globalByName = new Map(globalMapped.map(row => [row.name, row]))
  const shadows = []
  for (const winner of effectiveMapped) {
    const baseline = globalByName.get(winner.name)
    if (baseline === undefined) continue
    if (baseline.provider === winner.provider && baseline.path === winner.path && baseline.source === winner.source) continue
    shadows.push({ name: winner.name, winner: briefSkill(winner), shadowed: briefSkill(baseline) })
  }
  const shadowByName = new Map(shadows.map(item => [item.name, item]))
  const skills = effectiveMapped.map(row => ({ ...row, shadowedGlobal: shadowByName.has(row.name) }))
  const globalSkills = globalMapped.map(row => ({
    ...row,
    shadowedBy: shadowByName.get(row.name)?.winner ?? null,
  }))
  return {
    ok: true,
    view: {
      mode: view.mode,
      cwd: view.cwd,
      sessionId: view.sessionId,
      resolvedFrom: view.resolvedFrom,
    },
    skills,
    globalSkills,
    customSkills: skills.filter(skill => skill.bucket === 'custom'),
    projectSkills: skills.filter(skill => skill.bucket === 'project'),
    shadows,
    roots: readRoots(ctx),
  }
}

// ---------------------------------------------------------------------------
// Writes and effective state
// ---------------------------------------------------------------------------

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function findRegistered(rows, name, path) {
  if (!Array.isArray(rows)) return undefined
  return rows.find(skill => skill && typeof skill === 'object'
    && skill.name === name
    && (path === undefined || skill.path === path))
}

/**
 * Wait for DSH's provider cache to expose the committed invocation. Override
 * writes invalidate the pack provider synchronously; ordinary frontmatter
 * writes rely on the filesystem provider watcher, so poll for a bounded time.
 * If the watcher is delayed the just-validated written policy is the actual
 * state and is returned with `matched: false`.
 */
async function waitForRegistryInvocation(ctx, view, name, path, expected, options) {
  const waitMs = Number.isFinite(options?.registryTimeoutMs) ? Math.max(0, options.registryTimeoutMs) : REGISTRY_WAIT_MS
  const interval = Number.isFinite(options?.pollIntervalMs) ? Math.max(1, options.pollIntervalMs) : REGISTRY_POLL_MS
  const deadline = Date.now() + waitMs
  let latest
  while (true) {
    try {
      const rows = await registryRows(ctx, view)
      const found = findRegistered(rows, name, path)
      if (found !== undefined) {
        const invocation = registryInvocation(found.invocation)
        latest = { skill: found, invocation }
        if (invocation.modelInvocable === expected.modelInvocable
          && invocation.userInvocable === expected.userInvocable) {
          return { matched: true, ...latest }
        }
      }
    } catch (error) {
      if (Date.now() >= deadline) throw error
    }
    if (Date.now() >= deadline) {
      return { matched: false, skill: latest?.skill ?? null, invocation: { ...expected } }
    }
    await delay(interval)
  }
}

/**
 * Apply a partial invocation change to one skill and return the effective
 * policy read back from the registry.
 * @param {object} ctx
 * @param {object} body
 */
export async function setInvocation(ctx, body, options = {}) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是对象。')
  if (typeof body.name !== 'string' || body.name.trim().length === 0) throw badRequest('缺少技能名称。', 'missing-name')
  const name = body.name
  let path
  if (body.path !== undefined) {
    if (typeof body.path !== 'string' || body.path.length === 0) throw badRequest('path 必须是非空字符串。', 'invalid-path')
    path = body.path
  }
  const patch = {}
  for (const field of ['modelInvocable', 'userInvocable']) {
    if (body[field] === undefined) continue
    if (typeof body[field] !== 'boolean') throw badRequest(`${field} 必须是布尔值。`, 'invalid-invocation')
    patch[field] = body[field]
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw badRequest('enabled 必须是布尔值。', 'invalid-invocation')
    if (Object.keys(patch).length === 0) {
      patch.modelInvocable = body.enabled
      patch.userInvocable = body.enabled
    } else if ((hasOwn(patch, 'modelInvocable') && patch.modelInvocable !== body.enabled)
      || (hasOwn(patch, 'userInvocable') && patch.userInvocable !== body.enabled)) {
      throw badRequest('enabled 与独立调用开关冲突，请只使用 modelInvocable 或 userInvocable。', 'invalid-invocation')
    }
  }
  if (Object.keys(patch).length === 0) {
    throw badRequest('至少需要设置 modelInvocable 或 userInvocable 之一。', 'missing-invocation')
  }

  const view = await resolveSkillView(ctx, body)
  const rows = await registryRows(ctx, view)
  const found = findRegistered(rows, name, path)
  if (found === undefined) {
    throw badRequest(`在当前技能列表中找不到技能：${name}${path === undefined ? '' : `（${path}）`}`, 'skill-not-found')
  }
  const skillPath = typeof found.path === 'string' ? found.path : ''
  const provider = typeof found.provider === 'string' ? found.provider : ''
  const overrideKey = packOverrideKey(provider, name, skillPath)
  let expected
  let writeMode

  if (overrideKey !== null) {
    const basePolicy = registryInvocation(found.invocation)
    const file = options.overridesFile ?? skillOverridesPath()
    const updated = await applySkillOverride(file, overrideKey, patch, basePolicy)
    announceSkillOverridesChanged(ctx, { file, key: overrideKey, invocation: updated.invocation })
    expected = updated.invocation
    writeMode = 'override'
  } else {
    if (skillPath.length === 0) {
      throw badRequest('该技能没有文件路径，无法修改调用设置。', 'read-only-no-path')
    }
    if (!(await isWritableFile(skillPath))) {
      throw badRequest('该技能文件不可写，无法修改调用设置。', 'read-only-file')
    }
    let canonical
    try {
      canonical = await realpath(skillPath)
    } catch (error) {
      if (error?.code === 'ENOENT') throw badRequest('技能文件已不存在，请刷新后重试。', 'skill-file-missing')
      throw error
    }
    expected = await withStoreLock(canonical, async () => {
      let text
      try {
        text = await readFile(canonical, 'utf8')
      } catch (error) {
        if (error?.code === 'ENOENT') throw badRequest('技能文件已不存在，请刷新后重试。', 'skill-file-missing')
        throw error
      }
      const before = readInvocationPolicy(text)
      const target = {
        modelInvocable: patch.modelInvocable ?? before.modelInvocable,
        userInvocable: patch.userInvocable ?? before.userInvocable,
      }
      const next = rewriteInvocation(text, patch)
      const after = readInvocationPolicy(next)
      if (after.modelInvocable !== target.modelInvocable || after.userInvocable !== target.userInvocable) {
        throw new Error('技能 frontmatter 写回前校验失败：有效调用设置与期望不一致，未写入文件。')
      }
      await atomicWriteFile(canonical, next)
      return target
    })
    writeMode = 'frontmatter'
  }

  const matched = await waitForRegistryInvocation(ctx, view, name, found.path, expected, options)
  const finalInvocation = matched.matched ? matched.invocation : expected
  return {
    ok: true,
    name,
    path: matched.skill?.path ?? skillPath,
    invocation: finalInvocation,
    modelInvocable: finalInvocation.modelInvocable,
    userInvocable: finalInvocation.userInvocable,
    writeMode,
    registryRefreshed: matched.matched,
  }
}

/** Read one skill body for preview; never returns anything outside the registry. */
export async function readSkill(ctx, body) {
  if (body === null || typeof body !== 'object') throw badRequest('请求体必须是对象。')
  if (typeof body.name !== 'string' || body.name.trim().length === 0) throw badRequest('缺少技能名称。', 'missing-name')
  if (typeof ctx.skills?.get !== 'function') throw new Error('Skills service is unavailable')
  const view = await resolveSkillView(ctx, body)
  const options = view.mode === 'workspace' ? { cwd: view.cwd } : undefined
  const definition = await ctx.skills.get(body.name, options)
  if (!definition || typeof definition.content !== 'string') throw badRequest('该技能没有可预览的正文。', 'no-content')
  const MAX = 8000
  // Slice by code point so a surrogate pair at the boundary is not split.
  const chars = [...definition.content]
  return {
    ok: true,
    name: body.name,
    content: chars.slice(0, MAX).join(''),
    truncated: chars.length > MAX,
  }
}

export async function openSkill(ctx, body) {
  if (body === null || typeof body !== 'object') throw badRequest('请求体必须是对象。')
  if (typeof body.path !== 'string' || body.path.length === 0) throw badRequest('缺少文件路径。', 'missing-path')
  const view = await resolveSkillView(ctx, body)
  const skills = await registryRows(ctx, view)
  const skill = Array.isArray(skills) ? skills.find(item => item?.path === body.path) : undefined
  if (skill === undefined) throw badRequest('该路径不是当前列出的技能文件。', 'skill-not-found')
  if (!(await isWritableFile(skill.path))) throw badRequest('该技能文件不可写，无法通过系统程序打开。', 'read-only-file')
  return { ok: true, path: body.path }
}

/** Execute one POST action without the HTTP layer (shared by route and tests). */
export async function dispatchPost(ctx, body, options = {}) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是对象。')
  switch (body.action) {
    case 'refresh':
      return { ok: true }
    case 'setInvocation':
      return setInvocation(ctx, body, options)
    case 'setEnabled': {
      const legacy = body.enabled
      if (typeof legacy !== 'boolean') throw badRequest('enabled 必须是布尔值。', 'invalid-invocation')
      const { action: _action, enabled: _enabled, ...rest } = body
      const result = await setInvocation(ctx, {
        ...rest,
        modelInvocable: legacy,
        userInvocable: legacy,
      }, options)
      return { ...result, enabled: legacy }
    }
    case 'open':
      return openSkill(ctx, body)
    case 'read':
      return readSkill(ctx, body)
    default:
      throw badRequest(`未知操作：${String(body.action)}`, 'unknown-action')
  }
}

/** Build the HTTP handler for the exact authenticated route. */
export function createSkillsHandler(ctx, options = {}) {
  return async function handle(req, res) {
    if (req.method === 'GET') {
      try {
        const url = new URL(req.url || ROUTE, 'http://localhost')
        const input = {}
        for (const key of ['cwd', 'sessionId', 'session', 'scope']) {
          const value = url.searchParams.get(key)
          if (value !== null) input[key] = value
        }
        sendJson(res, 200, await listSkillView(ctx, input, options))
      } catch (error) {
        fail(res, error, 'Internal error.')
      }
      return
    }

    if (req.method === 'POST') {
      let body
      try {
        body = await readJsonBody(req, MAX_BODY)
      } catch (error) {
        console.error('[skills-manager] body read failed', error)
        sendRequestBodyFailure(res, error, 'Invalid JSON body')
        return
      }
      try {
        const result = await dispatchPost(ctx, body, options)
        sendJson(res, 200, result)
      } catch (error) {
        fail(res, error, 'Internal error.')
      }
      return
    }

    sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
  }
}

export function apply(ctx) {
  return registerSecureRoute(ctx, {
    path: ROUTE,
    handler: createSkillsHandler(ctx),
  })
}
