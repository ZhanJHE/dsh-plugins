# Ollama local models / Ollama 本地模型

## English

Registers the models served by a local Ollama daemon as the `ollama-local` provider in DeepSeek Harness.

- Endpoint: `http://127.0.0.1:11434/v1`, configured by `baseURL` in the **repository-root** `cordis.patch.yml`.
- Model catalog: `GET {baseURL}/models`. Models added in Ollama are published through `llm/models-updated`, so the selector refreshes without a page reload. If the listing fails, the provider shows a failure row instead of stale models.
- Inference: `POST {baseURL}/chat/completions`, translated into the harness stream protocol. Text, reasoning, tool calls and token usage are supported. A normal stop with no emitted block is reported as `EMPTY_RESPONSE` rather than an empty answer, so the retry executor can recover.
- Capacities: `contextWindow` and `maxTokens` in `models`. Unlisted models default to 32768 / 8192.
- Reasoning: set `reasoning: true` on a model to expose off / low / high in the selector, mapped to Ollama `reasoning_effort` `none` / `low` / `high`. Default off prevents qwen3 from spending the output budget on thinking.
- No API key; requests stay on this machine.

The effective configuration lives in the repository-root `cordis.patch.yml`, not in Settings → Models. The `cordis.patch.yml` copy inside this directory is a historical reference only — the installer does not load it. There is no editable settings form. Text-only route: images arrive as placeholders. The provider is absent from the catalog when Ollama is unreachable; other providers are unaffected. Keep the plugin disabled until you want this machine's Ollama exposed to DSH.

Verify in this directory. `offline.mjs` mocks every fetch and never contacts Ollama; the other three scripts require a running local Ollama with the configured models:

```powershell
node --check index.js
node test/offline.mjs
node test/smoke.mjs
node test/tool-call.mjs
node test/qwen35.mjs
```

## 中文

把本机 Ollama 服务的模型注册为 DSH 的 `ollama-local` 模型提供商。

- 端点：`http://127.0.0.1:11434/v1`，由**仓库根目录**的 `cordis.patch.yml` 中 `baseURL` 配置。
- 模型目录：读取 `GET {baseURL}/models`。Ollama 新增模型后发布 `llm/models-updated`，选择器无需刷新页面即可更新；读取失败时显示失败项，不列出过期模型。
- 推理：调用 `POST {baseURL}/chat/completions`，支持文本、推理内容、工具调用和 token 用量。正常结束但没有任何内容块时上报 `EMPTY_RESPONSE`，交给重试机制处理，不静默返回空回答。
- 容量：`models` 中的 `contextWindow` 与 `maxTokens`；未列出的模型默认 32768 / 8192。
- 推理等级：给模型加 `reasoning: true` 后，选择器显示关闭 / 低 / 高三档，对应 Ollama 的 `reasoning_effort` 为 `none` / `low` / `high`，默认关闭。
- 不需要 API key，请求只发往本机。

真正生效的配置写在**仓库根目录**的 `cordis.patch.yml`，设置页没有该提供商的编辑表单。本目录里的 `cordis.patch.yml` 只是迁移期历史参考，安装器不会加载。只声明文本输入，图片以占位文字进入请求。Ollama 不可达时该供应商显示为失败项，不影响其他供应商。在你明确想把本机 Ollama 暴露给 DSH 之前，请保持该插件停用。

验证命令见上方英文段落。`test/offline.mjs` 用 mock fetch，不连接 Ollama；另外三个脚本需要本机 Ollama 正在运行且已有所配置的模型。
