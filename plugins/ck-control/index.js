/**
 * Host half of the ZhanJH的插件包 control panel.
 *
 * GET  /ck-suite/modules — list components with actual Loader state and options.
 * POST /ck-suite/modules — { id, enabled } toggles the matching DSH Loader row;
 *                          { id, option, value } writes a setting.
 *
 * Both writes use DSH's own services, so profile state remains the source of
 * truth and no bundle file is rewritten at runtime.
 */
import { registerSecureRoute, readJsonBody, sendJson, sendRequestBodyFailure, STATUS_BY_CODE } from '../../shared/http.js'
import { MODULES } from '../../shared/modules.js'
import { dshHome, dshVersionStatus } from '../../shared/compat.js'
import { RECOMMENDED_DSH_VERSION } from '../../shared/catalog.js'
import { MAX_HISTORY, MAX_REMINDERS, createUpdateStateStore } from './update-state.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

function releaseEntry(item, { requireStable = true } = {}) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
  const version = String(item.version ?? '')
  if (requireStable && semverParts(version) === null) return undefined
  if (!requireStable && version.trim() === '') return undefined
  const source = item.source
  if (source?.type !== 'git' || source.url !== REPO_URL || !/^[0-9a-f]{40}$/u.test(source.commit ?? '')) return undefined
  return {
    version,
    commit: source.commit,
    spec: `git+${REPO_URL}#${source.commit}`,
    recommendedDsh: typeof item.recommendedDsh === 'string'
      ? item.recommendedDsh
      : typeof item.engines?.dsh === 'string' ? item.engines.dsh : null,
  }
}

/**
 * Validate the remote index. DSH version metadata is a recommendation shown
 * in the panel, never a filter. Yanked releases have been moved out of
 * `versions`; old clients cannot select them, while this client also shows a
 * warning when the installed version is listed in `yanked`.
 */
export function readLatest(text) {
  const index = JSON.parse(text)
  if (index?.format !== 1 || !Array.isArray(index.plugins)) throw new Error('invalid index format')
  const plugin = index.plugins.find(item => item?.name === BUNDLE_NAME)
  if (plugin === undefined || !Array.isArray(plugin.versions)) throw new Error('bundle entry missing')
  if (plugin.yanked !== undefined && !Array.isArray(plugin.yanked)) throw new Error('invalid yanked list')
  const active = []
  const yanked = []
  const seen = new Set()
  for (const item of plugin.versions) {
    const entry = releaseEntry(item)
    if (entry === undefined) throw new Error('invalid active release entry')
    if (seen.has(entry.version)) throw new Error('duplicate release version')
    seen.add(entry.version)
    active.push(entry)
  }
  for (const item of plugin.yanked ?? []) {
    const entry = releaseEntry(item, { requireStable: false })
    if (entry === undefined) throw new Error('invalid yanked release entry')
    if (seen.has(entry.version)) throw new Error('release appears in both active and yanked lists')
    seen.add(entry.version)
    yanked.push({
      ...entry,
      yankedAt: typeof item.yankedAt === 'string' ? item.yankedAt : null,
      reason: typeof item.reason === 'string' ? item.reason : '',
      replacedBy: typeof item.replacedBy === 'string' ? item.replacedBy : null,
    })
  }
  let best = null
  for (const entry of active) {
    if (best === null || isNewer(entry.version, best.version)) best = entry
  }
  return { best, active, yanked }
}

function errorCode(error) {
  if (error?.name === 'AbortError') return 'timeout'
  if (error?.code === 'update-state-corrupt' || error?.code === 'store-corrupt') return 'state_corrupt'
  if (error?.code === 'store-locked' || error?.code === 'store-conflict') return 'state_busy'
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

/** Legacy reminders in profile config/settings; merged when state is first read. */
function readLegacyReminders(ctx) {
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
  return found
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

async function listModules(ctx) {
  const values = settingValues(ctx)
  const plugins = await ctx.pluginManager.listPlugins()
  const rows = new Map(plugins
    .filter(row => typeof row?.patchId === 'string')
    .map(row => [row.patchId, row]))
  return MODULES.map(module => {
    const row = rows.get(module.id)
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
      enabled: row?.enabled === true,
      readOnlyReason: typeof row?.readOnlyReason === 'string' ? row.readOnlyReason : null,
      options,
      loadError: typeof row?.diagnostic === 'string' && row.diagnostic !== ''
        ? { detail: row.diagnostic }
        : null,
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
  const stateStore = createUpdateStateStore()
  const state = {
    current: null,
    currentSource: '',
    latest: null,
    lastCheckAt: null,
    error: null,
    sourceKind: 'unknown',
    updatable: false,
    inFlight: null,
    checked: false,
    reminded: new Set(),
    active: [],
    yanked: [],
    yankedCurrent: null,
    history: [],
  }

  function commitFromSource(source) {
    const match = /#([0-9a-f]{40})$/u.exec(String(source ?? ''))
    return match?.[1]
  }

  function rollbackCandidate() {
    if (state.current === null || state.sourceKind !== 'git') return null
    const candidates = new Map()
    for (const entry of state.active) {
      if (isNewer(state.current, entry.version)) {
        candidates.set(entry.version, { version: entry.version, commit: entry.commit, spec: entry.spec })
      }
    }
    for (const entry of state.history) {
      const commit = commitFromSource(entry.source)
      if (commit === undefined || !isNewer(state.current, entry.version)) continue
      candidates.set(entry.version, { version: entry.version, commit, spec: `git+${REPO_URL}#${commit}` })
    }
    let best = null
    for (const candidate of candidates.values()) {
      if (best === null || isNewer(candidate.version, best.version)) best = candidate
    }
    if (best === null) return null
    const profile = typeof ctx.profileContext?.name === 'string' ? ctx.profileContext.name : ''
    const safeProfile = /^[A-Za-z0-9._-]+$/u.test(profile) ? profile : '<profile>'
    const command = `dsh plugin --profile ${safeProfile} add ${best.spec}`
    let prepareCommand = null
    if (isNewer('0.8.0', best.version)
      && existsSync(join(dshHome(), 'ck-plugin-suite', 'memory.json'))) {
      const exporter = fileURLToPath(new URL('../../scripts/export-legacy-memory.mjs', import.meta.url))
      prepareCommand = `node "${exporter}" --dsh-home "${dshHome()}"`
    }
    return { ...best, profile: safeProfile, command, prepareCommand }
  }

  function updateStatus() {
    const dsh = dshVersionStatus(RECOMMENDED_DSH_VERSION, ctx)
    return {
      current: state.current,
      latest: state.latest?.version ?? null,
      latestCommit: state.latest?.commit ?? null,
      latestRecommendedDsh: state.latest?.recommendedDsh ?? null,
      sourceKind: state.sourceKind,
      updatable: state.updatable,
      lastCheckAt: state.lastCheckAt,
      error: state.error,
      dshVersion: dsh.current,
      recommendedDshVersion: dsh.recommended,
      dshMatchesRecommendation: dsh.matchesRecommended,
      yankedCurrent: state.yankedCurrent === null ? null : {
        version: state.yankedCurrent.version,
        reason: state.yankedCurrent.reason,
        yankedAt: state.yankedCurrent.yankedAt,
        replacedBy: state.yankedCurrent.replacedBy,
      },
      rollback: rollbackCandidate(),
    }
  }

  async function refreshInstalled() {
    const bundles = await ctx.pluginManager.listBundles()
    const bundle = bundles.find(item => item?.name === BUNDLE_NAME)
    state.current = typeof bundle?.version === 'string' ? bundle.version : null
    const source = typeof bundle?.source === 'string' ? bundle.source : ''
    state.currentSource = source
    state.updatable = bundle?.update === 'git'
    state.sourceKind = source.startsWith('link:') || source.startsWith('file:')
      ? 'link'
      : state.updatable ? 'git' : 'unknown'
    state.yankedCurrent = state.yanked.find(item => item.version === state.current) ?? null
  }

  function appendHistory(history, previous) {
    if (typeof previous?.version !== 'string' || typeof previous?.source !== 'string') return history
    const withoutDuplicate = history.filter(item => item.version !== previous.version)
    return [...withoutDuplicate, { version: previous.version, source: previous.source, recordedAt: new Date().toISOString() }]
      .slice(-MAX_HISTORY)
  }

  async function reconcileSavedState() {
    if (state.current === null) return
    await stateStore.update(saved => {
      const pending = saved.pendingUpdate
      if (pending === null) return saved
      if (state.current === pending.toVersion) {
        return { ...saved, history: appendHistory(saved.history, pending.from), pendingUpdate: null }
      }
      if (state.current === pending.from.version) return { ...saved, pendingUpdate: null }
      return { ...saved, pendingUpdate: null }
    })
  }

  /**
   * Automatic check: once per plugin activation. The best newer candidate is
   * always kept in `state.latest`, including after a reminder write reloaded
   * this plugin or when an earlier activation already recorded it. Remembering
   * a version only suppresses a duplicate config write; it never hides an
   * available update or invalidates the apply path. Manual check bypasses the
   * startup cache and re-reads the index; both coalesce while a fetch is active.
   */
  function checkForUpdates({ manual = false } = {}) {
    if (!manual && state.checked) return Promise.resolve(updateStatus())
    if (state.inFlight !== null) {
      if (!manual) return state.inFlight
      return state.inFlight.then(() => checkForUpdates({ manual: true }))
    }
    const task = (async () => {
      try {
        await refreshInstalled()
        await reconcileSavedState()
        const saved = await stateStore.read()
        state.reminded = readLegacyReminders(ctx)
        for (const version of saved.remindedVersions) state.reminded.add(version)
        state.history = saved.history
        const found = await fetchLatestIndex()
        state.active = found.active
        state.yanked = found.yanked
        state.yankedCurrent = found.yanked.find(item => item.version === state.current) ?? null
        const candidate = found.best !== null && state.current !== null && isNewer(found.best.version, state.current)
          ? found.best : null
        state.latest = candidate
        if (candidate !== null && !state.reminded.has(candidate.version)) {
          try {
            const savedNext = await stateStore.update(current => ({
              ...current,
              remindedVersions: [...new Set([...current.remindedVersions, candidate.version])].slice(-MAX_REMINDERS),
            }))
            state.history = savedNext.history
            state.reminded.add(candidate.version)
          } catch (error) {
            console.warn('[ck-control] could not persist the update reminder:', error?.code ?? 'internal')
          }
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
    if (state.latest === null) throw publicError('没有可用的已提醒更新。')
    if (state.yanked.some(item => item.version === state.latest.version)) {
      throw publicError('该版本已被撤回，不能安装。')
    }
    const previous = { version: state.current, source: state.currentSource }
    await stateStore.update(saved => ({
      ...saved,
      pendingUpdate: {
        from: previous,
        toVersion: state.latest.version,
        toCommit: state.latest.commit,
        startedAt: new Date().toISOString(),
      },
    }))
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
        const saved = await stateStore.update(current => ({
          ...current,
          history: appendHistory(current.history, previous),
          pendingUpdate: null,
        }))
        state.history = saved.history
      } catch (error) {
        console.warn('[ck-control] could not persist update history:', error?.code ?? 'internal')
      }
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
      try {
        await stateStore.update(current => ({ ...current, pendingUpdate: null }))
      } catch (error) {
        console.warn('[ck-control] could not clear pending update state:', error?.code ?? 'internal')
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
          sendRequestBodyFailure(res, error, 'Invalid JSON body')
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
          const row = (await ctx.pluginManager.listPlugins()).find(item => item?.patchId === module.id)
          if (row === undefined || typeof row.entryId !== 'string') {
            sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: '无法定位该功能的插件行，请刷新后重试。' })
            return
          }
          if (typeof row.readOnlyReason === 'string') {
            sendJson(res, STATUS_BY_CODE.badRequest, { ok: false, error: '该功能的插件行当前不可切换。' })
            return
          }
          const result = await ctx.pluginManager.setPluginEnabled(row.entryId, body.enabled)
          const application = typeof result?.application === 'string' ? result.application : 'unknown'
          if (application !== 'applied' && application !== 'restart-required') {
            const code = typeof result?.error?.code === 'string' ? `（${result.error.code}）` : ''
            throw publicError(`开关未生效${code}，请重试。`)
          }
          sendJson(res, 200, {
            ok: true,
            needsRestart: application === 'restart-required',
            application,
          })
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
        sendRequestBodyFailure(res, error, 'Invalid JSON body')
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
