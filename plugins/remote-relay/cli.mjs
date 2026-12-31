#!/usr/bin/env node
/**
 * Line-oriented chat client for the remote-relay DSH plugin.
 *
 * Run this inside a UU远程 terminal session on the machine running DSH. It
 * reads a short-lived loopback endpoint descriptor, talks only to 127.0.0.1,
 * and never needs shell-learning commands: ordinary input is sent to the
 * dedicated relay Agent. Completion notices arrive on the same terminal.
 *
 * The CLI keeps the event-feed epoch and the last cursor it actually printed.
 * Reconnecting (token rotation, plugin hot reload, DSH restart) hands both to
 * the new host; a changed epoch or an expired cursor replays retained events
 * and reports any lost id range instead of silently jumping to the new tail.
 */
import process from 'node:process'
import { createInterface } from 'node:readline'
import { endpointPath, readEndpoint, getStatus, getUpdates, sendMessage } from './cli-lib.js'
import { clipTerminalText, sanitizeTerminal } from '../../shared/terminal-text.js'

const HELP = [
  '直接输入内容并回车，会发给 DSH 的「远程中转助理」。',
  '可用命令：/help 帮助，/status 查看连接，/exit 退出。',
  '手机/平板可以直接使用 UU远程终端的输入框或语音输入。',
].join('\n')

function errorText(error) {
  return typeof error?.message === 'string' && error.message.trim() !== '' ? error.message : '未知错误'
}

async function main() {
  const args = new Set(process.argv.slice(2))
  if (args.has('--help') || args.has('-h')) {
    process.stdout.write(`${HELP}\n端点文件：${endpointPath()}\n`)
    return
  }

  let endpoint
  try {
    endpoint = readEndpoint()
  } catch (error) {
    throw new Error(`未找到可用的 DSH 远程中转端点（${endpointPath()}）。请确认 DSH 正在运行，并在插件包选项里启用「远程中转」。`, { cause: error })
  }
  if (args.has('--status')) {
    let statusState
    try {
      statusState = await getStatus(endpoint)
    } catch (error) {
      throw new Error(`连接 DSH 远程中转失败：${errorText(error)}。请确认该功能已启用且 DSH 正在运行。`, { cause: error })
    }
    process.stdout.write(`已连接：中转会话 ${statusState.relaySessionId}（事件纪元 ${statusState.epoch || '未知'}，尾光标 ${statusState.cursor}）\n`)
    return
  }

  let epoch = ''
  let cursor = 0
  let state = { relaySessionId: null, epoch: '', cursor: 0 }
  let closing = false
  let polling = false
  let disconnected = false
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdout.isTTY),
    prompt: '你> ',
  })

  const line = text => {
    process.stdout.write(`\n${clipTerminalText(text)}\n`)
    if (!closing) rl.prompt(true)
  }
  const markDisconnected = () => {
    if (!disconnected) {
      disconnected = true
      line('与 DSH 的连接已断开，正在重试…')
    }
  }
  const printUpdate = event => {
    if (!event || typeof event !== 'object') return
    if (event.kind === 'assistant' && typeof event.text === 'string' && event.text.trim() !== '') {
      line(`助理> ${sanitizeTerminal(event.text).trim()}`)
    } else if (event.kind === 'completion') {
      const title = typeof event.title === 'string' && event.title !== '' ? event.title : event.sessionId
      const status = event.status === 'completed'
        ? '完成'
        : event.status === 'cancelled'
          ? `取消（${event.reason || 'canceled'}）`
          : `结束（${event.reason || event.status || 'unknown'}）`
      const text = typeof event.text === 'string' && event.text.trim() !== ''
        ? `\n${sanitizeTerminal(event.text).trim()}` : ''
      line(`【工作${status}】《${title}》${text}`)
    }
  }

  /**
   * Print a status handshake or updates response in delivery order, then move
   * the cursor only over events that were actually returned in this response.
   */
  const applyFeed = payload => {
    const events = Array.isArray(payload?.events) ? payload.events : []
    const hadEpoch = epoch !== ''
    const incomingEpoch = typeof payload?.epoch === 'string' ? payload.epoch : ''
    const epochChanged = hadEpoch && incomingEpoch !== '' && incomingEpoch !== epoch
    if (payload?.gap === true) {
      const lost = payload.lost
      const oldest = Number.isInteger(payload.oldestEventId)
        ? payload.oldestEventId
        : Number.isInteger(payload.oldest) ? payload.oldest : undefined
      const count = Number.isFinite(lost?.count) && lost.count > 0
        ? lost.count
        : Number.isInteger(oldest) ? Math.max(0, oldest - 1 - cursor) : 0
      const from = Number.isInteger(lost?.from) ? lost.from : cursor + 1
      const to = Number.isInteger(lost?.to) ? lost.to : Number.isInteger(oldest) ? oldest - 1 : undefined
      const range = to !== undefined && to >= from ? `（丢失 #${from}–#${to}，共 ${count} 条）` : ''
      line(`注意：有消息已过期无法补全${range}；下面只显示当前仍保留的消息。`)
    }
    if (payload?.reset === true) {
      if (epochChanged) {
        line(events.length > 0
          ? `DSH 已重启或重载，事件流已重置；正在重放当前保留的 ${events.length} 条消息。`
          : 'DSH 已重启或重载，事件流已重置；当前没有可重放的保留消息。')
      } else if (!hadEpoch && events.length > 0) {
        line(`已连接远程中转事件流，正在重放当前保留的 ${events.length} 条消息。`)
      }
    }
    for (const event of events) printUpdate(event)
    const deliveredMax = events.reduce((max, event) =>
      Number.isInteger(event?.id) ? Math.max(max, event.id) : max, 0)
    if (payload?.reset === true || payload?.gap === true) {
      cursor = events.length > 0 ? deliveredMax : 0
    } else {
      cursor = Math.max(cursor, deliveredMax)
    }
    if (typeof payload?.epoch === 'string' && payload.epoch !== '') epoch = payload.epoch
    state = payload
  }

  const refresh = async () => {
    const next = readEndpoint()
    // Handshake with the cursor printed so far, never with the new host's tail.
    const nextState = await getStatus(next, { epoch, cursor })
    endpoint = next
    applyFeed(nextState)
  }
  const connectedNotice = () => {
    if (disconnected) {
      disconnected = false
      line('已重新连接到 DSH。')
    }
  }
  const poll = async () => {
    if (closing || polling) return
    polling = true
    try {
      const update = await getUpdates(endpoint, cursor, epoch)
      if (disconnected) {
        disconnected = false
        line('已重新连接到 DSH。')
      }
      applyFeed(update)
    } catch (error) {
      // A restart changes the port/token, and a hot reload rotates the token:
      // in both cases re-read the endpoint and replay/handshake with the old cursor.
      try {
        await refresh()
        connectedNotice()
      } catch {
        markDisconnected()
      }
    } finally {
      polling = false
    }
  }

  try {
    const initialState = await getStatus(endpoint, { epoch, cursor })
    applyFeed(initialState)
  } catch (error) {
    closing = true
    rl.close()
    throw new Error(`连接 DSH 远程中转失败：${errorText(error)}。请确认该功能已启用且 DSH 正在运行。`, { cause: error })
  }

  const timer = setInterval(poll, 500)
  process.stdout.write('已连接 DSH 远程中转。\n')
  process.stdout.write(`${HELP}\n`)
  rl.prompt()
  void poll()

  rl.on('line', async raw => {
    const text = raw.trim()
    if (text === '') {
      rl.prompt()
      return
    }
    if (text === '/exit' || text === '/quit') {
      closing = true
      clearInterval(timer)
      rl.close()
      return
    }
    if (text === '/help') {
      line(HELP)
      return
    }
    if (text === '/status') {
      try {
        await refresh()
        connectedNotice()
        line(`已连接 DSH，中转会话 ${state.relaySessionId}（事件纪元 ${epoch || '未知'}，光标 ${cursor}）。`)
      } catch (error) {
        line(`连接状态：${errorText(error)}`)
      }
      return
    }
    try {
      await sendMessage(endpoint, text)
    } catch (error) {
      if (error?.status === 401 || error?.status === 404) {
        try {
          await refresh()
          await sendMessage(endpoint, text)
          return
        } catch (retryError) {
          line(`发送失败：${errorText(retryError)}`)
          return
        }
      }
      line(`发送失败：${errorText(error)}`)
    }
  })
  rl.on('close', () => {
    closing = true
    clearInterval(timer)
  })
}

main().catch(error => {
  process.stderr.write(`${errorText(error)}\n`)
  process.exitCode = 1
})
