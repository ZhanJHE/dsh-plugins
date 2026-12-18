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

console.log('OK — dsh-tui CLI: sessions, exec JSON/stdin, interactive rename/quit, lost-lease exit')
