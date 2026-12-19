/**
 * Durable state for the suite update checker.
 *
 * Keeping reminders and previous installed sources outside the plugin's own
 * Loader config avoids a config write reloading the checker and losing its
 * in-memory candidates. All writers share the Host file lock.
 */
import { join } from 'node:path'
import { dshHome } from '../../shared/compat.js'
import {
  atomicWriteFile,
  jsonText,
  readJsonFile,
  storeError,
  STORE_STATUS,
  withStoreLock,
} from '../../shared/file-store.js'

export const UPDATE_STATE_VERSION = 1
export const MAX_REMINDERS = 20
export const MAX_HISTORY = 5

export function updateStatePath(home = dshHome()) {
  return join(home, 'ck-plugin-suite', 'update-state.json')
}

export function emptyUpdateState() {
  return {
    version: UPDATE_STATE_VERSION,
    remindedVersions: [],
    history: [],
    pendingUpdate: null,
  }
}

function corrupt() {
  return storeError(STORE_STATUS.corrupt, 'update-state-corrupt', '更新状态文件无法解析，未做任何写入。')
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validHistoryItem(item) {
  return isObject(item)
    && typeof item.version === 'string' && item.version.trim() !== ''
    && typeof item.source === 'string' && item.source.trim() !== ''
}

/** Validate one persisted document and return a fresh copy. */
export function normalizeUpdateState(raw) {
  if (raw === undefined) return emptyUpdateState()
  if (!isObject(raw) || raw.version !== UPDATE_STATE_VERSION
    || !Array.isArray(raw.remindedVersions) || !Array.isArray(raw.history)) throw corrupt()
  const remindedVersions = raw.remindedVersions
    .filter(value => typeof value === 'string' && value.trim() !== '')
    .slice(-MAX_REMINDERS)
  const history = raw.history.filter(validHistoryItem).slice(-MAX_HISTORY)
  let pendingUpdate = null
  if (raw.pendingUpdate !== undefined && raw.pendingUpdate !== null) {
    const pending = raw.pendingUpdate
    if (!isObject(pending) || !validHistoryItem(pending.from)
      || typeof pending.toVersion !== 'string' || pending.toVersion.trim() === ''
      || typeof pending.toCommit !== 'string' || !/^[0-9a-f]{40}$/u.test(pending.toCommit)) {
      throw corrupt()
    }
    pendingUpdate = {
      from: { version: pending.from.version, source: pending.from.source },
      toVersion: pending.toVersion,
      toCommit: pending.toCommit,
      startedAt: typeof pending.startedAt === 'string' ? pending.startedAt : '',
    }
  }
  return {
    version: UPDATE_STATE_VERSION,
    remindedVersions,
    history: history.map(item => ({ version: item.version, source: item.source, ...(typeof item.recordedAt === 'string' ? { recordedAt: item.recordedAt } : {}) })),
    pendingUpdate,
  }
}

export function createUpdateStateStore({ file = updateStatePath() } = {}) {
  async function read() {
    const { value } = await readJsonFile(file)
    return normalizeUpdateState(value)
  }

  function update(mutator) {
    return withStoreLock(file, async () => {
      const { value } = await readJsonFile(file)
      const current = normalizeUpdateState(value)
      const next = await mutator(current)
      const normalized = normalizeUpdateState(next)
      await atomicWriteFile(file, jsonText(normalized), { mode: 0o600 })
      return normalized
    })
  }

  return { file, read, update }
}
