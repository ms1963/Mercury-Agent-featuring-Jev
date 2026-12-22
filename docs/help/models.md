# Models, router & budgets

Model ids are `provider/model` (e.g. `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4`,
`ollama/llama3.1`, `mock/echo`). Providers activate when their API key is set.

- **Router**: picks a model per task based on difficulty (Jev judgment or heuristics) and the tiers in `router`.
- **Budgets**: daily/monthly cost and token limits per user or globally (`budgets.manage`). Over budget → fallback model or refusal.
- **Jev** (`typesafe/jev-1.13` via OpenRouter): the decision model used for routing, injection checks, approvals, gateway triage and reflection. Active as soon as Mercury has an OpenRouter key (`decision.provider: auto`): either `OPENROUTER_API_KEY`, or the key of an OpenRouter provider entered in the LLM panel (new in v5.20.0, no restart needed); otherwise Mercury falls back to the configured LLM, then to a mock judge.

## Adding, editing and deleting models in the web UI

Admins manage models in the **LLM** panel. "Add a model" registers a model and its provider (provider id,
type, model id, base URL, display name, API key env var or a raw key). Since v5.17.0 every model and
provider entered there, or in `config.yaml` under `llm.models` / `llm.providers`, has **Edit** and
**Delete** buttons:

- **Edit** changes the model id (a rename keeps it active and updates the default and fallback entries),
  the display name, context window, tools/vision, and the provider settings. Provider settings (type,
  base URL, API key) are shared by every model of that provider.
- The API key is never shown. Leave the field blank to keep it; tick the checkbox to remove it.
- **The active model cannot be deleted.** Neither can the configured default or a model in the fallback
  or routing chain; switch or remove it there first. A provider that is still in use cannot be deleted.
- Built-in models and models that come from an environment key are read-only.

## See also

- **`mercury help fallback`** — automatic provider/model fallback chain (`llm.fallback`): try the next
  model, in order, when the primary is unavailable.
- **`mercury help route`** — criteria-based model selection (`llm.routing`): pick a model per request by
  tags (general, code, reasoning, fast, cheap, vision, local, private).
