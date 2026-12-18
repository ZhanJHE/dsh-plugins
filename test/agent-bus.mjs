/**
 * End-to-end tests for the standalone agent-bus CLI and its auto-started
 * local broker. Uses real child processes and a unique AGENT_BUS_HOME per
 * group; no DSH runtime, tool registration, or network is involved.
 * Run: node test/agent-bus.mjs
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cliPath = join(root, 'bin', 'agent-bus.mjs')
const failures = []
const homes = new Set()
const check = (ok, message) => { if (!ok) failures.push(message) }

function newHome(label) {
  const home = mkdtempSync(join(tmpdir(), `agent-bus-test-${label}-`))
  homes.add(home)
  return home
}

function envFor(home, extra = {}) {
  return {
    ...process.env,
    AGENT_BUS_HOME: home,
    AGENT_BUS_NAME: 'test-agent',
    AGENT_BUS_IDLE_MS: '60000',
    ...extra,
  }
}

function runCli(home, args, { input, timeoutMs = 10000, env = {} } = {}) {
  return new Promise(resolveResult => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: root,
      env: envFor(home, env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let finished = false
    const timer = setTimeout(() => {
      if (!finished) {
        child.kill()
        finish(1, 'CLI process timed out')
      }
    }, timeoutMs)
    function finish(code, extraError = '') {
      if (finished) return
      finished = true
      clearTimeout(timer)
      resolveResult({ code, stdout, stderr: extraError ? `${stderr}\n${extraError}` : stderr })
    }
    child.stdout.on('data', chunk => { stdout += chunk.toString() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', error => finish(1, error.message))
    child.on('close', code => finish(code ?? 1))
    if (input === undefined) child.stdin.end()
    else child.stdin.end(input)
  })
}

function parseLine(result, label) {
  const lines = result.stdout.trim().split(/\r?\n/u).filter(Boolean)
  check(lines.length === 1, `${label}: expected one stdout line, got ${lines.length}`)
  try {
    return JSON.parse(lines[0] ?? 'null')
  } catch (error) {
    check(false, `${label}: stdout is valid JSON — ${error.message}`)
    return null
  }
}

async function waitForFile(file, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(file)) return true
    await delay(25)
  }
  return false
}

async function startListener(home, args, env = {}) {
  const child = spawn(process.execPath, [cliPath, 'listen', ...args], {
    cwd: root,
    env: envFor(home, env),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const state = { child, stdout: '', stderr: '', exitCode: null, finished: false }
  child.stdout.on('data', chunk => { state.stdout += chunk.toString() })
  child.stderr.on('data', chunk => { state.stderr += chunk.toString() })
  child.on('close', code => { state.exitCode = code; state.finished = true })
  const okPid = await waitForFile(join(home, 'broker.pid'))
  check(okPid, `listener started broker in ${home}`)
  // Give the CLI time to complete its local request and register its waiter.
  await delay(300)
  return state
}

async function waitForListener(listener, label, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (!listener.finished && Date.now() < deadline) await delay(25)
  check(listener.finished, `${label}: listener exits after one message`)
  if (!listener.finished) listener.child.kill()
  return { code: listener.exitCode, stdout: listener.stdout, stderr: listener.stderr }
}

async function stopBroker(home) {
  const pidFile = join(home, 'broker.pid')
  if (!existsSync(pidFile)) return
  let pid
  try { pid = Number(readFileSync(pidFile, 'utf8').trim()) } catch {}
  if (Number.isSafeInteger(pid) && pid > 0) {
    try { process.kill(pid, 'SIGTERM') } catch {}
  }
  const deadline = Date.now() + 2500
  while (Date.now() < deadline) {
    if (!existsSync(pidFile)) break
    try { if (Number(readFileSync(pidFile, 'utf8').trim()) !== pid) break } catch {}
    await delay(25)
  }
}

async function cleanup() {
  for (const home of homes) {
    await stopBroker(home)
    try { rmSync(home, { recursive: true, force: true }) } catch {}
  }
}

try {
  // 0. Bare command, --help and help --full: self-contained concise usage.
  {
    const home = newHome('help')
    const bare = await runCli(home, [])
    check(bare.code === 0 && bare.stderr === '', 'bare agent-bus succeeds without stderr')
    check(bare.stdout.includes('local command-line message bus for agents')
      && bare.stdout.includes('agent-bus send') && bare.stdout.includes('agent-bus listen')
      && bare.stdout.includes('agent-bus reply') && bare.stdout.includes('help --full'),
    'bare agent-bus prints a concise usage guide with all three core commands')
    check(!bare.stdout.includes('Environment:') && !bare.stdout.includes('Exit codes:'),
      'bare command prints the concise guide, not the full option reference')
    const help = await runCli(home, ['--help'])
    const commandHelp = await runCli(home, ['send', '--help'])
    const full = await runCli(home, ['help', '--full'])
    check(help.code === 0 && help.stdout === bare.stdout, 'agent-bus --help matches the concise guide')
    check(commandHelp.code === 0 && commandHelp.stdout.includes('agent-bus send'), 'command --help remains available')
    check(full.code === 0 && full.stdout.includes('Options:') && full.stdout.includes('Exit codes:')
      && full.stdout.includes('Environment:'), 'help --full still documents all options and exit codes')
    const bad = await runCli(home, ['unknown-command'])
    const badError = JSON.parse(bad.stderr.trim())?.error
    check(bad.code === 2 && bad.stdout === '' && badError?.code === 'INVALID_ARGUMENT'
      && badError?.hint?.includes('agent-bus'), 'argument mistakes emit a JSON error with a usage hint')
    check(!existsSync(join(home, 'broker.pid')), 'showing help never starts the broker')
  }

  // 1. Broadcast fan-out, default tail semantics, reply race and broker restart.
  {
    const home = newHome('main')
    const first = await runCli(home, ['send', '--channel', 'lab', '--from', 'alice', 'hello 世界'])
    const firstAck = parseLine(first, 'initial send')
    check(first.code === 0 && firstAck?.ok === true, 'send succeeds with a JSON receipt')
    check(firstAck?.channel === 'lab' && firstAck?.seq === 1 && firstAck?.listeners === 0,
      'send appends to the channel and reports zero listeners')
    check(first.stderr === '', 'successful send writes nothing to stderr')

    const noBacklog = await runCli(home, ['listen', '--channel', 'lab', '--timeout', '150ms'])
    check(noBacklog.code === 124 && noBacklog.stdout === '' && noBacklog.stderr === '',
      'default listen ignores retained backlog and times out silently with 124')

    const listenerA = await startListener(home, ['--channel', 'lab', '--timeout', '5s'])
    const listenerB = await startListener(home, ['--channel', 'lab', '--timeout', '5s'])
    check(listenerA.stdout === '' && listenerA.stderr === '' && !listenerA.finished,
      'idle listener emits no progress output and stays in one blocking call')
    const sent = await runCli(home, ['send', '--channel', 'lab', '--from', 'alice', 'broadcast one'])
    const ack = parseLine(sent, 'broadcast send')
    check(ack?.seq === 2 && ack?.listeners === 2, 'one send wakes both current listeners')
    const [a, b] = await Promise.all([
      waitForListener(listenerA, 'listener A'),
      waitForListener(listenerB, 'listener B'),
    ])
    const messageA = parseLine(a, 'listener A')
    const messageB = parseLine(b, 'listener B')
    check(a.code === 0 && b.code === 0, 'both listeners exit 0 on the broadcast')
    check(messageA?.type === 'message' && messageA?.id === ack?.id && messageA?.seq === 2
      && messageA?.text === 'broadcast one' && messageA?.from === 'alice' && messageA?.replyTo === null,
      'listener receives the complete envelope and returns after exactly one message')
    check(messageB?.id === ack?.id && messageB?.seq === 2, 'fan-out reaches the second listener too')

    const question = await runCli(home, ['send', '--channel', 'lab', '--from', 'alice', 'question'])
    const questionAck = parseLine(question, 'question send')
    const reply = await runCli(home, ['reply', questionAck.id, '--from', 'bob', 'answer before listen'])
    const replyAck = parseLine(reply, 'reply send')
    check(reply.code === 0 && replyAck?.ok === true && replyAck?.replyTo === questionAck.id
      && replyAck?.channel === 'lab' && replyAck?.seq === 4, 'reply joins the original channel with replyTo')
    const catchup = await runCli(home, ['listen', '--channel', 'lab', '--after', '3', '--timeout', '150ms'])
    const caught = parseLine(catchup, 'reply catch-up')
    check(catchup.code === 0 && caught?.id === replyAck.id && caught?.replyTo === questionAck.id
      && caught?.text === 'answer before listen', 'listen --after catches a reply sent before it started')
    const caughtReply = await runCli(home, ['reply', 'm_missing', 'no target'])
    check(caughtReply.code === 2 && caughtReply.stdout === '', 'replying to an expired id fails on stderr')
    const missingError = JSON.parse(caughtReply.stderr.trim())
    check(missingError?.error?.code === 'MESSAGE_EXPIRED', 'missing reply target reports MESSAGE_EXPIRED')

    const beforeRestart = readFileSync(join(home, 'broker.pid'), 'utf8').trim()
    await stopBroker(home)
    const afterRestart = await runCli(home, ['send', '--channel', 'lab', '--from', 'alice', 'after restart'])
    const restartAck = parseLine(afterRestart, 'send after broker restart')
    check(afterRestart.code === 0 && restartAck?.seq === 5, 'broker restarts lazily and sequence/state survive')
    const oldPid = Number(beforeRestart)
    const newPidText = existsSync(join(home, 'broker.pid')) ? readFileSync(join(home, 'broker.pid'), 'utf8').trim() : ''
    const newPid = Number(newPidText)
    check(Number.isSafeInteger(newPid) && newPid > 0 && newPid !== oldPid, 'a new broker process replaced the stopped one')
    const afterRestartListen = await runCli(home, ['listen', '--channel', 'lab', '--after', '4', '--timeout', '150ms'])
    const afterRestartMessage = parseLine(afterRestartListen, 'listen after restart')
    check(afterRestartListen.code === 0 && afterRestartMessage?.seq === 5 && afterRestartMessage?.text === 'after restart',
      'retained messages and cursors are usable after broker restart')
    await stopBroker(home)
  }

  // 2. Text transport and argument validation.
  {
    const home = newHome('input')
    const body = '第一行\n第二行 — "-not an option"'
    const sent = await runCli(home, ['send', '--channel', 'unicode', '--from', '输入代理', '-'], { input: body })
    const ack = parseLine(sent, 'stdin send')
    check(sent.code === 0 && ack?.ok === true, 'send - reads UTF-8 stdin')
    const readBack = await runCli(home, ['listen', '--channel', 'unicode', '--after', '0', '--timeout', '150ms'])
    const received = parseLine(readBack, 'stdin read back')
    check(readBack.code === 0 && received?.text === body && received?.from === '输入代理',
      'unicode, newlines and dash-prefixed content survive verbatim')
    const literal = await runCli(home, ['send', '--channel', 'unicode', '--', '-leading-dash'])
    const literalAck = parseLine(literal, 'literal dash send')
    check(literal.code === 0 && literalAck?.seq === 2, '-- allows text beginning with a dash')
    const replyViaSend = await runCli(home, ['send', '--channel', 'unicode', '--reply-to', ack.id, '--from', '回信者', 'via send'])
    const replyViaSendAck = parseLine(replyViaSend, 'send --reply-to')
    check(replyViaSend.code === 0 && replyViaSendAck?.seq === 3 && replyViaSendAck?.replyTo === ack.id
      && replyViaSendAck?.channel === 'unicode', 'send --reply-to joins the original channel with replyTo')
    const empty = await runCli(home, ['send', '--channel', 'unicode', '   '])
    check(empty.code === 2 && empty.stdout === '' && JSON.parse(empty.stderr.trim())?.error?.code === 'INVALID_ARGUMENT',
      'empty text is rejected with exit 2 and a JSON error on stderr')
    const unknown = await runCli(home, ['send', '--bogus', 'x'])
    check(unknown.code === 2 && unknown.stdout === '', 'unknown option is rejected as invalid arguments')
    const badChannel = await runCli(home, ['send', '--channel', 'bad channel', 'x'])
    check(badChannel.code === 2 && badChannel.stdout === '', 'invalid channel name is rejected')
    const badTimeout = await runCli(home, ['listen', '--timeout', '0s'])
    check(badTimeout.code === 2 && badTimeout.stdout === '', 'zero timeout is rejected; no infinite wait')
    const badAfter = await runCli(home, ['listen', '--after', 'nope'])
    check(badAfter.code === 2 && badAfter.stdout === '', 'non-numeric cursor is rejected')
    const tooLong = await runCli(home, ['send', '--channel', 'unicode', 'x'.repeat(70)], { env: { AGENT_BUS_MAX_TEXT_BYTES: '64' } })
    check(tooLong.code === 2 && JSON.parse(tooLong.stderr.trim())?.error?.code === 'MESSAGE_TOO_LONG',
      'message size limit is enforced')
    // stdin `-` must hit the same limit while reading, before contacting the broker.
    const bigStdin = await runCli(home, ['send', '--channel', 'unicode', '-'], { input: 'y'.repeat(4096), env: { AGENT_BUS_MAX_TEXT_BYTES: '64' } })
    check(bigStdin.code === 2 && bigStdin.stdout === ''
      && JSON.parse(bigStdin.stderr.trim())?.error?.code === 'MESSAGE_TOO_LONG',
    'oversized stdin is rejected as MESSAGE_TOO_LONG without buffering the whole stream')
    await stopBroker(home)
  }

  // 3. Bounded ring, explicit cursor catch-up and expiration.
  {
    const home = newHome('ring')
    const env = { AGENT_BUS_MAX_MESSAGES: '3' }
    for (let index = 1; index <= 4; index += 1) {
      const result = await runCli(home, ['send', '--channel', 'ring', '--from', 'ring-agent', `m${index}`], { env })
      const ack = parseLine(result, `ring send ${index}`)
      check(result.code === 0 && ack?.seq === index, `ring message ${index} gets sequential seq`)
    }
    const expired = await runCli(home, ['listen', '--channel', 'ring', '--after', '0', '--timeout', '150ms'], { env })
    check(expired.code === 2 && expired.stdout === '', 'expired cursor is an explicit error, never a silent skip')
    const expiredError = JSON.parse(expired.stderr.trim())?.error
    check(expiredError?.code === 'CURSOR_EXPIRED' && expiredError?.oldestSeq === 2 && expiredError?.latestSeq === 4,
      'CURSOR_EXPIRED reports the retained window')
    const retained = await runCli(home, ['listen', '--channel', 'ring', '--after', '1', '--timeout', '150ms'], { env })
    const retainedMessage = parseLine(retained, 'retained cursor')
    check(retained.code === 0 && retainedMessage?.seq === 2 && retainedMessage?.text === 'm2',
      'a live cursor inside the retained window returns the next message')
    const ahead = await runCli(home, ['listen', '--channel', 'ring', '--after', '99', '--timeout', '150ms'], { env })
    check(ahead.code === 2 && JSON.parse(ahead.stderr.trim())?.error?.code === 'INVALID_CURSOR',
      'a cursor ahead of the channel tail is rejected')
    const tailOnly = await runCli(home, ['listen', '--channel', 'ring', '--timeout', '150ms'], { env })
    check(tailOnly.code === 124 && tailOnly.stdout === '', 'default listen still ignores the retained ring')
    await stopBroker(home)
  }

  // 4. An unused broker exits after the configured idle interval.
  {
    const home = newHome('idle')
    const sent = await runCli(home, ['send', '--channel', 'idle', 'ping'], { env: { AGENT_BUS_IDLE_MS: '200' } })
    check(sent.code === 0, 'idle-check send succeeds and starts a broker')
    const deadline = Date.now() + 3000
    while (existsSync(join(home, 'broker.pid')) && Date.now() < deadline) await delay(50)
    check(!existsSync(join(home, 'broker.pid')), 'idle broker exits and removes its pid file')
  }
} finally {
  await cleanup()
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('OK — agent-bus broadcast, one-shot listen, reply, cursor, restart and validation checks passed')
