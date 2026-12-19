/**
 * In-process fan-out for aggregate revision signals. It carries only small
 * revision/status snapshots (never usage rows); authenticated SSE routes and
 * the explicit retry/rebuild routes share the same state object.
 */
export function createRevisionHub() {
  const listeners = new Set()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish(payload) {
      for (const listener of [...listeners]) {
        try {
          listener(payload)
        } catch {
          // A dead SSE response must not block other subscribers.
        }
      }
    },
    size() {
      return listeners.size
    },
  }
}