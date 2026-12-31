![Mercury Agent](../assets/mercury_agent.png)

# ☿ The Mercury Agent Handbook

### The complete, end-to-end handbook for users, administrators and developers — Mercury Agent v6.8.0

---

This handbook is the single book that takes you from *"I just heard of Mercury"* to *"I run, govern and extend a fleet of autonomous agents."* It is deliberately long and detailed: it explains the small things (which key to paste where) and the big things (how the agent decides, remembers and improves). If you only read one document about Mercury, read this one — it links out to the specialised references (`GUIDE.md`, `PROVIDERS.md`, `SECURITY.md`, `EXTENDING.md`, …) when you want to go deeper on a single subject.

> **Looking for one specific task?** The documentation index [`docs/README.md`](./README.md) lists every guide and help topic grouped by audience (user / developer / administrator) and by task, and the [task finder](#task-finder--where-each-job-is-covered) below maps common jobs to the section of this handbook (or the reference) that covers them.

> **A note on honesty.** Mercury is developed offline-first and tested with a deterministic suite
> (more than 2,500 tests). Parts that talk to *live external services* cannot be covered that way. Many of them were
> checked by hand against the real service: OpenRouter, the Jev decisions API, Telegram, email, IRC, Matrix, webhooks,
> speech, Docker isolation, three memory providers. Others were not, for example most hosted chat platforms and the SSH
> backend. [`STATUS.md`](../STATUS.md) §0 is the authoritative list of what was and was not verified live.

---

## About this edition

This edition of the handbook documents **Mercury Agent v6.8.0**, the current release. It describes how Mercury works now and does not repeat when a feature arrived. What each release changed is in [`CHANGELOG.md`](../CHANGELOG.md) (short) and in [`CHANGELOG_DETAILS.md`](./CHANGELOG_DETAILS.md) (in detail). References such as "GAPS §2cd" name a technical entry in part 3 of that file.

To see which version you run, type `mercury --version`; to get the newest one, see [§1.9](#19-updating-mercury).

---

## How to read this handbook — the three on-ramps

There is **one spine** (the red thread below) and **three on-ramps** onto it. Everybody walks the same road; you just join it at the point that matches your goal and read the depth boxes that match your role.

| You are… | Your goal | Start at | Read deeply | Skim |
|---|---|---|---|---|
| **A user (layman)** | Chat with a capable assistant, give it tasks, let it remember you | Part 0 → Part 1 → Part 2 → Part 3 | Parts 3, 5, 6 (chatting, memory, schedules) | Parts 8–11 |
| **An administrator** | Run Mercury for a team safely and keep it healthy | Part 1 → Part 8 → Part 9 → Part 11 | Parts 1, 7, 8, 9, 11 (install, integrations, govern, observe, trust) | Part 10 |
| **A developer** | Add tools, adapters, providers, patterns; embed Mercury | Part 0 → Part 4 → Part 10 | Parts 4, 5, 10, 11 + the appendices | Parts 3, 6 |

Throughout, boxes marked **👤 For users**, **🛠 For admins** and **🧑‍💻 For developers** call out the role-specific detail, so you can read the whole book or follow just your lane.

### Task finder — where each job is covered

| I want to… | Role | Where |
|---|---|---|
| Install Mercury and run the first-time setup | user / admin | §1.1–§1.7 |
| Run Mercury as a service (systemd on Linux, LaunchAgent on macOS) | admin | §1.5 |
| **Update** Mercury (Settings panel or `mercury update`) | admin | §1.9 · [`help/updates.md`](./help/updates.md) |
| Connect an LLM provider, switch models, set a fallback chain | user / admin | Part 2 (§2.2–§2.6) |
| Change settings in the browser / look up a config key | user / admin | §3.2 (Settings, LLM panels) · [`GUIDE.md` Appendix B](./GUIDE.md) |
| Chat, use slash commands, attachments, voice | user | Part 3 |
| Let Mercury read, change, build and test a program | user / developer | §3.9 · [`help/project-folders.md`](./help/project-folders.md) |
| Let Mercury remember things, edit what it learned about me | user | Part 5 (§5.2, §5.3), §11.5 · [`help/memory.md`](./help/memory.md) |
| Schedule a recurring or one-shot task, run a multi-agent workflow | user | Part 6 |
| Turn on the proactive companion, the morning briefing, event rules and digests | user / admin | §11.5 |
| See which tools exist, enable/disable them | user / admin | §4.2, §4.3 · [`TOOLS.md`](./TOOLS.md) |
| Configure the backends of risky tools (shell, browser, image generation, …) | admin | §4.4 |
| Add guardrails: tool traffic lights (GREEN/YELLOW/RED), approval rules, permission modes | admin | §8.2 · [`PERMISSIONS.md`](./PERMISSIONS.md) |
| Users, API tokens, RBAC, authentication | admin | §8.3 · [`SECURITY.md`](./SECURITY.md) |
| Cap spending | admin | §8.4 |
| Connect Telegram, Slack, email, … | admin | §7.1–§7.4 |
| Use tools from external **MCP servers** / expose Mercury as an MCP server | admin / developer | §7.5, §7.6 · [`help/mcp.md`](./help/mcp.md) |
| Use Mercury from **Zed**, VS Code, Neovim (ACP / LSP) | developer | §10.10 · [`help/acp.md`](./help/acp.md), [`help/lsp.md`](./help/lsp.md) |
| Call Mercury from **my own program** (HTTP API, in-process) | developer | §10.10 · [`GUIDE.md` Appendix C](./GUIDE.md) |
| Write a new tool (any language), skill, workflow, adapter, provider or plugin | developer | §10.1–§10.7 · [`EXTENDING.md`](./EXTENDING.md), [`ADDINS.md`](./ADDINS.md) |
| Observe, debug, replay runs | admin / developer | Part 9, §5.8 |
| Back up the data directory | admin | §1.8, Appendix B · [`help/backup.md`](./help/backup.md) |

---

## The red thread — *"From zero to a trustworthy autonomous colleague"*

Everything in this handbook hangs off one story. Mercury is not a chatbot you type at; it is a **colleague you hire, equip, teach, trust and supervise.** You bring that colleague to life in a fixed sequence of movements, and each movement adds exactly one capability. Keep this sequence in your head and nothing in Mercury will feel random — every feature is "the tool for one movement."

1. **Give it a home** *(Install)* — one Node process and one SQLite file on your machine.
2. **Give it a brain** *(LLM providers)* — Mercury ships with no model; you point it at one.
3. **Give it a voice** *(Chats, Sessions, Runs)* — you talk; it answers; every exchange is recorded.
4. **Give it hands** *(Tools)* — 127 built-in tools let it read files, run code, search the web, act.
5. **Give it a memory and teach it** *(Memory, Skills, Reflection, Lessons)* — it remembers you, distils reusable skills, and learns a lesson from every run.
6. **Let it work on its own** *(Scheduler, Workflows)* — scheduled agents and multi-agent teams.
7. **Connect it to the world** *(Integrations & MCP)* — chat platforms, email, and the Model Context Protocol as both client and server.
8. **Put it on a leash** *(Personalities, Permissions, Budgets, Security)* — govern what each agent may do, as whom, with what spend, under what guardrails.
9. **Give yourself x-ray vision** *(Observability & Debugging)* — every run is a traceable event stream you can watch, pause, replay and diagnose.
10. **Let it evolve** *(Extending Mercury)* — add your own tools, adapters, providers and patterns.
11. **Make it trustworthy** *(The trust stack)* — economics, governance, verification, reliability and proactivity, so you can hand it real work and real credentials.

The trust in "trustworthy" is earned in movements 8, 9 and 11; the autonomy in "autonomous" is granted in movements 4, 6 and 7; the "colleague" is built in movements 3 and 5. The whole book is just these eleven movements, told in order and in depth.

---

## Table of contents

- **Part 0 — Understand Mercury** (the mental model, the vocabulary, the architecture)
- **Part 1 — Give it a home: download & install** (from source, global binary, Docker; macOS/Linux/Windows)
- **Part 2 — Give it a brain: LLM providers & models** (every provider, switching providers & models, the router)
- **Part 3 — Give it a voice: chats, sessions, runs, slash commands & hands-free voice mode**
- **Part 4 — Give it hands: the tool system** (catalogue, risk, approvals, polyglot)
- **Part 5 — Give it a memory and teach it** (the six memories, skills, reflection, **memory lessons**)
- **Part 6 — Let it work on its own: scheduled agents & workflows**
- **Part 7 — Connect it to the world: integrations & MCP** (mail, Telegram, WhatsApp, Signal, Slack, …; LinkedIn & X honestly; MCP client & server)
- **Part 8 — Put it on a leash: personalities, permissions, budgets & security**
- **Part 9 — X-ray vision: observability, debugging & eliminating issues**
- **Part 10 — Let it evolve: extending Mercury as a developer**
- **Part 11 — The trust stack: economics, governance, verification, reliability & proactivity**
- **Appendices** — CLI quick reference, configuration quick reference, troubleshooting, glossary, the documentation map

---

# Part 0 — Understand Mercury

> **Read this first regardless of your role.** Five minutes here makes every later part obvious.

## 0.1 What Mercury is (and is not)

Mercury Agent is a **self-hosted, extensible agentic AI platform written in TypeScript.** "Agentic" means it does not just answer — it *reasons in a loop, calls tools, remembers, reflects and acts* until a task is done. "Self-hosted" means it runs entirely on **your** machine or server: one Node process, one SQLite database file, your keys, your data. "Extensible" means almost everything — tools, providers, personalities, adapters, reasoning patterns — is a drop-in you can add without editing the core.

It is **not** a hosted SaaS, and it **ships with no language model of its own.** Before Mercury can say a single useful word you must point it at a real LLM — cloud or local (Part 2). This is a feature, not a limitation: you choose the brain, you own the bill, and you can run fully offline against a local model.

What you get, at a glance:

| You get… | In one line |
|---|---|
| A **CLI** | `mercury …` — chat, configure, schedule, manage, everything scriptable |
| A **web UI** | A no-build single-page app with 28 lazy-loaded panels under a grouped, collapsible sidebar (plus a mobile drawer) — chat, runs, memory, scheduler, self-extend, governance, a unified Settings panel, ... — several admin-only; all dialogs are accessible focus-trapped modals |
| A **hands-free voice mode** | Read-aloud of replies, a hands-free mic and optional auto-send in the web chat — all off by default (§3.7) |
| **20 gateway adapters** | Telegram, Discord, Slack, WhatsApp, Facebook, X, LinkedIn, Signal, Matrix, Teams, Email, SMS, ... — 19 chat/messaging channels plus a read-only calendar adapter |
| **Multi-agent workflows** | Nine templates — pipeline, debate, map-reduce, coordinator-worker, … |
| **Persistent memory** | Six kinds, from working scratch to curated long-term facts |
| **127 built-in tools** in 25 toolsets | Files, shell, web, code, git, data, media, scheduling, memory, … |
| **Self-extending tools** | Mercury recognises in current and past requests which tools it lacks, and can write, test and, after approval, use them (§10.8) |
| **MCP client *and* server** | Consume external tool servers; expose Mercury's own tools to others |
| A typed **decision engine (Jev)** | Optional; routes models, judges risk, triages, drives reflection |

## 0.2 The vocabulary — Chats, Sessions, Runs (and why the difference matters)

These three words are used precisely throughout Mercury. Confusing them is the single most common source of confusion, so pin them down now.

| Term | What it is | Lifetime | Where you see it |
|---|---|---|---|
| **Chat** | The live act of exchanging messages with the agent — what you do in the CLI REPL, the web Chat panel, or a Telegram thread. | Momentary (the conversation in front of you) | CLI, web Chat panel, any gateway |
| **Session** | The **persisted thread** that a chat belongs to: its full message history, stored in SQLite with full-text search. You can leave and return to a session, search it, rename it, branch from it. | Durable (until you delete it) | `--session <id>`, `/sessions`, web **Sessions** panel |
| **Run** | **One execution of the agent loop** — a single turn of "think → call tools → answer," recorded as a traceable stream of events (every LLM call, tool call, decision, guardrail verdict). A session contains many runs. | Durable (as an event trace) | `/api/runs`, `mercury replay`, web **Runs**/**Debug** panels |

The mental model: **you have a Chat, inside a Session, and every time you press enter you trigger a Run.** A Session is the *memory of the conversation*; a Run is the *recording of one thought*. Part 3 covers Chats and Sessions; Part 9 covers Runs (because a Run is really an observability object).

## 0.3 The architecture in one picture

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
  RT --> AG[Agent loop + patterns]
  RT --> WF[Workflow engine] --> AG
  AG --> RTR[Model router + budgets] --> LLM[LLM providers]
  AG --> TX[Tool executor + guardrails] --> TOOLS[Built-in / polyglot / MCP tools]
  AG --> MEM[Memory + skills]
  AG --> REF[Reflection]
  RTR & TX & REF & GW --> DEC[Decision engine: Jev / LLM / heuristic]
  RT --> DB[(node:sqlite)]
```

Read it as the red thread flowing left to right: **frontends** (how you reach the agent) feed the **runtime** (the one composition root that wires everything), which drives the **agent loop**, which in turn uses the **brain** (LLMs + router), the **hands** (tools + guardrails), the **memory**, and **reflection** — with the optional **decision engine** advising the risky calls, and everything persisted to **one SQLite file.**

## 0.4 The seven packages (orientation for developers)

> **🧑‍💻 For developers.** Mercury is a monorepo of seven packages with a strict one-way dependency
> direction: `cli, server → runtime → {tools, mcp, gateway} → core`. `core` depends only on `zod`,
> `yaml` and Node built-ins — keep HTTP/server concerns out of it.

| Package | Role |
|---|---|
| `@mercury/core` | Config, DB, auth, LLM, decision engine, agent, memory, skills, workflows, scheduler, security |
| `@mercury/tools` | Built-in tools, terminal/browser backends, the polyglot loader |
| `@mercury/mcp` | MCP client manager and the Mercury MCP server |
| `@mercury/gateway` | Gateway controller and the 19 platform adapters |
| `@mercury/runtime` | The composition root — `createMercury()` wires everything together |
| `@mercury/server` | Fastify REST/SSE API, webhooks, `/mcp`, `/metrics`, static web UI |
| `@mercury/cli` | The `mercury` binary |

The CLI, server, gateway, scheduler and MCP server are all **thin front-ends over the same runtime** — which is why a slash command behaves identically whether you type it in the CLI, the web UI or Telegram.

---

# Part 1 — Give it a home: download & install

> **The first movement of the red thread.** Before anything else, Mercury needs a place to live: one
> Node process and one data directory. There is no database server, cache or message queue to run.

## 1.1 Requirements (check these first)

| Requirement | Why | How to check |
|---|---|---|
| **Node.js ≥ 22.5.0** | *Not needed with a package manager.* Mercury uses the built-in `node:sqlite` module, which only exists from Node 22.5. | `node -v` |
| **npm** | *Only for npm and source installs.* Bundled with Node. | `npm -v` |
| **git** | *Only for an install from source.* | `git --version` |
| A POSIX shell | For the optional `install.sh`. | — |
| ~500 MB disk | Mercury with its Node.js, or `node_modules` + build output. | — |
| **One LLM provider** | *Optional at install, required to answer.* A cloud key or a local Ollama/LM Studio. | Part 2 |

You will see an **"ExperimentalWarning: SQLite is an experimental feature"** on startup. That is expected with Node 22's `node:sqlite` — it is harmless. Silence it with `NODE_NO_WARNINGS=1` if you wish.

## 1.2 Install with a package manager, or from source

### With a package manager (recommended)

The [install page](https://ms1963.github.io/Mercury-Agent-featuring-Jev/) has the complete commands for every system to copy.

```bash
# macOS, and Linux with Homebrew
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent

# Debian, Ubuntu (after adding the package source, see the install page)
sudo apt install mercury-agent

# Fedora, Red Hat Enterprise Linux, Rocky Linux, AlmaLinux (after adding the package source)
sudo dnf install mercury-agent

# openSUSE (after adding the package source)
sudo zypper install mercury-agent

# every system with Node.js 22.5 or newer
npm install -g mercury-agent-jev
```

```powershell
# Windows; winget offers Mercury once Microsoft has checked the package, Scoop does right away
winget install --id ms1963.MercuryAgent

scoop bucket add mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
scoop install mercury/mercury-agent
```

The Linux packages exist for x86-64 and ARM64, the Windows package for x64. winget, Scoop, apt, dnf and zypper bring their own
Node.js, which only Mercury uses; Homebrew uses its own `node` formula. To run Mercury in the background, use
`brew services start mercury-agent` with Homebrew, or `systemctl --user enable --now mercury-agent` with apt, dnf and zypper
(`loginctl enable-linger` keeps it running while you are logged out). The Linux packages are signed; the fingerprint of the key is on
the install page. The Windows files are not signed, so Windows may ask once whether you trust them.

Continue with `mercury setup` in Part 2. The rest of this chapter is only for other ways to install.

### From source


```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
npm install          # installs workspace deps for all 7 packages
npm run build        # tsc project references → each package's dist/
```

`npm run build` runs `tsc -b packages/cli packages/server`, which transitively builds every package through TypeScript project references. When it finishes you can run the binary directly:

```bash
node packages/cli/dist/bin.js version      # → "mercury 6.8.0"
node packages/cli/dist/bin.js doctor       # environment health check (see Appendix C)
```

> **esbuild postinstall warning.** The root `package.json` pre-approves esbuild's postinstall
> (`"allowScripts": { "esbuild": true }`), so clean installs are silent on npm versions that gate
> build scripts. On older npm you may still see a one-line "script was not approved" notice — it is
> harmless; the build and tests run regardless.

## 1.3 Install the global `mercury` binary

`install.sh` builds the project and `npm link`s a global `mercury` command, so you can type `mercury …` from anywhere instead of `node packages/cli/dist/bin.js …`:

```bash
./install.sh
mercury version
```

> **Status.** `install.sh` is provided but has **not been run in the test environment.** If `npm
> link` fails for permission reasons, run it with the right privileges or keep using
> `node packages/cli/dist/bin.js`. Throughout this handbook, `mercury <cmd>` and
> `node packages/cli/dist/bin.js <cmd>` are interchangeable.

## 1.4 Install with Docker

```bash
docker compose up -d        # builds the image and runs the server; data persists in the mercury-data volume
docker compose logs -f
docker compose down         # stop — the named volume (your data) survives
```

The repo ships a `Dockerfile` and a `docker-compose.yml` declaring a named volume `mercury-data` mounted at the data directory, so your DB, config and secrets survive container restarts. Pass provider keys via the compose `environment:` block or an `env_file:` — **never bake keys into the image.**

Inside the image Mercury is already containerised and there is no Docker daemon, so the image sets `MERCURY__tools__terminal__backend=local` and `MERCURY__tools__executeCode__backend=host`: shell and code run inside the Mercury container, which is the isolation boundary. Override them with `-e` (for example `docker` when you mount a Docker socket on purpose).

For offline voice (STT/TTS) inside the container, build the voice-enabled image — it bundles `ffmpeg` + `whisper` + `piper` (larger, includes CPU PyTorch):

```bash
docker compose --profile voice up -d --build mercury-voice   # or: docker build -f Dockerfile.voice -t mercury-agent:voice .
```

## 1.5 Platform notes (macOS / Linux / Windows)

Mercury is pure Node, so it runs anywhere Node ≥ 22.5 runs. The only per-platform wrinkle is how you get a recent Node and where the data directory lands.

| Platform | Getting Node ≥ 22.5 | Data directory default |
|---|---|---|
| **macOS** | `brew install node` (or `nvm install 22`). Apple Silicon and Intel both fine. `scripts/mercury-setup.sh` can install a LaunchAgent (see below). | `~/.mercury` |
| **Linux** | Distro package may be old — prefer `nvm` or NodeSource. The hardened `deploy/mercury.service` systemd unit is for Linux hosts; `scripts/mercury-setup.sh` writes a `systemctl --user` unit (or a system unit with `--system`). | `~/.mercury` |
| **Windows** | Use the Node MSI or `nvm-windows`. WSL2 is the smoothest path if you want the POSIX `install.sh`; `scripts/mercury-setup.ps1` is the native Windows setup script (it deploys a Scheduled Task). | `%USERPROFILE%\.mercury` |

Override the data directory anywhere with the `MERCURY_HOME` environment variable or the `dataDir` config key.

**One-shot setup and service install — `scripts/mercury-setup.sh`.** The script clones (or, for an existing checkout, fast-forwards) the repository into `~/mercury` (override with `MERCURY_DIR` or `--dir`; the repository URL defaults to `https://github.com/ms1963/Mercury-Agent-featuring-Jev.git` and `MERCURY_REPO` overrides it), builds it, runs the setup (`--provider`, `--model`, `--admin-user`, `--admin-pass`, `--jev`/`--no-jev`, `--voice`/`--no-voice`) and then deploys Mercury as a service (skip with `--no-deploy`):

- **Linux:** a `mercury.service` unit — a `systemctl --user` unit by default, a system unit in `/etc/systemd/system` with `--system` (uses `sudo`).
- **macOS:** a LaunchAgent with the label **`com.mercury.agent`** at `~/Library/LaunchAgents/com.mercury.agent.plist` (a copy is kept as `mercury.generated.plist` in the install directory). It runs `node packages/cli/dist/bin.js serve --host 127.0.0.1 --port 3000` from the checkout with `RunAtLoad` and `KeepAlive`, and — because launchd starts jobs with a bare `PATH` — sets an explicit `PATH` (the directory of your `node`, `/opt/homebrew/bin`, `/usr/local/bin`, then the system directories) so the in-app self-update can find `node`/`npm`. Restart it with `launchctl kickstart -k gui/$(id -u)/com.mercury.agent`. If your plist has no `PATH` entry (it was written by an old release), re-run `scripts/mercury-setup.sh` once so it gets one.

## 1.6 First-run setup — admin account + one provider

Mercury needs (a) an admin account and (b) one LLM provider before it can answer. Two ways:

**Interactive wizard** (recommended for a first install):

```bash
mercury setup
```

It prompts for an admin username and password and walks you through selecting and wiring a provider.

**Non-interactive** (scripts, CI, containers):

```bash
mercury setup --username admin --password '<pw>' --provider ollama --model ollama/llama3.1
```

**Or register through the web UI** — start the server and sign up; **the first account that registers automatically becomes the admin.**

The fastest provider paths (full matrix in Part 2):

```bash
# Local, no API key — run Ollama or LM Studio first, then:
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury model ollama/llama3.1

# Or a cloud key in the data-dir .env:
echo 'CHATLLM_API_KEY=s2-...' >> ~/.mercury/.env    # Abacus.AI ChatLLM / RouteLLM
mercury model chatllm/route-llm
# …or OPENROUTER_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY
```

## 1.7 Start it and verify

```bash
mercury serve                                # web UI + API on http://localhost:3000
mercury doctor                               # checks Node version, data dir, config, providers, keys
MERCURY_ENABLE_MOCK=1 mercury chat "hello"   # offline smoke test (no provider) → "Echo: hello"
npm test                                     # the vitest suite (2500+ tests, offline)
```

`mercury serve` starts **everything in one process**: the REST/SSE API, the static web UI, the **scheduler**, the **gateway** (if enabled), and the **MCP endpoint** at `/mcp`.

> **The mock provider is for testing only.** It is disabled in normal operation and enabled *only*
> when `MERCURY_ENABLE_MOCK=1` is set. Use it for an offline smoke test; never for real work.

## 1.8 Where everything lives (the data directory)

Everything Mercury knows is under `~/.mercury` (override with `MERCURY_HOME`). Knowing this layout makes backups and troubleshooting trivial.

```
~/.mercury/
├── config.yaml              # main configuration (Part 2 onward, full ref in Appendix B)
├── .env                     # API keys, loaded at startup — never commit
├── mercury.db               # the SQLite database (sessions, runs, events, users, memory index…)
├── secret.key               # JWT signing key, mode 0600 — never commit or share
├── mcp.json                 # MCP server definitions (hot-reloaded)
├── users/<userId>/
│   ├── MEMORY.md            # curated long-term memory (Part 5)
│   └── USER.md              # the agent's model of that user (Part 5)
├── attachments/   skills/   tools/   workflows/
├── plugins/   adapters/   personalities/   patterns/
└── checkpoints/<sessionId>/<n>/   # session checkpoints for replay/rewind
```

> **🛠 For admins — back up the whole directory.** It contains the database, the signing key, user
> memory and every extension. A snapshot while the server is stopped is simplest; for a live backup,
> copy `mercury.db` with a SQLite-aware tool. Keep the directory readable only by the Mercury user.

## 1.9 Updating Mercury

There are three ways to update Mercury, whether it runs from a git checkout or was installed with npm or a package manager. Your data in `~/.mercury` is never touched by an update; config migrations run automatically on the next start. The full help topic is [`docs/help/updates.md`](./help/updates.md).

**1. From the Web UI — Settings → Updates (admins).** *Check for updates* (any signed-in user) asks for the latest release: a git checkout asks GitHub, an npm install the npm registry, and a package what its package manager offers. Admins additionally see `Current: X.Y.Z · Latest: A.B.C` and an **Update to vA.B.C** button, enabled only when the running version is behind (the status is cached for about five minutes). For a git checkout, pressing it and confirming runs, in the background:

1. fetch the release tags from `origin`;
2. check out the latest release tag;
3. `npm install`;
4. `npm run build`;
5. restart Mercury on the new version.

**Installed with npm.** For `npm install -g mercury-agent-jev` (for example with Homebrew's Node on a Mac) the button runs `npm install -g --prefix <prefix> mercury-agent-jev@<tag>` into the prefix the running copy lives in (for example `/opt/homebrew` or `/usr/local`), or `npm install mercury-agent-jev@<tag>` in the project for a project-local install, then checks that the installed version is the release and restarts Mercury the same way (table below). No git is needed. Because npm replaces the package directory, the server runs a copy of the update script from `~/.mercury/self-update.sh`. If npm cannot write to the prefix (`EACCES`), the red result shows the exact `sudo npm install -g ...` command to run once. **If the button of an old npm installation fails with *internal error***, run `mercury update` once in a terminal (option 2) and restart Mercury; after that the button works. An npx run cannot be updated in place: start `npx mercury-agent-jev@latest serve` instead.

**Installed with a package manager.** With Homebrew the button runs `brew upgrade ms1963/mercury/mercury-agent`, checks the installed version and restarts Mercury. With winget, Scoop, apt, dnf and zypper the panel shows the command instead of the button, because these replace files while Mercury is stopped or need an administrator.

The panel polls the progress (*Fetching… → Switching… → Installing… → Building… → Restarting… → Update complete*); the UI briefly disconnects during the restart, waits for `/health` to report the new version and then reloads itself. The result is colour-coded: **green** = restarted on the new version; **amber** = installed and built but not restarted, with the exact command to run; **red** = failed, with the reason (failures before the code is switched end with *Nothing was changed.*). Progress is written to `~/.mercury/update-status.json` (`<dataDir>/update-status.json`), the full command output to `~/.mercury/logs/self-update.log`. The API behind the panel: `GET /api/update/status` (any signed-in user), `POST /api/update` (admin, `config.manage`; `409` when already current, `503` when the latest version cannot be determined) and `GET /api/update/progress` (admin) — see `GUIDE.md` Appendix C.

How the restart works depends on how Mercury runs:

| Mercury runs as… | Restart |
|---|---|
| **systemd on Linux** (e.g. the hardened unit on a VM, `MERCURY_SELF_UPDATE_MODE=pathunit`) | The sandboxed `mercury` service cannot restart itself, so the server only writes `<dataDir>/.update-trigger`. A separate, unsandboxed `mercury-update.path`/`mercury-update.service` pair watches that file, does the git/npm/build work and runs `systemctl restart mercury` — outside Mercury's process group, so it survives the restart. |
| **macOS LaunchAgent `com.mercury.agent`** (installed by `scripts/mercury-setup.sh`, §1.5) | Mercury spawns the update script, which after building runs `launchctl kickstart -k gui/<uid>/com.mercury.agent`; launchd starts the new version. |
| **`mercury serve` started in a Terminal** (any OS without a service manager) | The script stops the old process (SIGTERM, up to 20 s, then SIGKILL) and re-launches the *same command line* in the background from the same directory; output goes to `~/.mercury/logs/mercury-server.log` (stop it later with `pkill -f "bin.js serve"`). |
| **none of the above possible** | Amber result with the exact command to restart by hand. A restart is only reported when one was actually issued. |

**2. From the terminal — `mercury update`.** It detects how Mercury was installed and updates it the matching way. It does **not** restart a running server — restart it yourself afterwards (`systemctl restart mercury`, `launchctl kickstart -k gui/$(id -u)/com.mercury.agent`, or Ctrl+C and `mercury serve`).

| Installed as... | What `mercury update` does |
|---|---|
| **npm, global** (`npm install -g mercury-agent-jev`) | Reads the registry (`npm view mercury-agent-jev dist-tags versions`), then runs `npm install -g --prefix <prefix> mercury-agent-jev@<version>` and checks that the installed version changed: *Updated mercury-agent-jev `<old>` -> `<new>`*. |
| **npm, local** (a dependency in a project's `node_modules`) | The same, with `npm install mercury-agent-jev@<version>` run in that project directory. |
| **Homebrew** | `brew update`, `brew upgrade ms1963/mercury/mercury-agent`, then checks the installed version. |
| **winget, Scoop, apt, dnf, zypper** | Shows the command to run, for example `sudo dnf upgrade --refresh mercury-agent`; `--check` reports whether something newer is offered. |
| **git checkout** (`install.sh`, `git clone`) | `git pull --ff-only` (refuses a diverged tree or local changes), `npm install`, `npm run build`; prints *Updated. Config migrations run automatically on next start.* Follows the current branch, so a version argument is refused; use the Settings panel or option 3 for tagged releases. |
| **npx cache** | Nothing to update in place; the message suggests `npx mercury-agent-jev@latest <command>` or `npm install -g mercury-agent-jev@latest`. |

Options: `--check` reports only (npm: registry vs installed; git: commits behind upstream), `--dry-run` prints the commands without running them. For npm installs, `mercury update` alone goes to `latest` and never downgrades; `mercury update next` follows the pre-release channel; `mercury update <version>` installs exactly that version. Unknown versions and channels are refused with the list the registry has. If npm cannot write to its prefix, the error shows the `sudo` form of the command and the user-prefix alternative (`npm config set prefix ~/.npm-global`). If an old npm installation refuses `mercury update`, run `npm install -g mercury-agent-jev@latest` once.

**3. By hand (git checkouts).**

```bash
cd <checkout> && git fetch --tags --force origin && git checkout -f vA.B.C && npm install && npm run build
# then restart Mercury (see the table above)
```

**Troubleshooting.**

- *Button greyed out* — you are already current, or the GitHub check could not run (offline / rate-limited). Set `MERCURY_GITHUB_TOKEN` (or `GITHUB_TOKEN` / `GH_TOKEN`) to raise the GitHub rate limit.
- *"release tag vA.B.C was not found in this checkout's origin"* — the checkout points at a repository without the release tags (for example an old clone URL). Fix it once and retry; Mercury never falls back to an older tag:

  ```bash
  git -C <checkout> remote set-url origin https://github.com/ms1963/Mercury-Agent-featuring-Jev.git
  ```

  Admins also see a warning in the panel when `origin` is not the release repository.
- *"npm not found on PATH" / "node not found on PATH"* (macOS) — launchd started Mercury without a usable `PATH`; re-run `scripts/mercury-setup.sh` or update by hand once. Nothing was changed.
- *"internal error; see server logs"* when pressing **Update to vX.Y.Z** — an old npm installation. Update once with `mercury update` and restart Mercury.
- *"self-update script not found"* — the server could not locate its checkout; set `MERCURY_REPO_DIR` to the checkout and restart Mercury. For an npm install the message says *this npm install has no update script*: update once with `mercury update`.
- *"npm install failed: no write permission for the npm install location (EACCES)"* — the global npm prefix belongs to root. Run the `sudo npm install -g ...` command from the message once, or move npm to a user prefix (`npm config set prefix ~/.npm-global`) and reinstall.
- *Update failed* — usually a dirty working tree, no network or missing build tooling; the reason is in the progress line and in `~/.mercury/logs/self-update.log`.

> **Status.** `tests/self-update.test.ts` covers the server logic (version status, progress file,
> kickoff) and runs `scripts/self-update.sh` for real against a throwaway git origin with stubbed
> `npm`/`launchctl` (launchd kickstart, re-exec, preflight, missing tag, downgrade guard);
> `tests/self-update-npm.test.ts` covers the npm install path (install detection, script copy, the
> script's npm mode with a stub `npm`, EACCES hint, stub `systemctl`). A real `systemctl` is never
> invoked by the tests, and a LaunchAgent restart on a real Mac is not exercised by the suite.

---

# Part 2 — Give it a brain: LLM providers & models

> **The second movement.** Mercury has **no built-in model.** You must point it at one real LLM
> backend before it can answer. This part shows every supported provider, exactly how to switch
> providers and models, and how the model router chooses for you.

## 2.1 The one rule: model ids are `provider/model`

Every model in Mercury is addressed as **`"<provider>/<model>"`** — e.g. `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4-5`, `ollama/llama3.1`, `chatllm/route-llm`. You set the active one three equivalent ways:

```bash
mercury model openai/gpt-4o-mini          # the CLI
```
```yaml
# ~/.mercury/config.yaml
llm:
  defaultModel: openai/gpt-4o-mini
```
```text
/model openai/gpt-4o-mini                  # inside any chat (CLI, web, gateway)
```

Leave `llm.defaultModel: auto` and the **router** picks among every configured provider for each request (§2.6).

## 2.2 Where keys go — and where they must never go

API keys belong in **`~/.mercury/.env`** (or the process environment). **Never put a key in `config.yaml`**, which may be shared or committed.

```bash
# ~/.mercury/.env
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
```

Four providers **auto-enable the moment their key is present** — no config entry needed at all:

| Set this env key | …and this provider turns on | Example model id |
|---|---|---|
| `OPENAI_API_KEY` | `openai` | `openai/gpt-4o-mini` |
| `ANTHROPIC_API_KEY` | `anthropic` | `anthropic/claude-sonnet-4-5` |
| `OPENROUTER_API_KEY` | `openrouter` **(+ optional Jev decision model)** | `openrouter/openai/gpt-4o-mini` |
| `CHATLLM_API_KEY` or `ABACUS_API_KEY` | `chatllm` (Abacus.AI RouteLLM) | `chatllm/route-llm` |

> Secrets are redacted from logs and tool output by default (`security.redactSecrets: true`).

## 2.3 The fastest route — copy a ready-made `.env`

The repository ships **15 ready-to-use provider env files** in [`examples/env/`](../examples/env/). Pick one, copy it, paste your key, run:

```bash
cp examples/env/openai.env ~/.mercury/.env
$EDITOR ~/.mercury/.env          # put your real key in
mercury chat "hello"             # Mercury auto-loads ~/.mercury/.env
```

Each file sets three things: `MERCURY_MODEL` (the default, as `provider/model`), `<PROVIDER>_API_KEY` (your secret), and — for non-built-in providers — one `MERCURY__llm__providers__<id>={...}` line that registers the provider inline (the same block you'd otherwise put in `config.yaml`, expressed as one environment variable). You can combine several blocks in one `.env`; keep only one `MERCURY_MODEL` line.

## 2.4 Every provider, with its exact recipe

### Built-in providers (key is enough)

**Abacus.AI ChatLLM / RouteLLM** — OpenAI-compatible, auto-picks the best model per request:

```bash
echo 'CHATLLM_API_KEY=s2-...' >> ~/.mercury/.env     # ABACUS_API_KEY also works
mercury model chatllm/route-llm                       # or chatllm/gpt-4o-mini, chatllm/claude-sonnet-4-5
```
Default base URL `https://routellm.abacus.ai/v1`; override with the `baseUrl` field if needed.

**OpenRouter** — hundreds of models behind one key; also powers the optional Jev engine:

```bash
echo 'OPENROUTER_API_KEY=sk-or-...' >> ~/.mercury/.env
mercury model openrouter/openai/gpt-4o-mini           # or openrouter/anthropic/claude-3.5-sonnet, …
```

**OpenAI**:

```bash
echo 'OPENAI_API_KEY=sk-...' >> ~/.mercury/.env
mercury model openai/gpt-4o-mini
```

**Anthropic** — uses Anthropic's native Messages API:

```bash
echo 'ANTHROPIC_API_KEY=sk-ant-...' >> ~/.mercury/.env
mercury model anthropic/claude-sonnet-4-5             # or anthropic/claude-haiku-4-5
```
An Anthropic-*compatible* gateway works via the `baseUrl` field:
```bash
mercury config set llm.providers.anthropic '{"type":"anthropic","baseUrl":"https://your-gateway","enabled":true}'
```

### Local providers (no key)

**Ollama** — install [Ollama](https://ollama.com), pull a model, then:

```bash
ollama pull llama3.1
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury model ollama/llama3.1
```
Default base URL `http://localhost:11434/v1`; override with `baseUrl` if remote.

**LM Studio** — start its local server (default `http://localhost:1234/v1`), load a model, then:

```bash
mercury config set llm.providers.lmstudio '{"type":"lmstudio","enabled":true}'
mercury model lmstudio/<model-name-shown-in-lmstudio>
```

### Any OpenAI-compatible endpoint (Groq, Mistral, DeepSeek, Gemini, xAI/Grok, Together, Fireworks, Perplexity, Azure, vLLM, LocalAI…)

One generic recipe covers them all — register the provider with `type: openai-compatible`, a `baseUrl`, and an `apiKeyEnv` naming the env var that holds the key:

```bash
mercury config set llm.providers.myapi '{"type":"openai-compatible","baseUrl":"https://host/v1","apiKeyEnv":"MYAPI_KEY","enabled":true}'
echo 'MYAPI_KEY=...' >> ~/.mercury/.env        # omit if the endpoint needs no key
mercury model myapi/<model>
```

The exact base URLs for the popular hosts (from the shipped [`examples/env/`](../examples/env/) templates):

| Provider | `baseUrl` | Example default model |
|---|---|---|
| **Groq** | `https://api.groq.com/openai/v1` | `groq/llama-3.3-70b-versatile` |
| **Mistral** | `https://api.mistral.ai/v1` | `mistral/mistral-large-latest` |
| **DeepSeek** | `https://api.deepseek.com/v1` | `deepseek/deepseek-chat` |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini/gemini-2.0-flash` |
| **xAI (Grok)** | `https://api.x.ai/v1` | `xai/grok-2-latest` |
| **Together AI** | `https://api.together.xyz/v1` | `together/meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| **Fireworks AI** | `https://api.fireworks.ai/inference/v1` | `fireworks/accounts/fireworks/models/llama-v3p3-70b-instruct` |
| **Perplexity** | `https://api.perplexity.ai` | `perplexity/sonar` |
| **Azure OpenAI** | `https://<RESOURCE>.openai.azure.com/openai/deployments/<DEPLOYMENT>?api-version=<VER>` | `azure/<DEPLOYMENT>` |

Azure is the one special case: it authenticates with an **`api-key` header** rather than a bearer token, so use the `headers` field instead of `apiKeyEnv` — see [`examples/env/azure-openai.env`](../examples/env/azure-openai.env). For any endpoint, `headers` can add any extra header the host needs.

> **Note on "X".** `xai/grok-*` above is **xAI's Grok language model** (the brain), reached at
> `api.x.ai`. It is *not* the same as posting to the social network **X/Twitter** (an integration) —
> see Part 7.4 for the honest status of X as a *gateway*.

## 2.5 Switching providers and models — the three scopes

You can change the model at three scopes, from most permanent to most transient:

| Scope | How | Lasts |
|---|---|---|
| **Global default** | `mercury model <id>` or `llm.defaultModel` in config | Until you change it |
| **This session** | `/model <id>` inside a chat | For that session |
| **This one turn** | `mercury chat --model <id> "…"` | For that single message |

`/model` with no argument shows the model in use; `/model auto` goes back to the usual one. In a conversation with a project folder that is `tools.projectFolders.model`, when it is set.

## 2.6 The model router (let Mercury choose)

With `llm.defaultModel: auto` and `router.enabled: true` (the default), Mercury **routes each request to the best model** among those you've configured. Optionally declare model *profiles* so it can score candidates:

```yaml
llm:
  models:
    - { id: openai/gpt-4o-mini, tags: [cheap, fast], quality: 0.7, costPer1MInput: 0.15, costPer1MOutput: 0.6, contextWindow: 128000, tools: true, vision: true }
    - { id: anthropic/claude-sonnet-4-5, tags: [smart], quality: 0.95, costPer1MInput: 3, costPer1MOutput: 15, contextWindow: 200000, maxOutputTokens: 32000, params: { temperature: 0.3 }, tools: true }
router:
  weights: { quality: 1, cost: 0.3, latency: 0.2 }
  rules: []            # regex/tag → force a model
  fallback: []         # ordered fallback ids tried on error
  useDecisions: true   # let the decision engine pick among the top-k
  topK: 3
```

`maxOutputTokens` is the longest answer the model may give (left out: the provider decides), and `params` holds its temperature and any other field of the provider's API. Both are sent with every request to that model. In the web interface the limit is the field "Maximum output tokens" next to the context window; `mercury help models` explains the values.

The router resolves a model in this order: **explicit model > `router.rules` (regex/tags) > capability filter (does it support the tools/vision/json you need?) > weighted score (`router.weights`) > optional Jev choice among the top-k > `router.fallback` chain on error.** Turn routing off with `router.enabled: false` to always use `llm.defaultModel`.

> **🛠 For admins — resilient provider calls.** Retryable errors retry with exponential backoff +
> bounded jitter (`llm.retryBackoffMs`, `llm.retryJitter`); non-retryable 4xx fail fast; a per-model
> **circuit breaker** (`llm.circuitBreaker.*`) skips a model that keeps failing until it cools down;
> then the cross-model fallback chain is tried. Every retry emits an `llm.retry` event. Details in
> [`RELIABILITY.md`](RELIABILITY.md).

## 2.7 The optional Jev decision engine (a second, smaller brain)

Jev (`typesafe/jev-1.16`, via the OpenRouter Decisions API) is a **typed decision/judgment model** Mercury uses for small structured choices: model routing, prompt-injection classification, smart tool-approval, gateway triage, retry/escalation and reflection scoring. It is **entirely optional** — Mercury runs fully without it.

| `decision.provider` | Behaviour |
|---|---|
| `auto` (default) | Use Jev **only** when an OpenRouter key is available (`OPENROUTER_API_KEY`, or the key of an OpenRouter provider entered in the LLM panel); else your configured LLM; else a safe built-in heuristic |
| `jev` | Force Jev (requires the OpenRouter key); nothing takes over when Jev fails |
| `llm` | Use your normal LLM for decisions, never Jev |

So the simplest way to "turn on" Jev is to set `OPENROUTER_API_KEY`, or to add an OpenRouter model with its key in the LLM panel (the same key serves chat and Jev). The confidence thresholds that gate each decision (injection 0.7, tool-approval 0.8, triage 0.8, retry 0.6, answer-quality 0.5) and per-decision on/off switches live under `decision.*` (Appendix B). Part 8 and Part 9 show where Jev actually shows up.

When Jev refuses a question, leaves an answer out or can't be reached, the next provider is asked; with `auto` that is your LLM. Web pages and other untrusted content are checked completely, in overlapping pieces, and the highest score counts. That includes the text of errors, such as a 404 page or the error message of an MCP server. If nobody could check them, Mercury holds them back and says so (`security.injection.toolOutput: block`, the default).

> **Status.** The Jev provider is covered by tests with **mocked HTTP** (parsing, retry, fail-fast,
> fallback) and was checked against the real OpenRouter Decisions API with `mercury decisions check`.
> Run that command yourself to test your key: it makes one real Jev decision and one real chat completion.

---

# Part 3 — Talking to Mercury: chats, sessions & runs (the third movement: giving it a voice)

Now that Mercury has a home (Part 1) and a brain (Part 2), you can talk to it. This part is the one every **👤 user** needs, and it also defines three words that the rest of the handbook leans on constantly — **chat**, **session**, and **run**. If you only remember one table from this guide, make it the one in [Part 0](#02-the-vocabulary--chats-sessions-runs-and-why-the-difference-matters). Here is the practical version.

## 3.1 Three ways to start a conversation

| Where | How | Best for |
|---|---|---|
| **CLI one-shot** | `mercury chat "your question"` | quick questions, scripts, piping output |
| **CLI REPL** | `mercury chat` (no message) | an interactive back-and-forth in the terminal |
| **Web UI** | `mercury serve`, open `http://<host>:3000`, use the **Chat** panel | the richest experience: streaming, markdown, tool chips, inline approvals, attachments |

Useful `chat` flags: `--model <id>` (override the model for this one turn), `--session <id>` (continue a specific past conversation), `--pattern <name>` (force a reasoning pattern, see [§10.4](#104-custom-llm-decision-memory--pattern-providers)), `--folder <dir>` (work in this project folder), `--no-folder` (work without one), and `--user <id>` (act as a particular user). In the REPL, anything you type is a message; anything beginning with `/` is a **slash command** (next section), and `/exit` or `/quit` leaves.

> **👤 For users — the fastest start.** Run `mercury serve`, open the page, register the first
> account (that makes you the admin), pick a provider in **Settings**, and type into the Chat box.
> That's it — everything else in this handbook is optional depth.

## 3.2 The web UI at a glance (28 panels)

The web UI is a single no-build, **dependency-free** page served by `mercury serve`. It has **dark/light themes** and **English/German** locales, and **28 panels** — **13 of them admin-only** (hidden entirely for non-admin users, not merely disabled). The panels are organised into **collapsible, labelled nav sections** — Workspace (Chat, Sessions, Memory), Build (Skills, Tools, Workflows, Self-Extend, Bundles, Teams), Operate (Runs, Scheduler, Integrations, Models, LLM, Proactive, Reflections), Insights (Evaluations, Learning, Distilled Skills, Run Replay, Verification, Reliability; collapsed by default) and Admin (Users, Governance, Debug; collapsed by default) — with Settings / Account / Help pinned to the sidebar foot (`packages/server/public/js/nav-groups.js`); on a narrow screen the sidebar becomes a hamburger **drawer**. Mercury brings its icons and its text font along (`packages/server/public/fonts/`), so the page **looks alike on every system** and loads nothing from other servers; Apple devices keep their own text font and emoji. Panel modules are **lazy-loaded** via dynamic `import()` on first visit (a skeleton shows while they load). The panel list and the admin-only set come from the `PANEL_MODULES` / `ADMIN_ONLY` registry in `packages/server/public/js/panel-registry.js`; each panel is explored in the part shown:

| Panel | What it does | Covered in |
|---|---|---|
| **Chat** | streaming conversation, richer markdown (incl. tables), inline approvals, usage, feedback, **voice mode** (§3.7); an in-place **conversation switcher**, per-message **copy / regenerate / edit & resend**, copy-code buttons, a collapsible **Activity** trace, a Run-settings popover, and the **Companion** side panel (proactive suggestions you can keep / dismiss / send to chat) | this part |
| **Sessions** | browse/search past conversations, continue, rename or delete one, **Delete all** (asks first) | this part |
| **Runs** | every run with its event timeline | this part + [Part 9](#part-9--x-ray-vision-observability-debugging--troubleshooting-the-ninth-movement-seeing-everything) |
| **Workflows** | define and launch multi-agent workflows | [Part 6](#part-6--autonomy-scheduler--workflows-the-sixth-movement-work-that-runs-itself) |
| **Memory** | view/edit curated memory, browse facts, external memory provider status (**Check health**) | [Part 5](#part-5--memory--learning-the-fifth-movement-an-agent-that-remembers-and-improves) |
| **Skills** | list/view/install skills | [Part 5](#54-skills-reusable-know-how) |
| **Tools** (& MCP) | toggle tools, add MCP servers; per-tool **GREEN / YELLOW / RED** approval light (admin-only control, §8.2) | [Part 4](#part-4--the-hands-tools-the-fourth-movement-doing-not-just-talking) + [Part 7](#part-7--connecting-to-the-world-integrations--mcp-the-seventh-movement-reaching-beyond-the-box) |
| **Scheduler** | create/edit/run scheduled tasks | [Part 6](#61-the-scheduler-tasks-that-run-on-their-own) |
| **Integrations** | gateway: chat-platform adapters, pairing | [Part 7](#part-7--connecting-to-the-world-integrations--mcp-the-seventh-movement-reaching-beyond-the-box) |
| **Models** | model catalogue, per-user/model cost & token budgets | [Part 2](#part-2--give-it-a-brain-llm-providers--models) + [Part 8](#84-budgets-spending-caps-that-actually-stop-spending) |
| **LLM** (admin) | list/add models (`GET`/`POST /api/llm/models`), edit or delete user-entered models and providers (`PUT`/`DELETE /api/llm/models/<id>` and `/api/llm/providers/<id>`; the active, default and fallback models cannot be deleted), select and persist the active model (`POST /api/llm/active`), view the config-driven default + ordered fallback chain | [Part 2](#part-2--give-it-a-brain-llm-providers--models) |
| **Verification** (admin) | output-verification policies & results | [Part 11](#part-11--the-trust-stack-economics-governance-verification-reliability--proactivity-the-eleventh-movement-an-autonomous-colleague-you-can-actually-trust) |
| **Reliability** (admin) | retries, circuit-breakers, health | [Part 11](#part-11--the-trust-stack-economics-governance-verification-reliability--proactivity-the-eleventh-movement-an-autonomous-colleague-you-can-actually-trust) |
| **Learning** (admin) | routing/pattern learning signals (on by default) and the **"What Mercury has learned about you"** card | [Part 5](#55-reflection--memory-lessons-how-mercury-gets-better) + [Part 11](#part-11--the-trust-stack-economics-governance-verification-reliability--proactivity-the-eleventh-movement-an-autonomous-colleague-you-can-actually-trust) |
| **Distilled Skills** (admin) | review/approve/retire self-distilled skills | [Part 5](#57-self-distilling-skills) |
| **Run Replay** (admin) | scrub a run's timeline, inspect state, fork a corrected re-run | [Part 5](#58-run-replay--time-travel-debugging) |
| **Proactive** (admin) | proactive-agent suggestions & triggers | [Part 11](#part-11--the-trust-stack-economics-governance-verification-reliability--proactivity-the-eleventh-movement-an-autonomous-colleague-you-can-actually-trust) |
| **Evaluations & Auto-tune** (admin) | promote runs to cases, run suites, view scores/trends, propose & apply/revert governed tunes | [Part 5](#59-evaluation-driven-self-improvement) |
| **Agent Bundles** (admin) | export/download a signed bundle, choose a bundle file to inspect it, install it, approve its policy/MCP sections | [Part 7](#77-sharable-agent-bundles) |
| **Teams** (admin) | multi-agent teams & orchestration | [Part 6](#part-6--autonomy-scheduler--workflows-the-sixth-movement-work-that-runs-itself) |
| **Self-Extend** (admin) | review/approve/deny synthesized tools; enable/disable self-extension | [Part 10 §10.8](#108-self-extending-tools-dynamic-tool-synthesis--and-its-threat-model) |
| **Governance** (admin) | protected-config change requests & approvals | [Part 8](#82-permissions--approvals-the-leash) + [Part 11](#part-11--the-trust-stack-economics-governance-verification-reliability--proactivity-the-eleventh-movement-an-autonomous-colleague-you-can-actually-trust) |
| **Users** (admin) | manage accounts & roles | [Part 8](#83-security-authentication-tokens--rbac) |
| **Debug** | breakpoints, step-through, resume/skip | [Part 9](#93-live-debugging-breakpoints-for-an-agent) |
| **Reflections** | post-run scores, lessons, auto-skills | [Part 5](#55-reflection--memory-lessons-how-mercury-gets-better) |
| **Help** | the in-app help pages (also in German) | — |
| **Settings** | one place for theme, language, voice toggles and chat defaults (all over the same shared preference store); **Updates** (*Check for updates*; admin self-update); admin-only **Adapters & Integrations** editor | this part + §1.9 |
| **Account** | your profile and **scoped API tokens** | [Part 2](#part-2--give-it-a-brain-llm-providers--models) |

## 3.3 Slash commands (the same everywhere)

Slash commands are implemented once (`core/src/agent/commands.ts`) and behave identically in the CLI REPL, the web Chat panel, and inbound gateway messages (Part 7). This is the full set:

| Command | Effect |
|---|---|
| `/help [topic]` | Help overview, or a specific topic |
| `/new`, `/reset` | Start a fresh session / clear the current one |
| `/model [id\|auto]` | Show or switch the model for this session |
| `/pattern [name\|auto]` | Show or switch the reasoning pattern |
| `/personality [name]` | Switch the active personality ([Part 8](#81-personalities-giving-an-agent-a-character)) |
| `/retry` | Re-run the last turn |
| `/undo` | Undo the last exchange |
| `/stop` | Abort the running agent |
| `/compress` | Compress the working context now |
| `/usage` | Token/cost usage for this session |
| `/insights [days]` | Usage insights (an admin may append `all` for everyone) |
| `/skills [name]` | List skills, or view one |
| `/<skill-name>` | Invoke a skill directly |
| `/rollback [checkpoint-id]` | Roll the filesystem back to a checkpoint |
| `/approve <id>`, `/deny <id>`, `/approvals` | The tool-approval queue ([Part 8](#82-permissions--approvals-the-leash)) |
| `/memory [query]` | Show or search your memory ([Part 5](#part-5--memory--learning-the-fifth-movement-an-agent-that-remembers-and-improves)) |
| `/feedback good\|bad` | Rate the last run (feeds reflection) |
| `/debug on\|off\|llm\|tool\|list\|resume <id>\|skip <id>` | Live debugging & breakpoints ([Part 9](#93-live-debugging-breakpoints-for-an-agent)) |
| `/tools` | List currently available tools |
| `/sessions [query]` | List or search sessions |
| `/folder [name\|new <name or address>\|none]` | List, choose, create or leave a project folder (§3.9) |
| `/code [plan\|ask\|auto\|off]` | Show or change what Mercury may do in the project folder without asking (§3.9) |
| `/exit`, `/quit` | Leave the REPL (REPL only) |

## 3.4 Sessions: Mercury's long-term conversation memory

A **session** is a stored conversation. Every chat you have is saved to SQLite with full-text search (FTS5), so you can always come back to it.

- **Continue** a session with `mercury chat --session <id>`, or pick one in the web **Sessions** panel, or type `/sessions` in chat.
- **Search** across all your sessions with `/sessions <query>` (or the search box in the panel).
- Sessions are **per user** — each user sees only their own; an admin sees those of all users.
- **Delete** one session with the button in its row, or every session with **Delete all** above the list. **Delete all** asks first, names the number of sessions, and does nothing unless you approve. For an admin it covers the sessions of all users. It cannot be undone; runs, receipts, memory and workspace files are kept.

## 3.5 Attachments & inline references

You can hand Mercury files and pointers mid-conversation:

- **Attachments** — upload images, audio, video and documents in the web UI (or `POST /api/attachments`). They are capped at `attachments.maxBytes` (**25 MB**). Providers degrade gracefully when the model lacks a capability: audio becomes a transcript, video becomes frames/transcript, an image becomes a description.
- **Inline references** are expanded *before* the turn runs: `@file <path>`, `@folder <path>`, `@diff` (your current git diff), and `@url <url>`. References obey the path jail and the SSRF guard (Part 8), and whatever they pull in is tagged **untrusted** so it can never silently trigger a sensitive action.
- **Project context files** — Mercury auto-loads `AGENTS.md`, `CLAUDE.md`, `SOUL.md`, `.cursorrules` and similar files from your working directory and folds them into the system prompt, so the agent understands the project you're standing in.

## 3.6 Runs: the unit of work behind every answer

When you send a message, Mercury executes a **run** — one trip through the reasoning loop that may call several tools and the LLM multiple times before it replies. A chat has many sessions over its life; a session has many runs; a run has many steps and events.

Runs are **first-class and fully recorded**. You don't need to think about them as a user, but they are the backbone of everything in [Part 9](#part-9--x-ray-vision-observability-debugging--troubleshooting-the-ninth-movement-seeing-everything): every run has an id, a timeline of events (LLM calls, tool calls, approvals, errors), and can be **replayed** (`mercury replay <runId>`) or inspected in the **Runs** panel. That is the thread we pick up once the agent starts doing things — which is the next movement.

## 3.7 Hands-free voice mode in the web chat

Mercury's web **Chat** panel can **talk and listen**. Voice mode is a ChatLLM-style layer on top of the ordinary text chat: it never changes what the agent does, only how you give it input and receive its answer. It has two parts: a **Read aloud** button below every answer, which is always there and does nothing until you press it, and three independent controls in the header, **all off by default**, for speaking and for having every new answer read by itself. What your browser cannot do, Mercury does on its server (see *How it picks an engine*). Nothing about voice is required: as long as you press nothing, the chat stays the text experience of §3.1.

> **👤 For users — the one-paragraph version.** Every answer has a **Read aloud** button below it: press it to hear that answer, press it again to stop. This works at once, without switching anything on. The controls in the header of the Chat panel are for more: the **🔊 / 🔇** button makes Mercury read *every new answer* by itself. The **microphone** button lets you *speak instead of type*; while it listens the mic pulses red, and a pause of two seconds ends it. The **🗣 / 🖐** button decides whether what you dictate is *sent automatically* or just dropped into the input box for you to edit first. The two switches remember your choice in the browser, and all three controls start **off** — you opt in.

### Read one answer aloud

Below every answer, next to **Copy**, is the button **Read aloud**. It is there for typed and spoken questions, for the answers of older conversations, and for an answer you stopped halfway.

- **Start.** Press **Read aloud**. While Mercury reads, the button is filled and says **⏹ Stop**.
- **Stop.** Press the same button again. When Mercury reaches the end, the button goes back by itself.
- **Another answer.** Press the button of another answer: the first one stops, only one answer is read at a time.
- **Code is left out.** If an answer consists only of code, Mercury says that there is nothing to read.

The button does not depend on the switches below. Starting the microphone or a new session stops the reading. If a paid speech service speaks, each press is billed there; Mercury's own voice and the voices of your device cost nothing (see *How it picks an engine*).

### The three controls in the header

| Control | Header button | What it does | Default | Remembered as |
|---|---|---|---|---|
| **Read-aloud** | the loudspeaker (crossed out while it is off) | Reads each *new* answer by itself as soon as it is complete; switching it off stops the reading at once. It has no influence on the **Read aloud** button of an answer | **off** | `localStorage` key `mercury.voice.autospeak` |
| **Hands-free mic** | 🎙 (idle) / pulsing red mic + "listening…" (active) | Captures your speech and turns it into text in the input box | **off** (press to start a turn) | — (press-to-talk) |
| **Auto-send** | 🗣 (auto-send on) / 🖐 (hold, off) | When on, a finished spoken utterance submits itself; when off, the transcript lands in the input box so you can edit and press enter | **off** | `localStorage` key `mercury.voice.autosend` |

### How it picks an engine

Settings → Voice decides; the default for both directions is *Automatic*:

- **Mercury's own voice**. Voice works with every language model: `mercury voice install`, or the button in Settings → Voice, downloads a voice and a speech recognition (about 320 MB) that run on the computer Mercury runs on, without a key and without sending anything anywhere.
- **Speech-to-text.** *Automatic* uses Mercury's own voice when that is what listens on the server. Otherwise it uses the browser's own recognition (`SpeechRecognition` / `webkitSpeechRecognition`); if the browser has none, cannot reach its speech service, or does not answer, Mercury records with `MediaRecorder` and `POST`s the audio to **`/api/voice/transcribe`**. On an iPhone or iPad it always records when the server can write it down, because the recognition of iOS 27 hears nothing after the first time in a tab ([WebKit bug 326069](https://bugs.webkit.org/show_bug.cgi?id=326069)). A recording ends by itself after two seconds without speech; the microphone is opened for each recording and closed after it. You can also choose one way for good. Note that browsers may send the audio to their vendor's speech service.
- **Text-to-speech.** *Automatic* uses the server's natural voices (**`POST /api/voice/speak`**: OpenAI or OpenRouter when there is a key, otherwise Mercury's own voice when it is downloaded), and otherwise the best-rated browser voice; novelty voices are skipped. The voice and the speed are selectable, and **Listen to this voice** plays a sample.
- **Language.** Dictation follows the interface language (German UI → `de-DE`, otherwise `en-US`). For read-aloud the language of the answer itself is detected, so an English answer in a German UI is not read with a German voice.

Before the assistant's markdown is spoken it is run through a **"speakable text" filter** that strips code fences, URLs, markdown punctuation and other things that sound like noise when read aloud, so the voice reads the prose, not the syntax.

> **🧑‍💻 For developers — where it lives and how it's tested.** The voice logic is isolated in a dependency-free module **`packages/server/public/js/voice.js`** — pure helpers for the markdown→speech stripper (`speakableText`), language resolution (`resolveSpeechLang`), voice selection (`pickVoice`), and capability/fallback selection, plus thin speaker/listener wrappers. Recording, the end after a pause and the check for a microphone that gives no sound are in **`packages/server/public/js/recorder.js`**, covered by `tests/voice-recorder.test.ts`. `packages/server/public/js/chat.js` consumes it to wire the header buttons and the button of each answer (`readButton`; `chat.reading` holds the answer being read, `stopReading` ends it); styling (the pulsing-mic animation, the toggle states and the filled button) is in `packages/server/public/styles.css`. The server side is `POST /api/voice/transcribe` and `POST /api/voice/speak`; Mercury's own voice lives in `packages/core/src/voice/local/` and is covered by `tests/voice-local.test.ts`. The EN/DE i18n keys — `chat.readAloud*`, `chat.listening`, `chat.autoSend*` — keep both locale catalogs at full parity. The pure helpers are covered by **26 offline unit tests** in `tests/voice-web.test.ts`, which inject *fake* browser globals (no real microphone, speaker or DOM); `tests/webui-chat.test.ts` checks the wiring of the button in the source.

> **A note on honesty (voice).** The browser-native path depends on APIs that **vary by browser**: Firefox and older Safari have no `SpeechRecognition` (there Mercury records and writes it down on the server), and `speechSynthesis` voice availability differs per OS/browser. The pure helpers are unit-tested offline, but the **DOM wiring in `chat.js` — the actual button clicks, the live mic stream and real `speechSynthesis` playback — is not exercised in CI** (there is no headless browser with a microphone in the suite). The **Read aloud** button was operated by hand-run scripts in Chromium and in WebKit with an iPad profile, not on a real iPad. Several dictations in a row were run the same way with a sound file as the microphone: in Chromium with its own recorder, in WebKit with a stand-in for the recorder (WebKit for Linux has none), in Firefox with the second click as the end. Treat voice mode as a tested *core* with a hand-verified *edge*. See [`CHANGELOG_DETAILS.md`](./CHANGELOG_DETAILS.md) §2c for the precise caveat and §2cd for the button.

## 3.8 Live agentic status & the traffic light

While a run is in flight, both the **CLI** and the **web Chat** display a **continuously-updating status** of what the agent is doing right now, how long it has been working, and a **traffic-light signal** telling you whose turn it is.

> **👤 For users — the traffic light.** One coloured dot tells you the state at a glance (all three blink):
> - **🔴 Red — Busy.** The agent is actively processing your instruction (thinking, calling a tool, writing its answer). It is not waiting on you.
> - **🟡 Yellow — Waiting for you.** The agent has *not* finished but needs data from you (an approval, or an answer). Nothing moves until you respond.
> - **🟢 Green — Ready.** All outstanding activities are complete; the prompt is open for a new instruction.
>
> Next to the dot you see the current action and a ticking elapsed timer (e.g. *Reading file: src/app.ts (1.2s)*). All three states pulse/blink — the dot and the text animate in every colour (disabled if you've requested reduced motion).

In the **CLI** the status is a single live line with a spinner, the coloured `●` dot + label, the action and the running clock; it tidies itself away before the answer streams in. In a non-interactive shell (piping output to a file, CI) it degrades to plain periodic `[BUSY] …` lines with no escape codes, and it honours **`NO_COLOR`** (labels stay, colour goes). In the **web Chat** the same information appears as an accessible status strip in the panel header (`role="status"`, `aria-live`, and an `aria-label` on the dot so the state is conveyed without relying on colour), updated live over the existing streaming channel and respecting `prefers-reduced-motion`.

> **🧑‍💻 For developers — where it lives.** The status layer is `packages/core/src/agent/status.ts`: `attachAgentStatus(bus)` subscribes to the existing EventBus and re-emits one typed `agent.status` event per real transition (`run.start`, `llm.*`, `tool.*`, `approval.*`, `run.end`/`run.error`) — it never invents progress, measures elapsed with an injectable clock, and emits an ETA **only** when a tool's timeout makes one derivable. It is wired once in `packages/runtime/src/mercury.ts`. The CLI renderer and pure formatters are in `packages/cli/src/status-line.ts` (wired into `repl.ts`); the web strip is in `packages/server/public/js/chat.js` with pure helpers in `chat-helpers.js`, styling in `styles.css`, and `agent.status` added to the server's SSE `STREAM_EVENTS`. Traffic-light semantics live in one place (`trafficLight(phase)` in core, mirrored by `trafficLightState(phase)` for the web). Covered offline by `tests/agent-status.test.ts`. See [`CHANGELOG_DETAILS.md`](./CHANGELOG_DETAILS.md) §2v.

## 3.9 Project folders: let Mercury work on a program

A conversation can work in one **project folder**. File tools, commands, checks and git then see the same files, so Mercury can read a program, change it, build it, run its tests and commit the result.

![The list of project folders above the message box: a copied repository is chosen](screenshots/project-folder.png)

| Where you are | Which folder | Where commands run |
|---|---|---|
| Web chat, chat platforms | a folder in your own workspace: empty, or a copy of a git repository | in a container that sees only this folder and attached files |
| `mercury chat` | the software project you are in, or `--folder <dir>` | in a container on that folder; checks and git on your computer |
| Editor (ACP, §10.10) | the folder the editor has open | as with `mercury chat` |

**Three steps in the web chat:** choose **Project** next to the message box, choose **New project folder**, enter the https address of a repository. When the copy is ready, write for example "Run the tests and fix what fails". The conversation keeps its folder until you choose another one.

- One message may take up to 100 steps. When a conversation fills the window of the model, Mercury shortens older parts and keeps the task. After a stop, "continue" goes on from there.
- Mercury commits in the folder. `/folder author Ann Lee <ann@example.org>` sets whom your commits name. An admin can also ask it to push to GitHub; Mercury asks first, and never overwrites the work of others. Ask for a download to get the folder as a zip file.
- Files such as `.env` stay closed for reading, searching, renaming and downloading.

### How much Mercury may do on its own

The button next to the folder shows the mode of the conversation. You can change it at any time.

| Mode | What happens |
|---|---|
| Plan | Mercury reads the project, runs its checks and answers with a plan. It changes nothing. |
| Ask | You see every change and every command that does more than read, and decide. New conversations start here. |
| Auto | Mercury works on its own. It asks for risky commands and before anything leaves the folder. |
| Chat | A normal conversation with all tools and the general rules. |

![A question in the mode Ask: the lines that would change, with the buttons Approve, Allow all file changes and Deny](screenshots/code-mode.png)

On the command line `mercury code` works on the project in the current folder and asks before changes; `--plan`, `--ask` and `--auto` choose the mode, `--folder <dir>` another folder. In an editor the modes are in its own menu, in any chat `/code` shows and changes them.

### Which model does the work

You can choose the model yourself, and your choice always counts. The name above the conversation shows the model in use; a click on it opens the list. In any chat `/model` shows and changes it, on the command line also `mercury code --model <provider/model>`, and in an editor such as Zed a menu next to the mode. Without a choice Mercury takes the model set for project folders, or else its default model.

"Activity" above the answer lists each step with its file or command; a click on a step shows its result. When Mercury finishes, a line under the answer says whether the changes were checked.

![After the work: the decisions, the list of steps with their files and commands, and the answer](screenshots/code-mode-steps.png)

`/rollback` takes back changes, also those made by a shell command. Under an answer stands how many files changed; a click shows the lines, and "Take back" undoes one file.

**Your own model for code.** `/model code <provider/model>` sets the model for all your work on code, in the cloud or on your own computer. In the web interface it is in the run settings, on the command line `mercury model --code`. The whole way to a model on your computer: [`help/code-mode.md`](help/code-mode.md).

**Language servers** find definitions and uses exactly, rename across files and show errors right after an edit. `mercury language-servers` lists those on this computer and installs four of them; the container for project folders in the web interface brings its own.

**Without a person.** `mercury code --ci "fix the failing test" --max-cost 1` does one task on a build server, with exit codes and limits: [`help/ci.md`](help/ci.md).

> **🛠 For admins.** The container needs Docker. Its image is built once on first use (about 900 MB, access to Docker Hub and the Debian package servers). Memory, processors, steps, an image of your own and the usual model are set under `tools.projectFolders`. For private repositories the server needs `GH_TOKEN`; only an admin may copy those.

---

# Part 4 — The hands: tools (the fourth movement: doing, not just talking)

A chatbot talks. An **agent** acts. Tools are the hands that turn Mercury from a text generator into something that reads your files, runs commands, searches the web, generates images and edits code. Mercury ships **127 built-in tools** organised into **25 toolsets** — including `offer_download`, which returns an agent-produced file (or a whole folder, zipped automatically) as a real, clickable download link.

## 4.1 The safety idea you need first: risk levels & "untrusted"

Every tool carries a **risk level**, and this single concept drives the whole approval system in [Part 8](#82-permissions--approvals-the-leash):

| Risk | Meaning |
|---|---|
| `safe` | Runs freely — reading, searching, calculating. No approval. |
| `moderate` | Gated by the approval policy **when it was triggered by untrusted content** — cleared when the tool is GREEN. |
| `dangerous` | Adds an approval reason (e.g. deleting files, installing skills) — cleared when the tool is GREEN; with no approver available (`unattended: gate`) a dangerous call is denied. |

> **The traffic light decides.** On top of its risk level every tool carries an admin-set approval light: **GREEN** (the default) runs without a prompt — even a `dangerous` tool, and even after untrusted content; **YELLOW** asks a human on every call; **RED** can never be called. The `exec` toolset (`run_python`, `run_shell_script`, `run_application`) and `delete_file` default to RED. GREEN never overrides the hard denials (a policy hard-deny, an admin rule `deny`, `tools.hostAccess.nonAdmin: deny`, `tools.codeExecution.approval: deny`), and a call that a policy `approve` rule matches still asks a human. Full evaluation order in [§8.2](#82-permissions--approvals-the-leash).

Separately, any tool whose output comes from **outside** (the web, files, an MCP server) is tagged **untrusted** — its content, error messages included, is treated as data, never as instructions, so a malicious web page can never quietly make the agent delete your files. Keep these two ideas in mind; Part 8 shows exactly how they combine.

## 4.2 Managing which tools exist

```bash
mercury tools list                 # every tool
mercury tools toolsets             # every toolset
mercury tools enable  <name>       # enable a tool or a whole toolset
mercury tools disable <name>       # disable a tool or a whole toolset
mercury tools state <tool>         # show a tool's approval light (green/yellow/red; "(default)" if not overridden)
mercury tools state <tool> <green|yellow|red>   # set it (admin override in tools.approvals.toolStates)
```

You can also disable tools globally with `tools.disabled[]`, toggle whole toolsets with `tools.toolsets{}`, and disable toolsets **per platform** (e.g. forbid the `terminal` toolset on `telegram` only) with `tools.platforms.<name>.disabledToolsets`. In chat, `/tools` shows what's available right now. Over HTTP: `GET /api/tools` (each tool carries `state` and `stateExplicit`), `POST /api/tools/:name/run`, `POST /api/tools/toggle`, `POST /api/tools/state` (`tools.manage`). In the Web UI the **Tools & MCP** panel shows a three-segment red/yellow/green control on every tool row (admin-only; read-only for others) plus a per-category "set all". The generated, always-current list of every tool with its toolset, risk and description is [`docs/TOOLS.md`](./TOOLS.md) (`node scripts/gen-tools-doc.mjs`).

## 4.3 The complete catalogue (127 tools in 25 toolsets)

Counted from the registered built-ins (`BUILTIN_TOOLS` in `@mercury/tools`): **82 safe, 36 moderate, 6 dangerous**. The default approval light is GREEN for every tool except the `exec` toolset and `delete_file` (RED). [`docs/TOOLS.md`](./TOOLS.md) is generated from the same registry and adds each tool's description; `mercury tools list` shows the live state of your install, including MCP and self-extended tools.

| Toolset | Tools (risk) |
|---|---|
| **agents** (4) | `delegate_task` (moderate), `run_workflow` (moderate), `list_workflows` (safe), `ask_user` (safe) |
| **browser** (6) | `browser_navigate` (safe), `browser_snapshot` (safe), `browser_click` (moderate), `browser_type` (moderate), `browser_back` (safe), `browser_screenshot` (safe) |
| **code** (1) | `execute_code` (moderate) |
| **data** (9) | `json_query` (safe), `csv_parse` (safe), `yaml_convert` (safe), `sqlite_query` (moderate), `archive` (moderate), `document_text` (safe), `document_generate` (safe), `spreadsheet_generate` (safe), `generate_pptx` (safe) |
| **database** (1) | `db_query` (moderate) |
| **decisions** (3) | `decide_choice`, `decide_noul`, `decide_score` (all safe) |
| **docs** (2) | `docs_lookup` (safe), `package_info` (safe) |
| **documents** (2) | `document_read` (safe), `document_write` (moderate) |
| **exec** (3) | `run_python`, `run_shell_script`, `run_application` (all dangerous) |
| **files** (20) | `code_lookup` (safe), `code_rename` (moderate), `read_file` (safe), `write_file` (moderate), `edit_file` (moderate), `list_dir` (safe), `search_files` (safe), `find_files` (safe), `file_info` (safe), `delete_file` (dangerous), `move_file` (moderate), `make_dir` (safe), `offer_download` (safe), `multi_edit` (moderate), `apply_patch` (moderate), `run_checks` (moderate), `diagnostics` (moderate), `checkpoint_list` (safe), `checkpoint_restore` (moderate), `repo_map` (safe) |
| **forge** (8) | `git_push` (moderate), `pr_create` (moderate), `pr_view` (safe), `pr_comments` (safe), `pr_reply` (moderate), `ci_status` (safe), `ci_logs` (safe), `issue_view` (safe) |
| **git** (7) | `git_status` (safe), `git_diff` (safe), `git_commit` (moderate), `git_branch` (moderate), `git_worktree` (moderate), `git_log` (safe), `git_blame` (safe) |
| **media** (13) | `view_image`, `image_generate`, `generate_image`, `text_to_speech`, `speech_to_text`, `describe_image`, `show_molecule`, `show_image`, `play_video`, `play_audio`, `open_image`, `open_audio`, `open_video` (all safe) |
| **memory** (7) | `memory` (safe), `memory_store` (safe), `memory_recall` (safe), `memory_forget` (moderate), `knowledge_ingest` (moderate), `session_search` (safe), `user_profile` (safe) |
| **messaging** (2) | `send_message` (moderate), `list_platforms` (safe) |
| **notebook** (2) | `notebook_edit` (moderate), `notebook_run` (dangerous) |
| **process** (4) | `process_start` (moderate), `process_list` (safe), `process_output` (safe), `process_kill` (moderate) |
| **schedule** (3) | `schedule_create` (moderate), `schedule_list` (safe), `schedule_manage` (moderate) |
| **skills** (6) | `skills_list` (safe), `skill_view` (safe), `skill_manage` (safe), `skill_install` (dangerous), `skill_compose` (moderate), `extend_yourself` (moderate) |
| **system** (1) | `system_info` (safe) |
| **terminal** (1) | `terminal` (moderate) |
| **utility** (11) | `calculator`, `current_time`, `date_calc`, `unit_convert`, `regex_extract`, `text_diff`, `text_stats`, `hash_text`, `base64`, `uuid`, `todo` (all safe) |
| **vector** (2) | `vector_index` (safe), `vector_search` (safe) |
| **web** (6) | `web_search` (safe), `web_fetch` (safe), `http_request` (moderate), `rss_read` (safe), `weather` (safe), `web_read` (moderate) |
| **wiki** (3) | `wiki_ingest` (moderate), `wiki_query` (safe), `wiki_lint` (safe) |

> **The wiki also works without a tool call.** Mercury adds the wiki pages that match a message to the context of the answer. Turn it off with `wiki.autoContext: false`; see [`WIKI.md`](WIKI.md).

> **Two image generators.** `image_generate` is provider-pluggable (`tools.image.provider`, §4.4); `generate_image` always uses OpenAI's `gpt-image-1` and reads its key from `${SECRET:openai_api_key}` or `OPENAI_API_KEY`.

## 4.4 The backends behind the risky tools (what admins must configure)

Some tools are thin front-ends over a backend you choose:

- **`terminal`** (and `process_start`) runs through `tools.terminal.backend`: `auto` (default), `docker`, `local`, or `ssh` (`tools.terminal.ssh.{host,user,keyPath}`). `auto` uses Docker when a daemon is reachable (probe with a 3 s timeout, cached) and **refuses the call** with an actionable error when it is not; it never falls back to the host. The container (`tools.terminal.dockerImage`, default `node:22-slim`, pulled once on first use) mounts only the caller's per-user workspace read-write at `/workspace`, runs as a non-root user with `--cap-drop ALL`, `no-new-privileges`, 1 GB memory, 1 CPU and 512 processes, and keeps Docker's default bridge network so package installs work. `local` runs on the host as the Mercury OS user. Dangerous command patterns — `rm -rf /`, disk formatting, fork bombs, `curl | sh`, `sudo`, credential access — **always** require approval, regardless of mode or backend.
- **`execute_code`** runs a script that can call tools back over JSON-RPC, under `tools.executeCode.timeoutMs` (30 s) and `maxToolCalls` (50) limits, with a scrubbed environment. `tools.executeCode.backend`: `auto` (default; Docker with the terminal on `auto` and a reachable daemon, refused without one), `docker` (no network, read-only root and code mount, user `nobody`, `pythonImage`/`nodeImage`) or `host` (child process, not a sandbox).
- **Choosing and checking.** `mercury setup --execution isolated|host` writes both keys explicitly (`isolated` = `auto`/`auto`, `host` = `local`/`host`). `mercury doctor` prints *Execution* lines with the effective backend of each tool, whether Docker is reachable, and a ⚠ warning when commands run on the host. To run on the host on purpose, use `mercury setup --execution host` or `mercury config set tools.terminal.backend local` plus `mercury config set tools.executeCode.backend host`.
- **`browser_*`** uses Playwright when installed, otherwise a fetch-based fallback (`tools.browser.backend` = `auto`|…; `cdpUrl` attaches to a remote Chrome).
- **`web_*`** go through `safeFetch` (SSRF guard + size cap). Search provider is `tools.web.searchProvider`: `duckduckgo` (default, **no key needed**), `searxng` (needs `searxngUrl`), or `brave` (needs `BRAVE_API_KEY`).
- **`image_generate`** uses `tools.image.provider` (`openai` default, or any OpenAI-compatible image provider/model).
- **`generate_image`** calls OpenAI `gpt-image-1` directly and attaches the PNG to the reply. Its key resolves through Mercury's secret mechanism — secret name `openai_api_key` (default `env` backend, so `OPENAI_API_KEY` in `~/.mercury/.env` works) with a fallback to the `OPENAI_API_KEY` environment variable; a missing key fails with a clear error instead of placeholder output.
- **In a project folder** (§3.9) commands, checks and git run in the container of that folder instead (`tools.projectFolders`).
- **`file_*`** are confined by the **path jail** (`tools.jail`) — the agent cannot read or write outside the allowed roots.

> **🛠 For admins — no mock answers.** Mercury uses mocks only in its tests. An unconfigured
> provider **fails explicitly** (e.g. `image_generate`
> throws `OPENAI_API_KEY is not set`) instead of returning placeholder output. Configure a real
> backend for any of these tools you intend to use.
>
> **Status.** The Docker terminal and `execute_code` backends are exercised against a real Docker
> daemon by the test suite (skipped when no daemon is available). DuckDuckGo search, `web_fetch`,
> `web_read` and `rss_read` run on the live deployment. The SSH terminal backend, the Playwright
> browser backend, SearXNG and Brave search, and real image generation were **not** exercised against
> live services. See [`../STATUS.md`](../STATUS.md).

## 4.5 Polyglot tools: a tool can be written in any language

You are not limited to the built-ins or to TypeScript. **Any executable with a `tool.json` manifest becomes a tool**: Mercury writes the JSON arguments to the program's stdin and reads the result from its stdout (a non-zero exit is reported as an error). Mercury discovers them from `tools/`, `$MERCURY_HOME/tools/<name>/`, and any directory in `tools.polyglotDirs`. Bundled examples cover Python (`word_count_py`), JavaScript (`slugify_js`) and Go (`hash_go`). Writing your own is a five-minute job covered in [Part 10](#102-a-tool-in-any-language-the-polyglot-contract).

---

# Part 5 — Memory & learning (the fifth movement: an agent that remembers and improves)

A tool-wielding agent that forgets everything between runs is a goldfish with a chainsaw. This part is where Mercury stops being stateless. Two threads run through it: **memory** (what Mercury knows) and **learning** (how it gets better) — and the two meet in *reflection* and *memory lessons*, the features users most often ask about.

## 5.1 The six kinds of memory

Mercury does not have "a memory" — it has six, each with a different job, all scoped **per user**:

| # | Kind | What it holds | Where it lives |
|---|---|---|---|
| 1 | **Working** | the current run's short-term context | in-memory, compacted with `/compress` |
| 2 | **Episodic** | every past session, full-text searchable | SQLite + FTS5 |
| 3 | **Semantic** | discrete facts (remember / recall / forget) | FTS5 + a vector index |
| 4 | **Curated** | `MEMORY.md` (facts to always know) + `USER.md` (what it learned about you) | files, size-bounded |
| 5 | **Procedural** | skills — reusable know-how | `SKILL.md` files ([§5.4](#54-skills-reusable-know-how)) |
| 6 | **User model + blackboard** | inferred traits (with confidence) + a shared workflow scratchpad | DB |

## 5.2 Curated memory: the two files you can edit by hand

The two most important memory files are plain Markdown you can read and edit:

- **`MEMORY.md`** — facts the agent should *always* know (your timezone, your stack, your preferences). Bounded by `memory.memoryCharLimit` (**2200** chars).
- **`USER.md`** — what Mercury has inferred about *you*. Bounded by `memory.userCharLimit` (**1375** chars).

Edit them three ways: the `/memory` command in chat, the web **Memory** panel, or `PUT /api/memory/curated/:which`. The character limits are deliberate — curated memory is injected into every prompt, so it is kept small and high-signal.

## 5.3 Semantic facts: remember, recall, forget

Beyond the curated files, Mercury stores discrete **facts** and retrieves them by meaning:

```text
"Remember that our staging database is db-stage.internal"   → stored
"What's our staging database?"                              → recalled
"Forget the staging database detail"                        → removed
```

Under the hood these use the `memory_store` / `memory_recall` / `memory_forget` tools, backed by FTS5 plus a vector index. The embeddings provider is `memory.embeddings.provider`: **`hash`** (default — deterministic, zero-config, no API key), or **`openai`** / **`ollama`** for real semantic embeddings. Browse and search everything with `/memory [query]` or the Memory panel.

## 5.4 Skills: reusable know-how

A **skill** is a reusable procedure in the open **agentskills.io `SKILL.md`** format — a Markdown file with frontmatter (`name`, `description`, and optional `license`, `compatibility`, `allowed-tools`, `metadata`). Only the *index* (name + description) sits in the prompt; the agent loads the full body on demand (`skill_view`), so you can have many skills without bloating context.

```bash
mercury skills list                       # installed skills
mercury skills view <name>                # read one
mercury skills install <path|git-url>     # install from a folder or a git repo
```

Invoke a skill in chat with `/<skill-name>`. Authoring your own skill is covered in [Part 10](#106-authoring-skills--workflows).

## 5.5 Reflection & memory lessons: how Mercury gets better

This is the feature behind the questions *"what are reflections?"* and *"what are memory lessons?"* — they are the same system seen from two angles.

**After a run completes, Mercury can reflect on it.** The decision engine (Jev, or your LLM, or a heuristic) scores the outcome and does up to three things:

| Reflection output | What it is | Config |
|---|---|---|
| **A score** | an answer-quality judgment of the run (threshold `decision.thresholds.answerQuality` = 0.5) | `reflection.enabled` (default `true`) |
| **Lessons** ("memory lessons") | short, durable takeaways distilled from what went right or wrong — stored and surfaced in later runs so the same mistake isn't repeated | `reflection.lessons` (default `true`) |
| **User-model update** | refinements to the inferred traits in your user model | `reflection.userModel` (default `true`) |

On top of that, when a run used at least `skills.minToolCallsForSkill` (**4**) tool calls and `skills.autoCreate` is on, reflection can **turn the successful sequence into a new skill** — Mercury literally writes its own procedural memory — and refine existing skills with success statistics.

**So "memory lessons" = the lessons produced by reflection.** You influence them directly with `/feedback good|bad` after a run (an explicit signal that feeds reflection), and you review them in the web **Reflections** panel or via `GET /api/reflections`. Turn the whole subsystem off with `reflection.enabled: false`, or any individual part with the keys above.

> **The payoff of the red thread.** Reflection is why Parts 3–5 are ordered the way they are: a run
> (Part 3) uses tools (Part 4), and its outcome becomes memory and lessons (Part 5) that make the
> *next* run better. That loop is what makes Mercury a colleague rather than a command line.

## 5.6 Learning from runs (hints, auto-tuned routing, failure playbooks)

Reflection (5.5) distils *lessons*; **learning** goes a step further and lets Mercury improve its own
*behaviour* from the history of completed runs. It is driven entirely by the real `runs` table, with no
external state, and it is **on by default** (`learning.enabled: true`): it only analyses finished runs, without
a model call and without network traffic. Every part degrades gracefully when there isn't enough data.

It does four things. The first three have a switch of their own; the tool errors belong to `learning.hints`:

| Capability | What it does | Config sub-key |
|---|---|---|
| **Experience hints** | At the start of a run, finds the most similar *past successful* run and injects a short hint into the agent's context. No similar run → no hint. | `learning.hints` |
| **Auto-tuned routing** | Records success rate per (difficulty bucket, model) and feeds it back to the model router, which prefers a learned model only once there are enough samples above a minimum success rate — otherwise it falls back to economics. A learning-adjusted route is flagged `adjustedByLearning`. | `learning.routing` |
| **Failure playbooks** | Recurring error signatures and the remediation that later worked are persisted, so a known pitfall is surfaced on the next matching task. | `learning.playbooks` |
| **Tool errors** | Counts failed calls per tool and cause and records what helped, for example "`write_file` failed with *file not read*: call `read_file` first". The four most frequent ones go into the prompt. | `learning.hints` |

A run that was rated poorly does not count as a success, neither for the hints nor for the routing. A lesson
from reflection (5.5) is kept only if it names a tool, an error or a source, and only once.

Inspect what it has learned from the CLI:

```bash
mercury learn stats [bucket]     # observed routing success rates per (bucket, model); add --json
mercury learn hints "<task>"     # preview the hint that would be injected for a task
mercury learn playbooks          # recorded failure playbooks and their remediations
```

Admins get the same view in the web **Learning** panel (status, recurring tool errors, the auto-tuned
routing table and the failure playbooks), and over the API at `GET /api/learning[/stats|/playbooks|/hint]` (scope
`audit.read`). The full config block, with its defaults:

```yaml
learning:
  enabled: true             # master switch, on by default
  hints:    { enabled: true, maxExamples: 1, minSimilarity: 0.15, lookback: 50 }
  routing:  { enabled: true, minSamples: 5, minSuccessRate: 0.5 }
  playbooks:{ enabled: true, minOccurrences: 2, minSimilarity: 0.2 }
```

Set `learning.enabled: false` to switch the whole subsystem off; the sub-switches turn off a single part. See [docs/help/learning.md](help/learning.md).

## 5.7 Self-distilling skills

Where learning (5.6) tunes *behaviour*, **self-distilling skills** turn a winning run into a reusable,
parameterized **skill** you can review, approve and let Mercury reuse automatically. When a run succeeds
— or you mark it `/feedback good` (👍) — the model writes a procedure from the calls of that run: when to use
it and when not, what to take from the request (with an example), the steps with their arguments and the
reason for each, what to avoid and how to check the result. It is **on by default**
(`skills.distill.enabled: true`) and costs one model call per eligible run. A candidate changes nothing until
an admin approves it.

Mercury checks the text against the run. A skill with a tool or an argument that was not used is rejected, and
values that belong to the one request become inputs such as `{path}`. Skills that only list tool names are
rewritten from their runs, a few at a time, or retired if nothing useful can be said about them.

Candidates are not trusted blindly — they go through **governance**:

| Stage | What happens |
|---|---|
| **Distil** | On run success or a 👍, a run with at least `minToolCalls` (**2**) tool calls is examined and, if it is worth repeating, becomes a candidate (near-duplicates of an existing skill version it instead, by `dedupMinSimilarity`). |
| **Review & approve** | A candidate stays `pending` until an admin approves it (unless `autoApprove: true`). Each approval is a new **version**. |
| **Reuse** | For a new task, an approved skill above `matchMinSimilarity` surfaces to the planner as a **"proven skill"** hint, so Mercury executes a path that already worked. |
| **Promote / retire** | Approved skills are auto-retired once they have ≥ `minRunsBeforeRetire` (**5**) uses but fall below `retireBelowSuccessRate` (**0.5**) observed success. `maxSkills` (**500**) caps storage. |

Admins manage them in the web **Distilled Skills** panel and over the API at
`GET /api/distilled-skills`, `POST /api/distilled-skills/:id/approve` and
`POST /api/distilled-skills/:id/retire`. **Show the procedure** opens the full text. They are stored in the `distilled_skills` table (migrations #7 and #20).
The config block:

```yaml
skills:
  distill:
    enabled: true             # master switch — on by default
    autoApprove: false        # approve candidates without review
    minToolCalls: 2           # min tool calls in a winning run to distil
    matchMinSimilarity: 0.3   # reuse an approved skill above this similarity
    dedupMinSimilarity: 0.6   # treat a trace as an existing skill above this
    minRunsBeforeRetire: 5    # uses before auto-retire is eligible
    retireBelowSuccessRate: 0.5
    maxSkills: 500
```

See [docs/help/skills.md](help/skills.md).

## 5.8 Run replay & time-travel debugging

Every run's bus events are captured into a per-run **trace** (migration #8 `run_traces`), so you can
replay a run deterministically, inspect what the agent "knew" at any step, and fork a corrected run.
It is **on by default** (`replay.enabled: true`).

- **List & scrub.** Browse traced runs, then step through the timeline event by event.
- **Inspect state.** At any step, Mercury reconstructs the state the agent had at that point.
- **Edit & re-run from here.** Change an input at step *N* and *"re-run from here"*: Mercury **forks a new
  linked run** (`parent_run_id` + `from_step`) that reuses the unchanged upstream prefix and recomputes
  everything downstream. **Governance and approvals still apply** to the recomputed portion.

Admins use the web **Run Replay** panel; programmatically it is exposed as the `mercury.traces` facade
(`getTrace`, `getStateAt`, `listTraces`, `replayFrom`) and over the API:

```
GET  /api/runs/:id/timetravel         # the run's trace timeline
GET  /api/runs/:id/state?step=N       # reconstructed state at step N
GET  /api/traces                      # list traced runs
POST /api/runs/:id/replay {fromStep, edits}   # fork a corrected run from a step
```

Configure under `replay` (defaults shown):

```yaml
replay:
  enabled: true           # capture per-run bus-event traces
  retainTraces: 1000      # max traces retained (oldest pruned)
  persistDeltas: false    # also persist per-step state deltas
```

See [docs/help/replay.md](help/replay.md).

## 5.9 Evaluation-driven self-improvement

Mercury can hold itself to a measurable bar and improve against it — **safely**. The harness is **on by
default** (it only reads and scores); the auto-tuner that mutates config is **off by default**.

1. **Promote** a real (or 👍-rated) run into a labeled **eval case** — the input plus the expected
   tools, output substrings and a cost ceiling — and group cases into a **suite**.
2. **Score** a suite deterministically: each case runs through an ephemeral agent run and is scored on
   pass/fail, cost, intervention and output-similarity; the suite gets a single weighted **0..1 score**
   that is persisted and trendable.
3. **Tune under governance**: a tuner proposes changes (model routing, pattern, temperature, skill
   promote/retire, prompt), tests each against the suite, and keeps **only** changes that improve the
   score by at least `minImprovement` **without** blowing the per-task budget ceiling or touching
   governance-protected config (`security.*`, `governance.*`, `approvals.*`, `policies.*`). Nothing
   auto-applies unless you set **both** `autotune.enabled` and `autotune.autoApply`.
4. **Reverse** any applied tune — every one is versioned and reversible.

```yaml
evals:
  enabled: true           # harness on (safe: read/score only)
  retainScores: 500
  costCeiling: 0.05        # worst-acceptable cost-per-task; also gates tuning
  autotune:
    enabled: false         # auto-tuner off by default (it mutates config)
    minImprovement: 0.02
    autoApply: false
```

Facade `mercury.evals`, REST `GET/POST /api/evals/*` (auth-gated), web **Evaluations & Auto-tune**
panel. See [docs/help/evals.md](help/evals.md).

## 5.10 External memory providers

Mercury can mirror its facts to **one** external memory service and merge that service's results into
its own recall. Three providers ship as bundled plugins: **Mem0**, **Hindsight** and **Supermemory**.
Mercury's own memory stays the source of truth, and nothing leaves the host until an admin selects a
provider. Holographic is not included.

What a provider gets: every remembered fact, after redaction (secrets always, PII while
`memory.external.redactPii` is on, the default). With `memory.external.syncTurns: true` (off by default) it
also gets each chat turn. What Mercury gets back: provider hits in `mercury memory recall` and, with
`memory.external.prefetch` (on by default), a few relevant memories before each reply. Forgetting a local
fact also deletes the provider copy; if the provider is down, the delete stays pending and is retried.

### Which provider to choose

| Provider | Runs | Extra tool | Good for |
|---|---|---|---|
| Mem0 | Docker server or Mem0 Platform | none | plain facts, word for word if wanted |
| Hindsight | Docker image or Hindsight Cloud | `hindsight_reflect` (yellow) | questions answered over all memories |
| Supermemory | local server or cloud | `supermemory_profile` (green) | a user profile built from memories |

### Set one up, step by step

1. **Run the provider.** Start its server (Docker for Mem0 and Hindsight, `npx supermemory local` for
   Supermemory) or create a cloud key. Each help topic has a tested self-hosted setup with OpenRouter.
2. **Install the plugin:** `mercury plugins install memory-mem0` (or `memory-hindsight`,
   `memory-supermemory`). This only copies files into `~/.mercury/plugins`.
3. **Set its variables** in `~/.mercury/.env` (`MEM0_*`, `HINDSIGHT_*` or `SUPERMEMORY_*`; tables in the
   help topics). Keys stay in the environment and never go into `config.yaml` or logs.
4. **Allow and wait** in `config.yaml`:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true   # only for a server on localhost or the LAN
       timeoutMs: 30000             # Mem0; use 60000 for Hindsight and Supermemory
       syncTurns: false             # true also sends each chat turn
   ```

   For a cloud service, leave `allowPrivateNetworks` off and consider `allowedHosts` with its API host.
5. **Select it and restart:** `mercury memory provider use <name>`, then restart Mercury (as a service:
   `sudo systemctl restart mercury`).
6. **Check it:** `mercury memory provider status` should show `ACTIVE` and `Health: OK (... ms)`. The web
   **Memory** panel shows the same in its *External memory provider* card (button **Check health**), and
   `GET /api/memory/provider` returns it as JSON.
7. **Try it:** `mercury memory remember "My favourite city for conferences is Lisbon"`, then
   `mercury memory recall "Which city do I like for conferences?"` (local fact plus provider hits), then
   `mercury memory forget <fact id>`.
8. **Turn it off** with `mercury memory provider off` and a restart. Nothing is sent after that; data
   already sent stays at the provider until you delete it there.

Full details per provider: `mercury help memory`, `mercury help memory-mem0`,
`mercury help memory-hindsight`, `mercury help memory-supermemory` (also in German).

### Live test results (2026-12-19)

All three passed a live test with self-hosted servers and OpenRouter (`openai/gpt-4o-mini`). The cloud
variants (Mem0 Platform, Hindsight Cloud, Supermemory cloud) are not live-tested yet.

| Feature | Mem0 | Hindsight | Supermemory |
|---|---|---|---|
| Remember, recall, forget by id | pass | pass | pass |
| Turn sync | pass | pass | pass (delayed) |
| Prefetch | pass | pass | pass |
| Provider tool | none | pass (needs green) | pass |
| Forget by text | pass | pass | **fail** |

Things to know from the test:

- **Supermemory forget by text fails** on server 0.0.9 with an OpenAI-compatible LLM: the server answers
  HTTP 500, the matching memories stay, and Mercury logs only a warning (the `errors` counter stays 0).
  Forget Supermemory facts by id, and remove leftovers in the Supermemory console.
- **Supermemory is slow to extract:** new memories and the profile appeared about 16 minutes after a turn
  (batched extraction). The raw turn was searchable within 20 seconds.
- **`hindsight_reflect` starts yellow.** In `mercury chat` on the command line nobody can approve, so the
  call is denied. Use the web UI, or `mercury tools state hindsight_reflect green`.
- **`forget "<text>"` reports local facts only:** `{"removed": 0}` can still mean that provider copies
  were deleted or invalidated.
- **Side effects:** Mercury's automatic lesson facts are mirrored too, and with turn sync on, recall can
  return provider hits from earlier turns.

See [STATUS.md](../STATUS.md) for the full live-test record and
[docs/help/memory.md](help/memory.md) for every `memory.external.*` setting.

---

# Part 6 — Autonomy: scheduler & workflows (the sixth movement: work that runs itself)

Everything so far happens because *you* sent a message. This movement cuts that cord in two ways: the **scheduler** makes Mercury act on its own clock, and **workflows** make several agents collaborate on one job.

## 6.1 The scheduler: tasks that run on their own

Schedule an agent (or a workflow) using natural language, cron, intervals, or a one-shot time:

```bash
mercury schedule list
mercury schedule add  --when "every day at 9am" "Summarise overnight news and email me"
mercury schedule edit <id> --when "every 3 hours" --name "News" --task "..."  # change time/name/task
mercury schedule pause  <id>
mercury schedule resume <id>
mercury schedule run    <id>          # run it now, once
mercury schedule delete <id>
```

Scheduled tasks can run a single agent or a whole workflow, carry attached skills, and **deliver their results to a gateway target** (Part 7) — e.g. post the morning summary to your Telegram. The scheduler ticks every `scheduler.tickMs` (**30 s**), retries a failed run up to `scheduler.maxRetries` (**2**), and keeps per-schedule history. Manage everything in the web **Scheduler** panel (each row has **Edit**, **Run now**, **History**, pause and delete — the Edit form's **Task** field is a multi-line textarea for longer prompts), or over HTTP with `/api/schedules` (`PATCH /api/schedules/:id` edits one).

> **👤 For users — a "scheduled agent" is just this.** When the request mentions "scheduled agents",
> it means a saved task here: a prompt + a time + optional delivery target. No code required.

## 6.2 Workflows: many agents, one job

A **workflow** coordinates multiple agents. You choose a **template** that describes how they relate:

| Template | Shape |
|---|---|
| `single` | one agent (the trivial case) |
| `pipeline` | agent A's output feeds agent B feeds C … |
| `round-robin` | agents take turns |
| `coordinator-worker` | a lead delegates subtasks to workers |
| `tree` | hierarchical delegation |
| `map-reduce` | fan out over items, then combine |
| `router` | pick the right agent for the input |
| `blackboard` | agents collaborate through a shared scratchpad |
| `debate` | agents argue opposing sides toward a conclusion |
| `planner-executor` | a planner decomposes the goal into several steps; an executor runs them in order, re-planning on failure, then synthesises the result |
| `auto` | let the decision engine pick the template for you |

A workflow **spec** (YAML or JSON) names the template and lists its agents — each with a role, model, toolsets and reasoning pattern — plus optional budgets:

```yaml
name: research-debate
description: Two researchers debate, a judge concludes
type: debate
agents:
  - role: optimist
    model: chatllm/gpt-5.1
    pattern: cot
  - role: skeptic
    model: anthropic/claude-sonnet-4.5
    pattern: critic
options: { rounds: 3 }
budget: { maxCost: 0.50 }
```

Run and manage them:

```bash
mercury workflow list
mercury workflow run debate "Remote work is better than office work"
mercury workflow run research-debate "Should we migrate to Rust?"
```

Workflows are also launchable from the web **Workflows** panel, or by the agent itself through the `run_workflow` tool (and the same tool over MCP). Authoring workflow specs in depth is in [Part 10](#106-authoring-skills--workflows).

### The `planner-executor` template — for work that was ending too soon

Some goals need several substantial steps, and a single-shot run tends to stop after the first. The
`planner-executor` template fixes that: a **planner** makes one structured call to break the goal into
an ordered list of steps (between `minSteps` and `maxSteps`, aiming for `targetSteps`); an **executor**
agent then runs each step in turn, fed the accumulated results of the previous steps, so each step
builds on the last; if a step fails and `replanOnFailure` is on, it re-plans the remaining work once and
continues (bounded by the hard `maxSteps` cap and the workflow budget — no runaway); finally a
`synthesizer` agent (or a built-in final call) merges all step outputs into one answer. Planning
degrades gracefully — if the model returns no usable plan, deterministic generic steps keep the workflow
at the configured depth.

It is **off by default**. Turn it on and tune the step budget globally, or override per workflow via
`options`:

```yaml
workflows:
  planner:
    enabled: false          # OFF by default
    minSteps: 3             # minimum steps a planned workflow must attempt
    targetSteps: 5          # what the planner aims for
    maxSteps: 12            # hard cap (runaway guard; also bounded by the workflow budget)
    replanOnFailure: true   # re-plan the remaining steps when a step fails instead of stopping
```

```yaml
# per-workflow override
name: deep-research
type: planner-executor
agents:
  - { role: executor, model: chatllm/gpt-5.1, pattern: react }
  - { role: synthesizer, model: chatllm/gpt-5.1 }
options: { minSteps: 4, targetSteps: 7, maxSteps: 12, replanOnFailure: true }
```

---

# Part 7 — Connecting to the world: integrations & MCP (the seventh movement: reaching beyond the box)

So far Mercury lives behind a terminal and a web page. This movement gives it reach: the **gateway** lets people talk to it from the chat apps they already use (Telegram, Slack, WhatsApp, email, …), and **MCP** lets it borrow tools from — and lend tools to — other AI systems.

## 7.1 The gateway: Mercury on your chat platforms

The gateway is a single controller that runs **adapters**, one per platform. It is **off by default** — turn it on with `gateway.enabled: true`, configure the adapters you want under `gateway.adapters.<name>`, then manage who's allowed in:

```bash
mercury gateway status           # adapters + pending pairings
mercury gateway start            # start adapters (or just run `mercury serve` with gateway.enabled)
mercury gateway pending          # list pairing codes awaiting approval
mercury gateway pair <CODE>      # approve a pairing code → links that chat identity to a user
```

Two safety ideas are built in and worth understanding before you expose Mercury to the public:

- **Pairing.** An unknown chat user gets a **pairing code** and *nothing reaches the agent* until an admin approves it (`gateway.pairing`, default `true`). Once paired, their messages run with that Mercury user's permissions ([Part 8](#82-permissions--approvals-the-leash)) — so a Telegram stranger can't act as your admin.
- **Triage.** With `gateway.triage: true`, low-confidence inbound messages are routed to a human-review queue instead of straight to the agent.
- **Continuity.** `gateway.continuity` is `per-user` (default — one memory across all a person's platforms) or `per-chat` (each chat is its own thread).

Slash commands (Part 3) work from chat platforms too, so a paired user can type `/model` or `/usage` from Telegram.

## 7.2 The 20 built-in adapters and how to configure them

Every adapter is configured under `gateway.adapters.<name>`. Most secrets can be given inline **or** via the environment variable shown. Here are the 20 built-in adapters — 19 chat/messaging channels plus one read-only `calendar` source — and their key settings (taken straight from the adapter source):

| Adapter | Inbound mechanism | Key config (env var) |
|---|---|---|
| **telegram** | long polling (no public URL needed) | `token` (`TELEGRAM_BOT_TOKEN`), `apiBase` |
| **slack** | Events API webhook; app from [slack-app-manifest.yaml](slack-app-manifest.yaml) | `token` (`SLACK_BOT_TOKEN`), `signingSecret` (`SLACK_SIGNING_SECRET`) |
| **discord** | HTTP interactions webhook (Ed25519-verified), slash command `/ask`; the answer replaces the deferred response | `token` (`DISCORD_BOT_TOKEN`), `publicKey` (`DISCORD_PUBLIC_KEY`) |
| **whatsapp** | Meta Cloud API webhook | `token` (`WHATSAPP_TOKEN`), `phoneNumberId`, `verifyToken`, `appSecret` |
| **facebook** | Messenger webhook (Meta, HMAC-verified) | `pageId` (`FACEBOOK_PAGE_ID`), `token` (`FACEBOOK_PAGE_TOKEN`), `verifyToken` (`FACEBOOK_VERIFY_TOKEN`), `appSecret` (`FACEBOOK_APP_SECRET`) |
| **x** | Account Activity API webhook (CRC + HMAC-verified) | `consumerSecret` (`X_CONSUMER_SECRET`), `token` (`X_BEARER_TOKEN`), `botUserId` (`X_BOT_USER_ID`) |
| **linkedin** | **outbound only** (posts UGC; no inbound webhook) | `token` (`LINKEDIN_TOKEN`), `authorUrn` (`LINKEDIN_AUTHOR_URN`) |
| **signal** | polls a signal-cli REST server | `url` (`SIGNAL_API_URL`), `number` (`SIGNAL_NUMBER`) |
| **sms** | Twilio messaging webhook | `accountSid` (`TWILIO_ACCOUNT_SID`), `authToken` (`TWILIO_AUTH_TOKEN`), `from`, `webhookUrl` |
| **email** | IMAP polling, replies via SMTP | see [§7.3](#73-the-email-adapter-in-detail) |
| **matrix**, **mattermost**, **teams**, **irc** | platform-native | under `gateway.adapters.<name>` |
| **rss** | polls feeds | `gateway.adapters.rss` |
| **homeassistant** | Home Assistant events | `gateway.adapters.homeassistant` |
| **webchat** | the built-in web Chat panel | — |
| **cli** | the terminal REPL | — |
| **webhook** | a **generic** inbound HTTP endpoint (`/webhooks/<name>`) | `gateway.adapters.webhook` |
| **calendar** | **read-only**, file-backed — reads events from a JSON file (a bare array or `{ "events": [...] }`); `send()` is a no-op | `file` (`MERCURY_CALENDAR_FILE`) |

Webhook-based adapters (Slack, Discord, WhatsApp, Facebook, X, SMS, the generic `webhook`) need their `/webhooks/<name>` endpoint reachable from the internet — set `server.publicUrl` so Mercury can build the correct public URLs. Telegram and the polling adapters (Signal, email, RSS) need **no** inbound route. LinkedIn is **outbound only** and also needs no inbound route. The `calendar` adapter is neither inbound nor outbound chat: it wraps the same file-backed calendar provider that the proactive *calendar day-ahead* skill and the morning briefing's meeting prep use, and exposes event listing and meeting prep; with no file configured its status reads `no calendar file configured`. The companion daemon itself reads the file named in `proactive.calendar.file` (empty → `<dataDir>/calendar.json`) — see [§11.5](#115-proactive-but-not-annoying--event-triggers-interrupt-vs-defer--digests).

> **👤 For users — the easiest integration.** Telegram, set up in the web UI. Create a bot with
> BotFather, open **Integrations**, paste the token into the **Telegram** card and press **Save and switch on**. Write
> your bot a message; the pairing code appears in the card, and **Link to me** links your account. No terminal, no
> restart, no public URL. The card tests the token, says why a bot is not connected, and switches it off, on or
> removes it. In a terminal: set `TELEGRAM_BOT_TOKEN` in `~/.mercury/.env`, enable `gateway` and
> `gateway.adapters.telegram`, restart, then `mercury gateway pair <CODE>` once. See `/help gateway`.

Discord and Slack have step-by-step guides in `/help gateway`. Both check their account when Mercury starts: a wrong token or key stops the adapter with the reason, and Discord's `/ask` is registered if it is missing. A platform that refuses a message is reported with its reason in **Integrations** instead of being ignored.

## 7.3 The email adapter in detail

The email adapter polls an IMAP inbox for unseen mail and replies over SMTP, keeping the subject thread. The sender's address becomes the user/chat id. Config under `gateway.adapters.email`:

| Field | Default / env | Meaning |
|---|---|---|
| `imapHost` | — | IMAP server (omit for **send-only**) |
| `imapPort` | `993` | IMAP port |
| `imapSecure` | `true` | TLS for IMAP |
| `smtpHost` | — | SMTP server |
| `smtpPort` | `587` | SMTP port |
| `smtpSecure` | `false` | TLS for SMTP |
| `user` | `EMAIL_USER` | mailbox username |
| `pass` | `EMAIL_PASSWORD` | mailbox password / app password |
| `from` | — | the From address on replies |
| `intervalMs` | — | poll interval |

If you omit `imapHost`, the adapter runs **send-only** (great for the scheduler delivering reports by email without accepting inbound commands).

## 7.4 Facebook, X/Twitter and LinkedIn — the social adapters

Mercury ships **native** adapters for Facebook Messenger, X (Twitter) and LinkedIn. Two of them are bidirectional and one is outbound-only — know which before you wire them up. (Note: *xAI / Grok* appears in [Part 2](#part-2--give-it-a-brain-llm-providers--models) as an **LLM provider** — that is the language model, not the X social network. Don't confuse the two.)

**Facebook Messenger (`facebook`) — bidirectional.** Inbound via the Meta Messenger webhook, outbound via the Graph Send API. Create a Facebook App + Page, subscribe the Page to the `messages` webhook event, and configure:

```jsonc
"gateway": { "adapters": { "facebook": {
  "enabled": true,
  "pageId": "<PAGE_ID>",          // or FACEBOOK_PAGE_ID
  "token": "<PAGE_ACCESS_TOKEN>", // or FACEBOOK_PAGE_TOKEN
  "verifyToken": "<ANY_STRING>",  // or FACEBOOK_VERIFY_TOKEN — must match the value you enter in the Meta webhook setup
  "appSecret": "<APP_SECRET>"     // or FACEBOOK_APP_SECRET — used to HMAC-verify every POST (x-hub-signature-256)
}}}
```

Set your Meta webhook callback URL to `{server.publicUrl}/webhooks/facebook` and the Verify Token to the same `verifyToken`. Mercury answers Meta's GET verification handshake automatically.

**X / Twitter (`x`) — bidirectional DMs.** Inbound via the Account Activity API, outbound via API v2 Direct Messages. Requires a project with Account Activity access. Configure:

```jsonc
"gateway": { "adapters": { "x": {
  "enabled": true,
  "consumerSecret": "<CONSUMER_SECRET>", // or X_CONSUMER_SECRET — verifies CRC challenges + signs the webhook
  "token": "<BEARER_TOKEN>",             // or X_BEARER_TOKEN — used for outbound DM sends
  "botUserId": "<YOUR_BOT_USER_ID>"      // or X_BOT_USER_ID — so the adapter ignores its own messages
}}}
```

Register `{server.publicUrl}/webhooks/x` as the Account Activity webhook. Mercury answers the X CRC (challenge-response check) GET automatically and verifies every POST with `x-twitter-webhooks-signature`.

**LinkedIn (`linkedin`) — outbound only.** LinkedIn offers **no general inbound messaging webhook** for standard apps, so this adapter can **post** (UGC shares) but cannot receive. Use it for the scheduler or workflows that publish to a LinkedIn profile/organization. Configure:

```jsonc
"gateway": { "adapters": { "linkedin": {
  "enabled": true,
  "token": "<ACCESS_TOKEN>",                      // or LINKEDIN_TOKEN — OAuth token with w_member_social
  "authorUrn": "urn:li:person:XXXX"               // or LINKEDIN_AUTHOR_URN — or urn:li:organization:XXXX
}}}
```

Posting a message to the `linkedin` adapter publishes it as a `PUBLIC` share via `POST /ugcPosts`. Because there is no inbound path, LinkedIn needs no public URL and will never pair a user or deliver a reply back into Mercury.

If you need another service that isn't built in, the two general routes still apply: the generic `webhook` adapter as a bridge, or a custom adapter via a plugin (the same `Adapter` interface these built-ins use — see [Part 10](#105-custom-gateway-adapters)).

## 7.5 MCP client — borrowing tools from other servers

Mercury is **both** an MCP client and an MCP server. As a **client**, you connect it to external MCP tool servers (a filesystem server, a GitHub server, a database server, hundreds of community ones), and **every tool that server offers becomes a tool your agent can call**, named `mcp_<server>_<tool>` and grouped into the toolset `mcp:<server>`.

Three transports are supported — use whichever the server documents:

| Transport | Use when the server… | Required fields |
|---|---|---|
| `stdio` | is a local program/command you run (the most common — e.g. an `npx` package) | `command`, optional `args`, `env` |
| `http` | is a remote Streamable-HTTP endpoint | `url`, optional `headers` |
| `sse` | is a remote Server-Sent-Events endpoint | `url`, optional `headers` |

**The simplest way to add servers — edit `~/.mercury/mcp.json`.** This file **hot-reloads**, so changes take effect with no restart. It maps server name → config:

```jsonc
{
  // A) Local stdio server via npx, scoped to one folder
  "fs": {
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/me/projects"],
    "trust": "untrusted"
  },

  // B) Local stdio server that needs a secret, passed via env
  "github": {
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-github"],
    "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "<YOUR_TOKEN>" }
  },

  // C) Remote Streamable-HTTP server behind an auth header
  "weather": {
    "transport": "http",
    "url": "https://mcp.example.com/mcp",
    "headers": { "Authorization": "Bearer <YOUR_TOKEN>" },
    "include": ["get_forecast", "get_alerts"],
    "trust": "untrusted"
  }
}
```

Per-server options:

| Field | Meaning |
|---|---|
| `transport` | `stdio`, `http`, or `sse` (**required**) |
| `command`, `args`, `env` | for `stdio`: the program, its args, and env vars (a good place for the server's API key) |
| `url`, `headers` | for `http`/`sse`: the endpoint and any auth headers |
| `include` / `exclude` | glob lists to allow/deny specific tool names (hide the dangerous ones) |
| `trust` | `untrusted` (default) or `trusted`. Untrusted output is **spotlighted** (treated as data, not instructions) to resist injection — leave it untrusted unless you fully control the server |
| `allowSampling` | `false` by default; if `true` the server may ask **your** LLM for completions |
| `enabled` | set `false` to keep a definition but turn it off |

Equivalent alternatives: `mercury config set mcp.servers.<name> '{…}'`, the web **Tools/MCP** panel, or `POST /api/mcp` (admin). Then confirm and use:

```bash
mercury mcp list          # each server: transport, connected?, discovered tools (and any error)
mercury tools list        # the server's tools now show as mcp_<server>_<tool>
mercury chat "Use the filesystem tools to list my projects folder"
```

**Curated presets — the shortcut for well-known servers.** Rather than hand-writing the config for a
popular reference server, Mercury ships ready-to-use **presets**. The core presets are `filesystem`,
`fetch`, `github`, `git` and `sqlite`; there are **14 optional integrations** (Google Calendar,
CalDAV, Slack, Playwright, Puppeteer, Brave Search, Tavily, Redis, PostgreSQL, Discord, Microsoft
Teams, Notion, Confluence, Obsidian). **Every preset is disabled by default.** Each has a safe default
policy (`trust: untrusted`, sampling off) and holds **no secrets** — anything sensitive is an
`${ENV_VAR}` placeholder you set in the environment first (`~/.mercury/.env`). Each preset records its
provenance (`official` / `official-archived` / `community`) and the npm package it invokes; every
package was verified with `npm view`.

```bash
mercury mcp status                 # connected servers + which configured servers are enabled
mercury mcp presets                # list presets with provenance, package, env vars and on/off state
export MCP_FS_ROOT=/home/me/projects
mercury mcp enable filesystem                 # resolve ${MCP_FS_ROOT}, write it into mcp.servers.filesystem (enabled)
mercury mcp enable github --name gh --connect # custom server name; connect immediately after saving
mercury mcp disable github                    # set enabled: false and disconnect (config retained)
```

`mercury mcp enable <preset>` substitutes the placeholders from your environment and writes the
resulting config under `mcp.servers.<name>` **with `enabled: true`** (the preset itself never stores the
secret value); if a required env var is still unset it warns you and leaves the placeholder in place.
`connectAll` only connects servers whose `enabled` is true. From there the server behaves exactly like
any server you defined by hand above. See [docs/help/mcp.md](help/mcp.md) and
[docs/help/integrations.md](help/integrations.md).

## 7.6 MCP server — lending Mercury's tools to others

Other MCP-aware apps (another Mercury, Claude Desktop, an IDE) can consume **Mercury's** tools, which appear to them as `mercury_<name>`. Two ways:

- **HTTP:** the streamable endpoint at **`/mcp`**. It requires a bearer token with the **`mcp`** scope (see [Part 8](#83-security-authentication-tokens--rbac)), and each tool additionally needs its own scope (e.g. `tools`). Configure with `mcp.server.enabled` and `mcp.server.path`.
- **stdio:** `mercury mcp serve` — ideal for desktop apps that launch a local command.

> **Status.** MCP was verified only with an in-memory client↔server roundtrip and an HTTP `/mcp`
> initialize handshake; connections to **real external MCP servers** have not been exercised against
> live services. The chat-platform adapters have likewise not been run against the live platforms.
> See [`../STATUS.md`](../STATUS.md).

## 7.7 Sharable Agent Bundles

Reach also means **taking your agent's setup with you**. A **bundle** ("Mercury pack") is a single
versioned, signed artifact that packages a subset of your configuration — `skills`, `workflows`,
`personality`, `policy` and `mcp` presets — so you can hand a ready-made agent to a teammate or a second
instance. **On by default** (`bundles.enabled`).

```bash
mercury bundle export --sections skills,workflows,personality --out team.mbundle
mercury bundle inspect team.mbundle          # manifest + sections + signature/compat, no install
mercury bundle install team.mbundle          # verify signature → check compat → idempotent governed apply
mercury bundle list                          # what's installed
```

- **Signed & verified** — each bundle carries an HMAC-SHA256 signature over its canonical content;
  install **rejects any tampered bundle** (when `requireSignature`) and checks version/compatibility
  before applying anything.
- **Idempotent** — re-installing the same bundle digest changes nothing.
- **Governed** — bundled `policy` and `mcp` sections are **queued for approval**, not applied silently,
  unless you opt in with `autoApprovePolicy` / `autoApproveMcp`. **Approve** in the panel applies them; approved MCP servers
  connect without a restart.
- **Sections replace** — an applied section replaces the whole matching config section of this instance, so export your own
  configuration first if you want to be able to go back.

Facade `mercury.bundles`, CLI `mercury bundle …`, REST `GET/POST /api/bundles/*` (auth-gated), web
**Agent Bundles** panel (export/download, choose a file to inspect it, install, approve). See
[docs/help/bundles.md](help/bundles.md).

## 7.8 Governed long-term memory & knowledge

The memory subsystem (Part 4) grows up into a **governed knowledge layer**: policy-governed,
PII-aware, retention-bounded, **namespaced** and **auditable**, plus a knowledge/RAG store that recalls
with **provenance**. All of it is **off/soft by default** and backward-compatible.

```bash
mercury memory remember "Ship the website on Nov 22" --ns releases
mercury memory recall "release date" --ns releases
mercury memory knowledge add "$(cat notes.md)" --title Notes
mercury memory knowledge add --file ./report.pdf --title "Q3 report"   # ingest a document file
mercury memory knowledge search "how do teams work"
mercury memory audit --decision redact
```

- **Namespaces** partition memory on top of the per-user scope; **retention** prunes by TTL and
  max-items-per-namespace (`memory.retention.*`).
- **PII** is detected and **redacted or blocked** (`memory.governance.pii.*`); set
  `memory.governance.enforcePolicy` to route reads/writes through the policy engine.
- **Audit** — every governed decision (allow / deny / redact) is recorded in the queryable
  `memory_audit` ledger as well as the global audit bus.
- **Knowledge/RAG** — documents are chunked, embedded and recalled with provenance via hybrid
  FTS+vector search; when `memory.knowledge.enabled`, knowledge grounds the agent's context. Memory is
  a shareable **bundle section** and evals can measure its lift. **Document files** (PDF, DOCX, XLSX,
  PPTX, Markdown, TXT, JSON, CSV, HTML) can be ingested directly — via `mercury memory knowledge add
  --file`, the `POST /api/memory/knowledge` upload (raw body or `{base64,filename}`), the Web UI file
  picker, or the `knowledge_ingest` agent tool — with text extraction (`pdftotext`/`unzip`), a size cap
  and a 100 000-char extraction cap (large PDFs are truncated).

Facade `mercury.memory` (new `namespaces`, `auditLog`, `addKnowledge`, `searchKnowledge`), CLI
`mercury memory ...`, REST `/api/memory/{namespaces,audit,knowledge}` (auth-gated), web **Memory &
Knowledge** panel. See [docs/help/memory.md](help/memory.md).

## 7.9 Multi-agent orchestration — teams

A **team** composes several role-specialised agents into one governed run, reusing the same spawner and
blackboard as workflows. **Off by default** (`teams.enabled`).

```bash
mercury team create researchers --members "lead:plan;writer:draft" --strategy coordinator
mercury team run researchers "Summarise the latest release" --budget 2
mercury team runs
```

- **Strategies** — `coordinator` (plan → parallel workers → synthesise), `pipeline` (sequential) or
  `debate` (all answer → synthesise/pick).
- **Governed** — runs check `teams.run` policy, honour an approval gate and a per-run **budget
  ceiling** (members skipped once hit); `teams.manage` (admin) governs create/delete.
- **Resilient** — one failing member becomes an `error` step (status `partial`) and never crashes the
  run; definitions and run records are persisted and auditable.

Facade `mercury.teams`, CLI `mercury team ...`, REST `GET/POST /api/teams/*` (auth-gated), web
**Teams** panel. See [docs/help/teams.md](help/teams.md).

---

# Part 8 — The leash: personalities, permissions, budgets & security (the eighth movement: trust, bounded)

Movements 1–7 gave Mercury a brain, hands, memory, autonomy and reach. That is exactly the point at which an honest handbook slows down and talks about **control**. This movement is how you make an autonomous agent *safe to let loose* — by shaping its character, bounding what it may do, capping what it may spend, and locking down who may command it. These four layers stack: a personality sets tone, a permission profile sets limits, a budget sets cost, and the security model sets identity.

## 8.1 Personalities: giving an agent a character

A **personality** is a Markdown file that overlays the system prompt — it changes how Mercury writes and behaves without touching code. Personalities live in `personalities/*.md` and `$MERCURY_HOME/personalities/` (one built-in: `default`).

- Switch at runtime with `/personality [name]`, or set a default with `agent.personality`.
- A personality is more than tone: it can carry its **own permission profile** (next section), so a "pirate" or "intern" personality can be denied shell access even for a user who normally has it.

## 8.2 Permissions & approvals (the leash)

There are two complementary controls here: **what tools an identity may use at all** (permission profiles) and **what still needs a human's nod in the moment** (approvals).

### Permission profiles — and the one rule that matters

Mercury has always had **per-user** policies (`UserPolicy`: `allowedTools`, `deniedTools`, `deniedToolsets`, `allowedModels`, `deniedModels`, `allowedWorkflows`, `maxToolRisk`). On top of that sit **per-agent / per-personality permission profiles**. The rule you must internalise:

> **A profile can only *further restrict*, never escalate.** The effective policy is the
> **most-restrictive combination** of the user's base policy and the personality's profile. A
> profile can shrink what a user may do; it can never grant something the user wasn't already
> allowed.

The merge is mechanical:

| Field | Combination | Meaning |
|---|---|---|
| `deniedTools`, `deniedToolsets`, `deniedModels` | **union** | denied by either ⇒ denied |
| `maxToolRisk` | **minimum** | the safer cap wins |
| `allowedTools`, `allowedModels`, `allowedWorkflows` | **intersection** | effective allow-list ⊆ both |

**Worked example.** User `alice` may use `[web_search, read_file, bash]` at `maxToolRisk: dangerous`. Personality `researcher` allows `[web_search, read_file, write_file]`, denies the `shell` toolset, and caps risk at `moderate`. When alice runs as `researcher` she gets: `allowedTools: [web_search, read_file]` (intersection — `write_file` was never hers, `bash` isn't the profile's), `shell` denied, and `maxToolRisk: moderate`. She **cannot** run `bash` even though she normally could. **Admins bypass these ABAC restrictions entirely.**

Profiles are **declarative — no source edits**. Drop them in `<dataDir>/permissions/*.yaml` (file name = profile name, or a `{name: policy}` map), or ship them in an add-in manifest. Relocate with `permissions.dir`. Inspect with:

```bash
mercury perms list                 # configured profile names
mercury perms show researcher      # the stored profile + a note on effective-policy merge
```

### Approvals — the human in the loop

Even an allowed tool can be made to wait. `tools.approvals.mode` decides:

| Mode | Behaviour |
|---|---|
| `manual` | **default** — every sensitive call waits for a human |
| `smart` | the decision engine auto-approves low-risk calls above its confidence threshold |
| `auto` | approve everything (only for fully trusted environments) |
| `deny` | block all sensitive calls |

Approve or deny from chat (`/approve <id>`, `/deny <id>`, `/approvals`), the web UI, or `/api/approvals`. **Keep approvals on `manual` whenever the agent can read untrusted content and act on it** — that is the single most important operational setting in this handbook.

### The tool traffic light — GREEN / YELLOW / RED

Every tool carries an admin-set approval light that sits on top of the mode above:

| Light | Meaning | Default for |
|---|---|---|
| **GREEN** | The agent may call the tool **without a prompt and without the smart gate** — the discretionary reasons (risk `dangerous`, per-argument `needsApproval`, untrusted context, a permission-mode `ask`, admin rules `ask`/`gate`, code-execution `ask`) are cleared. Exception: a call that a policy `approve` rule matches still asks a human. | every tool not listed below |
| **YELLOW** | **Every call asks a human**, whatever `tools.approvals.mode` says (`auto`/`smart` never fast-path it). An admin `deny` rule — or one of the earlier hard denies below — still blocks it. | — |
| **RED** | The tool can **never** be called — a hard deny before any approval routing (event `policy.denied`, rule `toolState:red`). | the `exec` toolset (`run_python`, `run_shell_script`, `run_application`) and `delete_file` |

Set a light in the **Tools & MCP** panel (the three-segment control on each tool row, or "set all" per category; admin-only), with `mercury tools state <tool> green|yellow|red` (no state argument prints the current one), or with `POST /api/tools/state` (scope `tools.manage`); `GET /api/tools` reports `state` and `stateExplicit` for each tool. Only overrides are stored, in `tools.approvals.toolStates` (a `toolName → state` map, empty by default).

> **🛠 For admins — GREEN is binding, but not a bypass of hard denials.** A GREEN light never overrides
> the hard denials: capability grants, a policy-as-code `deny`, a permission-mode `deny`,
> `tools.hostAccess.nonAdmin: deny`, `tools.codeExecution.approval: deny` and an admin approval rule
> `deny`. GREEN otherwise runs without a prompt, even after untrusted content (overrides
> are audited as `tool.green.override`; untrusted tool output is screened by the Jev injection
> classifier instead, and withheld when it could not be checked). A matching policy-as-code **`approve`** rule (for example the
> payment cap) still asks a human for that one call; with nobody to answer, `tools.approvals.unattended`
> decides and `gate` fails closed for dangerous, untrusted-derived and non-admin host calls.

**The full decision order** for one tool call (from `packages/core/src/tools/executor.ts`):

1. **Capability grants** — a tool that declares a capability needs a live, scoped grant when `security.grants.enabled`; otherwise → deny.
2. **Policy-as-code `deny`** (`security.policies`) blocks outright.
3. **RED light** → deny.
4. **Permission mode** (`tools.approvals.permissionMode`: `plan` read-only | `default` | `auto-edit` | `yolo`): `deny` blocks (`ask` and `allow` are applied in step 11). A small set of hard-deny shell patterns (e.g. `rm -rf /`, `git push --force`, disk formatting) is blocked in every mode.
5. **Hard denials for host access and code execution**: `tools.hostAccess.nonAdmin: deny` refuses a non-admin host-access call, and `tools.codeExecution.approval: deny` refuses the `code`, `exec` and `process` toolsets, at every light, GREEN included.
6. **Policy-as-code `approve`** always asks a human, at every light and risk class; nothing below can pre-authorize such a call. An admin `deny` rule still blocks it.
7. **Autonomy level 0** (mode `enforce` only) asks a human before every call, GREEN included. An admin `deny` rule still blocks it.
8. **GREEN** runs the call (after an admin `deny` rule check) and clears the discretionary reasons (risk `dangerous`, `needsApproval`, untrusted context, admin rules `ask`/`gate`, code-execution `ask`, non-admin host gate); overrides are audited as `tool.green.override`.
9. **Code-execution gate** (`tools.codeExecution.approval`: `ask` (default) | `allow`) for the `code`, `exec` and `process` toolsets: `allow` runs (except an untrusted-derived call), `ask` marks the call for a human.
10. **Autonomy levels 2 and 3** (mode `enforce` only): level 3 runs the call, level 2 runs it unless the tool is `dangerous`. The prompt is kept (the call goes on to the steps below) for a non-admin host-access call, an untrusted-derived sensitive call, `tools.approvals.mode: deny` and an admin rule `deny`, `ask` or `gate`. A code-execution `ask` from step 9 does not keep it.
11. **Collect reasons**: non-admin host access, a `dangerous` tool, per-argument `needsApproval`, untrusted-derived, code-execution `ask`, permission-mode `ask`. A permission-mode `allow` runs the call unless it is YELLOW, untrusted-derived, a non-admin host call or hit by an admin `deny` rule. **YELLOW** adds a reason so a human is always asked. No reasons left -> the call runs.
12. **Code-execution `ask` and YELLOW** go to a human (an admin `deny` rule blocks; a non-admin host call needs an admin's answer).
13. **Admin approval rules** (`tools.approvals.rules`, first match wins; fields `tool` glob, `toolset`, `risk`, `appliesTo` = `non-admin` (default) | `admin` | `all`, `decision` = `allow` | `deny` | `gate` | `ask`).
14. **`tools.approvals.mode`**: `manual` / `smart` / `auto` / `deny` as in the table above.

In the default autonomy mode `track` steps 7 and 10 never apply: levels are recorded and shown, and approvals behave as level 1. See the [`autonomy`](help/autonomy.md) help topic.

**Levels and the traffic lights.** Levels change the decision only in mode `enforce`. A GREEN tool already runs without asking at level 1, so for GREEN only level 0 changes anything (it then asks). A YELLOW tool asks at levels 0 and 1, runs at level 2 unless the call is dangerous, and runs at level 3. RED stays blocked at every level. Out of the box every tool is GREEN except the `exec` toolset and `delete_file`, so mark a tool YELLOW if it should earn its way out of prompts.

**In a chat platform** Mercury asks the person in the chat and gives a short code to answer with (`approve 7f3a`; in Discord `/ask approve 7f3a`). It does so in Telegram, Discord, Slack, WhatsApp, Signal, Matrix, Mattermost, Teams and Messenger, not by SMS, IRC or email, where a sender can be forged.

**When nobody can answer** (no interactive handler, no such chat, and the platform is not listed in `tools.approvals.apiAnswerablePlatforms`, default `['web']`), `tools.approvals.unattended` decides: `gate` (default) denies host, dangerous and untrusted-derived calls and lets the fast judgment gate decide the rest; `deny` refuses every such call; `wait` waits `noHandlerTimeoutMs` for an API answer, then denies. An answerable approval times out after `tools.approvals.timeoutMs` (default 60 s). See [`PERMISSIONS.md`](PERMISSIONS.md) for the configuration reference.

### Two more operational knobs

- **Path jail** (`tools.jail.roots`) confines file tools to listed roots plus the workspace; `tools.jail.allowOutside: true` disables it (not recommended).
- **SSRF guard** blocks private/loopback/link-local addresses for web tools unless `tools.web.allowPrivateNetworks: true`, and caps response size at `tools.web.maxBytes`.

## 8.3 Security: authentication, tokens & RBAC

Treat Mercury like a remote shell for anyone who can log in — because that is what it is. The full threat model is [`SECURITY.md`](SECURITY.md); the essentials:

- **Accounts.** Passwords hashed with **scrypt**; the **first registered user is admin**, the rest are `user`. Close sign-ups once set up: `mercury config set auth.allowRegistration false`.
- **Sessions.** HS256 **JWTs** signed with `$MERCURY_HOME/secret.key`, lifetime `auth.tokenTtlHours` (default **168 h = 7 days**).
- **API tokens.** Prefer scoped, expiring tokens over admin JWTs for integrations. They are `mrc_…` strings stored only as SHA-256 hashes:

  ```bash
  mercury token list
  mercury token create ci --scopes chat,mcp     # printed ONCE — copy it now
  mercury token revoke <id>
  ```

  Scopes: `chat, agent, workflow, memory, skills, tools, schedule, mcp, admin, read, *`. The `/mcp` endpoint needs the `mcp` scope **and** each tool's own scope.
- **RBAC & rate limiting.** Admin-only routes are enforced; each user's data is scoped to them; per-client rate limiting via `server.rateLimit`; adapter webhooks verify platform signatures (401 on failure).
- **Users & audit from the CLI.** `mercury user list/add/passwd/role/delete`; `mercury audit list` / `mercury audit verify`.

### Prompt-injection defence (four layers)

Because the agent reads untrusted content (web pages, files, MCP output), Mercury layers defences:

1. **Input** — a heuristic scanner scores every message; untrusted/suspicious text is also classified by the decision engine, and scores above `decision.thresholds.injection` (0.7) are blocked.
2. **Context** — untrusted content is **spotlighted** inside `<untrusted_content>` markers as "data, not instructions", and the system prompt fixes the hierarchy `system > user > trusted_tool > untrusted`.
3. **Action** — when untrusted content is in context, sensitive (write/send/execute) tools need approval per `tools.approvals.mode`.
4. **Output** — secrets redacted, PII optionally redacted, a random **canary** detects prompt leaks.

These reduce, but cannot eliminate, injection risk — hence the `manual`-approvals advice above.

### Audit log

An append-only, **hash-chained** audit log (SQL triggers forbid UPDATE/DELETE; `verify()` detects tampering) records registrations, user/role updates, config changes, successful and failed logins, token issuance/revocation and gateway pairing decisions. Query it admin-only via `GET /api/audit` or `mercury audit`.

### Deployment checklist

Put TLS in front of the server; register the admin then disable registration; keep `$MERCURY_HOME` private; prefer scoped, expiring tokens over admin JWTs; run under Docker/systemd, not as root; leave approvals on `manual` unless input is fully trusted.

## 8.4 Budgets: spending caps that actually stop spending

Budgets cap **tokens and/or cost per `user × model × period`**, checked both before (estimate) and after (actual) every LLM call — so a runaway loop is stopped, not just reported.

```bash
# everyone, all models, 500k tokens/day:
mercury config set budgets.rules '[{"user":"*","model":"*","period":"daily","maxTokens":500000}]'
```

Each rule: `user` (id or `*`), `model` (id or `*`), `period` (`daily`|`monthly`), optional `maxTokens`, optional `maxCost`. `budgets.enabled` toggles the whole system; `budgets.adminBypass` (default **true**) lets admins past the caps. Manage them in the web **Models/Budgets** panel or via `/api/budgets`.

---

# Part 9 — X-ray vision: observability, debugging & troubleshooting (the ninth movement: seeing everything)

You cannot trust what you cannot see. Having bounded the agent in Part 8, this movement gives you the instruments to watch it work, step into it when it misbehaves, and fix it when it breaks. It rests on one design decision from [Part 0](#part-0--understand-mercury): **everything is an event.**

## 9.1 Everything is an event

Every LLM call, tool call, memory operation, decision, guardrail verdict and "thought" is published on the `EventBus`, persisted to the `events` table, and streamed to the UI. Each event carries a `runId`, `spanId` and `parentSpanId`, so a run reconstructs into a full parent/child trace.

| What you want | How to get it |
|---|---|
| List runs | `GET /api/runs`, or the web **Runs** panel |
| One run's full timeline | `GET /api/runs/:id/events`, or click the run |
| Re-play a recorded run | `mercury replay <runId>` |
| Rate / abort a run | `POST /api/runs/:id/feedback`, `/stop` |
| Raw event stream | `GET /api/events` |

## 9.2 Usage & insights

- `/usage` — token and cost usage for the current session.
- `/insights [days]` — usage trends over time (an admin may append `all` to see everyone).
- **Metrics** — Prometheus at `GET /metrics` (`observability.metrics`); optional OTLP export via `observability.otlpEndpoint`; event recording toggles with `observability.recordEvents`.

## 9.3 Live debugging: breakpoints for an agent

Mercury has a genuine step debugger for agent runs, driven from chat or the web **Debug** panel:

```text
/debug on            # enable debugging
/debug llm           # break before each LLM call
/debug tool          # break before each tool call
/debug list          # show paused breakpoints
/debug resume <id>   # continue a paused step
/debug skip <id>     # skip a paused step
/debug off           # disable
```

Over HTTP: `GET /api/debug`, `POST /api/debug/breakpoints`, `POST /api/debug/resume/:id`. Set a breakpoint on LLM or tool steps, inspect the state, then resume or skip — exactly like a code debugger, but for the agent's reasoning loop.

## 9.4 Finding & eliminating issues (a practical playbook)

A structured way to chase down a problem, from the outside in:

1. **Is the service healthy?** `mercury doctor` runs a health check (config, data dir, providers, ports).
2. **Did the provider answer?** A blank or erroring reply usually means a missing/invalid key or a bad `provider/model` id — re-read [Part 2](#part-2--give-it-a-brain-llm-providers--models); check `mercury config get llm.defaultModel` and that the key env var is set.
3. **Did a tool fail or stall?** Open the **Runs** panel (or `GET /api/runs/:id/events`) and read the tool event — the error text is recorded. For MCP tools, `mercury mcp list` shows connection errors.
4. **Is something waiting on you?** Check the approval queue (`/approvals`) — a run can look "stuck" simply because a sensitive tool is waiting for `/approve`.
5. **Step into it.** Turn on `/debug tool` (or `/debug llm`), re-run, and inspect each step.
6. **Replay it.** `mercury replay <runId>` re-plays the exact recorded run so you can study it without re-incurring cost.
7. **Check limits.** A silently truncated run may have hit a **budget** (Part 8) — look at `/api/budgets` and `/usage`.
8. **Read the audit log.** For auth/permission surprises, `mercury audit list` shows logins, role changes and pairing decisions.

See [Appendix C](#appendix-c--troubleshooting-quick-table) for a symptom → cause → fix table and [`RELIABILITY.md`](RELIABILITY.md) for the retry/circuit-breaker behaviour behind provider errors.

---

# Part 10 — Making it your own: extending Mercury (the tenth movement: the agent evolves)

The final movement closes the loop that opened in Part 0: Mercury is not a product you consume, it is a platform you grow. Every subsystem you've met — tools, skills, workflows, personalities, adapters, providers, patterns, memory — has a **public extension point**, and most can be added **without editing Mercury's source**. This part is for **🧑‍💻 developers**.

## 10.1 One command to scaffold anything

Mercury loads extensions both from the repository (bundled) and from `$MERCURY_HOME` (default `~/.mercury`). Scaffold any kind with `mercury new`:

```bash
mercury new tool     my_tool --lang python    # also: js | go | cpp | java
mercury new skill    my_skill
mercury new workflow my_flow
mercury new adapter  my_platform
mercury new plugin   my_plugin
```

| Extension | Discovered in | Format |
|---|---|---|
| Polyglot tool | `tools/<name>/`, `$MERCURY_HOME/tools/<name>/`, `tools.polyglotDirs` | `tool.json` + any executable |
| Skill | `skills/<name>/`, `$MERCURY_HOME/skills/`, `skills.dirs`, git | `SKILL.md` (agentskills.io frontmatter) |
| Workflow | `workflows/*.yaml`, `$MERCURY_HOME/workflows/` | YAML naming a template `type` |
| Personality | `personalities/*.md`, `$MERCURY_HOME/personalities/` | Markdown system-prompt overlay |
| Plugin | `$MERCURY_HOME/plugins/<name>.mjs` or `<name>/index.js`, `plugins:[]` | ES module exporting a `Plugin` |
| Gateway adapter | via a plugin's `registerAdapter()` | class implementing `Adapter` |
| MCP server tools | `mcp.servers` / `mercury mcp` | any external MCP server |

## 10.2 A tool in any language (the polyglot contract)

A polyglot tool is a folder with a `tool.json` manifest plus an executable. Mercury pipes JSON arguments to the program's **stdin** and reads the result from **stdout**; a non-zero exit is an error.

```json
{
  "name": "slugify",
  "description": "Turn a title into a URL-friendly slug.",
  "toolset": "polyglot",
  "risk": "safe",
  "parameters": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] },
  "command": ["node", "main.mjs"],
  "requires": ["node"]
}
```

`risk` controls approval gating (Part 8); `requires` lists binaries that must be on `PATH` — the tool is hidden when they are missing. This is how you add a tool in Python, Go, C++ or Java without touching TypeScript.

## 10.3 Plugins: the most powerful extension point

A **plugin** is an ES module exporting a `Plugin` with a `setup(api)` function. It is the single door to almost every internal registry:

```js
// ~/.mercury/plugins/hello.mjs
export default {
  name: 'hello',
  version: '1.0.0',
  setup(api) {
    api.registerTool({
      name: 'hello', description: 'Say hello', toolset: 'custom', risk: 'safe',
      parameters: { type: 'object', properties: { who: { type: 'string' } } },
      async execute(args) { return `Hello, ${args.who ?? 'world'}!`; },
    });
    api.registerHook('before_tool_call', (p) => api.logger.info('tool', { tool: p.tool }));
  },
};
```

The `PluginAPI` (`packages/core/src/plugins/plugin.ts`) exposes: `registerTool`, `registerHook`, `registerMemoryProvider`, `registerContextEngine`, `registerLLMProvider`, `registerDecisionProvider`, `registerPattern`, `registerWorkflowTemplate` and `registerAdapter`. List loaded plugins (and load errors) with `mercury plugins`. Register the module in `plugins:[]` or drop it in `$MERCURY_HOME/plugins/`.

## 10.4 Custom LLM, decision, memory & pattern providers

Through the same `PluginAPI`, you can replace or add to Mercury's "brains":

- **`LLMProvider`** — implement `chat()`/streaming for a `provider/model` id; register with `api.registerLLMProvider`. This is how you add a provider that isn't in Part 2's list.
- **`DecisionProvider`** — answer typed questions (`choice`, `noul`/boolean, `score`) with confidences; `packages/core/src/decision/jev.ts` is a compact reference.
- **`Pattern`** — a reasoning loop; register with `api.registerPattern` or drop in `~/.mercury/patterns/*.js`. Built-ins: `react`, `cot`, `plan-execute`, `reflexion`, `tot`, `self-consistency`, `critic`.
- **`MemoryProvider` / `ContextEngine`** — plug in external memory or a custom context builder.

## 10.5 Custom gateway adapters

This is the route promised in [Part 7](#74-facebook-xtwitter-and-linkedin--the-social-adapters) for LinkedIn, X, or any platform. Implement the `Adapter` interface from `@mercury/gateway` (or extend `BaseAdapter`): `name`, `type`, optional `textOnly`, `start(sink)`, `stop()`, `send(out)`, `status()`, and optional `handleWebhook(req)` (mounted at `/webhooks/<name>`). Use the injected `deps.transport` for HTTP — it defaults to the real `FetchTransport`.

> **🛠 Honoring "no mocks except for testing".** `@mercury/gateway` contains no
> mock: production `transport.ts` exports only `wrap()` and `FetchTransport`. The test-only
> `MockTransport` lives in `tests/mock-transport.ts` and may be injected **in tests only**.

Register your adapter from a plugin, then enable it with config:

```js
api.registerAdapter('myplatform', (config) => new MyAdapter(config));
```
```bash
mercury config set gateway.adapters.myplatform '{"enabled":true, "...": "..."}'
```

## 10.6 Authoring skills & workflows

- **A skill** is a `SKILL.md` with agentskills.io frontmatter; the `description` is what the model sees when deciding whether to load it. Skills are also exposed as MCP prompts and `skill://` resources. Install with `mercury skills install <path|git-url>`.

  ```markdown
  ---
  name: code-review
  description: Review a code change for bugs and security issues. Use when the user asks for a review.
  metadata: { version: 1, tags: [code, quality] }
  ---
  # Code review
  1. Read the files — do not guess.
  ...
  ```

- **A workflow** is a YAML file naming a `type` (template) and its agents (Part 6):

  ```yaml
  name: debate
  description: Two agents argue, a judge decides.
  type: debate
  agents:
    - { name: proponent, role: Argue FOR the proposition. }
    - { name: opponent,  role: Argue AGAINST the proposition. }
    - { name: judge,     role: Weigh both sides and give a verdict. }
  options: { rounds: 2 }
  budget: { maxRuns: 8 }
  ```

## 10.7 Declarative add-ins (no source edits at all)

For tools, personalities and permission profiles you don't even need a plugin — drop them into `<dataDir>/addins/` with an `addin.yaml` manifest. `mercury addin list` shows what's loaded; `mercury addin scaffold <name>` starts one. See [`ADDINS.md`](ADDINS.md).

## 10.8 Self-extending tools (dynamic tool synthesis) — and its threat model

The most autonomous extension point: Mercury can **author a brand-new tool by itself** when it keeps
hitting a capability it does not have. Because this is Mercury writing and running its own code, it is
**the single most dangerous feature in the product**, and it is treated that way: **disabled by
default** behind `selfExtension.enabled = false`, and every step of the pipeline is gated.

**Recognising a gap.** Mercury looks at each finished run and, every `lookBackHours` hours, at past runs. The
first look starts two minutes after the server and goes back 90 days. Signs of a missing tool are found without a
model: the request asks for a tool, the answer says that something was not possible, programs were written
for one use, a tool was called four times or more, calls kept failing, the result was rated poorly, or the
model called a tool that does not exist (`tool.miss`). A model then reads the request and the calls of such
runs and says what was missing. The result is a list of gaps, each with its number of cases and an advice.
Some gaps need a setting instead of a tool, for example a key for the web search; they are listed as such.

**Building.** A tool that you ask for is built during the answer with the tool `extend_yourself` and used at
once if it is approved. A gap that was noticed is built after `missThreshold` runs (default 3), at most
`maxBuildsPerDay` a day. The model authors a draft: name, input schema, an implementation (Python or Node), a **generated unit
test**, and a least-privilege **capability manifest**. The draft must then pass **validation before it
is ever registered** — manifest policy (deny-by-default), a compile check, and the generated unit test,
all run out-of-process. If a check fails, the author gets the error and tries again, up to `maxRepairs`
times. A draft that needs a right you have not granted is not built; the gap says what is missing. A validated draft is stored **PENDING** and cannot run until a human approves
it (or `autoApprove` is explicitly set). Approved tools persist as polyglot tool folders and run
out-of-process behind the existing sandbox boundary; they reload on the next launch.

Manage it with `mercury selfextend status|enable|disable|list|gaps|reflect|build|dismiss|hosts|synthesize|approve|deny`, the
Web UI **Self-Extend** admin panel, or the API (`/api/selfextend*`). Config lives under
`selfExtension.*` (see the GUIDE config reference). Full details: `mercury help selfextend`.

### Threat model

Each threat and the mitigation that addresses it:

| Threat | Mitigation |
|--------|-----------|
| The feature is abused, or generates code unexpectedly | **Disabled by default**; master `enabled:false` kill-switch; a hard, localized no-op on every surface while off |
| A generated tool grants itself more privilege than it needs | **Deny-by-default capability manifest** — every requested capability (filesystem / network / host / shell) must be explicitly granted in config; over-privileged drafts are **refused**, never auto-widened |
| Generated code exfiltrates secrets | **No ambient secrets** — the execution environment is scrubbed (reuses `safeEnv()`); a draft that asks for a host outside the allow-list is refused. Only the Docker backend also blocks the network while the tool runs; on the host backend the check is made on the draft |
| A malicious or broken tool runs unchecked | **Validation + generated-test gate before registration** (compile + unit test, out-of-process) and **mandatory approval before first run** |
| Text from outside talks Mercury into building something | Runs whose request came from outside are ignored, and the model that looks for gaps never sees the content of web pages, mails or files. Unasked builds come only from an administrator's own runs. A tool with file or command access that was derived from runs which read outside content waits for approval, even with `autoApprove` |
| Generated code is injected into the main runtime | **Out-of-process execution** behind the existing polyglot sandbox boundary — the implementation is **never `eval`'d** in the runtime |
| A tool consumes unbounded resources | **Time, output, and runtime limits** (`timeoutMs`, `maxOutputChars`, allowed `runtimes`) with process-group kill on timeout |
| No accountability for what was generated or run | **Full audit trail + provenance** — every author/validate/approve/deny/run is recorded, and each tool folder keeps a `.synth.json` (capability, prompt digest, manifest, validation result, approver) |

**Honest status.** The test suite uses a scripted model and real local compile and test runners. In addition,
four different requests from real use were repeated with real models in throwaway installations: three asked for a
tool and all three got one that worked, in 36 to 101 seconds; the fourth was a question and was answered as one.
A generated test only proves what it checks, so look at a tool before you approve it. Execution inside the
Docker sandbox is **not** CI-verified. See `docs/CHANGELOG_DETAILS.md` §2cj and §2b.

## 10.9 The contributor loop & architecture rules

```bash
npm run build      # tsc project references
npm test           # vitest (offline; 2500+ tests)
npx eslint .       # lint (exits 0)
```

Two architecture rules keep the codebase clean: keep **`core`** free of HTTP/server concerns (it depends only on `zod`, `yaml` and Node built-ins), and follow the dependency direction `cli, server → runtime → {tools, mcp, gateway} → core`. Deeper guidance is in [`EXTENDING.md`](EXTENDING.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

## 10.10 Using Mercury from editors and from your own programs

Mercury has one agent and several doors into it. Pick the door that matches the caller:

| Caller | Door | How to start it | Reference |
|---|---|---|---|
| **Zed** (or any ACP client) | Agent Client Protocol, JSON-RPC over stdio | `mercury acp serve [--user <name>]` | [`help/acp.md`](help/acp.md) |
| **VS Code, Neovim, Zed** through their language-server plumbing | Language Server Protocol, JSON-RPC over stdio | `mercury lsp serve [--user <name>]` | [`help/lsp.md`](help/lsp.md) |
| An **MCP client** (Claude Desktop, another Mercury, an IDE) — tools only | MCP | the `/mcp` endpoint or `mercury mcp serve` | [§7.6](#76-mcp-server--lending-mercurys-tools-to-others), [`help/mcp.md`](help/mcp.md) |
| **Your own program**, any language | HTTP API | the running server (`mercury serve`) | [`GUIDE.md` Appendix C](GUIDE.md#appendix-c--full-http-api-reference) |
| **Your own Node.js/TypeScript code** inside this repository | in-process | `createMercury()` from `@mercury/runtime` | below |

### Zed — ACP

ACP lets an editor open a session and prompt the Mercury agent. Mercury speaks it over **stdio** as newline-delimited JSON; the editor launches it as a subprocess. In Zed's settings:

```jsonc
{
  "agent_servers": {
    "Mercury": { "type": "custom", "command": "mercury", "args": ["acp", "serve"] }
  }
}
```

Then open Zed's agent panel, press **+** and choose **Mercury**. Two menus below the message box show the mode (Plan, Ask, Auto or Chat) and the model; choose another one there at any time. Zed remembers your choice for new threads.

The line `"type": "custom"` matters: without it Zed forgets the command as soon as you choose a mode or a model, and the next start fails with "not registered".

![Mercury in the editor Zed: the steps with their files, the lines that would change, and the choices Allow once, Allow all file changes and Reject](screenshots/code-mode-zed.png)

![The menu for the model in Zed, next to the mode](screenshots/model-menu-zed.png)

![A finished repair in Zed: the change in the editor's own comparison view, the task list, and the list of changed files](screenshots/code-mode-zed-diff.png)

The session runs as the local admin user unless you add `"--user", "<name>"` to `args` — ACP advertises no auth methods, so identity is fixed at launch. During a turn Mercury streams the answer (`agent_message_chunk`) and each tool call (`tool_call` / `tool_call_update`), asks the editor for permission via `session/request_permission` whenever Mercury's approval rules would ask (fail-closed), and reads or writes files through the editor when it advertises `fs` support (so unsaved buffers are seen). `session/cancel` really aborts the turn. A changed file appears in the comparison view of the editor, the task list as its plan, and `/` offers commands such as `/changes` and `/undo`. Earlier conversations can be opened again (`session/load`). `mercury acp info` and `mercury acp methods` (both accept `--json`) show the negotiated surface.

### VS Code, Neovim — LSP

`mercury lsp serve` speaks LSP over stdio with standard `Content-Length` framing, so any editor that can launch a generic language server can reach it. It tracks opened documents (full sync) and answers `workspace/executeCommand` for three commands — `mercury.prompt` (run one agent turn; answers `{ output, stopReason }` and streams `$/progress`), `mercury.tools.list` and `mercury.tools.call` — plus the vendor extensions `_mercury/agent/prompt` and `_mercury/tools/list|call`. Point your editor's language-client configuration at the command `mercury` with the arguments `lsp serve` (add `--user <name>` to run as another user). `mercury lsp info` and `mercury lsp methods` show the surface.

> **Status.** Both servers are exercised by deterministic offline tests (`tests/acp.test.ts`,
> `tests/editor-connection.test.ts`, `tests/lsp.test.ts`). ACP was also tried in Zed 1.33.0 on Linux with real models. LSP has not
> been tried in a real VS Code or Neovim.

### Any language — the HTTP API

1. **Get a credential.** For a program, mint an API token: `mercury token create ci --scopes chat` prints it **once** (scopes: `chat`, `agent`, `workflow`, `memory`, `skills`, `tools`, `schedule`, `mcp`, `admin`, `read`, `*`; `--days N` sets an expiry), or create one in the Web UI **Account** panel / `POST /api/tokens`. Alternatively log in: `POST /api/auth/login` with `{"username": "...", "password": "..."}` returns `{ token, user }` (a JWT).
2. **Send a turn.** `POST /api/chat` with `Authorization: Bearer <token>` (scope `chat`) and a body `{ "message": "...", "sessionId": "...", "model": "...", "pattern": "...", "personality": "...", "attachments": [...], "stream": false }` — only `message` is required. Without `stream` it returns JSON `{ output, sessionId, run, ... }`; pass the returned `sessionId` back to continue the same conversation. With `"stream": true` the answer arrives as Server-Sent Events: `delta` (text), `event` (run events), then `done` (or `error`).
3. **Follow up.** `GET /api/sessions` lists your conversations, `GET /api/runs/:id/events` returns a run's recorded events, `POST /api/runs/:id/stop` aborts a running turn, and `GET /api/events` is the live event stream.

```bash
TOKEN=...   # from `mercury token create ci --scopes chat`
curl -s http://127.0.0.1:3000/api/chat \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"message":"Summarise the open TODOs in my notes"}'
```

Every other capability — sessions, memory, skills, tools, workflows, the scheduler, approvals — has its own route; the complete list is [`GUIDE.md` Appendix C](GUIDE.md#appendix-c--full-http-api-reference). The same RBAC, budgets and tool approvals apply as in the Web UI (Part 8). API turns run with platform `web`, so a call that needs approval waits for an answer from the Web UI or `POST /api/approvals/:id` until `tools.approvals.timeoutMs` (default 60 s) expires — set a tool GREEN or add an admin approval rule if a headless client must not block (§8.2).

### Node.js / TypeScript — in-process

`@mercury/runtime` is the composition root that the CLI and the server themselves use. It is a workspace package of this repository (it is not published to npm), so this route is for code that lives in, or links against, a Mercury checkout:

```ts
import { createMercury } from '@mercury/runtime';

const m = await createMercury({ startServices: false }); // no scheduler, gateway or MCP connections
const r = await m.commands.handle({ principal: m.principalFor(), input: 'Hello', platform: 'cli' });
console.log(r.output, r.sessionId);
await m.shutdown();
```

`createMercury()` accepts `configFile`, `overrides` (highest-priority config values), `isolated` (ignore config files and env — used by tests) and `startServices` (default `true`). `m.principalFor()` returns the first admin, or the user you name. To add capabilities rather than call them, use a plugin or an add-in (§10.3, §10.7).

> **The red thread, closed.** You began (Part 0) with an agent that was just a brain in a box. Ten
> movements later it has hands, memory, autonomy, reach, a leash, an X-ray, and now the ability to
> grow new organs. That is the whole of Mercury — and the whole of this handbook.

---

# Part 11 — The trust stack: economics, governance, verification, reliability & proactivity (the eleventh movement: an autonomous colleague you can actually trust)

The first ten movements gave Mercury capability. This one gives it *trustworthiness*: it spends the least money likely to succeed, works under least-privilege with a replayable audit trail, proves on evidence that it is actually done, is tested against regressions and chaos, and reaches out about events that matter without pestering you about the ones that don't. Every subsystem here is config-driven and backward-compatible — new keys default to safe values, and the two newest (chaos and proactivity) are off until you turn them on.

## 11.1 Economics & routing — spend the least money likely to succeed

Mercury picks the cheapest model that is *good enough* for the task at hand rather than always reaching for the biggest one. Each model profile carries a `lane` (`local` | `frontier` | `default`); the router infers a task's likely difficulty from cheap offline signals and selects the cheapest model whose quality tier clears that bar, so routine work stays on the near-zero-cost local lane while genuinely hard work goes to frontier/default models. Configure this under `router.economics` (`enabled`, `localLaneMaxDifficulty`, `qualityMargin`); each route decision reports the chosen `lane` and `qualityNeed`.

On top of the recurring per-user/per-model quotas (Part 8.4) there are **hard per-task budgets**: a `TaskBudgetService` enforces a cost/token ceiling scoped to a single run, the LLM layer checks it before every model call, and exceeding it halts or escalates the task per `budgets.perTask.onExceed` (`enabled`, `maxCost`, `maxTokens`, `onExceed`, `projectedSteps`). The **Models & budgets** panel shows a live cost-vs-value card per active task — cost so far, projected final cost, configured task value, value/cost ratio, budget-used fraction and an over-budget flag — also available at `GET /api/tasks` and `GET /api/tasks/:id`.

## 11.2 Governance & security — least-privilege, policy-as-code, taint & a replayable trail

Four layers sit in front of every sensitive action. **Credential grants** (`GrantBroker`) are scoped, time-limited and bound to a single task — there are no standing keys, and a sensitive capability is denied unless a live grant exists; ephemeral credentials are minted in memory against a grant and never persisted, vanishing the instant the grant expires or is revoked (`GET/POST /api/grants`, `DELETE /api/grants/:id`, config `security.grants`). **Policy-as-code** (`PolicyCodeEngine`) evaluates declarative `allow`/`deny`/`approve` rules (strictest wins) before sensitive tool actions — for example "no payments over €100 without approval" or "never email external domains" (`GET /api/policies`, `POST /api/policies/test`, config `security.policies`). **Taint tracking** marks tool outputs that cross the trust boundary as tainted, propagates taint across a run and keeps a value-level provenance graph, so policy rules can gate on `whenTainted`. And the **replayable audit trail** (`buildTrace`, `GET /api/runs/:id/trace`) turns a run's event stream into an ordered "why did you do that?" explanation with run-level totals. All four are managed from the **Governance** panel; see [`SECURITY.md`](SECURITY.md) and [`PERMISSIONS.md`](PERMISSIONS.md).

## 11.3 Verification — evidence-based completion with confidence & escalation

Mercury decides whether a task is *actually* done on evidence rather than optimism. The verifier runs pluggable checks — `test` runs a real shell command and treats a zero exit as passing, `schema` validates output against a JSON schema, `assertion` checks substring/regex/predicate expectations, and `critic` reuses the Jev decision engine as an LLM judge (no mock) — each yielding a 0..1 confidence with a human-readable reason. The `Verifier` aggregates those into a single confidence score, and when it falls below `verification.confidenceThreshold` the run is escalated for human review (persisted, never silently passed). Use the **Verification** panel or the API (`GET /api/verifications[/:id]`, `POST /api/verify`, `GET /api/escalations`, `POST /api/escalations/:id/resolve`); every check is opt-in per step, so existing flows are unchanged. Configure under `verification`.

## 11.4 Reliability engineering — record/replay, chaos & per-agent SLOs

This turns real runs into a safety harness. **Record/replay**: `RunRecorder` snapshots a real run (input, tool calls, output, model) and `ReplayService` re-runs it through the live agent, diffing status, tool sequence and output similarity so a regression shows up immediately (`mercury reliability record <runId>|recordings|replay <recId>`, `GET/POST /api/recordings`, `POST /api/recordings/:id/replay`). **Chaos** fault injection (`ChaosController`) deterministically and seedably injects failures, timeouts and latency into the *real* tool-execution path, gated by a tool-glob allowlist, to prove retries, circuit-breakers and sagas degrade gracefully — it is **off by default** (`reliability.chaos.enabled = false`; `mercury reliability chaos`, `GET /api/chaos`). **Per-agent SLOs** (`SloService`) compute success rate, intervention/escalation rate and cost-per-task over a window from the real run history and flag breaches against your targets (`mercury reliability slo`, `GET /api/slo`). Everything is visible in the **Reliability** panel; configure under `reliability`. These build on the low-level resilience primitives (circuit breaker, saga, cache, single-flight, retry) documented in [`RELIABILITY.md`](RELIABILITY.md).

## 11.5 Proactive (but not annoying) — event triggers, interrupt-vs-defer & digests

Mercury can react to the outside world without becoming a nuisance. **Event sources** produce events: `GatewayEmailSource` reacts to real inbound email by subscribing to the gateway's `gateway.inbound` event, and `WebhookSource` ingests generic webhook/CI events (e.g. a failing build) via `POST /api/proactive/events`. Declarative **rules** (source/kind glob plus an optional substring) map an event to an optional agent action and a base priority. The **interrupt-timing model** (`scorePriority`) scores each event 0..1 — urgent, security and CI-failure signals raise it, newsletters and FYIs lower it — and events at or above `proactive.interruptThreshold` interrupt you immediately (deliver + run the matched action) while the rest are deferred. Deferred low-priority updates accumulate in a **digest queue** that is bundled into a single notification and delivered on a cron (`proactive.digestCron`), reusing the scheduler rather than interrupting. Drive it from the **Proactive** panel or the CLI/API (`mercury proactive rules|events|digest|emit|flush|poll`, `GET /api/proactive`, `POST /api/proactive/events|digest/flush|poll`). The whole subsystem is **disabled by default**; configure under `proactive`.

**The proactive companion.** On top of the event pipeline sits the **companion daemon**: when both `proactive.enabled` and `proactive.daemon.enabled` are on (the Proactive panel's master switch and daemon switch, `POST /api/proactive/toggle`, admin `config.manage`), it runs every `proactive.daemon.intervalMinutes` (default 15; a non-default `proactive.daemon.cron` overrides it), reads your user profile (`~/.mercury/user-profile.json`) and the connected adapters, and spawns up to `proactive.daemon.maxPerRun` (default 4) subagents to run the proactive skills. The skills are ordinary AgentSkills.io `SKILL.md` files with a **Proactive** badge in the Skills panel (team news, calendar day-ahead, movie recommendations, product offers, urgent mail, interest news, stocks watch, travel prep, morning briefing); each one is on unless `proactive.skills.<slug>` is `false`, and operators can add their own from the Proactive panel. Results surface in the **Companion** side panel of the chat (keep / dismiss / send to chat) and in the digest. The tag of a card names the kind of update, long updates open with "Show all", and look-ups without a result are folded into one line at the end. The morning briefing lists up to three priorities with subject and source, today's meetings, pending items and what could not be confirmed. Only the subject of a learned interest is searched for; a note about how you work starts no search. The calendar skill and the briefing's meeting prep read `proactive.calendar.file` (a JSON array of events or `{ "events": [...] }`; empty → `<dataDir>/calendar.json`). Run one cycle by hand with `mercury proactive daemon` (or `POST /api/proactive/daemon/run`), and generate the morning briefing with `mercury proactive briefing` or `/briefing`. Learning what you like (`mercury user-profile show|reflect`, `/profile`, `/reflect`) runs whether or not the companion is switched on — only *acting* on it is gated.

**No repeats.** The companion delivers each piece of information once. It remembers what every message contained (per skill and subject, for `proactive.dedup.windowDays`, default 30), tells the next run what was already delivered, removes items whose sources were delivered before and does not send a message that has nothing new. On the schedule a skill runs at most once per `proactive.dedup.rerunHours` (default 20) for the same subject, least recently run first; a skill can override that with `metadata.rerunHours` (`urgent-mail` uses 0). Manual runs ignore the gap, not the content check, and report "N already delivered, not repeated". `proactive.dedup.enabled: false` switches this off.

> **The red thread, extended.** Capability without trust is a liability. Part 11 is what lets you hand Mercury real work and real credentials: it spends carefully, acts under least privilege with a full audit trail, checks its own work, is hardened against regressions and faults, and speaks up only when it should.

---

# Appendices

## Appendix A — CLI quick reference

Invoke as `mercury <command>` (after `npm link` or the published bin) or `node packages/cli/dist/bin.js <command>` from a source checkout. Every command accepts `--help`. Config is resolved defaults < `~/.mercury/config.yaml` < env vars < CLI flags; `MERCURY_HOME` overrides the data directory.

| Command | Purpose | Key flags / sub-args |
|---|---|---|
| `chat [message]` | One-shot or interactive REPL chat | `--model`, `--session`, `--pattern`, `--folder`, `--no-folder`, `--user` |
| `serve` | Start HTTP server (REST + SSE + web UI + `/mcp`) | `--port <n>` (default 3000) |
| `setup` | First-run wizard (admin, provider, model, config) | `--username`, `--password`, `--provider`, `--model` |
| `model [provider/model]` | Show or set the default model | — |
| `fallback` | Automatic provider/model fallback chain (`llm.fallback`), tried in order when a model is unavailable | `list`, `add <provider> <model> [--base-url u]`, `remove <p> <m> --force`, `clear --force` |
| `route` | Criteria-based model selection (`llm.routing`) — pick a model by request criteria/tags | `list`, `add <provider> <model> [criteria...]`, `remove <p> <m> --force`, `clear --force` |
| `budget` | Per-user / per-model token & cost budgets (`budgets.rules`) — daily/monthly caps checked before each call | `list`, `add --user <id\|*> --model <glob\|*> --period daily\|monthly [--max-tokens N] [--max-cost USD]`, `remove <id> --force`, `usage [--user id] [--days N]`; `--json` |
| `selfextend` | Self-extending tools (dynamic tool synthesis) — **DISABLED by default** (`selfExtension`) | `status`, `enable`, `disable`, `list [state]`, `gaps`, `reflect [--no-build]`, `build <gap-id>`, `dismiss <gap-id>`, `hosts [add\|remove <host...>]`, `synthesize <cap...>`, `approve <id>`, `deny <id>`; `--json` |
| `tools` | Inspect/toggle tools; set the approval traffic light (§8.2) | `list`, `toolsets`, `enable <n>`, `disable <n>`, `state <tool> [green\|yellow\|red]` |
| `skills` | Manage skills | `list`, `view <n>`, `install <src>` |
| `schedule` | Scheduled tasks | `list`, `add --when "…"`, `edit <id>`, `pause`, `resume`, `run <id>`, `delete <id>` |
| `workflow` | Multi-agent workflows | `list`, `run <name> <input>` |
| `learn` | Inspect learning from runs (experience hints, auto-tuned routing, failure playbooks) | `stats [bucket]`, `hints <task…>`, `playbooks`; `--json`, `--limit <n>` |
| `config` | Inspect/edit config | `path`, `get <key>`, `set <key> <value>` |
| `gateway` | Messaging gateway & pairing | `status`, `start`, `pending`, `pair <CODE>` |
| `mcp` | MCP client/server helpers & curated presets (incl. 14 optional integrations) | `status` (default), `presets` (`--json`), `enable <preset>` (`--name`, `--connect`), `disable <server>`, `list`, `serve` |
| `acp` | Agent Client Protocol server for editors such as Zed (§10.10) | `serve [--user <name>]`, `info`, `methods`; `--json` |
| `lsp` | Language Server Protocol server for VS Code / Neovim / Zed (§10.10) | `serve [--user <name>]`, `info`, `methods`; `--json` |
| `user` | User admin (admin only) | `list`, `add`, `passwd`, `role`, `delete` |
| `token` | API tokens (shown once on create; §10.10) | `list`, `create <name> --scopes chat,mcp [--days N]`, `revoke <id>` |
| `audit` | Hash-chained audit log (admin) | `list` (filters), `verify` |
| `receipt` | Signed run receipts | `<runId\|receiptId>`, `list [--limit n] [--offset n] [--user name]`, `verify <runId\|receiptId>`; `--json` |
| `undo <runId\|receiptId>` | Revert a run's workspace file changes | `--force` (also restore files changed again since), `--json` |
| `autonomy` | Per-tool autonomy levels (changes need admin) | `list [--all] [--json]`, `mode off\|track\|enforce`, `pin <tool> <level>`, `reset <tool>` (a running `serve` picks up `mode`/`pin` after a restart) |
| `perms` | Permission profiles & effective policy | `list`, `show <personality>` |
| `addin` | Declarative add-ins | `list`, `scaffold <name>` |
| `plugins` | List loaded plugins | — |
| `wiki` | LLM Wiki (ingest/query/lint) | `init`, `status`, `ingest`, `query`, `lint` |
| `new <kind> <name>` | Scaffold an extension | `kind` ∈ tool\|skill\|workflow\|adapter\|plugin; `--lang` |
| `replay <runId>` | Re-play a recorded run | — |
| `proactive` | Event rules, digest and the companion daemon (§11.5) | `rules`, `events`, `digest`, `emit <source> <kind>`, `flush`, `poll`, `daemon`, `briefing` |
| `user-profile` | Your profile: expectations, preferences, learned facts | `show`, `reflect` |
| `backup` / `import` | Back up / restore the whole Mercury home as a `.mbak` archive | `--out f`, `--include-secrets`, `inspect <file>`; `import <file> [--force]` |
| `eval` | Built-in self-evaluation suite | `--tag`, `--json` |
| `import-agent [path]` | Import a Hermes agent/config (default `~/.hermes`) | — |
| `doctor` | Environment/config health check | — |
| `update` | Update Mercury: an npm install gets the new package, a git checkout runs `git pull --ff-only`, `npm install`, `npm run build`. Restart yourself afterwards (§1.9) | — |
| `help [topic]` | Help; with a topic prints that help doc | — |
| `version`, `-v` | Print the version (**mercury 6.8.0**) | — |

> **Version note.** This handbook documents the **Mercury Agent v6.8.0** release (every workspace
> `package.json` is `6.8.0`). `mercury version` resolves its string dynamically from the CLI
> package.json, so it reports **mercury 6.8.0** and tracks the release automatically. The full,
> always-current command list is `mercury help` (and `GUIDE.md` Appendix A).

## Appendix B — Data directory layout

Everything lives under `~/.mercury` (override with `MERCURY_HOME` or the `dataDir` config key):

```
~/.mercury/
├── config.yaml          # main configuration
├── .env                 # environment overrides loaded at startup
├── mercury.db           # SQLite (node:sqlite) with FTS5 full-text search
├── secret.key           # JWT signing key, mode 0600 — never commit or share
├── mcp.json             # MCP server definitions (hot-reloaded)
├── users/<userId>/      # MEMORY.md (curated memory) + USER.md (user model)
├── attachments/         # uploaded files
├── skills/              # installed / distilled skills
├── tools/               # custom + polyglot tools
├── voice/               # Mercury's own voice, only after `mercury voice install` (about 320 MB)
├── synth-tools/         # approved self-extended (synthesized) tool folders + .synth.json provenance
├── workflows/           # workflow definitions
├── plugins/             # plugins
├── adapters/            # gateway adapters
├── personalities/       # personality profiles
├── permissions/         # permission profiles (*.yaml)
├── addins/              # declarative add-ins
├── patterns/            # custom reasoning patterns
└── checkpoints/<sessionId>/<n>/   # session checkpoints for replay/rewind
```

Back up by copying the whole directory (stop the server first, or use a SQLite-aware snapshot for `mercury.db`). The database requires **Node ≥ 22.5** for the built-in `node:sqlite` module.

## Appendix C — Troubleshooting quick table

Run **`mercury doctor`** first — it checks Node version, data dir, config, providers and keys.

| Symptom | Cause | Fix |
|---|---|---|
| `node:sqlite` not found / DB won't open | Node older than 22.5 | Upgrade Node to ≥ 22.5 |
| "no provider" / agent can't answer | No LLM provider configured/enabled | `mercury setup`, or set a key env var (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `CHATLLM_API_KEY`) — matching providers auto-enable |
| `image_generate` throws "…not set" | Mock branches removed; no real backend configured | Configure the real provider key, or don't use the tool |
| Voice says "…not set" or "not installed" | No speech service has a key and Mercury's own voice is not downloaded | `mercury voice install` (works with every language model), or add an OpenAI or OpenRouter key |
| A run looks "stuck" | A sensitive tool is waiting for approval | `/approvals`, then `/approve <id>` |
| A run stops early / truncates | Hit a budget | Check `/usage` and `/api/budgets` |
| Port already in use | Another process on 3000 | `serve --port <n>` or free the port |
| `mcp.json` changes ignored | Invalid JSON | It hot-reloads — fix the JSON; check server logs / `mercury mcp list` |
| "ExperimentalWarning: SQLite…" | Expected with `node:sqlite` | Ignore, or set `NODE_NO_WARNINGS=1` |
| Want to try with no real provider | — | `MERCURY_ENABLE_MOCK=1` (**testing only**) |

## Appendix D — Glossary

| Term | Meaning |
|---|---|
| **Chat** | A conversation thread with Mercury (see also Session, Run) |
| **Session** | A stored conversation, searchable (SQLite + FTS5), per user |
| **Run** | One execution of the reasoning loop behind a single answer; fully recorded as events |
| **Pattern** | A reasoning strategy for a turn: `react`, `cot`, `plan-execute`, `reflexion`, `tot`, `self-consistency`, `critic` |
| **Toolset** | A named group of tools enabled/disabled together, including per platform |
| **Skill** | Procedural memory: a reusable, progressively disclosed how-to |
| **Adapter** | A gateway connector to a messaging platform |
| **Gateway** | The subsystem bridging external messaging platforms to the agent |
| **Pairing code** | A short code authorising an external chat identity as a Mercury user |
| **Jev** | A typed decision/judgment model used for small structured choices instead of a general LLM |
| **Reflection** | Post-run self-evaluation that records **lessons** and updates the user model |
| **Memory lesson** | A durable takeaway produced by reflection, surfaced in later runs |
| **Spotlighting** | Marking untrusted content so the model treats it as data, not instructions |
| **Path jail** | A filesystem sandbox limiting tool access to configured roots |
| **SSRF guard** | Web-fetch protection blocking private network ranges by default |
| **Budget** | A per-user/per-model token or cost limit, enforced per day or month |
| **Continuity** | How gateway sessions are grouped: `per-user` or `per-chat` |
| **MCP** | Model Context Protocol — Mercury is both an MCP client and an MCP server |
| **Polyglot tool** | A tool implemented in another language via the stdin/stdout protocol |
| **Blackboard** | A shared memory space multi-agent workflows coordinate through |
| **Checkpoint** | A saved session state enabling replay and rewind |
| **Canary** | A planted marker used to detect prompt-injection / exfiltration attempts |

## Appendix E — Where to go next (document map)

This handbook is the single entry point; these companion docs in the same `docs/` folder go deeper on one subject each. [`README.md`](README.md) in this folder indexes every document by audience (user / admin / developer).

| Document | Deep dive on |
|---|---|
| [`README.md`](README.md) | The documentation index — every doc, grouped by audience and task |
| [`GUIDE.md`](GUIDE.md) | The full reference manual (every config key, HTTP route) |
| [`EASY_START.md`](EASY_START.md) / [`QUICK.md`](QUICK.md) | Fast first-run paths |
| [`INSTALL_GUIDE.md`](INSTALL_GUIDE.md) | Installation in depth |
| [`PROVIDERS.md`](PROVIDERS.md) | Every LLM provider recipe |
| [`TOOLS.md`](TOOLS.md) | The tool catalogue (generated from the code: 127 tools, 25 toolsets) |
| [`PERMISSIONS.md`](PERMISSIONS.md) | Permission-profile merge semantics |
| [`SECURITY.md`](SECURITY.md) | The full threat model |
| [`RELIABILITY.md`](RELIABILITY.md) | Retries, circuit breakers, fallback |
| [`EXTENDING.md`](EXTENDING.md) / [`ARCHITECTURE.md`](ARCHITECTURE.md) | Building on and understanding Mercury |
| [`ADDINS.md`](ADDINS.md) | Declarative add-ins |
| [`WEB_UI.md`](WEB_UI.md) | The web UI panels |
| [`WIKI.md`](WIKI.md) | The LLM Wiki subsystem |
| [`COMPARISON.md`](COMPARISON.md) | How Mercury compares to other agents |
| [`../STATUS.md`](../STATUS.md) | **Exactly what has and hasn't been validated** |
| [`help/updates.md`](help/updates.md) | Updating Mercury (Settings panel, `mercury update`, restart per platform) |
| [`help/acp.md`](help/acp.md) / [`help/lsp.md`](help/lsp.md) / [`help/mcp.md`](help/mcp.md) | Editor and tool-protocol integration (ACP, LSP, MCP) |
| `help/` (and `help/de/`) | In-app help pages (English & German) |

---

*End of the Mercury Agent Handbook. Built for users, admins and developers alike — honest about what works, what's offline-tested, and what you'll need to wire up yourself. Welcome aboard.*
