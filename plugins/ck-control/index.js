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
import { dshVersionStatus } from '../../shared/compat.js'
import { DSH_VERSION_AT_CREATION } from '../../shared/catalog.js'

export const inject = ['webServer', 'pluginManager', 'settings', 'configEditor', 'profileContext']

const PATH = '/ck-suite/modules'
const UPDATE_PATH = '/ck-suite/update'
const BODY_LIMIT = 4096
const BY_ID = new Map(MODULES.map(module => [module.id, module]))

// Version discovery trusts only these official copies of the repository index.
// A raw fetch can be blocked by a local resolver; GitHub Pages serves the same
// main-branch file. No user-supplied URL or registry fallback is accepted.
const INDEX_URLS = Object.freeze([
  'https://raw.githubusercontent.com/ZhanJHE/dsh-plugins/main/market/index.json',
  'https://zhanjhe.github.io/dsh-plugins/market/index.json',
])
const REPO_URL = 'https://github.com/ZhanJHE/dsh-plugins.git'
const BUNDLE_NAME = '@zhanjhe/dsh-plugins'
const BUNDLE_ID = 'ck-plugin-suite'
const SETTINGS_NS = 'ck-control'
const REMINDED_KEY = 'remindedVersions'
const CHECK_TIMEOUT_MS = 8000
const REQUIRED_DSH_VERSION = DSH_VERSION_AT_CREATION

// After the single-package merge, feature switches live in this row's config,
// not in per-row plugin enablement. Map the panel's module id to its config key.
const CONFIG_KEY_OF = Object.freeze({
  'turn-chime': 'turnChime',
  'prompt-quickfill': 'promptQuickfill',
  'token-usage': 'tokenUsage',
  'skills-manager': 'skillsManager',
  'skill-pack': 'skillPack',
  'ps-inventory': 'psInventory',
  'opening-injections': 'openingInjections',
  'session-summary': 'sessionSummary',
  'agent-memory': 'agentMemory',
  'remote-relay': 'remoteRelay',
})

const DEFAULTS = Object.freeze({
  turnChime: true, promptQuickfill: true, tokenUsage: true,
  skillsManager: true, psInventory: true, openingInjections: true,
  skillPack: true,
  sessionSummary: true,
  agentMemory: true,
  remoteRelay: true,
})

function isFeatureEnabled(config, key) {
  const value = config?.[key]
  return typeof value === 'boolean' ? value : DEFAULTS[key] === true
}

/**
 * Versions whose reminder write was started in this process. Writing the
 * ck-control config field restarts the plugin (the field is an ordinary, not
 * volatile, config field), so an in-memory copy must survive that restart to
 * keep "once per version" true even if a fresh descriptor is momentarily stale.
 */
const PERSISTED_HERE = new Set()

function configEditorOf(ctx) {
  const editor = ctx.configEditor
  return typeof editor?.edit === 'function' ? editor : undefined
}

/** Current profile config of our own Loader entry, read without the settings form service. */
function ownConfig(ctx) {
  const raw = ctx.fiber?.entry?.options?.config
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return raw
  const editor = configEditorOf(ctx)
  if (editor !== undefined && typeof editor.configuration === 'function') {
    try {
      const row = editor.configuration().find(item => item?.entry?.options?.id === BUNDLE_ID)
      const override = row?.override
      if (override !== null && typeof override === 'object' && !Array.isArray(override)) return override
    } catch {
      // Fall through to the legacy settings form below.
    }
  }
  return undefined
}

function semverParts(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(String(value ?? ''))
  return match === null ? null : match.slice(1).map(Number)
}

function isNewer(latest, current) {
  const left = semverParts(latest)
  const right = semverParts(current)
  if (left === null || right === null) return false
  for (let index = 0; index < 3; index += 1) {
    if (left[index] > right[index]) return true
    if (left[index] < right[index]) return false
  }
  return false
}

/**
 * Validate the remote index. Only versions whose engines.dsh equals this
 * bundle's single supported DSH version are update candidates. A newer entry
 * for another DSH version is returned separately so the panel can explain it
 * without offering an update that DSH would reject.
 */
function readLatest(text) {
  const index = JSON.parse(text)
  if (index?.format !== 1 || !Array.isArray(index.plugins)) throw new Error('invalid index format')
  const plugin = index.plugins.find(item => item?.name === BUNDLE_NAME)
  if (plugin === undefined || !Array.isArray(plugin.versions)) throw new Error('bundle entry missing')
  let best
  let blocked
  for (const item of plugin.versions) {
    if (semverParts(item?.version) === null) continue
    const source = item.source
    if (source?.type !== 'git' || source.url !== REPO_URL || !/^[0-9a-f]{40}$/u.test(source.commit ?? '')) continue
    const entry = {
      version: item.version,
      commit: source.commit,
      spec: `git+${REPO_URL}#${source.commit}`,
      requiredDsh: typeof item.engines?.dsh === 'string' ? item.engines.dsh : null,
    }
    if (entry.requiredDsh !== REQUIRED_DSH_VERSION) {
      if (blocked === undefined || isNewer(entry.version, blocked.version)) blocked = entry
      continue
    }
    if (best === undefined || isNewer(item.version, best.version)) {
      best = entry
    }
  }
  return { best: best ?? null, blocked: blocked ?? null }
}

function errorCode(error) {
  if (error?.name === 'AbortError') return 'timeout'
  if (Number.isInteger(error?.status)) return `http_${error.status}`
  if (error instanceof TypeError) return 'network'
  return 'invalid_index'
}

/**
 * Read and validate the remote index from the trusted official copies within
 * one overall timeout. A transport, HTTP or format failure on one copy is
 * retried on the next; the last failure is reported if all fail.
 */
async function fetchLatestIndex() {
  let lastError
  const deadline = Date.now() + CHECK_TIMEOUT_MS
  for (const url of INDEX_URLS) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      lastError = Object.assign(new Error('index fetch timed out'), { name: 'AbortError' })
      break
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), remaining)
    try {
      const response = await fetch(`${url}?t=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) {
        const error = new Error('index fetch failed')
        error.status = response.status
        throw error
      }
      return readLatest(await response.text())
    } catch (error) {
      lastError = error
    } finally {
      clearTimeout(timeout)
    }
  }
  throw lastError ?? new Error('no index URL configured')
}

function reminderList(values) {
  return Array.isArray(values?.[REMINDED_KEY])
    ? values[REMINDED_KEY].filter(value => typeof value === 'string')
    : []
}

/**
 * Versions already shown to the user. The durable source is our own profile
 * config entry, edited through configEditor; the settings form fallback only
 * serves older runtimes (and mock tests) that expose a ck-control form.
 */
function readReminders(ctx) {
  const found = new Set(reminderList(ownConfig(ctx)))
  try {
    for (const row of ctx.settings?.describe?.() ?? []) {
      if (row?.ns !== SETTINGS_NS) continue
      for (const version of reminderList(row.value)) found.add(version)
      break
    }
  } catch {
    // The panel still works without the settings service.
  }
  for (const version of PERSISTED_HERE) found.add(version)
  return found
}

async function persistReminder(ctx, version) {
  if (PERSISTED_HERE.has(version)) return true
  const editor = configEditorOf(ctx)
  const entry = ctx.fiber?.entry
  if (editor !== undefined && entry !== undefined) {
    // Mark before the write: editing an ordinary config field restarts this
    // plugin, and the new activation must not advertise the same version again.
    PERSISTED_HERE.add(version)
    try {
      await editor.edit(entry, current => {
        const values = current !== null && typeof current === 'object' && !Array.isArray(current) ? current : {}
        const list = reminderList(values)
        if (list.includes(version)) return current
        return { ...values, [REMINDED_KEY]: [...list, version].slice(-20) }
      })
      return true
    } catch (error) {
      PERSISTED_HERE.delete(version)
      throw error
    }
  }
  // Legacy fallback for runtimes that only expose a settings form here.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = (ctx.settings?.describe?.() ?? []).find(item => item?.ns === SETTINGS_NS)
    if (row === undefined) return false
    const list = reminderList(row.value)
    if (list.includes(version)) return true
    try {
      await ctx.settings.update(SETTINGS_NS, { [REMINDED_KEY]: [...list, version].slice(-20) }, row.revision)
      return true
    } catch (error) {
      if (!isSettingsConflict(error) || attempt === 1) throw error
    }
  }
  return false
}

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

// The root assembler publishes its per-feature mount failures as a context
// value, not a service: a diagnostic must not gate activation. Read it without
// the inject requirement so a missing value is just "nothing failed".
function loadErrorsOf(ctx) {
  const value = ctx.get('ckSuiteLoadErrors', false)
  return value instanceof Map ? value : new Map()
}

async function listModules(ctx) {
  const values = settingValues(ctx)
  const config = ownConfig(ctx) ?? {}
  const loadErrors = loadErrorsOf(ctx)
  return MODULES.map(module => {
    const options = (module.options ?? []).map(option => ({
      ...option,
      value: values.get(option.namespace)?.value?.[option.key] ?? option.default,
    }))
    return {
      id: module.id,
      name: module.name,
      description: module.description,
      // Present when the module ships its own Client-side editor; the panel
      // renders it under the module row instead of a flat settings option.
      editor: module.editor ?? null,
      enabled: isFeatureEnabled(config, CONFIG_KEY_OF[module.id]),
      options,
      loadError: loadErrors.get(module.id) ?? null,
    }
  })
}

function validateOption(option, value) {
  if (option === undefined) throw publicError('Unknown option')
  if (option.type === 'number') {
    // Reject implicit coercion: Number(true) === 1, Number('4') === 4 and
    // Number([4]) === 4 would otherwise pass the range check and silently
    // rewrite the global setting.
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < option.min || value > option.max) {
      throw publicError(`${option.label} must be an integer between ${option.min} and ${option.max}`)
    }
    return value
  }
  if (option.type === 'boolean') {
    if (typeof value !== 'boolean') throw publicError(`${option.label} must be true or false`)
    return value
  }
  if (typeof value !== 'string') throw publicError(`${option.label} must be a string`)
  return value
}

export function apply(ctx) {
  const state = {
    current: null,
    latest: null,
    blocked: null,
    lastCheckAt: null,
    error: null,
    sourceKind: 'unknown',
    updatable: false,
    inFlight: null,
    checked: false,
    reminded: new Set(),
  }

  function updateStatus() {
    const dsh = dshVersionStatus(REQUIRED_DSH_VERSION, ctx)
    return {
      current: state.current,
      latest: state.latest?.version ?? null,
      latestCommit: state.latest?.commit ?? null,
      sourceKind: state.sourceKind,
      updatable: state.updatable,
      lastCheckAt: state.lastCheckAt,
      error: state.error,
      dshVersion: dsh.current,
      requiredDshVersion: dsh.required,
      dshCompatible: dsh.compatible,
      blockedVersion: state.blocked?.version ?? null,
      blockedRequiredDsh: state.blocked?.requiredDsh ?? null,
    }
  }

  async function refreshInstalled() {
    const bundles = await ctx.pluginManager.listBundles()
    const bundle = bundles.find(item => item?.name === BUNDLE_NAME)
    state.current = typeof bundle?.version === 'string' ? bundle.version : null
    const source = typeof bundle?.source === 'string' ? bundle.source : ''
    state.updatable = bundle?.update === 'git'
    state.sourceKind = source.startsWith('link:') || source.startsWith('file:')
      ? 'link'
      : state.updatable ? 'git' : 'unknown'
  }

  /**
   * Automatic check: once per plugin activation, remembering each advertised
   * version so it is shown once. Manual check: bypass that cache and also show
   * already-reminded candidates; both coalesce while a fetch is in flight.
   */
  function checkForUpdates({ manual = false } = {}) {
    if (!manual && state.checked) return Promise.resolve(updateStatus())
    if (state.inFlight !== null) {
      if (!manual) return state.inFlight
      return state.inFlight.then(() => checkForUpdates({ manual: true }))
    }
    const task = (async () => {
      try {
        state.reminded = readReminders(ctx)
        await refreshInstalled()
        const found = await fetchLatestIndex()
        const candidate = found.best !== null && isNewer(found.best.version, state.current) ? found.best : null
        const blocked = found.blocked !== null && isNewer(found.blocked.version, state.current) ? found.blocked : null
        state.blocked = blocked
        if (candidate !== null && (manual || !state.reminded.has(candidate.version))) {
          state.latest = candidate
          if (!state.reminded.has(candidate.version)) {
            try {
              const persisted = await persistReminder(ctx, candidate.version)
              state.reminded.add(candidate.version)
              if (!persisted) console.warn('[ck-control] update reminder stays in memory for this activation')
            } catch (error) {
              console.warn('[ck-control] could not persist the update reminder:', error?.code ?? 'internal')
            }
          }
        } else {
          state.latest = null
        }
        state.error = null
      } catch (error) {
        state.error = errorCode(error)
        console.warn('[ck-control] update check failed:', state.error)
      } finally {
        state.lastCheckAt = Date.now()
        state.checked = true
      }
      return updateStatus()
    })()
    state.inFlight = task
    void task.finally(() => { state.inFlight = null }).catch(() => {})
    return task
  }

  async function applyUpdate() {
    await refreshInstalled()
    if (state.current === null) throw publicError('插件包未安装，无法更新。')
    if (state.sourceKind !== 'git' || !state.updatable) {
      throw publicError(state.sourceKind === 'link'
        ? '当前是本地链接安装，不支持一键更新。请先用 GitHub 固定版本重新安装。'
        : '当前安装来源不支持一键更新。请先用 GitHub 固定版本重新安装。')
    }
    if (dshVersionStatus(REQUIRED_DSH_VERSION, ctx).compatible === false) {
      throw publicError(`当前 DSH 版本与本包唯一支持的 ${REQUIRED_DSH_VERSION} 不一致，已阻止更新。`)
    }
    if (state.latest === null) throw publicError('没有可用的已提醒更新。')
    const result = await ctx.pluginManager.updateBundle(BUNDLE_NAME, state.latest.version, {
      spec: state.latest.spec,
    })
    // DSH's PluginUpdateResult wraps the ChangeResult; older shapes returned
    // the ChangeResult itself. Read the inner result first, then fall back.
    const change = result?.result ?? result
    const application = change?.application ?? 'unknown'
    if (application === 'applied' || application === 'restart-required') {
      // The update is already submitted. Drop the cached candidate so the
      // panel cannot offer the same version twice, and re-read what is
      // installed. A restart-required result stays explained by the notice.
      try {
        await refreshInstalled()
      } catch (error) {
        console.warn('[ck-control] could not refresh the installed bundle after update:', error?.code ?? 'internal')
      }
      state.latest = null
    } else {
      const code = typeof change?.error?.code === 'string' ? `（${change.error.code}）` : ''
      if (result?.restore !== undefined && result.restore.application !== 'applied' && result.restore.application !== 'restart-required') {
        throw publicError('插件包更新失败，旧版本也未能恢复。请查看 DSH 插件页的状态。')
      }
      throw publicError(`插件包更新未生效${code}，请重试。`)
    }
    return {
      application,
      needsRestart: application === 'restart-required',
    }
  }

  const stopModules = registerSecureRoute(ctx, {
    path: PATH,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        try {
          sendJson(res, 200, { ok: true, modules: await listModules(ctx), update: updateStatus() })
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
          const key = CONFIG_KEY_OF[module.id]
          if (key === undefined) {
            sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Unknown module' })
            return
          }
          const editor = configEditorOf(ctx)
          const entry = ctx.fiber?.entry
          if (editor === undefined || entry === undefined) {
            sendJson(res, STATUS_BY_CODE.internal, { ok: false, error: '配置编辑器不可用，无法保存开关。' })
            return
          }
          await editor.edit(entry, current => ({ ...current, [key]: body.enabled }))
          // A normal config field restarts this plugin's fiber, so the new
          // apply() rebuilds both Host and Client from the updated flags.
          sendJson(res, 200, { ok: true, needsRestart: true, application: 'applied' })
        } catch (error) {
          fail(res, error, 'Internal error.')
        }
        return
      }
      sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
    },
  })

  const stopUpdate = registerSecureRoute(ctx, {
    path: UPDATE_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
        return
      }
      let body
      try {
        body = await readJsonBody(req, BODY_LIMIT)
      } catch (error) {
        console.error('[ck-control] update body read failed', error)
        sendJson(res, Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest, {
          ok: false,
          error: typeof error?.publicMessage === 'string' ? error.publicMessage : 'Invalid JSON body',
        })
        return
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Invalid body' })
        return
      }
      if (body.action === 'check') {
        try {
          await checkForUpdates({ manual: true })
          sendJson(res, 200, { ok: true, update: updateStatus() })
        } catch (error) {
          fail(res, error, '检查更新失败。')
        }
        return
      }
      if (body.action !== 'apply') {
        sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: 'Unknown action' })
        return
      }
      try {
        const result = await applyUpdate()
        sendJson(res, 200, { ok: true, ...result, update: updateStatus() })
      } catch (error) {
        fail(res, error, '更新操作失败。')
      }
    },
  })

  ctx.effect(() => {
    void checkForUpdates().catch(() => {})
    return () => {}
  })

  return () => {
    stopModules()
    stopUpdate()
  }
}
