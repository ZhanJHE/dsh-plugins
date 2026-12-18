/** Local IPC client used by the agent-bus CLI. */
import { spawn } from 'node:child_process'
import net from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import {
  BusError, MAX_FRAME_BYTES, PROTOCOL_VERSION, busHome, endpointFor, ensureBusHome, ensureToken,
} from './common.mjs'

const BROKER_PATH = fileURLToPath(new URL('./broker.mjs', import.meta.url))
const START_WAIT_MS = 8_000
const NORMAL_RESPONSE_TIMEOUT_MS = 15_000

function connectSocket(endpoint, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: endpoint })
    let settled = false
    const timer = setTimeout(() => finish(new Error('connect timeout')), timeoutMs)
    function finish(error) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.removeListener('connect', onConnect)
      if (error) {
        socket.removeListener('error', onError)
        socket.destroy()
        reject(error)
      } else {
        // Keep the settled no-op error listener attached until exchange()
        // installs its own handler, so a reset in that tiny gap cannot crash.
        resolve(socket)
      }
    }
    const onConnect = () => finish()
    const onError = error => finish(error)
    socket.once('connect', onConnect)
    socket.once('error', onError)
  })
}

function spawnBroker(home) {
  try {
    const child = spawn(process.execPath, [BROKER_PATH], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AGENT_BUS_HOME: home },
    })
    child.on('error', () => {})
    child.unref()
  } catch {
    // The retry below reports BROKER_UNAVAILABLE with a stable public code.
  }
}

async function connectBus(home) {
  ensureBusHome(home)
  const token = ensureToken(home)
  const endpoint = endpointFor(home)
  let socket = null
  try {
    socket = await connectSocket(endpoint, 800)
  } catch (firstError) {
    spawnBroker(home)
    const deadline = Date.now() + START_WAIT_MS
    let lastError = firstError
    while (Date.now() < deadline && socket === null) {
      await delay(40)
      try {
        socket = await connectSocket(endpoint, 500)
      } catch (error) {
        lastError = error
      }
    }
    if (socket === null) {
      throw new BusError('BROKER_UNAVAILABLE', `cannot start local agent-bus broker: ${lastError?.message ?? 'timeout'}`)
    }
  }
  return { socket, token }
}

function exchange(socket, request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = ''
    let settled = false
    const timer = setTimeout(() => finish(new BusError('BROKER_TIMEOUT', 'local agent-bus broker did not answer')), timeoutMs)
    function finish(error, response) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.removeListener('data', onData)
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
      socket.destroy()
      if (error) reject(error)
      else resolve(response)
    }
    function onData(chunk) {
      buffer += chunk
      if (Buffer.byteLength(buffer, 'utf8') > MAX_FRAME_BYTES) {
        finish(new BusError('INVALID_RESPONSE', 'local agent-bus response exceeds frame limit'))
        return
      }
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      const line = buffer.slice(0, newline).trim()
      let response
      try {
        response = JSON.parse(line)
      } catch {
        finish(new BusError('INVALID_RESPONSE', 'local agent-bus returned invalid JSON'))
        return
      }
      finish(null, response)
    }
    function onError() {
      finish(new BusError('BROKER_UNAVAILABLE', 'local agent-bus connection failed'))
    }
    function onClose() {
      if (!settled) finish(new BusError('BROKER_UNAVAILABLE', 'local agent-bus closed the connection'))
    }
    socket.setEncoding('utf8')
    socket.on('data', onData)
    socket.once('error', onError)
    socket.once('close', onClose)
    try {
      socket.write(`${JSON.stringify(request)}\n`)
    } catch {
      finish(new BusError('BROKER_UNAVAILABLE', 'could not send request to local agent-bus'))
    }
  })
}

/**
 * Send one request to the per-user broker, auto-starting it when necessary.
 * A request is written once: sends are never retried after they may have been
 * accepted, which avoids duplicate broadcasts on a transient disconnect.
 */
export async function requestBus(payload, options = {}) {
  const home = options.home ?? busHome()
  const { socket, token } = await connectBus(home)
  const timeoutMs = options.responseTimeoutMs
    ?? (payload.op === 'listen' ? payload.timeoutMs + 5_000 : NORMAL_RESPONSE_TIMEOUT_MS)
  return exchange(socket, { v: PROTOCOL_VERSION, token, ...payload }, timeoutMs)
}
