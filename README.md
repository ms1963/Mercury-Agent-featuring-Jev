![Mercury Agent](assets/mercury_agent.png)

# Mercury Agent

A self-hosted, extensible **agentic AI platform** in TypeScript.
*CLI · Web UI (with hands-free voice mode) · 20 chat gateways · multi-agent workflows · persistent memory · 123 tools · self-extending tools · MCP client & server*

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.5-5FA04E.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6.svg)
![Release](https://img.shields.io/badge/release-v5.12.0-6f42c1.svg)

---

> **v5.12.0 — GREEN means GREEN, Jev made visible, edit/delete your own items.** A tool marked GREEN
> in Tools & MCP now runs with no prompt; Jev screens untrusted tool output instead. `mercury decisions
> status|check` and a Settings card prove that Jev is used with real LLMs. User skills, workflows,
> schedules, distilled skills, synthesized tools, MCP servers and plugins can be edited and deleted.
> See [CHANGELOG.md](CHANGELOG.md) and [STATUS.md](STATUS.md).

> **v5.11.2 — the Handbook is current again.** [docs/HANDBOOK.md](docs/HANDBOOK.md) now documents
> v5.11.2: the real tool, panel and adapter inventory (123 tools in 25 toolsets, 28 panels, 20 adapters),
> the Settings → Updates self-update and `mercury update`, the GREEN/YELLOW/RED tool approval model,
> the proactive companion, and a new section on using Mercury from Zed/VS Code/Neovim and from your own
> programs (HTTP API, `createMercury()`), plus a task finder that maps everyday jobs to the right section.

> **v5.11.1 — the Settings → Updates button now works on macOS.** It restarts Mercury via launchd
> (or relaunches a Terminal-started `mercury serve`), finds Homebrew's `node`/`npm` under launchd,
> checks its tools before touching anything, never downgrades, and tells you the exact next step when
> a manual restart is needed. See [docs/help/updates.md](docs/help/updates.md).

> **What's new in v5.11.0 — a documentation overhaul.** Every guide was reviewed for
> readability, completeness and correctness against what the source actually supports, and a new
> **[documentation index](docs/README.md)** groups all guides by audience — **user**, **developer**
> and **administrator** — so anything you need is one click away. Highlights: a full HTTP-API
> reference now covers the self-update endpoints; editor/IDE integration (Zed, VS Code, Neovim) via
> the **ACP** and **LSP** servers and the **MCP** tool surface is documented end-to-end
> ([docs/help/acp.md](docs/help/acp.md), [docs/help/lsp.md](docs/help/lsp.md),
> [docs/help/mcp.md](docs/help/mcp.md)); and both update paths — the **Settings → Updates** self-update
> and the CLI `mercury update` — are written up in [docs/help/updates.md](docs/help/updates.md). Start
> at the **[docs index](docs/README.md)**.

> **What's new in v5.3.4 — a reliable chat Web UI + a unified proactive companion.** The chat
> panel's data-loss and session defects are fixed: "Continue in chat" now reopens the session you
> picked (the root cause was a split ES-module identity between the versioned and unversioned
> `chat.js`, resolved by re-reading the shared `localStorage` session pointer every render), freshly
> selected sessions render their history, queued turns surface their answers, blank tool-step bubbles
> are filtered, and the run-settings (⚙) / conversation-switcher (🗂) popovers are no longer clipped
> under the sidebar (v5.2.0–v5.3.4; `docs/GAPS.md` §2aw–§2ba). Proactive skills became one unified
> **AgentSkills.io** model — every companion skill is now a `SKILL.md` that appears in the Skills
> panel with a **Proactive** badge, the companion can **derive** new skills from your profile, and
> operators can add their own. v5.3.0 renamed **Duet → Companion**, added a per-user workspace, an
> on-the-fly **LLM** panel, a config-driven LLM default + ordered fallback chain, and stocks/travel
> background skills; v5.1.0 added the **morning briefing** chief-of-staff digest and a working
> file-backed **calendar adapter** (20 built-in adapters). The database was verified healthy
> throughout the data-loss work — nothing was lost server-side.

> **What's new in v5.1.0 — Duet alignment: your proactive chief of staff.** A new
> **morning briefing** proactive skill aggregates the day into one digest — top priorities
> (reusing the proactive priority ranking), today's meetings with prep, and pending companion
> items — on demand via `mercury proactive briefing` or the `/briefing` slash command, and as a
> daily Duet item. A working, file-backed **calendar adapter** replaces the old no-op calendar
> skill with real meeting prep (JSON events file; 20 built-in adapters now). And the **Duet
> companion panel** is reframed as your *proactive chief of staff* (EN/DE).

> **What's new in v5.0.0 — a proactive companion agent.** Mercury gains a sensitive,
> user-authored **user profile** (`~/.mercury/user-profile.json`, 0600, redacted from logs)
> holding your *expectations*, *preferences* and an append-only *learned* section; **session
> reflection** that learns what you like/dislike/prefer and extends the profile (always on,
> independent of the toggle); a **Proactive toggle** that, when enabled, runs a scheduled
> **background daemon** which spawns subagents for profile-driven skills — favourite-team news
> & fixtures, calendar day-ahead, genre movie recommendations, product-offer monitoring,
> important-mail alerts and interest-topic news; and a **Claude-Duet-style companion side
> panel** in the chat where the companion surfaces suggestions you can keep, dismiss or send
> to chat. New CLI `mercury user-profile show|reflect` and `mercury proactive daemon`, slash
> `/profile` and `/reflect`, fully bilingual EN/DE.

> **What's new in v3.0.0 — a complete Web UI overhaul.** Five phases, all dependency-free, no-build
> vanilla JS: grouped/collapsible navigation with a mobile drawer; an in-place chat conversation
> switcher with per-message actions (copy / regenerate / edit & resend) and richer markdown;
> accessible, focus-trapped modals replacing every native `prompt`/`confirm`; schema-driven
> tool-run forms; a full accessibility & polish pass (loading/empty states, status semantics,
> WCAG-AA contrast, reduced-motion, density toggle); and split, lazy-loaded admin panels with
> client-side catalog caching. See [docs/WEB_UI.md](docs/WEB_UI.md) and the
> [CHANGELOG](CHANGELOG.md#300---2026-11-29).

Mercury Agent is a self-hosted, extensible **agentic AI platform** in TypeScript: a CLI, a web UI, chat-platform
gateways, multi-agent workflows, persistent memory, skills, 123 tools and MCP (client **and** server).
It is built to be a **superior open-source alternative** to closed agents like OpenClaw and Hermes
Agent, and adds a typed **decision engine (Jev)** that routes models, judges risk, triages messages
and drives reflection.

Mercury requires a **real LLM provider** — there is no built-in model. Point it at any of:
**OpenRouter**, **Ollama**, **LM Studio**, any **OpenAI-compatible** API, or **Anthropic**
(local or remote). Configuration/usage of the **Jev** decision engine is entirely **optional**.
See [docs/PROVIDERS.md](docs/PROVIDERS.md) for one-line setups.

> The deterministic mock provider used by the automated test suite is disabled in normal
> operation; it is only enabled when `MERCURY_ENABLE_MOCK=1` is set.

> Status: the **core agent loop has been exercised against real LLMs** (Abacus RouteLLM: route-llm,
> gpt-5.5, claude-sonnet-5 — real chat, tool execution, self-distilling skills, routing-learning and
> token/cost accounting, 2026-11-23). Since v5.12.0 the Jev decision engine is verified live with
> `mercury decisions check`. Chat platforms and voice/STT-TTS remain offline/mock-only. See [STATUS.md](STATUS.md) §0 for the live-test detail and the full
> tested-vs-untested breakdown.

## Quickstart

Requires **Node.js ≥ 22.5** (uses the built-in `node:sqlite`).

```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
npm install && npm run build
node packages/cli/dist/bin.js setup            # interactive: admin user + LLM provider
node packages/cli/dist/bin.js serve            # web UI + API on http://localhost:3000
```

For a **guided cross-platform install + configure + deploy** (Linux/macOS: `scripts/mercury-setup.sh`;
Windows: `scripts/mercury-setup.ps1`) that prompts for the LLM provider (OpenRouter/Ollama), model, Jev
and voice, then deploys an auto-starting service (systemd/launchd/Scheduled Task) — and a matching
teardown (`scripts/mercury-teardown.{sh,ps1}`) that stops and completely erases it — see those scripts
under `scripts/`.

Or run `./install.sh` (builds and `npm link`s a global `mercury` binary), or use Docker:

```bash
docker compose up -d        # data persists in the mercury-data volume
```

The default image is slim and does **not** bundle the offline voice engines. For in-container
offline STT/TTS, build the voice-enabled image (ships `ffmpeg` + `whisper` + `piper`; larger, as
it includes CPU PyTorch):

```bash
docker compose --profile voice up -d --build mercury-voice   # or: docker build -f Dockerfile.voice -t mercury-agent:voice .
```

Open the web UI. **The first account you register becomes admin.** Before Mercury can answer,
configure **one** LLM provider (see [docs/PROVIDERS.md](docs/PROVIDERS.md)) — for example:

```bash
# Local, no API key — just run Ollama / LM Studio, then:
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury model ollama/llama3.1

# Or a cloud key in ~/.mercury/.env (ChatLLM / OpenRouter / OpenAI / Anthropic):
echo 'CHATLLM_API_KEY=s2-...' >> ~/.mercury/.env       # Abacus.AI ChatLLM / RouteLLM
mercury model chatllm/route-llm
# …or OPENROUTER_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY — e.g.:
# mercury model openrouter/openai/gpt-4o-mini
```

Setting `OPENROUTER_API_KEY` also enables the **optional** Jev decision model (`typesafe/jev-1.13`).
Copy [`.env.example`](.env.example) to `~/.mercury/.env` and [`mercury.example.yaml`](mercury.example.yaml)
to `~/.mercury/config.yaml` for a documented starting point.


`mercury setup` runs an interactive first-run wizard. `mercury doctor` checks the environment.
`mercury help <topic>` and the web **Help** panel document everything — in **complete English and
German** (42 help topics in each language, in sync, plus full EN/DE message-catalog parity for the UI
and CLI). German is served when the locale is `de` — set it with `MERCURY_LANG=de`, `MERCURY_LOCALE`,
or `locale: de` in the config — and always falls back to English.

## Feature matrix

| Area | What you get |
|---|---|
| **Agent loop** | Streaming ReAct-style loop, patterns (react, plan-execute, reflexion…), subagents, `/stop`, `/retry`, `/undo`, `/compress`, `/rollback` |
| **LLM providers** | OpenRouter, Ollama, LM Studio, any OpenAI-compatible API, Anthropic (local **or** remote); a model router with tiers; per-user/model token and cost **budgets** |
| **Economics & routing** | Cheapest-model-likely-to-succeed selection with **local vs frontier lanes** (routine tasks stay on the near-zero-cost local lane, harder tasks go to frontier/default); **hard per-task budgets** that halt or escalate on exceed; a running **cost-vs-value** estimate (cost so far, projected final cost, value/cost ratio, budget-used) via `GET /api/tasks` and the Models & budgets panel; configure under `router.economics` and `budgets.perTask`; an **automatic provider/model fallback chain** (`mercury fallback`, config `llm.fallback`) tried in order when a model is unavailable, and **criteria-based model selection** (`mercury route`, config `llm.routing`) that picks a model per request by tags (general/code/reasoning/fast/cheap/vision/local/private) |
| **Decision engine (optional)** | `jev` (OpenRouter decisions API) or the configured `llm`; drives model routing, injection classification, tool-approval "smart" mode, gateway triage, retries and reflection. Falls back to a safe heuristic when unconfigured |
| **Memory** | Working, episodic (sessions + search), semantic facts, procedural (skills), user model, shared blackboard; `MEMORY.md` / `USER.md` |
| **Reflection** | Post-run lessons and user-model updates, viewable in the UI |
| **Skills** | agentskills.io `SKILL.md` format, bundled examples, install from path/git; **self-distilling skills** — the agent distils reusable, parameterized skills from its own successful (or 👍-rated) runs, governs them (review → approve, versioned, auto-promote/retire by success-rate & cost) and reuses an approved match as a "proven skill" plan hint; `GET /api/distilled-skills`, **Distilled Skills** panel; **off by default** under `skills.distill` |
| **Tools** | 123 built-ins in 25 toolsets (files, shell, web, code, memory, scheduling, data, media, utility…) — including on-the-fly document/spreadsheet generation (PDF, Word, Excel, PowerPoint), **document read/write** (`document_read`/`document_write` for .docx/.md/.txt/.pdf/.html), **local media** (`open_image`/`open_audio`/`open_video`), **execution tools** (`run_python`/`run_shell_script`/`run_application` — security-sensitive, approval-gated, **disabled by default**), text-to-speech, and `offer_download` (returns agent-produced files/folders as real, clickable download links — a directory is zipped automatically) — see [docs/TOOLS.md](docs/TOOLS.md); **per-category _and_ per-tool enable/disable** (config `tools.enabled`/`tools.disabled`, `mercury tools enable`/`disable <tool>`, or the Web UI Tools panel); **polyglot tools** in any language via `tool.json` |
| **Personalities** | One built-in persona (`default`) plus drop-in `*.md` persona files; bundled examples in [`personalities/`](personalities); add your own in `~/.mercury/personalities/` |
| **MCP** | Client (stdio/HTTP servers become tools) and server (`/mcp` streamable HTTP with scoped tokens, or `mercury mcp serve` over stdio) |
| **Workflows** | YAML templates: single, pipeline, round-robin, coordinator-worker, tree, map-reduce, router, blackboard, debate, **planner-executor** (decompose → execute with configurable min/target/max steps + re-plan-on-failure, so runs go deeper instead of terminating too early) |
| **Scheduler** | Natural-language (“every day at 9am”) or cron schedules that run agent tasks |
| **Gateway** | 20 adapters: Telegram, Discord, Slack, WhatsApp, Facebook, X (Twitter), LinkedIn (outbound), Signal, Matrix, Mattermost, Teams, IRC, Email, SMS, Home Assistant, RSS, Calendar (file-backed), webhook, webchat, CLI; DM pairing codes, cross-platform continuity, voice-memo transcription, triage to human review |
| **Voice** | STT/TTS providers: OpenAI, local whisper / edge-tts / piper, or any command; mic recording and playback in the web UI |
| **Security** | scrypt + JWT, scoped API tokens, RBAC, layered prompt-injection guardrails, approvals, path jail, SSRF guard, secret redaction, hash-chained audit log; see [docs/SECURITY.md](docs/SECURITY.md) |
| **Governance & security** | Least-privilege **per-task credential grants** (scoped, time-limited, no standing keys; ephemeral credentials minted in-memory and never persisted); **policy-as-code** (declarative `allow`/`deny`/`approve` rules — e.g. "no payments over €100 without approval", "never email external domains") enforced before sensitive tool actions; prompt-injection **taint tracking** that marks and propagates untrusted tool output and can gate actions on it; a **replayable audit trail** (`GET /api/runs/:id/trace`) and a dedicated **Governance** panel; see [docs/SECURITY.md](docs/SECURITY.md) and [docs/PERMISSIONS.md](docs/PERMISSIONS.md) |
| **Verification** | Evidence-based completion checks — `test` (real shell command), `schema` (JSON-schema), `assertion` (substring/regex/predicate) and `critic` (decision engine as LLM judge) — combined into a 0..1 **confidence** score; checks run when requested (`POST /api/verify`, CLI) and results below `verification.confidenceThreshold` are **escalated for human review** instead of silently passing (agent runs are verified automatically only with `verification.autoVerify: true`); `GET/POST /api/verif…`, `/api/escalations`, dedicated **Verification** panel |
| **Reliability engineering** | **Record/replay** real runs as regression tests (diff status/tools/output), **chaos** fault injection into the real tool path (failures/timeouts/latency, seedable, tool-glob gated, **off by default**), and per-agent **SLOs** (success rate, intervention/escalation rate, cost-per-task vs targets); `mercury reliability …`, `GET /api/slo\|chaos\|recordings`, **Reliability** panel; configure under `reliability` |
| **Proactive (not annoying)** | Event-trigger framework — sources (**email** via the gateway, generic **webhook/CI**) → declarative rules → actions; an **interrupt-vs-defer priority model** so urgent events notify immediately and low-priority ones are **batched into a periodic digest** (via the scheduler); `mercury proactive …`, `GET /api/proactive`, `POST /api/proactive/events\|digest/flush\|poll`, **Proactive** panel; **disabled by default**, configure under `proactive` |
| **Learning from runs** | Learns from completed runs (**off by default**): injects **experience hints** from similar past successes, **auto-tunes model routing** per (difficulty bucket, model) from observed success rates (falls back to economics), and records **failure playbooks**; `mercury learn <stats\|hints\|playbooks>`, `GET /api/learning*`, **Learning** panel; configure under `learning` |
| **Skill composition & MCP presets** | `skill_compose` runs a skill with other skills/tools as a cached pipeline (depth limit + cycle guard); curated **MCP connector presets** — the 5 core (filesystem, fetch, github, git, sqlite) plus **14 optional integrations** (Google Calendar, CalDAV, Slack, Playwright, Puppeteer, Brave Search, Tavily, Redis, PostgreSQL, Discord, Microsoft Teams, Notion, Confluence, Obsidian), **all disabled by default**, each with honest provenance + env-var placeholders, toggled at runtime via CLI (`mercury mcp <presets\|status\|enable\|disable>`) or the Web UI Integrations panel; **gated `web_read`** tool (HTTP **or** headless-browser rendering + HTML-to-text behind the SSRF guard and approval/policy) |
| **Observability** | Event traces for every run, a **replayable run trace** (`GET /api/runs/:id/trace`) with per-step explanations and run totals, live debug stream with breakpoints and pause/resume, `mercury replay`, Prometheus `/metrics` |
| **Run replay & time-travel** | Every run's event stream is persisted as a per-run trace (migration #8); **scrub the timeline**, inspect the **reconstructed state** at any step, **edit an input and re-run from there** — forking a new linked run (`parent_run_id` + `from_step`) that reuses the upstream prefix and deterministically recomputes downstream (governance still applies); `mercury.traces` facade, `GET /api/traces`, `GET /api/runs/:id/timetravel`, `GET /api/runs/:id/state?step=N`, `POST /api/runs/:id/replay`, **Run Replay** panel; **on by default** under `replay` |
| **Evaluation-driven self-improvement** | Promote real (or 👍-rated) runs into labeled **eval cases** (expected tools/output/cost); a deterministic **scored regression gate** over pass-rate, cost-per-task, intervention-rate and output-similarity; a **governed auto-tuner** that proposes changes (routing/pattern/temperature/skill/prompt), tests each against the suite and keeps ONLY improvements that don't break the budget ceiling or governance-protected config; accepted tunes are **versioned & reversible**; `mercury.evals` facade, `GET/POST /api/evals/*`, **Evaluations & Auto-tune** panel; harness **on**, auto-tuning **off by default** under `evals.autotune` |
| **Governed long-term memory & knowledge** | The memory subsystem is **policy-governed, PII-aware, retention-bounded, namespaced and auditable**: writes/reads can be routed through policy, PII is **detected & redacted or blocked**, facts are scoped to **namespaces**, retention **prunes by TTL / max-items**, and every decision lands in a queryable **`memory_audit`** ledger. A **knowledge/RAG store** ingests docs and recalls with **provenance** (hybrid FTS+vector), grounding `buildContext()`; memory is a **bundle section** and **evals can measure memory lift**; `mercury.memory` facade, `mercury memory …`, `GET/POST /api/memory/*`, **Memory & Knowledge** panel; governance **off/soft by default** under `memory.governance` |
| **Multi-agent orchestration (teams)** | Named, persisted **teams** of roles/agents with a **strategy** (coordinator→workers, pipeline, debate) that **delegate subtasks** (reusing the spawner + blackboard), **aggregate** results and **degrade gracefully** when a member fails; runs are **governed** (per-run **budget ceiling**, approval gate, policy) and **auditable**, with persisted definitions & run records; `mercury.teams` facade, `mercury team …`, `GET/POST /api/teams/*`, **Teams** panel; **off by default** under `teams` |
| **Sharable Agent Bundles** | Export skills + workflows + personality + policy + MCP presets into one **versioned, signed artifact** ("Mercury pack") and install it into another instance in one command/endpoint; install **verifies the signature** (tamper detection), checks **version/compatibility**, is **idempotent**, and routes policy/MCP presets through the **governance/approval** path; `mercury.bundles` facade, `mercury bundle export\|inspect\|install`, `GET/POST /api/bundles/*`, **Agent Bundles** panel; **on by default** under `bundles` |
| **Self-extending tools (dynamic tool synthesis)** | Mercury can **draft a brand-new tool** when a capability is repeatedly missed and no registered tool provides it — **high-risk, so DISABLED BY DEFAULT** behind `selfExtension.enabled`. Every step is gated: threshold-based **gap detection** (`tool.miss` event, `missThreshold` default 3) → **LLM authoring** (name + schema + implementation + a **generated unit test** + a least-privilege **capability manifest**) → **validation before registration** (manifest deny-by-default → compile → the generated test, out-of-process, never `eval`) → **mandatory approval** before first run (unless `autoApprove`) → **sandboxed out-of-process execution** as a persisted polyglot tool folder (scrubbed env, no network unless declared, time/output caps) → **provenance + audit** → **persistence** across sessions; `mercury selfextend ...`, `GET/POST /api/selfextend/*`, **Self-Extend** admin panel; **off by default** under `selfExtension` (see [docs/GAPS.md](docs/GAPS.md) §2b for the threat model) |
| **Web UI** | Dependency-free, no-build SPA with **grouped, collapsible navigation** (Workspace / Build / Operate / Insights / Admin), a mobile hamburger **drawer**, and **lazy-loaded** panels. Chat has streaming, inline approvals, attachments, an in-place **conversation switcher**, per-message actions (**copy / regenerate / edit & resend**), copy-code buttons, richer markdown (tables), a collapsible **Activity** trace, and a Run-settings popover. All dialogs are **accessible, focus-trapped modals** (no native prompt/confirm) with typed-confirm for high-risk deletes and **schema-driven tool-run forms**; toast success/error/info + Undo; loading skeletons, empty states and running/queued/failed status badges. Accessibility (skip link, focus management, landmarks, WCAG-AA contrast, reduced-motion) and a **density toggle**. Panels: sessions, runs, workflows, memory, skills, tools/MCP, scheduler, integrations, models/budgets (cost-vs-value), governance, verification, reliability, distilled skills, run replay, evaluations & auto-tune, agent bundles, proactive, users, debug, reflections, help, unified **Settings**; dark/light; English/German |
| **Add-Ins** | Drop-in tools, personalities and permission profiles under `<dataDir>/addins/` — no source edits; `mercury addin list\|scaffold`; see [docs/ADDINS.md](docs/ADDINS.md) |
| **Permission profiles** | Per-agent/personality policies that can only further-restrict (strict intersection), `mercury perms list\|show`; see [docs/PERMISSIONS.md](docs/PERMISSIONS.md) |
| **LLM Wiki** | Ingestion-time knowledge synthesis (Karpathy's pattern): immutable `raw/` sources + LLM-authored cross-linked pages, with ingest / query / lint via `wiki_*` tools and `mercury wiki …`; see [docs/WIKI.md](docs/WIKI.md) |
| **Reliability** | Circuit breaker, saga/compensation, retry + exponential backoff, TTL cache and single-flight coalescing; see [docs/RELIABILITY.md](docs/RELIABILITY.md) |
| **Extensibility** | Plugins (tools, hooks, providers, patterns, templates, adapters), scaffolding via `mercury new …`; see [docs/EXTENDING.md](docs/EXTENDING.md) |

## What makes Mercury superior

Mercury is built to be a **superior open-source alternative** to closed agents like OpenClaw and
Hermes Agent. On top of a broad, familiar agent toolset it adds a coherent, **deterministically
tested** (offline, mock-provider) set of differentiators:

- **Jev decision engine** — a typed decision layer that routes models by task class / cost /
  capability, judges risk to drive "smart" tool approvals, triages gateway messages and triggers
  reflection, with a safe heuristic fallback when unconfigured.
- **Self-evaluation harness** — `mercury eval [--tag <t>] [--json]` runs a built-in deterministic
  benchmark against the agent (round-trip answers, explicit + natural-language tool dispatch,
  tool-result grounding, memory writes) and reports pass/score so regressions are caught in CI.
- **Resilient provider calls** — retryable errors retry with **exponential backoff + bounded jitter**
  (configurable `llm.retryBackoffMs` / `llm.retryJitter`), non-retryable errors fail fast, a
  per-model **circuit breaker** skips a model that keeps failing until it cools down, and a
  cross-model fallback chain is attempted; every retry emits a structured `llm.retry` event. These
  and the other reliability/efficiency primitives (saga/compensation, TTL cache, single-flight
  coalescing) are documented in [docs/RELIABILITY.md](docs/RELIABILITY.md).
- **Token + cost accounting** — per-call token counts and estimated cost (from per-1M-token model
  rates) recorded to the usage ledger, emitted as events, and surfaced per-run by `mercury eval`.
- **Live agentic status + traffic light** — instead of a static "Working", both the CLI and the Web UI
  show a continuously-updating status derived from real bus transitions (current action, running
  elapsed time, optional result/ETA), plus a traffic-light signal (all three states pulse): **🔴 red =
  busy / actively processing, 🟡 yellow = not done but needs your input, 🟢 green = all activities
  complete, ready for a new instruction**. The CLI renders a live single-line spinner (degrading to
  plain lines on a non-TTY and honouring `NO_COLOR`); the Web UI shows an accessible status strip whose
  text and dot pulse in every colour over the existing stream (disabled under reduced-motion). ETAs are
  shown only when genuinely derivable — never fabricated. Dependency-free.

See **[docs/COMPARISON.md](docs/COMPARISON.md)** for the full, honestly-scoped feature-by-feature
table, **[docs/GAPS.md](docs/GAPS.md)** for the command-level gap analysis vs Hermes plus a
prioritized roadmap, and [STATUS.md](STATUS.md) for what is tested vs not yet run against real services.

## Architecture

```mermaid
flowchart LR
  subgraph Frontends
    CLI[CLI / REPL]
    WEB[Web UI] -->|HTTP + SSE| SRV[HTTP server]
    CHAT[Chat platforms] --> GW[Gateway]
    MCPC[MCP clients] -->|/mcp| SRV
  end
  CLI --> RT
  SRV --> RT[Runtime: Mercury]
  GW --> RT
  SCH[Scheduler] --> RT
  EVT[Event sources<br/>email · webhook/CI] --> PRO[Proactive<br/>priority · interrupt-vs-defer · digest]
  PRO --> RT
  RT --> AG[Agent loop + patterns]
  RT --> WF[Workflow engine] --> AG
  AG --> RTR[Model router + budgets<br/>economics lanes · per-task budgets] --> LLM[LLM providers]
  AG --> TX[Tool executor + guardrails<br/>policy-as-code · grants · taint · chaos] --> TOOLS[Built-in / polyglot / MCP tools]
  AG --> VER[Verification<br/>evidence checks · confidence · escalation]
  AG --> MEM[Memory + skills]
  AG --> REF[Reflection]
  RT --> REL[Reliability eng.<br/>record/replay · SLOs]
  RTR & TX & REF & GW & VER & PRO --> DEC[Decision engine: Jev / LLM / heuristic]
  RT --> DB[(node:sqlite)]
```

Monorepo packages:

| Package | Role |
|---|---|
| `@mercury/core` | Config, DB, auth, LLM, decision engine, agent, memory, skills, workflows, scheduler, security |
| `@mercury/tools` | Built-in tools, terminal/browser backends, polyglot loader |
| `@mercury/mcp` | MCP client manager and Mercury MCP server |
| `@mercury/gateway` | Gateway controller and platform adapters |
| `@mercury/runtime` | Composition root (`createMercury()`) |
| `@mercury/server` | Fastify REST/SSE API, webhooks, `/mcp`, `/metrics`, static web UI |
| `@mercury/cli` | The `mercury` binary |

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Using Mercury with Zed / ACP editors

Mercury can act as a coding agent for editors that speak the [Agent Client
Protocol](https://agentclientprotocol.com) (ACP, by Zed Industries) — the editor is the *client*,
Mercury is the agent subprocess. Point Zed at the `mercury acp serve` command in your
`settings.json`:

```jsonc
{
  "agent_servers": {
    "Mercury": {
      "command": "mercury",
      "args": ["acp", "serve"]
    }
  }
}
```

Then pick **Mercury** as the agent in Zed's agent panel. (Any ACP-capable client works; the only
requirement is launching `mercury acp serve`.)

**Stdio contract.** ACP is JSON-RPC 2.0 as **newline-delimited JSON** (one message per line) over
the subprocess's stdin/stdout — *not* LSP `Content-Length` framing. `stdin`/`stdout` are reserved
for the protocol (Mercury logs to stderr); the command is non-interactive. Request ids are always a
string or integer (never `null`), and each message is handled individually (no JSON-RPC batching).

**Implemented methods / capabilities.**

- `initialize` — negotiates the integer protocol version and exchanges capabilities. Mercury
  advertises `loadSession=false` and `authMethods: []` (no auth — Mercury brings its own LLM
  config), and captures the client's `fs` / `terminal` capabilities.
- `session/new` → `sessionId`, `session/list` — isolated per-session history + working dir.
- `session/prompt` — drives Mercury's agent loop and **streams** `session/update` notifications:
  `agent_message_chunk` as the assistant text is produced, plus a `tool_call` (status
  `in_progress`) and a `tool_call_update` (`completed` / `failed`) for each tool it runs, then
  answers with a `stopReason` (`end_turn` / `cancelled` / ...).
- `session/cancel` (notification) — **aborts the in-flight turn** (model generation + running tool
  calls) and concludes it with `stopReason: "cancelled"`.
- **Agent→client requests** (used when the client advertises the matching capability):
  `session/request_permission` routes Mercury's permission-engine ASK decisions to the editor and
  honors the reply; `fs/read_text_file` / `fs/write_text_file` let the editor serve unsaved buffer
  contents (Mercury falls back to its own disk file tools when no `fs` capability is advertised).
- Vendor extensions `_mercury/tools/list` / `_mercury/tools/call` reach Mercury's full tool surface
  (ACP reserves the `_` prefix). `mercury acp info|methods` print the protocol surface (`--json`).

**Limitations (deferred).** `session/load` is not supported (`loadSession=false`); there is no
`auth/*` (no auth advertised); `terminal/*` client methods are not used — terminal work falls back
to Mercury's own terminal tool; image/audio prompt blocks degrade to text; and permission
"allow-always / reject-always" collapse to a per-turn allow/deny (no persisted grants). Long-lived
streams reconnect rather than assume a fixed ceiling.

## Documentation

> **Start here: [docs/README.md](docs/README.md) — the documentation index.** It groups every guide
> and help topic by audience (**user**, **developer**, **administrator**) and by task, so you can jump
> straight to what you need.

| Guide | For whom |
| --- | --- |
| **[docs/README.md](docs/README.md)** | **Documentation index** — all guides and help topics, organized by audience and task |
| [docs/EASY_START.md](docs/EASY_START.md) | **Absolute-beginner guide** — the gentlest path from zero to a first working chat |
| [docs/INSTALL_GUIDE.md](docs/INSTALL_GUIDE.md) | **New / non-technical users** — friendly, step-by-step: install, connect ChatLLM or Ollama (and optionally Jev), send prompts, create agents, change settings |
| [docs/QUICK.md](docs/QUICK.md) | A fast, plain-language quick start |
| [docs/HANDBOOK.md](docs/HANDBOOK.md) | **The end-to-end handbook** for users, admins and developers — one narrative from install to extending, with a task finder that maps everyday jobs to sections |
| [docs/GUIDE.md](docs/GUIDE.md) | **The complete manual** — every CLI command, config key, tool, endpoint and extension point ([PDF](docs/GUIDE.pdf)) |
| [docs/WEB_UI.md](docs/WEB_UI.md) | **Working with the web UI instead of the CLI** — start the server, sign in, and which panel replaces which command |
| [docs/TOOLS.md](docs/TOOLS.md) | **Complete reference of all 123 built-in tools**, grouped by toolset (auto-generated from source) |
| [docs/PROVIDERS.md](docs/PROVIDERS.md) | One-line LLM provider setups |
| [examples/env/](examples/env/) | Copy-paste `.env` files for 15 LLM providers (OpenAI, Anthropic, OpenRouter, ChatLLM, Groq, Mistral, DeepSeek, Gemini, Ollama, …) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/SECURITY.md](docs/SECURITY.md) · [docs/EXTENDING.md](docs/EXTENDING.md) | Design, security model, and how to extend Mercury |
| [docs/RELIABILITY.md](docs/RELIABILITY.md) | **Reliability & efficiency patterns** — circuit breaker, saga/compensation, retry/backoff, TTL cache, single-flight, and the `llm.circuitBreaker` config keys |
| [docs/WIKI.md](docs/WIKI.md) | **LLM Wiki** — ingestion-time knowledge synthesis (Karpathy's pattern): the `wiki_ingest`/`wiki_query`/`wiki_lint` tools, the `mercury wiki` CLI, directory layout and config keys |
| [docs/ADDINS.md](docs/ADDINS.md) | **Add-Ins** — add tools, personalities and permission profiles by dropping declarative files into `<dataDir>/addins/`, no source edits; manifest format, layout, the `mercury addin` CLI |
| [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | **Per-agent/personality permission profiles** — the effective-policy merge (intersection / most-restrictive) semantics with a worked example, and the `mercury perms` CLI |
| [docs/COMPARISON.md](docs/COMPARISON.md) | **Mercury vs Hermes Agent** — what Mercury adds beyond the parity baseline, honestly marked tested-vs-untested |
| [docs/GAPS.md](docs/GAPS.md) | **Capability gaps vs Hermes** — command-level diff (real Hermes install vs this repo) of what Mercury still lacks, with a prioritized roadmap |
| [STATUS.md](STATUS.md) | Honest tested-vs-untested status of every subsystem |

## Development

```bash
npm run build      # tsc project references
npm test           # vitest (offline)
npx eslint .       # lint
```

Configuration lives in `$MERCURY_HOME/config.yaml` (default `~/.mercury`). Use
`mercury config get|set <key>` to manage it. Deployment files: `Dockerfile`, `Dockerfile.voice` (offline voice baked in), `docker-compose.yml`,
`deploy/mercury.service` (systemd), `install.sh`.

## License

MIT
