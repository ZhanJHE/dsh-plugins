/**
 * 接入点映射：只读取用户维护的 $DSH_HOME/dsh-token-usage-endpoints.json。
 * 不再扫描 ~/.dsh/profiles/*、cordis.patch.yml 或 .bak-* 文件，也不再写模板。
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { UNKNOWN_SOURCE } from './scan.js'

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function endpointsFile(home = dshHome()) {
  return join(home, 'dsh-token-usage-endpoints.json')
}

export function normalizeAddress(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/\/+$/u, '')
  return trimmed.length > 0 && trimmed.startsWith('http') ? trimmed : null
}

/** 文件未记录的旧路由仍有一个稳定的分组身份。 */
export const BUILTIN_ENDPOINTS = Object.freeze({
  'deepseek-official': {
    key: 'https://api.deepseek.com/anthropic',
    label: 'DeepSeek 官方（API Key）',
    address: 'https://api.deepseek.com/anthropic',
  },
  'deepseek-account': {
    key: 'deepseek-account',
    label: 'DeepSeek 官方（账号登录）',
    address: null,
  },
  volcengine: {
    key: 'ark-legacy',
    label: '火山方舟（旧路由 AgentPlan/CodingPlan）',
    address: null,
  },
  'volcengine-ark': {
    key: 'ark-legacy',
    label: '火山方舟（旧路由 AgentPlan/CodingPlan）',
    address: null,
  },
  'volcengine-ark-kimicode': {
    key: 'ark-kimicode-legacy',
    label: '火山方舟 KimiCode（旧路由）',
    address: null,
  },
  'zai-coding-cn': {
    key: 'zai-coding-legacy',
    label: 'Z.ai Coding Plan（旧路由）',
    address: null,
  },
})

export function createEndpoints(home = dshHome()) {
  const file = endpointsFile(home)
  const endpoints = new Map()
  const providerKeys = new Map()
  let overrides = {}

  function entry(key) {
    let found = endpoints.get(key)
    if (!found) {
      found = { key, label: key, address: null, providers: [] }
      endpoints.set(key, found)
    }
    return found
  }

  function adoptLoaded(raw) {
    if (!raw || typeof raw !== 'object') return
    for (const [key, stored] of Object.entries(raw)) {
      if (!stored || typeof stored !== 'object') continue
      const record = entry(key)
      if (typeof stored.l === 'string' && stored.l.length > 0) record.label = stored.l
      record.address = normalizeAddress(stored.a)
      record.providers = Array.isArray(stored.p) ? stored.p.filter(id => typeof id === 'string') : record.providers
    }
  }

  /** 读取唯一允许的配置文件；读不到就退回内置表，不产生写操作。 */
  async function refresh() {
    let parsed
    try {
      parsed = JSON.parse(await readFile(file, 'utf8'))
    } catch {
      overrides = {}
      providerKeys.clear()
      return
    }
    const providers = parsed && typeof parsed.providers === 'object' && parsed.providers
      ? parsed.providers
      : {}
    const next = {}
    for (const [id, value] of Object.entries(providers)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) next[id] = value
    }
    overrides = next
    providerKeys.clear()
  }

  function keyOf(provider) {
    const id = typeof provider === 'string' && provider.length > 0 ? provider : UNKNOWN_SOURCE
    const pinned = overrides[id]
    if (pinned && typeof pinned.key === 'string' && pinned.key.length > 0) {
      const found = entry(pinned.key)
      if (typeof pinned.label === 'string' && pinned.label.length > 0) found.label = pinned.label
      const address = normalizeAddress(pinned.address)
      if (address) found.address = address
      if (!found.providers.includes(id)) found.providers.push(id)
      providerKeys.set(id, pinned.key)
      return pinned.key
    }
    const known = providerKeys.get(id)
    if (known) return known
    const builtin = BUILTIN_ENDPOINTS[id]
    const address = builtin ? builtin.address : null
    const key = address || (builtin ? builtin.key : id)
    const found = entry(key)
    if (address) found.address = address
    found.label = builtin ? builtin.label : id
    if (!found.providers.includes(id)) found.providers.push(id)
    providerKeys.set(id, key)
    return key
  }

  function facts(key) {
    const found = endpoints.get(key)
    return {
      key,
      label: found ? found.label : key,
      address: found ? found.address : null,
      addressKnown: Boolean(found && found.address),
      providers: found ? [...found.providers] : [],
    }
  }

  function entries() {
    const result = {}
    for (const [key, found] of endpoints) {
      result[key] = { l: found.label, a: found.address, p: [...found.providers] }
    }
    return result
  }

  return { file, refresh, keyOf, facts, entries, adoptLoaded }
}
