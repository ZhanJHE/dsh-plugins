/**
 * Token 持久化 parity 门禁。
 *
 * 默认（无参数）运行真实宿主 fixture 验证：在 os.tmpdir() 的临时 DSH_HOME 启动
 * DSH Web Host + probe bundle，用原始版本公开的 sessionData 接口创建确定性
 * Session（普通成功、失败重试 assistant/attempt、fork 继承、仅 cacheWrite），
 * 再用真实 sessionPersistence.open(id,'read') 读回。旧 rawlog 解码器读取同一
 * scratch 的物理日志；旧统计、新冷读统计与手写独立 oracle 逐桶比较。
 *
 * 手动历史对照（只在显式提供隔离复制的 --home 时可用）：
 *   node test/parity.mjs --home <isolated-dsh-home> --ids id1,id2
 *   node test/parity.mjs --home <isolated-dsh-home> --ids-file ./ids.txt
 *   node test/parity.mjs --home <isolated-dsh-home> --all --limit 5
 *
 * 手动模式的新读路径需要运行中的 DSH 提供 persistence 服务，可从两种桥接取到：
 *   1. globalThis.__DSH_TOKEN_USAGE_PERSISTENCE__（对象需有 open(id,'read')）；
 *   2. 环境变量 DSH_TOKEN_USAGE_PERSISTENCE_MODULE 指向一个模块，模块导出
 *      createPersistence / getPersistence / sessionPersistence / default 之一；
 * 未提供桥接时明确报告 UNVERIFIED。默认门禁模式不会读取 DSH_HOME 或真实用户日志。
 *
 * rawlog.js 删除后，脚本用文件末尾内嵌的同版解码器；折叠口径直接 import
 * ../scan.js，避免与插件实现漂移。
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { foldEvents, splitBucket } from '../scan.js'
import { EXPECTED_STATS, EXPECTED_SUMMARY, FIXTURES } from './parity-fixtures.mjs'
import { collectRealHostParity } from './parity-host.mjs'

const LEGACY_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'rawlog.js')

function parseArgs(argv) {
  const result = { ids: [], idsFile: null, all: false, limit: 0, home: null, fixture: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--ids') result.ids = String(argv[++index] || '').split(/[\s,]+/u).filter(Boolean)
    else if (arg === '--ids-file') result.idsFile = argv[++index]
    else if (arg === '--all') result.all = true
    else if (arg === '--limit') result.limit = Number(argv[++index]) || 0
    else if (arg === '--home') result.home = argv[++index]
    else if (arg === '--fixture') result.fixture = true
    else if (arg === '--help' || arg === '-h') result.help = true
  }
  return result
}

async function resolveIds(args, sessionRoot) {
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
      projects = await readdir(sessionRoot, { withFileTypes: true })
    } catch {
      return [...new Set(ids)]
    }
    for (const project of projects) {
      if (!project.isDirectory()) continue
      let entries = []
      try {
        entries = await readdir(join(sessionRoot, project.name), { withFileTypes: true })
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

async function findLog(sessionRoot, id) {
  let projects = []
  try {
    projects = await readdir(sessionRoot, { withFileTypes: true })
  } catch {
    return undefined
  }
  const pattern = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/u
  let best
  for (const project of projects) {
    if (!project.isDirectory()) continue
    const dir = join(sessionRoot, project.name, id)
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
  const byBucket = new Map()
  let requests = 0
  for (const [bucket, sums] of folded.days) {
    const parts = splitBucket(bucket)
    const pairKey = `${parts.endpoint}\t${parts.model}`
    const bucketKey = `${parts.day}\t${parts.endpoint}\t${parts.model}`
    for (const [map, key] of [[byPair, pairKey], [byBucket, bucketKey]]) {
      let row = map.get(key)
      if (!row) {
        row = { m: 0, h: 0, o: 0, cw: 0, n: 0 }
        map.set(key, row)
      }
      row.m += sums.m
      row.h += sums.h
      row.o += sums.o
      row.cw += sums.cw
      row.n += sums.n
    }
    requests += sums.n
  }
  return {
    byPair,
    byBucket,
    requests,
    assistantMessages: folded.assistantMessages,
    withoutUsage: folded.noUsageMessages,
    unattributedAttempts: folded.unattributedAttempts || 0,
  }
}

function expectedStatsOf(id) {
  const expected = EXPECTED_STATS[id]
  if (!expected) throw new Error(`missing independent oracle for fixture ${id}`)
  const byPair = new Map()
  const byBucket = new Map()
  for (const row of expected.buckets) {
    const sums = { m: row.m, h: row.h, o: row.o, cw: row.cw, n: row.n }
    const pairKey = `${row.endpoint}\t${row.model}`
    const bucketKey = `${row.day}\t${row.endpoint}\t${row.model}`
    byBucket.set(bucketKey, { ...sums })
    let pair = byPair.get(pairKey)
    if (!pair) {
      pair = { m: 0, h: 0, o: 0, cw: 0, n: 0 }
      byPair.set(pairKey, pair)
    }
    for (const field of ['m', 'h', 'o', 'cw', 'n']) pair[field] += sums[field]
  }
  return {
    byPair,
    byBucket,
    requests: expected.requests,
    assistantMessages: expected.assistantMessages,
    withoutUsage: expected.withoutUsage,
    unattributedAttempts: expected.unattributedAttempts,
  }
}

function tokensOf(stats) {
  let tokens = 0
  for (const sums of stats.byBucket.values()) tokens += sums.m + sums.h + sums.o + sums.cw
  return tokens
}

function diffOf(oldStats, newStats, oldName = 'old', newName = 'new') {
  const diffs = []
  for (const field of ['requests', 'assistantMessages', 'withoutUsage', 'unattributedAttempts']) {
    if (oldStats[field] !== newStats[field]) diffs.push(`${field}: ${oldName}=${oldStats[field]} ${newName}=${newStats[field]}`)
  }
  const keys = new Set([...oldStats.byPair.keys(), ...newStats.byPair.keys()])
  for (const key of [...keys].sort()) {
    const left = oldStats.byPair.get(key) || { m: 0, h: 0, o: 0, cw: 0, n: 0 }
    const right = newStats.byPair.get(key) || { m: 0, h: 0, o: 0, cw: 0, n: 0 }
    for (const field of ['m', 'h', 'o', 'cw', 'n']) {
      if (left[field] !== right[field]) diffs.push(`pair[${key}] ${field}: ${oldName}=${left[field]} ${newName}=${right[field]}`)
    }
  }
  const bucketKeys = new Set([...oldStats.byBucket.keys(), ...newStats.byBucket.keys()])
  for (const key of [...bucketKeys].sort()) {
    const left = oldStats.byBucket.get(key) || { m: 0, h: 0, o: 0, cw: 0, n: 0 }
    const right = newStats.byBucket.get(key) || { m: 0, h: 0, o: 0, cw: 0, n: 0 }
    for (const field of ['m', 'h', 'o', 'cw', 'n']) {
      if (left[field] !== right[field]) diffs.push(`day[${key}] ${field}: ${oldName}=${left[field]} ${newName}=${right[field]}`)
    }
  }
  return diffs
}

function isWithin(root, file) {
  const rel = relative(resolve(root), resolve(file))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function decoderLabel(legacy) {
  return legacy.embedded ? '内嵌同版实现（rawlog.js 已删除）' : 'plugins/token-usage/rawlog.js'
}

/**
 * 发布门禁：真实 DSH Host、真实 sessionPersistence 读句柄、scratch 物理日志三路
 * 对照手写 oracle。所有失败（包括拿不到 Host 或 probe）都返回非零；不允许 PARTIAL
 * 或 UNVERIFIED 当通过。
 */
async function runFixtureParity() {
  let legacy
  try {
    legacy = await legacyReader()
  } catch (error) {
    console.log(`STATUS: FAIL — 旧 rawlog 解码器不可用：${error?.code || 'error'}`)
    process.exitCode = 1
    return
  }
  console.log(`验证模式：真实 DSH Web Host 隔离 fixture；旧解码器来源：${decoderLabel(legacy)}`)
  let collectedRaw
  const host = await collectRealHostParity({
    beforeCleanup: async ({ probe, scratch }) => {
      const raw = {}
      for (const fixture of FIXTURES) {
        const id = fixture.id
        const reading = probe.readings?.[id]
        if (!reading) throw new Error(`probe 结果缺少 fixture ${id}`)
        const physicalPath = reading.physicalPath
        if (typeof physicalPath !== 'string' || physicalPath === '') {
          throw new Error(`fixture ${id} 没有物理日志路径，无法运行旧解码器对照`)
        }
        if (!isWithin(scratch.root, physicalPath)) {
          throw new Error(`fixture ${id} 的物理日志不在 scratch DSH_HOME 内，拒绝读取`)
        }
        const rawEvents = await legacy.readRawLog(physicalPath)
        raw[id] = { events: rawEvents, physicalPath, rawCut: legacy.inheritedCutOf(rawEvents) }
      }
      collectedRaw = raw
      return raw
    },
  })
  if (!host.ok) {
    console.log(`STATUS: FAIL — 真实 DSH Host parity 未验证：${host.message}`)
    if (host.stage) console.log(`  stage=${host.stage}`)
    if (host.diagnostics?.stderrTail) console.log(`  host stderr: ${host.diagnostics.stderrTail}`)
    if (host.error?.stack) console.log(host.error.stack)
    process.exitCode = 1
    return
  }
  const probe = host.probe
  const rawByFixture = collectedRaw ?? host.collected
  console.log(`真实宿主：DSH ${probe.host?.dshVersion ?? 'unknown'} / Node ${probe.host?.node ?? 'unknown'} / Electron ${probe.host?.electron ?? 'unknown'}；scratch 临时目录已在 finally 清理`)
  let compared = 0
  let mismatched = 0
  let unverified = 0
  let totalTokens = 0
  let totalRequests = 0
  for (const fixture of FIXTURES) {
    const id = fixture.id
    try {
      const reading = probe.readings?.[id]
      const raw = rawByFixture?.[id]
      if (!reading || !raw) {
        console.log(`UNVERIFIED ${id} — 缺少读回结果或 scratch 物理日志证据`)
        unverified += 1
        continue
      }
      const rawEvents = raw.events
      const rawHeaderRows = rawEvents.filter(event => event?.type === 'session')
      const rawEventRows = rawEvents.filter(event => event?.type !== 'session')
      const rawCut = legacy.inheritedCutOf(rawEvents)
      const newCut = Number(reading.inheritedEventCount) || 0
      const oldStats = summarize(rawEvents, rawCut >= 0 ? rawCut + 1 : 0)
      const newStats = summarize(reading.events, newCut)
      const expected = expectedStatsOf(id)
      const diffs = []
      if (reading.access !== 'read') diffs.push(`open access: expected=read actual=${String(reading.access)}`)
      if (reading.listed !== true) diffs.push('sessionPersistence.list() 未包含该 fixture')
      if (reading.eventCount !== reading.events.length) diffs.push(`probe eventCount mismatch: ${reading.eventCount} != ${reading.events.length}`)
      if (rawHeaderRows.length !== 1) diffs.push(`scratch rawlog header rows: expected=1 rawlog-old=${rawHeaderRows.length}`)
      if (rawEventRows.length !== reading.events.length) diffs.push(`row count: rawlog-old=${rawEventRows.length} persistence-new=${reading.events.length}`)
      if (newCut !== (rawCut >= 0 ? rawCut : 0)) diffs.push(`inherited cut: rawlog-marker=${rawCut} persistence-new=${newCut}`)
      if (rawCut >= 0 && reading.events[rawCut]?.type !== 'session/end-seed') diffs.push(`inherited cut ${rawCut} 不指向 session/end-seed`)
      if (!isDeepStrictEqual(rawEventRows, reading.events)) diffs.push('事件行内容: rawlog-old != persistence-new')
      if (reading.kind === 'fork-child') {
        if (reading.creation?.isSeeded !== true) diffs.push('fork 子会话 header.isSeeded 不是 true')
        if (reading.creation?.startSeq !== reading.creation?.seedLength) diffs.push(`fork seed length 异常: ${String(reading.creation?.seedLength)}`)
        if (reading.header?.isSeeded !== true) diffs.push('fork 子会话读回 header.isSeeded 不是 true')
      }
      diffs.push(...diffOf(expected, oldStats, 'expected', 'rawlog-old'))
      diffs.push(...diffOf(expected, newStats, 'expected', 'persistence-new'))
      diffs.push(...diffOf(oldStats, newStats, 'rawlog-old', 'persistence-new'))
      totalTokens += tokensOf(newStats)
      totalRequests += newStats.requests
      compared += 1
      if (diffs.length === 0) {
        console.log(`MATCH ${id} — rawlog-old == persistence-new == independent-oracle; requests=${newStats.requests} tokens=${tokensOf(newStats)} pairs=${newStats.byPair.size} days=${newStats.byBucket.size} assistantMessages=${newStats.assistantMessages} withoutUsage=${newStats.withoutUsage} unattributedAttempts=${newStats.unattributedAttempts} rawMarker=${rawCut} newInherited=${newCut}`)
      } else {
        console.log(`DIFF ${id} — ${fixture.title}`)
        for (const diff of diffs) console.log(`  ${diff}`)
        mismatched += 1
      }
    } catch (error) {
      console.log(`UNVERIFIED ${id} — ${error?.code || error?.name || 'error'}: ${error?.message ?? ''}`)
      unverified += 1
    }
  }
  if (totalTokens !== EXPECTED_SUMMARY.tokens || totalRequests !== EXPECTED_SUMMARY.requests) {
    console.log(`DIFF total — expected requests=${EXPECTED_SUMMARY.requests} tokens=${EXPECTED_SUMMARY.tokens}; persistence-new requests=${totalRequests} tokens=${totalTokens}`)
    mismatched += 1
  }
  const status = mismatched > 0 || unverified > 0 ? 'FAIL' : 'PASS'
  console.log(`STATUS: ${status} — real-host compared=${compared} mismatched=${mismatched} unverified=${unverified} requests=${totalRequests} tokens=${totalTokens}`)
  process.exitCode = status === 'PASS' ? 0 : 1
}

async function runManualComparison(args) {
  if (!args.home) {
    console.log('STATUS: FAIL — 手动历史对照必须显式提供 --home <隔离复制的 DSH_HOME>；默认入口只运行 os.tmpdir 中的真实 Host fixture 验证，不读取真实用户日志。')
    process.exitCode = 1
    return
  }
  const sessionRoot = join(resolve(args.home), 'sessions')
  const ids = await resolveIds(args, sessionRoot)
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
    console.log(`旧解码器来源：${decoderLabel(legacy)}`)
    process.exitCode = 2
    return
  }

  console.log(`旧解码器来源：${decoderLabel(legacy)}`)
  let compared = 0
  let mismatched = 0
  let unverified = 0
  for (const id of ids) {
    const file = await findLog(sessionRoot, id)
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

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('用法：node plugins/token-usage/test/parity.mjs [--fixture]  # 真实 Host 隔离 fixture（默认）')
    console.log('手动历史对照：node plugins/token-usage/test/parity.mjs --home <隔离复制的 DSH_HOME> --ids <id...> | --ids-file <file> | --all [--limit N]')
    return
  }
  const fixtureMode = args.fixture || (!args.ids.length && !args.idsFile && !args.all)
  if (fixtureMode) await runFixtureParity()
  else await runManualComparison(args)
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
