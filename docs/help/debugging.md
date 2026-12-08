# Observability & debugging

Every run records a full event trace — LLM calls, tool calls, routing decisions, guardrails,
approvals and subagents — so you can see exactly what happened and step through it.

## Inspecting runs

- Web → **Runs**: browse runs with a status light (green = completed, red = running, yellow =
  error/blocked, grey = stopped). Click a run to see its input, final result, child subagent tree and
  the whole event flow.
- Web → **Observability/Debug** (admin): live events as they stream, currently paused runs, and the
  audit log of guardrail/approval decisions.

## Breakpoints & stepping

- Set breakpoints to **pause before tool calls or LLM calls** — via `/debug` in chat or the
  Observability panel. A paused run waits for you to **continue**, **step**, or **abort**.
- Useful for confirming which tool a run is about to call, or inspecting the prompt before an
  expensive model call.

## From the CLI / metrics

- `mercury replay <runId>` prints a run's recorded trace (add `--json` for machine-readable output).
- `mercury help logs` covers operator logs; `/metrics` exposes Prometheus metrics (run counts,
  latencies, token/cost counters) for scraping.
- `mercury help prompt-size` helps diagnose oversized prompts; `mercury help journey` shows a
  run's timeline end to end.

## Tips

- Start from the Runs trace of the failing run, find the last successful event, and set a breakpoint
  just after it to watch the step that fails.
