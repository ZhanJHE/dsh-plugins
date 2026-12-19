#!/usr/bin/env node
/**
 * Real-browser smoke for the installed plugin bundle.
 *
 * Boots an isolated Web profile, authenticates the launch URL in Chromium and
 * checks that the UI and the control-panel/memory panels render without page
 * errors. Needs DSH_INSTALL_DIR and DSH_NODE_EXECUTABLE like verify:runtime.
 * Run: npm run verify:browser
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nodeExe = process.env.DSH_NODE_EXECUTABLE
const installDir = process.env.DSH_INSTALL_DIR
const cliBin = installDir ? join(installDir, 'lib', 'bin.js') : null
if (!nodeExe || !cliBin || !existsSync(nodeExe)) {
  console.log('SKIP — no DSH installation in this environment (DSH_INSTALL_DIR / DSH_NODE_EXECUTABLE absent)')
  process.exit(0)
}

const scratch = mkdtempSync(join(tmpdir(), 'dsh-browser-verify-'))
const home = join(scratch, 'home')
const busHome = join(scratch, 'agent-bus')
mkdirSync(home, { recursive: true })
mkdirSync(busHome, { recursive: true })
const baseEnv = { ...process.env }
for (const key of ['DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_WEB_URL', 'DSH_SESSION_ID']) delete baseEnv[key]
const env = { ...baseEnv, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, AGENT_BUS_HOME: busHome }
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const sleep = ms => new Promise(done => setTimeout(done, ms))

function runCli(args, timeout = 180_000) {
  return spawnSync(nodeExe, [cliBin, ...args], {
    cwd: repo, encoding: 'utf8', timeout, windowsHide: true, env,
  })
}

let child
let browser
try {
  const init = runCli(['--profile', 'web', '--dump-config'])
  check(init.status === 0, `scratch profile init failed: ${(init.stderr || init.stdout || '').slice(-500)}`)
  if (init.status === 0) {
    const add = runCli(['plugin', '--profile', 'web', 'add', repo])
    check(add.status === 0, `plugin add failed: ${(add.stderr || add.stdout || '').slice(-800)}`)
  }
  if (failures.length === 0) {
    child = spawn(nodeExe, [cliBin, '--profile', 'web', '--no-open', '--port', '0'], {
      cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    let launchUrl
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline && child.exitCode === null) {
      const match = /dsh web:\s*(https?:\/\/\S+)/u.exec(stdout)
      if (match !== null) { launchUrl = match[1]; break }
      await sleep(250)
    }
    check(launchUrl !== undefined, `web host did not print a URL: ${stderr.slice(-800)} ${stdout.slice(-300)}`)
    if (launchUrl !== undefined) {
      browser = await chromium.launch({ channel: 'chrome', headless: true })
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
      const pageErrors = []
      const consoleErrors = []
      page.on('pageerror', error => pageErrors.push(String(error)))
      page.on('console', message => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })
      const response = await page.goto(launchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      check(response !== null && response.status() < 400, `launch URL failed with HTTP ${response?.status()}`)
      await page.waitForTimeout(5000)
      const text = await page.locator('body').innerText().catch(() => '')
      const buttons = await page.locator('button').allTextContents().catch(() => [])
      const ariaLabels = await page.locator('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label')).filter(Boolean)).catch(() => [])
      const accessibleText = `${text}\n${buttons.join('\n')}\n${ariaLabels.join('\n')}`
      if (process.env.DSH_BROWSER_DEBUG === '1') {
        console.log('BROWSER_TEXT ' + accessibleText.slice(0, 3000).replace(/\s+/gu, ' '))
        console.log('VISIBLE_BUTTONS ' + JSON.stringify(await page.locator('button:visible').allTextContents()))
        console.log('DIALOGS ' + JSON.stringify(await page.locator('[role="dialog"]:visible').allTextContents()))
        console.log('DIALOG_HTML ' + String(await page.locator('[role="dialog"]:visible').first().innerHTML().catch(() => '')).slice(0, 3000))
      }
      check(text.trim() !== '', 'the authenticated Web UI rendered an empty body')
      check(accessibleText.includes('插件包选项') || accessibleText.includes('Plugin suite') || accessibleText.includes('ZhanJH'),
        `rendered UI does not expose the suite controls; text sample: ${accessibleText.slice(0, 400)}`)
      const suiteEntry = page.locator('button:visible').filter({ hasText: '插件包选项' }).first()
      // The first-run preview notice is product onboarding, not this suite.
      // Invoke the native button click so the smoke is independent of whether
      // that notice is currently blocking pointer hit-testing.
      await suiteEntry.evaluate(element => element.click())
      await page.waitForTimeout(1500)
      const panelText = await page.locator('body').innerText().catch(() => '')
      check(panelText.includes('智能体记忆'), 'control panel did not render the memory module')
      check(panelText.includes('memory.json'), 'memory editor did not render its independent storage description')
      check(panelText.includes('提示词段落'), 'memory editor did not render the prompt-section budget')
      await page.screenshot({ path: join(scratch, 'home.png') }).catch(() => {})
      check(pageErrors.length === 0, `page errors: ${pageErrors.slice(0, 3).join(' | ')}`)
      check(consoleErrors.length === 0, `console errors: ${consoleErrors.slice(0, 3).join(' | ')}`)
      await browser.close()
      browser = undefined
    }
  }
} finally {
  if (browser !== undefined) await browser.close().catch(() => {})
  if (child !== undefined && child.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else {
      child.kill('SIGTERM')
      await sleep(1000)
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    for (let attempt = 0; attempt < 40 && child.exitCode === null; attempt += 1) await sleep(100)
  }
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — real Chromium loaded the isolated DSH Web UI, opened 插件包选项 and rendered the memory editor without page or console errors')
