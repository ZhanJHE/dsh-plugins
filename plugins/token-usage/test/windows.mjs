/**
 * R13/R15: every stats window is selected by one injectable clock and local
 * midnight. Unattributed attempts are dated by event day, never by a legacy
 * Session scalar. Runs at different fixed dates, local-day boundaries and
 * timezones (including US DST days).
 * Run: node plugins/token-usage/test/windows.mjs
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRoutes } from '../routes.js'
import { dayKeyOf, dayKeyShift } from '../scan.js'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function localNoon(year, month, day) {
  return new Date(year, month - 1, day, 12, 0, 0, 0).getTime()
}

function endpointMap() {
  return {
    keyOf: provider => provider,
    facts: key => ({ key, label: key, address: null, addressKnown: false, providers: [key] }),
    entries: () => ({}),
    fingerprint: () => 'windows-fp',
  }
}

function makeState(baseDay) {
  const days = new Map()
  const unattributedDays = {}
  // Cover data before and after every tested date so each window is exactly
  // full rather than accidentally clipped at the fixture edge.
  for (let offset = -400; offset <= 30; offset += 1) {
    const day = dayKeyShift(baseDay, offset)
    days.set(`${day}\tp1\tm1`, { m: 1, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 })
    days.set(`${day}\tunknown\tunknown`, { m: 2, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 })
    unattributedDays[day] = 1
  }
  const scalar = Object.values(unattributedDays).reduce((sum, count) => sum + count, 0)
  return {
    sessions: new Map([['s1', {
      days,
      unattributedAttempts: scalar,
      unattributedDays,
      unattributedUndated: 0,
    }]]),
    scanning: false,
    updatedAt: 1,
    revision: 5,
    signal: 1,
    remapNeeded: false,
    scan: { status: 'ok' },
  }
}

function makeRoutes(state, clock) {
  return createRoutes(null, {
    state,
    endpoints: endpointMap(),
    sessionQuery: { async readSession() { return { events: [], inheritedEventCount: 0 } } },
    now: () => clock.value,
  })
}

function sumPointTotals(snapshot) {
  return snapshot.points.reduce((sum, point) => sum + point.total, 0)
}

function verifyWindows(label, baseDay, clockValue, state, routes) {
  clockValue.value = localNoon(Number(baseDay.slice(0, 4)), Number(baseDay.slice(5, 7)), Number(baseDay.slice(8, 10)))
  const today = routes.snapshotToday()
  check(today.day === baseDay, `${label}: today uses the injected local day`)
  check(today.total === 3 && today.unattributed.tokens === 2 && today.unattributed.requests === 1,
    `${label}: today totals include attributed and unattributed buckets`)
  check(today.unattributedAttempts === 1 && today.unattributedScope === 'today',
    `${label}: today's unattributed count is only the event's own day`)
  check(today.models.length === 1 && today.models[0].model === 'm1'
    && today.sources.length === 1 && today.sources[0].key === 'p1',
  `${label}: unknown models/endpoints stay out of rankings`)

  for (const count of [7, 30, 90, 180, 365]) {
    const from = dayKeyShift(baseDay, -(count - 1))
    const outside = dayKeyShift(baseDay, -count)
    const history = routes.snapshotHistory(count)
    const sources = routes.snapshotSources(count)
    check(history.days === count && history.from === from && history.to === baseDay
      && history.points.length === count && history.points[0].date === from
      && history.points[history.points.length - 1].date === baseDay,
    `${label}: history ${count}-day window endpoints are exact`)
    check(sources.days === count && sources.from === from && sources.to === baseDay
      && sources.points.length === count && sources.points[0].date === from
      && sources.points[sources.points.length - 1].date === baseDay,
    `${label}: sources ${count}-day window endpoints are exact`)
    check(history.totals.total === 3 * count && history.totals.requests === 2 * count
      && sources.totals.total === 3 * count && sources.totals.requests === 2 * count,
    `${label}: ${count}-day token/request totals include the full window`)
    check(history.unattributedAttempts === count && sources.unattributedAttempts === count,
      `${label}: ${count}-day unattributed attempts respect the window boundary`)
    check(sumPointTotals(history) === history.totals.total && sumPointTotals(sources) === sources.totals.total,
      `${label}: ${count}-day daily points conserve the window total`)
    check(!history.points.some(point => point.date === outside)
      && !sources.points.some(point => point.date === outside),
    `${label}: ${count}-day window excludes the day just outside`)
    check(history.unattributedUndated === 0 && history.unattributedUnavailable === 0,
      `${label}: ${count}-day window reports no undated/unavailable attempts`)
  }
  const single = routes.snapshotHistory(1)
  check(single.from === baseDay && single.to === baseDay && single.unattributedAttempts === 1,
    `${label}: 1-day window contains only today`)
  const audit = routes.snapshotAudit()
  check(audit.unattributedAttemptsScope === 'all-time'
    && audit.unattributedAttemptsAllTime === audit.unattributedAttempts
    && audit.unattributedAttempts > 1,
  `${label}: audit global diagnostic is explicitly all-time, not today's window`)
}

function verifyMidnight(label, baseDay, y, m, d) {
  const state = makeState(baseDay)
  const clock = { value: 0 }
  const routes = makeRoutes(state, clock)
  const midnight = new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
  clock.value = midnight
  const atMidnight = routes.snapshotToday()
  check(atMidnight.day === baseDay, `${label}: local midnight starts the fixed day`)
  clock.value = midnight - 1
  const beforeMidnight = routes.snapshotToday()
  check(beforeMidnight.day === dayKeyShift(baseDay, -1) && beforeMidnight.day !== atMidnight.day,
    `${label}: one millisecond before local midnight is still the previous day`)
  check(beforeMidnight.unattributedAttempts === 1 && beforeMidnight.total === 3,
    `${label}: the previous local day still gets its own dated usage`)
}

function verifyLegacyScalar(label) {
  const baseDay = dayKeyOf(localNoon(2027, 6, 15))
  const clock = { value: localNoon(2027, 6, 15) }
  const state = {
    sessions: new Map([
      ['legacy', {
        days: new Map([[`${baseDay}\tunknown\tunknown`, { m: 2, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 }]]),
        unattributedAttempts: 4,
      }],
      ['mismatch', {
        days: new Map([[`${baseDay}\tp1\tm1`, { m: 1, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 }]]),
        unattributedAttempts: 5,
        unattributedDays: { [baseDay]: 2 },
        unattributedUndated: 0,
      }],
      ['undated', {
        days: new Map([[`${baseDay}\tp1\tm1`, { m: 1, h: 0, o: 0, cw: 0, ic: 0, oc: 0, n: 1 }]]),
        unattributedAttempts: 3,
        unattributedDays: { [baseDay]: 1 },
        unattributedUndated: 2,
      }],
    ]),
    scanning: false,
    updatedAt: 1,
    revision: 2,
    signal: 1,
    remapNeeded: false,
    scan: { status: 'ok' },
  }
  const routes = makeRoutes(state, clock)
  const today = routes.snapshotToday()
  check(today.unattributedAttempts === 1 && today.unattributedUnavailable === 9,
    `${label}: legacy scalar is unavailable, never attributed to today`)
  check(today.unattributedUndated === 2, `${label}: undated attempts are reported separately`)
  const history = routes.snapshotHistory(7)
  const sources = routes.snapshotSources(7)
  check(history.unattributedAttempts === 1 && sources.unattributedAttempts === 1,
    `${label}: every window counts only dated buckets from valid Sessions`)
  check(history.unattributedUnavailable === 9 && history.unattributedUndated === 2
    && sources.unattributedUnavailable === 9 && sources.unattributedUndated === 2,
  `${label}: window snapshots expose legacy/unavailable and undated counters`)
  check(routes.snapshotAudit().unattributedAttempts === 12,
    `${label}: audit keeps the clearly separate all-time diagnostic`)
}

function runSuite() {
  const dates = [
    [2027, 1, 1],
    [2027, 3, 14],
    [2027, 6, 15],
    [2027, 11, 7],
    [2027, 12, 31],
  ]
  for (const [year, month, day] of dates) {
    const baseTime = localNoon(year, month, day)
    const baseDay = dayKeyOf(baseTime)
    const state = makeState(baseDay)
    const clock = { value: baseTime }
    const routes = makeRoutes(state, clock)
    verifyWindows(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, baseDay, clock, state, routes)
    verifyMidnight(`${baseDay} midnight`, baseDay, year, month, day)
  }
  verifyLegacyScalar('legacy')

  if (process.env.TOKEN_WINDOWS_CHILD === '1' && process.env.TZ === 'America/New_York') {
    const springDay = new Date(2027, 2, 15, 0, 0, 0, 0).getTime() - new Date(2027, 2, 14, 0, 0, 0, 0).getTime()
    const fallDay = new Date(2027, 10, 8, 0, 0, 0, 0).getTime() - new Date(2027, 10, 7, 0, 0, 0, 0).getTime()
    check(springDay === 23 * 3600_000, 'America/New_York spring-forward local day is 23 hours')
    check(fallDay === 25 * 3600_000, 'America/New_York fall-back local day is 25 hours')
    const lateSpring = new Date(2027, 2, 13, 23, 30, 0, 0).getTime()
    const afterSpring = new Date(2027, 2, 14, 0, 30, 0, 0).getTime()
    check(dayKeyShift(dayKeyOf(lateSpring), 1) === dayKeyOf(afterSpring),
      'dayKeyShift advances across the DST transition without losing a date')
    const lateFall = new Date(2027, 10, 6, 23, 30, 0, 0).getTime()
    const afterFall = new Date(2027, 10, 7, 0, 30, 0, 0).getTime()
    check(dayKeyShift(dayKeyOf(lateFall), 1) === dayKeyOf(afterFall),
      'dayKeyShift advances across the fall-back transition without duplicating a date')
  }
}

runSuite()

if (process.env.TOKEN_WINDOWS_CHILD !== '1') {
  for (const tz of ['America/New_York', 'Asia/Shanghai']) {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, TZ: tz, TOKEN_WINDOWS_CHILD: '1' },
      encoding: 'utf8',
    })
    if (result.status !== 0) {
      failures.push(`timezone ${tz} child failed (status ${result.status}): ${result.stderr || result.stdout}`)
    }
  }
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — token-usage calendar windows: fixed local dates, midnight boundaries, 1/7/30/90/180/365 windows, legacy scalar unavailability and DST/timezone children passed')
