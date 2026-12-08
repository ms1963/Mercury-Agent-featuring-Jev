# Aborted runs

A run stops before it finishes for several reasons — all of them leave the session intact so you can
inspect what happened and resume.

## What aborts a run

- **You stop it** — `/stop` in chat, closing the stream/tab, or `Ctrl-C` in the CLI.
- **A budget is hit** — a per-user or per-model daily/monthly token/cost cap (see `mercury help models`).
  The run ends with a budget message instead of a result.
- **A guardrail or approval is denied** — a blocked tool call, a refused approval, or an injection
  check that fails stops the run at that step.
- **A debugger breakpoint abort** — pausing a run in the Observability panel and choosing *Abort*.
- **An unrecoverable error** — the provider/model is unavailable and no fallback is configured.

## After an abort

- Partial output and the full event trace are kept in the session (Web → **Runs** shows the status
  and where it stopped).
- `/retry` (chat) or re-sending the task runs it again from the start; prior context is preserved.
- A run stopped by a budget resumes once the budget window resets or the cap is raised.

The run's status light is **grey** (stopped/cancelled) or **yellow** (error/blocked) in the Runs
table, so aborted runs are easy to tell apart from completed (green) ones.
