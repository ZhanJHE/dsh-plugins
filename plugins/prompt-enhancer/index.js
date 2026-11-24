/**
 * Host half of the prompt-enhancer bundle.
 *
 * It owns one operation — rewrite a draft prompt with the Session's current model —
 * and one caller: the composer button, through this package's own authenticated route.
 */

/** Route the Client button posts to; the Web carrier matches it exactly. */
const ROUTE_PATH = '/dsh-prompt-enhance';

/** Largest draft accepted from the browser, in bytes. */
const MAX_BODY_BYTES = 128 * 1024;

/** Reply token ceiling for one rewrite. */
const MAX_TOKENS = 1500;

/** One rewrite may not hold the page longer than this. */
const REQUEST_TIMEOUT_MS = 40000;

/** Abort reason the timeout sets, so a cancelled call reports its own cause. */
const TIMEOUT_REASON = 'timeout';

/** Instruction set for the rewrite; it never answers the prompt itself. */
const SYSTEM_PROMPT = [
  'You rewrite prompts that a user typed into a coding agent\'s message box.',
  'Output only the rewritten prompt: no preface, no explanation, no code fences, no surrounding quotes.',
  '',
  'Rules:',
  '- Keep the language the user wrote in.',
  '- Keep every concrete detail: paths, commands, identifiers, numbers, URLs, quoted strings, error text.',
  '- Drop filler, hedging, and repetition. State the goal directly.',
  '- Make the request actionable: name the goal, the expected result, and any constraint the draft already implies.',
  '- Never invent requirements, files, options, or facts the draft does not support.',
  '- Keep roughly the original length. Do not pad, do not add section headings unless the user had them.',
  '- If the draft is a question, keep it a question. If it is an instruction, keep it an instruction.',
  '- Do not answer, execute, or comment on the prompt.',
].join('\n');

/** HTTP status for each failure code, so the transport does not report success for a failure. */
const STATUS_BY_CODE = {
  'bad-request': 400,
  'body-too-large': 413,
  'empty': 400,
  'unauthorized': 401,
  'method-not-allowed': 405,
  'no-model': 422,
  'empty-result': 422,
  'truncated': 422,
  'llm-unavailable': 503,
  'llm-failed': 502,
  'timeout': 504,
  'aborted': 408,
  'internal': 500,
};

/** Shape one JSON reply. */
function sendJson(res, status, body) {
  if (!res || res.writableEnded) return;
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(text)),
  });
  res.end(text);
}

/** Collect a request body as UTF-8 text, bounded by `MAX_BODY_BYTES`. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body is too large'), { code: 'body-too-large' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** True when `value` looks like a provider/model pair. */
function isTarget(value) {
  return Boolean(value) && typeof value.provider === 'string' && value.provider !== ''
    && typeof value.model === 'string' && value.model !== '';
}

/**
 * Resolve the model this Session is set to use.
 *
 * Order: the Session's last request context (its live model), then its request header,
 * then the deployment default. A Session that never sent a request yet cannot report a
 * context, so the default stands in until its first request.
 */
function resolveTarget(ctx, sessionId) {
  let session;
  if (typeof sessionId === 'string' && sessionId !== '') {
    try {
      session = ctx.get('sessions')?.get(sessionId);
    } catch {
      session = undefined;
    }
  }
  if (session) {
    try {
      const context = session.requestContext?.();
      if (isTarget(context)) return { provider: context.provider, model: context.model };
    } catch {
      /* Fall through to the header. */
    }
    try {
      const header = session.requestHeader?.();
      if (isTarget(header?.config)) return { provider: header.config.provider, model: header.config.model };
    } catch {
      /* Fall through to the default. */
    }
  }
  try {
    const fallback = ctx.get('agentDefaultModel')?.currentSelection();
    if (isTarget(fallback)) return { provider: fallback.provider, model: fallback.model };
  } catch {
    /* No default service. */
  }
  return undefined;
}

/** Strip the wrappers a model sometimes adds around a rewritten prompt. */
function cleanOutput(raw) {
  let text = String(raw ?? '').trim();
  const fenced = text.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
  if (fenced) text = fenced[1].trim();
  else text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith('“') && text.endsWith('”'))) {
    const inner = text.slice(1, -1);
    if (inner.trim() !== '' && !inner.includes('\n')) text = inner.trim();
  }
  return text;
}

/**
 * Join the text deltas of one streamed model call.
 *
 * @returns the assembled text, the failure a terminal chunk reported, and whether the
 * provider stopped at the output ceiling (a truncated rewrite must not become a draft).
 */
async function collectCompletion(llm, target, draft, signal) {
  let output = '';
  let failure;
  let truncated = false;
  const stream = llm.stream({
    provider: target.provider,
    model: target.model,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'text', text: draft }] }],
    maxTokens: MAX_TOKENS,
    signal,
  });
  for await (const chunk of stream) {
    if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text;
    else if (chunk && chunk.type === 'finish') {
      const reason = chunk.reason;
      if (reason && reason.kind === 'max-tokens') truncated = true;
      else if (reason && (reason.kind === 'error' || reason.kind === 'aborted')) failure = reason.failure;
    }
  }
  return { output, failure, truncated };
}

/**
 * The single rewrite operation.
 *
 * @returns `{ ok: true, text, provider, model }` or `{ ok: false, code, message }`.
 */
async function enhancePrompt(ctx, request) {
  const draft = typeof request?.text === 'string' ? request.text : '';
  if (draft.trim() === '') {
    return { ok: false, code: 'empty', message: 'The draft is empty, so there is nothing to rewrite.' };
  }
  const llm = ctx.get('llm');
  if (!llm || typeof llm.stream !== 'function') {
    return { ok: false, code: 'llm-unavailable', message: 'No model service is mounted in this deployment.' };
  }
  const target = resolveTarget(ctx, request?.sessionId);
  if (!target) {
    return {
      ok: false,
      code: 'no-model',
      message: 'This Session has no model yet. Pick a model above the composer, or send one message first.',
    };
  }
  let completion;
  try {
    completion = await collectCompletion(llm, target, draft, request?.signal);
  } catch (error) {
    if (request?.signal?.aborted) {
      const timedOut = request.signal.reason === TIMEOUT_REASON;
      return {
        ok: false,
        code: timedOut ? 'timeout' : 'aborted',
        message: timedOut ? 'The rewrite took too long and was cancelled.' : 'The rewrite was cancelled.',
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'llm-failed', message };
  }
  if (completion.truncated) {
    return {
      ok: false,
      code: 'truncated',
      message: 'The model reached its output limit, so the rewrite is incomplete and was not applied.',
    };
  }
  const text = cleanOutput(completion.output);
  if (text === '') {
    const message = completion.failure?.message ?? 'The model returned nothing.';
    const code = completion.failure && completion.failure.message ? 'llm-failed' : 'empty-result';
    return { ok: false, code, message };
  }
  return { ok: true, text, provider: target.provider, model: target.model };
}

/** Answer one browser request; the route owns its whole response lifecycle. */
async function handleRoute(ctx, req, res) {
  try {
    if (req.method !== 'POST') {
      sendJson(res, STATUS_BY_CODE['method-not-allowed'], {
        ok: false,
        code: 'method-not-allowed',
        message: 'Use POST.',
      });
      return;
    }
    const connection = ctx.get('connection');
    if (connection && typeof connection.requestRejection === 'function') {
      const rejection = connection.requestRejection({ headers: req.headers });
      if (rejection !== undefined) {
        sendJson(res, rejection, { ok: false, code: 'unauthorized', message: 'This request is not authenticated.' });
        return;
      }
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      const code = error && error.code === 'body-too-large' ? 'body-too-large' : 'bad-request';
      sendJson(res, STATUS_BY_CODE[code], { ok: false, code, message: 'Unreadable request body.' });
      return;
    }
    const controller = new AbortController();
    const cancel = (reason) => () => controller.abort(reason);
    const timer = setTimeout(cancel(TIMEOUT_REASON), REQUEST_TIMEOUT_MS);
    timer.unref?.();
    req.on('aborted', cancel('closed'));
    res.on('close', () => {
      if (!res.writableEnded) controller.abort('closed');
    });
    let result;
    try {
      result = await enhancePrompt(ctx, {
        sessionId: typeof body?.sessionId === 'string' ? body.sessionId : undefined,
        text: body?.text,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    sendJson(res, result.ok ? 200 : (STATUS_BY_CODE[result.code] ?? 500), result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, STATUS_BY_CODE.internal, { ok: false, code: 'internal', message });
  }
}

export function apply(ctx) {
  ctx.inject(['webServer'], (child) => {
    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: ROUTE_PATH,
      handler: (req, res) => handleRoute(ctx, req, res),
    }), 'prompt-enhancer: route');
  });
}

// Exported for the package's own checks; Cordis only reads `apply` from this module.
export { cleanOutput, enhancePrompt, resolveTarget, STATUS_BY_CODE, SYSTEM_PROMPT };
