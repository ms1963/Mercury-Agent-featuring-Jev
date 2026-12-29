# Mercury Agent — documentation index

Everything that documents Mercury, organized by **who you are** and **what you want to do**. Start in
the section that matches your role; the topics cross-link, so you can follow a thread into deeper
guides when you need to.

Mercury is a self-hosted, extensible agentic AI platform in TypeScript — a CLI, a web UI, 20 chat
gateways, multi-agent workflows, persistent memory, 124 built-in tools, and an MCP/ACP/LSP surface.
It needs a real LLM provider (OpenRouter, Ollama, LM Studio, any OpenAI-compatible API, or Anthropic);
there is no built-in model.

- **Two reference manuals** cover everything in one place; the audience sections below point into them:
  - [GUIDE.md](GUIDE.md) — the complete manual (every CLI command, config key, tool, endpoint and
    extension point), with a full CLI reference (Appendix A), configuration-key reference (Appendix B),
    HTTP-API reference (Appendix C) and data-directory layout (Appendix D).
  - [HANDBOOK.md](HANDBOOK.md) — a task-oriented companion that walks each subsystem end to end.
- **In-product help** mirrors the `docs/help/` topics: run `mercury help <topic>`, use `/help` in chat,
  or open the Help panel in the web UI. Every topic is available in English and German
  (`mercury help <topic>` honours `config.locale`).

---

## For users

Getting Mercury running, talking to it, and tuning its behaviour.

### Install & first run
- [EASY_START.md](EASY_START.md) — the gentlest path from zero to a first working chat.
- [INSTALL_GUIDE.md](INSTALL_GUIDE.md) — friendly, step-by-step install for non-technical users
  (install Node, connect ChatLLM/Abacus or Ollama, optionally enable Jev).
- [QUICK.md](QUICK.md) — a fast, plain-language quick start.
- [SETUP_GUIDE.md](SETUP_GUIDE.md) — the setup wizard (`mercury setup`) in depth.
- [PROVIDERS.md](PROVIDERS.md) — one-line setups for each supported LLM provider.
- Help: [`getting-started`](help/getting-started.md), [`auth`](help/auth.md).

### Chatting & sessions
- [WEB_UI.md](WEB_UI.md) — using the web UI instead of the CLI: start the server, sign in, and which
  panel replaces which command.
- The main views in German: [approval of a tool call](screenshots/de/tool-approval.png),
  [tools with their colours](screenshots/de/tool-states.png), [rules](screenshots/de/policy-as-code.png),
  [models and budgets](screenshots/de/budgets.png), [run replay](screenshots/de/run-replay.png). English:
  [the same files](screenshots/).
- Help: [`sessions`](help/sessions.md) (conversations, continue-in-chat), [`commands`](help/commands.md)
  (slash commands), [`models`](help/models.md) and [`route`](help/route.md) (per-session/per-request
  model selection), [`fallback`](help/fallback.md) (ordered provider/model fallback),
  [`voice`](help/voice.md) (speech in/out), [`aborted`](help/aborted.md) (stopping a run).

### Memory, learning & personalization
- Help: [`memory`](help/memory.md) and [`memory-graph`](help/memory-graph.md), external memory
  providers [`memory-mem0`](help/memory-mem0.md), [`memory-hindsight`](help/memory-hindsight.md),
  [`memory-supermemory`](help/memory-supermemory.md),
  [`profile`](help/profile.md) (your user profile / `USER.md`), [`learning`](help/learning.md)
  (experience hints, "What Mercury has learned"), [`distilling`](help/distilling.md) and
  [skills](help/skills.md) (self-distilled skills), [`insights`](help/insights.md),
  [`journey`](help/journey.md).

### Automation & tools you can drive
- Help: [`scheduler`](help/scheduler.md) (natural-language and cron schedules, one-shots, anchored
  intervals, editing schedules), [`tools`](help/tools.md) (enabling/disabling tools, running them),
  image generation and PPTX/office generation tools (see [TOOLS.md](TOOLS.md)),
  [`workflows`](help/workflows.md).
- Reference: [TOOLS.md](TOOLS.md) — the complete catalogue of all 124 built-in tools.

### Approvals & guardrails you will see
- Help: [`security`](help/security.md) — the per-tool **traffic-light approval model**
  (GREEN = auto-run, YELLOW = ask first, RED = never) and how an approval prompt works in chat and the
  web UI. `exec` tools and `delete_file` default to RED.

### Keeping Mercury up to date
- Help: [`updates`](help/updates.md) — both paths: **Settings → Updates** self-update (admin) and the
  CLI `mercury update`, plus how the restart works on a server vs. a Mac.
- [CHANGELOG.md](../CHANGELOG.md) — what changed in each release.

---

## For developers

Extending Mercury and calling it from your own code.

### Extending the agent
- [EXTENDING.md](EXTENDING.md) — the canonical extension guide: skills, tools, personalities,
  polyglot tools, add-ins, permission profiles, workflows.
- [ADDINS.md](ADDINS.md) — the declarative Add-In system: drop tools, personalities and permission
  profiles into `<dataDir>/addins/` with an `addin.yaml` manifest, no source edits; `mercury addin`.
- Help: [`extending`](help/extending.md), [`selfextend`](help/selfextend.md) (self-extending tools),
  [`plugins`](help/plugins.md).

### Skills
- Help: [skills](help/skills.md) — the `skills/<name>/SKILL.md` format (agentskills.io frontmatter +
  Markdown), bundled examples, `mercury skills`/`mercury new skill`, and self-distilling skills.
- The 12 bundled skills in [`../skills/`](../skills) follow the
  [agentskills.io best practices](https://agentskills.io/skill-creation/best-practices): a numbered
  procedure, a Gotchas/guardrails section, an explicit output template, and (for web/mail skills)
  untrusted-content and anti-fabrication guardrails. `metadata.version` tracks each skill's revision.

### Tools
- [TOOLS.md](TOOLS.md) — the full built-in tool catalogue (auto-generated from source).
- Help: [`tools`](help/tools.md). New built-ins live in `packages/tools/src/builtin/*`; register them
  via `defineTool` and set their default traffic-light state (GREEN/YELLOW/RED). See
  [EXTENDING.md](EXTENDING.md) for the walk-through.

### LLM providers, routing & reliability
- Help: [`models`](help/models.md), [`route`](help/route.md), [`fallback`](help/fallback.md),
  [`moa`](help/moa.md) (mixture-of-agents).
- [RELIABILITY.md](RELIABILITY.md) — circuit breaker, saga/compensation, retry/backoff, TTL cache and
  single-flight, with the `llm.circuitBreaker` config keys. Providers and the config loader live in
  `packages/core/src/llm/*` and `packages/core/src/config/load.ts`.

### Configuration
- [GUIDE.md](GUIDE.md) Appendix B — the full configuration-key reference. Set keys with
  `mercury config set <key> <value>` (values are JSON-coerced) or the Settings panel.

### MCP, ACP & LSP — connecting Mercury to other tools and editors
- Help: [`mcp`](help/mcp.md) — Mercury as an MCP **client** (external servers become tools) and
  **server** (`/mcp` streamable HTTP with scoped tokens, or `mercury mcp serve` over stdio), curated
  connector presets, and the macOS **ppt-mcp** PowerPoint setup.
- Help: [`acp`](help/acp.md) — the **Agent Client Protocol** server (`mercury acp serve`) that lets
  editors such as **Zed** open a session and drive the agent. Includes the Zed `agent_servers` config.
- Help: [`lsp`](help/lsp.md) — the **Language Server Protocol** server (`mercury lsp serve`) for
  LSP-capable editors (VS Code, Neovim, Zed).
- Help: [`integrations`](help/integrations.md), [`hooks`](help/hooks.md) (lifecycle hooks),
  [`bundles`](help/bundles.md), [`teams`](help/teams.md).

### Calling Mercury from your own programs (HTTP API)
- [GUIDE.md](GUIDE.md) Appendix C — the full HTTP-API reference. In short:
  1. `POST /api/auth/login` to get a JWT, **or** create a scoped API token
     (`mercury token create <name> --scopes <...>`) and send `Authorization: Bearer <token>`.
  2. `POST /api/chat` to run a turn (JSON response or an SSE stream); manage conversations via
     `/api/sessions`.
  3. Admin/management routes (users, tokens, budgets, skills, tools, schedules, memory, MCP, …) live
     under `/api/*` and require the matching scope or the `admin` role.
  4. The update endpoints — `GET /api/version/latest`, `GET /api/update/status`,
     `POST /api/update`, `GET /api/update/progress` — drive the self-update flow.
- The gateway/webhook surface (`GET`/`POST /webhooks/:name`, `GET /metrics`) is in
  `packages/server/src/routes/integration.ts`; the chat/auth/session surface is in
  `packages/server/src/routes/core.ts`; the management surface is in
  `packages/server/src/routes/manage.ts`.

### Architecture & contributing
- [ARCHITECTURE.md](ARCHITECTURE.md) — the monorepo (`packages/{cli,core,gateway,mcp,runtime,server,tools}`),
  subsystems and extension points.
- [COMPARISON.md](COMPARISON.md), [GAPS.md](GAPS.md) — honest feature comparison and capability gaps.
- [../CONTRIBUTING.md](../CONTRIBUTING.md), [../CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md),
  [../STATUS.md](../STATUS.md) (tested-vs-untested status of every subsystem in the current release).
- [../CHANGELOG.md](../CHANGELOG.md) (what changed in each release) and
  [CHANGELOG_DETAILS.md](CHANGELOG_DETAILS.md) (the detailed change history and test records, including
  every "GAPS §2..." entry). These two are the only documents that describe older versions.
- Help: [`debugging`](help/debugging.md), [`console`](help/console.md), [`logs`](help/logs.md),
  [`replay`](help/replay.md), [`evals`](help/evals.md), [`prompt-size`](help/prompt-size.md),
  [`migrate`](help/migrate.md), [`completion`](help/completion.md).

---

## For administrators

Deploying, securing and operating Mercury for a team.

### Deployment & setup
- [GUIDE.md](GUIDE.md) Part I–II — installation and deployment. `mercury serve` starts everything in
  one process (REST/SSE API, web UI, scheduler, gateway, `/mcp`) on port 3000.
- Runtime layout: `MERCURY_HOME` sets the home; runtime data lives in `~/.mercury` (config, database,
  per-user `users/<userId>/USER.md`, workspace, skills). See [GUIDE.md](GUIDE.md) Appendix D.
- Containers: the repository ships a `Dockerfile` and `docker-compose.yml` (persistent `/data` volume).
- systemd: `deploy/mercury.service` is a hardened unit (`ProtectSystem=strict`, `PrivateTmp`,
  `NoNewPrivileges`). The self-update flow adds a separate unsandboxed `mercury-update` path/service
  pair that performs the git/npm/build and restarts the main service — see [`updates`](help/updates.md).

### Security & guardrails
- [SECURITY.md](SECURITY.md) — the security model: scrypt + JWT, scoped API tokens, RBAC, layered
  prompt-injection guardrails, path jail, SSRF guard, secret redaction and the hash-chained audit log.
- [PERMISSIONS.md](PERMISSIONS.md) — per-agent/personality permission profiles and the
  effective-policy merge (intersection / most-restrictive) semantics; `mercury perms`.
- Help: [`security`](help/security.md) — the per-tool traffic-light approvals (GREEN/YELLOW/RED), the
  code-execution approval gate, and the RED defaults for `exec` tools and `delete_file`.
- [../SECURITY.md](../SECURITY.md) — the project's security policy (reporting).

### Users, policies & budgets
- Manage users (`/api/users`, `mercury user`), scoped API tokens (`/api/tokens`,
  [`secrets`](help/secrets.md), `mercury token`), and per-user/model token & cost budgets
  (`/api/budgets`, `mercury budget`). See [GUIDE.md](GUIDE.md) Part IV.
- Per-user data: `~/.mercury/users/<userId>/USER.md` and a per-user workspace.

### Operating
- Help: [`gateway`](help/gateway.md) (the 20 chat adapters, pairing, triage),
  [`backup`](help/backup.md) (archive/restore), [`migrate`](help/migrate.md),
  [`logs`](help/logs.md), [`insights`](help/insights.md).
- Observability: `GET /metrics` (Prometheus, when enabled), the audit log (`GET /api/audit`,
  `mercury audit`), and [GUIDE.md](GUIDE.md) Part IX.
- Updates: [`updates`](help/updates.md) — rolling the deployment forward from the Settings panel or
  the CLI.

---

## Full help-topic list

Run `mercury help <topic>` (or open the Help panel). Topics (English + German):

`aborted` · `acp` · `auth` · `backup` · `bundles` · `commands` · `completion` · `console` ·
`debugging` · `distilling` · `evals` · `extending` · `fallback` · `gateway` · `getting-started` ·
`hooks` · `insights` · `integrations` · `journey` · `learning` · `logs` · `lsp` · `mcp` ·
`memory` · `memory-graph` · `memory-hindsight` · `memory-mem0` · `memory-supermemory` · `migrate` · `moa` ·
`models` · `plugins` · `profile` · `project` · `prompt-size` · `replay` · `route` · `scheduler` · `secrets` · `security` ·
`selfextend` · `sessions` · `skills` · `teams` · `tools` · `updates` · `voice` · `workflows`
