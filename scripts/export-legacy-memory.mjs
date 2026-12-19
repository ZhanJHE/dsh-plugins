#!/usr/bin/env node
/**
 * Offline rollback helper for agent-memory 0.8.0 -> 0.7.x.
 *
 * Reads the authoritative `$DSH_HOME/ck-plugin-suite/memory.json`, validates
 * it, and writes the same entries as a legacy ck-memory managed block in
 * `$DSH_HOME/AGENTS.md`. An existing block is replaced in place; content
 * outside the block, CRLF and file permissions are preserved byte-for-byte.
 *
 * Run with DSH stopped (offline rollback): the script never edits memory.json.
 * A corrupt/missing memory.json or a malformed legacy block aborts without
 * touching AGENTS.md.
 *
 * Usage:
 *   node scripts/export-legacy-memory.mjs [--dsh-home <dir>] [--memory <file>] [--agents <file>]
 */
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertUnchanged, fileFingerprint, withStoreLock } from '../shared/file-store.js'
import {
  atomicWriteBuffer,
  legacyAgentsFilePath,
  memoryFilePath,
  validateMemoryRecord,
} from '../plugins/agent-memory/store.js'
import {
  LegacyBlockError,
  buildManagedBlock,
  detectLineEnding,
  parseManagedBlock,
  replaceOrAppendManagedBlock,
} from '../plugins/agent-memory/legacy.js'

const USAGE = [
  '用法：node scripts/export-legacy-memory.mjs [选项]',
  '',
  '把 memory.json 中的长期记忆导出为 AGENTS.md 里 0.7.x 可读的 ck-memory 受管块，',
  '供离线回滚使用。请先退出 DSH。块外内容逐字节保留；不修改 memory.json。',
  '',
  '选项：',
  '  --dsh-home <dir>   解析 DSH 用户目录（默认 DSH_HOME 环境变量或 ~/.dsh）',
  '  --memory <file>    指定 memory.json（默认 <dsh-home>/ck-plugin-suite/memory.json）',
  '  --agents <file>    指定 AGENTS.md（默认 <dsh-home>/AGENTS.md）',
  '  -h, --help         显示本说明',
].join('\n')

export function parseArgs(argv) {
  const parsed = {}
  for (let index = 0; index < argv.length; index += 1) {
    let arg = argv[index]
    let inline
    const equal = arg.indexOf('=')
    if (arg.startsWith('--') && equal !== -1) {
      inline = arg.slice(equal + 1)
      arg = arg.slice(0, equal)
    }
    if (arg === '--help' || arg === '-h') {
      parsed.help = true
      continue
    }
    if (!['--dsh-home', '--home', '--memory', '--agents'].includes(arg)) {
      throw new Error(`未知参数：${arg}`)
    }
    const value = inline ?? argv[++index]
    if (typeof value !== 'string' || value.trim() === '' || value.startsWith('--')) {
      throw new Error(`缺少参数值：${arg}`)
    }
    if (arg === '--dsh-home' || arg === '--home') parsed.home = resolve(value)
    if (arg === '--memory') parsed.memory = resolve(value)
    if (arg === '--agents') parsed.agents = resolve(value)
  }
  return parsed
}

/**
 * Programmatic form used by tests. Reads memory.json while holding its store
 * lock; never writes memory.json or the backup.
 * @param {{dshHome?: string, memoryFile?: string, agentsFile?: string}} [options]
 */
export async function exportLegacyMemory(options = {}) {
  const home = options.dshHome !== undefined && options.dshHome !== ''
    ? resolve(options.dshHome)
    : (process.env.DSH_HOME && process.env.DSH_HOME.trim() !== ''
      ? resolve(process.env.DSH_HOME)
      : join(homedir(), '.dsh'))
  const memoryFile = options.memoryFile !== undefined ? resolve(options.memoryFile) : memoryFilePath(home)
  const agentsFile = options.agentsFile !== undefined ? resolve(options.agentsFile) : legacyAgentsFilePath(home)

  return withStoreLock(memoryFile, async () => {
    let memoryText
    try {
      memoryText = await readFile(memoryFile, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`记忆文件不存在：${memoryFile}`)
      throw new Error(`无法读取记忆文件：${memoryFile}`)
    }
    let value
    try {
      value = JSON.parse(memoryText)
    } catch {
      throw new Error(`记忆文件无法解析（invalid-json）：${memoryFile}`)
    }
    const checked = validateMemoryRecord(value)
    if (!checked.ok) {
      throw new Error(`记忆文件无法解析（${checked.reason}）：${checked.message}`)
    }
    const record = checked.record

    let expected = null
    try { expected = await fileFingerprint(agentsFile) } catch { throw new Error(`无法读取 ${agentsFile}`) }
    let raw = Buffer.alloc(0)
    let mode = 0o600
    let info = null
    try {
      const result = await Promise.all([readFile(agentsFile), stat(agentsFile)])
      raw = result[0]
      info = result[1]
      mode = info.mode & 0o777 || 0o600
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error(`无法读取 ${agentsFile}`)
    }
    if (expected === null) {
      if (info !== null) throw new Error(`${agentsFile} 在读取期间发生变化，未写入；请重试。`)
    } else if (info === null || expected.sha256 !== createHash('sha256').update(raw).digest('hex')) {
      throw new Error(`${agentsFile} 在读取期间发生变化，未写入；请重试。`)
    }

    let parsed
    try {
      parsed = parseManagedBlock(raw)
    } catch (error) {
      if (error instanceof LegacyBlockError) {
        throw new Error(`${agentsFile} 的 ck-memory 受管块损坏（${error.reason}）：${error.message}未做任何写入。`)
      }
      throw error
    }

    const eol = detectLineEnding(raw)
    const block = buildManagedBlock(record.entries, eol)
    const next = replaceOrAppendManagedBlock(raw, block)
    const changed = !next.equals(raw)
    if (changed) {
      try {
        await assertUnchanged(agentsFile, expected)
      } catch {
        throw new Error(`${agentsFile} 在写入前发生变化，未写入；请重试。`)
      }
      await atomicWriteBuffer(agentsFile, next, { mode })
    }
    return {
      memoryFile,
      agentsFile,
      entries: record.entries.length,
      exportedEntries: record.entries.length,
      replaced: parsed.present,
      changed,
    }
  }, { staleMs: 30_000, retries: 12, minTimeoutMs: 20, maxTimeoutMs: 250 })
}

function isMain() {
  if (typeof process.argv[1] !== 'string' || process.argv[1] === '') return false
  return resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase()
}

if (isMain()) {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`导出失败：${error?.message ?? error}`)
    console.error(USAGE)
    process.exitCode = 2
  }
  if (options?.help === true) {
    console.log(USAGE)
  } else if (options !== undefined && process.exitCode === undefined) {
    try {
      const result = await exportLegacyMemory({
        dshHome: options.home,
        memoryFile: options.memory,
        agentsFile: options.agents,
      })
      console.log(`已从 ${result.memoryFile} 导出 ${result.entries} 条长期记忆到 ${result.agentsFile}。`)
      process.exitCode = 0
    } catch (error) {
      console.error(`导出失败：${error?.publicMessage ?? error?.message ?? error}`)
      process.exitCode = 1
    }
  }
}
