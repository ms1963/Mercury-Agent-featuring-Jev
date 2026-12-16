# Decisions (Jev)

Mercury's decision layer answers small structured questions during a run: is this input a prompt
injection, should this sensitive call be gated, which model fits the task, should a failed step be
retried. The provider chain is set by `decision.provider` (`jev`, `llm` or `mock`). When a provider fails,
the next one in the chain answers (the mock provider is always last).

## Is Jev really used?

- `mercury decisions status` (admin), `GET /api/decisions/status`, or **Settings → Decision layer
  (Jev)** show:
  - the active provider and the chain;
  - whether the Jev API key variable is set (the value is never shown) and the Jev model;
  - when Jev last answered;
  - decisions in the last 24 h, by provider;
  - recent fallbacks.
- `mercury decisions check` / `POST /api/decisions/check` make **one real Jev decision and one real
  chat completion** and report each: ok or failed, latency, and provider/model.
- Every fallback away from Jev logs a warning (at most once every 30 s) and is published on the event
  bus as `decision.fallback`.

## Where Jev is used

- Guardrails: `classifyInjection` on user input and, since v5.12.0, on **untrusted tool output**
  (web, MCP, ...). `security.injection.toolOutput`: `block` (default) | `warn` | `off`. Results are
  memoised.
- Approvals: the smart gate for sensitive tools that are not marked GREEN (see `/help tools`).
- Router: Jev picks the model only when `router.enabled: true`, `router.useDecisions: true` and at
  least two real (non-mock) candidate models are configured.
- Reflexion: `shouldRetry` decides whether a failed step is retried (`reflexion.retry` event).

See also: `docs/PROVIDERS.md`, `/help models`, `/help security`.
