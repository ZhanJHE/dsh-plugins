/**
 * ZhanJH的插件包 — Host-side timer service compatibility.
 *
 * DSH 0.3 registers the Cordis timer service as `timer`; DSH 0.4 registers
 * `std:timer` and mixes timeout/interval onto the context. Host plugins resolve
 * the service through optional `ctx.get()` lookup so a row is never parked on a
 * single version-specific service name. A missing service falls back to Node
 * timers on the Host only; browsers (Client guards) must not use this module.
 *
 * Both service versions return a disposer function. Some other Cordis timer
 * builds return a DisposableTimer object instead, so handles are normalized to
 * an idempotent disposer before they reach plugin cleanup code.
 */

function hasTimerApi(service) {
  return service !== null
    && (typeof service === 'object' || typeof service === 'function')
    && typeof service.timeout === 'function'
    && typeof service.interval === 'function'
}

function lookupService(ctx, name) {
  if (!ctx || typeof ctx.get !== 'function') return undefined
  try {
    const service = ctx.get(name)
    return hasTimerApi(service) ? service : undefined
  } catch {
    // Optional lookup: an inactive/injected-only service may throw.
    return undefined
  }
}

/**
 * Find the timer service for the running DSH without requiring inject.
 * `std:timer` (0.4) is preferred, then `timer` (0.3). The direct `ctx.timer`
 * fallback supports Host/fake contexts whose optional lookup is unavailable;
 * it is wrapped in try/catch because a guarded 0.4 context rejects direct reads.
 * @param {object} ctx - Cordis Host context.
 * @returns {object|undefined} timer service or undefined.
 */
export function timerServiceOf(ctx) {
  const current = lookupService(ctx, 'std:timer')
  if (current) return current
  const legacy = lookupService(ctx, 'timer')
  if (legacy) return legacy
  try {
    if (ctx && hasTimerApi(ctx.timer)) return ctx.timer
  } catch {
    // Guarded/unguarded context without the direct `timer` property.
  }
  return undefined
}

/** Host Node-timer fallback for a context that truly has no timer service. */
export function createHostTimers() {
  return {
    timeout(callback, delay) {
      const handle = setTimeout(callback, delay)
      return () => clearTimeout(handle)
    },
    interval(callback, delay) {
      const handle = setInterval(callback, delay)
      return () => clearInterval(handle)
    },
  }
}

/**
 * Normalize a timer handle to an idempotent cleanup function. Supports the
 * disposer function returned by DSH 0.3/0.4's timer service, a DisposableTimer
 * object with `dispose()`, `[Symbol.dispose]()`, and Node/Cordis `cancel()`.
 * @param {unknown} handle - return value of timeout/interval.
 * @returns {() => void} cleanup function that never throws.
 */
export function toTimerDisposer(handle) {
  let cleanup
  if (typeof handle === 'function') {
    cleanup = () => handle()
  } else if (handle && typeof handle === 'object') {
    if (typeof handle.dispose === 'function') cleanup = () => handle.dispose()
    else if (typeof handle[Symbol.dispose] === 'function') cleanup = () => handle[Symbol.dispose]()
    else if (typeof handle.cancel === 'function') cleanup = () => handle.cancel()
  }
  if (!cleanup) return () => {}
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    try {
      cleanup()
    } catch {
      // Disposal is best effort; cleanup errors must not break plugin unload.
    }
  }
}

/**
 * Resolve an adapter with the same `timeout`/`interval` shape plugins already
 * use. Returned cancels are always idempotent synchronous functions.
 * @param {object} ctx - Cordis Host context.
 * @param {{ timeout: Function, interval: Function }} [fallback] - custom Node fallback (tests).
 */
export function timersOf(ctx, fallback) {
  const service = timerServiceOf(ctx)
  if (service) {
    return {
      timeout(callback, delay) {
        return toTimerDisposer(service.timeout(callback, delay))
      },
      interval(callback, delay) {
        return toTimerDisposer(service.interval(callback, delay))
      },
    }
  }
  return fallback || createHostTimers()
}
