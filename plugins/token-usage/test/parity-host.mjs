/**
 * Boot a scratch real DSH Web Host with a disposable probe bundle, create the
 * deterministic fixtures in its isolated DSH_HOME, and collect what the public
 * sessionPersistence.open(id, 'read') handle returns.
 *
 * The caller's environment is copied, but every DSH state location is replaced
 * by paths under one os.tmpdir() scratch directory. The scratch directory and
 * the Host process tree are always removed in finally. No user DSH_HOME or
 * session log is read.
 */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

function tail(text, limit = 1800) {
  return String(text || '').slice(-limit)
}

function redactUrls(text) {
  return String(text || '').replace(/https?:\/\/[^\s]+/gu, '[loopback-url]')
}

function errorInfo(error) {
  if (!error || typeof error !== 'object') return { name: 'Error', message: String(error) }
  return {
    name: typeof error.name === 'string' ? error.name : 'Error',
    code: typeof error.code === 'string' ? error.code : undefined,
    message: typeof error.message === 'string' ? error.message : String(error),
    stack: typeof error.stack === 'string' ? error.stack.slice(0, 4000) : undefined,
  }
}

function appendTail(previous, chunk) {
  return (previous + chunk).slice(-24_000)
}

export async function collectRealHostParity(options = {}) {
  const sourceEnv = options.env ?? process.env
  const nodeExe = sourceEnv.DSH_NODE_EXECUTABLE
  const installDir = sourceEnv.DSH_INSTALL_DIR
  if (!nodeExe || !installDir || !existsSync(nodeExe)) {
    return {
      ok: false,
      status: 'unavailable',
      message: 'DSH_INSTALL_DIR / DSH_NODE_EXECUTABLE 不可用，无法启动真实 DSH Host。',
    }
  }
  const cliBin = join(installDir, 'lib', 'bin.js')
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  const scratch = mkdtempSync(join(tmpdir(), 'dsh-token-parity-'))
  const home = join(scratch, 'home')
  const work = join(scratch, 'work')
  const agents = join(scratch, 'agents')
  const busHome = join(scratch, 'agent-bus')
  const probeDir = join(scratch, 'probe-bundle')
  const probeOut = join(scratch, 'probe.json')
  for (const dir of [home, work, agents, busHome, probeDir]) mkdirSync(dir, { recursive: true })

  try {
    copyFileSync(
      fileURLToPath(new URL('./parity-probe.mjs', import.meta.url)),
      join(probeDir, 'index.mjs'),
    )
    writeFileSync(join(probeDir, 'package.json'), `${JSON.stringify({
      name: '@local/dsh-token-parity-probe',
      version: '0.8.0',
      private: true,
      type: 'module',
      exports: { '.': './index.mjs' },
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }, null, 2)}\n`)
    writeFileSync(join(probeDir, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: token-parity-probe',
      "      name: './index.mjs'",
      '',
    ].join('\n'))

    const baseEnv = { ...sourceEnv }
    delete baseEnv.DSH_PROFILE
    delete baseEnv.DSH_PROFILE_DIR
    delete baseEnv.DSH_WEB_URL
    delete baseEnv.DSH_SESSION_ID
    const childEnv = {
      ...baseEnv,
      ELECTRON_RUN_AS_NODE: '1',
      DSH_HOME: home,
      DSH_AGENTS_HOME: agents,
      AGENT_BUS_HOME: busHome,
      DSH_PARITY_PROBE_OUT: probeOut,
      DSH_PARITY_CWD: work,
      DSH_PARITY_FIXTURES_URL: pathToFileURL(
        fileURLToPath(new URL('./parity-fixtures.mjs', import.meta.url)),
      ).href,
    }
    const run = (args, timeout = 180_000) => spawnSync(nodeExe, [cliBin, ...args], {
      cwd: repo,
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      env: childEnv,
      maxBuffer: 16 * 1024 * 1024,
    })

    let stage = 'init-profile'
    const init = run(['--profile', 'web', '--dump-config'])
    if (init.status !== 0) {
      return {
        ok: false,
        status: 'host-failed',
        stage,
        message: `init scratch web profile exited ${init.status}: ${tail(redactUrls(init.stderr || init.stdout || ''))}`,
      }
    }
    stage = 'add-probe'
    const add = run(['plugin', '--profile', 'web', 'add', probeDir])
    if (add.status !== 0) {
      return {
        ok: false,
        status: 'host-failed',
        stage,
        message: `add probe bundle exited ${add.status}: ${tail(redactUrls(add.stderr || add.stdout || ''))}`,
      }
    }

    stage = 'boot-host'
    let child
    let stdout = ''
    let stderr = ''
    let spawnError
    let timedOut = false
    try {
      child = spawn(nodeExe, [cliBin, '--profile', 'web', '--no-open', '--port', '0'], {
        cwd: repo,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', chunk => { stdout = appendTail(stdout, chunk) })
      child.stderr.on('data', chunk => { stderr = appendTail(stderr, chunk) })
      child.on('error', error => { spawnError = error })

      const deadline = Date.now() + (options.timeoutMs ?? 150_000)
      while (!existsSync(probeOut) && child.exitCode === null && spawnError === undefined && Date.now() < deadline) {
        await sleep(150)
      }
      if (spawnError) {
        return {
          ok: false,
          status: 'host-failed',
          stage,
          message: `Web Host spawn error: ${spawnError.message}`,
        }
      }
      if (!existsSync(probeOut)) {
        timedOut = Date.now() >= deadline
        return {
          ok: false,
          status: 'host-failed',
          stage: timedOut ? 'wait-probe-timeout' : 'wait-probe-exit',
          message: timedOut ? '真实 Web Host 在时限内没有写出 probe 结果'
            : `Web Host 在 probe 写出结果前退出（exit ${String(child.exitCode)}）: ${tail(redactUrls(stderr || stdout))}`,
          diagnostics: {
            exitCode: child.exitCode,
            stderrTail: tail(redactUrls(stderr)),
            stdoutTail: tail(redactUrls(stdout)),
          },
        }
      }
      let probe
      try {
        probe = JSON.parse(readFileSync(probeOut, 'utf8'))
      } catch (error) {
        return {
          ok: false,
          status: 'probe-failed',
          stage: 'read-probe-result',
          message: `probe 结果不可解析: ${errorInfo(error).message}`,
          diagnostics: { stderrTail: tail(redactUrls(stderr)) },
        }
      }
      if (probe?.ok !== true) {
        return {
          ok: false,
          status: 'probe-failed',
          stage: typeof probe?.stage === 'string' ? probe.stage : 'probe',
          probe,
          message: `probe 报告失败: ${probe?.error?.message ?? 'unknown error'}`,
          diagnostics: { stderrTail: tail(redactUrls(stderr)) },
        }
      }
      // The caller may read the scratch physical log here; the directory is
      // removed by this function's finally as soon as the callback settles.
      let collected
      if (typeof options.beforeCleanup === 'function') {
        stage = 'inspect-physical-log'
        try {
          collected = await options.beforeCleanup({
            probe,
            scratch: { root: scratch, home, work },
          })
        } catch (error) {
          return {
            ok: false,
            status: 'raw-read-failed',
            stage,
            message: `读取 scratch 物理日志失败: ${errorInfo(error).message}`,
            error: errorInfo(error),
            diagnostics: { stderrTail: tail(redactUrls(stderr)) },
          }
        }
      }
      return {
        ok: true,
        probe,
        collected,
        diagnostics: { stderrTail: tail(redactUrls(stderr)) },
      }
    } finally {
      if (child !== undefined && child.exitCode === null) {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        } else {
          child.kill('SIGTERM')
          await sleep(1000)
          if (child.exitCode === null) child.kill('SIGKILL')
        }
        for (let attempt = 0; attempt < 60 && child.exitCode === null; attempt += 1) await sleep(100)
      }
      // The Host stdout/stderr streams may still deliver their final chunks.
      if (child !== undefined) child.stdout?.destroy()
      if (child !== undefined) child.stderr?.destroy()
    }
  } catch (error) {
    return {
      ok: false,
      status: 'host-error',
      message: `${errorInfo(error).name}: ${errorInfo(error).message}`,
      error: errorInfo(error),
    }
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    } catch (error) {
      // Do not hide the probe outcome; record cleanup failure on the returned object is
      // not possible from finally, so leave a stderr diagnostic only when this throws.
      console.error(`WARN scratch 清理失败: ${error?.code || error?.message || error}`)
    }
  }
}
