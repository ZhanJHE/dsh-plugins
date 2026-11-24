/**
 * Host half: a human command and a model tool that both read/write this
 * session's allowed child LLM routes.
 *
 * MIGRATION NOTE (ZhanJH的插件包):
 * The original plugin appended a custom session event type
 * `subagent/model-selection-policy`. DSH does not accept new event types from
 * plugins: an unknown stored event is only tolerated when its envelope carries
 * `ignorable: true`, and Session.append() cannot set that marker. A session
 * containing such an event can refuse to reopen after an upgrade.
 *
 * The policy now lives in a private JSON sidecar under DSH_HOME, keyed by
 * session id. The command and tool surface is unchanged, so client.js needs no
 * edits. The tradeoff is that a policy no longer travels with a session fork;
 * that is documented in 开发文档/迁移方案.md.
 */

import { dshHome, readJson, writeJsonAtomic } from '../../shared/compat.js'

export const name = 'session-subagent-models-host'
export const inject = ['commands', 'tools']

const POLICY_FILE = `${dshHome()}/dsh-subagent-models-policies.json`
const USAGE = 'Usage: /subagent-models [--json] [provider/model ...]'

class PolicyError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function sessionKey(session) {
  return String(session?.id ?? session?.sessionId ?? 'unknown')
}

function readPolicies() {
  return readJson(POLICY_FILE)
}

function readPolicy(session) {
  const record = readPolicies()[sessionKey(session)]
  return record && Array.isArray(record.allowedModels) ? record.allowedModels : undefined
}

function parseRoutes(text) {
  const tokens = String(text ?? '').trim().split(/[\s,]+/u).filter(Boolean)
  const routes = []
  const seen = new Set()
  for (const token of tokens) {
    const cut = token.indexOf('/')
    if (cut <= 0 || cut === token.length - 1) {
      throw new PolicyError('invalid_route', `Invalid route "${token}"; expected provider/model. ${USAGE}`)
    }
    const provider = token.slice(0, cut)
    const model = token.slice(cut + 1)
    if (provider.includes('/')) throw new PolicyError('invalid_route', `Invalid provider "${provider}" in "${token}"`)
    const key = `${provider}\u0000${model}`
    if (seen.has(key)) continue
    seen.add(key)
    routes.push({ provider, model })
  }
  return routes
}

function formatRoutes(routes) {
  return routes.map(route => `${route.provider}/${route.model}`).join(', ')
}

async function validateRoutes(ctx, routes, signal) {
  const llm = ctx.get('llm')
  if (llm === undefined) return
  const providers = new Set(llm.listProviders().map(provider => provider.id))
  for (const route of routes) {
    if (!providers.has(route.provider)) {
      throw new PolicyError('unknown_provider', `Unknown LLM provider "${route.provider}"`)
    }
    await llm.resolveModelInfo(route.provider, route.model, signal)
  }
}

async function writePolicy(ctx, session, routes, signal) {
  const key = sessionKey(session)
  if (readPolicies()[key] !== undefined) {
    const existing = readPolicy(session) ?? []
    throw new PolicyError('already_set', `This session already records a subagent model policy: ${formatRoutes(existing)}. The policy is fixed for the session; start a new session to choose different models.`)
  }
  if (routes.length === 0) throw new PolicyError('no_routes', `No routes supplied. ${USAGE}`)
  await validateRoutes(ctx, routes, signal)
  // Re-check after the async validation: two callers may have raced.
  const policies = readPolicies()
  if (policies[key] !== undefined) {
    throw new PolicyError('already_set', 'A subagent model policy was set concurrently for this session.')
  }
  policies[key] = { allowedModels: routes, writtenAt: new Date().toISOString() }
  writeJsonAtomic(POLICY_FILE, policies)
  return routes
}

function readResult(existing, json) {
  if (json) {
    return {
      kind: 'success',
      text: JSON.stringify({ allowedModels: existing ?? [] }),
    }
  }
  return {
    kind: 'success',
    text: existing === undefined
      ? `No subagent model policy is recorded in this session. Without one, explicit selection is limited to the parent model route.\n${USAGE}`
      : `Allowed subagent models in this session: ${formatRoutes(existing)}\nThis policy is fixed for the session; start a new session to change it.`,
  }
}

function writeResult(routes, json) {
  if (json) return { kind: 'success', text: JSON.stringify({ ok: true, allowedModels: routes }) }
  return {
    kind: 'success',
    text: `Allowed subagent models for this session: ${formatRoutes(routes)}. Agents may now select only these routes for subagents.`,
  }
}

function errorResult(error, json) {
  const code = error instanceof PolicyError ? error.code : 'internal'
  const message = error instanceof Error ? error.message : String(error)
  if (json) return { kind: 'error', text: JSON.stringify({ ok: false, code, message }) }
  return { kind: 'error', text: message }
}

export function apply(ctx) {
  ctx.commands.register({
    definitionId: 'session-subagent-models.command',
    name: 'subagent-models',
    description: 'View or set the LLM routes this session may use for subagents',
    input: { hint: '[--json] [provider/model ...]' },
    handler: async invocation => {
      const { agent, rawInput, signal } = invocation
      const session = agent.session
      const tokens = rawInput.trim().split(/\s+/u).filter(Boolean)
      const json = tokens[0] === '--json'
      const rest = json ? tokens.slice(1) : tokens
      const existing = readPolicy(session)

      if (rest.length === 0) return readResult(existing, json)

      try {
        const routes = await writePolicy(ctx, session, parseRoutes(rest.join(' ')), signal)
        return writeResult(routes, json)
      } catch (error) {
        return errorResult(error, json)
      }
    },
  })

  ctx.tools.register({
    name: 'subagent_models',
    description: 'Read or set the LLM routes this session may use for explicit subagent model selection. Set once per session; later changes are rejected. Provide either routes or no field to read.',
    parameters: {
      routes: {
        type: 'array',
        description: 'Exact provider/model routes to allow for subagents in this session, e.g. ["opencode-go-custom/hy4-flash-free"].',
        items: { type: 'string' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'allowedModels', 'message'],
        properties: {
          action: { type: 'string' },
          allowedModels: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['provider', 'model'],
              properties: {
                provider: { type: 'string' },
                model: { type: 'string' },
              },
            },
          },
          message: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.message }],
    },
    async execute(args, exec) {
      if (!exec.agent) throw new Error('subagent_models requires an owning agent session')
      const session = exec.agent.session
      const supplied = args.routes
      if (supplied === undefined) {
        const existing = readPolicy(session)
        return {
          action: 'read',
          allowedModels: existing ?? [],
          message: existing === undefined
            ? 'No subagent model policy recorded for this session.'
            : `Allowed subagent models: ${formatRoutes(existing)}`,
        }
      }
      if (!Array.isArray(supplied)) throw new Error('`routes` must be an array of provider/model strings')
      const routes = await writePolicy(ctx, session, parseRoutes(supplied.join(' ')), exec.signal)
      return {
        action: 'set',
        allowedModels: routes,
        message: `Allowed subagent models for this session: ${formatRoutes(routes)}`,
      }
    },
  }, {
    // Host-registered tools reach every preset, including delegated children.
    // Keep this policy control out of subagents; they cannot widen their scope.
    when: context => context.agent?.session?.header?.origin !== 'subagent',
  })
}
