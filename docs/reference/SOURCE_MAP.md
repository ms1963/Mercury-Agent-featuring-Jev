# Source map

<!-- Written by scripts/gen-reference.mjs from the comment at the top of each source file. Change it there, not here. -->

Which file does what: 368 files with about 72,000 lines of TypeScript in 7 packages. How the parts work together is in the [developer guide](../DEVELOPER_GUIDE.md).

## packages/cli/src

| File | What it does |
|---|---|
| [args.ts](../../packages/cli/src/args.ts) | Tiny argv parser: positionals plus `--flag value`, `--flag=value` and boolean `--flag`. |
| [bin.ts](../../packages/cli/src/bin.ts) | `mercury` command-line entry point. |
| [ci.ts](../../packages/cli/src/ci.ts) | `mercury code --ci`: one task without a person in front of the terminal, for GitHub Actions and other servers. |
| [commands.ts](../../packages/cli/src/commands.ts) | Administrative subcommands (users, tokens, tools, skills, schedules, config, doctor, import...). |
| [index.ts](../../packages/cli/src/index.ts) | Everything of the terminal program that other packages and the tests use. |
| [language-servers.ts](../../packages/cli/src/language-servers.ts) | `mercury language-servers`: which ones are here, and install the others. |
| [npm-update.ts](../../packages/cli/src/npm-update.ts) | `mercury update` for every way Mercury can be installed. |
| [repl.ts](../../packages/cli/src/repl.ts) | Interactive chat REPL. Every line goes through the CommandProcessor, so slash commands (/new /reset /model /retry /undo /stop /compress /usage /insights /skills /rollback /help, and /<skill>) behave exactly like in the web UI. |
| [status-line.ts](../../packages/cli/src/status-line.ts) | Live single-line agent-status feedback for the terminal. |

## packages/core/src

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/index.ts) | Public API of @mercury/core (barrel). |
| [install-channel.ts](../../packages/core/src/install-channel.ts) | Which package manager installed this copy of Mercury. |
| [version.ts](../../packages/core/src/version.ts) | The number of the installed release, for everything that names it. |

## packages/core/src/acp

| File | What it does |
|---|---|
| [acp.ts](../../packages/core/src/acp/acp.ts) | Mercury as an **ACP server**. |

## packages/core/src/addins

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/addins/index.ts) | Unified Add-In system: declarative packaging of tools, personalities and permission profiles. |
| [loader.ts](../../packages/core/src/addins/loader.ts) | Unified Add-In system. |
| [permissions.ts](../../packages/core/src/addins/permissions.ts) | Declarative per-agent / per-personality permission profiles. |
| [scaffold.ts](../../packages/core/src/addins/scaffold.ts) | `mercury addin scaffold <name>` — writes a ready-to-copy Add-In template into the DATA DIR (never the product source). |

## packages/core/src/agent

| File | What it does |
|---|---|
| [agent.ts](../../packages/core/src/agent/agent.ts) | Agent — runs one turn of a conversation end to end. |
| [code-mode.ts](../../packages/core/src/agent/code-mode.ts) | Code mode: a conversation that works on a project, with its own prompt, only the tools for that work, and rules about what may happen without asking. |
| [commands.ts](../../packages/core/src/agent/commands.ts) | Slash commands shared by every front-end (CLI REPL, web chat, messaging gateway). |
| [compression.ts](../../packages/core/src/agent/compression.ts) | Working-memory compression. When the conversation approaches the model's context window (config.agent.compression.threshold), room is made in three steps, the cheap ones first. |
| [context-files.ts](../../packages/core/src/agent/context-files.ts) | Project context files (Hermes/Claude/Cursor conventions). Discovered from the working directory upwards (stopping at the home directory, a .git root, or the project folder of the run). |
| [debug.ts](../../packages/core/src/agent/debug.ts) | Debug control points. When debugging is enabled (globally via config.debug or per run), the agent pauses BEFORE each LLM call and/or tool call. |
| [finish-check.ts](../../packages/core/src/agent/finish-check.ts) | Whether the changes of a run were checked. |
| [guardrails.ts](../../packages/core/src/agent/guardrails.ts) | Layered guardrails around the agent. |
| [insights.ts](../../packages/core/src/agent/insights.ts) | Usage and insights reports (`/usage`, `/insights`, cost dashboards in the web UI). |
| [limits.ts](../../packages/core/src/agent/limits.ts) | Limits for one task: money, tokens and time. The subagents of a run count towards the limits of that run. |
| [loop.ts](../../packages/core/src/agent/loop.ts) | The ReAct tool loop — the heart of every agent run. |
| [personalities.ts](../../packages/core/src/agent/personalities.ts) | Personalities: named persona prompts (Hermes `/personality`). |
| [prompt.ts](../../packages/core/src/agent/prompt.ts) | System prompt assembly. Order matters: providers reuse the beginning of a prompt that stays the same, so everything that changes from message to message comes last. |
| [references.ts](../../packages/core/src/agent/references.ts) | Inline context references in user messages (Hermes syntax): @file:path/to/file @folder:src @diff @staged @url:https://... |
| [run-state.ts](../../packages/core/src/agent/run-state.ts) | Per-run mutable state shared by the loop, patterns and tools: identity, abort signal, tool context, security state, usage accumulator and skill usage. |
| [session-queue.ts](../../packages/core/src/agent/session-queue.ts) | Per-session confirm-and-queue FIFO turn queue. |
| [status.ts](../../packages/core/src/agent/status.ts) | Live agentic-status feedback. |
| [wiki-context.ts](../../packages/core/src/agent/wiki-context.ts) | Wiki context: the pages of the LLM wiki that belong to a message, for the system prompt of its answer. |

## packages/core/src/agent/patterns

| File | What it does |
|---|---|
| [basic.ts](../../packages/core/src/agent/patterns/basic.ts) | The simplest patterns: - react: plain tool loop (Thought → Action → Observation ... → Answer). |
| [index.ts](../../packages/core/src/agent/patterns/index.ts) | Pattern registry: built-in patterns plus any registered by plugins. |
| [plan-execute.ts](../../packages/core/src/agent/patterns/plan-execute.ts) | Plan-and-Execute: the model first writes a short JSON plan, each step is executed with the tool loop (seeing results of earlier steps), then a final synthesis answers the user. |
| [reflective.ts](../../packages/core/src/agent/patterns/reflective.ts) | Self-correcting patterns: - reflexion: answer → judge (decision engine score) → if below threshold, the decision engine's shouldRetry verdict decides whether to try again; if so, a verbal self-critique becomes a "lesson" for the next attempt (max 2 retries). |
| [sampling.ts](../../packages/core/src/agent/patterns/sampling.ts) | Sampling-based patterns: - self-consistency: sample N independent answers (higher temperature) and pick the majority; ties are broken by the decision engine. |
| [types.ts](../../packages/core/src/agent/patterns/types.ts) | Reasoning patterns (ReAct, Plan-and-Execute, Reflexion, CoT, ToT-lite, Self-Consistency, Critic) all implement this small interface. |

## packages/core/src/attachments

| File | What it does |
|---|---|
| [store.ts](../../packages/core/src/attachments/store.ts) | Attachment store: persists uploaded/received files, sniffs MIME types, enforces size and kind limits, runs an optional scan hook/command, and pre-processes media: images → inline base64 for vision models audio → transcript via STT video → key frames + audio track via ffmpeg (if installed) → frames + transcript text/PDF documents → extracted text (pdftotext if installed) Office OOXML (.docx/.xlsx/.pptx) → extracted text (unzip + XML parse, if unzip installed) |

## packages/core/src/auth

| File | What it does |
|---|---|
| [crypto.ts](../../packages/core/src/auth/crypto.ts) | Password hashing (scrypt) and a minimal HS256 JWT implementation (no dependency). |
| [grants.ts](../../packages/core/src/auth/grants.ts) | Least-privilege capability broker with time-limited grants (no standing keys). |
| [pairing.ts](../../packages/core/src/auth/pairing.ts) | DM pairing: an unknown chat user receives a short code; a logged-in Mercury user (or an admin) approves it, linking the platform identity to the Mercury account. |
| [permission-modes.ts](../../packages/core/src/auth/permission-modes.ts) | Coding-agent permission modes (plan / default / auto-edit / yolo). |
| [policy.ts](../../packages/core/src/auth/policy.ts) | RBAC + ABAC policy layer. |
| [users.ts](../../packages/core/src/auth/users.ts) | User accounts, API tokens and chat-platform identities. The first registered user becomes admin (bootstrap). |

## packages/core/src/autonomy

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/autonomy/index.ts) | Earned autonomy: receipts of runs, undoing a run, and the track record of each tool. |
| [receipts.ts](../../packages/core/src/autonomy/receipts.ts) | Run receipts: after every agent run that executed at least one tool call, a signed record of what the agent did is issued and stored in the `receipts` table. |
| [track.ts](../../packages/core/src/autonomy/track.ts) | Autonomy track record: a per-tool autonomy level that is earned by clean calls and lost on errors and incidents. |
| [undo.ts](../../packages/core/src/autonomy/undo.ts) | Undo store: pre-images of workspace files that a run's tools write, edit, move or delete, kept under `<dataDir>/undo/<runId>/` so the run can be reverted later. |

## packages/core/src/backup

| File | What it does |
|---|---|
| [backup.ts](../../packages/core/src/backup/backup.ts) | Full-home backup / restore engine for Mercury. |

## packages/core/src/budgets

| File | What it does |
|---|---|
| [attribution.ts](../../packages/core/src/budgets/attribution.ts) | Budget attribution for auxiliary (system-principal) LLM calls. |
| [budgets.ts](../../packages/core/src/budgets/budgets.ts) | Token/cost budgets and the usage ledger. |
| [task-budgets.ts](../../packages/core/src/budgets/task-budgets.ts) | Per-task hard budgets + running cost-vs-value estimate. |

## packages/core/src/bundles

| File | What it does |
|---|---|
| [bundle.ts](../../packages/core/src/bundles/bundle.ts) | Pure bundle construction, signing, verification and compatibility checking. |
| [index.ts](../../packages/core/src/bundles/index.ts) | Sharable agent bundles ("Mercury packs"): export a subset of this instance's configuration into a single versioned, signed artifact and install it into another instance — with integrity/tamper verification, version/compatibility gating, idempotent installs and a governed approval path for sensitive (policy/MCP) sections. |
| [ports.ts](../../packages/core/src/bundles/ports.ts) | Sharable agent bundles ("Mercury packs") — data model + ledger port. |
| [service.ts](../../packages/core/src/bundles/service.ts) | Sharable agent bundles service. |
| [store.ts](../../packages/core/src/bundles/store.ts) | Real, durable install ledger for agent bundles, backed by the shared SQLite Db (table `installed_bundles`, migrations #11 and #19). |

## packages/core/src/checkpoints

| File | What it does |
|---|---|
| [checkpoints.ts](../../packages/core/src/checkpoints/checkpoints.ts) | Filesystem checkpoints (Hermes `/rollback`). Before a tool modifies a file, the previous content is snapshotted. |
| [compare.ts](../../packages/core/src/checkpoints/compare.ts) | What a change of a file looks like for the person who has to allow it, or who looks at it afterwards. |

## packages/core/src/config

| File | What it does |
|---|---|
| [load.ts](../../packages/core/src/config/load.ts) | Layered configuration loader: defaults < config file < environment < CLI flags. |
| [mcp-file.ts](../../packages/core/src/config/mcp-file.ts) | `mcp.json`: the file format many MCP servers give in their instructions, so that an entry can be pasted as it is. |
| [mcp-servers.ts](../../packages/core/src/config/mcp-servers.ts) | The MCP servers the user has set up: `mcp.servers` in config.yaml, and `mcp.json` beside it. |
| [schema.ts](../../packages/core/src/config/schema.ts) | Mercury configuration schema (zod). Every field has a sensible default so an empty config file yields a working setup once an LLM provider is configured. |

## packages/core/src/db

| File | What it does |
|---|---|
| [db.ts](../../packages/core/src/db/db.ts) | Thin SQLite wrapper. Uses the built-in `node:sqlite` (Node >= 22.5, FTS5 included). |
| [migrations.ts](../../packages/core/src/db/migrations.ts) | Ordered SQL migrations. Never edit an applied migration; append a new one. |

## packages/core/src/decision

| File | What it does |
|---|---|
| [engine.ts](../../packages/core/src/decision/engine.ts) | DecisionEngine: provider chain with fallback, decision logging, events and calibration. |
| [jev.ts](../../packages/core/src/decision/jev.ts) | Jev decision provider — OpenRouter Decisions API. |
| [judgment.ts](../../packages/core/src/decision/judgment.ts) | Judgment: the concrete uses of the decision engine inside Mercury. |
| [llm-provider.ts](../../packages/core/src/decision/llm-provider.ts) | Fallback decision provider backed by any chat LLM. The model returns structured JSON with a value and a self-reported confidence per question. |
| [mock-provider.ts](../../packages/core/src/decision/mock-provider.ts) | Deterministic offline decision provider (default when no API key is configured). |
| [types.ts](../../packages/core/src/decision/types.ts) | Typed decision primitives modelled on Jev ("System One" decision model by TypeSafe AI): choice — pick one of up to 255 options, with confidence and probabilities noul — Bernoulli yes/no, probability of "yes" in [0,1] score — ordinal rubric of 2..10 levels, probability-weighted position |

## packages/core/src/distill

| File | What it does |
|---|---|
| [authoring.ts](../../packages/core/src/distill/authoring.ts) | Turns one successful run into a concrete skill with the help of a model, and checks the answer against what really happened before it is kept. |
| [distiller.ts](../../packages/core/src/distill/distiller.ts) | Self-distilling skills — the service that turns winning run traces into reusable, parameterized skills, governs them (review → approve, versioned, auto-retire by success-rate), and reuses an approved matching skill to run proven paths. |
| [generalize.ts](../../packages/core/src/distill/generalize.ts) | Pure (offline, deterministic) helpers for distilling and matching skills. |
| [index.ts](../../packages/core/src/distill/index.ts) | Self-distilling skills subsystem: distil reusable, parameterized skills from winning run traces, govern them (review → approve, versioned, auto-retire by success-rate) and reuse an approved matching skill to run proven paths. |
| [ports.ts](../../packages/core/src/distill/ports.ts) | Self-distilling skills — data model + store port. |
| [store.ts](../../packages/core/src/distill/store.ts) | Real, durable SkillStore implementation backed by the shared SQLite Db (table `distilled_skills`, migration #7). |

## packages/core/src/documents

| File | What it does |
|---|---|
| [extract.ts](../../packages/core/src/documents/extract.ts) | Neutral document-extraction module. Holds the PURE, dependency-free document helpers (MIME sniffing, kind classification, binary-availability probe and plain-text extraction) so that both the attachment store and the knowledge-ingest path can use them without a memory→attachments dependency. |

## packages/core/src/eval

| File | What it does |
|---|---|
| [suite.ts](../../packages/core/src/eval/suite.ts) | Self-evaluation harness. |

## packages/core/src/evals

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/evals/index.ts) | Evaluation-driven self-improvement: promote real runs into labeled eval cases, replay suites into a scored, charted time series, and run a governed auto-tuner that keeps ONLY changes that improve the score without breaking governance or budget. |
| [ports.ts](../../packages/core/src/evals/ports.ts) | Evaluation-driven self-improvement — data model + store port. |
| [scorer.ts](../../packages/core/src/evals/scorer.ts) | Pure scoring for the eval harness. |
| [service.ts](../../packages/core/src/evals/service.ts) | Evaluation-driven self-improvement service. |
| [store.ts](../../packages/core/src/evals/store.ts) | Real, durable eval + tune stores backed by the shared SQLite Db (tables `eval_suites`, `eval_cases`, `eval_scores`, migration #9; `tune_history`, migration #10). |
| [tuner.ts](../../packages/core/src/evals/tuner.ts) | Governed auto-tune. |

## packages/core/src/events

| File | What it does |
|---|---|
| [bus.ts](../../packages/core/src/events/bus.ts) | In-process event bus. Every agent step (thought, LLM call, tool call, memory op, decision, guardrail verdict...) is published here. |
| [metrics.ts](../../packages/core/src/events/metrics.ts) | Tiny metrics registry rendering the Prometheus text exposition format. |
| [recorder.ts](../../packages/core/src/events/recorder.ts) | Event recorder: persists bus events to the `events` table so runs can be inspected and replayed later (debug panel, `mercury replay <runId>`). |
| [replay.ts](../../packages/core/src/events/replay.ts) | Replayable audit trail: turn a run's recorded event stream into an ordered, human-readable trace that answers "why did you do that?". |
| [tracer.ts](../../packages/core/src/events/tracer.ts) | Minimal trace/span model. Spans are emitted as `span.start`/`span.end` events and can optionally be exported to an OpenTelemetry collector (OTLP/HTTP JSON). |

## packages/core/src/extensions

| File | What it does |
|---|---|
| [scaffold.ts](../../packages/core/src/extensions/scaffold.ts) | `mercury new tool\|skill\|workflow\|adapter\|plugin <name>` scaffolding. |

## packages/core/src/help

| File | What it does |
|---|---|
| [help.ts](../../packages/core/src/help/help.ts) | Help system: Markdown topics in `<assets>/docs/help/*.md` (plus `<dataDir>/help`). |

## packages/core/src/hooks

| File | What it does |
|---|---|
| [hooks.ts](../../packages/core/src/hooks/hooks.ts) | Shell hooks — run a user-configured shell command at a real lifecycle event. |

## packages/core/src/i18n

| File | What it does |
|---|---|
| [i18n.ts](../../packages/core/src/i18n/i18n.ts) | Minimal i18n: flat-or-nested JSON catalogs in `<assets>/locales/<lang>.json`. |

## packages/core/src/insights

| File | What it does |
|---|---|
| [insights.ts](../../packages/core/src/insights/insights.ts) | Usage insights — a pure, read-only analytics view over data Mercury **already records**. |

## packages/core/src/learning

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/learning/index.ts) | Learning from runs: experience retrieval hints, auto-tuned routing and failure playbooks. |
| [service.ts](../../packages/core/src/learning/service.ts) | LearningService — the agent learns from its own run history. |
| [trace.ts](../../packages/core/src/learning/trace.ts) | Run traces for reflection. |

## packages/core/src/llm

| File | What it does |
|---|---|
| [backoff.ts](../../packages/core/src/llm/backoff.ts) | Retry backoff with exponential growth and bounded jitter. |
| [connection-test.ts](../../packages/core/src/llm/connection-test.ts) | Connection test for one model, behind the "Test connection" button in the LLM panel. |
| [content.ts](../../packages/core/src/llm/content.ts) | Attachment handling for providers: build multimodal parts when the model supports them and degrade gracefully (transcripts, descriptions, frame notes) when it doesn't. |
| [fallback.ts](../../packages/core/src/llm/fallback.ts) | Automatic provider/model fallback chain + criteria-based model selection. |
| [generation.ts](../../packages/core/src/llm/generation.ts) | What a model profile says about generating text: the output limit (`maxOutputTokens`) and the free `params` entry. |
| [model-hints.ts](../../packages/core/src/llm/model-hints.ts) | What the router can know about a model nobody rated. |
| [provider.ts](../../packages/core/src/llm/provider.ts) | LLM provider interface. A provider talks to one backend (OpenAI, Anthropic, Ollama...) and translates the unified schema to the backend's wire format. |
| [registry.ts](../../packages/core/src/llm/registry.ts) | Builds LLM providers from config + environment and resolves "<provider>/<model>" ids. |
| [select-model.ts](../../packages/core/src/llm/select-model.ts) | Routing-ready model-selection seam. |
| [service.ts](../../packages/core/src/llm/service.ts) | LLMService — the single gateway through which every model call flows: routing → RBAC → budget pre-check → provider call (retries, fallback chain, text-ReAct adaptation for tool-less models) → usage ledger → events/hooks. |
| [text-react.ts](../../packages/core/src/llm/text-react.ts) | Text-based ReAct fallback for models without native tool calling. |

## packages/core/src/llm/providers

| File | What it does |
|---|---|
| [anthropic.ts](../../packages/core/src/llm/providers/anthropic.ts) | Anthropic Messages API provider (native tool use, vision, streaming). |
| [mock.ts](../../packages/core/src/llm/providers/mock.ts) | Offline, deterministic mock provider. Lets Mercury run end-to-end without API keys. |
| [openai.ts](../../packages/core/src/llm/providers/openai.ts) | OpenAI Chat Completions compatible provider. Serves OpenAI, OpenRouter, LM Studio, Ollama (/v1), vLLM, llama.cpp server and any other OpenAI-compatible endpoint. |

## packages/core/src/logging

| File | What it does |
|---|---|
| [logger.ts](../../packages/core/src/logging/logger.ts) | Structured JSON-lines logger with automatic secret redaction. |

## packages/core/src/lsp

| File | What it does |
|---|---|
| [lsp.ts](../../packages/core/src/lsp/lsp.ts) | Mercury as a **Language Server Protocol (LSP) server**. |

## packages/core/src/memgraph

| File | What it does |
|---|---|
| [memgraph.ts](../../packages/core/src/memgraph/memgraph.ts) | Memory graph & journey timeline — two pure, **read-only** views over data Mercury **already records**. |

## packages/core/src/memory

| File | What it does |
|---|---|
| [blackboard.ts](../../packages/core/src/memory/blackboard.ts) | Blackboard: shared, append-only scratch space for a multi-agent run. |
| [curated.ts](../../packages/core/src/memory/curated.ts) | Curated, bounded memory files per user (Hermes-compatible): MEMORY.md — agent's notes about the environment, conventions, lessons USER.md — what the agent knows about the user (preferences, style) Entries are bullet lines; the file is kept under a character limit by dropping the oldest entries, so it always fits into the system prompt. |
| [embeddings.ts](../../packages/core/src/memory/embeddings.ts) | Embedding providers and a hand-written cosine-similarity vector index. |
| [episodic.ts](../../packages/core/src/memory/episodic.ts) | Episodic memory: sessions and their messages, persisted in SQLite with an FTS5 index for cross-session search ("what did we discuss about X last week?"). |
| [external.ts](../../packages/core/src/memory/external.ts) | Helpers for external memory providers, used by MemoryManager. |
| [facts.ts](../../packages/core/src/memory/facts.ts) | Semantic memory: facts/lessons with FTS5 keyword search + vector similarity, combined with reciprocal-rank fusion. |
| [governance.ts](../../packages/core/src/memory/governance.ts) | Governance helpers for long-term memory: PII detection/redaction and the queryable memory audit ledger. |
| [http.ts](../../packages/core/src/memory/http.ts) | Shared JSON-over-HTTP client for remote memory provider plugins. |
| [knowledge.ts](../../packages/core/src/memory/knowledge.ts) | Knowledge / RAG store: ingest documents from connected sources, chunk + embed them, and recall passages WITH PROVENANCE (source id/title/uri + chunk reference per hit). |
| [lift.ts](../../packages/core/src/memory/lift.ts) | Memory-lift evaluation: a minimal, dependency-free way to quantify how much governed memory + knowledge grounding improve answers. |
| [manager.ts](../../packages/core/src/memory/manager.ts) | MemoryManager — one façade over all memory types. |
| [providers.ts](../../packages/core/src/memory/providers.ts) | Extension interfaces for memory: - MemoryProvider: external memory backends (Honcho, Mem0, Zep, a vector DB...). |
| [user-model.ts](../../packages/core/src/memory/user-model.ts) | Honcho-style user model: a per-user profile built from observations. |

## packages/core/src/moa

| File | What it does |
|---|---|
| [moa.ts](../../packages/core/src/moa/moa.ts) | Mixture-of-Agents (MoA) — aggregate/vote across several model slots. |

## packages/core/src/operator

| File | What it does |
|---|---|
| [operator.ts](../../packages/core/src/operator/operator.ts) | Operator conveniences — small, pure helpers backing five CLI commands. |

## packages/core/src/plugins

| File | What it does |
|---|---|
| [builtin-hooks.ts](../../packages/core/src/plugins/builtin-hooks.ts) | Built-in hook handlers configured via `hooks:` in config: - { event: before_tool_call, type: log } → structured log line - { event: run_end, type: webhook, url: ... } → POST JSON (alerts, integrations) |
| [hooks.ts](../../packages/core/src/plugins/hooks.ts) | Event hooks: synchronous interception points (unlike the fire-and-forget EventBus). |
| [manage.ts](../../packages/core/src/plugins/manage.ts) | Plugin lifecycle management for Mercury. |
| [plugin.ts](../../packages/core/src/plugins/plugin.ts) | Plugin architecture. A plugin is an ES module exporting `default` (or `plugin`) implementing `Plugin`. |

## packages/core/src/proactive

| File | What it does |
|---|---|
| [briefing.ts](../../packages/core/src/proactive/briefing.ts) | Morning Briefing builder. |
| [calendar.ts](../../packages/core/src/proactive/calendar.ts) | Calendar source for the proactive calendar skill and the morning briefing. |
| [daemon.ts](../../packages/core/src/proactive/daemon.ts) | ProactiveDaemon — the "companion" agent. |
| [dedup.ts](../../packages/core/src/proactive/dedup.ts) | DRY proactive delivery. |
| [derive.ts](../../packages/core/src/proactive/derive.ts) | Companion derivation. |
| [index.ts](../../packages/core/src/proactive/index.ts) | Proactive (but not annoying) — event-triggered reactions with interrupt-vs-defer timing and digest batching. |
| [priority.ts](../../packages/core/src/proactive/priority.ts) | Interrupt-timing priority model. |
| [service.ts](../../packages/core/src/proactive/service.ts) | Proactive (but not annoying) subsystem. |
| [skill-defs.ts](../../packages/core/src/proactive/skill-defs.ts) | Proactive skill definitions. |
| [skills.ts](../../packages/core/src/proactive/skills.ts) | Proactive skills — text-driven. |
| [sources.ts](../../packages/core/src/proactive/sources.ts) | Proactive event sources. |

## packages/core/src/profile

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/profile/index.ts) | User profile subsystem: a sensitive, user-owned profile file with restrictive permissions and log redaction, plus the learner that appends categorised facts from reflection. |
| [interest-topic.ts](../../packages/core/src/profile/interest-topic.ts) | Turns a learned interest into the subject it is about. |
| [learner.ts](../../packages/core/src/profile/learner.ts) | ProfileLearner — the bridge from session reflection to the profile `learned` section. |
| [schema.ts](../../packages/core/src/profile/schema.ts) | User profile schema. |
| [store.ts](../../packages/core/src/profile/store.ts) | UserProfileStore — load/save the sensitive user profile with restrictive permissions, log redaction and a minimal access path. |

## packages/core/src/profiles

| File | What it does |
|---|---|
| [manage.ts](../../packages/core/src/profiles/manage.ts) | Isolated-profile management for Mercury. |

## packages/core/src/projects

| File | What it does |
|---|---|
| [manage.ts](../../packages/core/src/projects/manage.ts) | Project / workspace management for Mercury. |

## packages/core/src/reflection

| File | What it does |
|---|---|
| [reflector.ts](../../packages/core/src/reflection/reflector.ts) | Reflector — Mercury's closed learning loop (meta-cognitive module, uses Jev when available). |

## packages/core/src/reliability

| File | What it does |
|---|---|
| [cache.ts](../../packages/core/src/reliability/cache.ts) | TTL cache — a small, generic, in-memory cache with per-entry time-to-live and bounded size (LRU eviction). |
| [chaos.ts](../../packages/core/src/reliability/chaos.ts) | Chaos fault injection — deliberately makes eligible tool calls fail or time out so the agent's recovery paths (retries, circuit breakers, fallbacks, sagas) are actually exercised instead of assumed. |
| [circuit-breaker.ts](../../packages/core/src/reliability/circuit-breaker.ts) | Circuit breaker — a classic three-state breaker that fails fast while a dependency is unhealthy, giving it room to recover instead of hammering it. |
| [index.ts](../../packages/core/src/reliability/index.ts) | Reliability & efficiency patterns for Mercury. |
| [regression.ts](../../packages/core/src/reliability/regression.ts) | Record / replay regression testing. |
| [retry.ts](../../packages/core/src/reliability/retry.ts) | Retry helper — a thin, reusable wrapper that composes the existing backoffDelay math (exponential backoff + jitter) into a generic "retry this async function" utility. |
| [saga.ts](../../packages/core/src/reliability/saga.ts) | Saga orchestrator — run an ordered list of steps, and if any step fails, undo the ones that already completed by running their compensations in reverse order. |
| [single-flight.ts](../../packages/core/src/reliability/single-flight.ts) | Single-flight / request coalescing — deduplicates concurrent calls that share a key so that only one underlying operation runs in-flight at a time; every caller that arrives while it is running shares the same promise (and therefore the same result or rejection). |
| [slo.ts](../../packages/core/src/reliability/slo.ts) | Per-agent SLOs computed from real run history. |

## packages/core/src/router

| File | What it does |
|---|---|
| [router.ts](../../packages/core/src/router/router.ts) | Model router: picks the best model per task. |

## packages/core/src/scheduler

| File | What it does |
|---|---|
| [cron.ts](../../packages/core/src/scheduler/cron.ts) | Minimal 5-field cron parser: "minute hour day-of-month month day-of-week". |
| [natural.ts](../../packages/core/src/scheduler/natural.ts) | Natural-language schedule parser. Turns phrases like "every weekday at 9am", "every 2 hours", "daily at 18:30", "in 10 minutes", "tomorrow at 8", "every monday at 7:15pm", "at 2026-12-01 10:00" into a ScheduleSpec. |
| [scheduler.ts](../../packages/core/src/scheduler/scheduler.ts) | Scheduler: persistent cron / interval / one-shot jobs. Each job runs a task (a prompt, optionally invoking a skill or workflow) through an injected runner, retries on failure, and delivers the result to a platform target (e.g. |

## packages/core/src/secrets

| File | What it does |
|---|---|
| [secrets.ts](../../packages/core/src/secrets/secrets.ts) | External secret stores for Mercury. |

## packages/core/src/security

| File | What it does |
|---|---|
| [audit.ts](../../packages/core/src/security/audit.ts) | Append-only, hash-chained audit log. Each entry stores sha256(prev_hash + entry); `verify()` detects any tampering. |
| [commands.ts](../../packages/core/src/security/commands.ts) | Dangerous shell command detection used by terminal backends and the approval flow. |
| [injection.ts](../../packages/core/src/security/injection.ts) | Prompt-injection defense, part 1: heuristics and spotlighting. |
| [misc.ts](../../packages/core/src/security/misc.ts) | Rate limiting and webhook signature verification helpers. |
| [path-policy.ts](../../packages/core/src/security/path-policy.ts) | Workspace & path policy (coding backbone §0.1). |
| [paths.ts](../../packages/core/src/security/paths.ts) | Path jail: file tools may only touch paths inside the configured roots. |
| [policy-code.ts](../../packages/core/src/security/policy-code.ts) | Policy-as-code: declarative rules evaluated BEFORE a sensitive tool action. |
| [redact.ts](../../packages/core/src/security/redact.ts) | Secret and PII redaction applied to logs, tool outputs and (optionally) agent output. |
| [safe-file.ts](../../packages/core/src/security/safe-file.ts) | Files in a folder where commands of a container write. |
| [shell-programs.ts](../../packages/core/src/security/shell-programs.ts) | Which programs a shell command starts, and what they are known to do. |
| [shell-words.ts](../../packages/core/src/security/shell-words.ts) | What a shell command does, as far as its text tells. |
| [ssrf.ts](../../packages/core/src/security/ssrf.ts) | SSRF protection for web tools: only http(s), no credentials in URLs, and the resolved IP must not be private/loopback/link-local/metadata unless allowed. |
| [supply-chain.ts](../../packages/core/src/security/supply-chain.ts) | Supply-chain vulnerability audit over the free OSV.dev API (https://osv.dev). |
| [taint.ts](../../packages/core/src/security/taint.ts) | Prompt-injection taint tracking. |

## packages/core/src/sessions

| File | What it does |
|---|---|
| [manage.ts](../../packages/core/src/sessions/manage.ts) | Session management logic for Mercury. |

## packages/core/src/skills

| File | What it does |
|---|---|
| [composer.ts](../../packages/core/src/skills/composer.ts) | SkillComposer — lets a skill (or an ad-hoc composition) invoke other skills AND tools as a small pipeline, reusing the REAL tool executor (policy, approval, audit, chaos all apply). |
| [installer.ts](../../packages/core/src/skills/installer.ts) | Install skills from a local folder or a git repository (Skills Hub style). |
| [parser.ts](../../packages/core/src/skills/parser.ts) | SKILL.md parsing/serialisation (agentskills.io format). |
| [registry.ts](../../packages/core/src/skills/registry.ts) | SkillRegistry — procedural memory. |

## packages/core/src/synthesis

| File | What it does |
|---|---|
| [authoring.ts](../../packages/core/src/synthesis/authoring.ts) | Authoring step for self-extending tools. |
| [gap-detector.ts](../../packages/core/src/synthesis/gap-detector.ts) | Gap detection for self-extending tools. |
| [gap-service.ts](../../packages/core/src/synthesis/gap-service.ts) | Capability gaps: Mercury looks back at requests, recognises the tools it lacks and builds them. |
| [gap-signals.ts](../../packages/core/src/synthesis/gap-signals.ts) | Signals that a run may have lacked a tool. Pure and cheap: no model is asked here. |
| [gap-store.ts](../../packages/core/src/synthesis/gap-store.ts) | Storage of capability gaps: what Mercury lacks, how often that was noticed, and what became of it. |
| [index.ts](../../packages/core/src/synthesis/index.ts) | @mercury/core — self-extending tools (dynamic tool synthesis). |
| [policy.ts](../../packages/core/src/synthesis/policy.ts) | Capability-manifest policy for self-extending tools (deny-by-default). |
| [registry.ts](../../packages/core/src/synthesis/registry.ts) | Registry + persistence for self-extending tools. |
| [synthesizer.ts](../../packages/core/src/synthesis/synthesizer.ts) | The self-extending-tools orchestrator. |
| [types.ts](../../packages/core/src/synthesis/types.ts) | Self-extending tools (dynamic tool synthesis) — shared types. |
| [validation.ts](../../packages/core/src/synthesis/validation.ts) | Validation gate for self-extending tools. |

## packages/core/src/teams

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/teams/index.ts) | Multi-agent orchestration ("teams"): define and persist named teams of roles/agents with an orchestration strategy (coordinator→workers, pipeline, or debate/vote), then run one on a task. |
| [ports.ts](../../packages/core/src/teams/ports.ts) | Multi-agent orchestration ("teams") — data model + store port. |
| [service.ts](../../packages/core/src/teams/service.ts) | TeamsService — define, persist and run multi-agent teams. |
| [store.ts](../../packages/core/src/teams/store.ts) | Real, durable team store backed by the shared SQLite Db (tables `teams`, migration #14; `team_runs`, migration #15). |

## packages/core/src/text

| File | What it does |
|---|---|
| [markup.ts](../../packages/core/src/text/markup.ts) | HTML and XML from outside, turned into text. Every function here takes time in proportion to the length of its input: patterns such as `<svg[\s\S]*?</svg>` search to the end of the text for every unclosed `<svg` again, so a page of 2 MB made only of these would block the server for minutes. |

## packages/core/src/timetravel

| File | What it does |
|---|---|
| [index.ts](../../packages/core/src/timetravel/index.ts) | Deterministic run replay & time-travel debugging subsystem: persist per-run trace metadata, scrub/inspect reconstructed state at any step, and fork a run from a chosen step with edited inputs to deterministically recompute everything downstream. |
| [ports.ts](../../packages/core/src/timetravel/ports.ts) | Ports for deterministic run replay & time-travel debugging. |
| [service.ts](../../packages/core/src/timetravel/service.ts) | Deterministic run replay & time-travel debugging. |
| [store.ts](../../packages/core/src/timetravel/store.ts) | Real, durable TraceStore backed by the shared SQLite Db (table `run_traces`, migration #8). |

## packages/core/src/tools

| File | What it does |
|---|---|
| [approvals.ts](../../packages/core/src/tools/approvals.ts) | Approval service: the human-in-the-loop control point for risky actions. |
| [executor.ts](../../packages/core/src/tools/executor.ts) | ToolExecutor — the guarded pipeline every tool call passes through. |
| [failure-facts.ts](../../packages/core/src/tools/failure-facts.ts) | What may still be said about a failed tool call when its error text is withheld (see ToolExecutor). |
| [loading.ts](../../packages/core/src/tools/loading.ts) | What `tools.loading` means on this installation: how many descriptions go out with every step, with all tools and on demand, and for which model. |
| [on-demand.ts](../../packages/core/src/tools/on-demand.ts) | Tools on demand. |
| [registry.ts](../../packages/core/src/tools/registry.ts) | Tool registry with toolsets. Toolsets can be enabled/disabled globally (`tools.toolsets`) and per platform (`tools.platforms.<platform>.disabledToolsets`). |
| [services.ts](../../packages/core/src/tools/services.ts) | Services available to tools through `ToolContext.services`. The runtime fills this bag; tools only depend on these interfaces, never on the runtime itself. |
| [tool-state.ts](../../packages/core/src/tools/tool-state.ts) | Per-tool traffic-light approval state. |
| [types.ts](../../packages/core/src/tools/types.ts) | Tool contract. Built-in tools, polyglot tools, MCP tools and plugin tools all implement this interface and are executed through the ToolExecutor pipeline. |

## packages/core/src/types

| File | What it does |
|---|---|
| [common.ts](../../packages/core/src/types/common.ts) | Small shared types and helpers used across the code base. |
| [messages.ts](../../packages/core/src/types/messages.ts) | Unified message, tool and attachment schema shared by every LLM provider, tool, adapter and front-end. |

## packages/core/src/verification

| File | What it does |
|---|---|
| [checks.ts](../../packages/core/src/verification/checks.ts) | Built-in verification — check types and their runners. |
| [index.ts](../../packages/core/src/verification/index.ts) | Barrel for the built-in verification subsystem. |
| [verifier.ts](../../packages/core/src/verification/verifier.ts) | Verifier: runs a task's checks, aggregates them into a confidence score and decides whether the task is actually done (evidence-based), escalating for human review when confidence is below the configured threshold. |

## packages/core/src/voice

| File | What it does |
|---|---|
| [exec.ts](../../packages/core/src/voice/exec.ts) | Small process helpers shared by the CLI-based voice ports and the wake-word detector. |
| [factory.ts](../../packages/core/src/voice/factory.ts) | Config-driven factory that builds the right STT/TTS port from `config.voice.*`. |
| [ports.ts](../../packages/core/src/voice/ports.ts) | Voice ports: small, swappable interfaces for speech-to-text (STT) and text-to-speech (TTS). |
| [presets.ts](../../packages/core/src/voice/presets.ts) | Named voice presets — the one-command way to swap the STT or TTS stack. |
| [voice.ts](../../packages/core/src/voice/voice.ts) | Voice: speech-to-text and text-to-speech behind small, swappable provider ports. |

## packages/core/src/voice/local

| File | What it does |
|---|---|
| [audio.ts](../../packages/core/src/voice/local/audio.ts) | Reading recordings for the speech engine: WAV files, Opus in Ogg, and cutting long audio into pieces. |
| [engine.ts](../../packages/core/src/voice/local/engine.ts) | Runs the speech engine in a process of its own. The engine is native code that ends its process on some errors, so it must never run inside the server. |
| [install.ts](../../packages/core/src/voice/local/install.ts) | Mercury's own voice on this computer: download, check, remove, and the engine behind it. |
| [manifest.ts](../../packages/core/src/voice/local/manifest.ts) | What Mercury's own voice is made of: the speech engine from the npm registry and two models from Hugging Face. |
| [numbers.ts](../../packages/core/src/voice/local/numbers.ts) | Numbers as words, for German and English. The speech model misreads digits: "1250 Stück" came out as "250 Stück" and "347" as "37 40". |
| [tar.ts](../../packages/core/src/voice/local/tar.ts) | A small reader for npm archives (.tgz): plain files only, always below the target folder. |
| [text.ts](../../packages/core/src/voice/local/text.ts) | Getting text ready for Mercury's own voice: which language is it, how are signs and abbreviations spoken, and where can it be cut. |
| [worker.ts](../../packages/core/src/voice/local/worker.ts) | The process that runs the speech engine, started by ./engine.ts. |

## packages/core/src/voice/providers

| File | What it does |
|---|---|
| [cli.ts](../../packages/core/src/voice/providers/cli.ts) | Local, fully open-source CLI voice ports — the no-cost / self-hosted options. |
| [local.ts](../../packages/core/src/voice/providers/local.ts) | Mercury's own voice: speaking and listening on this computer, without any provider. |
| [mock.ts](../../packages/core/src/voice/providers/mock.ts) | Test-only mock voice ports. Like the LLM MockProvider, these exist SOLELY for the test suite and are selectable only when MERCURY_ENABLE_MOCK === '1' (enforced by the factory). |
| [openai.ts](../../packages/core/src/voice/providers/openai.ts) | OpenAI-compatible STT/TTS ports. |
| [openrouter.ts](../../packages/core/src/voice/providers/openrouter.ts) | Speech over OpenRouter: natural voices and transcription with the key that already serves the chat. |

## packages/core/src/wiki

| File | What it does |
|---|---|
| [errors.ts](../../packages/core/src/wiki/errors.ts) | Errors of the wiki. |
| [llm.ts](../../packages/core/src/wiki/llm.ts) | The questions the wiki asks a language model, and how its replies are read. |
| [lock.ts](../../packages/core/src/wiki/lock.ts) | One writer at a time per wiki directory, inside this process and across processes (the service and the command line can work on the same wiki). |
| [markdown.ts](../../packages/core/src/wiki/markdown.ts) | A small, lossless view of a markdown body for the wiki: sections (by heading) and the units inside them (list item, table, code block, paragraph). |
| [merge.ts](../../packages/core/src/wiki/merge.ts) | Puts new knowledge into an existing wiki page without losing what the page already says. |
| [pages.ts](../../packages/core/src/wiki/pages.ts) | Wiki pages as files: reading, writing, their names and their links. |
| [search.ts](../../packages/core/src/wiki/search.ts) | Deterministic search over the wiki pages, without a model. It serves the automatic context of an answer and is the first step of `wiki_query`. |
| [service.ts](../../packages/core/src/wiki/service.ts) | WikiService — Karpathy's "LLM Wiki" pattern as a first-class Mercury feature. |
| [set.ts](../../packages/core/src/wiki/set.ts) | One wiki for everybody, or one per user (`wiki.scope`). |
| [source.ts](../../packages/core/src/wiki/source.ts) | Sources of the wiki as text: what can be read, and how a long one is cut into parts. |

## packages/core/src/workflows

| File | What it does |
|---|---|
| [engine.ts](../../packages/core/src/workflows/engine.ts) | WorkflowEngine — loads workflow specs (YAML/JSON) from `<assets>/workflows` and `<dataDir>/workflows`, keeps the template registry, and runs workflows with budgets. |
| [spawner.ts](../../packages/core/src/workflows/spawner.ts) | Spawner — creates subagents (Hermes `delegate_task`) with isolation and limits. |
| [types.ts](../../packages/core/src/workflows/types.ts) | Multi-agent workflow contracts. |

## packages/core/src/workflows/templates

| File | What it does |
|---|---|
| [collaborative.ts](../../packages/core/src/workflows/templates/collaborative.ts) | Collaborative templates: - blackboard: specialists read a shared blackboard and post contributions over several rounds; a synthesiser writes the final answer from the board. |
| [hierarchical.ts](../../packages/core/src/workflows/templates/hierarchical.ts) | Hierarchical templates: - coordinator-worker: a coordinator splits the task, workers solve subtasks in parallel (≤ maxSubagents), the coordinator synthesises. |
| [linear.ts](../../packages/core/src/workflows/templates/linear.ts) | Linear templates: - single: one agent does the task. - pipeline: agents run in sequence; each receives the previous agent's output. |
| [planner.ts](../../packages/core/src/workflows/templates/planner.ts) | Planner-executor template — the fix for "workflows terminate too quickly". |

## packages/core/src/workspace

| File | What it does |
|---|---|
| [file-watch.ts](../../packages/core/src/workspace/file-watch.ts) | Notices changed files by looking at them every second. |
| [project-folders.ts](../../packages/core/src/workspace/project-folders.ts) | Project folders: the folder one conversation works in. |
| [run-place.ts](../../packages/core/src/workspace/run-place.ts) | Where a run works: its working directory, the paths its file tools may touch, and its project folder. |
| [workspace.ts](../../packages/core/src/workspace/workspace.ts) | Per-user workspace. |

## packages/gateway/src

| File | What it does |
|---|---|
| [base.ts](../../packages/gateway/src/base.ts) | BaseAdapter: shared plumbing (config access, status, chunking, polling loops). |
| [gateway.ts](../../packages/gateway/src/gateway.ts) | Gateway controller: owns the configured adapters and turns inbound platform messages into agent turns. |
| [index.ts](../../packages/gateway/src/index.ts) | @mercury/gateway — adapter SDK, transports and built-in platform adapters. |
| [registry.ts](../../packages/gateway/src/registry.ts) | Adapter type registry: maps `type` names from config to adapter factories. |
| [transport.ts](../../packages/gateway/src/transport.ts) | HTTP transport: the real fetch-based implementation used by every adapter. |
| [types.ts](../../packages/gateway/src/types.ts) | Adapter SDK contract. An adapter connects one messaging platform to the gateway: it turns platform events into `InboundMessage`s (pushed into the sink) and sends `OutboundMessage`s back. |

## packages/gateway/src/adapters

| File | What it does |
|---|---|
| [calendar.ts](../../packages/gateway/src/adapters/calendar.ts) | Calendar adapter. |
| [cli.ts](../../packages/gateway/src/adapters/cli.ts) | CLI adapter: treats a pair of streams (default stdin/stdout) as a chat channel, so `mercury gateway` can be tried locally without any platform. |
| [discord.ts](../../packages/gateway/src/adapters/discord.ts) | Discord adapter. Inbound: HTTP interactions endpoint (`/webhooks/<name>`), verified with the application's Ed25519 public key. |
| [email.ts](../../packages/gateway/src/adapters/email.ts) | Email adapter: polls an IMAP inbox for unseen mail and replies via SMTP. |
| [facebook.ts](../../packages/gateway/src/adapters/facebook.ts) | Facebook Messenger adapter (Meta Graph API). Inbound: Messenger Platform webhook (GET verify handshake + POST events signed with X-Hub-Signature-256). |
| [homeassistant.ts](../../packages/gateway/src/adapters/homeassistant.ts) | Home Assistant adapter. Inbound: an HA automation POSTs `{user, text, chat?}` to `/webhooks/<name>` authenticated with `Authorization. |
| [irc.ts](../../packages/gateway/src/adapters/irc.ts) | IRC adapter over a raw TCP/TLS socket (RFC 1459 subset): NICK/USER, JOIN, PING/PONG, PRIVMSG. |
| [linkedin.ts](../../packages/gateway/src/adapters/linkedin.ts) | LinkedIn adapter — outbound posting to a member or organization feed via the UGC Posts API (`/v2/ugcPosts`, scope `w_member_social`). |
| [matrix.ts](../../packages/gateway/src/adapters/matrix.ts) | Matrix client-server API adapter. Inbound: `/sync` long polling (skips the initial backlog). |
| [mattermost.ts](../../packages/gateway/src/adapters/mattermost.ts) | Mattermost adapter. Inbound: outgoing webhook (form or JSON POST with a shared token). |
| [rss.ts](../../packages/gateway/src/adapters/rss.ts) | RSS/Atom adapter (inbound-only). Polls feeds and turns each *new* item into a message from user `rss:<feed>` — e.g. to let the agent summarise news. |
| [signal.ts](../../packages/gateway/src/adapters/signal.ts) | Signal adapter via the signal-cli REST API (bbernhard/signal-cli-rest-api). |
| [slack.ts](../../packages/gateway/src/adapters/slack.ts) | Slack adapter. Inbound: Events API (`/webhooks/<name>`) with signing-secret verification and url_verification handshake. |
| [sms.ts](../../packages/gateway/src/adapters/sms.ts) | SMS adapter via Twilio. Inbound: Twilio messaging webhook (form POST, verified with X-Twilio-Signature). |
| [teams.ts](../../packages/gateway/src/adapters/teams.ts) | Microsoft Teams adapter using an *outgoing webhook* (HMAC-signed, configured per team) for inbound and an *incoming webhook* URL for proactive outbound. |
| [telegram.ts](../../packages/gateway/src/adapters/telegram.ts) | Telegram Bot API adapter. Inbound: long polling via getUpdates (no public URL needed). |
| [webchat.ts](../../packages/gateway/src/adapters/webchat.ts) | Web chat adapter: an embeddable chat widget channel served by Mercury itself (`POST /webhooks/<name>` with `{visitor, text}`; replies are queued per visitor and fetched with `GET /webhooks/<name>?visitor=<id>`). |
| [webhook.ts](../../packages/gateway/src/adapters/webhook.ts) | Generic webhook adapter — the simplest way to connect any system. |
| [whatsapp.ts](../../packages/gateway/src/adapters/whatsapp.ts) | WhatsApp Business Cloud API adapter. Inbound: Meta webhook (GET verify handshake + POST events signed with X-Hub-Signature-256). |
| [x.ts](../../packages/gateway/src/adapters/x.ts) | X (formerly Twitter) adapter — direct messages. Inbound: Account Activity API webhook, which first issues a CRC GET challenge (answered with a base64 HMAC of the crc_token) and then POSTs direct_message_events signed with the `x-twitter-webhooks-signature` header. |

## packages/gateway/src/mail

| File | What it does |
|---|---|
| [imap.ts](../../packages/gateway/src/mail/imap.ts) | Minimal IMAP4rev1 client: LOGIN, SELECT, SEARCH UNSEEN, FETCH BODY.PEEK[], STORE \Seen, LOGOUT. |
| [smtp.ts](../../packages/gateway/src/mail/smtp.ts) | Minimal SMTP client (RFC 5321) over node:net / node:tls: EHLO, optional STARTTLS, AUTH PLAIN, MAIL FROM, RCPT TO, DATA. |

## packages/mcp/src

| File | What it does |
|---|---|
| [client.ts](../../packages/mcp/src/client.ts) | MCP client manager: connects to external MCP servers (stdio, Streamable HTTP, SSE), discovers their tools and registers them as Mercury tools named `mcp_<server>_<tool>` (toolset `mcp:<server>`), honouring include/exclude filters. |
| [index.ts](../../packages/mcp/src/index.ts) | @mercury/mcp — MCP client manager (external servers) and Mercury's own MCP server. |
| [presets.ts](../../packages/mcp/src/presets.ts) | Curated MCP connector presets. |
| [server.ts](../../packages/mcp/src/server.ts) | Mercury as an MCP server. External, authorized apps (Claude Desktop, IDEs, other agents) can control Mercury over stdio or Streamable HTTP (`/mcp`, Bearer API token). |

## packages/runtime/src

| File | What it does |
|---|---|
| [backend.ts](../../packages/runtime/src/backend.ts) | McpBackend implementation: what external MCP clients can do with Mercury. |
| [folders.ts](../../packages/runtime/src/folders.ts) | Project folders for the front-ends: the API of the web interface and the `/folder` command. |
| [index.ts](../../packages/runtime/src/index.ts) | @mercury/runtime — composition root. |
| [mcp-files.ts](../../packages/runtime/src/mcp-files.ts) | Keeps the MCP connections in step with the files they are set up in. |
| [mercury.ts](../../packages/runtime/src/mercury.ts) | Composition root: builds every subsystem from config and wires them into one `Mercury` instance shared by the CLI, the HTTP server and the MCP server. |

## packages/server/src

| File | What it does |
|---|---|
| [http.ts](../../packages/server/src/http.ts) | HTTP server (Fastify): body parsing (raw bodies kept for webhook signatures), authentication, error mapping, static web UI and route registration. |
| [index.ts](../../packages/server/src/index.ts) | @mercury/server — HTTP API, webhooks, MCP endpoint and web UI. |
| [self-update.ts](../../packages/server/src/self-update.ts) | Self-update (§2bg). |
| [static-files.ts](../../packages/server/src/static-files.ts) | Files of the web interface as they are sent to a browser. |
| [update-check.ts](../../packages/server/src/update-check.ts) | Update check (§2af). |

## packages/server/src/agents

| File | What it does |
|---|---|
| [orchestrator.ts](../../packages/server/src/agents/orchestrator.ts) | Session-scoped background agent orchestrator. |

## packages/server/src/routes

| File | What it does |
|---|---|
| [autonomy.ts](../../packages/server/src/routes/autonomy.ts) | Earned Autonomy routes: run receipts, receipt verification, undo of a run's workspace file changes, and the per-tool autonomy levels. |
| [core.ts](../../packages/server/src/routes/core.ts) | Core routes: health, auth, users, tokens, chat (SSE), sessions, attachments, voice, approvals. |
| [integration.ts](../../packages/server/src/routes/integration.ts) | Integration endpoints: adapter webhooks, MCP (streamable HTTP) and Prometheus metrics. |
| [llm.ts](../../packages/server/src/routes/llm.ts) | LLM model and provider configuration routes behind the Web UI LLM panel. |
| [manage.ts](../../packages/server/src/routes/manage.ts) | Management routes used by the web UI panels: tools, MCP, skills, memory, workflows, scheduler, gateway, models/router/budgets, reflections, decisions, observability/debug, help, i18n and settings. |
| [telegram.ts](../../packages/server/src/routes/telegram.ts) | Set up the Telegram bot in the web UI: check a token, save it and switch the bot on without a restart, or remove it again. |

## packages/tools/src

| File | What it does |
|---|---|
| [index.ts](../../packages/tools/src/index.ts) | @mercury/tools — built-in tool library, polyglot tool runner, terminal/browser backends and the execute_code sandbox. |
| [util.ts](../../packages/tools/src/util.ts) | Small helpers shared by built-in tools. |

## packages/tools/src/browser

| File | What it does |
|---|---|
| [backends.ts](../../packages/tools/src/browser/backends.ts) | Browser backends behind one small interface: - playwright: real headless Chromium (only if the optional `playwright` package is installed) - cdp: attach to an existing Chrome via `tools.browser.cdpUrl` (also through playwright) - fetch: dependency-free fallback; fetches HTML, exposes links as clickable refs Pages are presented to the model as a numbered "snapshot" of text + interactive elements. |

## packages/tools/src/builtin

| File | What it does |
|---|---|
| [agents.ts](../../packages/tools/src/builtin/agents.ts) | Multi-agent, scheduling and messaging tools. - delegate_task: spawn isolated subagents (max N parallel per agent, max depth) - run_workflow / list_workflows: multi-agent workflow templates - schedule_*: cron / natural-language jobs with delivery - send_message: deliver text to a gateway platform (Telegram, Slack, ...) |
| [browser.ts](../../packages/tools/src/builtin/browser.ts) | Browser tools (toolset "browser"). One browser session per user, created lazily. |
| [code.ts](../../packages/tools/src/builtin/code.ts) | Code tools: execute_code sandbox (toolset "code") and git helpers (toolset "git"). |
| [coding.ts](../../packages/tools/src/builtin/coding.ts) | Coding-agent reliability tools (toolset "files", Phase 2). Built entirely on the Phase-1 coding backbone (path policy, read-before-write file-state guard, output limiter, OK/PARTIAL/ERROR result conventions, edit helpers, the patch parser and the TypeScript diagnostics helper). |
| [compose.ts](../../packages/tools/src/builtin/compose.ts) | Skill composition tool (toolset "skills"). |
| [data.ts](../../packages/tools/src/builtin/data.ts) | Data tools (toolset "data"): JSON querying, CSV parsing, YAML⇄JSON, SQLite queries, archives and document text extraction; plus "system" info. |
| [decisions.ts](../../packages/tools/src/builtin/decisions.ts) | Decision tools (toolset "decisions"): give the agent direct access to the Jev-style DecisionEngine for calibrated choices, yes/no judgments and graded scores; plus an ad-hoc vector store (toolset "vector") for semantic search over snippets. |
| [docs.ts](../../packages/tools/src/builtin/docs.ts) | Documentation lookup (toolset "docs", Phase 3 §7). |
| [documents.ts](../../packages/tools/src/builtin/documents.ts) | Document-generation tools (toolset "data"): turn Markdown/HTML source or structured data into real files (PDF, Word .docx, HTML, PowerPoint .pptx, Markdown, Excel .xlsx) and return them as attachments so they are sent back to the user — mirroring media.ts's image_generate / text_to_speech. |
| [domain.ts](../../packages/tools/src/builtin/domain.ts) | Domain tools. Dependency-free specialist tools a self-contained coding agent needs. |
| [exec.ts](../../packages/tools/src/builtin/exec.ts) | Execution tools (toolset "exec"): run Python programs, run shell scripts (BASH / sh / PowerShell) and launch host applications. |
| [extend.ts](../../packages/tools/src/builtin/extend.ts) | extend_yourself (toolset "skills"): the way from a request to a new tool. |
| [file-access.ts](../../packages/tools/src/builtin/file-access.ts) | How the file tools reach a file: inside the folder of the run, past the list of protected files, and through the editor when the run was started from one, so that open files there show the change. |
| [files.ts](../../packages/tools/src/builtin/files.ts) | File tools (toolset "files"). All paths go through the path jail; every write is snapshotted first so `/rollback` can undo agent edits. |
| [forge.ts](../../packages/tools/src/builtin/forge.ts) | Code-hosting / CI tools (toolset "forge", Phase 3 §5) for GitHub. |
| [git-tools.ts](../../packages/tools/src/builtin/git-tools.ts) | Advanced git tools (toolset "git", Phase 3 §4.4-§4.5). Dependency-free — shells out to the system `git` binary via runInPlace (where the files of the run are) and formats structured, token-cheap output with the §0.7 OK/ERROR conventions and the output limiter. |
| [language.ts](../../packages/tools/src/builtin/language.ts) | What the language servers are used for: `code_lookup` and `code_rename`, the errors of a file right after it was changed, and the `diagnostics` of languages that have no `tsc`. |
| [media.ts](../../packages/tools/src/builtin/media.ts) | Media tools (toolset "media"): image generation, TTS, STT, image description (vision). |
| [memory.ts](../../packages/tools/src/builtin/memory.ts) | Memory & skills tools (toolsets "memory" and "skills"). - memory: curated MEMORY.md / USER.md (bounded, always in the prompt) - memory_store / memory_recall / memory_forget: long-term semantic + keyword memory - session_search. |
| [notebook.ts](../../packages/tools/src/builtin/notebook.ts) | Jupyter notebook tools (toolset "notebook", Phase 4 §9). Dependency-free. |
| [presentations.ts](../../packages/tools/src/builtin/presentations.ts) | Presentation-generation tool (toolset "data"): turn a structured outline into a valid, non-empty PowerPoint .pptx using python-pptx, then VALIDATE the result by parsing it back (slide count + non-empty text per slide). |
| [shell-undo.ts](../../packages/tools/src/builtin/shell-undo.ts) | Makes the changes a command does to the files of a folder part of the checkpoint and the undo data of the run. |
| [terminal.ts](../../packages/tools/src/builtin/terminal.ts) | Terminal & process tools (toolsets "terminal" and "process"). |
| [utility.ts](../../packages/tools/src/builtin/utility.ts) | Utility tools (toolset "utility"): calculator, time/date, unit conversion, text helpers (regex, diff, stats, hash, base64, uuid) and a per-session todo list. |
| [walk.ts](../../packages/tools/src/builtin/walk.ts) | Going through the files of a project, without what nobody wants to look at. |
| [web.ts](../../packages/tools/src/builtin/web.ts) | Web tools (toolset "web"): search, fetch/extract, raw HTTP, RSS and weather. |
| [wiki.ts](../../packages/tools/src/builtin/wiki.ts) | LLM-Wiki tools (toolset "wiki"). Karpathy's ingestion-time synthesis pattern. |

## packages/tools/src/coding

| File | What it does |
|---|---|
| [diagnostics-helper.ts](../../packages/tools/src/coding/diagnostics-helper.ts) | TypeScript diagnostics helper (dependency-free — drives the PROJECT'S OWN `tsc`, never a bundled language server). |
| [edit-helpers.ts](../../packages/tools/src/coding/edit-helpers.ts) | edit_file helpers (coding backbone — edit hardening). |
| [file-state.ts](../../packages/tools/src/coding/file-state.ts) | File state tracker / read-before-write guard (coding backbone §0.2). |
| [folder-snapshot.ts](../../packages/tools/src/coding/folder-snapshot.ts) | What a shell command changed in a folder, so that it can be taken back like the changes of the file tools. |
| [ignore.ts](../../packages/tools/src/coding/ignore.ts) | `.gitignore` rules for the tools that look through a folder. |
| [index.ts](../../packages/tools/src/coding/index.ts) | Coding-agent reliability backbone (Section 0). Shared, dependency-free infrastructure that the file tools (read_file/write_file/edit_file) route through. |
| [output-limit.ts](../../packages/tools/src/coding/output-limit.ts) | Output limiter (coding backbone §0.3). |
| [own-copy.ts](../../packages/tools/src/coding/own-copy.ts) | A working copy of the project for one subagent. |
| [patch.ts](../../packages/tools/src/coding/patch.ts) | Codex-style patch envelope parser + applier (dependency-free, Node strings only). |
| [repo-map.ts](../../packages/tools/src/coding/repo-map.ts) | Repository map — compact structural overview (coding backbone §3.2). |
| [result-format.ts](../../packages/tools/src/coding/result-format.ts) | Tool-result formatting conventions (coding backbone §0.7). |

## packages/tools/src/lsp

| File | What it does |
|---|---|
| [client.ts](../../packages/tools/src/lsp/client.ts) | The conversation with one language server: JSON-RPC over its input and output, as the Language Server Protocol describes it. |
| [installed.ts](../../packages/tools/src/lsp/installed.ts) | Which language servers this computer has, and how the others get here (`mercury language-servers`). |
| [languages.ts](../../packages/tools/src/lsp/languages.ts) | The language servers Mercury knows: which files they are for, how they are started and installed. |
| [pool.ts](../../packages/tools/src/lsp/pool.ts) | The language servers that run at the moment: started when one is needed, used by all runs in the same folder, stopped when nobody asks any more. |
| [server.ts](../../packages/tools/src/lsp/server.ts) | One running language server and the files it was told about. |

## packages/tools/src/polyglot

| File | What it does |
|---|---|
| [runner.ts](../../packages/tools/src/polyglot/runner.ts) | Polyglot tool protocol: a tool is a folder with `tool.json` + an executable in any language. |
| [tool-folders.ts](../../packages/tools/src/polyglot/tool-folders.ts) | The tool folders of a running Mercury: which ones exist, which of them can be used, and what changes while Mercury runs. |

## packages/tools/src/sandbox

| File | What it does |
|---|---|
| [docker.ts](../../packages/tools/src/sandbox/docker.ts) | isolated execution by default. |
| [execute-code.ts](../../packages/tools/src/sandbox/execute-code.ts) | execute_code sandbox (Hermes "programmatic tool calling"). The model writes a Python or JavaScript script; the script runs in a child process in a temp directory and can call Mercury tools via `call_tool(name, **args)` (Python) or `await callTool(name, args)` (JS). |

## packages/tools/src/synthesis

| File | What it does |
|---|---|
| [runners.ts](../../packages/tools/src/synthesis/runners.ts) | Out-of-process compile + test runners for self-extending tools. |

## packages/tools/src/terminal

| File | What it does |
|---|---|
| [backends.ts](../../packages/tools/src/terminal/backends.ts) | Terminal backends: where shell commands actually run. - auto: docker when a Docker daemon is reachable, otherwise the command is refused (fail closed); see sandbox/docker.ts - docker. |
| [place.ts](../../packages/tools/src/terminal/place.ts) | Where a program runs that works on the files of a run: git, the checks of a project, archives. |
| [processes.ts](../../packages/tools/src/terminal/processes.ts) | Background process manager (Hermes `process` tool): start long-running commands (dev servers, watchers), read their output later, and kill them. |
| [project-container.ts](../../packages/tools/src/terminal/project-container.ts) | The container of a folder: commands, checks and git of one conversation run here, on the very files the file tools see. |
| [project-git.ts](../../packages/tools/src/terminal/project-git.ts) | git for the parts of Mercury that are no tool: `@diff` and `@staged` in a message, and the copy of a repository into a new project folder. |
