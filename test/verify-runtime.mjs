/**
 * Pure gate checks for scripts/verify-runtime.mjs. No DSH runtime needed.
 * Run: node test/verify-runtime.mjs
 */
import {
  ACTIVE_FIBER_PHASE,
  activationWarningLines,
  rowActivationFailure,
} from '../scripts/verify-runtime.mjs'

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

check(ACTIVE_FIBER_PHASE === 'active', 'the active fiber phase is the stable PluginFiberPhase value')
check(rowActivationFailure({ enabled: true, fiberPhase: 'active' }) === null,
  'an enabled row with fiberPhase active passes')
check(rowActivationFailure({ enabled: true, fiberPhase: 'pending' })?.includes('pending') === true,
  'pending is a failure, not a pass')
check(rowActivationFailure({ enabled: true, fiberPhase: 'failed' })?.includes('failed') === true,
  'failed is a failure')
check(rowActivationFailure({ enabled: true, fiberPhase: 'loading' }) !== null, 'loading is a failure')
check(rowActivationFailure({ enabled: true, fiberPhase: 'unloading' }) !== null, 'unloading is a failure')
check(rowActivationFailure({ enabled: true, fiberPhase: null }) !== null, 'null fiberPhase is a failure')
check(rowActivationFailure({ enabled: true }) !== null, 'a missing fiberPhase cannot prove activation')
check(rowActivationFailure({ enabled: false, fiberPhase: 'active' })?.includes('disabled') === true,
  'a disabled row is a failure')
check(rowActivationFailure({ enabled: true, fiberPhase: 'active', diagnostic: 'boom' })?.includes('boom') === true,
  'a failure diagnostic still fails an otherwise active row')
check(rowActivationFailure(undefined, 'live Loader row token-usage')?.includes('missing') === true,
  'a missing row fails with a clear diagnostic')
check(rowActivationFailure({ fiberPhase: 'active' }, 'live preset row presets', { requireEnabled: false }) === null,
  'preset rows keep the existing enabled-agnostic contract while requiring active')
check(rowActivationFailure({ fiberPhase: 'pending' }, 'live preset row presets', { requireEnabled: false }) !== null,
  'a pending preset row fails')

const stderr = [
  'normal startup line',
  'pending build scripts: none',
  'web boot: warning: 1 entry did not activate',
  '@local/remote-relay: pending (waiting for services: timer)',
  '@local/dsh-token-usage: is waiting for activation',
  'fiber detail: pending (waiting for service timer)',
  '',
].join('\r\n')
const warnings = activationWarningLines(stderr)
check(warnings.length === 4, `real Host activation warnings are detected (got ${warnings.length})`)
check(warnings.some(line => line.includes('did not activate')), 'the did not activate summary is reported')
check(warnings.some(line => line.includes('pending (waiting for services: timer)')), 'the pending service detail is reported')
check(!warnings.some(line => line.includes('pending build scripts')), 'unrelated pending build-script text is not treated as an activation warning')
check(activationWarningLines('').length === 0, 'empty stderr has no activation warnings')
check(activationWarningLines(undefined).length === 0, 'missing stderr has no activation warnings')

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — verify-runtime requires active fibers, catches pending/failed rows and Host activation warnings')
