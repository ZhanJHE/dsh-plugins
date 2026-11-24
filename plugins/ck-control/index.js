/**
 * Host half of the ZhanJH的插件包 control panel.
 *
 * GET  /ck-suite/modules — list subpackages, their enablement and per-package options.
 * POST /ck-suite/modules — { id, enabled } toggles a row through plugin-manager;
 *                          { id, option, value } writes one option through settings.
 *
 * Both writes use DSH's own services, so the profile patch stays the source of
 * truth and no bundle file is rewritten at runtime.
 */
import { registerSecureRoute, readJsonBody, sendJson, STATUS_BY_CODE } from '../../shared/http.js'
import { entryIdOf, MODULES } from '../../shared/modules.js'

export const inject = ['webServer', 'pluginManager', 'settings', 'connection']

const PATH = '/ck-suite/modules'
const BODY_LIMIT = 4096
const BY_ID = new Map(MODULES.map(module => [module.id, module]))

/** Only publicMessage may reach the browser; the original error is logged. */
function fail(res, error, fallback) {
  if (isSettingsConflict(error)) {
    console.warn('[ck-control] settings revision conflict')
    sendJson(res, STATUS_BY_CODE.conflict, { ok: false, error: CONFLICT_MESSAGE })
    return
  }
  console.error('[ck-control]', error)
  sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.internal, {
    ok: false,
    error: typeof error?.publicMessage === 'string' ? error.publicMessage : fallback,
  })
}

function publicError(message) {
  const error = new Error(message)
  error.status = STATUS_BY_CODE.badRequest
  error.code = 'badRequest'
  error.publicMessage = message
  return error
}

const CONFLICT_MESSAGE = '配置已被其他窗口修改，请刷新后重试。'

/** DSH settings rejects a stale describe revision with SettingsConflictError. */
function isSettingsConflict(error) {
  return error?.code === 'SETTINGS_CONFLICT'
    || error?.name === 'SettingsConflictError'
    || error?.status === STATUS_BY_CODE.conflict
}

/** Live values and revisions of all settings namespaces, keyed by namespace. */
function settingValues(ctx) {
  const result = new Map()
  try {
    for (const row of ctx.settings?.describe?.() ?? []) {
      result.set(row.ns, {
        value: row.value && typeof row.value === 'object' ? row.value : {},
        revision: row.revision,
      })
    }
  } catch {
    // The panel still works when the settings service is absent.
  }
  return result
}

async function listModules(ctx) {
  const rows = await ctx.pluginManager.listPlugins()
  const values = settingValues(ctx)
  return MODULES.map(module => {
    const row = rows.find(item => item.entryId === entryIdOf(module.id))
    const options = (module.options ?? []).map(option => ({
      ...option,
      value: values.get(option.namespace)?.value?.[option.key] ?? option.default,
    }))
    return {
      id: module.id,
      name: module.name,
      description: module.description,
      enabled: row?.enabled ?? false,
      readOnlyReason: row?.readOnlyReason ?? null,
      options,
    }
  })
}

function validateOption(option, value) {
  if (option === undefined) throw publicError('Unknown option')
  if (option.type === 'number') {
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < option.min || parsed > option.max) {
      throw publicError(`${option.label} must be an integer between ${option.min} and ${option.max}`)
    }
    return parsed
  }
  if (option.type === 'boolean') {
    if (typeof value !== 'boolean') throw publicError(`${option.label} must be true or false`)
    return value
  }
  if (typeof value !== 'string') throw publicError(`${option.label} must be a string`)
  return value
}

export function apply(ctx) {
  return registerSecureRoute(ctx, {
    path: PATH,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        try {
          sendJson(res, 200, { ok: true, modules: await listModules(ctx) })
        } catch (error) {
          fail(res, error, 'Internal error.')
        }
        return
      }
      if (req.method === 'POST') {
        let body
        try {
          body = await readJsonBody(req, BODY_LIMIT)
        } catch (error) {
          console.error('[ck-control] body read failed', error)
          sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest, {
            ok: false,
            error: typeof error?.publicMessage === 'string' ? error.publicMessage : 'Invalid JSON body',
          })
          return
        }
        const module = BY_ID.get(typeof body.id === 'string' ? body.id.trim() : '')
        if (module === undefined) {
          sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Unknown module' })
          return
        }
        try {
          if (body.option !== undefined) {
            const option = (module.options ?? []).find(item => item.key === body.option)
            const value = validateOption(option, body.value)
            const latest = settingValues(ctx).get(option.namespace)
            await ctx.settings.update(option.namespace, { [option.key]: value }, latest?.revision)
            sendJson(res, 200, { ok: true, module: module.id, option: option.key, value })
            return
          }
          if (typeof body.enabled !== 'boolean') {
            sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Invalid enabled value' })
            return
          }
          const result = await ctx.pluginManager.setPluginEnabled(entryIdOf(module.id), body.enabled)
          const application = result?.application
          const needsRestart = application === 'restart-required'
          if (application === 'applied' || needsRestart) {
            sendJson(res, 200, { ok: true, needsRestart, application, result })
            return
          }
          sendJson(res, 200, {
            ok: false,
            needsRestart: false,
            application,
            error: application === 'overridden'
              ? '该开关被更高优先级的配置覆盖，本次修改未生效。'
              : '开关修改未生效，请查看插件管理页的状态。',
            result,
          })
        } catch (error) {
          fail(res, error, 'Internal error.')
        }
        return
      }
      sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
    },
  })
}
