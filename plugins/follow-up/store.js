/**
 * Local follow-up suggestion store. One JSON document keeps the bounded
 * suggestion records and the separate token ledger of auxiliary calls.
 */
import {
  readJsonFile, StoreError, storeError, STORE_STATUS, updateJsonFile,
} from '../../shared/file-store.js'
import { emptyUsage, normalizeTokenUsage, normalizeUsage } from '../../shared/llm.js'
import { MAX_FOLLOW_UP_QUESTIONS, MAX_QUESTION_CHARS } from './suggest.js'

export const STORE_VERSION = 1
export const MAX_RECORDS = 200
export const STORE_FILE_NAME = 'follow-up-suggestions.json'

function corrupt(message) {
  return storeError(STORE_STATUS.corrupt, 'store-corrupt', `后续提问推荐存储损坏：${message}`)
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

function normalizeRecord(value, index) {
  if (!isObject(value)) throw corrupt(`records[${index}] 必须是对象`)
  const sessionId = nonEmpty(value.sessionId, 200, `records[${index}].sessionId`)
  const turn = Number(value.turn)
  if (!Number.isInteger(turn) || turn < 0) throw corrupt(`records[${index}].turn 无效`)
  const seq = Number(value.seq)
  if (!Number.isSafeInteger(seq) || seq < 0) throw corrupt(`records[${index}].seq 无效`)
  const status = value.status === undefined ? 'ready' : value.status
  if (!['ready', 'empty', 'failed'].includes(status)) throw corrupt(`records[${index}].status 无效`)
  if (!Array.isArray(value.questions)) throw corrupt(`records[${index}].questions 必须是数组`)
  const questions = []
  for (const raw of value.questions.slice(0, MAX_FOLLOW_UP_QUESTIONS)) {
    if (typeof raw !== 'string') throw corrupt(`records[${index}].questions 项必须是字符串`)
    const question = raw.trim()
    if (question === '') throw corrupt(`records[${index}].questions 项不能为空`)
    if (question.length > MAX_QUESTION_CHARS) throw corrupt(`records[${index}].questions 项过长`)
    questions.push(question)
  }
  if (status === 'ready' && questions.length === 0) throw corrupt(`records[${index}].questions 缺失`)
  return {
    sessionId,
    turn,
    seq,
    status,
    questions,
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

/**
 * Find one suggestion record. With no turn, return the newest record for the
 * Session; with a turn, return the newest matching record for that turn.
 */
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

/** Append or replace one session/turn record, keeping only the newest ones. */
export function putRecord(state, record) {
  const index = state.records.findIndex(item => item.sessionId === record.sessionId
    && item.turn === record.turn && item.seq === record.seq)
  if (index >= 0) state.records[index] = record
  else state.records.push(record)
  while (state.records.length > MAX_RECORDS) state.records.shift()
  return record
}

export function createFollowUpStore({ file, lockOptions = {}, hooks } = {}) {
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
