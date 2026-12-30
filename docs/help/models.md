# Models, router & budgets

Model ids are `provider/model` (e.g. `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4`,
`ollama/llama3.1`, `mock/echo`). Providers activate when their API key is set.

- **Router**: picks a model per task based on difficulty (Jev judgment or heuristics) and the tiers in `router`.
- **Budgets**: daily/monthly cost and token limits per user or globally (`budgets.manage`). Over budget → fallback model or refusal.
- **Jev** (`typesafe/jev-1.16` via OpenRouter): the decision model used for routing, injection checks, approvals, gateway triage and reflection. Active as soon as Mercury has an OpenRouter key (`decision.provider: auto`): either `OPENROUTER_API_KEY`, or the key of an OpenRouter provider entered in the LLM panel (no restart needed); otherwise Mercury falls back to the configured LLM, then to a mock judge.

## Adding, editing and deleting models in the web UI

Admins manage models in the **LLM** panel. "Add a model" registers a model and its provider (provider id,
type, model id, base URL, display name, API key env var or a raw key). Every model and
provider entered there, or in `config.yaml` under `llm.models` / `llm.providers`, has **Edit** and
**Delete** buttons:

- **Edit** changes the model id (a rename keeps it active and updates the default and fallback entries),
  the display name, context window, maximum output tokens, tools/vision, quality and prices, and the
  provider settings. Provider settings (type, base URL, API key) are shared by every model of that provider.
- The API key is never shown. Leave the field blank to keep it; tick the checkbox to remove it.
- **The active model cannot be deleted.** Neither can the configured default or a model in the fallback
  or routing chain; switch or remove it there first. A provider that is still in use cannot be deleted.
- Built-in models and models that come from an environment key are read-only. To give one of them settings
  of your own, press "Add a model" and enter the same provider and model name.

## Context window, output limit and temperature

- **Context window**: the tokens that question, history and answer may take together. Mercury summarises
  older messages when a chat reaches three quarters of it (`agent.compression.threshold`), so a value that is
  too small makes it forget early. A value above the real size of the model makes requests fail. With
  Ollama, the real size is set in Ollama (`OLLAMA_CONTEXT_LENGTH`, or `PARAMETER num_ctx` in a Modelfile).
- **Maximum output tokens**: how long one answer may get. Empty means that the provider decides; for
  Anthropic Mercury then asks for the maximum of the model. For models that think before they answer, the
  thinking counts too. The value must be smaller than the context window.
- An answer that ends at the limit says so below its text. Write "continue" to get the rest, or raise the limit.
- **Temperature and other settings** go into `params` of the model in `config.yaml`. They are sent with every
  request to this model:

```yaml
llm:
  models:
    - id: openrouter/openai/gpt-4o-mini
      contextWindow: 128000
      maxOutputTokens: 16000
      params:
        temperature: 0.3      # null = send none, for models that refuse it
        top_p: 0.9            # any other field of the provider's API, unchanged
```

The prices `costPer1MInput`, `costPer1MOutput` and `costPer1MCached` (US dollars for a million tokens) are what budgets and
the price under an answer are calculated with. Cached input is text the provider still had from the step before, which costs less.
Mercury arranges its requests so that long work on a project uses that cache. Without `costPer1MCached` Mercury takes a tenth of
the input price for Claude and the full price for other models.

`max_tokens` in `params` means the same as `maxOutputTokens`; if both are there, `maxOutputTokens` counts.
Without a temperature of the model, `agent.temperature` is used. Mercury ignores fields it sets itself (such
as `model`, `messages` or `stream`) and writes a warning into its log.

## See also

- **`mercury help fallback`** — automatic provider/model fallback chain (`llm.fallback`): try the next
  model, in order, when the primary is unavailable.
- **`mercury help route`** — criteria-based model selection (`llm.routing`): pick a model per request by
  tags (general, code, reasoning, fast, cheap, vision, local, private).
