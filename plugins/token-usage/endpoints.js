/**
 * 接入点映射：活动路由的 baseURL / displayName 来自 ctx.configEditor 的生效配置；
 * $DSH_HOME/dsh-token-usage-endpoints.json 只作为可选覆盖（拆账号、旧路由补地址）。
 * 不扫描 profile 文件，也不写模板。
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dshHome as resolveDshHome } from '../../shared/compat.js'
import { UNKNOWN_SOURCE } from './scan.js'

export function dshHome() {
  return resolveDshHome()
}

export function endpointsFile(home = dshHome()) {
  return join(home, 'dsh-token-usage-endpoints.json')
}

/**
 * Only origin + pathname is a stable grouping key. userinfo, query and fragment
 * are dropped: a baseURL carrying an API key must never become a cache key or a
 * value returned by /dsh-token-usage/sources.
 */
export function normalizeAddress(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  let url
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/u, '')
  return `${url.origin}${path}`
}

function configObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/**
 * 从挂载的 configEditor 读取生效配置里的 provider 地址。
 * 只取 llm-pi-ai 的 providers；其他适配器的默认地址由内置表负责。
 */
export function configuredEndpoints(configEditor) {
  const result = new Map()
  if (!configEditor || typeof configEditor.configuration !== 'function') return result
  let rows
  try {
    rows = configEditor.configuration()
  } catch {
    return result
  }
  if (!Array.isArray(rows)) return result
  for (const row of rows) {
    const options = row?.entry?.options
    if (!options) continue
    if (options.id !== 'llm-pi-ai' && options.name !== '@deepseek-ai/dsh-llm-pi-ai') continue
    const override = configObject(row.override)
    const inherited = configObject(row.inherited)
    // Loader 的 config 是整层替换；override 自带 providers 时不再叠加 inherited。
    const effective = Object.hasOwn(override, 'providers') ? override : inherited
    const providers = configObject(effective.providers)
    for (const [id, provider] of Object.entries(providers)) {
      if (!provider || typeof provider !== 'object') continue
      const address = normalizeAddress(provider.baseURL)
      if (!address) continue
      const label = typeof provider.displayName === 'string' && provider.displayName.length > 0
        ? provider.displayName
        : id
      result.set(id, { key: address, label, address })
    }
  }
  return result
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

/** 适配器代码里的固定默认地址，不在 profile 配置中；分组 key 保持 provider id。 */
const ADAPTER_DEFAULTS = Object.freeze({
  'ollama-local': { address: 'http://127.0.0.1:11434/v1', label: 'Ollama (local)' },
})

export function createEndpoints(home = dshHome(), ctx = {}) {
  const file = endpointsFile(home)
  const endpoints = new Map()
  const providerKeys = new Map()
  let overrides = {}
  let configured = new Map()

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
    } catch (error) {
      ctx?.logger?.warn?.(`token-usage: cannot read endpoint overrides ${file}:`, error?.code || error?.message || error)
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

  /** 配置层变动后重读生效地址；读不到时退回内置表。 */
  function configure(configEditor) {
    const next = configuredEndpoints(configEditor)
    configured = next
    providerKeys.clear()
    // 即使某路由在本轮没有新用量，也要登记地址和标签。已有注册表中的
    // provider 也要重放，才能在只改显示名（含 pin label）时更新展示。
    const ids = new Set([
      ...next.keys(),
      ...Object.keys(overrides),
      ...Object.keys(ADAPTER_DEFAULTS),
      ...Object.keys(BUILTIN_ENDPOINTS),
    ])
    for (const found of endpoints.values()) {
      for (const id of found.providers) ids.add(id)
    }
    for (const id of ids) {
      keyOf(id)
    }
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
    const live = configured.get(id)
    if (live) {
      const found = entry(live.key)
      if (typeof live.label === 'string' && live.label.length > 0) found.label = live.label
      const address = normalizeAddress(live.address)
      if (address) found.address = address
      if (!found.providers.includes(id)) found.providers.push(id)
      providerKeys.set(id, live.key)
      return live.key
    }
    const adapterDefault = ADAPTER_DEFAULTS[id]
    if (adapterDefault) {
      const found = entry(id)
      found.label = adapterDefault.label
      found.address = adapterDefault.address
      if (!found.providers.includes(id)) found.providers.push(id)
      providerKeys.set(id, id)
      return id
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

  /**
   * Stable identity of the mapping that decides bucket keys. Labels are
   * deliberately absent: changing a display name only changes presentation.
   * Pins carry key/address (not label), configured providers carry their
   * normalized address and adapter defaults/builtins are included so a code
   * table change also invalidates old generations.
   */
  function fingerprint() {
    const pins = {}
    for (const id of Object.keys(overrides).sort()) {
      const pin = overrides[id]
      if (!pin || typeof pin !== 'object') continue
      pins[id] = {
        key: typeof pin.key === 'string' && pin.key.length > 0 ? pin.key : null,
        address: normalizeAddress(pin.address),
      }
    }
    const live = {}
    for (const id of [...configured.keys()].sort()) {
      const value = configured.get(id)
      live[id] = { key: value.key, address: value.address }
    }
    const defaults = {}
    for (const id of [...Object.keys(ADAPTER_DEFAULTS), ...Object.keys(BUILTIN_ENDPOINTS)].sort()) {
      if (defaults[id]) continue
      const adapter = ADAPTER_DEFAULTS[id]
      if (adapter) {
        defaults[id] = { key: id, address: normalizeAddress(adapter.address) }
        continue
      }
      const builtin = BUILTIN_ENDPOINTS[id]
      defaults[id] = {
        key: builtin.address || builtin.key,
        address: normalizeAddress(builtin.address),
      }
    }
    return createHash('sha256')
      .update(JSON.stringify({ v: 1, pins, configured: live, defaults }))
      .digest('hex')
  }

  return { file, refresh, configure, keyOf, facts, entries, adoptLoaded, fingerprint }
}
