# @local/prompt-enhancer

A Harness bundle: one button under the composer rewrites the draft prompt with the model the current Session is set to, then puts the rewritten text back into the input box.

## What the user sees

`conversation.composer.dock` gains one row entry (id `prompt-enhancer`, order `2`) beside the existing `activity` and `usage` entries:

- Label: `优化提示词` / `Enhance prompt`. Disabled while the draft is empty or a request is in flight.
- Click: reads `InputState.draft` through the `useInput` standard prop, POSTs it to the Host, and on success writes the result through `InputActions.setDraft`.
- The replacement is skipped when the draft changed while the request was in flight; a short notice says so instead of overwriting newer typing.
- Failures appear inline next to the button, in the host error colour, and clear on their own.

### What it refuses to touch

`InputActions.setDraft` rebuilds the whole editor document as plain paragraphs, so a draft that carries structured content would lose it. The button therefore refuses, with an explanation, when:

- the draft holds reference chips (`@file`, `@folder`, `@session`) — replacing would flatten them into literal text;
- the composer is not in its plain phase — a claimed `/command` chip, an adjudicating submission, a frozen or locked composer.

It also never applies a partial rewrite: when the model stops at its output ceiling, the reply is `truncated` and the draft stays as it was.

## Which model it uses

`resolveTarget` in `index.js`, first match wins:

1. The Session's own request context (`Session.requestContext()`), i.e. the model its last request ran on.
2. The Session request header (`Session.requestHeader().config`).
3. `agentDefaultModel.currentSelection()`.

A Session that has never sent a request has no request context, so the deployment default stands in until its first request. Selecting a model in the composer writes to the Session and reaches step 1 on the next request.

## Transport

| | |
|---|---|
| Route | `POST /dsh-prompt-enhance` `{ sessionId, text }` → `{ ok: true, text, provider, model }` or `{ ok: false, code, message }` |
| Auth | `ctx.connection.requestRejection({ headers })` before the body is read; only an authenticated browser page of this Host can spend tokens on it |
| Body cap | 128 KiB |
| Timeout | 40 s, aborts the provider call and replies `504` |
| Session writes | none: the route never logs to the Session, never enters the agent loop |

Status codes are mapped per failure code, so the transport does not report success for a failure: `400` empty / unreadable body, `401` unauthenticated, `405` not POST, `408` cancelled, `413` body too large, `422` no model / empty result / truncated rewrite, `502` provider failure, `503` no model service, `504` timeout.

## Prompt policy

`SYSTEM_PROMPT` asks for the rewritten prompt only: same language, every concrete detail kept, filler removed, no invented requirements, no surrounding quotes or code fences. `cleanOutput` strips a fence or a single-line wrapping quote if the model adds one anyway.

## Files

| File | Role |
|---|---|
| `index.js` | Host half: the operation, the route, the status table |
| `client.js` | Browser half: the dock entry, its guard, styles, and strings |
| `cordis.patch.yml` | Inserts the `prompt-enhancer` row |
| `locale/*.json` | Plugin Manager title and description |
| `icon.svg` | Plugin Manager artwork |
| `test/branches.mjs` | Branch checks over the exported operation and the route handler; `node test/branches.mjs` |

`index.js` additionally exports `enhancePrompt`, `resolveTarget`, `cleanOutput`, and `STATUS_BY_CODE` so the failure branches can be exercised outside a running Host; Cordis only reads `apply` from that module.
