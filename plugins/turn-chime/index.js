/**
 * Host half of the turn-chime bundle.
 *
 * It collects durable `turn/end` session events and exposes the most recent
 * one per Session through an authenticated route. The Client half subscribes
 * to the forwarded `api-session/status` signal and pulls this route to decide
 * whether a turn really ended (and why), instead of guessing from `running`.
 */
import { EVENT_TYPES } from '../../shared/catalog.js'
import { registerSecureRoute, sendJson } from '../../shared/http.js'

export const inject = ['webServer']

const TURNS_PATH = '/dsh-turn-chime/turns'
const MAX_RECORDS = 200

export function apply(ctx) {
  // One durable record per Session is enough: a completion notification only
  // needs the latest turn boundary and its reason.
  const turns = new Map()

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (!session || !event || event.type !== EVENT_TYPES.turnEnd) return
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const reason = typeof data.reason === 'string'
      ? data.reason
      : data.reason && typeof data.reason.kind === 'string'
        ? data.reason.kind
        : null
    turns.set(session.id, {
      sessionId: session.id,
      seq: event.seq,
      time: event.time,
      reason,
      turn: Number.isInteger(data.turn) ? data.turn : null,
      at: Date.now(),
    })
    while (turns.size > MAX_RECORDS) {
      let oldestKey
      let oldestAt = Infinity
      for (const [key, value] of turns) {
        if (value.at < oldestAt) {
          oldestAt = value.at
          oldestKey = key
        }
      }
      if (oldestKey === undefined) break
      turns.delete(oldestKey)
    }
  }), 'turn-chime: turn/end collector')

  registerSecureRoute(ctx, {
    path: TURNS_PATH,
    handler: (_req, res) => {
      sendJson(res, 200, { ok: true, turns: Array.from(turns.values()) })
    },
  }, { label: 'turn-chime:turns' })
}
