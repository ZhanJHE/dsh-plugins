/**
 * Branch checks for the Host half. They run outside a Host: every Cordis service the
 * operation reads is a stub, so the failure paths that a browser page cannot reach
 * (timeout, truncation, provider errors, status mapping) still get executed.
 *
 * Run: node test/branches.mjs
 */
import { EventEmitter } from 'node:events';

const PLUGIN = new URL('../index.js', import.meta.url).href;
const mod = await import(PLUGIN);
const { enhancePrompt, resolveTarget, cleanOutput, STATUS_BY_CODE, apply } = mod;

let failures = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

const delta = (text) => ({ type: 'text-delta', index: 0, text });
const finish = (kind, failure) => ({ type: 'finish', reason: { kind, ...(failure ? { failure } : {}) } });

/** A ctx whose service lookups are fixed, with just enough Cordis surface for apply(). */
function ctxOf({ session, script = [], defaultModel, hasLlm = true, connection, routes } = {}) {
  const llm = hasLlm
    ? {
      stream() {
        return (async function* () {
          for (const chunk of script) {
            if (chunk instanceof Error) throw chunk;
            yield chunk;
          }
        })();
      },
    }
    : undefined;
  return {
    get(name) {
      if (name === 'llm') return llm;
      if (name === 'sessions') return session === undefined ? undefined : { get: () => session };
      if (name === 'agentDefaultModel') return { currentSelection: () => defaultModel };
      if (name === 'connection') return connection;
      if (name === 'workingDirectory') return { get: () => '' };
      return undefined;
    },
    effect(factory) {
      if (typeof factory === 'function') factory();
      return () => {};
    },
    tools: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    inject(_services, run) {
      const webServer = {
        getOrigin: () => 'http://127.0.0.1:2360',
        register(route) {
          if (routes) routes.push(route);
          return () => {};
        },
      };
      run({
        webServer,
        get(name) {
          if (name === 'webServer') return webServer;
          if (name === 'connection') return connection ?? { requestRejection: () => undefined };
          return undefined;
        },
        effect: (factory) => factory(),
      });
    },
  };
}

// ---------------------------------------------------------------- resolveTarget
const sessionWithContext = {
  requestContext: () => ({ provider: 'volcengine-ark-agentplan', model: 'deepseek-v4.1-flash-economy' }),
};
check('target: session context wins',
  resolveTarget(ctxOf({ session: sessionWithContext, defaultModel: { provider: 'p', model: 'm' } }), 's1'),
  { provider: 'volcengine-ark-agentplan', model: 'deepseek-v4.1-flash-economy' });

const sessionWithHeaderOnly = {
  requestContext: () => undefined,
  requestHeader: () => ({ config: { provider: 'h', model: 'hm' } }),
};
check('target: header fallback',
  resolveTarget(ctxOf({ session: sessionWithHeaderOnly, defaultModel: { provider: 'p', model: 'm' } }), 's1'),
  { provider: 'h', model: 'hm' });

check('target: default when no session',
  resolveTarget(ctxOf({ defaultModel: { provider: 'p', model: 'm' } }), 'missing'),
  { provider: 'p', model: 'm' });

check('target: nothing anywhere', resolveTarget(ctxOf({}), 's1'), undefined);

// ------------------------------------------------------------------ cleanOutput
check('clean: plain', cleanOutput('Fix the login page.'), 'Fix the login page.');
check('clean: fenced', cleanOutput('```text\nFix the login page.\n```'), 'Fix the login page.');
check('clean: fenced with bare backticks', cleanOutput('```\nFix it.\n```'), 'Fix it.');
check('clean: double quotes', cleanOutput('"Fix it."'), 'Fix it.');
check('clean: multiline quotes kept', cleanOutput('"a\nb"'), '"a\nb"');

// ---------------------------------------------------------------- enhancePrompt
check('enhance: empty draft',
  await enhancePrompt(ctxOf({ script: [delta('x'), finish('stop')] }), { text: '   ' }),
  { ok: false, code: 'empty', message: 'The draft is empty, so there is nothing to rewrite.' });

check('enhance: no llm service',
  await enhancePrompt(ctxOf({ hasLlm: false }), { text: 'hello' }),
  { ok: false, code: 'llm-unavailable', message: 'No model service is mounted in this deployment.' });

check('enhance: no model',
  await enhancePrompt(ctxOf({ script: [] }), { text: 'hello' }),
  { ok: false, code: 'no-model', message: 'This Session has no model yet. Pick a model above the composer, or send one message first.' });

check('enhance: happy path',
  await enhancePrompt(ctxOf({ session: sessionWithContext, script: [delta('Fix '), delta('the login page.'), finish('stop')] }), { sessionId: 's1', text: 'fix login' }),
  { ok: true, text: 'Fix the login page.', provider: 'volcengine-ark-agentplan', model: 'deepseek-v4.1-flash-economy' });

check('enhance: wrapping removed',
  await enhancePrompt(ctxOf({ session: sessionWithContext, script: [delta('```text\nFix it.\n```'), finish('stop')] }), { sessionId: 's1', text: 'fix' }),
  { ok: true, text: 'Fix it.', provider: 'volcengine-ark-agentplan', model: 'deepseek-v4.1-flash-economy' });

check('enhance: truncated output is a failure',
  await enhancePrompt(ctxOf({ session: sessionWithContext, script: [delta('Fix the login'), finish('max-tokens')] }), { sessionId: 's1', text: 'fix' }),
  { ok: false, code: 'truncated', message: 'The model reached its output limit, so the rewrite is incomplete and was not applied.' });

check('enhance: provider error chunk',
  await enhancePrompt(ctxOf({ session: sessionWithContext, script: [finish('error', { message: 'upstream 500', code: 'UPSTREAM' })] }), { sessionId: 's1', text: 'fix' }),
  { ok: false, code: 'llm-failed', message: 'upstream 500' });

check('enhance: empty result without failure',
  await enhancePrompt(ctxOf({ session: sessionWithContext, script: [finish('stop')] }), { sessionId: 's1', text: 'fix' }),
  { ok: false, code: 'empty-result', message: 'The model returned nothing.' });

{
  const controller = new AbortController();
  controller.abort('timeout');
  check('enhance: timeout reports its own cause',
    await enhancePrompt(ctxOf({ session: sessionWithContext, script: [new Error('aborted')] }), { sessionId: 's1', text: 'fix', signal: controller.signal }),
    { ok: false, code: 'timeout', message: 'The rewrite took too long and was cancelled.' });
}
{
  const controller = new AbortController();
  controller.abort('closed');
  check('enhance: page close reports cancellation',
    await enhancePrompt(ctxOf({ session: sessionWithContext, script: [new Error('aborted')] }), { sessionId: 's1', text: 'fix', signal: controller.signal }),
    { ok: false, code: 'aborted', message: 'The rewrite was cancelled.' });
}
check('enhance: provider error is redacted',
  await enhancePrompt(ctxOf({ session: sessionWithContext, script: [new Error('socket hang up')] }), { sessionId: 's1', text: 'fix' }),
  { ok: false, code: 'llm-failed', message: 'The model service failed to produce a rewrite.' });

// ------------------------------------------------------------------ status table
for (const code of ['empty', 'unauthorized', 'no-model', 'llm-unavailable', 'llm-failed', 'timeout', 'aborted', 'truncated', 'empty-result', 'bad-request', 'body-too-large', 'method-not-allowed', 'internal']) {
  check(`status: ${code} mapped`, typeof STATUS_BY_CODE[code], 'number');
}

// ------------------------------------------------------------------- route shape
function fakeRes() {
  return {
    statusCode: 0,
    headers: undefined,
    body: '',
    writableEnded: false,
    setHeader(key, value) { this.headers = { ...(this.headers ?? {}), [key]: value }; },
    writeHead(code, headers) { this.statusCode = code; this.headers = headers; },
    end(text) { this.body = text ?? ''; this.writableEnded = true; },
    on() {},
  };
}
function fakeReq(method, headers, body) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = headers ?? {};
  if (method === 'POST' && !req.headers['content-type']) req.headers['content-type'] = 'application/json';
  setImmediate(() => {
    if (body !== undefined) req.emit('data', Buffer.from(body));
    req.emit('end');
  });
  return req;
}

const routes = [];
const allowed = { requestRejection: () => undefined };
const denied = { requestRejection: () => 401 };
apply(ctxOf({ session: sessionWithContext, script: [delta('Fix it.'), finish('stop')], connection: allowed, routes }));
const route = routes.find((entry) => entry.path === '/dsh-prompt-enhance');
check('route: registered at the expected path', Boolean(route), true);

{
  const res = fakeRes();
  await route.handler(fakeReq('GET'), res);
  check('route: GET is 405', res.statusCode, 405);
  check('route: GET body code', JSON.parse(res.body).code, 'method-not-allowed');
}
{
  const res = fakeRes();
  await route.handler(fakeReq('POST', {}, '{'), res);
  check('route: unreadable body is 400', res.statusCode, 400);
  check('route: unreadable body code', JSON.parse(res.body).code, 'bad-request');
}
{
  const res = fakeRes();
  await route.handler(fakeReq('POST', {}, 'x'.repeat(200 * 1024)), res);
  check('route: oversized body is 413', res.statusCode, 413);
  check('route: oversized body code', JSON.parse(res.body).code, 'body-too-large');
}
{
  const res = fakeRes();
  const deniedRoutes = [];
  apply(ctxOf({ connection: denied, routes: deniedRoutes }));
  await deniedRoutes[0].handler(fakeReq('POST', {}, '{"text":"fix"}'), res);
  check('route: no browser credential is 401', res.statusCode, 401);
  check('route: no browser credential code', JSON.parse(res.body).code, 'unauthorized');
}
{
  const res = fakeRes();
  await route.handler(fakeReq('POST', {}, JSON.stringify({ sessionId: 's1', text: 'fix login' })), res);
  check('route: success is 200', res.statusCode, 200);
  const body = JSON.parse(res.body);
  check('route: success payload', { ok: body.ok, text: body.text, model: body.model },
    { ok: true, text: 'Fix it.', model: 'deepseek-v4.1-flash-economy' });
}
{
  const res = fakeRes();
  const failing = [];
  apply(ctxOf({ session: sessionWithContext, script: [finish('error', { message: 'upstream 500' })], connection: allowed, routes: failing }));
  await failing[0].handler(fakeReq('POST', {}, '{"sessionId":"s1","text":"fix"}'), res);
  check('route: provider failure is 502', res.statusCode, 502);
  check('route: provider failure code', JSON.parse(res.body).code, 'llm-failed');
}
{
  const res = fakeRes();
  const empty = [];
  apply(ctxOf({ session: sessionWithContext, script: [], connection: allowed, routes: empty }));
  await empty[0].handler(fakeReq('POST', {}, '{"text":"fix"}'), res);
  check('route: no model is 422', res.statusCode, 422);
}
{
  const res = fakeRes();
  const truncated = [];
  apply(ctxOf({ session: sessionWithContext, script: [delta('Fix'), finish('max-tokens')], connection: allowed, routes: truncated }));
  await truncated[0].handler(fakeReq('POST', {}, '{"sessionId":"s1","text":"fix"}'), res);
  check('route: truncated rewrite is 422', res.statusCode, 422);
  check('route: truncated rewrite code', JSON.parse(res.body).code, 'truncated');
}
{
  const res = fakeRes();
  const noSessionId = [];
  apply(ctxOf({
    session: sessionWithContext,
    defaultModel: { provider: 'volcengine-ark-agentplan', model: 'deepseek-v4.1-flash-economy' },
    script: [delta('Fix it.'), finish('stop')],
    connection: allowed,
    routes: noSessionId,
  }));
  await noSessionId[0].handler(fakeReq('POST', {}, '{"text":"fix"}'), res);
  check('route: no sessionId falls back to the default model', res.statusCode, 200);
}
{
  const res = fakeRes();
  const unhealthy = [];
  apply(ctxOf({ session: sessionWithContext, hasLlm: false, connection: allowed, routes: unhealthy }));
  await unhealthy[0].handler(fakeReq('POST', {}, '{"text":"fix"}'), res);
  check('route: missing llm is 503', res.statusCode, 503);
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
