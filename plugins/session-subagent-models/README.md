# Session subagent models

Adds a **Subagent models** button to the composer tool row. Click it to pick the LLM routes that delegated subagents may use in the current session. Applying the selection writes a `subagent/model-selection-policy` event to the session; DSH's delegation tools then restrict explicit child-model selection to those routes.

A session policy is written once. DSH's projection folds the first policy event only, so a second selection in the same session is reported as an error. Start a new session to choose different models.

The `subagent_models` tool is hidden from delegated subagents with a registration `when` filter on the child session's `origin` header. Only top-level sessions can set or read the policy.

Model routes come from the Host's live model catalog. Only registered providers and resolvable models are accepted by the `/subagent-models provider/model ...` command. Running `/subagent-models` with no argument reports the current policy.
