/**
 * 一次性对照：同一批历史 Session，旧 rawlog 直读 vs 新 sessionPersistence.open(id,'read')。
 *
 * 用法：
 *   node test/parity.mjs --ids id1,id2
 *   node test/parity.mjs --ids-file ./ids.txt
 *   node test/parity.mjs --all --limit 5
 *
 * 新读路径需要运行中的 DSH 提供 persistence 服务。本脚本可从三种桥接取到它：
 *   1. globalThis.__DSH_TOKEN_USAGE_PERSISTENCE__（对象需有 open(id,'read')）；
 *   2. 环境变量 DSH_TOKEN_USAGE_PERSISTENCE_MODULE 指向一个模块，模块导出
 *      createPersistence / getPersistence / sessionPersistence / default 之一；
 *   3. 以上都没有时，明确报告 UNVERIFIED，绝不把旧读路径的结果当成新读通过。
 *
 * rawlog.js 删除后，脚本用文件末尾内嵌的同版解码器；折叠口径直接 import
 * ../scan.js，避免与插件实现漂移。
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { foldEvents, splitBucket } from '../scan.js'

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const SESSION_ROOT = join(DSH_HOME, 'sessions')
const LEGACY_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'rawlog.js')

function parseArgs(argv) {
  const result = { ids: [], idsFile: null, all: false, limit: 0 }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--ids') result.ids = String(argv[++index] || '').split(/[\s,]+/u).filter(Boolean)
    else if (arg === '--ids-file') result.idsFile = argv[++index]
    else if (arg === '--all') result.all = true
    else if (arg === '--limit') result.limit = Number(argv[++index]) || 0
  }
  return result
}

async function resolveIds(args) {
  const ids = [...args.ids]
  if (args.idsFile) {
    try {
      const text = await readFile(args.idsFile, 'utf8')
      for (const line of text.split(/\r?\n/u)) {
        const id = line.trim()
        if (id && !id.startsWith('#')) ids.push(id)
      }
    } catch {
      // 文件读不到时不伪造 id。
    }
  }
  if (args.all || ids.length === 0) {
    let projects = []
    try {
      projects = await readdir(SESSION_ROOT, { withFileTypes: true })
    } catch {
      return [...new Set(ids)]
    }
    for (const project of projects) {
      if (!project.isDirectory()) continue
      let entries = []
      try {
        entries = await readdir(join(SESSION_ROOT, project.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (entry.isDirectory()) ids.push(entry.name)
        if (args.all && args.limit > 0 && ids.length >= args.limit) break
      }
      if (args.all && args.limit > 0 && ids.length >= args.limit) break
    }
  }
  return [...new Set(ids)].slice(0, args.limit > 0 ? args.limit : undefined)
}

/** 尽量加载真实旧模块；文件已删除时用内嵌同版实现。 */
async function legacyReader() {
  try {
    const module = await import(pathToFileURL(resolve(LEGACY_FILE)).href)
    return { ...module, embedded: false }
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return { readRawLog: embeddedReadRawLog, inheritedCutOf: embeddedInheritedCutOf, embedded: true }
  }
}

async function getPersistence() {
  const injected = globalThis.__DSH_TOKEN_USAGE_PERSISTENCE__
  if (injected && typeof injected.open === 'function') return injected
  const spec = process.env.DSH_TOKEN_USAGE_PERSISTENCE_MODULE
  if (!spec) return undefined
  const href = /^[a-z][a-z0-9+.-]*:/iu.test(spec) || spec.startsWith('@') || !spec.includes('/') && !spec.includes('\\')
    ? spec
    : pathToFileURL(resolve(spec)).href
  const module = await import(href)
  const candidate = module.createPersistence || module.getPersistence || module.sessionPersistence || module.default
  const value = typeof candidate === 'function' ? await candidate() : candidate
  return value && typeof value.open === 'function' ? value : undefined
}

async function findLog(id) {
  let projects = []
  try {
    projects = await readdir(SESSION_ROOT, { withFileTypes: true })
  } catch {
    return undefined
  }
  const pattern = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/u
  let best
  for (const project of projects) {
    if (!project.isDirectory()) continue
    const dir = join(SESSION_ROOT, project.name, id)
    try {
      if (!(await stat(dir)).isDirectory()) continue
    } catch {
      continue
    }
    let names = []
    try {
      names = await readdir(dir)
    } catch {
      continue
    }
    for (const name of names) {
      const match = pattern.exec(name)
      if (!match) continue
      const version = match[1] === undefined ? 0 : Number(match[1])
      if (!best || version > best.version) best = { version, path: join(dir, name) }
    }
  }
  return best?.path
}

async function readPersisted(persistence, id) {
  const handle = await persistence.open(id, 'read')
  try {
    const result = await handle.read(0)
    const inherited = Number(handle.inheritedEventCount)
    return {
      events: Array.isArray(result?.events) ? result.events : [],
      inherited: Number.isFinite(inherited) && inherited > 0 ? inherited : 0,
    }
  } finally {
    try {
      await handle.close()
    } catch {
      // 关闭失败不改变已经读到的事件。
    }
  }
}

/**
 * 两条读路径共用 scan.js 的同一套折叠，parity 只负责比较结果。
 * 旧实现自带一套 providerOf/modelOf/summarize，容易与插件口径漂移。
 */
function summarize(events, usageFromSeq) {
  const folded = foldEvents(events, { usageFromSeq })
  const byPair = new Map()
  let requests = 0
  for (const [bucket, sums] of folded.days) {
    const parts = splitBucket(bucket)
    const key = `${parts.endpoint}\t${parts.model}`
    let row = byPair.get(key)
    if (!row) {
      row = { m: 0, h: 0, o: 0, cw: 0, n: 0 }
      byPair.set(key, row)
    }
    row.m += sums.m
    row.h += sums.h
    row.o += sums.o
    row.cw += sums.cw
    row.n += sums.n
    requests += sums.n
  }
  return {
    byPair,
    requests,
    assistantMessages: folded.assistantMessages,
    withoutUsage: folded.noUsageMessages,
  }
}

function diffOf(oldStats, newStats) {
  const diffs = []
  for (const field of ['requests', 'assistantMessages', 'withoutUsage']) {
    if (oldStats[field] !== newStats[field]) diffs.push(`${field}: old=${oldStats[field]} new=${newStats[field]}`)
  }
  const keys = new Set([...oldStats.byPair.keys(), ...newStats.byPair.keys()])
  for (const key of [...keys].sort()) {
    const left = oldStats.byPair.get(key) || { m: 0, h: 0, o: 0, cw: 0, n: 0 }
    const right = newStats.byPair.get(key) || { m: 0, h: 0, o: 0, cw: 0, n: 0 }
    for (const field of ['m', 'h', 'o', 'cw', 'n']) {
      if (left[field] !== right[field]) diffs.push(`${key} ${field}: old=${left[field]} new=${right[field]}`)
    }
  }
  return diffs
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const ids = await resolveIds(args)
  if (ids.length === 0) {
    console.log('STATUS: UNVERIFIED — 没有可用 Session id；用 --ids / --ids-file / --all 指定。')
    process.exitCode = 2
    return
  }
  let legacy
  try {
    legacy = await legacyReader()
  } catch (error) {
    console.log(`STATUS: UNVERIFIED — 旧 rawlog 解码器不可用：${error?.code || 'error'}`)
    process.exitCode = 2
    return
  }
  let persistence
  try {
    persistence = await getPersistence()
  } catch (error) {
    console.log(`STATUS: UNVERIFIED — persistence 桥接失败：${error?.code || 'error'}`)
    process.exitCode = 2
    return
  }
  if (!persistence) {
    console.log('STATUS: UNVERIFIED — 当前进程拿不到 sessionPersistence.open(id,\'read\')。')
    console.log('请设置 DSH_TOKEN_USAGE_PERSISTENCE_MODULE 指向可创建 persistence 服务的模块，或在宿主上下文注入 globalThis.__DSH_TOKEN_USAGE_PERSISTENCE__ 后重跑。')
    console.log(`旧解码器来源：${legacy.embedded ? '内嵌同版实现' : 'plugins/token-usage/rawlog.js'}`)
    process.exitCode = 2
    return
  }

  console.log(`旧解码器来源：${legacy.embedded ? '内嵌同版实现（rawlog.js 已删除）' : 'plugins/token-usage/rawlog.js'}`)
  let compared = 0
  let mismatched = 0
  let unverified = 0
  for (const id of ids) {
    const file = await findLog(id)
    if (!file) {
      console.log(`UNVERIFIED ${id} — 找不到物理日志`)
      unverified += 1
      continue
    }
    try {
      const rawEvents = await legacy.readRawLog(file)
      const rawCut = legacy.inheritedCutOf(rawEvents)
      const oldStats = summarize(rawEvents, rawCut >= 0 ? rawCut + 1 : 0)
      const persisted = await readPersisted(persistence, id)
      const newStats = summarize(persisted.events, persisted.inherited)
      const diffs = diffOf(oldStats, newStats)
      if (diffs.length === 0) {
        console.log(`MATCH ${id} — requests=${newStats.requests} pairs=${newStats.byPair.size} withoutUsage=${newStats.withoutUsage}`)
      } else {
        console.log(`DIFF ${id}`)
        for (const diff of diffs) console.log(`  ${diff}`)
        mismatched += 1
      }
      compared += 1
    } catch (error) {
      console.log(`UNVERIFIED ${id} — ${error?.code || error?.name || 'error'}`)
      unverified += 1
    }
  }
  const status = mismatched > 0 ? 'FAIL' : unverified > 0 ? 'PARTIAL' : 'PASS'
  console.log(`STATUS: ${status} — compared=${compared} mismatched=${mismatched} unverified=${unverified}`)
  process.exitCode = mismatched > 0 ? 1 : unverified > 0 ? 2 : 0
}

// ---- 内嵌旧解码器：与 rawlog.js 的字节级口径一致 ----
const ZSTD_MAGIC = 4247762216

function scanFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) break
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break
    offset += 4
    if (offset === buffer.length) break
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) break
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    let complete = true
    for (;;) {
      if (buffer.length - offset < 3) { complete = false; break }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      const blockSize = blockHeader >>> 3
      if (blockType === 3) { complete = false; break }
      const payloadBytes = blockType === 1 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) { complete = false; break }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (!complete) break
    if (checksum) {
      if (buffer.length - offset < 4) break
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return frames
}

function pushLines(text, events) {
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // 撕裂的末行按后端口径丢弃。
    }
  }
}

async function embeddedReadRawLog(file) {
  const { readFile: readBytes } = await import('node:fs/promises')
  const { zstdDecompressSync } = await import('node:zlib')
  const bytes = await readBytes(file)
  const events = []
  if (file.endsWith('.zstd')) {
    for (const frame of scanFrames(bytes)) {
      let text
      try {
        text = zstdDecompressSync(bytes.subarray(frame.start, frame.end)).toString('utf8')
      } catch {
        continue
      }
      pushLines(text, events)
    }
  } else {
    pushLines(bytes.toString('utf8'), events)
  }
  return events
}

function embeddedInheritedCutOf(events) {
  let cut = -1
  for (const event of events) {
    if (event && event.type === 'session/end-seed') {
      const seq = Number(event.seq)
      if (Number.isFinite(seq) && seq > cut) cut = seq
    }
  }
  return cut
}

await main()
