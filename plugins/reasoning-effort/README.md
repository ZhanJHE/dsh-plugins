# @local/dsh-reasoning-effort

Composer control that switches the current Session's thinking level.

## What it does

The composer tool row gets one compact chip: `推理 高 ▾`. It shares the material
of its sibling chips (28px row, 13/20 text, `--dsw-radius-sm`, hover fill), and
its dropdown is the same card DSH's own menus use: `--dsw-menu-surface-fill`
with `--dsw-elevation-prominent` (whose hairline comes from
`--dsw-elevation-stroke-color`), 4px padding, 12px radius, 34px rows and a
trailing check on the current level.

The chip is a shortcut for the same Session model selection the composer's
model seat performs: picking a level records it through
`sessionController.selectModel()`, so the durable `model/selection` event,
adapter validation and default-selection persistence are the Host's own, not
this plugin's. It applies from the next model step.

`默认` records the route without an effort, so the provider's own default
applies again.

Nothing about the level vocabulary is hard-coded: the list is whatever the
exact model's adapter declares, in its own escalation order.

## Adaptive to the upstream model

The Host asks `ctx.llm.resolveModelInfo(provider, model)` for the Session's
current route and lists the efforts that adapter advertises.

- A model that declares levels (`off`, `low`, `medium`, `high`, `max`, ...)
  gets an active chip listing exactly those levels, labelled with the adapter's
  own names (`Off`, `Low`, `Medium`, ...). Level names belong to the upstream
  API and are never translated; only the surrounding chrome text is localized.
- A model that declares none renders the chip dimmed, reading `默认`, with a
  tooltip that says the request uses the provider default. No empty menu, no
  hidden control.
- DSH's own model menu reads the same metadata, so both controls agree on which
  models have levels.
- A pick is validated before it is recorded: an unsupported level answers 400
  with the declared list, and nothing reaches the Session log.

## Which APIs declare levels

The answer is per model, not per vendor, and DSH already keeps it:

- Any route served by the installed pi-ai catalog carries the model's
  `reasoning` + `thinkingLevelMap`, so its levels show up here and in the model
  seat's effort row.
- A hand-declared route (for example a custom Ark/Bailian `models:` entry) has
  no reasoning metadata until the entry itself declares it:

  ```yaml
  models:
    - id: deepseek-v4.1-flash-economy
      reasoningEfforts:
        off: null
        low: low
        medium: medium
        high: high
        max: max
  ```

  Without that block the adapter reports no levels and this chip stays dimmed.

`GET /dsh-reasoning/probe?provider=&model=` answers the same question for any
route without opening a Session.

## Routes

| Route | Role |
|---|---|
| `GET /dsh-reasoning/state?session=` | Route, declared efforts, current level |
| `POST /dsh-reasoning/set` | `{ session, effort }`, `null` for the provider default |
| `GET /dsh-reasoning/probe?provider=&model=` | The same catalog for any route, no Session |

The state read prefers the Session's exact `modelSelection` projection, then the
live Agent's fold, then the last logged request header, then the deployment
default. A selection this plugin just recorded is remembered in memory until the
next request header carries it, so the chip answers immediately after a pick.

## Not the request waterfall

`agent/request` looks like the seam for this, and it is not: the agent loop
throws when a proposal changes the reasoning effort after step preparation
fixed the selection ("use agent.model.select() before step preparation"). An
effort override there fails the request instead of changing the level, so this
plugin records selections the supported way.

## Surfacing

`conversation.input.left`, a list slot for compact composer controls. The
dropdown registers into the root `shell.overlay` slot, so the shell owns
stacking and the chip writes no DOM outside its own React components.

## Interaction with model-selector-bigger

`model-selector-bigger` also writes `model/selection`, through
`modelDirectories.directoryFor(session).select()`. This plugin writes through
the Host `sessionController.selectModel()` route and keeps a short-lived
in-memory shadow so the chip can answer immediately. When both plugins are
enabled, switching the level in the model browser can leave that shadow stale
for up to five minutes, and picking a model card there resets the level to the
model's default. Until a single write path is agreed, treat the two controls as
eventually consistent rather than authoritative for each other.

## Files

| File | Role |
|---|---|
| `index.js` | Host half: catalogue cache, state and set routes, probe |
| `client.js` | Client half: the chip and its dropdown |
| `cordis.patch.yml` | Bundle patch inserting the `reasoning-effort` row |
| `locale/*.json` | Plugin Manager title and description |
| `icon.svg` | Plugin artwork |
