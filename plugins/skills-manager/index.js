/**
 * Host half of `@local/skills-manager`.
 *
 * One exact route, `GET/POST /skills-manager/api`, backed by DSH's own
 * `skills`, `settings`, `sessions` and `workingDirectory` services:
 * - GET lists the skills visible from the first live Session's cwd, plus the
 *   `customSkillDirs` roots owned by the skill-filesystem settings namespace.
 * - POST performs one of five actions: `refresh`, `setRoots`,
 *   `toggleInvocation`, `open`, `read`.
 *
 * Invocation toggles edit exactly one key in the skill file's YAML
 * frontmatter, preserving every other byte, and commit through a same-directory
 * temporary file plus rename so a reader never sees a partial file.
 */
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { registerSecureRoute, readJsonBody, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

export const inject = ['webServer', 'skills', 'settings', 'sessions', 'workingDirectory', 'connection']

const ROUTE = '/skills-manager/api'
const MAX_BODY = 1_000_000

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

/** cwd of the first live Session that has one; otherwise the process cwd. */
function resolveCwd(ctx) {
  try {
    const sessions = ctx.sessions?.list?.() ?? []
    for (const session of sessions) {
      try {
        const cwd = ctx.workingDirectory?.get?.(session)
        if (typeof cwd === 'string' && cwd.length > 0) return cwd
      } catch {
        // This Session has no directory; try the next one.
      }
    }
  } catch {
    // No sessions service: fall through to the process directory.
  }
  return process.cwd()
}

async function listSkills(ctx, cwd) {
  if (typeof ctx.skills?.list !== 'function') throw new Error('Skills service is unavailable')
  const rows = await ctx.skills.list({ cwd })
  const list = Array.isArray(rows) ? rows : []
  return list.filter(skill => skill && typeof skill === 'object').map(skill => {
    const invocation = skill.invocation && typeof skill.invocation === 'object' ? skill.invocation : {}
    return {
      name: typeof skill.name === 'string' ? skill.name : '',
      description: typeof skill.description === 'string' ? skill.description : '',
      whenToUse: typeof skill.whenToUse === 'string' ? skill.whenToUse : '',
      source: typeof skill.source === 'string' ? skill.source : '',
      provider: typeof skill.provider === 'string' ? skill.provider : '',
      path: typeof skill.path === 'string' ? skill.path : '',
      modelInvocable: invocation.modelInvocable,
      userInvocable: invocation.userInvocable,
    }
  })
}

/**
 * Locate the settings row that owns `customSkillDirs`. A namespace whose name
 * mentions `skill-filesystem` wins, otherwise the row carrying the key wins.
 */
function readRoots(ctx) {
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
    const value = row.value
    const hasKey = Boolean(value && typeof value === 'object'
      && Object.prototype.hasOwnProperty.call(value, 'customSkillDirs'))
    if (ns.includes('skill-filesystem') || hasKey) {
      const dirs = hasKey && Array.isArray(value.customSkillDirs)
        ? value.customSkillDirs.filter(item => typeof item === 'string')
        : []
      return { ns, customSkillDirs: dirs, revision: row.revision }
    }
  }
  return { ns: '', customSkillDirs: [], revision: undefined }
}

/** Replace one boolean key in YAML frontmatter; every other line stays verbatim. */
function rewriteFrontmatter(text, field, value) {
  const key = field === 'modelInvocable' ? 'disable-model-invocation' : 'user-invocable'
  const desired = field === 'modelInvocable'
    ? (value ? 'false' : 'true')
    : (value ? 'true' : 'false')
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/u)

  if (lines.length === 0 || lines[0].trim() !== '---') {
    throw badRequest('技能文件没有 YAML frontmatter，请先补充 frontmatter 再切换调用方式。')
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

  const pattern = new RegExp(`^(\\s*)${key}(\\s*:\\s*)(.*)$`)
  let changed = false
  for (let index = 1; index < close; index += 1) {
    const match = pattern.exec(lines[index])
    if (!match) continue
    const valuePart = match[3]
    const commentAt = valuePart.indexOf(' #')
    const comment = commentAt >= 0 ? valuePart.slice(commentAt) : ''
    lines[index] = `${match[1]}${key}${match[2]}${desired}${comment}`
    changed = true
    break
  }
  if (!changed) lines.splice(1, 0, `${key}: ${desired}`)

  return lines.join(newline)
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

async function setRoots(ctx, body) {
  if (!Array.isArray(body.roots)) throw badRequest('roots 必须是字符串数组')
  for (const root of body.roots) {
    if (typeof root !== 'string' || root.trim().length === 0 || !isAbsolute(root)) {
      throw badRequest('每个自定义 Skill 目录都必须是非空绝对路径')
    }
  }
  const { ns, revision } = readRoots(ctx)
  if (ns.length === 0) throw badRequest('找不到 skill-filesystem 设置命名空间')
  await ctx.settings.update(ns, { customSkillDirs: body.roots }, revision)
  return { ok: true }
}

async function toggleInvocation(ctx, body) {
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    throw badRequest('缺少技能名称')
  }
  if (body.field !== 'modelInvocable' && body.field !== 'userInvocable') {
    throw badRequest('field 必须是 modelInvocable 或 userInvocable')
  }
  if (typeof body.value !== 'boolean') throw badRequest('value 必须是布尔值')

  const skills = await listSkills(ctx, resolveCwd(ctx))
  const skill = skills.find(item => item.name === body.name)
  if (!skill) throw badRequest(`找不到技能：${body.name}`)
  if (skill.path.length === 0) throw badRequest('该技能没有文件路径，无法切换调用方式')

  const text = await readFile(skill.path, 'utf8')
  const next = rewriteFrontmatter(text, body.field, body.value)
  await atomicWrite(skill.path, next)
  return { ok: true, name: skill.name, field: body.field, value: body.value }
}

/** Read one skill body for preview; never returns anything outside the registry. */
async function readSkill(ctx, body) {
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    throw badRequest('缺少技能名称')
  }
  const cwd = resolveCwd(ctx)
  const skills = await listSkills(ctx, cwd)
  if (!skills.some(item => item.name === body.name)) throw badRequest(`找不到技能：${body.name}`)
  const definition = await ctx.skills.get(body.name, { cwd })
  if (!definition || typeof definition.content !== 'string') throw badRequest('该技能没有可预览的正文')
  const MAX = 8000
  return {
    ok: true,
    name: body.name,
    content: definition.content.slice(0, MAX),
    truncated: definition.content.length > MAX,
  }
}

async function openSkill(ctx, body) {
  if (typeof body.path !== 'string' || body.path.length === 0) throw badRequest('缺少文件路径')
  const skills = await listSkills(ctx, resolveCwd(ctx))
  if (!skills.some(item => item.path === body.path)) {
    throw badRequest('该路径不是当前列出的技能文件')
  }
  return { ok: true, path: body.path }
}

export function apply(ctx) {
  return registerSecureRoute(ctx, {
    path: ROUTE,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        try {
          const cwd = resolveCwd(ctx)
          const skills = await listSkills(ctx, cwd)
          sendJson(res, 200, { ok: true, cwd, skills, roots: readRoots(ctx) })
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
            case 'setRoots':
              result = await setRoots(ctx, body)
              break
            case 'toggleInvocation':
              result = await toggleInvocation(ctx, body)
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
