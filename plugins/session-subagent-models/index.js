/**
 * Host half: a human command and a model tool that both read/write this
 * session's allowed child LLM routes.
 *
 * The policy lives in a schema-validated storageDomain table keyed by session
 * id. The former JSON sidecar under DSH_HOME is imported once at startup and
 * archived as `.imported`; the command and tool surfaces are unchanged, so
 * client.js needs no edits.
 */

import { dshHome, importLegacySidecar } from '../../shared/compat.js'

export const name = 'session-subagent-models-host'
export const inject = ['commands', 'tools', 'storageDomain', 'llm', 'userQuestions']

const LEGACY_POLICY_FILE = `${dshHome()}/dsh-subagent-models-policies.json`
const USAGE = 'Usage: /subagent-models [--json] [provider/model ...]'
const DOMAIN_NAME = 'subagent_model_policies'
const TABLE_NAME = 'policies'
/** All model-facing delegation tools are gated; other tools never are. */
const DELEGATION_TOOL = /^subagent(?:[_-]|$)/u
const MODEL_QUESTION_ID = 'subagent-models'

/**
 * The domain layer calls `valueSchema.parse` on stored records when it opens.
 * Strict field validation happens in `isPolicyRecord` instead, so a bad legacy
 * record is skipped with a log instead of failing the whole open. Keeping this
 * schema duck-typed avoids a hard plugin-local import of zod/schemastery, which
 * is not resolvable from a subpackage directory.
 */
const POLICY_SPEC = {
  name: DOMAIN_NAME,
  version: 1,
  tables: {
    [TABLE_NAME]: {
      valueSchema: {
        parse: value => value,
        safeParse: value => ({ success: true, data: value }),
      },
    },
  },
}

class PolicyError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function isRoute(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && typeof value.provider === 'string' && value.provider !== ''
    && typeof value.model === 'string' && value.model !== ''
}

function isPolicyRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Array.isArray(value.allowedModels)
    && value.allowedModels.every(isRoute)
    && (value.writtenAt === undefined || typeof value.writtenAt === 'string')
}

function optionalSessionKey(session) {
  const id = session?.id ?? session?.sessionId
  return typeof id === 'string' && id !== '' ? id : undefined
}

function sessionKey(session) {
  const key = optionalSessionKey(session)
  if (key === undefined) {
    throw new PolicyError('missing_session', 'A session id is required to record a subagent model policy.')
  }
  return key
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
  const known = error instanceof PolicyError
  const code = known ? error.code : 'internal'
  const message = known ? error.message : 'Internal error.'
  if (!known) console.error('[session-subagent-models]', error)
  if (json) return { kind: 'error', text: JSON.stringify({ ok: false, code, message }) }
  return { kind: 'error', text: message }
}

export function apply(ctx) {
  // Per-application state: no module-level domain handle is shared across applies.
  let domainPromise
  let domainReady

  /**
   * Serialize domain creation, table reads and table writes through one queue.
   * The set path is a check-then-put; without the lock two callers could both
   * observe an empty slot and overwrite each other, breaking "once per session".
   */
  let queue = Promise.resolve()
  function withTable(task) {
    const run = async () => {
      if (domainReady === undefined) throw new Error('session-subagent-models: policy domain is not available')
      const domain = await domainReady
      return task(domain.table(TABLE_NAME))
    }
    const result = queue.then(run, run)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  async function readPolicy(session) {
    const key = optionalSessionKey(session)
    if (key === undefined) return undefined
    return withTable(table => {
      const record = table.get(key)
      if (record === undefined) return undefined
      if (!isPolicyRecord(record)) {
        console.error(`[session-subagent-models] invalid stored policy for session ${key}; ignored`)
        return undefined
      }
      return record.allowedModels
    })
  }

  async function writePolicy(session, routes, signal) {
    const key = sessionKey(session)
    return withTable(async table => {
      const existing = table.get(key)
      if (existing !== undefined) {
        const allowedModels = isPolicyRecord(existing) ? existing.allowedModels : []
        throw new PolicyError('already_set', `This session already records a subagent model policy: ${formatRoutes(allowedModels)}. The policy is fixed for the session; start a new session to choose different models.`)
      }
      if (routes.length === 0) throw new PolicyError('no_routes', `No routes supplied. ${USAGE}`)
      await validateRoutes(ctx, routes, signal)
      // The queue holds the table lock across validation, so the re-check is
      // still meaningful and two callers cannot both write this key.
      if (table.get(key) !== undefined) {
        throw new PolicyError('already_set', 'A subagent model policy was set concurrently for this session.')
      }
      await table.put(key, { allowedModels: routes, writtenAt: new Date().toISOString() })
      return routes
    })
  }

  const routeKey = route => `${route.provider}/${route.model}`

  /** Exact routes currently offered by the live LLM catalog. */
  async function availableRoutes(signal) {
    const llm = ctx.get('llm')
    if (llm === undefined) return []
    const routes = []
    for (const provider of llm.listProviders()) {
      if (signal?.aborted) return routes
      let models
      try {
        models = await llm.listModels(provider.id)
      } catch (error) {
        console.error(`[session-subagent-models] cannot list models for ${provider.id}:`, error)
        continue
      }
      for (const model of models ?? []) {
        if (model?.id) routes.push({ provider: provider.id, model: model.id })
      }
    }
    return routes
  }

  /**
   * Blocking human question shown when an Agent delegates before this session
   * has a model policy. The answer writes the same once-per-session policy as
   * the command and the composer button.
   */
  async function requestPolicy(session, agent, signal) {
    const routes = await availableRoutes(signal)
    if (routes.length === 0) {
      throw new PolicyError('no_routes', 'No LLM routes are available for subagents.')
    }
    const byLabel = new Map(routes.map(route => [routeKey(route), route]))
    const answer = await ctx.userQuestions.ask({
      agent,
      signal,
      questions: [{
        id: MODEL_QUESTION_ID,
        question: 'Agent 请求委派子代理。请选择本会话允许子代理使用的模型（可多选）。',
        detail: '勾选后本次委派会继续；不勾选则取消。每个会话只能设置一次，之后请新建会话再改。',
        multiSelect: true,
        options: routes.map(route => ({ label: routeKey(route), description: `${route.provider} · ${route.model}` })),
      }],
    })
    const item = (answer?.answers ?? []).find(entry => entry?.id === MODEL_QUESTION_ID)
    const chosen = []
    for (const label of item?.selected ?? []) {
      const route = byLabel.get(label)
      if (route !== undefined && !chosen.some(existing => routeKey(existing) === label)) chosen.push(route)
    }
    if (chosen.length === 0) {
      throw new PolicyError('no_routes', '没有选择子代理模型，本次委派已取消。')
    }
    await validateRoutes(ctx, chosen, signal)
    await writePolicy(session, chosen, signal)
    return chosen
  }

  /** One pending question per session; concurrent delegations share it. */
  const selectionInFlight = new Map()

  ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
    const agent = exec.agent
    if (agent === undefined || !DELEGATION_TOOL.test(exec.name)) return next()
    // These are the policy tools themselves, not delegation tools.
    if (exec.name === 'subagent_models' || exec.name === 'list_subagent_models') return next()
    const session = agent.session
    if (session === undefined || optionalSessionKey(session) === undefined) return next()
    if (session.header?.origin === 'subagent') return next()
    try {
      if (await readPolicy(session) !== undefined) return next()
    } catch (error) {
      console.error('[session-subagent-models] cannot read the session policy:', error)
      return {
        kind: 'deny',
        reason: '无法读取本会话的子代理模型策略，本次委派已取消。',
        info: { name: 'SubagentModelSelection', code: 'policy_unavailable' },
      }
    }

    const key = sessionKey(session)
    let pending = selectionInFlight.get(key)
    if (pending === undefined) {
      pending = requestPolicy(session, agent, exec.signal)
      selectionInFlight.set(key, pending)
      void pending.finally(() => selectionInFlight.delete(key)).catch(() => {})
    }
    try {
      await pending
    } catch (error) {
      const known = error instanceof PolicyError
      if (!known) console.error('[session-subagent-models] model selection prompt failed:', error)
      return {
        kind: 'deny',
        reason: known ? error.message : '无法记录子代理模型策略，本次委派已取消。',
        info: {
          name: 'SubagentModelSelection',
          code: known ? error.code : 'internal',
        },
      }
    }
    return next()
  }))

  domainPromise = ctx.storageDomain.open(POLICY_SPEC)
  domainReady = (async () => {
    const domain = await domainPromise
    try {
      await importLegacySidecar({
        file: LEGACY_POLICY_FILE,
        domain,
        table: TABLE_NAME,
        isValid: isPolicyRecord,
        label: 'dsh-subagent-models-policies.json',
      })
    } catch (error) {
      console.error('[session-subagent-models] legacy policy import failed:', error)
    }
    return domain
  })()

  ctx.effect(() => {
    const opened = domainPromise
    return () => {
      void opened.then(domain => domain.close()).catch(error => {
        console.error('[session-subagent-models] domain close failed:', error)
      })
    }
  })

  ctx.effect(() => ctx.commands.register({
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
      const existing = await readPolicy(session)

      if (rest.length === 0) return readResult(existing, json)

      try {
        const routes = await writePolicy(session, parseRoutes(rest.join(' ')), signal)
        return writeResult(routes, json)
      } catch (error) {
        return errorResult(error, json)
      }
    },
  }))

  ctx.effect(() => ctx.tools.register({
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
        const existing = await readPolicy(session)
        return {
          action: 'read',
          allowedModels: existing ?? [],
          message: existing === undefined
            ? 'No subagent model policy recorded for this session.'
            : `Allowed subagent models: ${formatRoutes(existing)}`,
        }
      }
      if (!Array.isArray(supplied)) throw new Error('`routes` must be an array of provider/model strings')
      const routes = await writePolicy(session, parseRoutes(supplied.join(' ')), exec.signal)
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
  }))
}
