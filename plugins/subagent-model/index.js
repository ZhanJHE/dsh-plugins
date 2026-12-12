/**
 * Host half of `subagent-model`.
 *
 * Pins every subagent session (spawn and fork, fresh and cold-resumed) to one
 * user-chosen provider/model/effort route through the official model seat:
 * `agent.model.select()` on `agent/created`. Tool schemas and the model-facing
 * delegation control surface stay untouched; the durable `model/selection`
 * event makes the pin survive resume and keeps token attribution correct.
 *
 * The native `subagent-model-selection-settings` authorization is kept in sync
 * (single allowed route) so `list_subagent_models` and explicit selection agree
 * with the pin. The pre-install value is backed up once and restored when the
 * feature is disabled or unloaded.
 *
 * The pin lives in `$DSH_HOME/ck-plugin-suite/subagent-model.json`; the panel
 * editor in ck-control reads and writes it through the secure routes below.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { readJsonBody, registerSecureRoute, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

export const inject = ['webServer', 'connection', 'settings', 'llm', 'agents']

const PATH = '/ck-suite/subagent-model'
const CATALOG_PATH = '/ck-suite/subagent-model/catalog'
const SETTINGS_NS = 'subagent-model-selection-settings'
const BODY_LIMIT = 8192
const STORE_VERSION = 1

function storeFile() {
  return join(dshHome(), 'ck-plugin-suite', 'subagent-model.json')
}

function publicError(message, status = STATUS_BY_CODE.badRequest, code = 'badRequest') {
  const error = new Error(message)
  error.publicMessage = message
  error.status = status
  error.code = code
  return error
}

/** Validate one pin payload; returns a detached, normalized pin. */
function normalizePin(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw publicError('请求体必须是对象。')
  }
  const enabled = body.enabled === true
  const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
  const model = typeof body.model === 'string' ? body.model.trim() : ''
  const effort = typeof body.reasoningEffort === 'string' ? body.reasoningEffort.trim() : ''
  if (enabled && (provider === '' || model === '')) {
    throw publicError('启用时必须指定提供商与模型。')
  }
  return {
    enabled,
    provider,
    model,
    ...effort === '' ? {} : { reasoningEffort: effort },
  }
}

/**
 * Read the sidecar. A missing file is the default disabled pin; a present but
 * unreadable or foreign-version file is `store-corrupt` and never overwritten.
 */
function readStore(file) {
  if (!existsSync(file)) {
    return { enabled: false, provider: '', model: '', nativePolicyBackup: null }
  }
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw publicError('存储文件无法解析，未做任何写入。修好或删除该文件后重试。', STATUS_BY_CODE.internal, 'store-corrupt')
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== STORE_VERSION) {
    throw publicError('存储文件版本或结构无效，未做任何写入。', STATUS_BY_CODE.internal, 'store-corrupt')
  }
  const pin = normalizePin(raw)
  const backup = raw.nativePolicyBackup
  const validBackup = backup === null || (backup !== null && typeof backup === 'object' && !Array.isArray(backup)
    && typeof backup.enabled === 'boolean' && Array.isArray(backup.allowedModels))
  if (!validBackup) {
    throw publicError('存储文件的授权备份无效，未做任何写入。', STATUS_BY_CODE.internal, 'store-corrupt')
  }
  return { ...pin, nativePolicyBackup: backup ?? null }
}

/** Atomic write: same-directory temp file + rename, mode 0600. */
function writeStore(file, store) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: STORE_VERSION, ...store }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, file)
}

function isSettingsConflict(error) {
  return error?.code === 'SETTINGS_CONFLICT' || error?.name === 'SettingsConflictError' || error?.status === STATUS_BY_CODE.conflict
}

function settingsRow(ctx) {
  for (const row of ctx.settings.describe()) {
    if (row?.ns === SETTINGS_NS) return row
  }
  return undefined
}

function policyValueOf(row) {
  return {
    enabled: row?.value?.enabled === true,
    allowedModels: Array.isArray(row?.value?.allowedModels) ? row.value.allowedModels : [],
  }
}

/** Write the native authorization with one revision-conflict retry. */
async function writeNativePolicy(ctx, value) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = settingsRow(ctx)
    if (row === undefined) throw publicError('子代理授权设置命名空间不可用。', STATUS_BY_CODE.internal, 'settings-unavailable')
    try {
      await ctx.settings.update(SETTINGS_NS, value, row.revision)
      return
    } catch (error) {
      if (!isSettingsConflict(error) || attempt === 1) throw error
    }
  }
}

/** The selection object for agent.model.select(), omitting an absent effort. */
function selectionOf(pin) {
  return {
    provider: pin.provider,
    model: pin.model,
    ...pin.reasoningEffort === undefined ? {} : { reasoningEffort: pin.reasoningEffort },
  }
}

function isSubagent(agent) {
  return agent?.session?.header?.origin === 'subagent'
}

/** Select the pin on every live subagent; returns how many were synced. */
function syncLiveAgents(ctx, pin) {
  let synced = 0
  let agents = []
  try {
    agents = ctx.agents.list()
  } catch {
    return 0
  }
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!isSubagent(agent)) continue
    try {
      agent.model.select(selectionOf(pin))
      synced += 1
    } catch (error) {
      console.error('[subagent-model] live select failed:', error)
    }
  }
  return synced
}

/** providers → models → efforts catalog for the panel selectors. */
async function buildCatalog(ctx) {
  const groups = []
  for (const provider of ctx.llm.listProviders()) {
    if (typeof provider?.id !== 'string' || provider.id === '') continue
    let models = []
    try {
      models = await ctx.llm.listModels(provider.id)
    } catch (error) {
      console.error(`[subagent-model] cannot list models for ${provider.id}:`, error)
      continue
    }
    const entries = []
    for (const model of Array.isArray(models) ? models : []) {
      if (typeof model?.id !== 'string' || model.id === '') continue
      let efforts = []
      try {
        const info = await ctx.llm.resolveModelInfo(provider.id, model.id)
        efforts = (info?.reasoning?.efforts ?? []).map(level => ({ id: String(level.id), name: String(level.name ?? level.id) }))
      } catch {
        // Exact-route resolution can fail for dormant routes; keep the model
        // selectable with no effort choices rather than dropping it.
      }
      entries.push({ id: model.id, name: String(model.name ?? model.id), efforts })
    }
    groups.push({ id: provider.id, name: String(provider.name ?? provider.id), models: entries })
  }
  return groups
}

export function apply(ctx) {
  const file = storeFile()
  let store
  try {
    store = readStore(file)
  } catch (error) {
    console.error('[subagent-model]', error)
    store = { enabled: false, provider: '', model: '', nativePolicyBackup: null, corrupt: true }
  }
  // Serialize saves so concurrent panel writes cannot interleave read/write.
  let saveChain = Promise.resolve()

  async function persist(next) {
    const run = saveChain.then(async () => {
      // Re-read before writing so a corrupt file is never silently replaced.
      const current = readStore(file)
      const merged = { ...current, ...next }
      writeStore(file, merged)
      store = merged
      return merged
    })
    saveChain = run.catch(() => {})
    return run
  }

  /** Keep the native single-route authorization aligned with the pin. */
  async function syncNativePolicy(next) {
    if (next.enabled) {
      const row = settingsRow(ctx)
      let backup = next.nativePolicyBackup
      if (backup === null && row !== undefined) {
        backup = {
          enabled: row.value?.enabled === true,
          allowedModels: Array.isArray(row.value?.allowedModels) ? row.value.allowedModels : [],
        }
      }
      await writeNativePolicy(ctx, { enabled: true, allowedModels: [{ provider: next.provider, model: next.model }] })
      return backup
    }
    if (next.nativePolicyBackup !== null) {
      await writeNativePolicy(ctx, {
        enabled: next.nativePolicyBackup.enabled,
        allowedModels: next.nativePolicyBackup.allowedModels,
      })
    }
    return next.nativePolicyBackup
  }

  // Pin every subagent at creation (fresh spawn, fork, cold resume). The
  // model seat is idempotent, so re-selecting an unchanged pin is a no-op.
  ctx.on('agent/created', ({ agent }) => {
    if (!store.enabled || store.corrupt === true) return
    if (!isSubagent(agent)) return
    try {
      agent.model.select(selectionOf(store))
    } catch (error) {
      console.error('[subagent-model] select on created failed:', error)
    }
  })

  // Apply the stored pin to already-live subagents on activation.
  if (store.enabled && store.corrupt !== true) {
    syncLiveAgents(ctx, store)
    // Keep the native authorization aligned after a restart; the backup is
    // already persisted, so this never overwrites the pre-install snapshot.
    void syncNativePolicy(store).catch(error => console.error('[subagent-model] policy sync failed:', error))
  }

  // Best-effort restore of the pre-install authorization when the module
  // unloads. Durable model/selection events in child sessions are facts and
  // are never rolled back.
  ctx.effect(() => () => {
    if (store.nativePolicyBackup === null) return
    void writeNativePolicy(ctx, {
      enabled: store.nativePolicyBackup.enabled,
      allowedModels: store.nativePolicyBackup.allowedModels,
    }).catch(error => console.error('[subagent-model] policy restore failed:', error))
  })

  registerSecureRoute(ctx, {
    path: PATH,
    handler: async (req, res) => {
      if (req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          pin: {
            enabled: store.enabled && store.corrupt !== true,
            provider: store.provider,
            model: store.model,
            reasoningEffort: store.reasoningEffort ?? null,
          },
          storeCorrupt: store.corrupt === true,
        })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
        return
      }
      const body = await readJsonBody(req, BODY_LIMIT)
      if (body.action !== 'save') throw publicError('未知操作。')
      const pin = normalizePin(body)
      if (pin.enabled) {
        // Preflight the exact route and effort through the live adapter before
        // anything is persisted, so an invalid pin never reaches a child.
        try {
          await ctx.llm.resolveCallConfig(selectionOf(pin))
        } catch (error) {
          throw publicError(`指定的模型路由不可用：${String(error?.message ?? error)}`)
        }
      }
      const previousStore = { ...store }
      const previousPolicy = policyValueOf(settingsRow(ctx))
      let next = { ...previousStore, ...pin, corrupt: undefined }
      if (pin.enabled && next.nativePolicyBackup === null) {
        next.nativePolicyBackup = previousPolicy
      }
      try {
        // Change the native policy first. The sidecar is committed only after
        // the external settings write succeeds, so a failed update leaves the
        // previous durable state intact.
        await syncNativePolicy(next)
        next = await persist(next)
      } catch (error) {
        // If the sidecar write failed after the native update, restore the
        // previous policy. A failed restore is surfaced and retried on the
        // next activation through the unchanged sidecar state.
        if (pin.enabled || previousStore.enabled) {
          try {
            await writeNativePolicy(ctx, previousPolicy)
          } catch (rollbackError) {
            console.error('[subagent-model] policy rollback failed:', rollbackError)
          }
        }
        throw error
      }
      const liveSynced = next.enabled ? syncLiveAgents(ctx, next) : 0
      sendJson(res, 200, {
        ok: true,
        pin: {
          enabled: next.enabled,
          provider: next.provider,
          model: next.model,
          reasoningEffort: next.reasoningEffort ?? null,
        },
        liveSynced,
      })
    },
  }, { label: 'subagent-model: route' })

  registerSecureRoute(ctx, {
    path: CATALOG_PATH,
    handler: async (req, res) => {
      if (req.method !== 'GET') {
        sendJson(res, STATUS_BY_CODE.methodNotAllowed, { ok: false, error: 'Method not allowed' })
        return
      }
      const groups = await buildCatalog(ctx)
      sendJson(res, 200, { ok: true, groups })
    },
  }, { label: 'subagent-model: catalog' })
}
