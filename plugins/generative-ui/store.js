/**
 * Local Generative UI store. Records contain only validated UI specs (or a
 * short plain-text fallback) and the separate token ledger of the auxiliary
 * model calls. The Client never receives arbitrary generated code.
 */
import {
  readJsonFile, StoreError, storeError, STORE_STATUS, updateJsonFile,
} from '../../shared/file-store.js'
import { emptyUsage, normalizeTokenUsage, normalizeUsage } from '../../shared/llm.js'
import { MAX_RECORD_FALLBACK_CHARS, normalizeUiSpec } from './schema.js'

export const STORE_VERSION = 1
export const MAX_RECORDS = 200
export const STORE_FILE_NAME = 'generative-ui.json'

function corrupt(message) {
  return storeError(STORE_STATUS.corrupt, 'store-corrupt', `生成式界面存储损坏：${message}`)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmpty(value, max, field) {
  if (typeof value !== 'string') throw corrupt(`${field} 必须是字符串`)
  const text = value.trim()
  if (text === '' || text.length > max) throw corrupt(`${field} 无效`)
  return text
}

function positiveTime(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) throw corrupt('时间戳无效')
  return Math.floor(number)
}

function normalizeModel(value) {
  if (!isObject(value)) return null
  const provider = typeof value.provider === 'string' ? value.provider.slice(0, 80) : ''
  const model = typeof value.model === 'string' ? value.model.slice(0, 160) : ''
  return provider !== '' && model !== '' ? { provider, model } : null
}

function normalizeFallback(value, required) {
  if (value === undefined || value === null) {
    if (required) throw corrupt('fallbackText 缺失')
    return ''
  }
  if (typeof value !== 'string') throw corrupt('fallbackText 必须是字符串')
  const text = value.trim()
  if (text.length > MAX_RECORD_FALLBACK_CHARS) throw corrupt('fallbackText 过长')
  if (required && text === '') throw corrupt('fallbackText 缺失')
  return text
}

function normalizeRecord(value, index) {
  if (!isObject(value)) throw corrupt(`records[${index}] 必须是对象`)
  const sessionId = nonEmpty(value.sessionId, 200, `records[${index}].sessionId`)
  const turn = Number(value.turn)
  if (!Number.isInteger(turn) || turn < 0) throw corrupt(`records[${index}].turn 无效`)
  const seq = Number(value.seq)
  if (!Number.isSafeInteger(seq) || seq < 0) throw corrupt(`records[${index}].seq 无效`)
  const status = value.status === undefined ? 'ready' : value.status
  if (status !== 'ready' && status !== 'fallback' && status !== 'none') {
    throw corrupt(`records[${index}].status 无效`)
  }
  let spec = null
  let fallbackText
  if (status === 'ready') {
    spec = normalizeUiSpec(value.spec)
    if (spec === null) throw corrupt(`records[${index}].spec 无效`)
    fallbackText = normalizeFallback(value.fallbackText, false)
  } else if (status === 'fallback') {
    fallbackText = normalizeFallback(value.fallbackText, true)
  } else {
    fallbackText = normalizeFallback(value.fallbackText, false)
  }
  return {
    sessionId,
    turn,
    seq,
    status,
    spec,
    fallbackText,
    model: normalizeModel(value.model),
    usage: normalizeTokenUsage(value.usage),
    createdAt: positiveTime(value.createdAt),
  }
}

export function defaultState() {
  return { version: STORE_VERSION, usage: emptyUsage(), records: [] }
}

export function parseState(value) {
  if (value === undefined) return defaultState()
  if (!isObject(value)) throw corrupt('根节点必须是对象')
  if (value.version !== STORE_VERSION) throw corrupt(`不支持的版本 ${String(value.version)}`)
  if (!Array.isArray(value.records)) throw corrupt('records 必须是数组')
  if (value.records.length > MAX_RECORDS) throw corrupt(`records 超过 ${MAX_RECORDS} 条`)
  return {
    version: STORE_VERSION,
    usage: normalizeUsage(value.usage),
    records: value.records.map(normalizeRecord),
  }
}

export function findRecord(state, sessionId, turn) {
  if (!sessionId || !Array.isArray(state?.records)) return null
  for (let index = state.records.length - 1; index >= 0; index -= 1) {
    const record = state.records[index]
    if (record.sessionId !== sessionId) continue
    if (turn !== undefined && record.turn !== turn) continue
    return record
  }
  return null
}

export function putRecord(state, record) {
  const index = state.records.findIndex(item => item.sessionId === record.sessionId
    && item.turn === record.turn && item.seq === record.seq)
  if (index >= 0) state.records[index] = record
  else state.records.push(record)
  while (state.records.length > MAX_RECORDS) state.records.shift()
  return record
}

export function createGenerativeUiStore({ file, lockOptions = {}, hooks } = {}) {
  if (typeof file !== 'string' || file === '') throw new TypeError('file is required')
  let state = defaultState()
  let loaded = false
  let healthy = false

  async function refresh() {
    try {
      const { value } = await readJsonFile(file, { validate: parseState })
      state = value === undefined ? defaultState() : parseState(value)
      loaded = true
      healthy = true
      return state
    } catch (error) {
      healthy = false
      throw error
    }
  }

  async function mutate(mutator) {
    try {
      const result = await updateJsonFile(file, tx => {
        const current = tx.value === undefined ? defaultState() : parseState(tx.value)
        const next = mutator(current)
        return parseState(next ?? current)
      }, {
        validate: parseState,
        lock: lockOptions,
        ...(hooks === undefined ? {} : { hooks }),
      })
      state = parseState(result.value)
      loaded = true
      healthy = true
      return state
    } catch (error) {
      if (error instanceof StoreError) healthy = false
      throw error
    }
  }

  return {
    file,
    refresh,
    mutate,
    snapshot() {
      return healthy && loaded ? state : null
    },
    state() {
      return state
    },
  }
}
