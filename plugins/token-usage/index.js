/**
 * Host half of `@local/dsh-token-usage`.
 *
 * Folds the usage every provider adapter recorded on a committed
 * `assistant/message` event into per-Session, per-day buckets, and serves the
 * current day plus a daily history to the Client half over two read-only
 * HTTP routes.
 *
 * Character counts come from the same durable events: the input side is the
 * size of the request's own context (the Session surface at the moment of the
 * request, system prompt and tool results included), the output side is the
 * generated message's text.
 *
 * Restart cost: the cache remembers each Session's persisted `sizeBytes`,
 * which is the storage backend's cheap change token. `sessionPersistence.list()`
 * answers it for the whole corpus in one call, so a start with an up-to-date
 * cache reads no Session log at all.
 */
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { inheritedCutOf, readRawLog } from './rawlog.js'

export const inject = ['webServer', 'sessionQuery', 'sessionPersistence', 'sessions']

const ROUTE_TODAY = '/dsh-token-usage/today'
const ROUTE_HISTORY = '/dsh-token-usage/history'
const ROUTE_SOURCES = '/dsh-token-usage/sources'
const ROUTE_CLIENT_ERROR = '/dsh-token-usage/client-error'
const ROUTE_AUDIT = '/dsh-token-usage/audit'
const CACHE_VERSION = 7
const DAY_RETENTION = 400
const SESSION_RETENTION_MS = 90 * 86_400_000
const CACHE_TICK_MS = 30_000
const MAX_HISTORY_DAYS = 400
const SEP = '\t'
const UNKNOWN_SOURCE = 'unknown'
const UNKNOWN_MODEL = 'unknown'

const SURFACE_TYPES = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

function pad2(value) {
  return value < 10 ? `0${value}` : String(value)
}

function dayKeyOf(ms) {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function dayKeyShift(key, delta) {
  const [year, month, day] = key.split('-').map(Number)
  return dayKeyOf(new Date(year, month - 1, day + delta).getTime())
}

function dayKeyList(endKey, count) {
  const keys = []
  let key = endKey
  for (let index = 0; index < count; index += 1) {
    keys.push(key)
    key = dayKeyShift(key, -1)
  }
  return keys.reverse()
}

/**
 * Built-in endpoint knowledge for routes whose address no configuration file records.
 *
 * `deepseek-official` is the adapter default endpoint; `deepseek-account` has no
 * public address at all. The remaining ids are retired routes: their historical
 * usage stays attributable to a provider id, but the address is unknown, so the
 * row shows the name only. An operator can pin either value in the endpoints
 * file without touching this table.
 */
const BUILTIN_ENDPOINTS = {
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
  // 火山方舟的两个旧路由无法从日志里区分 AgentPlan / CodingPlan，合并成一个接入点。
  'volcengine': {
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
}

/** Normalize one endpoint address so the same endpoint always shares one key. */
function normalizeAddress(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/\/+$/u, '')
  return trimmed.length > 0 && trimmed.startsWith('http') ? trimmed : null
}

/**
 * Extract `providers.<id>.baseURL` pairs from a Cordis patch layer or settings
 * document. Only the shape this plugin needs is read: a top-level `providers:`
 * block, one indentation level of route ids, and a deeper `baseURL:`.
 * @param text - YAML source of one configuration layer.
 * @returns provider id to advertised address.
 */
function parseProviderURLs(text) {
  const found = new Map()
  const lines = String(text).split(/\r?\n/u)
  let index = 0
  while (index < lines.length) {
    const header = /^(\s*)providers:\s*$/u.exec(lines[index])
    if (!header) {
      index += 1
      continue
    }
    const baseIndent = header[1].length
    let childIndent = -1
    let current = null
    index += 1
    while (index < lines.length) {
      const raw = lines[index]
      if (!raw.trim()) {
        index += 1
        continue
      }
      const indent = raw.length - raw.trimStart().length
      if (indent <= baseIndent) break
      const key = /^(\s*)(?:'([^']+)'|"([^"]+)"|([A-Za-z0-9_.-]+)):\s*$/u.exec(raw)
      if (key) {
        if (childIndent === -1) childIndent = key[1].length
        if (key[1].length === childIndent) {
          current = key[2] || key[3] || key[4]
          index += 1
          continue
        }
      }
      const url = /^\s+baseURL:\s*(.*?)\s*(?:#.*)?$/u.exec(raw)
      if (url && current) {
        const value = url[1].trim().replace(/^['"]|['"]$/gu, '')
        const address = normalizeAddress(value)
        if (address) found.set(current, address)
      }
      index += 1
    }
  }
  return found
}

/** Provider route id recorded on one settled assistant message. */
function providerOfEvent(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return UNKNOWN_SOURCE
  const message = data.message && typeof data.message === 'object' ? data.message : null
  const source = message && message.source && typeof message.source === 'object' ? message.source : null
  if (source) {
    if (typeof source.provider === 'string' && source.provider.length > 0) return source.provider
    const replay = source.replayState && source.replayState.response
    if (replay && typeof replay.provider === 'string' && replay.provider.length > 0) return replay.provider
  }
  return UNKNOWN_SOURCE
}

/** Model id recorded on one settled assistant message. */
function modelOfEvent(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return UNKNOWN_MODEL
  const message = data.message && typeof data.message === 'object' ? data.message : null
  const source = message && message.source && typeof message.source === 'object' ? message.source : null
  if (source) {
    if (typeof source.model === 'string' && source.model.length > 0) return source.model
    const replay = source.replayState && source.replayState.response
    if (replay) {
      if (typeof replay.model === 'string' && replay.model.length > 0) return replay.model
      if (typeof replay.responseModel === 'string' && replay.responseModel.length > 0) return replay.responseModel
    }
  }
  return UNKNOWN_MODEL
}

/** Split a day bucket into its three parts; tolerate a legacy two-part key. */
function splitBucket(key) {
  const first = String(key).indexOf(SEP)
  if (first < 0) return { day: key, endpoint: key, model: UNKNOWN_MODEL }
  const day = key.slice(0, first)
  const rest = key.slice(first + 1)
  const second = rest.indexOf(SEP)
  if (second < 0) return { day, endpoint: rest, model: UNKNOWN_MODEL }
  return { day, endpoint: rest.slice(0, second), model: rest.slice(second + 1) }
}

function toCount(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function emptySums() {
  return { m: 0, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 0 }
}

function addSums(target, source) {
  target.m += source.m
  target.h += source.h
  target.o += source.o
  target.cw += source.cw
  target.ic += source.ic
  target.oc += source.oc
  target.n += source.n
}

function daySums(days, key) {
  let sums = days.get(key)
  if (!sums) {
    sums = emptySums()
    days.set(key, sums)
  }
  return sums
}

function charsOfBlocks(blocks) {
  if (!Array.isArray(blocks)) return 0
  let total = 0
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    if (typeof block.text === 'string') total += block.text.length
    else if (typeof block.arguments === 'string') total += block.arguments.length
  }
  return total
}

function charsOfEvent(event) {
  const data = event.data
  if (!data || typeof data !== 'object') return 0
  const message = Array.isArray(data.content) ? data : data.message
  if (!message || typeof message !== 'object') return 0
  return charsOfBlocks(message.content)
}

/** Apply one surface event to the running context-size estimate. */
function applySurfaceNode(surface, event) {
  const chars = charsOfEvent(event)
  const op = event.surfaceOp
  if (op && typeof op === 'object' && op.op === 'replace') {
    let total = 0
    const kept = []
    for (const node of surface.nodes) {
      if (node.seq < op.startSeq || node.seq > op.endSeq) {
        kept.push(node)
        total += node.chars
      }
    }
    kept.push({ seq: event.seq, chars })
    surface.nodes = kept
    surface.chars = total + chars
    return
  }
  surface.nodes.push({ seq: event.seq, chars })
  surface.chars += chars
}

/**
 * Fold one event into a day map plus the running surface size.
 *
 * Day buckets are keyed `day<TAB>endpointKey<TAB>model`, so one Session can split
 * its usage when either the provider route or the model changes mid-conversation.
 *
 * `countUsage` is false for a Session's inherited (seeded) prefix: those
 * events are copies of a parent's requests, already counted in the parent,
 * but their text still belongs to this Session's request context.
 */
function foldEvent(days, surface, event, countUsage, endpointKeyOf) {
  if (countUsage && event.type === 'assistant/message' && event.data && event.data.usage) {
    const usage = event.data.usage
    const key = `${dayKeyOf(event.time)}${SEP}${endpointKeyOf(providerOfEvent(event))}${SEP}${modelOfEvent(event)}`
    const sums = daySums(days, key)
    sums.m += toCount(usage.inputTokens)
    sums.h += toCount(usage.cacheReadTokens)
    sums.o += toCount(usage.outputTokens)
    sums.cw += toCount(usage.cacheWriteTokens)
    sums.ic += surface.chars
    sums.oc += charsOfEvent(event)
    sums.n += 1
  }
  if (SURFACE_TYPES.has(event.type)) applySurfaceNode(surface, event)
}

function foldEvents(events, usageFromSeq = 0, endpointKeyOf = (provider) => provider) {
  const days = new Map()
  const surface = { nodes: [], chars: 0 }
  for (const event of events) foldEvent(days, surface, event, Number(event.seq) >= usageFromSeq, endpointKeyOf)
  return { days, surface }
}

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function cacheFile() {
  return join(dshHome(), 'cache', 'dsh-token-usage.json')
}

function clientErrorFile() {
  return join(dshHome(), 'cache', 'dsh-token-usage-client.log')
}

/** Operator-editable endpoint naming and pinning. Survives cache loss. */
function endpointsFile() {
  return join(dshHome(), 'dsh-token-usage-endpoints.json')
}

export function apply(ctx) {
  const state = {
    sessions: new Map(),
    dirtyIds: new Set(),
    scanning: false,
    failures: 0,
    updatedAt: 0,
    dirty: false,
    endpoints: new Map(),
    providerKeys: new Map(),
    configAddresses: new Map(),
    providerNames: new Map(),
    overrides: {},
    scan: { live: 0, cached: 0, rescanned: 0, failed: 0, raw: 0, source: 'none', inheritedSessions: 0, inheritedEvents: 0 },
  }

  function endpointEntry(key) {
    let entry = state.endpoints.get(key)
    if (!entry) {
      entry = { key, label: key, address: null, providers: [] }
      state.endpoints.set(key, entry)
    }
    return entry
  }

  /**
   * Resolve one provider id to the endpoint it talks to and register both.
   *
   * Order: operator override, then an address parsed out of the profile
   * configuration, then the built-in table, then the provider id itself. The
   * returned key is the grouping identity, so renaming a provider route in the
   * configuration cannot split its history when the address is unchanged.
   */
  function endpointKeyOf(provider) {
    const pinned = state.overrides[provider]
    if (pinned && typeof pinned.key === 'string' && pinned.key.length > 0) {
      const entry = endpointEntry(pinned.key)
      if (typeof pinned.label === 'string' && pinned.label.length > 0) entry.label = pinned.label
      const address = normalizeAddress(pinned.address)
      if (address) entry.address = address
      if (!entry.providers.includes(provider)) entry.providers.push(provider)
      state.providerKeys.set(provider, pinned.key)
      return pinned.key
    }
    const known = state.providerKeys.get(provider)
    if (known) return known
    const configAddress = state.configAddresses.get(provider) || null
    const builtin = BUILTIN_ENDPOINTS[provider]
    const address = configAddress || (builtin ? builtin.address : null)
    const key = address || (builtin ? builtin.key : provider)
    const entry = endpointEntry(key)
    if (address) entry.address = address
    entry.label = (builtin && builtin.label) || state.providerNames.get(provider) || provider
    if (!entry.providers.includes(provider)) entry.providers.push(provider)
    state.providerKeys.set(provider, key)
    return key
  }

  /** Refresh the facts endpoint resolution depends on: live names and configured addresses. */
  async function refreshEndpointFacts() {
    try {
      const llm = ctx.get('llm')
      if (llm && typeof llm.listProviders === 'function') {
        for (const info of llm.listProviders()) {
          if (info && typeof info.id === 'string' && typeof info.name === 'string') state.providerNames.set(info.id, info.name)
        }
      }
    } catch {
      // A missing llm service only costs display names.
    }

    try {
      const parsed = JSON.parse(await readFile(endpointsFile(), 'utf8'))
      const providers = parsed && typeof parsed.providers === 'object' ? parsed.providers : {}
      state.overrides = {}
      for (const [id, value] of Object.entries(providers)) {
        if (value && typeof value === 'object') state.overrides[id] = value
      }
    } catch {
      state.overrides = {}
    }

    // Every configuration layer that can name a provider address, most
    // authoritative first: settings, the live patch, then dated backups.
    const addresses = new Map()
    const roots = []
    try {
      const profilesRoot = join(dshHome(), 'profiles')
      const profiles = await readdir(profilesRoot)
      for (const profile of profiles) roots.push(join(profilesRoot, profile))
    } catch {
      // No profile directory: only built-ins and overrides remain.
    }
    roots.push(dshHome())

    for (const root of roots) {
      let names = []
      try {
        names = await readdir(root)
      } catch {
        continue
      }
      const settingsPath = join(root, 'settings.yaml')
      const layers = []
      if (names.includes('settings.yaml')) layers.push(settingsPath)
      if (names.includes('cordis.patch.yml')) layers.push(join(root, 'cordis.patch.yml'))
      const backups = names
        .filter((name) => name.startsWith('cordis.patch.yml.bak') || name.startsWith('.manual-backup'))
        .sort()
        .reverse()
      for (const name of backups) {
        const path = name.endsWith('.yml') ? join(root, name) : join(root, name, 'cordis.patch.yml')
        layers.push(path)
      }
      for (const path of layers) {
        let text
        try {
          text = await readFile(path, 'utf8')
        } catch {
          continue
        }
        for (const [provider, address] of parseProviderURLs(text)) {
          if (!addresses.has(provider)) addresses.set(provider, address)
        }
      }
    }
    state.configAddresses = addresses
  }

  /** Write an endpoint template once so an operator has something to edit. */
  async function writeEndpointTemplate() {
    try {
      await readFile(endpointsFile(), 'utf8')
      return
    } catch {
      // Missing file is the only case that writes one.
    }
    const providers = {}
    for (const [provider, key] of state.providerKeys) {
      const entry = state.endpoints.get(key)
      providers[provider] = {
        key,
        label: entry ? entry.label : provider,
        address: entry ? entry.address : null,
        note: '可改 label / address；改 key 可把同一地址的两个账号拆开，或把改过名的路由合并。',
      }
    }
    const payload = JSON.stringify({ version: 1, providers }, null, 2)
    try {
      await mkdir(dirname(endpointsFile()), { recursive: true })
      await writeFile(endpointsFile(), `${payload}\n`, 'utf8')
    } catch {
      // A read-only home only loses the template, never correctness.
    }
  }

  /** Replace one Session's whole day history with a fresh fold of its log. */
  function replaceSession(id, days, sizeBytes) {
    const previous = state.sessions.get(id)
    state.sessions.set(id, {
      days,
      sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : -1,
      seen: Date.now(),
      surface: previous ? previous.surface : undefined,
    })
    state.dirtyIds.delete(id)
    state.dirty = true
  }

  function sessionEntry(id) {
    let entry = state.sessions.get(id)
    if (!entry) {
      entry = { days: new Map(), sizeBytes: -1, seen: Date.now(), surface: undefined }
      state.sessions.set(id, entry)
    }
    return entry
  }

  /** Reconstruct the live request context that a resumed Session already holds. */
  function rebuildSurface(session, beforeSeq) {
    const surface = { nodes: [], chars: 0 }
    const seqs = session && session.surface && Array.isArray(session.surface.nodes)
      ? session.surface.nodes
      : []
    for (const seq of seqs) {
      if (beforeSeq !== undefined && seq >= beforeSeq) continue
      const node = session.eventAt(seq)
      if (!node) continue
      const chars = charsOfEvent(node)
      surface.nodes.push({ seq, chars })
      surface.chars += chars
    }
    return surface
  }

  /** Endpoint display facts for one grouping key. */
  function sourceFacts(key) {
    const entry = state.endpoints.get(key)
    return {
      key,
      label: entry ? entry.label : key,
      address: entry ? entry.address : null,
      addressKnown: Boolean(entry && entry.address),
      providers: entry ? [...entry.providers] : [],
    }
  }

  /** One endpoint row for the panel and the status strip. */
  function sourceRow(key, sums, extra) {
    const facts = sourceFacts(key)
    const total = sums.m + sums.h + sums.o
    const prompt = sums.m + sums.h
    return {
      ...facts,
      selectKey: `e:${key}`,
      total,
      inputMiss: sums.m,
      inputHit: sums.h,
      output: sums.o,
      cacheWrite: sums.cw,
      inputChars: sums.ic,
      outputChars: sums.oc,
      requests: sums.n,
      cacheHitRate: prompt > 0 ? sums.h / prompt : null,
      tokensPerRequest: sums.n > 0 ? Math.round(total / sums.n) : 0,
      first: extra ? extra.first : null,
      last: extra ? extra.last : null,
      series: extra && extra.series ? extra.series : undefined,
    }
  }

  /** One model row for the second-level table and the global model ranking. */
  function modelRow(model, endpoint, sums, extra) {
    const total = sums.m + sums.h + sums.o
    const prompt = sums.m + sums.h
    return {
      key: model,
      model,
      endpoint,
      label: model,
      selectKey: `m:${endpoint}${SEP}${model}`,
      total,
      inputMiss: sums.m,
      inputHit: sums.h,
      output: sums.o,
      cacheWrite: sums.cw,
      inputChars: sums.ic,
      outputChars: sums.oc,
      requests: sums.n,
      cacheHitRate: prompt > 0 ? sums.h / prompt : null,
      tokensPerRequest: sums.n > 0 ? Math.round(total / sums.n) : 0,
      first: extra ? extra.first : null,
      last: extra ? extra.last : null,
      series: extra && extra.series ? extra.series : undefined,
    }
  }

  /** Empty aggregate used for one endpoint or model inside a date window. */
  function emptyAggregate(keys) {
    return {
      sums: emptySums(),
      first: null,
      last: null,
      series: keys.map((date) => ({ date, total: 0, inputMiss: 0, inputHit: 0, output: 0 })),
    }
  }

  /** Add one day bucket to an aggregate, keeping its first/last day and series. */
  function addToAggregate(aggregate, day, position, sums) {
    addSums(aggregate.sums, sums)
    if (!aggregate.first || day < aggregate.first) aggregate.first = day
    if (!aggregate.last || day > aggregate.last) aggregate.last = day
    const point = aggregate.series[position]
    if (point) {
      point.inputMiss += sums.m
      point.inputHit += sums.h
      point.output += sums.o
      point.total += sums.m + sums.h + sums.o
    }
  }

  function snapshotToday() {
    const day = dayKeyOf(Date.now())
    const totals = emptySums()
    const perSource = new Map()
    const perModel = new Map()
    let contributing = 0
    for (const entry of state.sessions.values()) {
      let contributed = false
      for (const [bucket, sums] of entry.days) {
        const parts = splitBucket(bucket)
        if (parts.day !== day) continue
        addSums(totals, sums)
        let sourceSums = perSource.get(parts.endpoint)
        if (!sourceSums) {
          sourceSums = emptySums()
          perSource.set(parts.endpoint, sourceSums)
        }
        addSums(sourceSums, sums)
        let modelSums = perModel.get(parts.model)
        if (!modelSums) {
          modelSums = emptySums()
          perModel.set(parts.model, modelSums)
        }
        addSums(modelSums, sums)
        if (sums.m || sums.h || sums.o) contributed = true
      }
      if (contributed) contributing += 1
    }
    const total = totals.m + totals.h + totals.o
    const chars = totals.ic + totals.oc
    const sources = [...perSource.entries()]
      .map(([key, sums]) => sourceRow(key, sums, null))
      .sort((left, right) => right.total - left.total)
      .slice(0, 8)
    const models = [...perModel.entries()]
      .map(([model, sums]) => ({
        ...modelRow(model, '*', sums, null),
        selectKey: `g:${model}`,
      }))
      .sort((left, right) => right.total - left.total)
      .slice(0, 8)
    return {
      day,
      inputMiss: totals.m,
      inputHit: totals.h,
      output: totals.o,
      cacheWrite: totals.cw,
      total,
      inputChars: totals.ic,
      outputChars: totals.oc,
      chars,
      tokensPerChar: chars > 0 ? total / chars : 0,
      sessions: contributing,
      sources,
      models,
      scanning: state.scanning,
      updatedAt: state.updatedAt,
      scan: state.scan,
    }
  }

  function snapshotHistory(count) {
    const end = dayKeyOf(Date.now())
    const keys = dayKeyList(end, count)
    const index = new Map(keys.map((key, position) => [key, position]))
    const points = keys.map((key) => ({
      date: key,
      inputMiss: 0,
      inputHit: 0,
      output: 0,
      total: 0,
      inputChars: 0,
      outputChars: 0,
      requests: 0,
    }))
    for (const entry of state.sessions.values()) {
      for (const [bucket, sums] of entry.days) {
        const tab = bucket.indexOf(SEP)
        if (tab < 0) continue
        const position = index.get(bucket.slice(0, tab))
        if (position === undefined) continue
        const point = points[position]
        point.inputMiss += sums.m
        point.inputHit += sums.h
        point.output += sums.o
        point.total += sums.m + sums.h + sums.o
        point.inputChars += sums.ic
        point.outputChars += sums.oc
        point.requests += sums.n
      }
    }
    const totals = { inputMiss: 0, inputHit: 0, output: 0, total: 0, inputChars: 0, outputChars: 0, requests: 0 }
    for (const point of points) {
      totals.inputMiss += point.inputMiss
      totals.inputHit += point.inputHit
      totals.output += point.output
      totals.total += point.total
      totals.inputChars += point.inputChars
      totals.outputChars += point.outputChars
      totals.requests += point.requests
    }
    const chars = totals.inputChars + totals.outputChars
    return {
      from: keys[0],
      to: keys[keys.length - 1],
      days: keys.length,
      points,
      totals: {
        ...totals,
        chars,
        tokensPerChar: chars > 0 ? totals.total / chars : 0,
        dailyAverage: points.length > 0 ? totals.total / points.length : 0,
      },
      scanning: state.scanning,
      updatedAt: state.updatedAt,
    }
  }

  /** Per-endpoint, per-model breakdown plus the aggregate daily series. */
  function snapshotSources(count) {
    const end = dayKeyOf(Date.now())
    const keys = dayKeyList(end, count)
    const index = new Map(keys.map((key, position) => [key, position]))
    const points = keys.map((date) => ({
      date,
      inputMiss: 0,
      inputHit: 0,
      output: 0,
      total: 0,
      inputChars: 0,
      outputChars: 0,
      requests: 0,
    }))
    const perSource = new Map()
    const perModel = new Map()
    for (const entry of state.sessions.values()) {
      for (const [bucket, sums] of entry.days) {
        const parts = splitBucket(bucket)
        const position = index.get(parts.day)
        if (position === undefined) continue
        let source = perSource.get(parts.endpoint)
        if (!source) {
          source = emptyAggregate(keys)
          source.models = new Map()
          perSource.set(parts.endpoint, source)
        }
        addToAggregate(source, parts.day, position, sums)
        let model = source.models.get(parts.model)
        if (!model) {
          model = emptyAggregate(keys)
          source.models.set(parts.model, model)
        }
        addToAggregate(model, parts.day, position, sums)
        let global = perModel.get(parts.model)
        if (!global) {
          global = emptyAggregate(keys)
          perModel.set(parts.model, global)
        }
        addToAggregate(global, parts.day, position, sums)
        const point = points[position]
        point.inputMiss += sums.m
        point.inputHit += sums.h
        point.output += sums.o
        point.total += sums.m + sums.h + sums.o
        point.inputChars += sums.ic
        point.outputChars += sums.oc
        point.requests += sums.n
      }
    }
    const totals = { inputMiss: 0, inputHit: 0, output: 0, cacheWrite: 0, total: 0, inputChars: 0, outputChars: 0, requests: 0 }
    for (const point of points) {
      totals.inputMiss += point.inputMiss
      totals.inputHit += point.inputHit
      totals.output += point.output
      totals.total += point.total
      totals.inputChars += point.inputChars
      totals.outputChars += point.outputChars
      totals.requests += point.requests
    }
    for (const aggregate of perSource.values()) totals.cacheWrite += aggregate.sums.cw
    const chars = totals.inputChars + totals.outputChars
    const endpoints = [...perSource.entries()]
      .map(([key, aggregate]) => ({
        ...sourceRow(key, aggregate.sums, aggregate),
        models: [...aggregate.models.entries()]
          .map(([model, detail]) => modelRow(model, key, detail.sums, detail))
          .sort((left, right) => right.total - left.total),
      }))
      .sort((left, right) => right.total - left.total)
    const models = [...perModel.entries()]
      .map(([model, aggregate]) => ({
        ...modelRow(model, '*', aggregate.sums, aggregate),
        selectKey: `g:${model}`,
      }))
      .sort((left, right) => right.total - left.total)
    return {
      from: keys[0],
      to: keys[keys.length - 1],
      days: keys.length,
      points,
      endpoints,
      models,
      totals: {
        ...totals,
        chars,
        tokensPerChar: chars > 0 ? totals.total / chars : 0,
        dailyAverage: points.length > 0 ? totals.total / points.length : 0,
      },
      scanning: state.scanning,
      updatedAt: state.updatedAt,
    }
  }

  /** Per-Session breakdown used to audit the aggregate: request counts and averages. */
  function snapshotAudit() {
    const rows = []
    for (const [id, entry] of state.sessions) {
      let tokens = 0
      let requests = 0
      let chars = 0
      let first = ''
      let last = ''
      for (const [bucket, sums] of entry.days) {
        const tab = bucket.indexOf(SEP)
        const day = tab < 0 ? bucket : bucket.slice(0, tab)
        const dayTokens = sums.m + sums.h + sums.o
        tokens += dayTokens
        requests += sums.n
        chars += sums.ic + sums.oc
        if (!first || day < first) first = day
        if (!last || day > last) last = day
      }
      if (!tokens) continue
      rows.push({
        id,
        tokens,
        requests,
        chars,
        first,
        last,
        tokensPerRequest: requests > 0 ? Math.round(tokens / requests) : 0,
        tokensPerChar: chars > 0 ? Number((tokens / chars).toFixed(3)) : 0,
      })
    }
    rows.sort((left, right) => right.tokens - left.tokens)
    return {
      scan: state.scan,
      sessions: rows.length,
      totalTokens: rows.reduce((sum, row) => sum + row.tokens, 0),
      totalRequests: rows.reduce((sum, row) => sum + row.requests, 0),
      top: rows.slice(0, 15),
    }
  }

  /**
   * Re-count the biggest Sessions through a different read path
   * (`sessionQuery.listEvents`) to prove each usage event is folded once.
   */
  async function verifyAudit() {
    const rows = []
    for (const [id, entry] of state.sessions) {
      let tokens = 0
      let requests = 0
      for (const sums of entry.days.values()) {
        tokens += sums.m + sums.h + sums.o
        requests += sums.n
      }
      if (tokens > 0) rows.push({ id, tokens, requests })
    }
    rows.sort((left, right) => right.tokens - left.tokens)
    const checks = []
    for (const row of rows.slice(0, 5)) {
      try {
        const events = await ctx.sessionQuery.listEvents(row.id)
        const total = events.filter((event) => event.type === 'assistant/message').length
        checks.push({ id: row.id, counted: row.requests, assistantMessages: total })
      } catch (error) {
        checks.push({ id: row.id, counted: row.requests, error: String(error && error.message) })
      }
    }
    return checks
  }

  async function saveCache() {
    if (!state.dirty) return
    state.dirty = false
    const touched = [...state.dirtyIds]
    state.dirtyIds.clear()
    for (const id of touched) {
      const entry = state.sessions.get(id)
      if (!entry) continue
      try {
        const info = await ctx.sessionPersistence.stat(id)
        if (info && Number.isFinite(info.sizeBytes)) entry.sizeBytes = info.sizeBytes
      } catch {
        // Keep the previous token; a mismatch costs one re-read later.
      }
    }
    const now = Date.now()
    const cutoffDay = dayKeyShift(dayKeyOf(now), -DAY_RETENTION)
    const sessions = {}
    for (const [id, entry] of state.sessions) {
      if (now - entry.seen > SESSION_RETENTION_MS) {
        state.sessions.delete(id)
        continue
      }
      const days = {}
      for (const [key, sums] of entry.days) {
        const tab = key.indexOf(SEP)
        const day = tab < 0 ? key : key.slice(0, tab)
        if (day < cutoffDay || !(sums.m || sums.h || sums.o || sums.ic || sums.oc)) continue
        days[key] = { m: sums.m, h: sums.h, o: sums.o, cw: sums.cw, ic: sums.ic, oc: sums.oc, n: sums.n }
      }
      sessions[id] = { z: entry.sizeBytes, s: entry.seen, d: days }
    }
    const endpoints = {}
    for (const [key, entry] of state.endpoints) {
      endpoints[key] = { l: entry.label, a: entry.address, p: [...entry.providers] }
    }
    const payload = JSON.stringify({ version: CACHE_VERSION, sessions, endpoints })
    const file = cacheFile()
    try {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, payload, 'utf8')
    } catch {
      // The cache is an optimization; losing it costs one scan, never correctness.
    }
  }

  async function loadCache() {
    let parsed
    try {
      parsed = JSON.parse(await readFile(cacheFile(), 'utf8'))
    } catch {
      return
    }
    if (!parsed || parsed.version !== CACHE_VERSION || typeof parsed.sessions !== 'object') return
    for (const [key, stored] of Object.entries(parsed.endpoints || {})) {
      if (!stored || typeof stored !== 'object') continue
      state.endpoints.set(key, {
        key,
        label: typeof stored.l === 'string' && stored.l.length > 0 ? stored.l : key,
        address: normalizeAddress(stored.a),
        providers: Array.isArray(stored.p) ? stored.p.filter((id) => typeof id === 'string') : [],
      })
    }
    for (const [id, stored] of Object.entries(parsed.sessions)) {
      if (!stored || typeof stored !== 'object') continue
      const days = new Map()
      if (stored.d && typeof stored.d === 'object') {
        for (const [key, raw] of Object.entries(stored.d)) {
          if (!raw || typeof raw !== 'object') continue
          days.set(key, {
            m: toCount(raw.m),
            h: toCount(raw.h),
            o: toCount(raw.o),
            cw: toCount(raw.cw),
            ic: toCount(raw.ic),
            oc: toCount(raw.oc),
            n: toCount(raw.n),
          })
        }
      }
      state.sessions.set(id, {
        days,
        sizeBytes: Number.isFinite(stored.z) ? stored.z : -1,
        seen: Number.isFinite(stored.s) ? stored.s : Date.now(),
        surface: undefined,
      })
    }
  }

  async function readPersisted(id) {
    const handle = await ctx.sessionPersistence.open(id, 'read')
    try {
      const result = await handle.read(0)
      const inherited = Number(handle.inheritedEventCount)
      return {
        events: Array.isArray(result.events) ? result.events : [],
        inherited: Number.isFinite(inherited) && inherited > 0 ? inherited : 0,
      }
    } finally {
      try {
        await handle.close()
      } catch {
        // A read handle closing badly cannot change what was already folded.
      }
    }
  }

  /**
   * Fold one persisted Session log.
   *
   * `mode` selects the read path: the persistence seam for the current
   * generation, the raw decoder for a generation the seam would refuse.
   * @param id - Session id.
   * @param sizeBytes - change token from the backend snapshot.
   * @param mode - `'seam'` (default) or `'raw'`.
   * @param file - selected physical log path, required for `'raw'`.
   */
  async function readAndFold(id, sizeBytes, mode = 'seam', file) {
    let events = []
    let usageFromSeq = 0
    let inherited = 0
    if (mode === 'raw') {
      if (typeof file !== 'string' || file.length === 0) throw new Error('raw read needs the selected log path')
      events = await readRawLog(file)
      const cut = inheritedCutOf(events)
      usageFromSeq = cut + 1
      inherited = cut >= 0 ? cut + 1 : 0
      state.scan.raw += 1
    } else {
      const read = await readPersisted(id)
      events = read.events
      inherited = read.inherited
      usageFromSeq = inherited
    }
    const folded = foldEvents(events, usageFromSeq, endpointKeyOf)
    replaceSession(id, folded.days, sizeBytes)
    state.scan.rescanned += 1
    if (inherited > 0) {
      state.scan.inheritedSessions += 1
      state.scan.inheritedEvents += inherited
    }
    return folded.surface
  }

  async function scanAll() {
    if (state.scanning) return
    state.scanning = true
    state.scan = { live: 0, cached: 0, rescanned: 0, failed: 0, raw: 0, source: 'list', inheritedSessions: 0, inheritedEvents: 0 }
    try {
      let snapshots
      try {
        snapshots = await ctx.sessionPersistence.list()
      } catch {
        snapshots = undefined
      }

      if (!Array.isArray(snapshots)) {
        state.scan.source = 'records'
        const records = await ctx.sessionQuery.listSessions()
        for (const record of records) {
          const id = record.header.id
          try {
            const info = await ctx.sessionPersistence.stat(id)
            const sizeBytes = info && Number.isFinite(info.sizeBytes) ? info.sizeBytes : -1
            const cached = state.sessions.get(id)
            if (cached && sizeBytes >= 0 && cached.sizeBytes === sizeBytes) {
              cached.seen = Date.now()
              state.scan.cached += 1
              continue
            }
            const location = info && info.location ? info.location.path : undefined
            const historical = info && typeof info.formatStatus === 'string' && info.formatStatus !== 'current'
            await readAndFold(id, sizeBytes, historical ? 'raw' : 'seam', location)
          } catch {
            state.failures += 1
            state.scan.failed += 1
          }
        }
      } else {
        const sizes = new Map()
        const paths = new Map()
        for (const snapshot of snapshots) {
          const id = snapshot && snapshot.header ? snapshot.header.id : undefined
          if (!id) continue
          sizes.set(id, Number.isFinite(snapshot.sizeBytes) ? snapshot.sizeBytes : -1)
          if (snapshot.location && typeof snapshot.location.path === 'string') paths.set(id, snapshot.location.path)
        }

        const live = ctx.sessions.list()
        const liveIds = new Set()
        for (const session of live) {
          liveIds.add(session.id)
          try {
            const inherited = Number(session.inheritedEventCount) || 0
            const folded = foldEvents(session.snapshotEvents(), inherited, endpointKeyOf)
            replaceSession(session.id, folded.days, sizes.has(session.id) ? sizes.get(session.id) : -1)
            state.sessions.get(session.id).surface = folded.surface
            state.scan.live += 1
          } catch {
            state.failures += 1
            state.scan.failed += 1
          }
        }

        const historical = new Map()
        for (const snapshot of snapshots) {
          const id = snapshot && snapshot.header ? snapshot.header.id : undefined
          if (!id) continue
          if (typeof snapshot.formatStatus === 'string' && snapshot.formatStatus !== 'current') historical.set(id, snapshot.formatStatus)
        }

        for (const snapshot of snapshots) {
          const id = snapshot && snapshot.header ? snapshot.header.id : undefined
          if (!id || liveIds.has(id)) continue
          const sizeBytes = sizes.get(id) ?? -1
          const cached = state.sessions.get(id)
          if (cached && sizeBytes >= 0 && cached.sizeBytes === sizeBytes) {
            cached.seen = Date.now()
            state.scan.cached += 1
            continue
          }
          try {
            const raw = historical.has(id)
            await readAndFold(id, sizeBytes, raw ? 'raw' : 'seam', paths.get(id))
          } catch {
            state.failures += 1
            state.scan.failed += 1
          }
        }

        for (const [id, entry] of state.sessions) {
          if (liveIds.has(id) || sizes.has(id)) continue
          if (Date.now() - entry.seen > SESSION_RETENTION_MS) state.sessions.delete(id)
        }
      }
      state.updatedAt = Date.now()
    } finally {
      state.scanning = false
      state.dirty = true
      void saveCache()
    }
  }

  ctx.effect(() => {
    let disposed = false
    void (async () => {
      await refreshEndpointFacts()
      if (disposed) return
      await loadCache()
      if (disposed) return
      await scanAll()
      if (disposed) return
      await writeEndpointTemplate()
    })()
    return () => {
      disposed = true
    }
  })

  function sendJson(res, body) {
    res.statusCode = 200
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(body))
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_TODAY,
    handler: (_req, res) => sendJson(res, snapshotToday()),
  }))

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_HISTORY,
    handler: (req, res) => {
      let count = 30
      try {
        const url = new URL(req.url || ROUTE_HISTORY, 'http://localhost')
        const raw = Number(url.searchParams.get('days'))
        if (Number.isFinite(raw) && raw > 0) count = Math.min(MAX_HISTORY_DAYS, Math.max(1, Math.round(raw)))
      } catch {
        count = 30
      }
      sendJson(res, snapshotHistory(count))
    },
  }))

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_SOURCES,
    handler: (req, res) => {
      let count = 30
      try {
        const url = new URL(req.url || ROUTE_SOURCES, 'http://localhost')
        const raw = Number(url.searchParams.get('days'))
        if (Number.isFinite(raw) && raw > 0) count = Math.min(MAX_HISTORY_DAYS, Math.max(1, Math.round(raw)))
      } catch {
        count = 30
      }
      sendJson(res, snapshotSources(count))
    },
  }))

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_AUDIT,
    handler: async (req, res) => {
      const body = snapshotAudit()
      try {
        const url = new URL(req.url || ROUTE_AUDIT, 'http://localhost')
        if (url.searchParams.get('verify') === '1') body.verify = await verifyAudit()
      } catch {
        // A verification failure is reported per Session inside verifyAudit.
      }
      sendJson(res, body)
    },
  }))

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_CLIENT_ERROR,
    handler: (req, res) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk) => {
        if (body.length < 20000) body += chunk
      })
      req.on('end', () => {
        const line = `[${new Date().toISOString()}] ${body}\n`
        const file = clientErrorFile()
        void (async () => {
          try {
            await mkdir(dirname(file), { recursive: true })
            await appendFile(file, line, 'utf8')
          } catch {
            // A failed report leaves the on-page message as the only record.
          }
        })()
        res.statusCode = 204
        res.end()
      })
      req.on('error', () => {
        res.statusCode = 400
        res.end()
      })
    },
  }))

  let saveTimer = null
  function scheduleSave(delay) {
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      if (state.dirty) void saveCache()
    }, delay)
  }

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (!event) return
    const entry = sessionEntry(session.id)
    if (SURFACE_TYPES.has(event.type) || (event.type === 'assistant/message' && event.data && event.data.usage)) {
      if (!entry.surface) entry.surface = rebuildSurface(session, event.seq)
      foldEvent(entry.days, entry.surface, event, true, endpointKeyOf)
    }
    entry.seen = Date.now()
    state.dirtyIds.add(session.id)
    state.dirty = true
    scheduleSave(5000)
  }))

  ctx.effect(() => ctx.on('session/disposed', (session) => {
    const entry = state.sessions.get(session.id)
    if (entry) entry.surface = undefined
  }))

  ctx.effect(() => {
    const timer = setInterval(() => {
      if (state.dirty) void saveCache()
    }, CACHE_TICK_MS)
    return () => clearInterval(timer)
  })
}
