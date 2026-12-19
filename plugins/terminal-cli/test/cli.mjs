import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createFakeHost, newClientId } from './fake-host.mjs'

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const bundleVersion = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version

function runCli(args, { home, stdin = null, timeout = 12000, onStart } = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, DSH_HOME: home },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => { child.kill(); rejectRun(new Error(`CLI timed out: ${args.join(' ')}\n${stdout}\n${stderr}`)) }, timeout)
    child.on('error', error => { clearTimeout(timer); rejectRun(error) })
    child.on('exit', (code, signal) => { clearTimeout(timer); resolveRun({ code, signal, stdout, stderr }) })
    if (stdin !== null) {
      child.stdin.end(stdin)
    } else if (onStart) onStart(child)
    else child.stdin.end()
  })
}

function sleep(ms) { return new Promise(resolveDelay => setTimeout(resolveDelay, ms)) }

async function waitUntil(predicate, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition timed out')
    await sleep(20)
  }
}

function startCli(args, { home, timeout = 12000 } = {}) {
  const child = spawn(process.execPath, [cli, ...args], {
    env: { ...process.env, DSH_HOME: home },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let stdout = ''
  let stderr = ''
  let exited = false
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const exit = new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      child.kill()
      rejectExit(new Error(`CLI timed out: ${args.join(' ')}\n${stdout}\n${stderr}`))
    }, timeout)
    child.on('error', error => { clearTimeout(timer); rejectExit(error) })
    child.on('exit', (code, signal) => { exited = true; clearTimeout(timer); resolveExit({ code, signal }) })
  })
  exit.catch(() => {})
  return {
    child,
    get stdout() { return stdout },
    get stderr() { return stderr },
    exit,
    async waitFor(predicate, limit = 5000) {
      const deadline = Date.now() + limit
      while (!predicate()) {
        if (exited) return false
        if (Date.now() > deadline) throw new Error(`wait timed out: ${args.join(' ')}\n${stdout}\n${stderr}`)
        await sleep(20)
      }
      return true
    },
  }
}

function jsonLines(text) {
  return text.trim().split(/\r?\n/u).filter(line => line !== '').map(line => JSON.parse(line))
}

const first = await createFakeHost()
try {
  const sessions = await runCli(['--sessions'], { home: first.home })
  assert.equal(sessions.code, 0, sessions.stderr)
  assert.match(sessions.stdout, /session-1/u)
  const help = await runCli(['--help'], { home: first.home })
  assert.equal(help.code, 0)
  assert.match(help.stdout, /Codex|常用|exec/u)
  const version = await runCli(['--version'], { home: first.home })
  assert.equal(version.stdout.trim(), `dsh-tui ${bundleVersion}`)

  const exec = await runCli(['exec', '--json', '--cd', first.home, 'hello world'], { home: first.home })
  assert.equal(exec.code, 0, exec.stderr)
  const lines = exec.stdout.trim().split(/\r?\n/u).map(line => JSON.parse(line))
  assert.equal(lines[0].type, 'session')
  assert.equal(lines.find(item => item.type === 'message').text, 'echo: hello world')
  assert.equal(lines.find(item => item.type === 'turn_end').kind, 'completed')
  assert.equal(lines.at(-1).type, 'final')
  assert.equal(first.prompts.length, 1)
  assert.equal(/^(ask|exec)-/u.test(first.prompts[0].requestId), true)
  const created = lines[0].sessionId
  assert.equal(Boolean(first.sessions.get(created)), true)

  // Piped stdin is the prompt when no positional prompt is supplied.
  const piped = await runCli(['exec', '--cd', first.home, '-'], { home: first.home, stdin: 'from stdin\n' })
  assert.equal(piped.code, 0, piped.stderr)
  assert.match(piped.stdout, /echo: from stdin/u)

  // Interactive TUI: open a shared Session, run a local rename and quit.
  const child = spawn(process.execPath, [cli, '--resume', first.sessionId], {
    env: { ...process.env, DSH_HOME: first.home }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
  let tuiOut = ''
  let tuiErr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { tuiOut += chunk })
  child.stderr.on('data', chunk => { tuiErr += chunk })
  await new Promise(resolveDelay => setTimeout(resolveDelay, 500))
  child.stdin.write('/status\n')
  await new Promise(resolveDelay => setTimeout(resolveDelay, 200))
  child.stdin.write('/rename 终端标题\n')
  await new Promise(resolveDelay => setTimeout(resolveDelay, 200))
  child.stdin.write('/quit\n')
  const tuiCode = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => { child.kill(); rejectExit(new Error(`TUI did not exit\n${tuiOut}\n${tuiErr}`)) }, 8000)
    child.on('exit', code => { clearTimeout(timer); resolveExit(code) })
  })
  assert.equal(tuiCode, 0, tuiErr)
  assert.match(tuiOut, /终端独占|终端已获得会话控制权/u)
  assert.equal(first.sessions.get(first.sessionId).title, '终端标题')
} finally {
  await first.close()
}

// Losing control to a desktop open ends exec without cancelling the turn.
const second = await createFakeHost({ promptDelay: 5000 })
try {
  const child = spawn(process.execPath, [cli, 'exec', '--resume', second.sessionId, 'slow task'], {
    env: { ...process.env, DSH_HOME: second.home }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  for (let attempt = 0; attempt < 100 && second.prompts.length === 0; attempt += 1) await new Promise(resolveDelay => setTimeout(resolveDelay, 25))
  assert.equal(second.prompts.length, 1, `prompt was not admitted\n${stderr}`)
  const uiId = newClientId('ui')
  assert.equal(second.host.manager.acquire(second.sessionId, { kind: 'ui', id: uiId, takeover: true }).granted, true)
  const code = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => { child.kill(); rejectExit(new Error(`exec did not yield on pre-emption\n${stdout}\n${stderr}`)) }, 8000)
    child.on('exit', exitCode => { clearTimeout(timer); resolveExit(exitCode) })
  })
  assert.equal(code, 4, `stdout=${stdout}\nstderr=${stderr}`)
  assert.match(stderr, /控制权已转给桌面端/u)
  assert.equal(second.sessions.get(second.sessionId).running, true, 'the DSH turn must not be cancelled by lost CLI ownership')
  assert.equal(second.host.manager.ownerOf(second.sessionId).kind, 'ui')
} finally {
  await second.close()
}

// Desktop ownership denies exec without an explicit takeover and keeps the
// owner; --takeover works, and the interactive terminal asks for takeover.
const desktopHost = await createFakeHost()
try {
  const uiId = newClientId('ui')
  assert.equal(desktopHost.host.manager.acquire(desktopHost.sessionId, { kind: 'ui', id: uiId, takeover: true }).granted, true)
  const denied = await runCli(['exec', '--resume', desktopHost.sessionId, 'must not run'], { home: desktopHost.home })
  assert.equal(denied.code, 4, denied.stderr)
  assert.match(denied.stderr, /无法打开会话/u)
  assert.equal(desktopHost.prompts.length, 0, 'a denied exec sends nothing')
  assert.equal(desktopHost.host.manager.ownerOf(desktopHost.sessionId).kind, 'ui')
  assert.equal(desktopHost.host.manager.ownerOf(desktopHost.sessionId).ids.has(uiId), true)

  const allowed = await runCli(['exec', '--resume', desktopHost.sessionId, '--takeover', 'owned by terminal'], { home: desktopHost.home })
  assert.equal(allowed.code, 0, allowed.stderr)
  assert.match(allowed.stdout, /echo: owned by terminal/u)
  assert.equal(desktopHost.prompts.length, 1)
  await waitUntil(() => desktopHost.host.manager.ownerOf(desktopHost.sessionId)?.kind === 'ui', 5000)

  // The interactive terminal sends takeover:true when it opens a session.
  const tui = startCli(['--resume', desktopHost.sessionId], { home: desktopHost.home })
  try {
    assert.equal(await tui.waitFor(() =>
      desktopHost.host.manager.ownerOf(desktopHost.sessionId)?.kind === 'cli' &&
      /终端独占|终端已获得/u.test(tui.stdout), 5000), true)
    assert.equal(desktopHost.prompts.length, 1, 'interactive open sends no prompt by itself')
    tui.child.stdin.write('/quit\n')
    const exit = await tui.exit
    assert.equal(exit.code, 0, tui.stderr)
  } finally {
    if (tui.child.exitCode === null) tui.child.kill()
  }
} finally {
  await desktopHost.close()
}

// A pending barrier queues the interactive open. Its initial prompt is kept
// and sent exactly once when the automatic handoff makes the terminal owner.
const pendingHost = await createFakeHost()
try {
  const sid = pendingHost.sessionId
  pendingHost.host.manager.pending(sid, 1)
  const run = startCli(['--resume', sid, 'queued initial'], { home: pendingHost.home })
  try {
    await waitUntil(() => pendingHost.host.manager.snapshot(sid).waiters.some(item => item.kind === 'cli' && item.seeking), 5000)
    assert.equal(pendingHost.prompts.length, 0, 'the initial prompt waits behind the pending barrier')
    pendingHost.host.manager.pending(sid, -1)
    await waitUntil(() => pendingHost.prompts.length === 1, 5000)
    await waitUntil(() => run.stdout.includes('echo: queued initial'), 5000)
    await sleep(300)
    assert.equal(pendingHost.prompts.length, 1, 'the pending initial prompt must not be sent twice')
    run.child.stdin.write('/quit\n')
    const exit = await run.exit
    assert.equal(exit.code, 0, run.stderr)
    assert.equal(run.stdout.includes('初始提示尚未发送'), false)
  } finally {
    if (run.child.exitCode === null) run.child.kill()
  }
} finally {
  await pendingHost.close()
}

// Switching sessions or exiting while still waiting discards the unsent
// initial prompt explicitly, and never sends it later.
const discardHost = await createFakeHost()
try {
  const sid1 = discardHost.sessionId
  const sid2 = (await discardHost.fake.sessionController.create({ cwd: discardHost.home })).sessionId
  discardHost.host.manager.pending(sid1, 1)
  const switching = startCli(['--resume', sid1, 'never sent on switch'], { home: discardHost.home })
  try {
    await waitUntil(() => discardHost.host.manager.snapshot(sid1).waiters.some(item => item.kind === 'cli'), 5000)
    switching.child.stdin.write(`/resume ${sid2}\n`)
    assert.equal(await switching.waitFor(() => switching.stdout.includes('初始提示尚未发送；切换会话时已丢弃。'), 5000), true)
    await waitUntil(() => discardHost.host.manager.ownerOf(sid2)?.kind === 'cli', 5000)
    await sleep(300)
    assert.equal(discardHost.prompts.length, 0, 'a discarded initial prompt is never sent on the new session')
    switching.child.stdin.write('/quit\n')
    const exit = await switching.exit
    assert.equal(exit.code, 0, switching.stderr)
  } finally {
    if (switching.child.exitCode === null) switching.child.kill()
  }

  const exiting = startCli(['--resume', sid1, 'never sent on exit'], { home: discardHost.home })
  try {
    await waitUntil(() => discardHost.host.manager.snapshot(sid1).waiters.some(item => item.kind === 'cli' && item.seeking), 5000)
    exiting.child.stdin.write('/quit\n')
    const exit = await exiting.exit
    assert.equal(exit.code, 0, exiting.stderr)
    assert.match(exiting.stdout, /初始提示尚未发送；退出时已丢弃。/u)
    await sleep(200)
    assert.equal(discardHost.prompts.length, 0, 'an initial prompt discarded on exit is never sent')
  } finally {
    if (exiting.child.exitCode === null) exiting.child.kill()
  }
} finally {
  await discardHost.close()
}

// A queued exec binds to the turn that admits its own user message. Other
// queued turns' assistant and tool events never reach stdout or --json.
const attribution = await createFakeHost({ holdPrompt: true })
try {
  const sid = attribution.sessionId
  await attribution.fake.sessionController.prompt({
    sessionId: sid, requestId: 'other-request-0001', mode: 'queue', content: [{ type: 'text', text: 'blocking task' }],
  })
  const row = attribution.sessions.get(sid)
  assert.equal(row.running, true)
  assert.equal(row.current.turn, 1)
  const run = startCli(['exec', '--resume', sid, '--json', 'own task'], { home: attribution.home })
  try {
    await waitUntil(() => attribution.prompts.length === 2, 5000)
    const ours = attribution.prompts.find(item => item.requestId.startsWith('exec-'))
    assert.ok(ours, 'exec should send its generated requestId')
    assert.equal(attribution.host.manager.ownerOf(sid).kind, 'cli')
    // These frames belong to the already-running turn. Our request is still
    // queued and must print none of them.
    attribution.emit(sid, 'assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'OTHER TURN TEXT' }] } })
    attribution.emit(sid, 'tool/call', { turn: 1, step: 1, callId: 'other-call', name: 'other_tool', arguments: '{}' })
    attribution.emit(sid, 'tool/result', { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'other-call', content: [{ type: 'text', text: 'OTHER TOOL RESULT' }] } })
    await sleep(200)
    assert.equal(run.stdout.includes('OTHER TURN TEXT'), false, 'queued exec must not print another turn text')
    assert.equal(run.stdout.includes('other_tool'), false, 'queued exec must not print another turn tool events')
    assert.equal(jsonLines(run.stdout).some(item => ['message', 'tool_call', 'tool_result', 'turn_start', 'turn_end', 'final'].includes(item.type)), false)
    // Finish the other turn; the driver claims our queued message into turn 2.
    assert.equal(attribution.finishTurn(sid), true)
    assert.equal(row.current?.turn, 2)
    assert.equal(row.current.messages[0].source.rpcId, ours.requestId)
    attribution.emit(sid, 'tool/call', { turn: 2, step: 1, callId: 'own-call', name: 'read_file', arguments: '{"path":"a.txt"}' })
    attribution.emit(sid, 'tool/result', { turn: 2, step: 1, message: { role: 'tool', toolCallId: 'own-call', content: [{ type: 'text', text: 'OWN TOOL RESULT' }] } })
    assert.equal(attribution.finishTurn(sid), true)
    const exit = await run.exit
    assert.equal(exit.code, 0, run.stderr)
    const lines = jsonLines(run.stdout)
    assert.deepEqual(lines.map(item => item.type), ['session', 'turn_start', 'tool_call', 'tool_result', 'message', 'turn_end', 'final'])
    assert.equal(lines.find(item => item.type === 'turn_start').turn, 2)
    assert.equal(lines.find(item => item.type === 'turn_end').turn, 2)
    assert.equal(lines.find(item => item.type === 'message').text, 'echo: own task')
    assert.equal(lines.find(item => item.type === 'tool_call').name, 'read_file')
    assert.equal(lines.find(item => item.type === 'tool_result').text, 'OWN TOOL RESULT')
    assert.equal(lines.at(-1).text, 'echo: own task')
    assert.equal(lines.some(item => JSON.stringify(item).includes('OTHER') || JSON.stringify(item).includes('other_tool')), false)
    assert.equal(run.stderr, '')
  } finally {
    if (run.child.exitCode === null) run.child.kill()
  }

  // The same gating applies to the plain-text stream and its stderr tool log.
  await waitUntil(() => attribution.host.manager.ownerOf(sid) === null, 5000)
  await attribution.fake.sessionController.prompt({
    sessionId: sid, requestId: 'other-request-0002', mode: 'queue', content: [{ type: 'text', text: 'second blocking task' }],
  })
  assert.equal(row.current.turn, 3)
  const plain = startCli(['exec', '--resume', sid, 'plain own'], { home: attribution.home })
  try {
    await waitUntil(() => attribution.prompts.length === 4, 5000)
    attribution.emit(sid, 'assistant/message', { turn: 3, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'OTHER PLAIN TEXT' }] } })
    attribution.emit(sid, 'tool/call', { turn: 3, step: 1, callId: 'other-plain', name: 'other_plain_tool', arguments: '{}' })
    await sleep(150)
    assert.equal(plain.stdout.includes('OTHER PLAIN TEXT'), false)
    assert.equal(plain.stderr.includes('other_plain_tool'), false)
    assert.equal(attribution.finishTurn(sid), true)
    assert.equal(row.current?.turn, 4)
    attribution.emit(sid, 'tool/call', { turn: 4, step: 1, callId: 'plain-own', name: 'read_file', arguments: '{}' })
    assert.equal(attribution.finishTurn(sid), true)
    const exit = await plain.exit
    assert.equal(exit.code, 0, plain.stderr)
    assert.equal(plain.stdout.trim(), 'echo: plain own')
    assert.match(plain.stderr, /工具 read_file/u)
    assert.equal(plain.stderr.includes('OTHER'), false)
  } finally {
    if (plain.child.exitCode === null) plain.child.kill()
  }
} finally {
  await attribution.close()
}

// A queued request that is removed with outcome:canceled exits non-zero at
// once and does not cancel the turn that is still running.
const cancelHost = await createFakeHost({ holdPrompt: true })
try {
  const sid = cancelHost.sessionId
  await cancelHost.fake.sessionController.prompt({
    sessionId: sid, requestId: 'other-request-cancel', mode: 'queue', content: [{ type: 'text', text: 'keep running' }],
  })
  const run = startCli(['exec', '--resume', sid, '--json', 'removed task'], { home: cancelHost.home })
  try {
    await waitUntil(() => cancelHost.prompts.length === 2, 5000)
    const ours = cancelHost.prompts.find(item => item.requestId.startsWith('exec-'))
    assert.ok(ours)
    assert.equal(cancelHost.dropQueued(sid, ours.requestId), true)
    const exit = await run.exit
    assert.equal(exit.code, 1, run.stderr)
    assert.equal(cancelHost.cancels.length, 0, 'exec must not cancel the target session')
    assert.equal(cancelHost.sessions.get(sid).running, true, 'the other running turn is untouched')
    const lines = jsonLines(run.stdout)
    assert.equal(lines.at(-1).type, 'error')
    assert.equal(lines.at(-1).code, 'inbox-canceled')
    assert.equal(lines.some(item => ['message', 'tool_call', 'turn_start', 'final'].includes(item.type)), false)
    assert.match(run.stderr, /取消或移出/u)
  } finally {
    if (run.child.exitCode === null) run.child.kill()
  }
} finally {
  await cancelHost.close()
}

// A message claimed by a turn whose pre-step rejects it never gets a
// user/message; the pending exec fails instead of waiting forever.
const blockedHost = await createFakeHost({ preStep: () => true })
try {
  const run = await runCli(['exec', '--resume', blockedHost.sessionId, '--json', 'blocked task'], { home: blockedHost.home })
  assert.equal(run.code, 1, run.stderr)
  const lines = jsonLines(run.stdout)
  assert.equal(lines.at(-1).type, 'error')
  assert.equal(lines.at(-1).code, 'not-admitted')
  assert.match(lines.at(-1).message, /阻断/u)
  assert.equal(lines.some(item => ['message', 'tool_call', 'turn_start', 'final'].includes(item.type)), false)
  assert.match(run.stderr, /未进入回合/u)
  assert.equal(blockedHost.prompts.length, 1)
} finally {
  await blockedHost.close()
}

// --timeout reports whether the request is still queued or its turn is
// running, exits 124, and never cancels the target turn.
const timeoutQueueHost = await createFakeHost({ holdPrompt: true })
try {
  const sid = timeoutQueueHost.sessionId
  await timeoutQueueHost.fake.sessionController.prompt({
    sessionId: sid, requestId: 'other-request-timeout', mode: 'queue', content: [{ type: 'text', text: 'blocking task' }],
  })
  const run = startCli(['exec', '--resume', sid, '--json', '--timeout', '600ms', 'queued forever'], { home: timeoutQueueHost.home })
  try {
    await waitUntil(() => timeoutQueueHost.prompts.length === 2, 5000)
    const exit = await run.exit
    assert.equal(exit.code, 124, run.stderr)
    assert.match(run.stderr, /仍在排队/u)
    assert.equal(run.stderr.includes('回合仍在运行中'), false)
    assert.equal(timeoutQueueHost.cancels.length, 0)
    assert.equal(timeoutQueueHost.sessions.get(sid).running, true)
    const lines = jsonLines(run.stdout)
    assert.equal(lines.at(-1).type, 'error')
    assert.equal(lines.at(-1).code, 'timeout')
    assert.equal(lines.some(item => ['final', 'message', 'turn_start'].includes(item.type)), false)
  } finally {
    if (run.child.exitCode === null) run.child.kill()
  }
} finally {
  await timeoutQueueHost.close()
}

const timeoutRunHost = await createFakeHost({ holdPrompt: true })
try {
  const sid = timeoutRunHost.sessionId
  const run = startCli(['exec', '--resume', sid, '--json', '--timeout', '600ms', 'running forever'], { home: timeoutRunHost.home })
  try {
    await waitUntil(() => timeoutRunHost.prompts.length === 1, 5000)
    assert.equal(await run.waitFor(() => run.stdout.includes('"type":"turn_start"'), 500), true,
      'the own turn should be bound before the timeout fires')
    const exit = await run.exit
    assert.equal(exit.code, 124, run.stderr)
    assert.match(run.stderr, /回合仍在运行中/u)
    assert.equal(timeoutRunHost.cancels.length, 0)
    assert.equal(timeoutRunHost.sessions.get(sid).running, true)
    const lines = jsonLines(run.stdout)
    assert.equal(lines.at(-1).type, 'error')
    assert.equal(lines.at(-1).code, 'timeout')
    assert.equal(lines.some(item => item.type === 'turn_end' || item.type === 'final'), false)
  } finally {
    if (run.child.exitCode === null) run.child.kill()
  }
} finally {
  await timeoutRunHost.close()
}

// A delayed opening snapshot can already contain the whole completed own turn
// after the 3s follow-ready wait. Snapshot records must feed the same tracker,
// not be skipped as merely a cursor reset.
const lateSnapshotHost = await createFakeHost({ holdSnapshotMs: 3200 })
try {
  const sid = lateSnapshotHost.sessionId
  const run = startCli(['exec', '--resume', sid, '--json', '--timeout', '800ms', 'complete in snapshot'], {
    home: lateSnapshotHost.home,
    timeout: 12_000,
  })
  try {
    const exit = await run.exit
    assert.equal(exit.code, 0, `stdout=${run.stdout}\nstderr=${run.stderr}`)
    const lines = jsonLines(run.stdout)
    assert.equal(lines.some(item => item.type === 'final' && item.text.includes('echo: complete in snapshot')), true)
    assert.equal(run.stderr.includes('仍在排队'), false)
    assert.equal(lateSnapshotHost.cancels.length, 0)
  } finally {
    if (run.child.exitCode === null) run.child.kill()
  }
} finally {
  await lateSnapshotHost.close()
}

console.log('OK — dsh-tui CLI: sessions, exec JSON/stdin, interactive rename/quit, lost-lease exit')
