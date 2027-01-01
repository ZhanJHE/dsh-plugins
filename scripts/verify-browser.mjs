#!/usr/bin/env node
/**
 * Real-browser smoke for the installed plugin bundle.
 *
 * Boots an isolated Web profile, authenticates the launch URL in Chromium and
 * checks that the UI and the remaining suite entries render without page or
 * activation errors. Needs DSH_INSTALL_DIR and DSH_NODE_EXECUTABLE like verify:runtime.
 * Run: npm run verify:browser
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import {
  dshEnvironment,
  missingDshExitCode,
  packBundle,
  requireDshRequested,
} from './verify-common.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const required = requireDshRequested()
const { nodeExe, cliBin, available } = dshEnvironment()
if (!available) process.exit(missingDshExitCode(required, 'verify:browser'))

const scratch = mkdtempSync(join(tmpdir(), 'dsh-browser-verify-'))
const home = join(scratch, 'home')
mkdirSync(home, { recursive: true })
const baseEnv = { ...process.env }
for (const key of ['DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_WEB_URL', 'DSH_SESSION_ID']) delete baseEnv[key]
const env = { ...baseEnv, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home }
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const sleep = ms => new Promise(done => setTimeout(done, ms))
const ACTIVATION_WARNING = /did not activate|pending\s*\(waiting for services?|waiting for services?:|is waiting for activation|\bis pending\b.*(?:service|inject|activation)/iu

/**
 * DSH's scratch profile can show the preview notice followed by a sign-in
 * dialog. Both block pointer events for a short, variable amount of time, so
 * dismiss whichever dialog is visible until none remains.
 */
async function dismissOverlays(page) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const dialogs = page.locator('[role="dialog"]:visible')
    const count = await dialogs.count().catch(() => 0)
    if (count === 0) return true
    let handled = false
    for (let index = 0; index < count; index += 1) {
      const dialog = dialogs.nth(index)
      const text = await dialog.innerText().catch(() => '')
      if (/预览版说明|Preview/iu.test(text)) {
        const button = dialog.getByRole('button', { name: /^(继续|Continue)$/u }).first()
        if (await button.isVisible().catch(() => false) && await button.isEnabled().catch(() => false)) {
          await button.click()
          handled = true
          break
        }
      }
      const closed = await dialog.evaluate(element => {
        const button = [...element.querySelectorAll('button[aria-label]')]
          .find(item => /^(关闭|Close)$/u.test(item.getAttribute('aria-label') ?? '') && item.getClientRects().length > 0)
        if (!button) return false
        button.click()
        return true
      }).catch(() => false)
      if (closed) {
        handled = true
        break
      }
    }
    if (!handled) await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }
  return (await page.locator('[role="dialog"]:visible').count().catch(() => 0)) === 0
}

function runCli(args, timeout = 180_000) {
  return spawnSync(nodeExe, [cliBin, ...args], {
    cwd: repo, encoding: 'utf8', timeout, windowsHide: true, env,
  })
}

let child
let browser
try {
  let tarball
  try {
    tarball = packBundle(repo, join(scratch, 'pack'))
  } catch (error) {
    failures.push(`npm pack failed: ${error.message}`)
  }
  const init = runCli(['--profile', 'web', '--dump-config'])
  check(init.status === 0, `scratch profile init failed: ${(init.stderr || init.stdout || '').slice(-500)}`)
  if (init.status === 0 && tarball !== undefined) {
    const add = runCli(['plugin', '--profile', 'web', 'add', tarball])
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
      const consoleWarnings = []
      page.on('pageerror', error => pageErrors.push(String(error)))
      page.on('console', message => {
        if (message.type() === 'error') consoleErrors.push(message.text())
        else if (message.type() === 'warning') consoleWarnings.push(message.text())
      })
      const response = await page.goto(launchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      check(response !== null && response.status() < 400, `launch URL failed with HTTP ${response?.status()}`)
      await page.waitForTimeout(5000)
      const text = await page.locator('body').innerText().catch(() => '')
      const buttons = await page.locator('button').allTextContents().catch(() => [])
      const ariaLabels = await page.locator('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label')).filter(Boolean)).catch(() => [])
      const titleAttributes = await page.locator('[title]').evaluateAll(items => items.map(item => item.getAttribute('title')).filter(Boolean)).catch(() => [])
      const accessibleText = `${text}\n${buttons.join('\n')}\n${ariaLabels.join('\n')}\n${titleAttributes.join('\n')}`
      const relayEntryVisible = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll('button, [role="button"], a, [aria-label], [title]')]
        const isVisible = node => {
          const rect = node.getBoundingClientRect()
          if (rect.width <= 0 || rect.height <= 0) return false
          const style = getComputedStyle(node)
          return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'
        }
        return nodes.some(node => {
          if (!isVisible(node)) return false
          return [node.textContent, node.getAttribute('aria-label'), node.getAttribute('title')]
            .some(value => typeof value === 'string' && (value.includes('远程中转') || value.includes('Remote relay')))
        })
      })
      if (process.env.DSH_BROWSER_DEBUG === '1') {
        console.log('BROWSER_TEXT ' + accessibleText.slice(0, 3000).replace(/\s+/gu, ' '))
        console.log('VISIBLE_BUTTONS ' + JSON.stringify(await page.locator('button:visible').allTextContents()))
        console.log('DIALOGS ' + JSON.stringify(await page.locator('[role="dialog"]:visible').allTextContents()))
        console.log('DIALOG_HTML ' + String(await page.locator('[role="dialog"]:visible').first().innerHTML().catch(() => '')).slice(0, 3000))
        console.log('CONSOLE_WARNINGS ' + JSON.stringify(consoleWarnings.slice(0, 10)))
      }
      check(text.trim() !== '', 'the authenticated Web UI rendered an empty body')
      check(relayEntryVisible, 'sidebar/UI does not expose the remote-relay entry (远程中转 / Remote relay)')

      // Dismiss the preview notice and the scratch profile's sign-in dialog
      // before opening the suite entries and their panels.
      check(await dismissOverlays(page), 'preview/sign-in overlays blocked the Web UI')

      const relayButton = page.locator('button').filter({ hasText: /远程中转|Remote relay/u }).first()
      check(await relayButton.isVisible().catch(() => false), 'remote-relay sidebar button is clickable')
      let relayPanelText = ''
      if (await relayButton.isVisible().catch(() => false)) {
        await relayButton.click()
        await page.waitForTimeout(800)
        relayPanelText = await page.locator('body').innerText().catch(() => '')
        if (process.env.DSH_BROWSER_DEBUG === '1') console.log('RELAY_PANEL_TEXT ' + relayPanelText.replace(/\s+/gu, ' ').slice(0, 2500))
        check(relayPanelText.includes('本页是只读镜像') && /dsh-remote(?:\.cmd)?/u.test(relayPanelText),
          'remote-relay panel opens and renders its read-only connection view')
      }

      // Open the token-usage main panel through its real sidebar button. This
      // exercises the Client render path and its authenticated today fetch.
      const tokenButton = page.locator('button').filter({ hasText: /^(Token 用量|Token usage)$/u }).first()
      check(await tokenButton.isVisible().catch(() => false), 'token-usage sidebar button is visible')
      if (await tokenButton.isVisible().catch(() => false)) {
        await tokenButton.click()
        await page.waitForTimeout(800)
        const tokenPanelText = await page.locator('body').innerText().catch(() => '')
        if (process.env.DSH_BROWSER_DEBUG === '1') console.log('TOKEN_PANEL_TEXT ' + tokenPanelText.replace(/\s+/gu, ' ').slice(0, 1600))
        check(/模型排行|By model/u.test(tokenPanelText), 'token-usage main panel renders its model ranking')
      }

      // Open the project-memory main panel and verify the real Client render
      // path, including its settings/project tabs and auto-saved visibility.
      const projectButton = page.locator('button').filter({ hasText: /^(项目与记忆|Project & Memory)$/u }).first()
      check(await projectButton.isVisible().catch(() => false), 'project-memory sidebar button is visible')
      if (await projectButton.isVisible().catch(() => false)) {
        await projectButton.click()
        await page.waitForTimeout(1200)
        const projectPanelText = await page.locator('body').innerText().catch(() => '')
        if (process.env.DSH_BROWSER_DEBUG === '1') console.log('PROJECT_MEMORY_PANEL_TEXT ' + projectPanelText.replace(/\s+/gu, ' ').slice(0, 2200))
        check(/按工作区自动推导项目/u.test(projectPanelText)
          && /全部自动保存/u.test(projectPanelText),
          'project-memory panel opens and renders its workspace-derived project view')
        check(/记忆/u.test(projectPanelText) && /待确认/u.test(projectPanelText)
          && /项目设置/u.test(projectPanelText) && /内容索引/u.test(projectPanelText)
          && /活动/u.test(projectPanelText) && /设置/u.test(projectPanelText),
          'project-memory panel exposes its six tabs')
      }

      // Open DSH's own Plugins page and verify the bundle overview and the
      // project-memory global settings page contributed through the
      // plugin-manager bundle/row configuration slots.
      const pluginsEntry = page.locator('button').filter({ hasText: /^(插件|Plugins)$/u }).first()
      check(await pluginsEntry.isVisible().catch(() => false), 'Plugins page entry is visible')
      if (await pluginsEntry.isVisible().catch(() => false)) {
        await pluginsEntry.click()
        await page.waitForTimeout(1200)
        const pluginsPageText = await page.locator('body').innerText().catch(() => '')
        if (process.env.DSH_BROWSER_DEBUG === '1') {
          console.log('PLUGINS_PAGE_TEXT ' + pluginsPageText.replace(/\s+/gu, ' ').slice(0, 3500))
          console.log('PLUGINS_PAGE_BUTTONS ' + JSON.stringify(await page.locator('button:visible').allTextContents()))
          console.log('PLUGINS_PAGE_TABS ' + JSON.stringify(await page.locator('[role="tab"]:visible').allTextContents()))
        }
        check(/已安装|Installed/u.test(pluginsPageText) && /ZhanJH(?:的插件包| plugin suite)/u.test(pluginsPageText),
          'Plugins page lists the installed ZhanJH bundle')
        const bundleEntry = page.locator('button, [role="button"], [role="option"], a, [tabindex="0"]')
          .filter({ hasText: /ZhanJH(?:的插件包| plugin suite)/u }).first()
        check(await bundleEntry.isVisible().catch(() => false), 'installed ZhanJH bundle entry is clickable')
        if (await bundleEntry.isVisible().catch(() => false)) {
          await bundleEntry.click()
          await page.waitForTimeout(1500)
          const detailText = await page.locator('body').innerText().catch(() => '')
          if (process.env.DSH_BROWSER_DEBUG === '1') {
            console.log('PLUGINS_DETAIL_TEXT ' + detailText.replace(/\s+/gu, ' ').slice(0, 3500))
            console.log('PLUGINS_DETAIL_TABS ' + JSON.stringify(await page.locator('[role="tab"]:visible').allTextContents()))
          }
          check(/项目与记忆全局设置|Project & Memory global settings/u.test(detailText),
            'bundle Settings tab renders the project-memory global settings form')
          check(/自动提取|Auto-extract/u.test(detailText) && /项目内自动保存|auto-save/u.test(detailText),
            'bundle settings form exposes extraction and auto-save controls')
          const settingsSave = await page.locator('[data-suite-settings-save]').first().isVisible().catch(() => false)
          check(settingsSave, 'bundle settings form renders its save control')
          if (settingsSave) {
            await page.locator('[data-suite-settings-save]').first().click()
            await page.waitForTimeout(1200)
            const savedText = await page.locator('body').innerText().catch(() => '')
            check(/插件设置已保存|Plugin settings saved/u.test(savedText),
              'bundle settings save writes through the project-memory API')
          }
          const overviewTab = page.locator('[role="tab"]:visible')
            .filter({ hasText: /^(概述|Overview)$/u }).first()
          if (await overviewTab.isVisible().catch(() => false)) {
            await overviewTab.click()
            await page.waitForTimeout(1200)
            const overviewText = await page.locator('body').innerText().catch(() => '')
            if (process.env.DSH_BROWSER_DEBUG === '1') {
              console.log('PLUGINS_OVERVIEW_TEXT ' + overviewText.replace(/\s+/gu, ' ').slice(0, 2500))
            }
            const previewImage = await page.evaluate(() => [...document.querySelectorAll('img')]
              .some(image => /ZhanJH.*(?:设置界面预览|settings preview)/u.test(image.getAttribute('alt') || '')))
            check(previewImage, 'bundle Overview tab loads the localized preview image')
          } else {
            // DSH 0.3 renders the bundle detail as a single page without the
            // unified Settings/Overview tabs; its title + description remain
            // the overview text and the contributed settings form stays inline.
            check(/面向 DeepSeek Harness|Plugin suite for DeepSeek Harness/u.test(detailText),
              'older Plugins detail shows the bundle overview description')
          }
        }
      }

      // A live authenticated Browser fetch proves the token Host actually
      // activated; merely having no console error is not enough.
      const tokenToday = await page.evaluate(async () => {
        const response = await fetch('/dsh-token-usage/today', {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        let body = null
        try { body = await response.json() } catch { /* not JSON */ }
        return {
          status: response.status,
          snapshot: body !== null && typeof body === 'object' && body.ok !== false
            && typeof body.day === 'string' && body.scan !== undefined,
          keys: body && typeof body === 'object' ? Object.keys(body).slice(0, 12) : [],
          failure: body && typeof body === 'object' ? (body.error ?? body.code ?? null) : null,
        }
      }).catch(error => ({ status: 0, snapshot: false, keys: [], failure: String(error?.message || error) }))
      check(tokenToday.status === 200, `authenticated /dsh-token-usage/today answered HTTP ${tokenToday.status}`)
      check(tokenToday.snapshot === true,
        `authenticated /dsh-token-usage/today did not return a token snapshot: status=${tokenToday.status} keys=${JSON.stringify(tokenToday.keys)} failure=${String(tokenToday.failure)}`)

      const relayStatus = await page.evaluate(async () => {
        const response = await fetch('/ck-suite/remote-relay?status=1', {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        let body = null
        try { body = await response.json() } catch { /* not JSON */ }
        return { status: response.status, ok: body !== null && typeof body === 'object' && body.ok === true }
      }).catch(error => ({ status: 0, ok: false, failure: String(error?.message || error) }))
      check(relayStatus.status === 200 && relayStatus.ok === true,
        `authenticated /ck-suite/remote-relay?status=1 answered HTTP ${relayStatus.status}`)
      const projectStatus = await page.evaluate(async () => {
        const response = await fetch('/project-memory/api', {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        let body = null
        try { body = await response.json() } catch { /* not JSON */ }
        return {
          status: response.status,
          ok: body !== null && typeof body === 'object' && body.ok === true
            && Array.isArray(body.projects) && Array.isArray(body.memories),
        }
      }).catch(error => ({ status: 0, ok: false, failure: String(error?.message || error) }))
      check(projectStatus.status === 200 && projectStatus.ok === true,
        `authenticated /project-memory/api answered HTTP ${projectStatus.status}`)
      for (const path of ['/follow-up/api', '/generative-ui/api']) {
        const ledgerStatus = await page.evaluate(async target => {
          const response = await fetch(target, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          let body = null
          try { body = await response.json() } catch { /* not JSON */ }
          return {
            status: response.status,
            ok: body !== null && typeof body === 'object' && body.ok === true
              && typeof body.usage?.totalTokens === 'number' && body.record === null,
          }
        }, path).catch(error => ({ status: 0, ok: false, failure: String(error?.message || error) }))
        check(ledgerStatus.status === 200 && ledgerStatus.ok === true,
          `authenticated ${path} answered HTTP ${ledgerStatus.status}`)
      }
      await page.screenshot({ path: join(scratch, 'home.png') }).catch(() => {})
      check(pageErrors.length === 0, `page errors: ${pageErrors.slice(0, 3).join(' | ')}`)
      check(consoleErrors.length === 0, `console errors: ${consoleErrors.slice(0, 3).join(' | ')}`)
      const activationConsoleWarnings = consoleWarnings.filter(warning => ACTIVATION_WARNING.test(warning))
      check(activationConsoleWarnings.length === 0,
        `browser console reported inactive plugins: ${activationConsoleWarnings.slice(0, 3).join(' | ')}`)
      const activationHostWarnings = stderr.split(/\r?\n/u).filter(line => ACTIVATION_WARNING.test(line))
      check(activationHostWarnings.length === 0,
        `web host stderr reported activation warnings: ${activationHostWarnings.slice(0, 3).join(' | ')}`)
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
console.log('OK — real Chromium loaded the isolated DSH Web UI, opened the remote-relay read-only panel, project-memory panel and Plugins detail/settings views, and authenticated token-usage/relay/project-memory/follow-up/generative-ui routes without page errors, console errors or inactive-plugin warnings')
