/**
 * Host half of the model-quickpick subpackage.
 *
 * It owns one small durable store and one route:
 *   GET  /dsh-model-quickpick — read the pinned model + reasoning-effort shortcuts.
 *   POST /dsh-model-quickpick — replace the whole list (max 6, revision guarded).
 *
 * The store is a JSON sidecar under `$DSH_HOME/ck-plugin-suite/`. Writes are
 * serialized inside this plugin's apply closure and committed with a
 * same-directory temporary file plus rename, so a reader never sees a partial
 * file. A malformed sidecar is reported and left untouched: the plugin never
 * rewrites user data it could not parse.
 *
 * The Host validates structure only. Whether a pinned model still exists is a
 * Client-side question: the catalog is Host-generation scoped and changes at
 * runtime, so caching it in a sidecar would go stale immediately.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { readJsonBody, registerSecureRoute, sendJson, STATUS_BY_CODE } from '../../shared/http.js'

/** Services this Host half needs; registerSecureRoute reads both through ctx. */
export const inject = ['webServer', 'connection']

const ROUTE_PATH = '/dsh-model-quickpick'
const STORE_SUBDIR = 'ck-plugin-suite'
const STORE_NAME = 'model-quickpicks.json'
const STORE_VERSION = 1
const MAX_PINS = 6
const MAX_PROVIDER = 100
const MAX_MODEL = 200
const MAX_EFFORT = 60
const MAX_LABEL = 120
const MAX_ID = 64
const MAX_BODY = 16 * 1024

/** A request failure that owns a stable code and a public message. */
class QuickPickError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
    this.publicMessage = message
  }
}

const badRequest = message => new QuickPickError(STATUS_BY_CODE.badRequest, 'bad-request', message)
const invalidPin = message => new QuickPickError(STATUS_BY_CODE.badRequest, 'invalid-pin', message)
const storeCorrupt = file => new QuickPickError(
  STATUS_BY_CODE.internal,
  'store-corrupt',
  `快捷模型文件无法解析，未做任何写入：${file}`,
)
const writeFailed = file => new QuickPickError(
  STATUS_BY_CODE.internal,
  'write-failed',
  `快捷模型文件保存失败：${file}`,
)

/** Default sidecar location, resolved through shared/compat.js. */
export function quickPickFile() {
  return join(dshHome(), STORE_SUBDIR, STORE_NAME)
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Trimmed string within a length bound, or a validation failure. */
function boundedString(value, max, field) {
  if (typeof value !== 'string') throw invalidPin(`${field} 必须是文本。`)
  const text = value.trim()
  if (text === '') throw invalidPin(`${field} 不能为空。`)
  if (text.length > max) throw invalidPin(`${field} 最多 ${max} 个字符。`)
  return text
}

/**
 * One stored pin. Ids are opaque; the identity that must stay unique is
 * provider + model + effort, because that is what a click applies.
 * @param value - untrusted candidate from the sidecar or a request body.
 * @returns the normalized pin.
 */
export function normalizePin(value) {
  if (!isPlainObject(value)) throw invalidPin('每一项必须是对象。')
  const provider = boundedString(value.provider, MAX_PROVIDER, 'provider')
  const model = boundedString(value.model, MAX_MODEL, 'model')
  const pin = { provider, model }
  if (value.reasoningEffort !== undefined && value.reasoningEffort !== null) {
    pin.reasoningEffort = boundedString(value.reasoningEffort, MAX_EFFORT, 'reasoningEffort')
  }
  if (value.label !== undefined && value.label !== null) {
    pin.label = boundedString(value.label, MAX_LABEL, 'label')
  }
  if (typeof value.id === 'string' && value.id.trim() !== '') {
    const id = value.id.trim()
    if (id.length > MAX_ID) throw invalidPin(`id 最多 ${MAX_ID} 个字符。`)
    pin.id = id
  } else {
    pin.id = randomUUID()
  }
  return pin
}

/** The stable identity of one pin; `undefined` effort means the model default. */
function pinKey(pin) {
  return JSON.stringify([pin.provider, pin.model, pin.reasoningEffort ?? ''])
}

/** Validate and normalize a whole list; rejects duplicates and over-cap lists. */
export function normalizePins(value) {
  if (!Array.isArray(value)) throw invalidPin('pins 必须是数组。')
  if (value.length > MAX_PINS) {
    throw new QuickPickError(
      STATUS_BY_CODE.badRequest,
      'list-full',
      `最多固定 ${MAX_PINS} 个模型组合。`,
    )
  }
  const seenKeys = new Set()
  const seenIds = new Set()
  const pins = []
  for (const item of value) {
    const pin = normalizePin(item)
    const key = pinKey(pin)
    if (seenKeys.has(key)) throw invalidPin('同一个模型 + 思考强度组合只能固定一次。')
    seenKeys.add(key)
    if (seenIds.has(pin.id)) throw invalidPin('每一项的 id 必须唯一。')
    seenIds.add(pin.id)
    pins.push(pin)
  }
  return pins
}

/**
 * Apply one mutation to a parsed store. Exported for the package's own checks.
 * A whole-list replace is the only action: the panel always sends the list it
 * shows, so reordering and deletion need no separate verbs.
 * @param state - `{ revision, pins }` read from the sidecar.
 * @param body - untrusted request body.
 * @returns `{ revision, pins }` for the next write; never mutates the input.
 */
export function applyReplace(state, body) {
  if (!isPlainObject(body)) throw badRequest('请求体必须是对象。')
  if (body.action !== 'replace') throw badRequest('未知操作。')
  if (!Number.isSafeInteger(body.baseRevision) || body.baseRevision < 0) {
    throw badRequest('baseRevision 必须是非负整数。')
  }
  if (body.baseRevision !== state.revision) {
    throw new QuickPickError(
      STATUS_BY_CODE.conflict,
      'stale-revision',
      '快捷模型已在其他窗口修改，已重新读取，请再保存一次。',
    )
  }
  return { revision: state.revision + 1, pins: normalizePins(body.pins) }
}

/**
 * Parse a sidecar. Unknown extra keys are ignored, but every listed pin must be
 * complete: that is the only way to tell a hand-edited file from a truncated
 * write, and a corrupt file must never be rewritten silently.
 */
export function parseStore(value, file) {
  if (!isPlainObject(value)) throw storeCorrupt(file)
  if (value.version !== undefined && value.version !== STORE_VERSION) throw storeCorrupt(file)
  const revision = value.revision ?? 0
  if (!Number.isSafeInteger(revision) || revision < 0) throw storeCorrupt(file)
  let pins
  try {
    pins = normalizePins(value.pins ?? [])
  } catch {
    throw storeCorrupt(file)
  }
  return { version: STORE_VERSION, revision, pins }
}

async function readStore(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: STORE_VERSION, revision: 0, pins: [] }
    throw storeCorrupt(file)
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw storeCorrupt(file)
  }
  return parseStore(value, file)
}

async function writeStore(file, revision, pins) {
  const dir = dirname(file)
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
  } catch {
    throw writeFailed(file)
  }
  const payload = `${JSON.stringify({ version: STORE_VERSION, revision, pins }, null, 2)}\n`
  const temp = join(dir, `${STORE_NAME}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, payload, { encoding: 'utf8', mode: 0o600 })
    await rename(temp, file)
  } catch {
    try {
      await unlink(temp)
    } catch {
      // The temp file may already be gone.
    }
    throw writeFailed(file)
  }
}

/**
 * One durable quick-pick store. `mutate` serializes through a per-store promise
 * chain, so two browser windows saving at once cannot interleave read/write.
 */
export function createQuickPickStore(file = quickPickFile()) {
  let chain = Promise.resolve()
  return {
    file,
    async read() {
      return await readStore(file)
    },
    mutate(body) {
      const run = async () => {
        const state = await readStore(file)
        const next = applyReplace(state, body)
        await writeStore(file, next.revision, next.pins)
        return next
      }
      const queued = chain.then(run, run)
      chain = queued.then(() => undefined, () => undefined)
      return queued
    },
  }
}

/** Answer one browser request; the secure route wrapper owns admission. */
export async function handleRequest(req, res, store) {
  try {
    if (req.method === 'GET') {
      const state = await store.read()
      sendJson(res, 200, { ok: true, revision: state.revision, pins: state.pins })
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, STATUS_BY_CODE.methodNotAllowed, {
        ok: false,
        code: 'method-not-allowed',
        message: 'Use GET or POST.',
      })
      return
    }
    let body
    try {
      body = await readJsonBody(req, MAX_BODY)
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : STATUS_BY_CODE.badRequest
      const code = typeof error?.code === 'string' ? error.code : 'bad-request'
      sendJson(res, status, {
        ok: false,
        code,
        message: typeof error?.publicMessage === 'string' ? error.publicMessage : '请求体无法读取。',
      })
      return
    }
    const next = await store.mutate(body)
    sendJson(res, 200, { ok: true, revision: next.revision, pins: next.pins })
  } catch (error) {
    if (error instanceof QuickPickError) {
      sendJson(res, error.status, { ok: false, code: error.code, message: error.publicMessage })
      return
    }
    console.error(`[${ROUTE_PATH}]`, error)
    sendJson(res, STATUS_BY_CODE.internal, {
      ok: false,
      code: 'internal',
      message: '内部错误：读取或保存快捷模型失败。',
    })
  }
}

export function apply(ctx) {
  const store = createQuickPickStore()
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler: (req, res) => handleRequest(req, res, store),
  }, { label: 'model-quickpick: route' })
}

// Exported for the package's own checks; Cordis only reads `apply` from this module.
export {
  MAX_BODY, MAX_EFFORT, MAX_LABEL, MAX_MODEL, MAX_PINS, MAX_PROVIDER,
  ROUTE_PATH, STORE_NAME, STORE_SUBDIR, STORE_VERSION,
}
