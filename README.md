https://github.com/user-attachments/assets/781d4c37-202c-4a09-b374-a7ecf41b938f

Press play for a 5-minute introduction to Mercury. GitHub starts videos without sound: click the
speaker icon in the player to hear the narration. If the video does not start or stops early, reload
this page.

![Mercury Agent](assets/mercury_agent.png)

# Mercury Agent

**The self-hosted agent you can actually govern.**

Mercury is an open-source AI agent that runs on your own machine or server, with a CLI, a web UI and
chat gateways. Every action it takes goes through controls you own: per-tool approvals, rules written
as config, hard spending budgets, and a step-by-step replay of every run.

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.5-5FA04E.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6.svg)
![Release](https://img.shields.io/badge/release-v6.7.0-6f42c1.svg)

[![Install on macOS with Homebrew](https://img.shields.io/badge/macOS-Homebrew-2742d8?style=for-the-badge&labelColor=00072a&logoColor=white&logo=apple)](https://ms1963.github.io/Mercury-Agent-featuring-Jev/#macos)
[![Install on Windows with winget or Scoop](https://img.shields.io/badge/Windows-winget_%C2%B7_Scoop-2742d8?style=for-the-badge&labelColor=00072a&logoColor=white)](https://ms1963.github.io/Mercury-Agent-featuring-Jev/#windows)
[![Install on Linux with apt, dnf, zypper or Homebrew](https://img.shields.io/badge/Linux-apt_%C2%B7_dnf_%C2%B7_zypper-2742d8?style=for-the-badge&labelColor=00072a&logoColor=white&logo=linux)](https://ms1963.github.io/Mercury-Agent-featuring-Jev/#linux)
[![Install with npm](https://img.shields.io/badge/npm-mercury--agent--jev-2742d8?style=for-the-badge&labelColor=00072a&logoColor=white&logo=npm)](https://www.npmjs.com/package/mercury-agent-jev)

On a Mac, or on Linux with Homebrew:

```bash
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent
mercury setup && mercury serve        # web UI on http://localhost:3000
```

The [install page](https://ms1963.github.io/Mercury-Agent-featuring-Jev/) has the commands for every system to copy; they are also in [Install](#install) below.

This README describes the current release. Release notes for every version are in
[CHANGELOG.md](CHANGELOG.md); the honest tested-vs-untested breakdown is in [STATUS.md](STATUS.md).

---

## Why Mercury: five controls most agents do not have

Most agents ask you to trust them. Mercury lets you decide in advance what the agent may do, stops it
when it reaches a limit, and shows you afterwards exactly what it did. These five controls are part
of the core, not plugins.

### 1. Tool approvals: green, yellow, red

Each of the 124 built-in tools has a state. **Green** runs without asking. **Yellow** waits for a
human to approve every single call. **Red** can never run. Out of the box only `delete_file` and the
`exec` toolset (`run_python`, `run_shell_script`, `run_application`, which is also switched off) are
red; everything else starts green. Set the tools you want to sign off case by case to yellow, in
the Tools panel or in config.

![The approval card in chat: execute_code is yellow, so the agent stops and shows the exact code before it runs](docs/screenshots/tool-approval.png)

![Tools & MCP panel: per-tool green / yellow / red, with delete_file red by default](docs/screenshots/tool-states.png)

```yaml
tools:
  approvals:
    toolStates:
      execute_code: yellow    # ask me every time
      terminal: yellow
      write_file: yellow
      delete_file: red        # never
```

### 2. Rules written as config (policy-as-code)

Declarative rules are checked before every tool call. A `deny` rule blocks the call for every tool,
green ones included. Rules can look at arguments (amounts, URLs, recipients) and at **taint**:
once untrusted web content enters the context, a `whenTainted` rule can block code execution outright.

```yaml
security:
  policies:
    rules:
      - id: shell-never-when-tainted
        description: No code execution once untrusted web content is in context
        tool: execute_code
        effect: deny
        whenTainted: true
      - id: http-allowlist
        description: HTTP calls outside the allowlist are blocked
        tool: http_request
        effect: deny
        field: url
        allowedValues: ["https://api.github.com/*", "https://nodejs.org/*"]
      - id: refund-cap
        description: Refunds over 50 EUR are blocked
        tool: "*refund*"
        effect: deny
        maxAmountField: amount
        maxAmount: 50
```

Rules can also use `effect: approve`. The call such a rule matches asks for sign-off
even when the tool is green; calls the rule does not match still run without a prompt. With nobody
there to answer, `tools.approvals.unattended` decides (`deny` refuses, `gate` lets the smart gate
decide). For sign-off on every call of a tool, mark it yellow.

![Governance panel: the rules above next to the two built-in rules, with a policy tester](docs/screenshots/policy-as-code.png)

### 3. Budgets

Caps per user, per model and per period, plus a hard cap per task. When a cap would be exceeded the
run halts or escalates instead of quietly spending more. Usage and cost are recorded per call.

```yaml
budgets:
  adminBypass: false   # default true: admins are not capped
  rules:
    - { user: "*",   model: "*", period: daily,   maxCost: 2 }
    - { user: alice, model: "*", period: monthly, maxCost: 25, maxTokens: 5000000 }
  perTask:
    maxCost: 0.50
    onExceed: halt
```

![Models & budgets panel: budget rules and the 30-day usage ledger](docs/screenshots/budgets.png)

### 4. Step-by-step run replay

Every run is stored as an ordered trace: each model call, tool call, taint event and decision, with
tokens and cost. Scrub the timeline, inspect the reconstructed state at any step, or edit the input
and re-run from that step as a new linked run. `mercury replay <runId>` prints the same trace in the
terminal, and the hash-chained audit log (`mercury audit verify`) shows it was not altered.

![Run Replay panel: a 29-step trace with model calls, a page read from the web, and a code call refused by the rule shell-never-when-tainted](docs/screenshots/run-replay.png)

### 5. Earned autonomy: receipts, levels, undo

Every run that used a tool ends with a signed receipt: each action, who approved it, which policy rule
matched, what it cost, and an anchor into the audit chain. **Verify** checks it; `mercury receipt
verify <runId>` does the same in the terminal. Each tool also earns an autonomy level from 0 (ask every
time) to 3 (run without asking, within budget): clean calls raise it, errors and incidents lower it,
and an admin caps or pins it. The default mode `track` only records and shows levels; `enforce` lets
them drive approvals. Workspace file changes can be undone per run, with conflict detection. See
`/help autonomy`.

---

## What is verified live

Mercury ships **20 gateway adapters, 5 of them verified live** with a real LLM (OpenRouter): webhook,
email, IRC and Matrix against real servers on 2026-12-16, and Telegram with a real bot on 2026-12-18.
The harness for the first four is in
[scripts/gateway-livetest/](scripts/gateway-livetest/README.md), so you can repeat the tests.

| Adapter / feature | Live test | Result |
| --- | --- | --- |
| Webhook | Signed POST, then a forged signature | Answer in 1.1 s; bad signature rejected (401) |
| Email | IMAP/SMTP against GreenMail | Threaded reply (In-Reply-To) in 6.3 s |
| IRC | ngIRCd: DM, channel mention, unmentioned line | Answers in about 5 s; unmentioned line ignored |
| Matrix | Conduit homeserver: invite, then a message | Auto-joins and answers in 1.1 s |
| Telegram | A real bot, set up in the web UI under **Integrations** | Answers messages on the live server |
| Voice (web UI) | Piper TTS and Whisper STT | Speech in 1.2 s; exact transcript in 3.8 s |

**Slack and most other hosted adapters have only been tested offline** with mocked APIs. If you run one of them, the
[gateway live-test issue template](https://github.com/ms1963/Mercury-Agent-featuring-Jev/issues/new?template=gateway_live_test.yml)
is the fastest way to help.

The core agent loop is exercised against real LLMs (OpenRouter, Abacus RouteLLM), and
the Jev decision engine is verified live with `mercury decisions check`. See [STATUS.md](STATUS.md) §0.

## Install

[![The install page: choose macOS, Windows or Linux and copy the commands](docs/screenshots/install-page.png)](https://ms1963.github.io/Mercury-Agent-featuring-Jev/)

The [install page](https://ms1963.github.io/Mercury-Agent-featuring-Jev/) shows only the commands for your system. Here are all of them.

| System | Package manager | Update later with |
| --- | --- | --- |
| macOS | [Homebrew](#macos) | `mercury update` |
| Windows | [winget or Scoop](#windows) | `winget upgrade --id ms1963.MercuryAgent`, `scoop update mercury-agent` |
| Debian, Ubuntu | [apt](#debian-ubuntu) | `sudo apt update && sudo apt install --only-upgrade mercury-agent` |
| Fedora, Red Hat | [dnf](#fedora-red-hat-opensuse) | `sudo dnf upgrade --refresh mercury-agent` |
| openSUSE | [zypper](#fedora-red-hat-opensuse) | `sudo zypper refresh && sudo zypper update mercury-agent` |
| Any system with Node.js | [npm](#npm) | `mercury update` |

The package managers bring everything Mercury needs, including Node.js. `mercury update` always tells you the command that fits
your installation.

#### macOS

```bash
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent
```

`brew services start mercury-agent` runs Mercury in the background, also after a restart of your Mac.

#### Windows

```powershell
winget install --id ms1963.MercuryAgent
```

Microsoft reviews every new package before winget offers it. As long as winget answers "No package found", use
[Scoop](https://scoop.sh):

```powershell
scoop bucket add mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
scoop install mercury/mercury-agent
```

Both work without administrator rights. Open a new terminal afterwards. The files are not signed, so Windows may ask once whether
you trust them. The zip file is also in every [release](https://github.com/ms1963/Mercury-Agent-featuring-Jev/releases/latest).

#### Debian, Ubuntu

For Debian 12, Ubuntu 22.04 and newer, on x86-64 and ARM64:

```bash
sudo install -d -m 0755 /etc/apt/keyrings
sudo curl -fsSL -o /etc/apt/keyrings/mercury-agent.asc https://ms1963.github.io/Mercury-Agent-featuring-Jev/mercury-agent.asc
echo "deb [signed-by=/etc/apt/keyrings/mercury-agent.asc] https://ms1963.github.io/Mercury-Agent-featuring-Jev/apt stable main" | sudo tee /etc/apt/sources.list.d/mercury-agent.list
sudo apt update
sudo apt install mercury-agent
```

#### Fedora, Red Hat, openSUSE

For current Fedora, Red Hat Enterprise Linux, Rocky Linux and AlmaLinux 9 and newer:

```bash
sudo curl -fsSL -o /etc/yum.repos.d/mercury-agent.repo https://ms1963.github.io/Mercury-Agent-featuring-Jev/rpm/mercury-agent.repo
sudo dnf install mercury-agent
```

For openSUSE:

```bash
sudo zypper addrepo https://ms1963.github.io/Mercury-Agent-featuring-Jev/rpm/mercury-agent.repo
sudo zypper install mercury-agent
```

`systemctl --user enable --now mercury-agent` runs an apt, dnf or zypper installation in the background.

#### npm

With **Node.js 22.5 or newer** (Mercury uses the built-in `node:sqlite`):

```bash
npm install -g mercury-agent-jev
npx mercury-agent-jev version           # or try it without installing
```

The same package is attached to every GitHub release for computers without internet access.

### First start

```bash
mercury setup            # interactive: admin user + LLM provider
mercury serve            # web UI + API on http://localhost:3000
```

Then open <http://localhost:3000>. Settings, keys and memory are in the folder `.mercury` of your home directory. They stay there
when you update or remove Mercury.

`mercury update` works for every installation: it updates npm, Homebrew and git installations itself, and shows the command of
winget, Scoop, apt, dnf and zypper. In the web UI the same is under **Settings → Updates**. Details are in
[docs/help/updates.md](docs/help/updates.md).

### From source

Needs Git and Node.js 22.5 or newer.

```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
npm install && npm run build
node packages/cli/dist/bin.js setup            # interactive: admin user + LLM provider
node packages/cli/dist/bin.js serve            # web UI + API on http://localhost:3000
```

## Requirements: an LLM provider

Mercury requires a **real LLM provider** — there is no built-in model. Point it at any of:
**OpenRouter**, **Ollama**, **LM Studio**, any **OpenAI-compatible** API, or **Anthropic**
(local or remote). Configuration/usage of the **Jev** decision engine is entirely **optional**.
See [docs/PROVIDERS.md](docs/PROVIDERS.md) for one-line setups.

> The deterministic mock provider used by the automated test suite is disabled in normal
> operation; it is only enabled when `MERCURY_ENABLE_MOCK=1` is set.

## More install options

For a **guided cross-platform install + configure + deploy** (Linux/macOS: `scripts/mercury-setup.sh`;
Windows: `scripts/mercury-setup.ps1`) that prompts for the LLM provider (OpenRouter/Ollama), model, Jev
and voice, then deploys an auto-starting service (systemd/launchd/Scheduled Task) — and a matching
teardown (`scripts/mercury-teardown.{sh,ps1}`) that stops and completely erases it — see those scripts
under `scripts/`.

The one-line installer clones into `~/.mercury-src`, builds, and links the `mercury` command:

```bash
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Agent-featuring-Jev/main/install.sh | sh
```

In a checkout run `./install.sh` instead. Or use Docker:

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

Admins can also do this in the web UI's **LLM** panel: add a model and its provider, switch the active
model, and edit or delete the models and providers entered there: model id, provider,
type, base URL, display name, API key env var or key. The active model cannot be deleted.

Setting `OPENROUTER_API_KEY` (or adding an OpenRouter model with its key in the LLM panel) also enables the **optional** Jev decision model (`typesafe/jev-1.16`).
Copy [`.env.example`](.env.example) to `~/.mercury/.env` and [`mercury.example.yaml`](mercury.example.yaml)
to `~/.mercury/config.yaml` for a documented starting point.


`mercury setup` runs an interactive first-run wizard. `mercury doctor` checks the environment.
`mercury help <topic>` and the web **Help** panel document everything — in **complete English and
German** (50 help topics in each language, in sync, plus full EN/DE message-catalog parity for the UI
and CLI). German is served when the locale is `de` — set it with `MERCURY_LANG=de`, `MERCURY_LOCALE`,
or `locale: de` in the config — and always falls back to English.

## Feature matrix

| Area | What you get |
|---|---|
| **Agent loop** | Streaming ReAct-style loop, patterns (react, plan-execute, reflexion…), subagents, `/stop`, `/retry`, `/undo`, `/compress`, `/rollback` |
| **LLM providers** | OpenRouter, Ollama, LM Studio, any OpenAI-compatible API, Anthropic (local **or** remote); a model router with tiers; per-user/model token and cost **budgets** |
| **Economics & routing** | Cheapest-model-likely-to-succeed selection with **local vs frontier lanes** (routine tasks stay on the near-zero-cost local lane, harder tasks go to frontier/default); **hard per-task budgets** that halt or escalate on exceed; a running **cost-vs-value** estimate (cost so far, projected final cost, value/cost ratio, budget-used) via `GET /api/tasks` and the Models & budgets panel; configure under `router.economics` and `budgets.perTask`; an **automatic provider/model fallback chain** (`mercury fallback`, config `llm.fallback`) tried in order when a model is unavailable, and **criteria-based model selection** (`mercury route`, config `llm.routing`) that picks a model per request by tags (general/code/reasoning/fast/cheap/vision/local/private) |
| **Decision engine (optional)** | `jev` (OpenRouter decisions API) or the configured `llm`; drives model routing, injection classification, tool-approval "smart" mode, gateway triage, retries and reflection. Falls back to a safe heuristic when unconfigured |
| **Memory** | Working, episodic (sessions + search), semantic facts, procedural (skills), user model, shared blackboard; `MEMORY.md` / `USER.md`; optional **external memory providers** (off by default): Mem0, Hindsight and Supermemory as bundled plugins, with outbound redaction, SSRF-guarded egress and delete propagation (`mercury memory provider ...`, `mercury help memory`) |
| **Reflection** | Post-run lessons and user-model updates, viewable in the UI |
| **Skills** | agentskills.io `SKILL.md` format, bundled examples, install from path/git; **self-distilling skills** — the agent writes precise procedures from its own successful (or 👍-rated) runs (inputs, steps with arguments, pitfalls, a check), governs them (review → approve, versioned, auto-promote/retire by success-rate & cost) and reuses an approved match as a "proven skill" plan hint; `GET /api/distilled-skills`, **Distilled Skills** panel; **on by default** under `skills.distill`, and nothing is reused before someone approved it |
| **Tools** | 124 built-ins in 25 toolsets (files, shell, web, code, memory, scheduling, data, media, utility…) — including on-the-fly document/spreadsheet generation (PDF, Word, Excel, PowerPoint), **document read/write** (`document_read`/`document_write` for .docx/.md/.txt/.pdf/.html), **local media** (`open_image`/`open_audio`/`open_video`), **execution tools** (`run_python`/`run_shell_script`/`run_application` — security-sensitive, approval-gated, **disabled by default**), text-to-speech, and `offer_download` (returns agent-produced files/folders as real, clickable download links — a directory is zipped automatically) — see [docs/TOOLS.md](docs/TOOLS.md); **per-category _and_ per-tool enable/disable** (config `tools.enabled`/`tools.disabled`, `mercury tools enable`/`disable <tool>`, or the Web UI Tools panel); **polyglot tools** in any language via `tool.json` |
| **Personalities** | One built-in persona (`default`) plus drop-in `*.md` persona files; bundled examples in [`personalities/`](personalities); add your own in `~/.mercury/personalities/` |
| **MCP** | Client (stdio/HTTP servers become tools) and server (`/mcp` streamable HTTP with scoped tokens, or `mercury mcp serve` over stdio) |
| **Workflows** | YAML templates: single, pipeline, round-robin, coordinator-worker, tree, map-reduce, router, blackboard, debate, **planner-executor** (decompose → execute with configurable min/target/max steps + re-plan-on-failure, so runs go deeper instead of terminating too early) |
| **Scheduler** | Natural-language (“every day at 9am”) or cron schedules that run agent tasks |
| **Gateway** | 20 adapters: Telegram, Discord, Slack, WhatsApp, Facebook, X (Twitter), LinkedIn (outbound), Signal, Matrix, Mattermost, Teams, IRC, Email, SMS, Home Assistant, RSS, Calendar (file-backed), webhook, webchat, CLI; DM pairing codes, cross-platform continuity, voice-memo transcription, triage to human review. Live-verified: webhook, email, IRC, Matrix and Telegram; the other adapters are offline-tested only |
| **Voice** | Works with every language model: OpenAI or OpenRouter when there is a key, otherwise Mercury's own offline voice (`mercury voice install`); also local whisper / edge-tts / piper, or any command; mic recording and playback in the web UI; Piper TTS and Whisper STT live-verified on 2026-12-16 |
| **Security** | scrypt + JWT, scoped API tokens, RBAC, layered prompt-injection guardrails, approvals, path jail, SSRF guard, secret redaction, hash-chained audit log; see [docs/SECURITY.md](docs/SECURITY.md) |
| **Isolated execution (safe code execution)** | The shell tools (`terminal`, `process_start`) and `execute_code` run in a **Docker container by default**: `auto` backends probe the daemon and **fail closed** (actionable error, never a silent host fallback) when Docker is missing. Shell containers mount only the per-user workspace at `/workspace`, run non-root with all capabilities dropped, `no-new-privileges` and memory/CPU/pids limits; `execute_code` has no network. `mercury doctor` shows the effective backends; `mercury setup --execution host` (or `tools.terminal.backend: local` + `tools.executeCode.backend: host`) restores host execution; see [docs/SECURITY.md](docs/SECURITY.md) |
| **Governance & security** | Least-privilege **per-task credential grants** (scoped, time-limited, no standing keys; ephemeral credentials minted in-memory and never persisted); **policy-as-code** (declarative `allow`/`deny`/`approve` rules — e.g. "no payments over €100 without approval", "never email external domains") enforced before sensitive tool actions; prompt-injection **taint tracking** that marks and propagates untrusted tool output and can gate actions on it; a **replayable audit trail** (`GET /api/runs/:id/trace`) and a dedicated **Governance** panel; see [docs/SECURITY.md](docs/SECURITY.md) and [docs/PERMISSIONS.md](docs/PERMISSIONS.md) |
| **Verification** | Evidence-based completion checks — `test` (real shell command), `schema` (JSON-schema), `assertion` (substring/regex/predicate) and `critic` (decision engine as LLM judge) — combined into a 0..1 **confidence** score; checks run when requested (`POST /api/verify`, CLI) and results below `verification.confidenceThreshold` are **escalated for human review** instead of silently passing (agent runs are verified automatically only with `verification.autoVerify: true`); `GET/POST /api/verif…`, `/api/escalations`, dedicated **Verification** panel |
| **Reliability engineering** | **Record/replay** real runs as regression tests (diff status/tools/output), **chaos** fault injection into the real tool path (failures/timeouts/latency, seedable, tool-glob gated, **off by default**), and per-agent **SLOs** (success rate, intervention/escalation rate, cost-per-task vs targets); `mercury reliability …`, `GET /api/slo\|chaos\|recordings`, **Reliability** panel; configure under `reliability` |
| **Proactive (not annoying)** | Event-trigger framework — sources (**email** via the gateway, generic **webhook/CI**) → declarative rules → actions; an **interrupt-vs-defer priority model** so urgent events notify immediately and low-priority ones are **batched into a periodic digest** (via the scheduler); `mercury proactive …`, `GET /api/proactive`, `POST /api/proactive/events\|digest/flush\|poll`, **Proactive** panel; **disabled by default**, configure under `proactive` |
| **Learning from runs** | Learns from completed runs (**on by default**): injects **experience hints** from similar past successes, **auto-tunes model routing** per (difficulty bucket, model) from observed success rates (falls back to economics), and records **failure playbooks**; `mercury learn <stats\|hints\|playbooks>`, `GET /api/learning*`, **Learning** panel; configure under `learning` |
| **Skill composition & MCP presets** | `skill_compose` runs a skill with other skills/tools as a cached pipeline (depth limit + cycle guard); curated **MCP connector presets** — the 5 core (filesystem, fetch, github, git, sqlite) plus **14 optional integrations** (Google Calendar, CalDAV, Slack, Playwright, Puppeteer, Brave Search, Tavily, Redis, PostgreSQL, Discord, Microsoft Teams, Notion, Confluence, Obsidian), **all disabled by default**, each with honest provenance + env-var placeholders, toggled at runtime via CLI (`mercury mcp <presets\|status\|enable\|disable>`) or the Web UI Integrations panel; the `web_read` tool (HTTP **or** headless-browser rendering + HTML-to-text behind the SSRF guard and approval/policy) |
| **Observability** | Event traces for every run, a **replayable run trace** (`GET /api/runs/:id/trace`) with per-step explanations and run totals, live debug stream with breakpoints and pause/resume, `mercury replay`, Prometheus `/metrics` |
| **Run replay & time-travel** | Every run's event stream is persisted as a per-run trace (migration #8); **scrub the timeline**, inspect the **reconstructed state** at any step, **edit an input and re-run from there** — forking a new linked run (`parent_run_id` + `from_step`) that reuses the upstream prefix and deterministically recomputes downstream (governance still applies); `mercury.traces` facade, `GET /api/traces`, `GET /api/runs/:id/timetravel`, `GET /api/runs/:id/state?step=N`, `POST /api/runs/:id/replay`, **Run Replay** panel; **on by default** under `replay` |
| **Evaluation-driven self-improvement** | Promote real (or 👍-rated) runs into labeled **eval cases** (expected tools/output/cost); a deterministic **scored regression gate** over pass-rate, cost-per-task, intervention-rate and output-similarity; a **governed auto-tuner** that proposes changes (routing/pattern/temperature/skill/prompt), tests each against the suite and keeps ONLY improvements that don't break the budget ceiling or governance-protected config; accepted tunes are **versioned & reversible**; `mercury.evals` facade, `GET/POST /api/evals/*`, **Evaluations & Auto-tune** panel; harness **on**, auto-tuning **off by default** under `evals.autotune` |
| **Governed long-term memory & knowledge** | The memory subsystem is **policy-governed, PII-aware, retention-bounded, namespaced and auditable**: writes/reads can be routed through policy, PII is **detected & redacted or blocked**, facts are scoped to **namespaces**, retention **prunes by TTL / max-items**, and every decision lands in a queryable **`memory_audit`** ledger. A **knowledge/RAG store** ingests docs and recalls with **provenance** (hybrid FTS+vector), grounding `buildContext()`; memory is a **bundle section** and **evals can measure memory lift**; `mercury.memory` facade, `mercury memory …`, `GET/POST /api/memory/*`, **Memory & Knowledge** panel; governance **off/soft by default** under `memory.governance` |
| **Multi-agent orchestration (teams)** | Named, persisted **teams** of roles/agents with a **strategy** (coordinator→workers, pipeline, debate) that **delegate subtasks** (reusing the spawner + blackboard), **aggregate** results and **degrade gracefully** when a member fails; runs are **governed** (per-run **budget ceiling**, approval gate, policy) and **auditable**, with persisted definitions & run records; `mercury.teams` facade, `mercury team …`, `GET/POST /api/teams/*`, **Teams** panel; **off by default** under `teams` |
| **Sharable Agent Bundles** | Export skills + workflows + personality + policy + MCP presets into one **versioned, signed artifact** ("Mercury pack") and install it into another instance in one command/endpoint; install **verifies the signature** (tamper detection), checks **version/compatibility**, is **idempotent**, and routes policy/MCP presets through the **governance/approval** path; `mercury.bundles` facade, `mercury bundle export\|inspect\|install`, `GET/POST /api/bundles/*`, **Agent Bundles** panel; **on by default** under `bundles` |
| **Self-extending tools (dynamic tool synthesis)** | Mercury recognises in current and past requests **which tools it lacks** and can **build them itself**, during the answer if you ask for one — **high-risk, so DISABLED BY DEFAULT** behind `selfExtension.enabled`. Every step is gated: **gap recognition** (asked for, or seen in `missThreshold` runs, default 3) → **LLM authoring** (name + schema + implementation + a **generated unit test** + a least-privilege **capability manifest**) → **validation before registration** (manifest deny-by-default → compile → the generated test, out-of-process, never `eval`; a failed draft is repaired up to `maxRepairs` times) → **mandatory approval** before first run (unless `autoApprove`) → **sandboxed out-of-process execution** as a persisted polyglot tool folder (scrubbed env, time/output caps, network blocked with Docker unless declared) → **provenance + audit** → **persistence** across sessions; `mercury selfextend ...`, `GET/POST /api/selfextend/*`, **Self-Extend** admin panel; **off by default** under `selfExtension` (threat model: [docs/HANDBOOK.md](docs/HANDBOOK.md) §10.8) |
| **Web UI** | Dependency-free, no-build SPA with **grouped, collapsible navigation** (Workspace / Build / Operate / Insights / Admin), a mobile hamburger **drawer**, and **lazy-loaded** panels. Chat has streaming, inline approvals, attachments, an in-place **conversation switcher**, per-message actions (**copy / regenerate / edit & resend**), copy-code buttons, richer markdown (tables), a collapsible **Activity** trace, and a Run-settings popover. All dialogs are **accessible, focus-trapped modals** (no native prompt/confirm) with typed-confirm for high-risk deletes and **schema-driven tool-run forms**; toast success/error/info + Undo; loading skeletons, empty states and running/queued/failed status badges. Accessibility (skip link, focus management, landmarks, WCAG-AA contrast, reduced-motion) and a **density toggle**. Panels: sessions, runs, workflows, memory, skills, tools/MCP, scheduler, integrations, models/budgets (cost-vs-value), governance, verification, reliability, distilled skills, run replay, evaluations & auto-tune, agent bundles, proactive, users, debug, reflections, help, unified **Settings**; dark/light; English/German |
| **Add-Ins** | Drop-in tools, personalities and permission profiles under `<dataDir>/addins/` — no source edits; `mercury addin list\|scaffold`; see [docs/ADDINS.md](docs/ADDINS.md) |
| **Permission profiles** | Per-agent/personality policies that can only further-restrict (strict intersection), `mercury perms list\|show`; see [docs/PERMISSIONS.md](docs/PERMISSIONS.md) |
| **LLM Wiki** | Ingestion-time knowledge synthesis (Karpathy's pattern): immutable `raw/` sources + LLM-authored cross-linked pages, with ingest / query / lint via `wiki_*` tools and `mercury wiki ...`; matching pages are added to every answer by themselves; see [docs/WIKI.md](docs/WIKI.md) |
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

## Work on code in a project folder

A conversation can work in one folder. Files, commands, checks and git share it, so Mercury can read a program, change it, build it, run its
tests and commit the result.

![The list of project folders above the message box: a copied repository is chosen](docs/screenshots/project-folder.png)

- **Web chat:** choose **Project** next to the message box and enter the address of a git repository. Commands run in a container that sees
  only this folder.
- **Terminal:** `cd my-project`, then `mercury code "Run the tests and fix what fails"`.
- **Editor:** Mercury works in the folder the editor has open, see the next section.

You decide how much Mercury may do on its own: **Plan** only reads and answers with a plan, **Ask** shows every change first, **Auto** works alone
and asks for risky commands and before anything leaves the folder. More: `mercury help code-mode` ([page](docs/help/code-mode.md)).

![A question in the mode Ask: the lines that would change, with the buttons Approve, Allow all file changes and Deny](docs/screenshots/code-mode.png)

It needs Docker. Mercury commits, but does not push. More: `mercury help project-folders`
([page](docs/help/project-folders.md)).

## Using Mercury with Zed / ACP editors

Mercury can act as a coding agent for editors that speak the [Agent Client
Protocol](https://agentclientprotocol.com) (ACP, by Zed Industries) — the editor is the *client*,
Mercury is the agent subprocess. Point Zed at the `mercury acp serve` command in your
`settings.json`:

```jsonc
{
  "agent_servers": {
    "Mercury": {
      "type": "custom",
      "command": "mercury",
      "args": ["acp", "serve"]
    }
  }
}
```

Then open Zed's agent panel, press **+** and choose **Mercury**. Two menus below the message box show the mode (Plan, Ask, Auto or Chat) and the model; choose another one there at any time. Zed remembers your choice for new threads.
The line `"type": "custom"` matters: without it Zed forgets the command as soon as you choose a mode or a model, and the next start fails with "not registered".
(Any ACP-capable client can use Mercury; it only has to start `mercury acp serve`. Tried in Zed 1.33.0.)

![Mercury in the editor Zed: the steps with their files, the lines that would change, and the choices Allow once, Allow all file changes and Reject](docs/screenshots/code-mode-zed.png)

**Stdio contract.** ACP is JSON-RPC 2.0 as **newline-delimited JSON** (one message per line) over
the subprocess's stdin/stdout — *not* LSP `Content-Length` framing. `stdin`/`stdout` are reserved
for the protocol (Mercury logs to stderr); the command is non-interactive. Request ids are always a
string or integer (never `null`), and each message is handled individually (no JSON-RPC batching).

**Implemented methods / capabilities.**

- `initialize` — negotiates the integer protocol version and exchanges capabilities. Mercury
  advertises `loadSession=false` and `authMethods: []` (no auth — Mercury brings its own LLM
  config), and captures the client's `fs` / `terminal` capabilities.
- `session/new` → `sessionId`, `session/list` — isolated per-session history + working dir. The mode and the
  model of a session are menus of the editor (`configOptions`, `session/set_config_option`).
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
to Mercury's own terminal tool; and image/audio prompt blocks degrade to text. After a restart of the
editor start a new thread. Long-lived
streams reconnect rather than assume a fixed ceiling.

## External memory providers

Mercury can mirror its facts to one external memory service and merge its results into recall. Each
provider is a bundled plugin that is **off until you select it**; secrets are always removed from what it
receives, and deleting a local fact also deletes the provider copy.

```
mercury plugins install memory-<name>    # 1. install the bundled plugin (mem0, hindsight or supermemory)
# 2. put its variables into ~/.mercury/.env (table below)
mercury memory provider use <name>       # 3. select it, then restart Mercury
mercury memory provider status           # 4. expect ACTIVE and "Health: OK"
mercury memory remember "My favourite city is Lisbon"
mercury memory recall "Which city do I like?"   # 5. local fact plus provider hits
mercury memory provider off              # stop all traffic (restart afterwards)
```

| Provider | Plugin | Runs | Variables | Help |
|---|---|---|---|---|
| Mem0 | `memory-mem0` | self-hosted server (port 8888) or Mem0 Platform | `MEM0_MODE`, `MEM0_BASE_URL`, `MEM0_API_KEY`, `MEM0_AGENT_ID`, `MEM0_INFER` | `mercury help memory-mem0` |
| Hindsight | `memory-hindsight` | Docker (port 8888) or Hindsight Cloud; adds the `hindsight_reflect` tool (asks for approval) | `HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY`, `HINDSIGHT_BANK_TEMPLATE`, `HINDSIGHT_BUDGET` | `mercury help memory-hindsight` |
| Supermemory | `memory-supermemory` | Supermemory cloud or a local server (`npx supermemory local`, port 6767); adds the read-only `supermemory_profile` tool | `SUPERMEMORY_BASE_URL`, `SUPERMEMORY_API_KEY`, `SUPERMEMORY_NAMESPACE`, `SUPERMEMORY_SEARCH_MODE` | `mercury help memory-supermemory` |

A provider on localhost or the LAN needs `memory.external.allowPrivateNetworks: true`. Mem0's server and
Hindsight both default to port 8888: to run both, move one (for example Hindsight with `-p 8889:8888`).
Writes wait for the provider's LLM, so raise `memory.external.timeoutMs` (30000 for Mem0, 60000 for
Hindsight and Supermemory). Turn sync (`memory.external.syncTurns`) is off by default. The Web UI shows the
active provider in the Memory panel (card "External memory provider"), with a **Check health** button.

All three passed a live test with self-hosted servers and OpenRouter on 2026-12-19; the cloud variants are
not live-tested yet. Known issue: forget by text fails on a local Supermemory server 0.0.9 (HTTP 500), so
forget Supermemory facts by id. Step-by-step setups: `mercury help memory` and the provider help topics,
[docs/HANDBOOK.md](docs/HANDBOOK.md) §5.10 and [STATUS.md](STATUS.md).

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
| [docs/GUIDE.md](docs/GUIDE.md) | **The complete manual** — every CLI command, config key, tool, endpoint and extension point |
| [docs/WEB_UI.md](docs/WEB_UI.md) | **Working with the web UI instead of the CLI** — start the server, sign in, and which panel replaces which command |
| [docs/TOOLS.md](docs/TOOLS.md) | **Complete reference of all 124 built-in tools**, grouped by toolset (auto-generated from source) |
| [docs/PROVIDERS.md](docs/PROVIDERS.md) | One-line LLM provider setups |
| [examples/env/](examples/env/) | Copy-paste `.env` files for 15 LLM providers (OpenAI, Anthropic, OpenRouter, ChatLLM, Groq, Mistral, DeepSeek, Gemini, Ollama, …) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/SECURITY.md](docs/SECURITY.md) · [docs/EXTENDING.md](docs/EXTENDING.md) | Design, security model, and how to extend Mercury |
| [docs/RELIABILITY.md](docs/RELIABILITY.md) | **Reliability & efficiency patterns** — circuit breaker, saga/compensation, retry/backoff, TTL cache, single-flight, and the `llm.circuitBreaker` config keys |
| [docs/WIKI.md](docs/WIKI.md) | **LLM Wiki** — ingestion-time knowledge synthesis (Karpathy's pattern): the `wiki_ingest`/`wiki_query`/`wiki_lint` tools, the `mercury wiki` CLI, directory layout and config keys |
| [docs/ADDINS.md](docs/ADDINS.md) | **Add-Ins** — add tools, personalities and permission profiles by dropping declarative files into `<dataDir>/addins/`, no source edits; manifest format, layout, the `mercury addin` CLI |
| [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | **Per-agent/personality permission profiles** — the effective-policy merge (intersection / most-restrictive) semantics with a worked example, and the `mercury perms` CLI |
| [docs/COMPARISON.md](docs/COMPARISON.md) | **Mercury vs Hermes Agent** — what Mercury adds beyond the parity baseline, honestly marked tested-vs-untested |
| [docs/GAPS.md](docs/GAPS.md) | **Capability gaps vs Hermes** — command-level diff (real Hermes install vs this repo) of what Mercury still lacks, with a prioritized roadmap |
| [STATUS.md](STATUS.md) | Honest tested-vs-untested status of every subsystem in the current release |
| [CHANGELOG.md](CHANGELOG.md) · [docs/CHANGELOG_DETAILS.md](docs/CHANGELOG_DETAILS.md) | What changed in every release: the short notes, and the detailed history with test records |

## Development

```bash
npm run build      # tsc project references
npm test           # vitest (offline)
npx eslint .       # lint
```

Configuration lives in `$MERCURY_HOME/config.yaml` (default `~/.mercury`). Use
`mercury config get|set <key>` to manage it. Deployment files: `Dockerfile`, `Dockerfile.voice` (offline voice baked in), `docker-compose.yml`,
`deploy/mercury.service` (systemd), `install.sh`. How the packages for the package managers are built is in
[packaging/README.md](packaging/README.md).

## License

MIT
