/** Interactive client and shared runner for dsh-tui. */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { BridgeClient, endpointPath, newClientId, readEndpoint } from './cli-lib.js'
import { HELP, VERSION, mimeForPath, parseModelChoice } from './options.js'
import { createRequestTracker } from './exec-events.js'
import {
  clip, contentText, eventText, eventTime, formatTurnEnd, isUserEvent, modelList, optionList,
  renderTable, sanitizeTerminal, summarizeArgs,
} from './render.js'

const LOCAL_COMMANDS = new Set([
  'help', 'quit', 'exit', 'status', 'sessions', 'new', 'resume', 'fork', 'rename', 'model',
  'permissions', 'approvals', 'cancel', 'steer', 'takeover', 'diff', 'review', 'init',
  'clear', 'attach', 'config', 'skills', 'mcp', 'commands', 'compact',
])
const EXEC_TIMEOUT_EXIT_CODE = 124

function sleep(ms) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, ms))
}

async function readImages(paths) {
  const images = []
  for (const file of paths) {
    const full = resolvePath(file)
    const mediaType = mimeForPath(full)
    if (!mediaType) throw new Error(`不支持的图片格式：${file}（支持 PNG、JPEG、WebP、GIF）。`)
    if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`图片不存在：${file}`)
    const data = readFileSync(full)
    if (data.length > 10 * 1024 * 1024) throw new Error(`图片超过 10MB：${file}`)
    images.push({ name: full.split(/[\\/]/u).pop(), mediaType, data: data.toString('base64') })
  }
  return images
}

async function modelSelection(client, value) {
  let parsed
  if (value.includes('/')) parsed = parseModelChoice(value, [])
  else {
    const catalog = await client.catalog()
    parsed = parseModelChoice(value, modelList(catalog.models))
  }
  if (parsed?.error) throw new Error(parsed.error)
  return parsed
}

async function chooseFromList(rl, sessions, io) {
  if (sessions.length === 0) {
    io.stdout.write('没有可恢复的会话。\n')
    return null
  }
  io.stdout.write(`${renderTable(sessions.slice(0, 40).map((item, index) => ({ ...item, index: index + 1 })), [
    { title: '#', value: item => item ? String(item.index) : ' #', max: 3 },
    { title: '会话', value: item => item ? `${item.running ? '●' : '○'} ${item.title}` : '会话', max: 44 },
    { title: '占用', value: item => item ? ({ cli: '终端', ui: '桌面', null: '空闲' }[item.ownerKind] ?? item.ownerKind) : '占用', max: 6 },
    { title: 'ID', value: item => item ? item.sessionId : 'ID', max: 48 },
  ])}\n输入序号或完整会话 ID，直接回车取消：`)
  const answer = await new Promise(resolveAnswer => rl.question('', value => resolveAnswer(value)))
  const text = answer.trim()
  if (text === '') return null
  if (/^\d+$/u.test(text)) return sessions[Number(text) - 1]?.sessionId ?? null
  return sessions.find(item => item.sessionId === text)?.sessionId ?? text
}

/**
 * Interactive mode. The same readline instance owns the input line while
 * NDJSON watch/follow streams render above the prompt.
 */
export async function runTui(options, client, io = process) {
  const out = io.stdout
  const err = io.stderr
  const clientId = newClientId('cli')
  let rl = null
  let closed = false
  let session = null
  let lease = null
  let enabled = false
  let running = false
  let seenSeq = -1
  let followAbort = null
  let watchAbort = new AbortController()
  let followGeneration = 0
  let followReadyFor = ''
  let followReadyPromise = null
  let followReadyResolve = null
  let reconnectTimer = null
  let schemaTimer = null
  let previewText = ''
  let previewPrinted = 0
  let previewSeq = -1
  let toolNames = new Map()
  let toolArgs = new Map()
  let stagedImages = []
  let activeInteraction = null
  let interactionQueue = []
  let interactionAnswers = []
  let interactionIndex = 0
  let draftBusy = false
  let inputQueue = Promise.resolve()
  let continuation = ''
  let pendingInitial = null
  let snapshotReadyResolve
  const snapshotReady = new Promise(resolveReady => { snapshotReadyResolve = resolveReady })

  function writeRaw(text) {
    if (!closed) out.write(text)
  }

  function say(value = '') {
    const text = sanitizeTerminal(value)
    if (rl && out.isTTY) {
      try {
        out.write('\r\x1b[2K')
      } catch { /* non-ANSI output */ }
    }
    for (const line of text.split('\n')) writeRaw(`${line}\n`)
    if (rl && !closed) rl.prompt(true)
  }

  function errorText(error) {
    return typeof error?.message === 'string' && error.message !== '' ? error.message : String(error)
  }

  function setPrompt() {
    if (!rl || closed) return
    let label = '你> '
    if (activeInteraction) label = activeInteraction.kind === 'approval' ? '审批> ' : '回答> '
    else if (!enabled) label = '［已禁用］> '
    else if (running) label = '排队或 /cancel> '
    rl.setPrompt(label)
  }

  function prompt() {
    setPrompt()
    if (rl && !closed) rl.prompt(true)
  }

  function resetPreview() {
    previewText = ''
    previewPrinted = 0
    previewSeq = -1
    toolNames = new Map()
    toolArgs = new Map()
  }

  function appendPreview(text) {
    if (closed || typeof text !== 'string' || text === '') return
    previewText += sanitizeTerminal(text)
    const newline = previewText.lastIndexOf('\n')
    if (newline >= previewPrinted) {
      const segment = previewText.slice(previewPrinted, newline)
      previewPrinted = newline + 1
      if (segment.trim() !== '') say(segment.replace(/\s+$/u, ''))
    }
  }

  function finishPreview(committed) {
    if (closed) return resetPreview()
    const full = sanitizeTerminal(committed ?? '')
    if (previewText !== '' && full.trim() !== '') {
      if (full.startsWith(previewText)) {
        const rest = full.slice(previewPrinted)
        if (rest.trim() !== '') say(rest.replace(/\s+$/u, ''))
        else if (previewPrinted > 0) say('')
      } else if (previewText.trim() === full.trim()) {
        if (previewPrinted < previewText.length) say(previewText.slice(previewPrinted).replace(/\s+$/u, ''))
      } else {
        if (previewPrinted > 0) say('')
        say(full)
      }
    } else if (full.trim() !== '') {
      say(full)
    }
    resetPreview()
  }

  function ownerLabel(kind) {
    return kind === 'cli' ? '命令行终端' : kind === 'ui' ? '桌面端' : '无人占用'
  }

  function isMine(value) {
    return Boolean(value && value.ownerKind === 'cli' && value.ownerIds.includes(clientId))
  }

  function headerText() {
    if (!session) return ''
    const bits = [session.title || '未命名会话']
    if (session.cwd) bits.push(session.cwd)
    if (session.agentPreset) bits.push(`预设 ${session.agentPreset}`)
    return bits.join(' · ')
  }

  function printDisabledState(reason = '') {
    if (!lease) return
    const mineWaiting = lease.waiters?.some(item => item.kind === 'cli' && item.id === clientId)
    const lines = [`该会话正由${ownerLabel(lease.ownerKind)}使用，终端已禁用。`]
    if (mineWaiting) lines.push(lease.pending > 0
      ? '已排队接管；当前有未决审批或提问，处理完成后自动切换。'
      : '已排队，等待当前占用者释放。')
    else if (lease.ownerKind === 'ui') lines.push('在此输入不会发送。输入 /takeover 显式接管，或等待桌面端离开后自动恢复。')
    if (reason) lines.push(reason)
    say(lines.join('\n'))
  }

  function discardPendingInitial(reason) {
    if (!pendingInitial) return false
    pendingInitial = null
    writeRaw(`初始提示尚未发送；${reason}已丢弃。\n`)
    return true
  }

  async function flushPendingInitial() {
    if (!pendingInitial || closed || !enabled || !session) return
    if (session.sessionId !== pendingInitial.sessionId) return
    const pending = pendingInitial
    pendingInitial = null
    try {
      await sendPrompt(pending.text, 'queue', null, pending.sessionId)
    } catch (error) {
      say(`发送初始提示失败：${errorText(error)}`)
      prompt()
    }
  }

  function showNextInteraction() {
    if (activeInteraction || interactionQueue.length === 0 || closed) return
    if (!enabled) {
      interactionQueue = []
      return
    }
    activeInteraction = interactionQueue.shift()
    interactionAnswers = []
    interactionIndex = 0
    renderInteraction()
  }

  function renderInteraction() {
    const ix = activeInteraction
    if (!ix) return
    if (ix.kind === 'approval') {
      const args = ix.callId ? toolArgs.get(ix.callId) : ''
      const lines = [`【审批】${ix.toolName || '工具'}${args ? ` ${summarizeArgs(args, 220)}` : ''}`]
      if (ix.reason) lines.push(clip(ix.reason, 1200))
      const localized = ix.displayReason?.zh ?? ix.displayReason?.['zh-CN'] ?? ix.displayReason?.en
      if (localized) lines.push(clip(localized, 1200))
      lines.push('输入 y 允许一次，n 拒绝，c 取消（Ctrl+C 也取消）。输入其它内容不会批准。')
      say(lines.join('\n'))
    } else {
      const item = ix.questions?.[interactionIndex]
      if (!item) return submitAnswers()
      const lines = []
      if (item.header) lines.push(`【${item.header}】`)
      lines.push(`${interactionIndex + 1}/${ix.questions.length} ${item.question ?? ''}`)
      if (item.detail) lines.push(clip(item.detail, 4000))
      const options = Array.isArray(item.options) ? item.options : []
      options.forEach((option, index) => {
        lines.push(`  ${index + 1}. ${option.label}${option.description ? ` — ${option.description}` : ''}`)
      })
      if (item.multiSelect) lines.push('可输入多个序号（逗号分隔），或 `自定义文字`；直接回车跳过。')
      else if (options.length > 0) lines.push('输入序号，或直接输入自定义回答；直接回车跳过。')
      else lines.push('直接输入回答；直接回车跳过。')
      lines.push('输入 !cancel 取消整个提问。')
      say(lines.join('\n'))
    }
    prompt()
  }

  function stripRecommended(label) {
    return String(label).replace(/\s*[（(]Recommended[）)]\s*$/iu, '').trim()
  }

  function submitAnswers() {
    const ix = activeInteraction
    if (!ix) return
    const answers = interactionAnswers.splice(0)
    activeInteraction = null
    setPrompt()
    void client.answer(ix.id, clientId, { answers }).then(() => {
      if (!closed) prompt()
    }).catch(error => {
      say(`提交回答失败：${errorText(error)}`)
      prompt()
    })
  }

  async function handleInteractionLine(line) {
    const ix = activeInteraction
    const text = line.trim()
    if (!ix) return
    if (text === '!cancel') {
      activeInteraction = null
      interactionQueue = []
      try { await client.answer(ix.id, clientId, { decision: 'cancelled', cancel: true }) } catch (error) { say(`取消失败：${errorText(error)}`) }
      say('已取消该审批/提问。')
      prompt()
      return
    }
    if (ix.kind === 'approval') {
      const decision = /^y(es)?$/iu.test(text) ? 'allowed-once' : /^n(o)?$/iu.test(text) ? 'rejected' : /^c(ancel)?$/iu.test(text) ? 'cancelled' : null
      if (!decision) { say('请输入 y、n 或 c；其它输入不会被当作批准。'); prompt(); return }
      activeInteraction = null
      try {
        await client.answer(ix.id, clientId, { decision })
        say(decision === 'allowed-once' ? '已允许一次。' : decision === 'rejected' ? '已拒绝。' : '已取消。')
      } catch (error) { say(`提交审批失败：${errorText(error)}`) }
      showNextInteraction()
      prompt()
      return
    }
    const question = ix.questions[interactionIndex]
    const options = Array.isArray(question?.options) ? question.options : []
    let selected = []
    let custom
    if (text !== '') {
      if (text.startsWith('`') || options.length === 0) {
        custom = text.startsWith('`') ? text.slice(1).trim() : text
      } else if (/^\d+(?:\s*[,，]\s*\d+)*$/u.test(text)) {
        const indexes = text.split(/[,，]/u).map(value => Number(value.trim()))
        if (indexes.some(index => index < 1 || index > options.length) || (!question.multiSelect && indexes.length > 1)) {
          say(question.multiSelect ? '请输入有效序号，多个用逗号分隔。' : '本题为单选，请输入一个序号。')
          prompt()
          return
        }
        selected = indexes.map(index => stripRecommended(options[index - 1].label))
      } else if (question.multiSelect && /[+＋]/u.test(text)) {
        const [numbers, ...rest] = text.split(/[+＋]/u)
        const indexes = numbers.split(/[,，]/u).filter(Boolean).map(value => Number(value.trim()))
        if (indexes.some(index => index < 1 || index > options.length)) { say('请输入有效序号，再以 + 自定义文字 补充。'); prompt(); return }
        selected = indexes.map(index => stripRecommended(options[index - 1].label))
        custom = rest.join('+').trim() || undefined
      } else {
        custom = text
      }
    }
    interactionAnswers.push({ id: question.id, selected, ...(custom ? { custom } : {}) })
    interactionIndex += 1
    if (interactionIndex >= ix.questions.length) submitAnswers()
    else { renderInteraction(); prompt() }
  }

  function applyLease(next, reason = '') {
    const previousSessionId = session?.sessionId
    lease = next
    const mine = isMine(next)
    const wasEnabled = enabled
    enabled = mine
    if (!mine) {
      if (previousSessionId && followAbort) {
        followAbort.abort()
        followAbort = null
      }
      if (interactionQueue.length > 0 || activeInteraction) {
        interactionQueue = []
        activeInteraction = null
        say('控制权已转移，未提交的审批/提问提示已撤回；没有产生任何授权。')
      }
      if (wasEnabled || reason === 'open') printDisabledState(reason === 'pending-barrier' ? '' : '')
    } else {
      if (!wasEnabled) {
        say('终端已获得会话控制权；桌面端该会话已实时禁用。')
        if (session?.sessionId && (!followAbort || previousSessionId)) startFollow(session.sessionId)
        void flushPendingInitial()
      }
    }
    setPrompt()
  }

  function onWatchEvent(event) {
    if (!event || typeof event !== 'object') return
    if (event.type === 'snapshot') {
      snapshotReadyResolve?.()
      snapshotReadyResolve = null
      const record = event.leases?.find(item => item.sessionId === session?.sessionId)
      if (record ? isMine(record) : enabled) {
        lease = record ?? lease
        enabled = isMine(record)
      }
      return
    }
    if (event.type === 'lease') {
      const next = event.lease
      if (!session || next.sessionId === session.sessionId) {
        const before = lease
        lease = next
        const nowEnabled = isMine(next)
        const wasEnabled = enabled
        enabled = nowEnabled
        if (!nowEnabled) {
          if (followAbort) { followAbort.abort(); followAbort = null }
          if (interactionQueue.length > 0 || activeInteraction) {
            interactionQueue = []
            activeInteraction = null
            say('控制权已转移，未提交的审批/提问提示已撤回；没有产生任何授权。')
          }
          if (wasEnabled || !before) printDisabledState(event.reason === 'pending-barrier' ? '' : '')
        } else if (!wasEnabled) {
          say('终端已获得会话控制权；桌面端该会话已实时禁用。')
          if (session?.sessionId) startFollow(session.sessionId)
          void flushPendingInitial()
        }
        setPrompt()
      }
      return
    }
    if (event.type === 'interaction' && enabled) {
      interactionQueue.push(event.interaction)
      showNextInteraction()
      return
    }
    if (event.type === 'transport-error') {
      say('与 DSH 的连接中断，正在重连…')
    }
  }

  function renderEvent(event, fromSnapshot = false) {
    if (!event || typeof event !== 'object') return
    if (typeof event.seq === 'number') {
      if (event.seq <= seenSeq) return
      seenSeq = event.seq
    }
    if (event.type === 'turn/start') {
      running = true
      setPrompt()
      return
    }
    if (event.type === 'user/message') {
      if (fromSnapshot || isUserEvent(event)) {
        const text = eventText(event).trim()
        if (text !== '') say(`你> ${text}`)
      }
      return
    }
    if (event.type === 'assistant/message') {
      const text = eventText(event)
      if (fromSnapshot) {
        if (text.trim() !== '') say(`助理> ${text}`)
      } else finishPreview(text)
      return
    }
    if (event.type === 'tool/call') {
      const name = String(event.data?.name ?? 'tool')
      const id = event.data?.callId
      toolNames.set(id, name)
      toolArgs.set(id, String(event.data?.arguments ?? ''))
      if (!fromSnapshot) say(`工具 ${name}：${summarizeArgs(event.data?.arguments, 180)}`)
      return
    }
    if (event.type === 'tool/result') {
      if (fromSnapshot) return
      const id = event.data?.message?.toolCallId ?? event.data?.message?.source?.callId
      const name = toolNames.get(id) ?? '工具'
      const failed = Boolean(event.data?.error || event.data?.message?.isError)
      const text = contentText(event.data?.message?.content)
      const reason = event.data?.error?.code ?? event.data?.error?.reason
      say(`${failed ? '✗' : '✓'} ${name}${failed && reason ? `（${reason}）` : ''}${text ? `：${clip(text, 180)}` : ''}`)
      return
    }
    if (event.type === 'turn/end') {
      running = false
      resetPreview()
      if (!fromSnapshot) say(formatTurnEnd(event))
      setPrompt()
    }
  }

  function startFollow(sessionId) {
    if (!sessionId || !enabled || closed) return
    if (followAbort) followAbort.abort()
    const controller = new AbortController()
    followAbort = controller
    const generation = ++followGeneration
    followReadyFor = ''
    followReadyPromise = new Promise(resolveReady => { followReadyResolve = resolveReady })
    const run = async () => {
      try {
        await client.follow(sessionId, clientId, {
          signal: controller.signal,
          onFrame(frame) {
            if (controller.signal.aborted || generation !== followGeneration) return
            if (!frame || typeof frame !== 'object') return
            if (frame.type === 'snapshot') {
              const records = Array.isArray(frame.records) ? frame.records : []
              let active = false
              for (const record of records) {
                const event = record?.type === 'event' ? record.event : record
                if (event?.type === 'turn/start') active = true
                else if (event?.type === 'turn/end') active = false
                if (event?.seq > seenSeq && ['user/message', 'assistant/message'].includes(event.type)) renderEvent(event, true)
                if (typeof event?.seq === 'number' && event.seq > seenSeq) seenSeq = event.seq
              }
              running = active
              followReadyFor = sessionId
              followReadyResolve?.()
              followReadyResolve = null
              setPrompt()
              return
            }
            if (frame.type === 'event') return renderEvent(frame.event)
            if (frame.type === 'assistant-stream') {
              const inner = frame.frame
              if (!inner) return
              if (inner.type === 'start') {
                if (previewSeq !== -1 && previewSeq !== inner.attemptId) resetPreview()
                previewSeq = inner.attemptId
                return
              }
              if (inner.type === 'chunk') {
                if (inner.chunk?.type === 'text-delta') appendPreview(inner.chunk.text)
                else if (inner.chunk?.type === 'reasoning-delta' && previewText === '') {
                  // Reasoning is deliberately not echoed as answer text.
                }
                return
              }
              if (inner.type === 'end' && inner.outcome?.kind === 'abandoned') resetPreview()
              return
            }
            if (frame.type === 'error') { say(`会话流错误：${frame.message ?? ''}`) }
          },
          onClose() {
            if (controller.signal.aborted || closed || generation !== followGeneration) return
            if (enabled) {
              say('会话事件流已断开，正在重连…')
              clearTimeout(reconnectTimer)
              reconnectTimer = setTimeout(() => { if (enabled && !closed && generation === followGeneration) startFollow(sessionId) }, 1000)
            }
          },
        })
      } catch (error) {
        if (!controller.signal.aborted && !closed && enabled) {
          say(`无法打开会话事件流：${errorText(error)}`)
          clearTimeout(reconnectTimer)
          reconnectTimer = setTimeout(() => { if (enabled && !closed) startFollow(sessionId) }, 1500)
        }
      }
    }
    void run()
  }

  function switchTo(result, previousSessionId = null) {
    if (pendingInitial && pendingInitial.sessionId !== result.session.sessionId) {
      discardPendingInitial('切换会话时')
    }
    session = result.session
    lease = result.lease
    enabled = isMine(result.lease)
    running = false
    seenSeq = -1
    resetPreview()
    if (previousSessionId && previousSessionId !== session.sessionId) {
      seenSeq = -1
    }
    if (enabled) {
      say(`\n${headerText()}\n会话 ${session.sessionId} · 终端独占，桌面端已禁用该会话。输入 /help 查看命令。`)
      startFollow(session.sessionId)
      void flushPendingInitial()
    } else {
      printDisabledState()
    }
    prompt()
  }

  async function openBody(sessionId = '', extras = {}) {
    // Interactive opens explicitly request takeover to keep the original
    // terminal behavior; the Host requires an explicit boolean.
    const body = { clientId, takeover: true, ...extras }
    if (sessionId) body.sessionId = sessionId
    else {
      body.cwd = options.cwd ? resolvePath(options.cwd) : process.cwd()
      if (options.preset) body.preset = options.preset
      if (options.title) body.title = options.title
      if (options.worktree) body.worktree = true
    }
    if (options.addDirs?.length) body.addDirs = options.addDirs
    if (options.approval) body.approval = options.approval
    if (options.permission) body.permission = options.permission
    return body
  }

  async function openSession(sessionId = '', extras = {}) {
    const beforeId = session?.sessionId ?? null
    const body = await openBody(sessionId, extras)
    if (options.model && !extras.model) body.model = await modelSelection(client, options.model)
    if (options.reasoningEffort && !extras.model) {
      if (!body.model) throw new Error('--reasoning-effort 需要同时指定 --model。')
      body.model.reasoningEffort = options.reasoningEffort
    }
    const result = await client.open(body)
    if (result.granted) {
      switchTo(result, beforeId)
      if (beforeId && beforeId !== result.session.sessionId) {
        await release(beforeId)
      }
    } else {
      if (pendingInitial && pendingInitial.sessionId !== result.session.sessionId) {
        discardPendingInitial('切换会话时')
      }
      session ||= result.session
      lease = result.lease
      enabled = false
      if (session.sessionId !== result.session.sessionId) say(`尚未取得 ${result.session.sessionId} 的控制权。`)
      printDisabledState()
      prompt()
    }
    return result
  }

  async function release(sessionId = session?.sessionId) {
    if (!sessionId) return
    try {
      await client.request(`/v1/sessions/${encodeURIComponent(sessionId)}/release`, { method: 'POST', body: { clientId } })
    } catch { /* the host also releases on disconnect */ }
  }

  async function sendPrompt(text, mode = 'queue', images = null, expectedSessionId = null) {
    if (!session || !enabled) { say('终端已禁用，消息没有发送。'); prompt(); return }
    if (text.trim() === '' && !(images?.length)) return
    const payload = images?.length ? images : stagedImages
    try {
      if (followReadyFor !== session.sessionId && followReadyPromise) {
        await Promise.race([followReadyPromise, sleep(2000)])
      }
      if (!session || !enabled || closed || (expectedSessionId && session.sessionId !== expectedSessionId)) {
        if (expectedSessionId) say('初始提示尚未发送；会话已切换或控制权已转移，已丢弃。')
        prompt()
        return
      }
      await client.prompt(session.sessionId, clientId, text, { mode, images: payload })
      if (payload === stagedImages && stagedImages.length) stagedImages = []
      running = true
      setPrompt()
    } catch (error) {
      say(`发送失败：${errorText(error)}`)
      prompt()
    }
  }

  async function runNativeSlash(line) {
    try {
      const result = await client.action(session.sessionId, 'command', clientId, { line })
      const output = result.execution?.result
      if (output) {
        if (output.kind === 'error') say(`命令失败：${output.text ?? ''}`)
        else if (typeof output.text === 'string' && output.text.trim() !== '') say(output.text)
      }
      prompt()
    } catch (error) {
      if (error.code === 'unknown-command' || error.code === 'bad-command') say(`未知命令：/${line.split(/\s/u)[0].slice(1)}。输入 /help 查看终端命令。`)
      else say(`命令失败：${errorText(error)}`)
      prompt()
    }
  }

  async function printSessions() {
    try {
      const listed = await client.sessions()
      const rows = listed.sessions.slice(0, 50)
      say(rows.length === 0 ? '暂无会话。' : renderTable(rows, [
        { title: '●', value: item => item.running ? '●' : '○', max: 2 },
        { title: '占用', value: item => ({ cli: '终端', ui: '桌面', null: '空闲' }[item.ownerKind] ?? '空闲'), max: 6 },
        { title: '标题', value: item => item.title, max: 40 },
        { title: '会话 ID', value: item => item.sessionId, max: 48 },
      ], 150))
    } catch (error) { say(`读取会话列表失败：${errorText(error)}`) }
    prompt()
  }

  async function runLocal(command, arg, rest) {
    if (command === 'quit' || command === 'exit') { close(); return }
    if (command === 'help') {
      say([
        '会话：/status /sessions /new [目录] /resume <ID> /fork [标题] /rename <标题> /takeover',
        '模型与权限：/model [provider/model [推理强度]] /permissions [预设] /approvals [ask|never]',
        '输入：/attach <图片|clear> 暂存图片，下一条消息附带；/steer <文字> 插队；/cancel 取消当前回合',
        '工作流：/review [要求] /init /diff；其它以 / 开头的 DSH 原生命令（如 /plan、/compact）交回 DSH。',
        '/config /skills /mcp /commands /clear /quit。Enter 发送；行尾反斜杠续行。',
      ].join('\n'))
      prompt(); return
    }
    if (command === 'status') {
      if (!session) { say('尚未打开会话。'); prompt(); return }
      say([
        `会话：${session.title || '未命名会话'} (${session.sessionId})`,
        `工作目录：${session.cwd || '未记录'}`,
        `预设：${session.agentPreset || '默认'}`,
        `回合：${running ? '运行中' : '空闲'}`,
        `控制权：${lease?.ownerKind ? ownerLabel(lease.ownerKind) : '空闲'}${enabled ? '（本终端）' : '（终端已禁用）'}`,
        `已显示事件序号：${seenSeq}`,
      ].join('\n'))
      prompt(); return
    }
    if (command === 'sessions') { await printSessions(); return }
    if (!enabled) {
      if (command === 'resume' && arg) {
        if (session?.sessionId === arg) { await takeover(); return }
        const listed = await client.sessions()
        if (!listed.sessions.some(item => item.sessionId === arg)) { say('没有找到该会话。'); prompt(); return }
        const result = await client.open({ ...(await openBody(arg)), sessionId: arg })
        if (result.granted) {
          const old = session?.sessionId
          switchTo(result, old)
          if (old && old !== arg) await release(old)
        } else {
          if (pendingInitial && pendingInitial.sessionId !== result.session.sessionId) {
            discardPendingInitial('切换会话时')
          }
          lease = result.lease
          printDisabledState()
          prompt()
        }
        return
      }
      if (command === 'takeover') { await takeover(); return }
      say('终端已禁用；只允许 /status、/sessions、/resume <ID>、/takeover、/quit。'); prompt(); return
    }
    if (command === 'new') {
      await openSession('', { ...(arg ? { cwd: resolvePath(arg) } : {}), cwd: arg ? resolvePath(arg) : process.cwd() })
      return
    }
    if (command === 'resume') {
      if (!arg) { say('请使用 /sessions 查看会话，再用 /resume <ID>。'); prompt(); return }
      if (arg === session.sessionId) { say('已经打开该会话。'); prompt(); return }
      const result = await client.open({ ...(await openBody(arg)), sessionId: arg })
      if (result.granted) {
        const old = session.sessionId
        switchTo(result, old)
        await release(old)
      } else { lease = result.lease; printDisabledState(); prompt() }
      return
    }
    if (command === 'takeover') { await takeover(); return }
    if (command === 'fork') {
      try {
        const created = await client.action(session.sessionId, 'fork', clientId, {})
        const childId = created.sessionId
        const opened = await client.open({ ...(await openBody(childId)), sessionId: childId })
        if (opened.granted) {
          const old = session.sessionId
          if (arg) { try { await client.action(childId, 'rename', clientId, { title: arg }) } catch { /* title optional */ } }
          switchTo(opened, old)
          await release(old)
          say(`已分叉为 ${childId}。`)
        } else { lease = opened.lease; printDisabledState(); prompt() }
      } catch (error) { say(`分叉失败：${errorText(error)}`); prompt() }
      return
    }
    if (command === 'rename') {
      if (!arg) { say('用法：/rename <新标题>'); prompt(); return }
      try { await client.action(session.sessionId, 'rename', clientId, { title: arg }); session.title = arg; say('已重命名；桌面端显示同一标题。') } catch (error) { say(`重命名失败：${errorText(error)}`) }
      prompt(); return
    }
    if (command === 'model') {
      try {
        const catalog = await client.catalog()
        const models = modelList(catalog.models)
        if (!arg) {
          say(models.length === 0 ? '没有读取到模型目录。' : models.slice(0, 60).map(item => `${item.provider}/${item.model}${item.reasoningEfforts?.length ? `  [${item.reasoningEfforts.join('|')}]` : ''}`).join('\n'))
        } else {
          const parts = arg.split(/\s+/u)
          const selection = await modelSelection(client, parts[0])
          if (parts[1]) selection.reasoningEffort = parts[1]
          await client.action(session.sessionId, 'model', clientId, selection)
          say(`已选择 ${selection.provider}/${selection.model}${selection.reasoningEffort ? `（${selection.reasoningEffort}）` : ''}；与桌面端同一会话设置。`)
        }
      } catch (error) { say(`切换模型失败：${errorText(error)}`) }
      prompt(); return
    }
    if (command === 'permissions') {
      try {
        const catalog = await client.catalog()
        const choices = optionList(catalog.permissions)
        if (!arg) say(choices.length ? choices.map(item => `${item.id}${item.name && item.name !== item.id ? ` (${item.name})` : ''}${item.description ? ` — ${item.description}` : ''}`).join('\n') : '当前 DSH 未提供可列出的权限预设。')
        else {
          const result = await client.action(session.sessionId, 'permissions', clientId, { name: arg })
          say(`权限预设已请求：${arg}。${(result.warnings ?? []).join(' ')}`)
        }
      } catch (error) { say(`权限切换失败：${errorText(error)}`) }
      prompt(); return
    }
    if (command === 'approvals') {
      if (!arg) { say('当前可用 DSH 审批策略：ask（请求时询问）、never（拒绝需要审批的操作）。用法：/approvals ask|never'); prompt(); return }
      if (!['ask', 'never'].includes(arg)) { say('审批策略只能是 ask 或 never。'); prompt(); return }
      try { const result = await client.action(session.sessionId, 'approval', clientId, { policy: arg }); say(`审批策略已设置为 ${arg}。${(result.warnings ?? []).join(' ')}`) } catch (error) { say(`切换失败：${errorText(error)}`) }
      prompt(); return
    }
    if (command === 'cancel') {
      try { await client.action(session.sessionId, 'cancel', clientId); say('已请求取消当前回合。') } catch (error) { say(`取消失败：${errorText(error)}`) }
      prompt(); return
    }
    if (command === 'steer') {
      if (!arg) { say('用法：/steer <文字>'); prompt(); return }
      await sendPrompt(arg, 'steer'); return
    }
    if (command === 'attach') {
      try {
        if (!arg || arg === 'clear') { stagedImages = []; say('已清除待发送图片。') }
        else { stagedImages = await readImages([arg]); say(`已附加 ${stagedImages.length} 张图片，下一条消息发送。`) }
      } catch (error) { say(errorText(error)) }
      prompt(); return
    }
    if (command === 'diff') {
      if (!session.cwd || !existsSync(session.cwd)) { say('会话没有可用的工作目录。'); prompt(); return }
      const result = spawnSync('git', ['--no-pager', 'diff', '--no-color', '--stat', 'HEAD'], { cwd: session.cwd, encoding: 'utf8', windowsHide: true })
      if (result.error || result.status !== 0) {
        const plain = spawnSync('git', ['--no-pager', 'diff', '--no-color', '--stat'], { cwd: session.cwd, encoding: 'utf8', windowsHide: true })
        if (plain.error || plain.status !== 0) say(`无法读取 git diff：${clip(result.stderr || plain.stderr || result.error?.message || '未知错误', 500)}`)
        else say(clip(plain.stdout, 12000) || '工作区没有未提交改动。')
      } else {
        const full = spawnSync('git', ['--no-pager', 'diff', '--no-color', 'HEAD'], { cwd: session.cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024 })
        say(clip(full.stdout, 50000) || '工作区没有未提交改动。')
      }
      prompt(); return
    }
    if (command === 'review') {
      await sendPrompt(`请审查当前工作区的未提交改动，优先寻找可复现的缺陷、回归和风险；不要修改文件。${arg ? `\n补充要求：${arg}` : ''}\n用 DSH 现有工具检查实际 diff 和相关代码，并按严重程度报告位置与依据。`)
      return
    }
    if (command === 'init') {
      await sendPrompt('请分析这个项目并创建或更新根目录的 AGENTS.md：记录构建、测试、代码风格和目录约定，只写实际可验证的内容。若已有 AGENTS.md，先阅读并合并，不删除有效规则。按照当前会话的权限执行。')
      return
    }
    if (command === 'clear') {
      if (out.isTTY) out.write('\x1b[2J\x1b[H')
      say('已清除终端显示；共享会话历史不受影响。')
      prompt(); return
    }
    if (command === 'config') {
      say([`工作目录：${session.cwd || '未记录'}`, `Agent 预设：${session.agentPreset || '默认'}`,
        `终端占用：${ownerLabel(lease?.ownerKind)}`, '模型、推理、权限、MCP、技能和 AGENTS.md 均由 DSH Host 配置。',
        '桌面端更改普通设置按 DSH 规则生效；/model、/permissions、/approvals 写入同一个会话状态，不一比一复制 Codex config.toml。'].join('\n'))
      prompt(); return
    }
    if (command === 'skills') {
      try { const data = await client.catalog(); const skills = data.skills ?? []; say(skills.length ? skills.map(item => `${item.id} — ${clip(item.description, 100)}`).join('\n') : '当前 Host 未列出技能。') } catch (error) { say(errorText(error)) }
      prompt(); return
    }
    if (command === 'commands') {
      say('本地命令见 /help。DSH 原生斜杠命令会直接执行，例如 /plan、/compact；输入未知命令会由 Host 明确返回。')
      prompt(); return
    }
    if (command === 'compact') { await runNativeSlash('/compact'); return }
    if (command === 'mcp') {
      try {
        const showMcp = result => {
          if (result.available === false) { say('当前 DSH profile 未启用 Connectors 配置。'); return }
          if (result.message) say(result.message)
          const servers = result.servers ?? []
          say(servers.length ? servers.map(item => `${item.state === 'on' ? '●' : '○'} ${item.name} (${item.id})${item.state === 'failed' ? ` 失败: ${clip(item.error, 120)}` : ''}`).join('\n') : '没有自定义 MCP 服务器。')
        }
        if (arg === '') {
          showMcp(await client.request(`/v1/sessions/${encodeURIComponent(session.sessionId)}/mcp?clientId=${encodeURIComponent(clientId)}`))
        } else {
          const [action, ...words] = arg.split(/\s+/u)
          if (['enable', 'disable', 'remove'].includes(action)) {
            if (!words[0]) throw new Error(`用法：/mcp ${action} <服务器 ID>`)
            showMcp(await client.action(session.sessionId, 'mcp', clientId, { action, id: words[0] }))
          } else if (action === 'add') {
            const rest = arg.slice(action.length).trim()
            const match = /^(\S+)\s+([\s\S]+)$/u.exec(rest)
            if (!match) throw new Error('用法：/mcp add <名称> <http(s) URL>，或 /mcp add <名称> -- <命令> [参数...]')
            const name = match[1]
            const target = match[2].trim()
            let body
            if (/^https?:\/\//iu.test(target)) body = { action: 'add', name, transport: 'streamable-http', url: target }
            else if (target.startsWith('-- ')) {
              const [executable, ...args] = target.slice(3).trim().split(/\s+/u)
              if (!executable) throw new Error('stdio MCP 需要命令。')
              body = { action: 'add', name, transport: 'stdio', command: executable, args }
            } else throw new Error('stdio MCP 请写成 /mcp add <名称> -- <命令> [参数...]；URL 服务器直接写 http(s) 地址。')
            showMcp(await client.action(session.sessionId, 'mcp', clientId, body))
          } else throw new Error('用法：/mcp [enable|disable|remove <ID> | add <名称> <URL 或 -- 命令>]')
        }
      } catch (error) { say(`MCP 操作失败：${errorText(error)}`) }
      prompt(); return
    }
    say(`未知本地命令：/${command}`)
    prompt()
  }

  async function takeover() {
    if (!session) return
    try {
      const result = await client.open({ ...(await openBody(session.sessionId)), sessionId: session.sessionId })
      lease = result.lease
      enabled = isMine(result.lease)
      if (enabled) { say('终端已接管该会话。'); startFollow(session.sessionId); void flushPendingInitial() }
      else printDisabledState()
    } catch (error) { say(`接管失败：${errorText(error)}`) }
    prompt()
  }

  async function handleLine(raw) {
    if (closed) return
    let line = raw
    if (activeInteraction) { await handleInteractionLine(line); return }
    if (continuation !== '') { line = `${continuation}\n${line}`; continuation = '' }
    if (line.endsWith('\\')) { continuation = line.slice(0, -1); prompt(); return }
    const text = line.trim()
    if (text === '') { prompt(); return }
    if (/^[!！]cancel$/u.test(text)) {
      if (enabled) { try { await client.action(session.sessionId, 'cancel', clientId); say('已请求取消当前回合。') } catch (error) { say(errorText(error)) } }
      prompt(); return
    }
    if (text.startsWith('/')) {
      const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/u.exec(text)
      const command = match[1].toLowerCase()
      const arg = (match[2] ?? '').trim()
      if (LOCAL_COMMANDS.has(command)) { await runLocal(command, arg, text); return }
      if (!enabled) { say('终端已禁用，不能执行改变会话的命令。'); prompt(); return }
      await runNativeSlash(text)
      return
    }
    if (!enabled) { say('终端已禁用。输入 /takeover 接管，或查看 /sessions。'); prompt(); return }
    await sendPrompt(text)
  }

  function close() {
    if (closed) return
    discardPendingInitial('退出时')
    closed = true
    clearTimeout(reconnectTimer)
    if (followAbort) followAbort.abort()
    watchAbort.abort()
    try { rl?.close() } catch { /* ignore */ }
  }

  rl = createInterface({ input: io.stdin, output: out, terminal: Boolean(io.stdin.isTTY && out.isTTY), prompt: '你> ' })
  rl.on('SIGINT', () => {
    if (closed) return
    if (activeInteraction) { void handleInteractionLine('!cancel'); return }
    if (running && enabled) {
      void client.action(session.sessionId, 'cancel', clientId).then(() => say('已请求取消当前回合。')).catch(error => say(errorText(error)))
      return
    }
    if (rl.line && rl.line.length > 0) {
      rl.write(null, { ctrl: true, name: 'u' })
      say('已清空草稿。')
      return
    }
    close()
  })
  rl.on('close', () => {
    if (!closed) {
      discardPendingInitial('退出时')
      closed = true
      clearTimeout(reconnectTimer)
      followAbort?.abort()
      watchAbort.abort()
    }
  })
  rl.on('line', line => {
    if (closed) return
    inputQueue = inputQueue.then(() => handleLine(line)).catch(error => { say(`输入处理失败：${errorText(error)}`); prompt() })
  })

  try {
    if (options.images?.length) {
      try { stagedImages = await readImages(options.images) } catch (error) {
        err.write(`dsh-tui: ${errorText(error)}\n`)
        close()
        return
      }
    }
    const watchPromise = client.watch(clientId, {
      signal: watchAbort.signal,
      onEvent: onWatchEvent,
      onClose: () => { if (!closed) say('与 DSH 的命令行连接已关闭。当前终端已失去占用；请重新启动 dsh-tui。') },
    }).catch(error => { if (!closed) say(`无法监听 DSH：${errorText(error)}`) })
    await Promise.race([snapshotReady, sleep(3000)])
    if (closed) return
    const listed = await client.sessions()
    let sourceId = options.resume || null
    if (options.last && !sourceId) sourceId = listed.sessions[0]?.sessionId ?? null
    if (options.resumeRequested && !sourceId && !options.forkRequested) {
      const chosen = await chooseFromList(rl, listed.sessions, io)
      if (!chosen) { close(); return }
      sourceId = chosen
    }
    if (options.forkRequested) {
      let origin = options.fork || sourceId
      if (!origin) origin = await chooseFromList(rl, listed.sessions, io)
      if (!origin) { close(); return }
      const opened = await client.open({ ...(await openBody(origin)), sessionId: origin })
      if (!opened.granted) { session = opened.session; lease = opened.lease; enabled = false; printDisabledState(); prompt() }
      else {
        session = opened.session; lease = opened.lease; enabled = true
        const created = await client.action(origin, 'fork', clientId, {})
        const childId = created.sessionId
        const child = await client.open({ ...(await openBody(childId)), sessionId: childId })
        if (child.granted) { switchTo(child, origin); await release(origin); say(`已分叉为 ${childId}。`) }
        else { switchTo(opened, null); say('新分叉暂时无法由终端占用。') }
      }
    } else if (sourceId) {
      await openSession(sourceId)
    } else {
      await openSession('')
    }
    if (options.initialPrompt && session) {
      pendingInitial = { text: options.initialPrompt, sessionId: session.sessionId }
      await flushPendingInitial()
    }
    if (!closed) prompt()
    await watchPromise
  } finally {
    if (!closed) close()
  }
}

/** List visible Sessions without opening a terminal lease. */
export async function runSessions(client, io = process) {
  const listed = await client.sessions()
  const rows = listed.sessions
  if (rows.length === 0) { io.stdout.write('暂无会话。\n'); return }
  io.stdout.write(`${renderTable(rows, [
    { title: '运行', value: row => row.running ? '●' : '○', max: 4 },
    { title: '占用', value: row => ({ cli: '终端', ui: '桌面', null: '空闲' }[row.ownerKind] ?? '空闲'), max: 6 },
    { title: '标题', value: row => row.title, max: 36 },
    { title: 'ID', value: row => row.sessionId, max: 46 },
    { title: '工作目录', value: row => row.cwd, max: 46 },
  ], 180)}\n`)
}

/** Machine-readable one-shot mode. No human is present, so approvals fail closed. */
export async function runExec(options, client, io = process) {
  let clientId = null
  let sessionId = options.resume || null
  let aborted = false
  let lostControl = false
  let exitCode = 0
  let finalText = ''
  let settledCode = null
  let doneResolve
  const done = new Promise(resolveDone => { doneResolve = resolveDone })
  const settle = code => {
    if (settledCode !== null) return
    settledCode = code
    doneResolve(code)
  }
  let promptText = options.prompt.join(' ')
  if (promptText === '' || promptText === '-') promptText = readFileSync(0, 'utf8')
  if (promptText.trim() === '') throw new Error('exec 需要提示词，或通过 stdin 传入非空内容。')
  const images = await readImages(options.images ?? [])
  const watchAbort = new AbortController()
  const json = Boolean(options.json)
  const emitJson = event => { if (json && !lostControl) io.stdout.write(`${JSON.stringify(event)}\n`) }
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 0
  let timeoutTimer = null
  let timedOut = false
  let tracker = null
  const reportTimeout = () => {
    if (settledCode !== null) return
    timedOut = true
    const phase = tracker?.bound ? '请求所在回合仍在运行中' : '请求仍在排队，尚未进入回合'
    const message = `等待超时：${phase}。未取消目标回合。`
    io.stderr.write(`dsh-tui: ${message}\n`)
    emitJson({ type: 'error', code: 'timeout', message })
    settle(EXEC_TIMEOUT_EXIT_CODE)
  }
  try {
    clientId = newClientId('exec')
    const snapshotReady = new Promise(resolveReady => {
      void client.watch(clientId, {
        signal: watchAbort.signal,
        onEvent(event) {
          if (event.type === 'snapshot') { resolveReady(); return }
          if (event.type === 'lease' && sessionId && event.lease.sessionId === sessionId) {
            const holder = event.lease
            const mine = holder.ownerKind === 'cli' && holder.ownerIds.includes(clientId)
            if (!mine && settledCode === null) {
              lostControl = true
              io.stderr.write('dsh-tui: 会话控制权已转给桌面端，exec 停止发送并退出。\n')
              settle(4)
            }
            return
          }
          if (event.type === 'interaction' && event.interaction) {
            const ix = event.interaction
            // A one-shot process is not a human answerer. Deny/cancel explicitly.
            const response = ix.kind === 'approval'
              ? { decision: 'rejected' }
              : { decision: 'cancelled', cancel: true }
            void client.answer(ix.id, clientId, response).catch(() => {})
            io.stderr.write(`dsh-tui: 无人值守，已拒绝 ${ix.kind === 'approval' ? `工具审批 ${ix.toolName ?? ''}` : '用户提问'}。\n`)
          }
        },
        onClose() {
          if (!aborted && !lostControl && !timedOut && settledCode === null) settle(1)
        },
      }).catch(error => {
        io.stderr.write(`dsh-tui: ${error?.message ?? error}\n`)
        resolveReady()
        settle(1)
      })
    })
    await Promise.race([snapshotReady, sleep(3000)])
    if (lostControl) return 4
    if (settledCode !== null) return settledCode
    const listed = await client.sessions()
    if (options.last && !sessionId) sessionId = listed.sessions[0]?.sessionId ?? null
    if (options.resumeRequested && !sessionId && !options.last) throw new Error('exec resume 需要会话 ID，或使用 --last。')
    const body = { clientId }
    if (sessionId) {
      body.sessionId = sessionId
    } else {
      body.cwd = options.cwd ? resolvePath(options.cwd) : process.cwd()
      if (options.preset) body.preset = options.preset
      if (options.title) body.title = options.title
      if (options.worktree) body.worktree = true
    }
    if (options.addDirs.length) body.addDirs = options.addDirs
    if (options.approval) body.approval = options.approval
    if (options.permission) body.permission = options.permission
    if (options.model) {
      const selection = await modelSelection(client, options.model)
      if (options.reasoningEffort) selection.reasoningEffort = options.reasoningEffort
      body.model = selection
    } else if (options.reasoningEffort) throw new Error('--reasoning-effort 需要同时指定 --model。')
    body.takeover = options.takeover === true
    const opened = await client.open(body)
    if (!opened.granted) {
      const pending = opened.blockedByPending || opened.lease?.blockedByPending ? '有未决审批或提问' : `${opened.lease.ownerKind === 'ui' ? '桌面端' : '另一个终端'}正在使用`
      io.stderr.write(`dsh-tui: 无法打开会话：${pending}。可加 --takeover 显式接管。\n`)
      return 4
    }
    if (settledCode !== null) return settledCode
    sessionId = opened.session.sessionId
    if (opened.warnings?.length) for (const warning of opened.warnings) io.stderr.write(`dsh-tui: ${warning}\n`)
    const requestId = newClientId('exec')
    tracker = createRequestTracker(requestId)
    let seenSeq = -1
    let finishedTurn = false
    let followReadyResolve
    const followReady = new Promise(resolveReady => { followReadyResolve = resolveReady })
    const followAbort = new AbortController()
    emitJson({ type: 'session', sessionId, title: opened.session.title, cwd: opened.session.cwd })
    const ingest = event => {
      if (!event || typeof event.seq !== 'number' || event.seq <= seenSeq) return
      seenSeq = event.seq
      const update = tracker.observe(event)
      if (update?.type === 'failed') {
        io.stderr.write(`dsh-tui: ${update.message}\n`)
        emitJson({ type: 'error', code: update.code, message: update.message, seq: event.seq })
        settle(1)
        return
      }
      if (update?.type === 'bound') {
        emitJson({ type: 'turn_start', turn: update.turn, seq: update.turnStartSeq ?? event.seq })
        return
      }
      if (update?.type === 'completed') {
        finishedTurn = true
        exitCode = update.kind === 'completed' ? 0 : 1
        emitJson({ type: 'turn_end', kind: update.kind, reason: update.reason, seq: event.seq, turn: update.turn })
        emitJson({ type: 'final', text: finalText, reason: update.reason, sessionId })
        settle(exitCode)
        return
      }
      // Until the request is admitted into its own turn (and after that,
      // outside it), another queued turn's events and text are not ours.
      if (tracker.ownTurn === null || event.data?.turn !== tracker.ownTurn) return
      if (event.type === 'assistant/message') {
        const text = eventText(event)
        if (text.trim() !== '') {
          finalText = text
          if (!json) io.stdout.write(`${text}${text.endsWith('\n') ? '' : '\n'}`)
          emitJson({ type: 'message', text, seq: event.seq, turn: event.data?.turn, step: event.data?.step })
        }
        return
      }
      if (event.type === 'tool/call') {
        emitJson({ type: 'tool_call', name: event.data?.name, callId: event.data?.callId, arguments: event.data?.arguments, seq: event.seq })
        if (!json) io.stderr.write(`工具 ${event.data?.name ?? ''}…\n`)
        return
      }
      if (event.type === 'tool/result') {
        const text = contentText(event.data?.message?.content)
        emitJson({ type: 'tool_result', callId: event.data?.message?.callSource?.callId ?? event.data?.message?.toolCallId, error: event.data?.error, text, seq: event.seq })
      }
    }
    const followDone = client.follow(sessionId, clientId, {
      signal: followAbort.signal,
      onFrame(frame) {
        if (!frame || lostControl || settledCode !== null) return
        if (frame.type === 'snapshot') {
          const records = Array.isArray(frame.records) ? frame.records : []
          for (const record of records) {
            const event = record?.type === 'event' ? record.event : record
            ingest(event)
          }
          if (Number.isInteger(frame.cursor) && frame.cursor > seenSeq) seenSeq = frame.cursor
          followReadyResolve?.()
          return
        }
        if (frame.type === 'error') {
          emitJson({ type: 'error', code: frame.code, message: frame.message })
          // The Host closes a follower when ownership moves away. Give the
          // watch channel a moment to deliver the authoritative lease event
          // so a pre-emption is reported as exit 4, not as a transport error.
          setTimeout(() => { if (!lostControl && !finishedTurn && !aborted && !timedOut) settle(1) }, 250)
          return
        }
        if (frame.type !== 'event') return
        ingest(frame.event)
      },
      onClose() {
        setTimeout(() => { if (!finishedTurn && !lostControl && !aborted && !timedOut) settle(1) }, 250)
      },
    }).catch(error => {
      if (!lostControl) io.stderr.write(`dsh-tui: ${error?.message ?? error}\n`)
      settle(1)
    })
    await Promise.race([followReady, sleep(3000)])
    if (lostControl) {
      followAbort.abort()
      await Promise.race([followDone, sleep(500)])
      return 4
    }
    if (settledCode !== null) return settledCode
    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(reportTimeout, timeoutMs)
      timeoutTimer.unref?.()
    }
    const sending = Promise.resolve()
      .then(() => client.prompt(sessionId, clientId, promptText, { requestId, images }))
      .then(() => null, error => error ?? new Error('prompt send failed'))
    const sendResult = await Promise.race([sending, done.then(() => 'stopped')])
    if (sendResult === 'stopped') {
      followAbort.abort()
      await Promise.race([followDone, sleep(500)])
      return settledCode ?? 1
    }
    if (sendResult !== null) {
      io.stderr.write(`dsh-tui: ${sendResult?.message ?? sendResult}\n`)
      followAbort.abort()
      return 1
    }
    const code = await done
    aborted = true
    followAbort.abort()
    await Promise.race([followDone, sleep(500)])
    if (options.outputLast && finalText !== '' && !lostControl && !timedOut) writeFileSync(resolvePath(options.outputLast), finalText, 'utf8')
    return lostControl ? 4 : code ?? exitCode
  } finally {
    aborted = true
    if (timeoutTimer) clearTimeout(timeoutTimer)
    if (clientId) watchAbort.abort()
  }
}

export async function runCli(argv, io = process, deps = {}) {
  const { parseArgs } = await import('./options.js')
  const options = parseArgs(argv)
  if (options.help) { io.stdout.write(`${HELP}\n`); return 0 }
  if (options.version) { io.stdout.write(`dsh-tui ${VERSION}\n`); return 0 }
  if (options.error) { io.stderr.write(`dsh-tui: ${options.error}\n运行 dsh-tui --help 查看用法。\n`); return 2 }
  let endpoint
  try {
    endpoint = deps.endpoint ?? readEndpoint()
  } catch {
    io.stderr.write(`找不到 DSH 命令行端点（${endpointPath()}）。请先启动 DSH 桌面端，并确认插件包中的「命令行模式」已启用。\n`)
    return 2
  }
  const client = deps.client ?? new BridgeClient(endpoint)
  try {
    if (options.command === 'exec') return await runExec(options, client, io)
    if (options.sessions) { await runSessions(client, io); return 0 }
    await runTui(options, client, io)
    return 0
  } catch (error) {
    io.stderr.write(`dsh-tui: ${error?.message ?? String(error)}\n`)
    return 1
  }
}
