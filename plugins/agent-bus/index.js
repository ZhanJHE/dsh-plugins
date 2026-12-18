/**
 * Host-only lifecycle owner for the standalone `agent-bus` CLI.
 *
 * Registers no model tool or Skill. On activation it writes the PATH command
 * shim; its Cordis effect disposer removes that shim on disable or unload.
 */
import { installAgentBus } from '../../lib/agent-bus/host.mjs'

export const inject = []

export function apply(ctx) {
  installAgentBus(ctx)
}
