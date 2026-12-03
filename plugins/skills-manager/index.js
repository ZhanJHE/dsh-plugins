/**
 * Host half of `@local/skills-manager`.
 *
 * One exact route, `GET/POST /skills-manager/api`, backed by DSH's own
 * `skills` and `settings` services:
 * - GET lists the global skill catalog: custom `customSkillDirs` roots plus
 *   the user DSH/agents roots. It deliberately passes no cwd, so no project
 *   or session-specific root is included.
 * - POST performs one of four actions: `refresh`, `setEnabled`, `open`,
 *   `read`. Roots are read-only here: the current DSH release does not expose
 *   `customSkillDirs` as a volatile setting, so no write action is registered.
 *
 * The enable switch writes both invocation keys in one pass, preserving every
 * other byte, and commits through a same-directory temporary file plus rename
 * so a reader never sees a partial file. Writability is probed on the real
 * instruction file: skills inside the read-only app.asar and virtual runtime
 * skills without a path both fail the probe, so the browser never offers a
 * toggle that cannot succeed. Skills the repository pack ships are ordinary
 * files, so they stay toggleable like any user skill.
 */
import { constants } from 'node:fs'
import { access, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { registerSecureRoute, readJsonBody, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

export const inject = ['webServer', 'skills', 'settings', 'connection']

const ROUTE = '/skills-manager/api'
const MAX_BODY = 1_000_000
/** Settings namespace equals the profile entry id of dsh-skill-filesystem. */
const SETTINGS_NAMESPACE = 'skill-filesystem'

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
    this.code = status === STATUS_BY_CODE.badRequest ? 'badRequest' : 'internal'
    this.publicMessage = message
  }
}

function badRequest(message) {
  return new HttpError(STATUS_BY_CODE.badRequest, message)
}

const CONFLICT_MESSAGE = '设置已被其他窗口修改，请刷新后重试。'

/** DSH settings rejects a stale describe revision with SettingsConflictError. */
function isSettingsConflict(error) {
  return error?.code === 'SETTINGS_CONFLICT'
    || error?.name === 'SettingsConflictError'
    || error?.status === STATUS_BY_CODE.conflict
}

/** Only publicMessage may reach the browser; the original error is logged. */
function fail(res, error, fallback) {
  if (isSettingsConflict(error)) {
    console.warn('[skills-manager] settings revision conflict')
    sendJson(res, STATUS_BY_CODE.conflict, { ok: false, error: CONFLICT_MESSAGE })
    return
  }
  console.error('[skills-manager]', error)
  sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal, {
    ok: false,
    error: typeof error?.publicMessage === 'string' ? error.publicMessage : fallback,
  })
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

/**
 * Global skill catalog. With no cwd, dsh-skill-filesystem skips project roots
 * and returns only custom, user DSH, user agents and runtime skills.
 */
async function listSkills(ctx) {
  if (typeof ctx.skills?.list !== 'function') throw new Error('Skills service is unavailable')
  const rows = await ctx.skills.list()
  const list = Array.isArray(rows) ? rows : []
  const result = []
  for (const skill of list) {
    if (!skill || typeof skill !== 'object') continue
    const invocation = skill.invocation && typeof skill.invocation === 'object' ? skill.invocation : {}
    const source = typeof skill.source === 'string' ? skill.source : ''
    const path = typeof skill.path === 'string' ? skill.path : ''
    result.push({
      name: typeof skill.name === 'string' ? skill.name : '',
      description: typeof skill.description === 'string' ? skill.description : '',
      whenToUse: typeof skill.whenToUse === 'string' ? skill.whenToUse : '',
      source,
      provider: typeof skill.provider === 'string' ? skill.provider : '',
      path,
      // The probe is the authority, not the source label: a repository-pack
      // skill is `bundled` yet lives in a writable checkout.
      writable: await isWritableFile(path),
      modelInvocable: invocation.modelInvocable,
      userInvocable: invocation.userInvocable,
    })
  }
  return result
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
 * Split a YAML scalar's trailing comment from its value. A `#` inside quotes
 * is data, not a comment; the whitespace run before a real comment is kept so
 * a rewrite changes only the boolean value.
 */
function trailingComment(valuePart) {
  let quote = ''
  for (let index = 0; index < valuePart.length; index += 1) {
    const char = valuePart[index]
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char !== '#' || (index > 0 && !/\s/u.test(valuePart[index - 1]))) continue
    let gapStart = index
    while (gapStart > 0 && /\s/u.test(valuePart[gapStart - 1])) gapStart -= 1
    return { gap: valuePart.slice(gapStart, index), comment: valuePart.slice(index) }
  }
  return { gap: '', comment: '' }
}

/** Replace the two invocation keys in YAML frontmatter; every other line stays verbatim. */
export function rewriteEnabled(text, enabled) {
  const entries = [
    ['disable-model-invocation', enabled ? 'false' : 'true'],
    ['user-invocable', enabled ? 'true' : 'false'],
  ]
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/u)

  if (lines.length === 0 || lines[0].trim() !== '---') {
    throw badRequest('技能文件没有 YAML frontmatter，请先补充 frontmatter 再切换启用状态。')
  }
  let close = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      close = index
      break
    }
  }
  if (close < 0) {
    throw badRequest('技能的 YAML frontmatter 缺少结束的 --- 行，请先补全。')
  }

  const head = lines.slice(1, close)
  for (const [key, desired] of entries) {
    // Only a top-level key carries invocation policy. An indented same-name
    // key belongs to another mapping and must not be rewritten by mistake.
    const pattern = new RegExp(`^${key}(\\s*:\\s*)(.*)$`)
    let changed = false
    for (let index = 0; index < head.length && !changed; index += 1) {
      const match = pattern.exec(head[index])
      if (!match) continue
      const { gap, comment } = trailingComment(match[2])
      head[index] = `${key}${match[1]}${desired}${comment ? `${gap || ' '}${comment}` : ''}`
      changed = true
    }
    if (!changed) head.unshift(`${key}: ${desired}`)
  }

  return ['---', ...head, '---', ...lines.slice(close + 1)].join(newline)
}

async function atomicWrite(path, text) {
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.tmp`)
  try {
    await writeFile(temp, text, 'utf8')
    await rename(temp, path)
  } catch (error) {
    try {
      await unlink(temp)
    } catch {
      // The temp file may never have been created; the original is untouched.
    }
    throw error
  }
}

async function setEnabled(ctx, body) {
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    throw badRequest('缺少技能名称')
  }
  if (typeof body.enabled !== 'boolean') throw badRequest('enabled 必须是布尔值')

  const skills = await listSkills(ctx)
  const skill = skills.find(item => item.name === body.name)
  if (!skill) throw badRequest(`找不到技能：${body.name}`)
  if (!skill.writable) {
    throw badRequest(skill.path.length === 0
      ? '该技能没有文件路径，无法切换启用状态'
      : '该技能文件不可写，无法切换启用状态')
  }

  const text = await readFile(skill.path, 'utf8')
  const next = rewriteEnabled(text, body.enabled)
  await atomicWrite(skill.path, next)
  return { ok: true, name: skill.name, enabled: body.enabled }
}

/** Read one skill body for preview; never returns anything outside the registry. */
async function readSkill(ctx, body) {
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    throw badRequest('缺少技能名称')
  }
  const skills = await listSkills(ctx)
  if (!skills.some(item => item.name === body.name)) throw badRequest(`找不到技能：${body.name}`)
  const definition = await ctx.skills.get(body.name)
  if (!definition || typeof definition.content !== 'string') throw badRequest('该技能没有可预览的正文')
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

async function openSkill(ctx, body) {
  if (typeof body.path !== 'string' || body.path.length === 0) throw badRequest('缺少文件路径')
  const skills = await listSkills(ctx)
  const skill = skills.find(item => item.path === body.path)
  if (!skill) throw badRequest('该路径不是当前列出的技能文件')
  if (!skill.writable) throw badRequest('该技能文件不可写，无法通过系统程序打开')
  return { ok: true, path: body.path }
}

export function apply(ctx) {
  return registerSecureRoute(ctx, {
    path: ROUTE,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        try {
          const skills = await listSkills(ctx)
          sendJson(res, 200, { ok: true, skills, roots: readRoots(ctx) })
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
          sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest, {
            ok: false,
            error: typeof error?.publicMessage === 'string' ? error.publicMessage : 'Invalid JSON body',
          })
          return
        }
        try {
          let result
          switch (body.action) {
            case 'refresh':
              result = { ok: true }
              break
            case 'setEnabled':
              result = await setEnabled(ctx, body)
              break
            case 'open':
              result = await openSkill(ctx, body)
              break
            case 'read':
              result = await readSkill(ctx, body)
              break
            default:
              throw badRequest(`未知操作：${String(body.action)}`)
          }
          sendJson(res, 200, result)
        } catch (error) {
          fail(res, error, 'Internal error.')
        }
        return
      }

      sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
    },
  })
}
