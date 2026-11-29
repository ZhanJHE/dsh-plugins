# Global subagent models

This subpackage provides a profile-wide allowlist of provider/model routes for delegated subagents. The setting is stored in DSH's native `subagent-model-selection-settings` namespace as `{ enabled, allowedModels }`; the control panel edits it.

When an Agent calls a delegation tool before the allowlist is configured, `tools/pre-execute` blocks the call and asks the user to pick models once. The answer is written to the global setting and appended as a `subagent/model-selection-policy` event to live top-level Sessions that have no policy yet, so those Sessions can delegate immediately.

DSH folds that event once per Session and ignores later ones. Later edits to the global setting therefore affect only Sessions created afterwards; an already-authorized Session keeps its original allowlist until it is recreated. The gate skips appending to Sessions that already have a recorded policy.

There is no per-session policy store, `/subagent-models` command, `subagent_models` tool, or composer button. Old JSON sidecars under `$DSH_HOME` are no longer imported.

The `subagent_models` and `list_subagent_models` tools are not registered by this package. Delegation tools are never gated when the caller is itself a subagent.
