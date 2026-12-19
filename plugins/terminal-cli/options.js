/** Argument grammar for dsh-tui. Pure so help and flags are testable without a Host. */
import { readFileSync } from 'node:fs'

function installedVersion() {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

export const VERSION = installedVersion()

export const HELP = `dsh-tui — DeepSeek Harness 命令行模式 ${VERSION}

用法：
  dsh-tui [选项]                         打开交互终端；默认新建会话
  dsh-tui --resume [会话ID]              恢复会话；省略 ID 时打开选择器
  dsh-tui --fork <会话ID>                分叉会话并进入新会话
  dsh-tui --sessions                     列出桌面端和终端共用的会话
  dsh-tui exec [选项] <提示词|->
  dsh-tui exec resume <会话ID> <提示词|->

会话与模型：
  -C, --cd <目录>                        新会话工作目录
  --preset <ID>                          新会话使用的 DSH Agent 预设
  -m, --model <provider/model>           选择模型，写入共享会话并同步桌面端
  --reasoning-effort <级别>              推理强度
  --last                                 恢复/继续最近会话
  --takeover                             显式接管当前由桌面端占用的会话
  --approval <ask|never>                 使用 DSH 的审批策略
  --permission <预设>                    使用 DSH 官方权限预设
  --add-dir <目录>                       授予会话级额外可写目录，可重复
  --worktree                             在新会话中创建 DSH 工作树
  -i, --image <文件>                     给首条消息附加图片，可重复

自动化（exec）：
  --json                                 向 stdout 输出 JSONL 事件
  -o, --output-last-message <文件>       把最终回复另存为 UTF-8 文件
  --timeout <时长>                       限定从提交到回合结束的等待，如 30s、5m；默认不限制。
                                         超时退出 124，不取消已经提交的回合
  exec 的提示词省略或为 - 时从 stdin 读取。
  exec 默认不抢占桌面占用的会话；加 --takeover 才显式接管。

交互快捷键：Enter 发送；输入以反斜杠结尾可续行；Ctrl+C 取消运行中的回合，
空闲时清空草稿，空草稿退出；/quit 或 Ctrl+D 退出。

两端独占：在终端打开会话会立即禁用桌面端该会话；桌面端重新打开会禁用终端。
输入 /takeover 或在桌面点「在此继续」可显式接管。存在未决审批或提问时，
接管等待该决定完成，避免把审批转成自动允许。

配置说明：不读取独立的 TOML 或密钥文件。模型、账户、MCP、技能和
AGENTS.md 均来自正在运行的 DSH 桌面端。输入 /help 查看终端内命令。`

const VALUE_FLAGS = new Map([
  ['-C', 'cwd'], ['--cd', 'cwd'], ['--cwd', 'cwd'],
  ['--preset', 'preset'], ['-m', 'model'], ['--model', 'model'],
  ['--reasoning-effort', 'reasoningEffort'],
  ['-a', 'approval'], ['--approval', 'approval'], ['--ask-for-approval', 'approval'],
  ['--permission', 'permission'], ['--sandbox', 'permission'],
  ['-o', 'outputLast'], ['--output-last-message', 'outputLast'],
  ['--title', 'title'],
])

/** Parse a positive duration (`30s`, `5m`, `1h`, `500ms`; bare digits are seconds). */
export function parseDuration(value) {
  const match = /^([1-9]\d*)(ms|s|m|h)?$/iu.exec(String(value ?? '').trim())
  if (!match) return null
  const amount = Number(match[1])
  const unit = (match[2] ?? 's').toLowerCase()
  const factor = unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60000 : 3600000
  const ms = amount * factor
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null
}

export function parseArgs(argv) {
  const options = {
    command: 'tui', resume: null, resumeRequested: false, fork: null, forkRequested: false,
    last: false, sessions: false, cwd: '', preset: '', title: '', model: '', reasoningEffort: '',
    permission: '', approval: '', addDirs: [], images: [], worktree: false, takeover: false,
    json: false, outputLast: '', timeout: '', timeoutRequested: false, timeoutMs: 0, prompt: [], help: false, version: false, error: '',
  }
  const args = [...argv]
  if (args[0] === 'exec' || args[0] === 'e') {
    options.command = 'exec'
    args.shift()
    if (args[0] === 'resume') {
      args.shift()
      options.resumeRequested = true
      if (args[0] && !args[0].startsWith('-') && args.length > 1) options.resume = args.shift()
      else if (args[0] && !args[0].startsWith('-')) options.resume = args.shift()
    }
  } else if (args[0] === 'help') {
    options.help = true
    return options
  } else if (args[0] === 'version') {
    options.version = true
    return options
  } else if (args[0] === 'resume') {
    args.shift()
    options.resumeRequested = true
    if (args[0] && !args[0].startsWith('-')) options.resume = args.shift()
  } else if (args[0] === 'fork') {
    args.shift()
    options.forkRequested = true
    if (args[0] && !args[0].startsWith('-')) options.fork = args.shift()
  } else if (args[0] === 'sessions') {
    options.sessions = true
    args.shift()
  }

  while (args.length > 0) {
    const arg = args.shift()
    if (arg === '--') {
      options.prompt.push(...args.splice(0))
      break
    }
    if (arg === '-') { options.prompt.push(arg); continue }
    if (arg === '--help' || arg === '-h') { options.help = true; continue }
    if (arg === '--version' || arg === '-v' || arg === '-V') { options.version = true; continue }
    if (arg === '--resume') {
      options.resumeRequested = true
      if (args[0] && !args[0].startsWith('-')) options.resume = args.shift()
      continue
    }
    if (arg === '--fork') {
      options.forkRequested = true
      if (args[0] && !args[0].startsWith('-')) options.fork = args.shift()
      continue
    }
    if (arg === '--last') { options.last = true; continue }
    if (arg === '--sessions') { options.sessions = true; continue }
    if (arg === '--worktree') { options.worktree = true; continue }
    if (arg === '--takeover') { options.takeover = true; continue }
    if (arg === '--json') { options.json = true; continue }
    if (arg === '--timeout') {
      options.timeoutRequested = true
      const value = args.shift()
      if (value === undefined) { options.error = '--timeout 需要一个时长，例如 30s 或 5m。'; continue }
      options.timeout = value
      continue
    }
    if (arg.startsWith('--timeout=')) { options.timeoutRequested = true; options.timeout = arg.slice(10); continue }
    if (arg === '--full-auto' || arg === '--dangerously-bypass-approvals-and-sandbox' || arg === '--yolo') {
      options.error = `${arg} 在本插件中没有隐式权限含义；请选择 DSH 官方 --permission 预设。`
      continue
    }
    if (arg === '--add-dir' || arg === '--image' || arg === '-i') {
      const value = args.shift()
      if (!value) { options.error = `${arg} 需要一个路径。`; continue }
      if (arg === '--add-dir') options.addDirs.push(value)
      else options.images.push(value)
      continue
    }
    if (VALUE_FLAGS.has(arg)) {
      const key = VALUE_FLAGS.get(arg)
      const value = args.shift()
      if (value === undefined) { options.error = `${arg} 需要一个值。`; continue }
      options[key] = value
      continue
    }
    if (arg.startsWith('--model=')) { options.model = arg.slice(8); continue }
    if (arg.startsWith('--cd=')) { options.cwd = arg.slice(5); continue }
    if (arg.startsWith('--permission=')) { options.permission = arg.slice(13); continue }
    if (arg.startsWith('--approval=')) { options.approval = arg.slice(11); continue }
    if (arg.startsWith('--preset=')) { options.preset = arg.slice(9); continue }
    if (arg.startsWith('-')) {
      options.error = `未知选项：${arg}`
      continue
    }
    options.prompt.push(arg)
  }
  if (options.command !== 'exec' && options.prompt.length > 0 && !options.sessions) {
    options.initialPrompt = options.prompt.join(' ')
    options.prompt = []
  }
  if (options.json && options.command !== 'exec') options.error = '--json 只用于 dsh-tui exec。'
  if (options.last && options.resume) options.error = '--last 与 --resume <ID> 不能同时使用。'
  if (options.timeoutRequested) {
    if (options.command !== 'exec') options.error = '--timeout 只用于 dsh-tui exec。'
    else {
      const ms = parseDuration(options.timeout)
      if (ms === null) options.error = `--timeout 需要正整数，可带 ms/s/m/h 单位，例如 30s 或 5m；收到：${options.timeout}`
      else options.timeoutMs = ms
    }
  }
  return options
}

/** DSH model selections need both provider and model. Accept `provider/model`. */
export function parseModelChoice(value, models) {
  const raw = String(value ?? '').trim()
  if (raw === '') return null
  const slash = raw.indexOf('/')
  if (slash > 0 && slash < raw.length - 1) {
    return { provider: raw.slice(0, slash), model: raw.slice(slash + 1) }
  }
  const matches = models.filter(item => item.model === raw || item.name === raw)
  const unique = [...new Map(matches.map(item => [`${item.provider}\0${item.model}`, item])).values()]
  if (unique.length === 1) return { provider: unique[0].provider, model: unique[0].model }
  if (unique.length === 0) return { error: `模型目录中没有 ${raw}；请使用 provider/model。` }
  return { error: `${raw} 对应多个提供商，请使用：${unique.map(item => `${item.provider}/${item.model}`).join('、')}` }
}

export function mimeForPath(file) {
  const lower = String(file).toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  return ''
}
