# Ollama local models / Ollama 本地模型

## English

Registers the models served by a local Ollama daemon as the `ollama-local` provider in DeepSeek Harness.

- Endpoint: `http://127.0.0.1:11434/v1`, configured by `baseURL` in `cordis.patch.yml`.
- Model catalog: `GET {baseURL}/models`. Models added in Ollama are published through `llm/models-updated`, so the selector refreshes without a page reload. If the listing fails, the provider shows a failure row instead of stale models.
- Inference: `POST {baseURL}/chat/completions`, translated into the harness stream protocol. Text, reasoning, tool calls and token usage are supported.
- Capacities: `contextWindow` and `maxTokens` in `models`. Unlisted models default to 32768 / 8192.
- Reasoning: set `reasoning: true` on a model to expose off / low / high in the selector, mapped to Ollama `reasoning_effort` `none` / `low` / `high`. Default off prevents qwen3 from spending the output budget on thinking.
- No API key; requests stay on this machine.

Configuration lives in this bundle's `cordis.patch.yml`, not in Settings → Models; the provider has no editable settings form. Text-only route: images arrive as placeholders. The provider is absent from the catalog when Ollama is unreachable; other providers are unaffected.

Verify in this directory:

```powershell
& 'C:\nvm4w\nodejs\node.exe' --check index.js
& 'C:\nvm4w\nodejs\node.exe' test/smoke.mjs
& 'C:\nvm4w\nodejs\node.exe' test/tool-call.mjs
& 'C:\nvm4w\nodejs\node.exe' test/qwen35.mjs
```

## 中文

把本机 Ollama 服务的模型注册为 DSH 的 `ollama-local` 模型提供商。

- 端点：`http://127.0.0.1:11434/v1`，由 `cordis.patch.yml` 中的 `baseURL` 配置。
- 模型目录：读取 `GET {baseURL}/models`。Ollama 新增模型后发布 `llm/models-updated`，选择器无需刷新页面即可更新；读取失败时显示失败项，不列出过期模型。
- 推理：调用 `POST {baseURL}/chat/completions`，支持文本、推理内容、工具调用和 token 用量。
- 容量：`models` 中的 `contextWindow` 与 `maxTokens`；未列出的模型默认 32768 / 8192。
- 推理等级：给模型加 `reasoning: true` 后，选择器显示关闭 / 低 / 高三档，对应 Ollama 的 `reasoning_effort` 为 `none` / `low` / `high`，默认关闭。
- 不需要 API key，请求只发往本机。

配置写在本 bundle 的 `cordis.patch.yml`，设置页没有该提供商的编辑表单。只声明文本输入，图片以占位文字进入请求。Ollama 不可达时该供应商从目录中消失或显示为失败项，不影响其他供应商。

验证命令见上方英文段落。
