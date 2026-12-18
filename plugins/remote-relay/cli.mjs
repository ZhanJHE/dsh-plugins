#!/usr/bin/env node
/**
 * Line-oriented chat client for the remote-relay DSH plugin.
 *
 * Run this inside a UU远程 terminal session on the machine running DSH. It
 * reads a short-lived loopback endpoint descriptor, talks only to 127.0.0.1,
 * and never needs shell-learning commands: ordinary input is sent to the
 * dedicated relay Agent. Completion notices arrive on the same terminal.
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
    throw new Error(`未找到可用的 DSH 远程中转端点（${endpointPath()}）。请确认 DSH 正在运行，并在插件包选项里启用「远程中转」。`)
  }
  let state
  try {
    state = await getStatus(endpoint)
  } catch (error) {
    throw new Error(`连接 DSH 远程中转失败：${errorText(error)}。请确认该功能已启用且 DSH 正在运行。`)
  }
  if (args.has('--status')) {
    process.stdout.write(`已连接：中转会话 ${state.relaySessionId}（光标 ${state.cursor}）\n`)
    return
  }

  let cursor = Number.isInteger(state.cursor) ? state.cursor : 0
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
  const refresh = async () => {
    const next = readEndpoint()
    const nextState = await getStatus(next)
    endpoint = next
    state = nextState
    if (Number.isInteger(nextState.cursor)) cursor = nextState.cursor
  }
  const printUpdate = event => {
    if (!event || typeof event !== 'object') return
    if (typeof event.id === 'number' && event.id > cursor) cursor = event.id
    if (event.kind === 'assistant' && typeof event.text === 'string' && event.text.trim() !== '') {
      line(`助理> ${sanitizeTerminal(event.text).trim()}`)
    } else if (event.kind === 'completion') {
      const title = typeof event.title === 'string' && event.title !== '' ? event.title : event.sessionId
      const status = event.status === 'completed' ? '完成' : `结束（${event.reason || 'unknown'}）`
      const text = typeof event.text === 'string' && event.text.trim() !== ''
        ? `\n${sanitizeTerminal(event.text).trim()}` : ''
      line(`【工作${status}】《${title}》${text}`)
    }
  }

  const poll = async () => {
    if (closing || polling) return
    polling = true
    try {
      const update = await getUpdates(endpoint, cursor)
      if (disconnected) {
        disconnected = false
        line('已重新连接到 DSH。')
      }
      const events = Array.isArray(update.events) ? update.events : []
      for (const event of events) printUpdate(event)
      if (Number.isInteger(update.cursor) && update.cursor > cursor) cursor = update.cursor
    } catch (error) {
      if (error?.status === 401 || error?.status === 404) {
        try {
          await refresh()
          connectedNotice()
        } catch {
          markDisconnected()
        }
      } else {
        markDisconnected()
      }
    } finally {
      polling = false
    }
  }
  const connectedNotice = () => {
    if (disconnected) {
      disconnected = false
      line('已重新连接到 DSH。')
    }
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
        line(`已连接 DSH，中转会话 ${state.relaySessionId}。`)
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
