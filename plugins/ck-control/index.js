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
import { entryIdOf, MODULES } from '../../shared/modules.js'

export const inject = ['webServer', 'pluginManager', 'settings']

const PATH = '/ck-suite/modules'
const BY_ID = new Map(MODULES.map(module => [module.id, module]))

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function sameOrigin(req, ctx) {
  const origin = req.headers.origin
  return origin === undefined || origin === ctx.webServer.getOrigin()
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = ''
    req.on('data', chunk => {
      text += chunk
      if (text.length > 4096) reject(new Error('Request body too large'))
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(text || '{}'))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('Request aborted')))
  })
}

/** Live values of all settings namespaces, keyed by namespace. */
function settingValues(ctx) {
  const result = new Map()
  try {
    for (const row of ctx.settings?.describe?.() ?? []) {
      result.set(row.ns, row.value && typeof row.value === 'object' ? row.value : {})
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
      value: values.get(option.namespace)?.[option.key] ?? option.default,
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
  if (option === undefined) throw new Error('Unknown option')
  if (option.type === 'number') {
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < option.min || parsed > option.max) {
      throw new Error(`${option.label} must be an integer between ${option.min} and ${option.max}`)
    }
    return parsed
  }
  if (option.type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(`${option.label} must be true or false`)
    return value
  }
  if (typeof value !== 'string') throw new Error(`${option.label} must be a string`)
  return value
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PATH,
    handler: async (req, res) => {
      if (!sameOrigin(req, ctx)) {
        sendJson(res, 403, { ok: false, error: 'Origin mismatch' })
        return
      }
      if (req.method === 'GET') {
        try {
          sendJson(res, 200, { ok: true, modules: await listModules(ctx) })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (req.method === 'POST') {
        let body
        try {
          body = await readBody(req)
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        const module = BY_ID.get(typeof body.id === 'string' ? body.id.trim() : '')
        if (module === undefined) {
          sendJson(res, 400, { ok: false, error: 'Unknown module' })
          return
        }
        try {
          if (body.option !== undefined) {
            const option = (module.options ?? []).find(item => item.key === body.option)
            const value = validateOption(option, body.value)
            await ctx.settings.update(option.namespace, { [option.key]: value })
            sendJson(res, 200, { ok: true, module: module.id, option: option.key, value })
            return
          }
          if (typeof body.enabled !== 'boolean') {
            sendJson(res, 400, { ok: false, error: 'Invalid enabled value' })
            return
          }
          const result = await ctx.pluginManager.setPluginEnabled(entryIdOf(module.id), body.enabled)
          sendJson(res, 200, { ok: result.application === 'applied', application: result.application, result })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      sendJson(res, 405, { ok: false, error: 'Method not allowed' })
    },
  }))
}
