# @local/local-cli-bridge

Loopback HTTP bridge that lets a command line admit a prompt into a live DeepSeek Harness Session and read this turn's answer back.

- `GET /local-cli/sessions` — Sessions this Host can see, subagents excluded.
- `POST /local-cli/prompt` — body `{ sessionId, text, mode?, timeoutMs?, clientTimeZone? }`; waits for the turn and returns `{ ok, reason, answer, truncated }`.

Both routes require the `x-local-cli-token` header and only answer loopback clients. The plugin stores the token as credential record `local-cli-bridge/token` and writes `$DSH_HOME/.local-cli-endpoint` on activation. On unload the endpoint file is archived as `.local-cli-endpoint.stale`, so a later CLI call cannot follow a stale port. A legacy `.local-cli-token` file is imported once and archived as `.imported`.

`bin/local-cli.ps1` wraps both routes: `local-cli.ps1 sessions`, `local-cli.ps1 send -Session <id> "..."`, `local-cli.ps1 send -Last "..."`.

See [docs/DETAIL.md](docs/DETAIL.md) for the mechanism, the files, and the limits.
