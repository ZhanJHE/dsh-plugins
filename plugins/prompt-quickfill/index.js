/**
 * Host half of the prompt-quickfill subpackage.
 *
 * It owns one small durable store and one route:
 *   GET  /dsh-prompt-quickfill — list the custom prompt presets.
 *   POST /dsh-prompt-quickfill — create, update, delete or move one preset.
 *
 * The store is a JSON sidecar under `$DSH_HOME/ck-plugin-suite/`. Every
 * read-validate-mutate-commit operation runs under the cross-process lock
 * provided by shared/file-store.js, so independent activations and processes
 * serialize instead of overwriting each other. A reader never sees a partial
 * file; a malformed, unreadable or unsupported sidecar is reported and left
 * untouched. The legacy 0.8.0 format without a `version` field stays readable.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import { readJsonBody, registerSecureRoute, sendJson, sendRequestBodyFailure, STATUS_BY_CODE } from '../../shared/http.js'
import { StoreError, readJsonFile, updateJsonFile } from '../../shared/file-store.js'

/** Services this Host half needs; registerSecureRoute reads webServer through ctx. */
export const inject = ['webServer']

const ROUTE_PATH = '/dsh-prompt-quickfill'
const STORE_SUBDIR = 'ck-plugin-suite'
const STORE_NAME = 'prompt-presets.json'
const STORE_VERSION = 1
const MAX_PRESETS = 50
const MAX_NAME = 60
const MAX_TEXT = 8000
const MAX_BODY = 64 * 1024

/** A request failure that owns a stable code and a public message. */
class PresetError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
    this.publicMessage = message
  }
}

const badRequest = message => new PresetError(STATUS_BY_CODE.badRequest, 'bad-request', message)
const invalidName = () => new PresetError(STATUS_BY_CODE.badRequest, 'invalid-name', `名称最多 ${MAX_NAME} 个字符。`)
const invalidText = message => new PresetError(STATUS_BY_CODE.badRequest, 'invalid-text', message)
const corruptStore = file => new PresetError(
  STATUS_BY_CODE.internal,
  'store-corrupt',
  `预设文件无法解析，未做任何写入：${file}`,
)
const writeFailed = file => new PresetError(
  STATUS_BY_CODE.internal,
  'write-failed',
  `预设文件保存失败：${file}`,
)

/** Default sidecar location, resolved through shared/compat.js. */
export function presetFile() {
  return join(dshHome(), STORE_SUBDIR, STORE_NAME)
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** First non-empty line, shortened for a derived preset name. */
function derivedName(text) {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed !== '') return trimmed.slice(0, 40)
  }
  return '未命名'
}

function normalizeName(value, text) {
  if (value === undefined || value === null) return derivedName(text)
  if (typeof value !== 'string') throw invalidName()
  const name = value.trim()
  if (name === '') return derivedName(text)
  if (name.length > MAX_NAME) throw invalidName()
  return name
}

function normalizeText(value) {
  if (typeof value !== 'string') throw invalidText('提示词正文必须是文本。')
  // Store one line ending so the same file behaves identically on any editor.
  const text = value.replace(/\r\n?/gu, '\n')
  if (text.trim() === '') throw invalidText('提示词正文不能为空。')
  if (text.length > MAX_TEXT) throw invalidText(`提示词正文最多 ${MAX_TEXT} 个字符。`)
  return text
}

/**
 * Parse a sidecar. Unknown extra keys are ignored, but every listed preset
 * must be complete: that is the only way to tell a hand-edited file from a
 * truncated write, and a corrupt file must never be rewritten silently.
 */
function parseStore(value, file) {
  if (!isPlainObject(value)) throw corruptStore(file)
  if (value.version !== undefined && value.version !== STORE_VERSION) throw corruptStore(file)
  if (!Array.isArray(value.presets)) throw corruptStore(file)
  if (value.presets.length > MAX_PRESETS) throw corruptStore(file)
  const seen = new Set()
  const presets = []
  for (const item of value.presets) {
    if (!isPlainObject(item)) throw corruptStore(file)
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const rawText = typeof item.text === 'string' ? item.text : ''
    if (id === '' || name === '' || rawText.trim() === '') throw corruptStore(file)
    if (name.length > MAX_NAME || rawText.length > MAX_TEXT || seen.has(id)) throw corruptStore(file)
    seen.add(id)
    presets.push({ id, name, text: rawText.replace(/\r\n?/gu, '\n') })
  }
  return { version: STORE_VERSION, presets }
}

/**
 * Map shared store failures onto the preset route's existing public codes.
 * Historically every read/parse problem is `store-corrupt` (including an
 * unreadable path), and every failed transaction is `write-failed`. The
 * original StoreError code stays available for diagnostics.
 */
function mapStoreError(error, file) {
  if (error instanceof PresetError) return error
  if (!(error instanceof StoreError)) return error
  const mapped = error.code === 'store-corrupt'
    || error.code === 'store-unreadable'
    || error.code === 'store-version-unsupported'
    ? corruptStore(file)
    : writeFailed(file)
  mapped.storeCode = error.code
  if (error.details !== undefined) mapped.details = error.details
  mapped.cause = error
  return mapped
}

function validateStore(file) {
  return value => parseStore(value, file)
}

async function readPresets(file) {
  try {
    const { value } = await readJsonFile(file, { validate: validateStore(file) })
    return value === undefined ? [] : value.presets
  } catch (error) {
    throw mapStoreError(error, file)
  }
}

/** Locate one preset by exact id; an unknown id is a request error, not a no-op. */
function indexOfId(presets, id) {
  const index = presets.findIndex(item => item.id === id)
  if (index < 0) throw new PresetError(STATUS_BY_CODE.badRequest, 'unknown-preset', '这条预设已不存在，列表已刷新。')
  return index
}

function requireId(body) {
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (id === '') throw new PresetError(STATUS_BY_CODE.badRequest, 'unknown-preset', '这条预设已不存在，列表已刷新。')
  return id
}

/**
 * Apply one mutation to a parsed store. Exported for the package's own checks.
 * @returns the next preset array; never mutates the input.
 */
export function applyAction(presets, body) {
  if (!isPlainObject(body)) throw badRequest('请求体必须是对象。')
  const action = typeof body.action === 'string' ? body.action : ''
  const list = presets.slice()
  switch (action) {
    case 'create': {
      if (list.length >= MAX_PRESETS) {
        throw new PresetError(STATUS_BY_CODE.badRequest, 'list-full', `最多保存 ${MAX_PRESETS} 条预设。`)
      }
      const text = normalizeText(body.text)
      list.push({ id: randomUUID(), name: normalizeName(body.name, text), text })
      return list
    }
    case 'update': {
      const index = indexOfId(list, requireId(body))
      const text = normalizeText(body.text)
      list[index] = { ...list[index], name: normalizeName(body.name, text), text }
      return list
    }
    case 'delete': {
      const index = indexOfId(list, requireId(body))
      list.splice(index, 1)
      return list
    }
    case 'move': {
      const index = indexOfId(list, requireId(body))
      const direction = typeof body.direction === 'string' ? body.direction : ''
      if (direction !== 'up' && direction !== 'down') throw badRequest('direction 只能是 up 或 down。')
      const target = direction === 'up' ? index - 1 : index + 1
      if (target >= 0 && target < list.length) {
        const moved = list[index]
        list[index] = list[target]
        list[target] = moved
      }
      return list
    }
    default:
      throw badRequest('未知操作。')
  }
}

/**
 * One durable preset store. `list` reads and validates without writing;
 * `mutate` runs read, schema validation, action validation, the 50-record cap
 * and the write inside one `updateJsonFile` transaction. Concurrent callers in
 * one process or independent processes share the same canonical lock.
 *
 * `options.lockOptions` is passed to shared/file-store.js (tests use it to
 * inject a short wait budget). `options.hooks` is the shared deterministic
 * fault-injection surface; production callers do not need either option.
 */
export function createPresetStore(file = presetFile(), options = {}) {
  const { lockOptions = {}, hooks } = options
  return {
    file,
    async list() {
      return readPresets(file)
    },
    async mutate(body) {
      try {
        const result = await updateJsonFile(file, tx => {
          const presets = applyAction(tx.value?.presets ?? [], body)
          return { version: STORE_VERSION, presets }
        }, {
          validate: validateStore(file),
          lock: lockOptions,
          ...(hooks === undefined ? {} : { hooks }),
        })
        return result.value.presets
      } catch (error) {
        throw mapStoreError(error, file)
      }
    },
  }
}

/** Answer one browser request; the secure route wrapper owns admission. */
export async function handleRequest(req, res, store) {
  try {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, presets: await store.list() })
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
      sendRequestBodyFailure(res, error, '请求体无法读取。')
      return
    }
    const presets = await store.mutate(body)
    sendJson(res, 200, { ok: true, presets })
  } catch (error) {
    if (error instanceof PresetError) {
      sendJson(res, error.status, { ok: false, code: error.code, message: error.publicMessage })
      return
    }
    console.error(`[${ROUTE_PATH}]`, error)
    sendJson(res, STATUS_BY_CODE.internal, {
      ok: false,
      code: 'internal',
      message: '内部错误：读取或保存预设失败。',
    })
  }
}

export function apply(ctx) {
  const store = createPresetStore()
  registerSecureRoute(ctx, {
    kind: 'exact',
    path: ROUTE_PATH,
    handler: (req, res) => handleRequest(req, res, store),
  }, { label: 'prompt-quickfill: route' })
}

// Exported for the package's own checks; Cordis only reads `apply` from this module.
export { MAX_NAME, MAX_PRESETS, MAX_TEXT, ROUTE_PATH, STORE_NAME, STORE_SUBDIR, STORE_VERSION }
