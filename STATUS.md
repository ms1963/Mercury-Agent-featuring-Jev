# Mercury — Build Status (honest snapshot, 2027-01-02, through v6.10.0)

This file says what is tested and what is not. "Offline-tested" means covered by the vitest suite
(mock LLM, mocked HTTP), not run against the real service. "Live" means it was exercised on the
running deployment (Linux VM, systemd unit `mercury`, OpenRouter) and the evidence is
recorded in [docs/CHANGELOG_DETAILS.md](docs/CHANGELOG_DETAILS.md) or quoted here.

Gates for v6.10.0: `npx eslint .` exits 0; `npm run build` passes; vitest: 177 files, 4089 tests, 4086 passed, 0 failed, 3 skipped
(one full run).

This file describes the current release only. What earlier releases changed and how they were tested is in
[CHANGELOG.md](CHANGELOG.md) (short) and [docs/CHANGELOG_DETAILS.md](docs/CHANGELOG_DETAILS.md) (in detail).

## 0. What was verified live

"Date" is the day of the most recent recorded check. A check that is older than the current release was not repeated for it.

| Area | Verified against the real thing | Date | Not verified |
|---|---|---|---|
| LLM providers | Abacus RouteLLM; OpenRouter with a real key, including connection tests, criteria routing and failover; output limit and streaming with both | 2026-12-30 | direct Anthropic, direct OpenAI, Ollama, LM Studio |
| Jev decisions | `mercury decisions check` with Jev 1.16 on OpenRouter; injection screening of 20,000-character pages; all thresholds with about 40 texts; screening of error texts with 58 texts | 2026-12-27 | a real refusal, other decision providers |
| Gateways | webhook, email, IRC and Matrix against real local servers; Telegram with a real bot | 2026-12-18 | Slack, WhatsApp, Signal, Mattermost, Teams, Facebook, X, LinkedIn, SMS/Twilio, Home Assistant |
| Discord | endpoint verification and registration of `/ask` accepted by Discord | 2026-12-18 | a complete `/ask` round trip |
| Voice | Mercury's own voice in Chromium and on Linux x64, macOS Apple silicon and Windows x64; Piper and Whisper; speech and transcription through OpenRouter; several dictations in a row in Chromium, Firefox and the Safari engine, with a sound file as microphone | 2026-12-31 | a real iPhone or iPad, the sound by ear, a real Mac microphone, Intel Mac, ARM Linux and Windows, edge-tts, direct OpenAI speech |
| Isolation | `terminal` and `execute_code` in Docker on the live server and in `tests/isolation.test.ts` | 2026-12-17 | the refusal without Docker (unit-tested only), the SSH backend |
| Package managers | Homebrew on macOS (Apple silicon) and Ubuntu; winget and Scoop on Windows Server; apt, dnf and zypper on seven Linux systems, x86-64 and ARM64: install, use, update, remove | 2026-12-29 | a Mac or PC in daily use, Intel Macs, the warnings of Windows for unsigned files |
| Self-update | the button in Settings and `mercury update` for npm installs on Ubuntu and macOS, `mercury update` on Windows, and a git checkout; the tag workflow publishes to npm | 2026-12-23 | |
| Earned Autonomy | receipts issued and verified, undo with a conflict and with force, mode `enforce` | 2026-12-18 | |
| Memory providers | self-hosted Mem0, Hindsight and Supermemory | 2026-12-19 | the cloud variants of all three |
| Web tools | `web_search` through DuckDuckGo, `web_fetch`, `web_read`, `rss_read` | 2026-12-23 | SearXNG, Brave, the Playwright browser backend, image generation |
| Web UI | all 28 panels in WebKit (Safari), Chromium and Firefox at desktop, tablet and phone size, dark and light, English and German; an update from two older releases behind a cache; "Delete all" for sessions on a real iPad | 2026-12-29 | the present look on a real iPad, Windows or Android device; "Read aloud" on a real iPad |
| Project folders | web chat with a copied repository: install, test, change, commit, in a real container; 28 repairs from Mercury's own history with three models | 2026-12-31 | a Mac or Windows computer |
| Code mode | Plan, Ask and Auto with Abacus RouteLLM; prompt cache with Claude through OpenRouter; modes, choice of the model, questions and Stop in the editor Zed 1.33.0 on Linux, a repair there with two real models; the same connection with a stand-in model in VS Code 1.151, Neovim 0.13 and Emacs 29.3 on Linux | 2026-12-31 | JetBrains IDEs, editors on macOS and Windows, a real iPad |
| CI | build, lint, tests, CodeQL and the Docker image build run on GitHub | 2026-12-23 | `docker compose up` |

DuckDuckGo limits automated searches: of 6,564 recorded searches on the live server 4,003 came back without results. For
regular automated search set `tools.web.searchProvider` to `brave` or `searxng`.

### Agent loop against real LLMs (2026-11-23)

The core agent loop was run against **real LLMs** via the Abacus **RouteLLM** endpoint
(`https://routellm.abacus.ai/v1`, the built-in OpenAI-compatible `chatllm` provider), with no mock
(`MERCURY_ENABLE_MOCK` unset). Models exercised: `chatllm/route-llm`, `chatllm/gpt-5.5` and
`chatllm/claude-sonnet-5`. These were real, billed, non-deterministic calls. What was verified
end-to-end against the live models:

- **Agent loop + tool execution** — multi-turn runs that wrote files (`write_file`) and ran them
  (`terminal`), returning correct real output (e.g. prime/square/factorial/Fibonacci scripts).
- **Self-distilling skills** — booting the runtime with services on (`startServices: true`, the path
  `mercury serve` uses), a novel successful run **auto-distilled** an approved skill
  (`auto-write-python-file-tmp`: generalized `write_file → terminal` with `{path}`/`{content}`/
  `{command}`/`{timeout_s}` params); subsequent similar runs **matched and reused** it (uses=5,
  successes=5) instead of re-distilling.
- **Routing-learning stats** — `learning_route_stats` populated per (difficulty bucket, model) from
  real outcomes: for the same `low` bucket at 100% success, gpt-5.5 cost ~20× less than
  claude-sonnet-5 (6.7k vs 43.7k tokens). This is real learned cost/success data the router can act on.
- **Experience hints** — `learn hints` returns a real hint distilled from a prior successful run.
- **Reflection, memory writes, token/cost accounting** — all recorded from the live runs.

**Note on one-shot mode.** The CLI `chat` command boots with services **off**
(`bin.ts` sets `startServices` true only for `serve` / `mcp serve`), and `mercury.ts` returns before
attaching the background `run.end` subscribers when `services === false`. So auto-distillation and
routing-learning accumulate under `mercury serve` (or an equivalent services-on process), **not** in
one-shot `mercury chat`. The subsystems themselves are functional, as proven above.

What was not exercised against real services is in the last column of the table above and in §2.

## 1. Fully implemented and tested

Tested here means covered by the vitest suite (`tests/`) and/or run by hand in this environment.

| Area | Evidence |
|---|---|
| Agent loop (mock LLM) | tests: plain answer + session persistence, tool call fed back, streaming deltas + run events, slash commands (/new /usage /undo /help), multi-turn continuity |
| Tools | tests: built-in catalogue registered, safe tool runs, polyglot **Python** and **JavaScript** tools run, disabling a tool |
| Memory | tests: facts remember/recall/forget per user, curated MEMORY.md / USER.md. External memory providers: 112 tests against mocked HTTP, plus live runs against self-hosted Mem0, Hindsight and Supermemory servers (see §0) |
| Settings of a model | tests (`tests/llm-output-limits.test.ts`, 27, over HTTP to a stand-in server): `maxOutputTokens` and `params` in every request, `max_completion_tokens`, the maximum of Anthropic models, streams without a time limit in the middle, cut answers and cut tool calls, the API of the LLM panel |
| Router & budgets | tests: routes to configured model, explicit model honoured, token budget blocks a user, router tag inference (code/reasoning/writing/fast) |
| Resilience (retries) | tests: jittered exponential-backoff math with injectable RNG; a **retryable** provider error is retried on the same model and recovers (emitting `llm.retry`); a **non-retryable** error fails fast without retrying. Fault injected via the mock provider's scripted-response queue |
| Reliability & efficiency patterns | tests (`tests/reliability.test.ts`, 36, offline + deterministic via injectable clocks/RNG): **CircuitBreaker** state machine (opens at threshold, fast-rejects with `CircuitOpenError` while open, OPEN→HALF_OPEN after cooldown, HALF_OPEN→CLOSED after successes, re-opens on a half-open failure, rolling-window pruning, non-failure predicate ignored, `onStateChange` events, `reset()`, `resetTimeoutMs` alias, `CircuitOpenError` name/`retryAfterMs`/code/503 metadata, `halfOpenMaxConcurrent` trial saturation); **Saga** success + reverse-order compensation, per-step result passed to compensate, compensation errors collected without masking the original, `onEvent` lifecycle phases, named-saga error message; **TtlCache** TTL expiry, per-entry override, LRU eviction, `wrap` memoizer, `delete`/`clear`, lazy expiry purge via `size`; **SingleFlight** concurrent-call dedup + key release **and shared-rejection error propagation**; **retry** wrapper (reuses `backoffDelay`, aborts on an aborted signal). Wired into `LLMService` as one breaker per model (only `ProviderError.retryable` trips it); declarative `llm.circuitBreaker.*` config keys (default on). See [docs/RELIABILITY.md](docs/RELIABILITY.md) |
| LLM Wiki (ingestion-time synthesis) | tests (`tests/wiki.test.ts`, 19, offline + deterministic via a test-local fake LLM): `init` seeds the layout; `ingest` stores the source read-only, writes a page, updates index + log, records `synthesized`, **re-ingest updates the page and accumulates its sources**, **file-path ingest** (not just literal text) with a read-only copy, **unique raw-name de-duplication**, missing-file rejection; `query` answers and cites raw sources, returns a "no pages" answer on an empty wiki, rejects an empty question, and **coalesces identical concurrent queries into one `answer()` call**; `status` reports uninitialized→page/source counts; every **deterministic** lint check (orphan, broken-link, stub, stale) and **delta** mode run with **no LLM**; the contradiction check runs with an injected fake LLM and is verified skipped under `no_llm`. Runtime wires the real `LLMService` (inherits circuit-breaker + retry); no mock in any runtime path. CLI `mercury wiki init\|status\|ingest\|query\|lint [--delta] [--no-llm]`; tools `wiki_ingest` / `wiki_query` / `wiki_lint`. See [docs/WIKI.md](docs/WIKI.md). Content merging, long sources, search: `tests/wiki-content.test.ts` (29). Matching pages in every answer: `tests/wiki-proactive.test.ts` (20). Measured with four real models on 2026-12-27, results in WIKI.md. **Unmeasured:** contradiction detection with a real model |
| Add-Ins & permission profiles | tests (`tests/addins.test.ts` 13 + `tests/permissions.test.ts` 16, offline + deterministic, temp dirs): the **add-in loader** (valid manifest contributes personalities + polyglot tool dirs + permission profiles; `enabled:false` contributes nothing; malformed manifest skipped with a warning and never throws; **path-traversal guard** rejects `../` personality/tool paths; missing personality file + tool dir without `tool.json` warned; non-directory entries ignored; aggregated permission profiles; duplicate-name guard; legacy coexistence); the **permission-profile loader** (single-policy and name→policy files; invalid skipped); the **scaffold** (writes a loadable add-in; rejects bad names / overwrite); the **`effectivePolicy` merge** (profile restricts a user-allowed tool; cannot escalate a user-denied tool; `maxToolRisk` min; deny-list union; allow-list intersection incl. **glob patterns**) end-to-end through `PolicyEngine` for **`tool.use`, `model.use` and `workflow.run`**, plus **API-token scope** enforcement and admin bypass. CLI `mercury addin list\|scaffold` and `mercury perms list\|show` smoke-run by hand. Runtime discovers add-ins + profiles at start (pure FS+parse, no mocks). See [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md), [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md). **Untested:** execution of a scaffolded polyglot tool depends on the interpreter being installed |
| Cost/token accounting | tests: `costOf` math (per-1M-token input/output rates; 0 when no model profile); per-run token/cost totals aggregated from `llm.response` events |
| Self-eval harness | tests: pure `scoreTask` scoring (pass/partial/notContains/regex/error), tag-filtered `selectEvals`, and an **end-to-end run of the built-in suite (5/5 tasks pass)** through the real agent loop on the mock LLM. CLI: `mercury eval [--tag <t>] [--json]` run by hand → 5/5 passed |
| Scheduler | tests: natural-language + cron parsing; create/pause/resume/run/delete. Edit/update supported via `scheduler.update()`, `PATCH /api/schedules/:id`, CLI `schedule edit` and the web Scheduler panel's inline editor (change when/name/task/delivery/retries; CLI edit path not yet covered by an automated test) |
| Workflows & skills | tests: bundled specs/templates load, pipeline workflow with subagents, debate workflow, list/create skills |
| Auth & RBAC | tests: first user admin, JWT login, bad password rejected, role policies, scoped API tokens + revocation |
| Audit log (auth/authz events) | tests (`tests/audit.test.ts`, 20): successful login (`auth.login`) and each failure branch (`auth.login_failed` with reason `unknown_user` / `bad_password` / `account_disabled`, attempted password never stored), token issue/revoke (`token.issue` / `token.revoke`, no double-log on repeat revoke), pairing approve/reject (`pairing.approve` / `pairing.reject`), filtered+paginated `AuditLog.query` (exact + dotted-prefix action match, actor filter, `since` window, `total`, limit clamping), and tamper-evident chain `verify()`; user lifecycle (`user.register` / `user.update` / `user.delete`) audited at the service layer so CLI admin ops are captured too, each with the operating principal. Server test: `GET /api/audit` is admin-only (403 for a plain user) and honours `?action=` filters |
| Guardrails / prompt injection | tests: heuristic detection vs benign text, untrusted input blocked (authenticated user only warned), tool output screened completely in overlapping pieces and withheld when it could not be checked, spotlight markers, secret redaction + canary leak detection, dangerous shell commands, path jail, webhook HMAC |
| Jev decision provider | tests with **mocked HTTP**: request/answer parsing, retry on transient errors, fail fast on 4xx, a refusal, a missing answer or an unknown option counts as a failure, fallback chain to next provider |
| MCP | tests: in-memory client↔server roundtrip (list + call `mercury_calculator`), HTTP `/mcp` initialize only with `mcp` scope; servers in `config.yaml`, `mcp.json` and `.env` followed while Mercury runs (`tests/mcp-files.test.ts`) |
| Tool folders | tests (`tests/tool-folders.test.ts`): new, changed and deleted folders count without a restart, `requires`, add-ins, built programs, folders the file tools can write |
| Gateway | tests: webhook signature rejection, pairing code for unknown user → admin approval → identity linked → conversation continues; Telegram adapter (MockTransport) polls, transcribes a voice memo (mock STT), replies; Slack bad signature rejected |
| HTTP server | tests: health + UI, first user admin/second user, auth + admin-only routes, chat JSON + SSE, attachment upload, management lists, `/metrics` |
| CLI (manual) | `mercury chat "hello"` → `Echo: hello` (exit 0); `chat 'call:calculator {"expression":"6*7"}'` → 42; `help`, `doctor`, `skills list`, `workflow list`, `tools list`, `plugins` |
| Plugins (manual) | the hello plugin from docs/DEVELOPER_GUIDE.md loaded from `$MERCURY_HOME/plugins` and its tool was called through `mercury chat` |
| Web UI (manual, browser) | register/login, streaming chat with markdown + usage + feedback + conversation switcher + per-message actions, grouped sidebar navigation with lazy-loaded panels rendering without errors, accessible focus-trapped modals (no native prompt/confirm), German locale, dark theme; served through the preview URL (HTTP 200) |
| Server (manual) | started on port 3000; `/health`, SSE chat with tool call through the public preview URL, `/metrics` |

## 2. Implemented but untested against real external services

These areas have code that compiles. In most cases it also has mock-based tests. None of it has run against the real service:

- **LLM providers:** direct **Anthropic**, direct **OpenAI**, **Ollama** and **LM Studio**. The OpenAI-compatible provider was exercised live through Abacus RouteLLM and OpenRouter, including tool calls and failover (see §0).
- **LLM Wiki:** contradiction detection with a real model, and wikis of real users. Page updates, answers and matching pages were measured with four real models on invented facts (see [docs/WIKI.md](docs/WIKI.md)).
- **Gateway adapters:** Slack, WhatsApp, Signal, Mattermost, Teams, Facebook, X, LinkedIn, SMS/Twilio and Home Assistant. For Discord, a complete `/ask` round trip is missing.
- **Voice:** direct OpenAI speech, edge-tts and command providers. A real Mac microphone and the sound by ear were not checked.
- **MCP client:** connections to external MCP servers (stdio/HTTP/SSE) and sampling.
- **Terminal backend:** SSH. **Browser backend:** Playwright (the fetch backend is used live).
- **Web search providers:** SearXNG and Brave. **Image generation:** `image_generate` and `generate_image` (no OpenAI key was available).
- **Go polyglot tool** (`tools/hash_go`): no Go toolchain is installed here.
- **Deployment:** `docker compose up` and `install.sh` have not been run. The image itself is built and smoke-tested (`--version`) by the CI job *docker image builds*, and `deploy/mercury.service` is the unit the live server runs.
- **`skills install <git-url>`** and **`import-agent`** from a real Hermes install.
- **External memory providers, cloud variants:** Mem0 Platform, Hindsight Cloud and Supermemory cloud. The self-hosted servers of all three were exercised live (see §0).

## 3. Limitations

- **Mock model:** the mock LLM echoes text and only calls tools on explicit `call:<tool> {json}` syntax. Real agent quality depends on the configured model.
- **Prompt injection:** the guardrails are heuristics plus a classifier. They reduce prompt-injection risk but cannot eliminate it.
- **Audit log coverage:** registration, user updates, config changes, logins (success + failure),
  token issuance/revocation and gateway pairing approvals/rejections are audited. Mercury has no
  token-*edit* operation, so "token changes" covers issue and revoke only (not an in-place mutation).
- **Server scale:** single process; no cross-host horizontal scaling (that would need an external shared store such as Postgres/Redis). Persistence uses `node:sqlite`, which Node 22 still marks experimental. The rate limiter is backed by that SQLite database (`rate_limits` table), so its counters survive restarts and are shared across all requests in the process — but, like the rest of the store, it is single-process-shared, not cross-host.
- **External memory providers:** with supermemory-server v0.0.9 and an OpenAI-compatible base URL, forget by text fails on the server (HTTP 500), so extracted Supermemory memories stay; forget by id works. Provider forget failures are logged as warnings but not counted in the status `errors`, and `forget` reports `removed` for local facts only.
- **Feature parity:** Hermes parity covers features, not behaviour. Many features have only smoke-level test depth.
- **Locales:** the UI ships English and German, and so do the help docs — the German help docs are served when the effective locale is `de` (via `config.locale`), with the English docs as fallback for any topic without a translation.
- **Lint:** `npx eslint .` exits 0 with the rules hardened — `@typescript-eslint/no-explicit-any` is `error` and `no-unused-expressions` allows no short-circuit or ternary statements. The only `any` left is a single, commented `eslint-disable` on the existential `AnyTool` container type (heterogeneous tool registry), which TypeScript cannot express without `any`.
