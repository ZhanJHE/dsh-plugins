# Session subagent models

Adds a **Subagent models** button to the composer tool row. Click it to pick the LLM routes that delegated subagents may use in the current session. The selection is stored as a record in a `storageDomain` table keyed by session id; DSH's delegation tools then restrict explicit child-model selection to those routes.

A session policy is written once; a second selection in the same session is rejected. Start a new session to choose different models. Older `$DSH_HOME` JSON sidecars are imported once at activation and archived as `.imported`. Policies are not inherited by forked sessions.

The `subagent_models` tool is hidden from delegated subagents with a registration `when` filter on the child session's `origin` header. Only top-level sessions can set or read the policy.

Model routes come from the Host's live model catalog. Only registered providers and resolvable models are accepted by the `/subagent-models provider/model ...` command. Running `/subagent-models` with no argument reports the current policy.
