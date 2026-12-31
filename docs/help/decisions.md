# Decisions (Jev)

Mercury's decision layer answers small structured questions during a run: is this input a prompt
injection, should this sensitive call be gated, which model fits the task, should a failed step be
retried. `decision.provider` sets who answers:

- `auto` (default): Jev when Mercury has an OpenRouter key. If Jev fails, your LLM answers.
- `jev`: only Jev. If Jev fails, nobody else answers.
- `llm`: only your LLM.

A timeout or an error counts as a failure. So does an answer that refuses the question, is missing or
does not fit the question.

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

- Guardrails: suspicious or untrusted messages and **untrusted tool output** (web, MCP, ...) are checked
  for prompt injection. See the next section.
- Approvals: the smart gate for sensitive tools that are not marked GREEN (see `/help tools`).
- Router: Jev picks the model only when `router.enabled: true`, `router.useDecisions: true` and at
  least two real (non-mock) candidate models are configured.
- Reflexion: `shouldRetry` decides whether a failed step is retried (`reflexion.retry` event).

## How untrusted content is checked

- The whole text is checked. Long text is split into pieces of 6,000 characters that overlap by 1,000.
  Up to four pieces are checked at the same time, and the highest score counts. A tool result of
  20,000 characters takes four decision calls.
- `security.injection.toolOutput` sets what happens when the score reaches
  `decision.thresholds.injection` (0.7), or when no provider gave a usable answer:
  - `block` (default): the content is withheld from the model, and the answer says why.
  - `warn`: the model gets the content with a warning.
  - `off`: tool output is not checked by the decision layer.
- Error texts are checked as well, for example a 404 page or the error message of an MCP server. If one is
  withheld, the model still learns that the call failed and, where known, the HTTP status, the exit code
  or the error code. Texts that Mercury wrote itself, such as "No such file", are not checked.
- An untrusted message, for example from a chat platform, that could not be checked is not processed.
- Scores are kept for the rest of the run. A failed check is repeated the next time.

**Content is withheld although it is harmless?** If the message says it "could not be checked", the
decision layer has a problem. Run `mercury decisions check` to see it. With `decision.provider: jev`,
switch to `auto` so that your LLM takes over when Jev is not available.

See also: `docs/INSTALL_GUIDE.md`, `/help models`, `/help security`.
