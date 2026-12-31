/**
 * Client transport/presentation contract checks. The browser module is loaded
 * through window.__ModuleLoader__, so this is a static syntax + wiring check
 * rather than a React render test.
 * Run: node plugins/token-usage/test/client.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(resolve(root, 'client.js'), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

try {
  // Syntax check without executing the browser module wrapper.
  new Function(source)
  check(true, 'client bundle parses as JavaScript')
} catch (error) {
  check(false, `client bundle syntax: ${error?.message || error}`)
}
check(!/\bsetInterval\s*\(/u.test(source), 'client has no polling interval')
check(!source.includes('api-session/status'), 'client does not guess completion from api-session/status')
check(!source.includes('api-session/activity'), 'client does not subscribe to api-session/activity fallback')
check(!source.includes('REVISION_POLL_MS') && !source.includes('/dsh-token-usage/revision'), 'client no longer polls the revision route')
check(source.includes("const ROUTE_EVENTS = '/dsh-token-usage/events'"), 'client targets the authenticated SSE route')
check(source.includes('new EventSource(ROUTE_EVENTS)') && source.includes('source.close()'), 'client opens and closes its EventSource connection')
check(source.includes("ctx.remote.$on('turn/end', requestRefresh)"), 'durable turn/end still triggers a visible refresh')
check(source.includes("document.addEventListener('visibilitychange', onVisible)"), 'visibility return still refreshes the panels')
check(source.includes('clearTimeout(refreshTimer)'), 'debounced refresh timer is cleaned on unload')
check(source.includes("const ROUTE_RETRY = '/dsh-token-usage/retry'")
  && source.includes("const ROUTE_REBUILD = '/dsh-token-usage/rebuild'")
  && source.includes('postUsageAction(ROUTE_RETRY)') && source.includes('postUsageAction(ROUTE_REBUILD)'),
'client exposes retry and rebuild actions over POST JSON routes')
check(source.includes('function ScanStatus(') && source.includes("h(ScanStatus, { key: 'status', data, label, inline: true })")
  && source.includes("h(ScanStatus, { key: 'scan-status', data, label })"),
'both bottom strip and main panel render the shared scan status/actions')
check(source.includes("label('scanFailed')") && source.includes("label('scanPartial')") && source.includes("label('scanFailedAt')"),
'client presents failed/partial states and failure time')
check(source.includes("label('unattributed')") && source.includes('unattributedAttempts'),
'client presents the unattributed attempt count separately')
check(source.includes("label('rebuild')") && source.includes("label('remapHint')"), 'client presents the rebuild action next to remapNeeded')
check(source.includes("source.addEventListener('revision', onRevision)"), 'client consumes named SSE revision frames')
check(source.includes('function localDayKey(') && source.includes('function msUntilNextLocalMidnight(')
  && source.includes('const DAY_WATCH_MAX_MS = 60_000') && source.includes('let dayTimer'),
'client schedules local-midnight refreshes with a bounded timezone/DST health check')
check(!source.includes('86_400_000') && !source.includes('24 * 60 * 60 * 1000')
  && source.includes('clearTimeout(dayTimer)'),
'client does not use a fixed 24h timer for day boundaries and clears its day timer')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — token-usage client uses authenticated SSE + turn/end/visibility/local-midnight refresh, cleans timers/SSE, and renders scan/retry/rebuild/unattributed state')
