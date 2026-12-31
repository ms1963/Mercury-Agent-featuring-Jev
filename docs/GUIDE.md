![Mercury Agent](../assets/mercury_agent.png)

# ☿ Mercury — The Complete Guide

**For Users, Developers and Administrators.**

This is the full reference for installing, deploying, configuring, administrating, using, changing
and extending Mercury. It is written to be exhaustive: every CLI command, every configuration key,
every built-in tool, every HTTP endpoint and every extension point is covered here or in the linked
companion documents ([ARCHITECTURE.md](ARCHITECTURE.md), [SECURITY.md](SECURITY.md),
[EXTENDING.md](EXTENDING.md), [PROVIDERS.md](PROVIDERS.md), [COMPARISON.md](COMPARISON.md), and the
topic files in [`docs/help/`](help/)).

> **How Mercury goes beyond the Hermes-parity baseline** — a self-evaluation harness (`mercury eval`),
> resilient provider calls (jittered exponential-backoff retries + fallback), and per-run token/cost
> accounting — is laid out, honestly scoped and tested-vs-untested, in [COMPARISON.md](COMPARISON.md).

> **Honest-status note.** Mercury's seven packages compile, and `npm install && npm run build && npm test`
> runs **about 3,000 tests offline in about 155 files** with the deterministic offline mock LLM. Against real services these parts were run: the agent loop (Abacus
> RouteLLM and OpenRouter), the Jev decision API, Telegram, webhook, email, IRC and Matrix (the last four with local servers), speech and transcription
> through OpenRouter, Docker isolation, the self-update and the self-hosted memory providers. **Not** run against the
> real service: the other chat platforms, direct Anthropic and direct OpenAI, SearXNG and Brave search, the
> Playwright browser backend and image generation. The list with dates is in [STATUS.md](../STATUS.md), sections
> 0 and 2. Where a feature has only been run against a mock, this guide says so.
>
> **No mocks for integrations.** The runtime contains no stand-ins for external services: gateway adapters use the
> real `FetchTransport` (the test-only `MockTransport` is in `tests/mock-transport.ts`), and search, weather, image,
> STT and TTS **require real configuration and fail explicitly** without it. The deterministic **mock LLM and mock
> decision provider are available only** behind `MERCURY_ENABLE_MOCK=1`, the single escape hatch the test suite
> depends on, never for production.

---

## How to use this guide

Read the part that matches your role; the parts are self-contained but cross-reference each other.

| If you are… | Start with | Then read |
|---|---|---|
| **A user** (chatting, using tools, skills, scheduler) | Part I (Install), Part V (Using) | Part VI (Tools), Appendix A (CLI), Appendix E (Troubleshooting) |
| **An administrator** (deploying, user management, security) | Part I–II, Part IV (Admin) | Part III (Config), Part X (Security), Appendix B (Config keys) |
| **A developer** (changing or extending Mercury) | Part VIII (Extending), Part XI (Architecture) | Part VII (Decisions), Part IX (Observability), Appendix C (HTTP API) |

### Table of contents

- **Part I — Installation**
- **Part II — Deployment**
- **Part III — Configuration**
- **Part IV — Administration**
- **Part V — Using Mercury**
- **Part VI — Tools reference**
- **Part VII — The decision engine (Jev)**
- **Part VIII — Changing & extending Mercury**
- **Part IX — Observability & debugging**
- **Part X — Security model**
- **Part XI — Architecture for developers**
- **Appendix A — Full CLI reference**
- **Appendix B — Full configuration key reference**
- **Appendix C — Full HTTP API reference**
- **Appendix D — Data directory layout**
- **Appendix E — Troubleshooting & `mercury doctor`**
- **Appendix F — Glossary**

---

## What Mercury is

Mercury is a **self-hosted, extensible agentic AI platform** written in TypeScript (Node.js 22+,
ESM, an npm-workspaces monorepo). In one process it provides:

- a **CLI** and interactive **REPL** (`mercury`),
- a **web UI** (a no-build single-page app) and a **REST + SSE HTTP API**,
- **chat-platform gateways** (20 adapters: Telegram, Discord, Slack, WhatsApp, Facebook, X, LinkedIn, Signal, Matrix,
  Mattermost, Teams, IRC, Email, SMS, Home Assistant, RSS, webhook, webchat, CLI, plus a read-only calendar source),
- **multi-agent workflows**, **persistent memory**, **skills**, **124 built-in tools** plus
  polyglot (any-language) tools,
- an **MCP** client *and* server,
- a **scheduler**, **voice** (STT/TTS), and a full **security** stack (RBAC, API tokens, budgets,
  prompt-injection guardrails, path jail, SSRF guard, audit log).

It targets **feature parity with Hermes Agent** and adds a typed **decision engine (Jev)** that
routes models, classifies prompt-injection risk, gates tool approvals, triages inbound chat
messages and drives reflection. **Jev is entirely optional** — every decision degrades gracefully
to your configured LLM or to a built-in heuristic.

**Mercury has no built-in model.** Before it can answer anything you must point it at one real LLM
provider — ChatLLM/RouteLLM (Abacus.AI), OpenRouter, Ollama, LM Studio, Anthropic, or any
OpenAI-compatible endpoint (see Part III and [PROVIDERS.md](PROVIDERS.md)).

### The seven packages

| Package | Role |
|---|---|
| `@mercury/core` | Config, DB, auth, LLM, decision engine, agent, memory, skills, workflows, scheduler, security |
| `@mercury/tools` | Built-in tools, terminal/browser backends, polyglot loader, `execute_code` sandbox |
| `@mercury/mcp` | MCP client manager and Mercury-as-MCP-server |
| `@mercury/gateway` | Gateway controller and the 20 built-in adapters |
| `@mercury/runtime` | Composition root — `createMercury()` wires every service together |
| `@mercury/server` | Fastify REST/SSE API, webhooks, `/mcp`, `/metrics`, static web UI |
| `@mercury/cli` | The `mercury` binary (REPL, subcommands, scaffolding) |

Dependency direction: `cli, server → runtime → {tools, mcp, gateway} → core`. `core` depends only
on `zod`, `yaml` and Node built-ins (including `node:sqlite`).


---

# Part I — Installation

## 1.1 Requirements

- **Node.js ≥ 22.5.0**, except with a package manager, which brings it along. Mercury uses the built-in `node:sqlite` module, which only exists from
  Node 22.5. Check with `node -v`. (`node:sqlite` is still marked *experimental* in Node 22; Mercury
  works with it but you will see an experimental-feature warning on start — this is expected.)
- **npm** (bundled with Node) and `git` for an install from source. A POSIX shell for `install.sh`.
- Roughly 500 MB of disk for `node_modules` and the build output; the runtime footprint is small.
- **Optional at install time, required to actually answer:** one LLM provider (cloud key or a local
  Ollama/LM Studio). You can install first and configure the provider afterwards.
- **No database server needed** — Mercury stores everything in a single SQLite file in its data
  directory.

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
the install page. The Windows files are not signed: `mercury` starts at once
in a terminal, but after a double click Windows asks whether you trust the file.

### From source


```bash
git clone <this repo> mercury && cd mercury
npm install          # installs workspace deps for all 7 packages
npm run build        # tsc project references → each package's dist/
```

`npm run build` runs `tsc -b packages/cli packages/server`, which transitively builds every package
via TypeScript project references. After it finishes you can run the binary directly:

```bash
node packages/cli/dist/bin.js version      # → "mercury 6.8.0"
node packages/cli/dist/bin.js doctor       # environment check (see Appendix E)
```

> **esbuild postinstall warning.** The root `package.json` now pre-approves esbuild's postinstall
> script (`"allowScripts": { "esbuild": true }`), so clean installs are silent on npm versions that
> gate build scripts. On older npm you may still see a one-line "script was not approved" notice — it
> is harmless; the build and tests run regardless.

## 1.3 Install the global `mercury` binary

`install.sh` builds the project and `npm link`s a global `mercury` command so you can type
`mercury …` from anywhere instead of `node packages/cli/dist/bin.js …`:

```bash
./install.sh
mercury version
```

> **Status:** `install.sh` is provided but has **not been run in the test environment**. If `npm link`
> fails for permissions reasons on your system, either run it with appropriate privileges or keep
> using `node packages/cli/dist/bin.js`. Throughout this guide, `mercury <cmd>` and
> `node packages/cli/dist/bin.js <cmd>` are interchangeable.

## 1.4 Install with Docker

```bash
docker compose up -d        # builds the image and runs the server; data persists in the mercury-data volume
```

The repository ships a `Dockerfile` and a `docker-compose.yml` (which declares a named volume
`mercury-data` mounted at the data directory). See Part II for details.

**Offline voice in the container.** The default image is slim and does **not** bundle the offline
voice engines. For in-container offline STT/TTS, build the voice-enabled image — it ships `ffmpeg`,
`whisper` and `piper` (larger, as it includes CPU PyTorch):

```bash
docker compose --profile voice up -d --build mercury-voice   # or: docker build -f Dockerfile.voice -t mercury-agent:voice .
```

## 1.5 First-run setup

Mercury needs (a) an admin account and (b) one LLM provider before it can answer. Two ways:

**Interactive wizard:**

```bash
mercury setup
```

This prompts for an admin username and password, walks you through selecting and wiring an LLM
provider, and asks where shell commands and code run: *Execution (isolated|host)*. `isolated` (the
default) runs `terminal`/`process_start`/`execute_code` in Docker containers and needs a
running Docker daemon (Docker Desktop on macOS/Windows); without one those tools refuse to run. `host`
runs them directly on this machine. Run `mercury doctor` afterwards to confirm the
environment and the effective execution backends.

**Non-interactive (scripts, CI, containers):**

```bash
mercury setup --username admin --password '<pw>' --provider ollama --model ollama/llama3.1 \
  --execution isolated        # or: --execution host (no Docker; commands run on this machine)
```

Alternatively, start the server and register the first account through the web UI — **the first
account that registers automatically becomes the admin** (see Part IV).

Configure at least one provider before chatting. The quickest paths (full matrix in Part III and
[PROVIDERS.md](PROVIDERS.md)):

```bash
# Local, no API key — run Ollama or LM Studio first, then:
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury model ollama/llama3.1

# Or a cloud key in the data-dir .env:
echo 'CHATLLM_API_KEY=s2-...'     >> ~/.mercury/.env   # Abacus.AI ChatLLM / RouteLLM
mercury model chatllm/route-llm
# …or OPENROUTER_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY
```

Copy the documented starting templates if you want them:
[`.env.example`](../.env.example) → `~/.mercury/.env`, and
[`mercury.example.yaml`](../mercury.example.yaml) → `~/.mercury/config.yaml`.

## 1.6 Verify the installation

```bash
mercury doctor                               # checks Node version, data dir, config, providers, keys
MERCURY_ENABLE_MOCK=1 mercury chat "hello"   # offline smoke test (no provider needed) → "Echo: hello"
npm test                                     # run the vitest suite (1060+ tests, offline)
```

The mock provider is **disabled in normal operation**; it is enabled only when
`MERCURY_ENABLE_MOCK=1` is set, and is meant for offline development and the test suite — not for
real use.


---

# Part II — Deployment

Mercury is a **single process** backed by a SQLite file. There is no separate database, cache or
queue to run. Deployment is therefore "run one Node process, keep it alive, and (optionally) put TLS
in front of it".

## 2.1 Running the server

```bash
mercury serve                 # defaults to host 0.0.0.0, port 3000
mercury serve --port 8080
```

`mercury serve` starts **everything** in one process: the HTTP REST/SSE API, the static web UI, the
**scheduler**, the **gateway** (if enabled in config), and the **MCP endpoint** at `/mcp`. Open
`http://<host>:3000` for the web UI; the API lives under `/api` (Appendix C).

Bind address and port come from `server.host` / `server.port` (overridable with `--port`). To
advertise an external URL (used for building absolute links, webhooks, etc.) set `server.publicUrl`.

## 2.2 Environment variables

| Variable | Effect |
|---|---|
| `MERCURY_HOME` | Overrides the data directory (default `~/.mercury`). Everything — DB, config, secrets, attachments, extensions — lives here. |
| `MERCURY_ENABLE_MOCK=1` | Enables the deterministic mock LLM/decision providers. **Never set this in production.** |
| `OPENAI_API_KEY` | Auto-enables the `openai` provider and is read by it. |
| `ANTHROPIC_API_KEY` | Auto-enables the `anthropic` provider. |
| `OPENROUTER_API_KEY` | Auto-enables the `openrouter` provider **and** the optional Jev decision model. |
| `CHATLLM_API_KEY` / `ABACUS_API_KEY` | Auto-enables the `chatllm` (Abacus.AI RouteLLM) provider. |
| any `apiKeyEnv` you name | For `openai-compatible` providers, the env var you set as `apiKeyEnv` holds that endpoint's key. |

API keys belong in `$MERCURY_HOME/.env` or the process environment — **never in `config.yaml`**
(which may be shared or committed). Log verbosity is controlled by the `logLevel` config key
(`debug|info|warn|error|silent`) or the `debug` flag.

## 2.3 systemd (Linux hosts)

The repo ships a hardened unit at [`deploy/mercury.service`](../deploy/mercury.service). The standard
pattern (adapt paths to your install):

```ini
[Unit]
Description=Mercury agent server
After=network-online.target
Wants=network-online.target

[Service]
User=mercury
WorkingDirectory=/opt/mercury
Environment=MERCURY_HOME=/var/lib/mercury
ExecStart=/usr/bin/node /opt/mercury/packages/cli/dist/bin.js serve
Restart=on-failure
RestartSec=3
# hardening (see the shipped unit for the full set): NoNewPrivileges, ProtectSystem=strict,
# ProtectHome, PrivateTmp, a writable path only for the data dir, etc.

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mercury
journalctl -u mercury -f           # logs
```

> **Status:** `deploy/mercury.service` has **not been run** in the test environment; it is provided
> as a hardened starting point.

## 2.4 Docker / Compose

```bash
docker compose up -d          # build + run; persists the data dir in the mercury-data volume
docker compose logs -f
docker compose down           # stop (the volume — your data — survives)
```

The `Dockerfile` builds all packages and runs `serve`; `docker-compose.yml` mounts a named volume
`mercury-data` at the data directory so your DB, config and secrets persist across container
restarts. Pass provider keys via the compose `environment:` block or an `env_file:` — do not bake
them into the image. For offline voice inside the container, build the voice-enabled image
(`Dockerfile.voice`, compose profile `voice`) as shown in §1.4; it adds `ffmpeg` + `whisper` +
`piper` and keeps whisper's model cache on the `mercury-data` volume.

## 2.5 Reverse proxy & TLS

Put Mercury behind a reverse proxy (nginx, Caddy, Traefik) terminating TLS whenever it is reachable
from a network. Requirements:

- **Proxy the upstream on its bound port** (default 3000).
- **Allow Server-Sent Events** — `/api/chat` (streaming), `/api/runs/:id/events`, `/api/events` and
  the debug stream are long-lived SSE responses. Disable proxy buffering for them
  (`proxy_buffering off;` in nginx) and allow long read timeouts.
- **Forward the `Host`/`X-Forwarded-Proto` headers** and set `server.publicUrl` to the external URL.
- The webhook endpoints (`/webhooks/:name`) must be reachable by the chat platforms that call them
  (Slack, generic webhook adapter, etc.); Telegram uses long polling and needs no inbound route.

A minimal nginx location block:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;          # required for SSE streaming
    proxy_read_timeout 3600s;
}
```

## 2.6 Rate limiting & body size

Mercury has a built-in **SQLite-backed** per-client fixed-window rate limiter: `server.rateLimit`
(default 300 requests / 60 000 ms). Counters live in the same `mercury.db` (a `rate_limits` table),
so they survive restarts and are shared across all requests in the process. Request bodies are capped at `server.maxBodyBytes` (default
30 MB); uploaded attachments are capped separately at `attachments.maxBytes` (default 25 MB).

## 2.7 Scaling limits (read before you deploy at scale)

Per [STATUS.md](../STATUS.md), the current architecture is deliberately single-node:

- **Single process + SQLite** (`node:sqlite`, still experimental in Node 22). **No horizontal
  scaling** — do not run multiple instances against the same DB file.
- **The rate limiter is SQLite-backed** (persistent, shared across the process), but it is still
  **single-host** — its counters are not shared across replicas. Cross-host limiting needs an
  external store (Redis/Postgres).
- Suitable for a team / personal / single-host deployment. For higher load, scale **up** (a bigger
  host) rather than out, and keep the data directory on fast local storage.

## 2.8 Backups

Back up the **entire data directory** (`$MERCURY_HOME`, default `~/.mercury`) — it contains the
SQLite database (`mercury.db`), the JWT signing key (`secret.key`), user memory files, attachments
and all your extensions. A consistent snapshot while the server is stopped is simplest; for a live
backup, copy `mercury.db` with a SQLite-aware tool. See Appendix D for the full layout.


---

# Part III — Configuration

## 3.1 How configuration is layered

Configuration is resolved from four sources, **lowest priority first**:

```
built-in defaults  <  config file (config.yaml)  <  environment variables  <  CLI flags
```

Every key has a sensible default (defined by the zod schema in
`packages/core/src/config/schema.ts`), so an **empty config file yields a working setup** once one
LLM provider is configured. You only ever need to set the keys you want to change.

- **Config file:** `$MERCURY_HOME/config.yaml` (default `~/.mercury/config.yaml`). YAML or JSON.
- **Secrets:** `$MERCURY_HOME/.env` (API keys only — never put keys in `config.yaml`).
- **Environment:** process env overrides the file (notably the provider `*_API_KEY` vars).
- **CLI flags:** e.g. `--model`, `--port` override everything for that invocation.

## 3.2 Managing config from the CLI

```bash
mercury config path                 # print the resolved config file path
mercury config get llm.defaultModel # read one key (dotted path)
mercury config get                  # dump the whole resolved config
mercury config set agent.pattern plan-execute
mercury config set server.port 8080
# Nested objects take a JSON value:
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury config set budgets.rules '[{"user":"*","period":"daily","maxTokens":500000}]'
```

Keys are dotted paths into the schema. Object/array values are passed as JSON strings. You can also
edit `config.yaml` directly and restart. Some files (`mcp.json`) hot-reload without a restart.

## 3.3 Configuration sections at a glance

The complete, every-key-with-default reference is **Appendix B**. The top-level sections are:

| Section | Purpose |
|---|---|
| top-level | `dataDir`, `locale` (`en`/`de`), `logLevel`, `debug` |
| `server` | host, port, publicUrl, rate limit, max body size |
| `auth` | token TTL, open-registration toggle |
| `llm` | providers, model profiles, default model, retries, timeout |
| `router` | model-routing weights, rules, fallback chain, use-of-decisions, top-k |
| `budgets` | per user × model × period token/cost limits, admin bypass |
| `decision` | Jev engine: provider mode, Jev endpoint, thresholds, which decisions it drives |
| `agent` | pattern, iteration/subagent/depth limits, personality, temperature, compression |
| `memory` | char limits, recall-k, embeddings provider, external memory provider (`memory.external.*`) |
| `skills` | skill dirs, auto-create, min tool-calls to form a skill |
| `reflection` | post-run lessons, user-model updates |
| `tools` | disabled tools/toolsets, per-platform toolsets, approvals, path jail, terminal/web/browser/image backends, execute_code limits |
| `mcp` | external MCP servers (client) and the built-in MCP server endpoint |
| `gateway` | enable, continuity, pairing, triage, per-platform adapters |
| `scheduler` | enable, tick interval, max retries |
| `attachments` | max size, allowed kinds, optional AV scan command |
| `voice` | STT/TTS/wake-word providers |
| `security` | injection toggles, secret/PII redaction, audit |
| `observability` | event recording, OTLP endpoint, Prometheus metrics |
| `wiki` | LLM Wiki — enable, directory, schema file, stub threshold, matching pages in every answer |
| `addins` | declarative Add-In discovery — enable, directory |
| `permissions` | per-agent/personality permission-profile directory |
| `autonomy` | Earned Autonomy: mode off/track/enforce, default and maximum level, promotion threshold, pins, undo retention, receipt evidence length |
| `plugins`, `hooks` | plugin module list, event hooks (log/webhook) |

## 3.4 Configuring LLM providers

Model ids are always `"<provider>/<model>"`. Set the active model with `mercury model <id>`, the
`llm.defaultModel` key, or `/model` in chat. Leaving `llm.defaultModel: auto` lets the router pick
among every configured provider.

Supported provider `type`s: `openai`, `anthropic`, `openrouter`, `chatllm`, `ollama`, `lmstudio`,
`openai-compatible`, and `mock` (gated behind `MERCURY_ENABLE_MOCK=1`).

**Auto-enabling by environment key** — set the key in `~/.mercury/.env` and the provider needs no
config entry at all:

| Env key | Provider auto-enabled | Example model id |
|---|---|---|
| `CHATLLM_API_KEY` / `ABACUS_API_KEY` | `chatllm` (Abacus.AI RouteLLM) | `chatllm/route-llm`, `chatllm/gpt-4o-mini`, `chatllm/claude-sonnet-4-5` |
| `OPENROUTER_API_KEY` | `openrouter` (+ optional Jev) | `openrouter/openai/gpt-4o-mini` |
| `OPENAI_API_KEY` | `openai` | `openai/gpt-4o-mini` |
| `ANTHROPIC_API_KEY` | `anthropic` | `anthropic/claude-sonnet-4-5` |

**Local providers** (no key): run Ollama (`http://localhost:11434/v1`) or LM Studio
(`http://localhost:1234/v1`), enable them in config, and use `ollama/<model>` / `lmstudio/<model>`.

**Any OpenAI-compatible endpoint** (vLLM, LocalAI, Together, Groq, Azure OpenAI, …):

```bash
mercury config set llm.providers.myapi '{"type":"openai-compatible","baseUrl":"https://host/v1","apiKeyEnv":"MYAPI_KEY","enabled":true}'
echo 'MYAPI_KEY=...' >> ~/.mercury/.env
mercury model myapi/<model>
```

`apiKeyEnv` names the env var holding the key (preferred over an inline `apiKey`); `headers` adds any
extra headers; `baseUrl` points at the endpoint. Full per-provider recipes, including Anthropic-
compatible gateways and ChatLLM base-URL overrides, are in [PROVIDERS.md](PROVIDERS.md).

### Model profiles and the router

Optionally declare `llm.models[]` profiles so the **router** can filter by capability and score by
cost/latency/quality. Each profile carries: `id`, `tags[]`, `quality` (0–1), `costPer1MInput/Output`,
`latencyMs`, `contextWindow`, `maxOutputTokens`, `params`, capability flags (`tools`, `vision`, `audio`,
`json`) and `enabled`. `maxOutputTokens` limits the length of one answer. `params` holds the `temperature`
of the model and any other field of the provider's API; both are sent with every request to the model.
`mercury help models` explains them with an example.
The router resolves a model as: **explicit model > `router.rules` (regex/tags) > capability filter >
weighted score (`router.weights`) > optional Jev choice among top-k > `router.fallback` chain on
error**. Turn routing off with `router.enabled: false` to always use `llm.defaultModel`.

## 3.5 Secrets & `.env`

Put all API keys in `$MERCURY_HOME/.env` (or the process environment). Never in `config.yaml`.
Keep the data directory private — it also holds `secret.key` (the JWT signing key) and the database.
Secrets are redacted from logs and tool output by default (`security.redactSecrets: true`).


---

# Part IV — Administration

This part is for the person who runs the Mercury instance. See Part X for the full security model.

## 4.1 Users & roles (RBAC)

- **The first registered account becomes `admin`;** every later sign-up is a `user`.
- Each user's sessions, memory and runs are **scoped to that user**. Admin-only capabilities (user
  management, config changes, gateway pairing, audit log, viewing all insights) are enforced per
  route and per command.

CLI user management (admin):

```bash
mercury user list
mercury user add <username>           # create a user
mercury user passwd <username>        # reset a password
mercury user role <username> admin    # promote/demote (admin | user)
mercury user delete <username>
```

The same actions exist in the web **Users** panel.

## 4.2 Lock down registration

After you have created the admin (and any other accounts), close open sign-ups:

```bash
mercury config set auth.allowRegistration false
```

New users then can only be created by an admin.

## 4.3 API tokens & scopes

Prefer scoped, expiring **API tokens** over admin JWTs for integrations (CI, scripts, MCP clients).
Tokens are `mrc_…` strings, stored only as SHA-256 hashes, with optional expiry and scopes.

```bash
mercury token list
mercury token create ci --scopes chat,mcp      # prints the token ONCE — copy it now
mercury token revoke <id>
```

Available scopes: `chat, agent, workflow, memory, skills, tools, schedule, mcp, admin, read, *`.
The `/mcp` endpoint requires a token with the `mcp` scope, and each MCP tool additionally requires
its matching scope (`agent`, `workflow`, `memory`, `skills`, `schedule`); built-in tools are exposed
over MCP as `mercury_<name>` only when the token has the `tools` scope.

Session JWTs are HS256, signed with the random key in `$MERCURY_HOME/secret.key`, lifetime
`auth.tokenTtlHours` (default 168 hours = 7 days).

## 4.4 Token & cost budgets

Stop runaway loops and cap spend with **budgets** — per `user × model × period` limits on tokens
and/or cost, checked before (estimate) and after (actual) each LLM call. When a cap would be
exceeded the call is refused with a `BudgetExceededError`.

The easiest way to manage them is the **`mercury budget`** command:

```bash
# everyone, all models, 2M tokens/day
mercury budget add --user '*' --model '*' --period daily --max-tokens 2000000
# one user, one provider, $50/month
mercury budget add --user alice --model 'openai/*' --period monthly --max-cost 50
# cap Mercury's own auxiliary/background calls (the special "system" user)
mercury budget add --user system --period daily --max-cost 1

mercury budget list                     # every rule (config + stored) with current period usage
mercury budget list --json
mercury budget usage --user alice --days 7   # recorded ledger usage, grouped by day & model
mercury budget remove bud_ab12cd34 --force   # delete a stored rule by id
```

Each rule: `user` (id or `*` for everyone, or the special `system` user for auxiliary calls),
`model` (id or glob, or `*`), `period` (`daily`|`monthly`), and at least one of `maxTokens` /
`maxCost` (USD). Rules added with `mercury budget add` are stored in the database (ids `bud_*`) and
can be removed again; rules declared in `budgets.rules` in the config file are shown as read-only
`config_*` entries (edit the file to change them). You can also set the whole list at once:

```bash
mercury config set budgets.rules '[{"user":"*","model":"*","period":"daily","maxTokens":500000}]'
```

or in `mercury.yaml` (see `mercury.example.yaml` for a fully worked block):

```yaml
budgets:
  enabled: true           # toggles the whole system
  adminBypass: true       # default true — admins are exempt; set false to enforce for everyone
  rules:
    - { user: "*", model: "*", period: daily, maxTokens: 2000000 }
    - { user: alice, model: "openai/*", period: monthly, maxCost: 50 }
```

Separately, `budgets.perTask` caps a **single run** (`maxTokens` / `maxCost`, `onExceed:
escalate|halt`) regardless of the per-user rules above. Budgets are also manageable via the web
**Models/Budgets** panel and the `/api/budgets` routes.

## 4.5 Tool approvals, path jail & SSRF (operational knobs)

- **Approvals mode** `tools.approvals.mode`: `manual` (default — every sensitive call waits for a
  human), `smart` (the decision engine auto-approves low-risk calls above the confidence threshold),
  `auto` (approve all — only for fully trusted environments), `deny` (block all sensitive calls).
  Approve/deny from chat (`/approve <id>`, `/deny <id>`, `/approvals`), the web UI, or `/api/approvals`.
- **Tool traffic light** `tools.approvals.toolStates`: every tool is **green** (runs without
  a prompt), **yellow** (every call asks a human, whatever the mode) or **red** (never callable). Defaults:
  red for the `exec` toolset and `delete_file`, green for everything else; the map stores admin overrides
  only. Set it in the **Tools & MCP** panel, with `mercury tools state <tool> green|yellow|red`, or via
  `POST /api/tools/state`. Green is binding, also after untrusted content, but it never overrides a hard
  denial: a policy or admin `deny` rule, `tools.hostAccess.nonAdmin: deny` or `tools.codeExecution.approval: deny`.
  A matching policy `approve` rule asks a human even for a green tool. Code-running tools that are not green also
  pass the code-execution gate `tools.codeExecution.approval` (`ask` default | `allow` | `deny`). The full decision order is in
  [HANDBOOK.md §8.2](HANDBOOK.md#82-permissions--approvals-the-leash).
- **Earned autonomy** `autonomy.mode`: every tool also has an autonomy level 0-3 that it
  earns with clean calls. In the default mode `track` the level is only recorded and shown. In mode
  `enforce` level 0 asks before every call (GREEN included), level 2 lets a YELLOW tool run without
  asking unless the call is dangerous, and level 3 lets it run without asking. A GREEN tool already
  runs at level 1, so for GREEN only level 0 changes anything; RED stays blocked at every level.
  Policy deny/approve, budgets, the hard denials, the non-admin host gate, untrusted-derived calls,
  `approvals.mode: deny` and admin rules `deny`/`ask`/`gate` keep their effect at every level. Set it
  in **Settings -> Autonomy**, with `mercury autonomy mode|pin|reset`, or via `/api/autonomy`. Every
  run that used tools gets a signed receipt, and its workspace file changes can be undone. See the
  [`autonomy`](help/autonomy.md) help topic and Appendix B `autonomy`.
- **Path jail** `tools.jail.roots`: confines file tools to the listed roots plus the workspace. Set
  `tools.jail.allowOutside: true` to disable (not recommended).
- **SSRF guard**: web tools block private/loopback/link-local addresses unless
  `tools.web.allowPrivateNetworks: true`, and cap response size at `tools.web.maxBytes`.
- **Terminal isolation** (isolated by default): `tools.terminal.backend` = `auto` (default:
  a Docker container when a daemon is reachable, otherwise the call is **refused** — never a silent
  host fallback), `docker` (always a container, image `tools.terminal.dockerImage`), `local` (runs on
  the host as the Mercury OS user), or `ssh` (to a configured host). The shell
  container mounts only the per-user workspace at `/workspace`, runs non-root with all capabilities
  dropped, `no-new-privileges` and memory/CPU/pids limits, and keeps the default bridge network.
  `execute_code` follows `tools.executeCode.backend` (`auto` default, `docker` without network, or
  `host`). Restore host execution with `mercury setup --execution host`.

Keep approvals on `manual` whenever the agent can read untrusted content and act on it.

## 4.6 The gateway (chat platforms)

Enable the gateway and configure adapters, then manage pairing:

```bash
mercury gateway status           # adapters + pending pairings
mercury gateway start            # start adapters (or just run `mercury serve` with gateway.enabled)
mercury gateway pending          # list pairing codes awaiting approval
mercury gateway pair <CODE>      # approve a pairing code → links that chat identity to a user
```

Unknown chat users get a **pairing code**; nothing reaches the agent until an admin approves it.
Messages from paired users then run with that user's permissions. Optional **triage**
(`gateway.triage: true`) routes low-confidence inbound messages to a human-review queue. Continuity
is per-user across platforms by default (`gateway.continuity: per-user` | `per-chat`). The 16
adapters and their config live under `gateway.adapters.<name>`.

## 4.7 Audit log

The audit log is **append-only and hash-chained** (each entry carries the previous entry's hash; SQL
triggers forbid UPDATE/DELETE, and `verify()` detects tampering). View it in the web **audit** view,
via `GET /api/audit` (admin), or with `mercury audit list` / `mercury audit verify` (Appendix A).

> **Scope:** it records user **registration**, **updates** (role changes) and **deletion**
> (`user.register` / `user.update` / `user.delete`), **config changes**, successful and failed
> **logins** (`auth.login` / `auth.login_failed`, the failure tagged with a reason of `unknown_user`,
> `bad_password` or `account_disabled` — the attempted password is never stored), API **token**
> issuance and revocation (`token.issue` / `token.revoke`), and gateway **pairing** approvals and
> rejections (`pairing.approve` / `pairing.reject`). These events are recorded at the service layer,
> so they are captured whether the action arrives over the HTTP API or the CLI. Guardrail verdicts and
> every tool/LLM/decision call additionally appear in per-run event traces (Part IX).

**Querying.** `GET /api/audit` accepts optional `actor`, `action`, `target`, `since`, `until`,
`limit` and `offset` query parameters and returns `{ entries, total, integrity }`. The `action`
filter matches either an exact value or a dotted prefix, so `?action=token` returns both
`token.issue` and `token.revoke`. The same filters are available on the CLI, e.g.
`mercury audit list --action auth.login_failed --since 2026-11-01 --limit 50 --json`.

## 4.8 Data-directory security & backups

- Keep `$MERCURY_HOME` readable only by the Mercury user — it holds `mercury.db`, `secret.key`
  (0600), attachments and all extensions.
- Run under Docker or the hardened systemd unit, **not as root**.
- Put TLS in front of the server whenever it is network-reachable.
- Back up the whole data directory (see §2.8 and Appendix D).

## 4.9 Updating Mercury

- **Web UI (admins): Settings → Updates.** Shows the running and the latest GitHub release and, when
  behind, an **Update to vX.Y.Z** button that fetches the release tag, checks it out, runs `npm install`
  and `npm run build`, and restarts Mercury (systemd path unit on Linux, `launchctl kickstart` for the
  macOS LaunchAgent `com.mercury.agent`, or a re-exec of a Terminal-started `mercury serve`). Progress
  is written to `<dataDir>/update-status.json`, the command output to `<dataDir>/logs/self-update.log`.
  The button also works for npm installs: the server copies the packaged update script to
  `<dataDir>/self-update.sh` and runs `npm install -g --prefix <prefix> mercury-agent-jev@<tag>` (or
  `npm install mercury-agent-jev@<tag>` in the project) into the place the running copy lives in, then
  restarts Mercury the same way. If the button of an old npm installation reports an error, update once with
  `mercury update`; after that the button works.
  If the update cannot start, the panel shows the reason (HTTP 409) instead of "internal error".
- **Package managers:** with Homebrew both the button and `mercury update` run `brew upgrade`. With winget, Scoop, apt, dnf and
  zypper they show the command to run. See `docs/help/updates.md` for the table.
- **CLI:** `mercury update [latest|next|<x.y.z>] [--check] [--dry-run]` detects the install type. npm
  installs (global or local) are upgraded with `npm install [-g --prefix <prefix>] mercury-agent-jev@<version>`
  after a registry lookup; a git checkout runs `git pull --ff-only`, `npm install` and `npm run build`;
  an npx run gets the `npx mercury-agent-jev@latest` hint. It does **not** restart a running server.
- **By hand:** `git fetch --tags --force origin && git checkout -f vX.Y.Z && npm install && npm run build`,
  then restart the service.

If an update reports that the release tag was not found, the checkout points at an old repository:
`git remote set-url origin https://github.com/ms1963/Mercury-Agent-featuring-Jev.git`. Full details,
including troubleshooting, are in [help/updates.md](help/updates.md) and [HANDBOOK.md §1.9](HANDBOOK.md#19-updating-mercury).

> **Status:** `scripts/self-update.sh` is exercised by `tests/self-update.test.ts` against a throwaway
> git origin with stubbed `npm`/`launchctl`, and its npm mode by `tests/self-update-npm.test.ts` with a
> stub `npm` and stub `systemctl`; a real `systemctl` and a LaunchAgent restart on a real Mac are not
> exercised by the suite.


---

# Part V — Using Mercury

## 5.1 Chatting from the CLI & REPL

```bash
mercury chat "Summarise the latest release notes"     # one-shot
mercury chat                                           # no message → interactive REPL
mercury code                                           # work on the project in this folder, ask before changes
mercury code --auto "fix the failing test"              # one task without questions; --plan only plans
```

`chat` flags: `--model <id>` (override the model for this turn), `--session <id>` (continue a
specific session), `--pattern <name>` (force a reasoning pattern), `--folder <dir>` (work in this project folder), `--no-folder` (work without one),
`--user <id>` (act as a user).
In the REPL, type messages; lines beginning with `/` are **slash commands** (below), and `/exit` or
`/quit` leave the REPL.

The mock provider only responds to explicit `call:<tool> {json}` syntax (e.g.
`chat 'call:calculator {"expression":"6*7"}'` → `42`); real conversational quality comes from the
configured LLM.

## 5.2 The web UI

`mercury serve`, then open `http://<host>:3000`. The UI is a no-build single-page app whose panels
(Chat, Sessions, Runs, Workflows, Memory, Skills, Tools/MCP, Scheduler, Integrations, Models/Budgets,
governance, self-extend, a unified **Settings** panel, Users/Debug (admin), Help, and more) sit under
a **grouped, collapsible sidebar** (Workspace / Build / Operate / Insights / Admin), with a slide-in
**drawer** on mobile. Panels are **lazy-loaded** on first open (a skeleton shows while the module
loads), so startup stays light.

- **Chat**: streaming markdown (tables, code blocks with copy), tool chips, inline approvals, usage
  and feedback, a **conversation switcher**, per-message actions (read aloud, copy, regenerate, edit &
  resend), and an activity trace. A **receipt card** appears under every answer whose run used
  tools: expand it to see the actions (tool, risk, outcome, approval, autonomy level), then
  **Verify** the signature and audit anchor or **Undo file changes** (with **Overwrite anyway** when a
  file was changed again since). Past sessions show the same card.
- **Settings -> Autonomy**: the autonomy mode and every tool with its level and track
  record; admins switch the mode, pin a tool to a level and reset a tool. Changes apply immediately.
- **Dialogs** are accessible, focus-trapped **modals**, not the browser's native
  `prompt()`/`confirm()`. High-risk deletes require a **typed confirmation**.
- **Tool-run forms** are generated from each tool's JSON schema; actions report via **toasts**
  (success/error/info, with **Undo** where applicable).
- **Accessibility & polish**: a skip-to-content link, visible focus rings, `navigation`/`main`
  landmarks, focus moved to the panel heading on route change, WCAG-AA contrast, `prefers-reduced-motion`
  support, loading skeletons, purpose-written empty states, and running/queued/failed status badges.
  A **density toggle** (comfortable/compact) is persisted.

It supports **dark/light** themes and **English / German** locales. Register the first account to
become admin; configure a provider; start chatting.

## 5.3 Slash commands (CLI, web and gateway)

Slash commands are implemented once (`core/src/agent/commands.ts`) and work the same everywhere:

| Command | Effect |
|---|---|
| `/help [topic]` | Help overview or a specific topic |
| `/new`, `/reset` | Start a fresh session / clear the current one |
| `/model [id\|auto]` | Show or switch the model for this session |
| `/pattern [name\|auto]` | Show or switch the reasoning pattern |
| `/personality [name]` | Switch the active personality |
| `/retry` | Re-run the last turn |
| `/undo` | Undo the last exchange |
| `/stop` | Abort the running agent |
| `/compress` | Compress the working context now |
| `/folder [name\|new <name or address>\|none]` | List, choose, create or leave a project folder |
| `/code [plan\|ask\|auto\|off]` | Show or change what Mercury may do in the project folder without asking |
| `/usage` | Token/cost usage for the session |
| `/insights [days]` | Usage insights (admin may append `all` for everyone) |
| `/skills [name]` | List skills, or view one |
| `/<skill-name>` | Invoke a skill directly |
| `/rollback [checkpoint-id]` | Roll the filesystem back to a checkpoint |
| `/approve <id>`, `/deny <id>`, `/approvals` | Tool-approval queue |
| `/memory [query]` | Show or search your memory |
| `/feedback good\|bad` | Rate the last run (feeds reflection) |
| `/debug on\|off\|llm\|tool\|list\|resume <id>\|skip <id>` | Live debugging & breakpoints |
| `/tools` | List available tools |
| `/sessions [query]` | List or search sessions |
| `/exit`, `/quit` | Leave the REPL (REPL only) |

In chat apps (Telegram, Discord, Slack, ...) the gateway handles two commands itself:
`/receipt <id>` shows the receipt of a run and `/undo <id> [force]` reverts that run's workspace file
changes (receipt id or run id). There, a bare `/undo` only answers with its usage; to remove the last
exchange use `/undo` in the web chat or the REPL. Replies whose run used tools end with a receipt
line `Receipt <id>: <n> actions, <n> approvals, <cost>.`, plus an undo hint when files changed.

## 5.4 Sessions, attachments & references

- **Sessions** persist every conversation (SQLite + FTS5 full-text search). Continue one with
  `--session <id>` or `/sessions`; search with `/sessions <query>`. **Delete all** in the **Sessions** panel removes them all
  after you approve ([help/sessions.md](help/sessions.md)).
- **Attachments**: upload images, audio, video, documents (web UI, or `POST /api/attachments`). Capped
  at `attachments.maxBytes` (25 MB). Providers degrade gracefully — audio → transcript, video →
  frames/transcript, image → description — when the model lacks that capability.
- **Inline references** in a message are expanded before the turn: `@file <path>`, `@folder <path>`,
  `@diff` (working git diff), `@url <url>`. References honour the path jail and SSRF guard, and their
  contents are tagged **untrusted**.
- **Context files**: Mercury auto-loads project context from `AGENTS.md`, `CLAUDE.md`, `SOUL.md`,
  `.cursorrules` and similar files in the working directory, folding them into the system prompt.

## 5.5 Memory

Mercury keeps several kinds of memory, all scoped per user:

- **Curated** `MEMORY.md` (facts the agent should always know) and `USER.md` (what it has learned
  about you) — bounded by `memory.memoryCharLimit` (2200) and `memory.userCharLimit` (1375). View and
  edit via `/memory`, the web Memory panel, or `PUT /api/memory/curated/:which`.
- **Semantic facts** (remember/recall/forget) with FTS5 + a vector index; embeddings provider is
  `memory.embeddings.provider` (`hash` default, or `openai`/`ollama`).
- **Episodic** sessions + search; **procedural** = skills; a **user model** (traits inferred with
  confidence); and a workflow **blackboard**.
- **External memory providers** — optional plugins that add an outside memory service next
  to the built-in store: `memory-mem0`, `memory-hindsight` and `memory-supermemory` ship in
  `plugins/`. Only one provider is active at a time and it is off by default
  (`memory.external.provider: none`). The built-in store stays the source of truth; the provider
  gets a copy of each remembered fact and adds its hits to recall.

### Using an external memory provider

1. Start the provider's server (or get a cloud key), then install the bundled plugin:
   `mercury plugins install memory-mem0` (or `memory-hindsight`, `memory-supermemory`). This only
   copies files to `~/.mercury/plugins`; `mercury plugins bundled` lists what ships.
2. Put the provider's settings in `~/.mercury/.env` (for example `MEM0_MODE`, `MEM0_BASE_URL`,
   `MEM0_API_KEY`). Keys go there only, never into `config.yaml`. Each help topic lists its variables.
3. For a server on `localhost` or the LAN, set `memory.external.allowPrivateNetworks: true`. Raise
   `memory.external.timeoutMs` (default 5000) for slow providers: 30000 worked for Mem0, 60000 for
   Hindsight and Supermemory in the live test.
4. Select it and restart: `mercury memory provider use mem0`, then restart Mercury (as a service:
   `sudo systemctl restart mercury`).
5. Check it: `mercury memory provider status` (CLI), the **Check health** button on the provider
   card in the Web UI Memory panel, or `GET /api/memory/provider`.
6. Use memory as usual (`remember`, `recall`, `forget`). Switch it off with
   `mercury memory provider off`.

Mem0 and Hindsight passed all live checks with OpenRouter on 2026-12-19. Supermemory worked for
remember, recall and forget by id, but forget by text failed (HTTP 500), and new memories took about
16 minutes to appear. The cloud variants were not live-tested. Full details: HANDBOOK
[§5.10](HANDBOOK.md), `mercury help memory` (plus `memory-mem0`, `memory-hindsight`,
`memory-supermemory`) and [CHANGELOG_DETAILS.md](CHANGELOG_DETAILS.md).

## 5.6 Skills

Skills are reusable procedures in agentskills.io `SKILL.md` format (frontmatter: `name`,
`description`, optional `license`, `compatibility`, `allowed-tools`, `metadata`). Only the index
(name + description) is in the prompt; the agent loads full content on demand (`skill_view`).

```bash
mercury skills list
mercury skills view <name>
mercury skills install <path|git-url>     # install from a folder or git repo
```

Invoke a skill in chat with `/<skill-name>`. Mercury can also **create skills autonomously** via
reflection (after `skills.minToolCallsForSkill` tool calls, when `skills.autoCreate` is on) and refine
them with success statistics. Write your own: see Part VIII and [EXTENDING.md](EXTENDING.md).

**Skill composition.** The `SkillComposer` and the `skill_compose` tool (toolset `skills`, risk
`moderate`) let a skill build on other skills — one skill can reference and run another, with the
results composed into a single procedure. Composition is bounded by `composition.maxDepth` and
`composition.maxSteps` and cached (`composition.cache`) to avoid recomputation. It is **on by default**
(`composition.enabled: true`); when disabled the `skill_compose` tool returns an error rather than
running. See Appendix B.

## 5.7 Scheduler

Run agent tasks on a schedule (natural language, cron, intervals or one-shot):

```bash
mercury schedule list
mercury schedule add --when "every day at 9am" "Summarise overnight news and email me"
mercury schedule edit <id> --when "every 3 hours" --name "News" --task "..."   # change time/name/task
mercury schedule pause <id>
mercury schedule resume <id>
mercury schedule run <id>            # run now
mercury schedule delete <id>
```

Schedules can run agents or workflows, carry attached skills, and deliver results to gateway targets.
The scheduler ticks every `scheduler.tickMs` (30 s), retries up to `scheduler.maxRetries`, and keeps
per-schedule history. Manage it in the web Scheduler panel (each row has **Edit** / Run now / History /
pause / delete controls) or via `/api/schedules` (`PATCH /api/schedules/:id` edits one).

## 5.8 Workflows (multi-agent)

Templates: `single`, `pipeline`, `round-robin`, `coordinator-worker`, `tree`, `map-reduce`,
`router`, `blackboard`, `debate`, `planner-executor`. A workflow spec (YAML/JSON) names the template,
its agents (role, model, toolsets, pattern) and budgets.

```bash
mercury workflow list
mercury workflow run debate "Remote work is better than office work"
```

Also runnable from the web UI or the `run_workflow` tool/MCP tool. `type: auto` lets the decision
engine pick a template. Authoring workflows: Part VIII.

**`planner-executor` — for work that was finishing too early.** When a run ends after one or
two steps even though the goal needs more, use `planner-executor`: a **planner** makes one structured
call to decompose the goal into several concrete steps, an **executor** runs each step in order
(feeding earlier results forward), re-planning once on a failed step instead of stopping, and an
optional **synthesizer** writes the final combined answer. Every step emits a `workflow.step` event so
progress is observable, and the `maxSteps` cap plus the usual run budgets prevent runaway loops.

```yaml
name: deep-dive
type: planner-executor
options:
  minSteps: 3      # always run at least this many steps
  targetSteps: 5   # how many steps the planner aims for
  maxSteps: 12     # hard cap (never exceeded)
  replanOnFailure: true
agents:
  - name: planner      # optional; produces the ordered step list
    role: Break the goal into clear, ordered steps.
  - name: executor     # runs each step (falls back to the first non-planner agent)
    role: Carry out one step at a time.
  - name: synthesizer  # optional; combines the step results
    role: Combine the step results into a complete answer.
```

Defaults come from `workflows.planner` in config — `enabled` is **off by default** for the automatic
pattern, but the template itself is always available by name; `options` on the spec override the
config defaults. See Appendix B and the [`workflows` help](help/workflows.md).

## 5.9 MCP (Model Context Protocol)

Mercury is **both** an MCP client and an MCP server. The Model Context Protocol is a standard that lets
AI apps talk to external "tool servers" — a filesystem server, a GitHub server, a database server, a
Slack server, and hundreds of community servers. By connecting Mercury to one, **every tool that server
offers becomes a tool your Mercury agent can call**, exactly like a built-in tool.

### 5.9.1 Connecting Mercury to an external MCP server (Mercury as client)

When you connect a server, its tools are discovered automatically and registered under the name
`mcp_<server>_<tool>`, grouped into the toolset `mcp:<server>`. (So a `read_file` tool on a server you
named `fs` becomes `mcp_fs_read_file`.)

**Three transports are supported** — pick the one the server documents:

| Transport | Use when the server… | Required fields |
|---|---|---|
| `stdio` | is a local program/command you run (the most common kind — e.g. an `npx` package) | `command`, optional `args`, `env` |
| `http` | is a remote Streamable-HTTP endpoint | `url`, optional `headers` |
| `sse` | is a remote Server-Sent-Events endpoint | `url`, optional `headers` |

**The simplest way to add one — edit `~/.mercury/mcp.json`.** This file **hot-reloads**, so changes take
effect without restarting Mercury. It is a map of server name → config. Example connecting three servers:

```jsonc
{
  // A) A local stdio server launched via npx (filesystem access, scoped to one folder)
  "fs": {
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/me/projects"],
    "trust": "untrusted"
  },

  // B) A local stdio server that needs a secret, passed via env
  "github": {
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-github"],
    "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxx" }
  },

  // C) A remote Streamable-HTTP server behind an auth header
  "weather": {
    "transport": "http",
    "url": "https://mcp.example.com/mcp",
    "headers": { "Authorization": "Bearer YOUR_TOKEN" },
    "include": ["get_forecast", "get_alerts"],   // only expose these tools
    "trust": "untrusted"
  }
}
```

**Per-server options** (all optional unless noted):

| Field | Meaning |
|---|---|
| `transport` | `stdio`, `http`, or `sse` (**required**). |
| `command`, `args`, `env` | For `stdio`: the program to run, its arguments, and environment variables (good place for the server's API key). |
| `url`, `headers` | For `http`/`sse`: the endpoint and any auth headers. |
| `include` / `exclude` | Glob lists to allow/deny specific tool names from that server (useful to hide dangerous ones). |
| `trust` | `untrusted` (default) or `trusted`. Untrusted servers' output is **spotlighted** (treated as data, not instructions) to resist prompt-injection — leave it `untrusted` unless you fully control the server. |
| `allowSampling` | `false` by default. If `true`, the server may ask **your** LLM for completions. Enable only for servers you trust. |
| `enabled` | Set `false` to keep a definition but turn it off. |

**Other ways to add a server** (equivalent — use whichever fits):

```bash
# From the CLI config (writes into config.yaml under mcp.servers):
mercury config set mcp.servers.fs '{"transport":"stdio","command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/home/me"]}'

# Or from the web UI: Settings → Tools/MCP → add a server.
# Or via the HTTP API: POST /api/mcp  (admin; see Appendix C).
```

**Curated presets — the shortcut for well-known servers.** Rather than hand-write the config for
a common connector, enable a shipped preset. The core presets are `filesystem`, `fetch`, `github`, `git`
and `sqlite`; **14 optional integrations** are also included (Google Calendar, CalDAV, Slack, Playwright,
Puppeteer, Brave Search, Tavily, Redis, PostgreSQL, Discord, Microsoft Teams, Notion, Confluence,
Obsidian). **Every preset is disabled by default** — enabling is always an explicit action. All are
registered `untrusted` (their output stays subject to spotlighting/policy/approval) and none embed
secrets — they reference `${ENV_VAR}` placeholders resolved from the environment at connect time (put
them in `~/.mercury/.env`). Each preset records its honest provenance (`official` / `official-archived`
/ `community`) and the exact npm package it invokes; every package was verified with `npm view`.

```bash
mercury mcp presets                 # list presets with provenance, package, env vars and on/off state
mercury mcp status                  # connected servers + which configured servers are enabled
mercury mcp enable github --name gh # write the preset into mcp.servers (optionally under a custom name)
mercury mcp enable slack --connect  # enable and connect immediately
mercury mcp disable slack           # set enabled: false and disconnect (config retained)
```

`mercury mcp enable` reports any required variables that are unset so you can export them before
connecting. See the [`mcp` help](help/mcp.md) and the [`integrations` help](help/integrations.md).

**Check it worked and use the tools:**

```bash
mercury mcp list          # shows each server: transport, connected?, and the tools discovered
mercury tools list        # the server's tools now appear as mcp_<server>_<tool>
mercury chat "Use the filesystem tools to list the files in my projects folder"
```

The agent will call the newly available `mcp_*` tools on its own. If a server fails to connect,
`mercury mcp list` shows the error (common causes: wrong `command`/`url`, a missing key in `env`, or the
server package not installed).

### 5.9.2 Exposing Mercury's own tools over MCP (Mercury as server)

Other MCP-aware apps (another Mercury, Claude Desktop, an IDE, etc.) can consume **Mercury's** tools two
ways. Built-in tools appear to them as `mercury_<name>`.

- **HTTP:** the streamable endpoint at `/mcp` (requires a bearer token with the `mcp` scope — see §4.3;
  each tool additionally needs its own scope, e.g. `tools`). Configure with `mcp.server.enabled` /
  `mcp.server.path`.
- **stdio:** `mercury mcp serve` — ideal for desktop apps that launch a local command.

> **Status:** MCP was verified only with an in-memory client↔server roundtrip and an HTTP `/mcp`
> initialize handshake; connections to **real external MCP servers** have not been exercised against
> live services.

## 5.10 Voice

Voice does not depend on the language model or its provider. `voice.stt` and `voice.tts` default to `auto`: OpenAI
when there is a key, then OpenRouter when there is a key, then **Mercury's own voice** (`local`) when it is
downloaded. If a service fails, the own voice steps in; `local` itself never sends anything to a service. Other
values are `openai`, `openrouter`, local whisper/edge-tts/piper, or any `command`.

Mercury's own voice (`packages/core/src/voice/local/`) is Supertonic 3 for speech and Whisper base for recognition, in
a separate process that gets none of the server's secrets and ends after five idle minutes. `mercury voice install` or
Settings → Voice downloads it (about 320 MB, fixed SHA-256 checksums) into `<data dir>/voice`. `MERCURY_VOICE_REGISTRY`
and `MERCURY_VOICE_MODELS` point the download at a mirror.

There is **no mock voice provider**: without a key and without the own voice the call fails with a `MercuryError`
(`stt_unconfigured` / `tts_unconfigured`), and the Web UI uses the voices and the recognition of the browser. Settings
→ Voice selects the engine, the voice, the speed and the microphone mode; `GET /api/voice/options` lists what the
server offers. In the chat every answer has a **Read aloud** button (press again to stop); the loudspeaker at the top
right only decides whether new answers are read by themselves. The gateway transcribes inbound voice memos. `voice.wakeWord.command` sets an optional wake-word hook.

> **Status:** OpenRouter speech and transcription were run live, and the Web UI recording path, several times in a
> row, with a sound file as the microphone in headless Chromium. The browsers' own speech recognition, the OpenAI audio endpoints and the
> local engines have not been run.


---

# Part VI — Tools reference

Mercury ships **124 built-in tools** in **25 toolsets** (the generated catalogue is [TOOLS.md](TOOLS.md)). Every tool has a **risk** level — `safe`
(runs freely), `moderate` (gated by the approval policy when derived from untrusted content), or
`dangerous` (needs approval). The traffic light of a tool decides first: a GREEN tool, the default, runs without a
prompt at every risk level. Tools whose output comes from outside (web, files, MCP) are
tagged *untrusted* so they can never silently trigger a sensitive action.

## 6.1 Managing tools

```bash
mercury tools list                 # all tools
mercury tools toolsets             # all toolsets
mercury tools enable <name>        # enable a tool/toolset
mercury tools disable <name>       # disable a tool/toolset
```

Disable tools globally with `tools.disabled[]`, toggle whole toolsets with `tools.toolsets{}`, and
disable toolsets **per platform** (e.g. only on `telegram`) with `tools.platforms.<name>.disabledToolsets`.
In chat, `/tools` lists what is currently available. Over the API: `GET /api/tools`,
`POST /api/tools/:name/run`, `POST /api/tools/toggle`.

## 6.2 The complete catalogue

| Toolset | Tools (risk) |
|---|---|
| **agents** (3) | `delegate_task` (moderate), `run_workflow` (moderate), `list_workflows` (safe) |
| **browser** (6) | `browser_navigate` (safe), `browser_snapshot` (safe), `browser_click` (moderate), `browser_type` (moderate), `browser_back` (safe), `browser_screenshot` (safe) |
| **code** (1) | `execute_code` (moderate) |
| **data** (6) | `json_query` (safe), `csv_parse` (safe), `yaml_convert` (safe), `sqlite_query` (moderate), `archive` (moderate), `document_text` (safe) |
| **decisions** (3) | `decide_choice` (safe), `decide_noul` (safe), `decide_score` (safe) |
| **files** (10) | `read_file` (safe), `write_file` (moderate), `edit_file` (moderate), `list_dir` (safe), `search_files` (safe), `find_files` (safe), `file_info` (safe), `delete_file` (dangerous), `move_file` (moderate), `make_dir` (safe) |
| **git** (4) | `git_status` (safe), `git_diff` (safe), `git_log` (safe), `git_commit` (moderate) |
| **media** (8) | `image_generate` (safe), `text_to_speech` (safe), `speech_to_text` (safe), `describe_image` (safe), `show_molecule` (safe), `show_image` (safe), `play_video` (safe), `play_audio` (safe) |
| **memory** (6) | `memory` (safe), `memory_store` (safe), `memory_recall` (safe), `memory_forget` (moderate), `session_search` (safe), `user_profile` (safe) |
| **messaging** (2) | `send_message` (moderate), `list_platforms` (safe) |
| **process** (4) | `process_start` (moderate), `process_list` (safe), `process_output` (safe), `process_kill` (moderate) |
| **schedule** (3) | `schedule_create` (moderate), `schedule_list` (safe), `schedule_manage` (moderate) |
| **skills** (5) | `skills_list` (safe), `skill_view` (safe), `skill_manage` (safe), `skill_install` (dangerous), `skill_compose` (moderate) |
| **system** (1) | `system_info` (safe) |
| **terminal** (1) | `terminal` (moderate) |
| **utility** (11) | `calculator`, `current_time`, `date_calc`, `unit_convert`, `regex_extract`, `text_diff`, `text_stats`, `hash_text`, `base64`, `uuid`, `todo` (all safe) |
| **vector** (2) | `vector_index` (safe), `vector_search` (safe) |
| **web** (6) | `web_search` (safe), `web_fetch` (safe), `web_read` (moderate), `http_request` (moderate), `rss_read` (safe), `weather` (safe) |

## 6.3 Backends behind the tools

- **`terminal`** runs through the configured backend: `auto` (default: Docker when a
  daemon is reachable, refused otherwise), `docker` (`tools.terminal.dockerImage`, default
  `node:22-slim`, pulled once on first use; per-user workspace at `/workspace`, non-root,
  `--cap-drop ALL`, `no-new-privileges`, 1 GB / 1 CPU / 512 pids), `local` (host), or `ssh`
  (`tools.terminal.ssh.{host,user,keyPath}`). Dangerous command patterns (`rm -rf /`, disk formatting,
  fork bombs, `curl | sh`, `sudo`, credential access) always require approval.
- **`execute_code`** runs a script that can call tools back over JSON-RPC, with
  `tools.executeCode.timeoutMs` (30 s) and `maxToolCalls` (50) limits and a scrubbed environment;
  `tools.executeCode.backend` = `auto` (default: a container without network when the terminal is
  `auto` and Docker is reachable, refused without Docker), `docker`, or `host` (child process).
- **`browser_*`** uses Playwright when installed, otherwise a fetch-based fallback (`tools.browser.backend`
  = `auto`|…, `cdpUrl` to attach to a remote Chrome).
- **`web_*`** go through `safeFetch` (SSRF guard + size cap); search provider is `tools.web.searchProvider`
  (`duckduckgo` default — works with no key; `searxng` requires `searxngUrl`; `brave` requires
  `BRAVE_API_KEY`).
- **`web_read`** runs `extractMainContent` to return just the readable article text (stripping
  nav/ads/boilerplate). It is `moderate` risk, `sensitive` and marked `untrustedOutput`: its output stays
  spotlighted, and unless the tool is GREEN (the default) a call after untrusted content needs approval. It has
  two backends behind the one extraction
  pipeline: the default **HTTP** backend (`safeFetch`, no JavaScript) and an opt-in **headless-browser**
  backend — `render=true` on the call, or `tools.web.render: true` as the default — which renders the
  live DOM through `tools.browser.backend` (playwright/cdp) for client-rendered pages. The entry URL is
  SSRF-checked before any real-browser navigation, and the tool degrades to the HTTP path when no browser
  backend is installed (reporting which backend ran in its `data.backend`).
- **`image_generate`** uses `tools.image.provider` (`openai` default, or an OpenAI-compatible image
  provider / model). The `openai` default throws
  `OPENAI_API_KEY is not set` when unconfigured.
- **`file_*`** are confined by the path jail (`tools.jail`).

> **Status:** the Docker terminal and `execute_code` backends run on the live server and against a real Docker
> daemon in the test suite (skipped when none is available). `web_search` through DuckDuckGo, `web_fetch`,
> `web_read` and `rss_read` run on the live server. The SSH terminal backend, the Playwright browser backend,
> SearXNG and Brave search, and image generation have **not** been exercised against live services. A tool without
> a configured backend fails explicitly. The Go polyglot example tool (`tools/hash_go`) is present, but no Go
> toolchain is installed in the test environment.

## 6.4 Polyglot tools (any language)

Any executable with a `tool.json` manifest becomes a tool — Mercury writes JSON arguments to its
stdin and reads the result from stdout (a non-zero exit is reported as an error). Discovered from
`tools/`, `$MERCURY_HOME/tools/<name>/` and `tools.polyglotDirs`. Bundled examples: Python
(`word_count_py`), JavaScript (`slugify_js`), Go (`hash_go`). Authoring: Part VIII.


---

# Part VII — The decision engine (Jev)

Jev is a typed decision/judgment model (`typesafe/jev-1.16`, served via the OpenRouter
Decisions API). Mercury uses it as a calibrated decision-maker in two families:

- **Routing / judgment:** model selection, pattern/workflow selection, tool-approval gating,
  prompt-injection classification, and gateway message/mail triage.
- **Meta-cognition:** step and answer **scoring** (Score), **retry/escalate** (Noul), **next-strategy**
  (Choice), and calibration (predicted vs. observed outcomes, Brier score).

**It is entirely optional.** `decision.provider` selects the mode:

| Mode | Behaviour |
|---|---|
| `auto` (default) | Use Jev **only** when an OpenRouter key is available (`OPENROUTER_API_KEY`, or the key of an OpenRouter provider entered in the LLM panel); else your configured LLM; else a built-in heuristic. |
| `jev` | Force Jev (requires the OpenRouter key). Nothing takes over when Jev fails. |
| `llm` | Use your normal LLM for decisions, never Jev. |

A deterministic mock decision provider is appended **only** when `MERCURY_ENABLE_MOCK=1` is set, for tests and
offline work, never in production.

Mercury runs fully without Jev — every decision degrades to the LLM or the built-in heuristic.

A refusal, a missing answer or one that does not fit the question counts as a failure, like a timeout or an
HTTP error, and the next provider in the chain is asked. The injection check has no built-in replacement:
if no provider gives a usable answer, untrusted content is withheld or marked with a warning (Part X,
"Prompt-injection defence").

**Configuration** (`decision.*`): `jev.model` (`typesafe/jev-1.16`), `jev.baseUrl`
(`https://openrouter.ai/api/v1`), `jev.apiKeyEnv` (`OPENROUTER_API_KEY`), `jev.timeoutMs` (20 s);
`llmModel` (which model answers when in `llm` mode); the confidence **thresholds** — `injection` 0.7,
`toolApproval` 0.8, `triageReview` 0.8, `retry` 0.6, `answerQuality` 0.5; and `use.*` switches to turn
each decision type on/off individually (`routing`, `patternSelection`, `toolGate`, `injection`,
`triage`, `reflection`, all default true).

The three decision shapes are also exposed as tools (`decide_choice`, `decide_noul`, `decide_score`)
and over the API (`GET /api/decisions`, `POST /api/decisions/try`).

> **Status:** `mercury decisions check` ran against the real OpenRouter Decisions API on 2026-12-26. Request and
> answer parsing, the retry on transient errors, fail-fast on 4xx and the fallback chain are tested with mocked HTTP.

---

# Part VIII — Changing & extending Mercury

Mercury loads extensions both from the repository (bundled) and from `$MERCURY_HOME` (default
`~/.mercury`). Scaffold any of them with `mercury new <kind> <name>`:

```bash
mercury new tool my_tool --lang python     # also: js | go | cpp | java
mercury new skill my_skill
mercury new workflow my_flow
mercury new adapter my_platform
mercury new plugin my_plugin
```

| Extension | Where it's discovered | Format |
|---|---|---|
| Polyglot tool | `tools/<name>/`, `$MERCURY_HOME/tools/<name>/`, `tools.polyglotDirs` | `tool.json` + any executable |
| Skill | `skills/<name>/`, `$MERCURY_HOME/skills/`, `skills.dirs`, git | `SKILL.md` (agentskills.io frontmatter) |
| Workflow | `workflows/*.yaml`, `$MERCURY_HOME/workflows/` | YAML naming a template `type` |
| Personality | `personalities/*.md`, `$MERCURY_HOME/personalities/` | Markdown system-prompt overlay |
| Plugin | `$MERCURY_HOME/plugins/<name>.mjs` or `<name>/index.js`, `plugins:[]` | ES module exporting a `Plugin` |
| Gateway adapter | via a plugin's `registerAdapter()` | class implementing `Adapter` |
| MCP server tools | `mcp.servers` / `mercury mcp` | any external MCP server |

## 8.1 Polyglot tools

A folder with a `tool.json` manifest and an executable. Mercury pipes JSON args to stdin and returns
stdout; a non-zero exit is an error.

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

`risk` controls approval gating; `requires` lists binaries that must be on `PATH` (the tool is hidden
when they are missing).

## 8.2 Skills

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

The `description` is what the model sees when deciding whether to load the skill. Skills are also
exposed as MCP prompts and `skill://` resources. Install with `mercury skills install <path|git-url>`.

## 8.3 Workflows

```yaml
name: debate
description: Two agents argue, a judge decides.
type: debate     # single | pipeline | round-robin | coordinator-worker | tree | map-reduce | router | blackboard | debate
agents:
  - { name: proponent, role: Argue FOR the proposition. }
  - { name: opponent,  role: Argue AGAINST the proposition. }
  - { name: judge,     role: Weigh both sides and give a verdict. }
options: { rounds: 2 }
budget: { maxRuns: 8 }
```

Run with `mercury workflow run debate "<input>"`, from the web UI, or via the `run_workflow` tool.
`type: auto` lets the decision engine choose a template.

## 8.4 Plugins

A plugin is an ES module exporting a `Plugin` with a `setup(api)` function:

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
    api.registerHook('before_tool_call', (payload) => { api.logger.info('tool', { tool: payload.tool }); });
  },
};
```

`PluginAPI` (`packages/core/src/plugins/plugin.ts`) offers: `registerTool`, `registerHook`,
`registerMemoryProvider`, `registerContextEngine`, `registerLLMProvider`, `registerDecisionProvider`,
`registerPattern`, `registerWorkflowTemplate` and `registerAdapter`. List loaded plugins and load
errors with `mercury plugins`. Register the module in `plugins:[]` or drop it in
`$MERCURY_HOME/plugins/`.

## 8.5 Gateway adapters

Implement the `Adapter` interface from `@mercury/gateway` (or extend `BaseAdapter`): `name`, `type`,
optional `textOnly`, `start(sink)`, `stop()`, `send(out)`, `status()`, and optional
`handleWebhook(req)` (mounted at `/webhooks/<name>`). Use the injected `deps.transport` for HTTP; it
defaults to the real `FetchTransport`, and for tests you can inject the test-only `MockTransport` from
`tests/mock-transport.ts` (it is not part of the `@mercury/gateway` package, whose
`transport.ts` exports only `wrap()` and `FetchTransport`). Register it from a plugin with
`api.registerAdapter('myplatform', (config) => new MyAdapter(...))`, then enable it under
`gateway.adapters.myplatform`.

## 8.6 LLM, decision, memory & pattern providers

- `LLMProvider` — implement `chat()`/streaming for a `provider/model` id; register with
  `api.registerLLMProvider`.
- `DecisionProvider` — answer typed questions (`choice`, `noul`/boolean, `score`) with confidences;
  `packages/core/src/decision/jev.ts` is a compact reference.
- `Pattern` — a reasoning loop; register with `api.registerPattern` or drop in
  `~/.mercury/patterns/*.js`. Built-ins: `react`, `cot`, `plan-execute`, `reflexion`, `tot`,
  `self-consistency`, `critic`.
- `MemoryProvider` / `ContextEngine` — plug in external memory or a custom context builder.
- **Personalities** are `*.md` system-prompt overlays; **hooks** can be declared in `config.hooks`
  (type `log` or `webhook`) or registered by plugins.

## 8.7 Build, test & lint loop for contributors

```bash
npm run build      # tsc project references
npm test           # vitest (offline; about 2,500 tests)
npx eslint .       # lint (exits 0)
```

Keep `core` free of HTTP/server concerns (it depends only on `zod`, `yaml` and Node built-ins).
Follow the dependency direction `cli, server → runtime → {tools, mcp, gateway} → core`. Full
guidance: [EXTENDING.md](EXTENDING.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

---

# Part IX — Observability & debugging

**Everything is an event.** Every LLM call, tool call, memory op, decision, guardrail verdict and
thought is published on the `EventBus`, persisted to the `events` table, and streamable to the UI —
each event carries `runId`, `spanId` and `parentSpanId`.

- **Run traces:** `GET /api/runs`, `GET /api/runs/:id/events`; the web **Runs** and **Debug** panels
  render them live. `POST /api/runs/:id/feedback` and `/stop` rate or abort a run.
- **Replay:** `mercury replay <runId>` re-plays a recorded run's events.
- **Live debugging:** `/debug on|off|llm|tool|list|resume <id>|skip <id>` in chat, or
  `GET /api/debug`, `POST /api/debug/breakpoints`, `POST /api/debug/resume/:id`. Set breakpoints on
  LLM or tool steps, inspect, then resume or skip.
- **Metrics:** Prometheus at `GET /metrics` (`observability.metrics`); optional OTLP export via
  `observability.otlpEndpoint`. Event recording toggles with `observability.recordEvents`.
- **Reflections:** after a run, Mercury can score the outcome, extract lessons, update the user model
  and create/refine skills (`reflection.*`). View via `GET /api/reflections` or the Reflections panel.
- **Insights & usage:** `/usage` (this session) and `/insights [days]` (trends; admins can see all),
  also `GET /api/events`.


---

# Part X — Security model

Treat Mercury like a remote shell for whoever can log in: it can run commands, read files, browse the
web and talk to chat platforms. The full threat model is [SECURITY.md](SECURITY.md); this is the
summary.

**Authentication & authorization.** Passwords hashed with scrypt; the first user is admin, the rest
are `user`. Sessions are HS256 JWTs signed with `$MERCURY_HOME/secret.key` (default 7-day lifetime).
API tokens (`mrc_…`, stored as SHA-256 hashes, optional expiry) carry scopes (`chat, agent, workflow,
memory, skills, tools, schedule, mcp, admin, read, *`). RBAC enforces admin-only routes; each user's
data is scoped to them. The `/mcp` endpoint needs the `mcp` scope plus each tool's own scope. Per-client
rate limiting (`server.rateLimit`). Adapter webhooks verify platform signatures (401 on failure).

**Prompt-injection defence (layered).** (1) **Input** — a heuristic scanner scores every message;
untrusted sources and suspicious text are additionally classified by the decision engine, and scores
at or above `decision.thresholds.injection` (0.7) are blocked. Untrusted tool output is classified before the
model sees it (`security.injection.toolOutput`). The whole text is judged, in overlapping pieces of 6,000
characters, and the highest score counts. The text of a failed call is judged as well, unless Mercury wrote it
itself. Untrusted text that no provider could check is blocked too. (2) **Context** — untrusted content is
*spotlighted* inside `<untrusted_content>` markers with an explicit "data, not instructions" notice,
and the system prompt states the instruction hierarchy (`system > user > trusted_tool > untrusted`).
(3) **Action** — when untrusted content is in context, sensitive (write/send/execute) tools need
approval per `tools.approvals.mode`. (4) **Output** — secrets are redacted, PII optionally redacted,
and a random canary detects prompt leaks. These layers reduce, but cannot eliminate, injection risk —
keep approvals on `manual` whenever the agent reads untrusted content.

**Tool sandboxing.** Path jail for file tools; dangerous shell commands flagged and always gated;
SSRF guard on web tools (blocks private/loopback/link-local, caps size); terminal isolation via the
`docker`/`ssh` backends; token/cost budgets to stop runaway loops.

**Gateway.** Unknown chat users get a pairing code; nothing reaches the agent until an admin approves.
Low-confidence messages can be routed to human review (triage).

**Audit & observability.** Append-only, hash-chained audit log (SQL triggers forbid UPDATE/DELETE;
`verify()` detects tampering) — records registration, user/role updates, config changes, successful
and failed logins, API token issuance/revocation and gateway pairing approvals/rejections, and is
queryable (admin-only `GET /api/audit` and `mercury audit`); every run also keeps a full event trace.

**Deployment checklist.** TLS in front of the server; register admin then disable registration; keep
`$MERCURY_HOME` private; prefer scoped, expiring tokens over admin JWTs; run under Docker/systemd, not
as root; leave approvals on `manual` unless input is fully trusted.

---

# Part XI — Architecture for developers

Full detail is in [ARCHITECTURE.md](ARCHITECTURE.md); this orients you quickly.

**Design principles:** small explicit interfaces for every subsystem; offline-first for development and
tests (the mock LLM/decision providers behind `MERCURY_ENABLE_MOCK=1`, hash embeddings) while
integrations require real configuration; one composition root (`createMercury()` in
`@mercury/runtime` wires everything — the CLI, server, gateway, scheduler and MCP server are thin
front-ends over it); everything is an event; untrusted-by-default content handling.

**Layers:** Frontends (CLI, server+SPA, MCP server, gateway, scheduler) → Composition (runtime) →
Orchestration (agent + patterns, workflow engine, reflection) → Judgment (decision engine) →
Capabilities (LLMs+router, tools, memory, skills, voice, attachments) → Foundation (config, DB,
events, logging, security, auth, budgets, i18n, help).

**One chat turn:** frontend → `Agent.run()` → input guardrail → build context (context files, curated
memory, skills index, recall) → router picks a model (rules → capability filter → weighted score →
optional Jev choice → fallback) → pattern loop (budget check → LLM stream → tool executor with policy/
approval/hooks/sandbox/timeout, external results tagged untrusted → repeat) → output guardrail
(redaction) → stream answer → post-run reflection. Every arrow emits a persisted event.

**Key subsystems:** the `ReactLoop` primitive (with a text-ReAct fallback for models lacking native
tool calling), seven reasoning patterns, the `DecisionEngine` (Jev/LLM providers — plus a gated mock
for tests — with a fallback
chain), the model router + budget service, the six-kind memory system (working, episodic, semantic,
curated, procedural/skills, user model, blackboard), skills with progressive disclosure, the tool
executor pipeline, the workflow spawner (depth/concurrency/budget limits), the gateway, and the
scheduler. **Packages & dependency direction:** `cli, server → runtime → {tools, mcp, gateway} → core`;
`core` depends only on `zod`, `yaml` and Node built-ins.

Mercury-only additions beyond Hermes parity: the Jev decision engine, reasoning patterns, multi-agent
workflow templates, RBAC/ABAC + API tokens, token budgets, the MCP *server*, a hash-chained audit log,
debug breakpoints and run replay, the web UI, i18n, and the polyglot tool protocol.



---

# Part XII — The trust stack: economics, governance, verification, reliability & proactivity

These five subsystems turn a capable agent into one you can hand real work and real credentials. All
are config-driven and backward-compatible — new keys default to safe values, and chaos and proactivity
are off until enabled.

## 12.1 Economics & routing

Mercury selects the cheapest model *likely to succeed* rather than always the biggest. Model profiles
carry a `lane` (`local` | `frontier` | `default`); the router infers task difficulty from cheap offline
signals and picks the cheapest model whose quality tier clears that bar, keeping routine work on the
near-zero-cost local lane and routing hard work to frontier/default models (`router.economics`:
`enabled`, `localLaneMaxDifficulty`, `qualityMargin`; each route reports `lane` and `qualityNeed`). On
top of recurring quotas, **hard per-task budgets** (`TaskBudgetService`) enforce a cost/token ceiling
per run — checked before every model call — and halt or escalate on exceed (`budgets.perTask`:
`enabled`, `maxCost`, `maxTokens`, `onExceed`, `projectedSteps`). The **Models & budgets** panel and
`GET /api/tasks[/:id]` show a live cost-vs-value card (cost so far, projected cost, value/cost ratio,
budget-used, over-budget flag).

## 12.2 Governance & security

Four layers guard sensitive actions. **Credential grants** (`GrantBroker`) are scoped, time-limited and
task-bound — no standing keys; ephemeral credentials are minted in memory and never persisted
(`GET/POST /api/grants`, `DELETE /api/grants/:id`, `security.grants`). **Policy-as-code**
(`PolicyCodeEngine`) evaluates `allow`/`deny`/`approve` rules (strictest wins) before sensitive tool
actions, e.g. "no payments over €100 without approval" (`GET /api/policies`, `POST /api/policies/test`,
`security.policies`). **Taint tracking** marks and propagates untrusted tool output and lets policy
rules gate on `whenTainted`. A matching `approve` rule asks a human even for a GREEN tool; calls it
does not match keep running without a prompt. The **replayable audit trail** (`buildTrace`, `GET /api/runs/:id/trace`)
turns a run into an ordered "why did you do that?" explanation. Managed from the **Governance** panel;
see [SECURITY.md](SECURITY.md) and [PERMISSIONS.md](PERMISSIONS.md).

## 12.3 Verification

Completion is decided on evidence. The verifier runs pluggable checks — `test` (real shell command,
exit 0 = pass), `schema` (JSON-schema), `assertion` (substring/regex/predicate) and `critic` (the Jev
decision engine as judge, no mock) — each returning a 0..1 confidence and a reason. The `Verifier`
aggregates them; below `verification.confidenceThreshold` the run is escalated for human review rather
than silently passing. Use the **Verification** panel or `GET /api/verifications[/:id]`,
`POST /api/verify`, `GET /api/escalations`, `POST /api/escalations/:id/resolve`. Checks are opt-in per
step; configure under `verification`.

## 12.4 Reliability engineering

`RunRecorder` snapshots a real run and `ReplayService` re-runs it through the live agent, diffing
status, tool sequence and output similarity to catch regressions (`mercury reliability
record|recordings|replay`, `GET/POST /api/recordings`, `POST /api/recordings/:id/replay`).
`ChaosController` injects failures/timeouts/latency into the real tool path — deterministic, seedable,
tool-glob gated, and **off by default** (`reliability.chaos.enabled = false`; `mercury reliability
chaos`, `GET /api/chaos`). `SloService` computes per-agent success rate, intervention/escalation rate
and cost-per-task vs targets (`mercury reliability slo`, `GET /api/slo`). See the **Reliability** panel
and `reliability` config; built on the primitives in [RELIABILITY.md](RELIABILITY.md).

## 12.5 Proactive (but not annoying)

Event sources produce events — `GatewayEmailSource` reacts to real inbound email via the gateway's
`gateway.inbound` event, `WebhookSource` ingests webhook/CI events via `POST /api/proactive/events`.
Declarative rules (source/kind glob + substring) map events to an optional agent action and base
priority. `scorePriority` scores each event 0..1 (urgent/security/CI-fail raise it, newsletters/FYIs
lower it); events ≥ `proactive.interruptThreshold` interrupt immediately, the rest defer into a digest
queue that is bundled and delivered on a cron (`proactive.digestCron`) via the scheduler. Drive it from
the **Proactive** panel or `mercury proactive rules|events|digest|emit|flush|poll` /
`GET /api/proactive`, `POST /api/proactive/events|digest/flush|poll`. Disabled by default; configure
under `proactive`.

The companion daemon does not repeat itself. It remembers what each companion
message contained (headlines, sources, a text hash) per skill and subject for
`proactive.dedup.windowDays` (30), tells the next run what was already delivered, removes items whose
sources were delivered before and does not send a message with nothing new. On the schedule a skill
runs at most once per `proactive.dedup.rerunHours` (20) for the same subject; `metadata.rerunHours`
in a SKILL.md overrides it (`urgent-mail`: 0). `mercury proactive daemon` and "Run companion now"
ignore the gap but not the content check, and print how many messages were not sent. Switch it off
with `proactive.dedup.enabled: false`. See `EXTENDING.md`, "Not repeating yourself".

## 12.6 Learning from runs

Mercury can learn from its own completed runs. The `LearningService` does three things, each degrading
gracefully when there isn't enough data. The subsystem is **on by default** (`learning.enabled: true`); it only
analyses finished runs, without a model call and without network traffic:

- **Experience hints** — at the start of a run it searches for a similar past *successful* run and
  injects a short hint into the agent's context (`hints.maxExamples`, `hints.minSimilarity`,
  `hints.lookback`). No similar run means no hint — nothing is forced.
- **Auto-tuned routing** — a `RouteLearner` hook in the model router records success rates per
  (difficulty bucket, model) and feeds them back to routing. The router only prefers a learned model
  once there are at least `routing.minSamples` samples above `routing.minSuccessRate`; otherwise it
  falls back to economics. A learning-adjusted decision is flagged `adjustedByLearning`.
- **Failure playbooks** — recurring error signatures and the remediation that later worked are
  persisted (`playbooks.minOccurrences`, `playbooks.minSimilarity`) so known failures can be avoided.

State is stored by DB **migration #6** (`learning_route_stats`, keyed by `(bucket, model)`, and
`learning_playbooks`, keyed by error signature). Inspect it from the CLI or API:

```bash
mercury learn stats [bucket]      # observed routing success rates (add --json)
mercury learn hints <task...>     # preview the hint that would be injected for a task
mercury learn playbooks           # recorded failure playbooks and their remediations
```

Over HTTP: `GET /api/learning` (status + config + route stats + playbooks; scope `audit.read`),
`GET /api/learning/stats` (`?bucket`), `GET /api/learning/playbooks` (`?limit`), `GET /api/learning/hint`
(`?task`). The web UI **Learning** panel (admin-only) shows the same status, auto-tuned routing table and
failure playbooks. Configure under `learning` (see Appendix B) and the [`learning` help](help/learning.md).

## 12.7 Self-distilling skills

Beyond the hand-written skills of §5.6, Mercury can **distil its own** reusable, parameterized skills
from runs that went well. The subsystem is **on by default** (`skills.distill.enabled: true`); a new skill stays
inert until an admin approves it.

- **Distillation** — after a successful run, or when you 👍 a run, the model writes a procedure from the
  calls of that run: when to use it, what to take from the request, the steps with their arguments and
  reasons, what to avoid and how to check the result. Mercury compares it with the calls and rejects steps
  that did not happen. A winning run needs at least `minToolCalls` tool calls to be eligible. A new trace that is ≥ `dedupMinSimilarity` similar to an
  existing skill updates it and bumps its version instead of creating a duplicate.
- **Governance** — new skills start as `pending` and are inert until approved, unless `autoApprove`
  promotes them immediately. Approve or retire from the **Distilled Skills** panel or over HTTP.
- **Promote/demote by evidence** — each use updates the skill's success-rate and average-cost stats;
  a skill below `retireBelowSuccessRate` after at least `minRunsBeforeRetire` uses is auto-retired,
  and `maxSkills` caps retention (oldest retired pruned first).
- **Reuse** — when an incoming task matches an approved skill ≥ `matchMinSimilarity`, the proven path
  is injected into the agent's system prompt as a strong "proven skill" plan hint.

State is stored by DB **migrations #7 and #20** (`distilled_skills`). Over HTTP: `GET /api/distilled-skills`
(list), `POST /api/distilled-skills/:id/approve`, `POST /api/distilled-skills/:id/retire` (auth-gated).
Configure under `skills.distill` (see Appendix B) and the [`skills` help](help/skills.md).

## 12.8 Deterministic run replay & time-travel debugging

Mercury persists a trace of every run's event stream so you can replay and debug it like a recording.
This is **on by default** (`replay.enabled: true`) and backward-compatible.

- **Trace** — each run's `input`, deterministic `seed`, ordered steps and (for forks) lineage are
  stored by DB **migration #8** (`run_traces`). `retainTraces` caps how many are kept.
- **Time-travel** — list traced runs, scrub the timeline, and inspect the reconstructed state at any
  step (LLM/tool-call counts, cost, tokens, taint). Per-step deltas are recomputed on demand; set
  `persistDeltas` to also store them (larger traces).
- **Fork & re-run** — pick a step, optionally edit an input, and re-run from there: a new linked run
  (`parent_run_id` + `from_step`) reuses the upstream prefix and deterministically recomputes
  everything downstream. The recomputed portion runs the real agent path, so governance/approvals
  still apply to it.

Programmatically via the `mercury.traces` facade (`listTraces`, `getTrace`, `getStateAt`, `replayFrom`).
Over HTTP: `GET /api/traces`, `GET /api/runs/:id/timetravel`, `GET /api/runs/:id/state?step=N`,
`POST /api/runs/:id/replay {fromStep, edits}`. The web UI **Run Replay** panel (admin-only) drives all
of this. Configure under `replay` (see Appendix B) and the [`replay` help](help/replay.md).

## 12.9 Evaluation-driven self-improvement

Mercury can turn real behaviour into a scored regression gate and let a **governed** auto-tuner improve
the agent against it. The harness is **on by default** (`evals.enabled: true`, safe — it only
reads/scores); the auto-tuner is **off by default** (`evals.autotune.enabled: false`, it mutates
config).

- **Promote** — turn a real (or 👍-rated) run into a labeled eval case capturing the input and the
  expected tools / output substrings / cost ceiling, grouped into a suite.
- **Score** — run a suite and get a deterministic, weighted 0..1 score over **pass-rate**,
  **cost-per-task**, **intervention-rate** and **output-similarity** (weights under `evals.weights`).
  Scores are persisted (retention `evals.retainScores`) and trendable.
- **Tune (governed)** — propose changes (model routing, pattern, temperature, skill promote/retire,
  prompt); each is tested against the suite and accepted **only** if it improves the score by at least
  `evals.autotune.minImprovement` **without** exceeding the per-task budget ceiling
  (`evals.costCeiling`) or touching governance-protected config (`security.*`, `governance.*`,
  `approvals.*`, `policies.*`). Accepted tunes auto-apply only when both `autotune.enabled` and
  `autotune.autoApply` are set; otherwise they await explicit approval.
- **Reverse** — every applied tune is versioned and reversible.

State is stored by DB **migrations #9/#10** (`eval_suites`, `eval_cases`, `eval_scores`,
`tune_history`). Programmatically via the `mercury.evals` facade (`promoteRun`, `runSuite`,
`proposeTune`, `applyTune`, `revertTune`, `listTunes`). Over HTTP: `GET/POST /api/evals/*` (auth-gated;
reads need `audit.read`, mutations `config.manage`). The web UI **Evaluations & Auto-tune** panel
(admin-only) drives all of this. Configure under `evals` (see Appendix B) and the
[`evals` help](help/evals.md).

## 12.10 Sharable Agent Bundles

Package a running agent's configuration into one portable, signed artifact ("Mercury pack") and install
it into another instance in one command. **On by default** (`bundles.enabled: true`).

```bash
mercury bundle export --sections skills,workflows,personality --out team.mbundle
mercury bundle inspect team.mbundle          # manifest + sections + signature/compat, no install
mercury bundle install team.mbundle          # verify signature → check compat → idempotent apply
mercury bundle list                          # installed bundles
```

- **Export** any subset of `skills`, `workflows`, `personality`, `policy`, `mcp` into a bundle with a
  manifest (name, version, `mercuryVersion`, `formatVersion`) and an HMAC-SHA256 signature.
- **Integrity** — install verifies the signature (any tampering fails) when `bundles.requireSignature`,
  and checks version/compatibility before applying.
- **Idempotent** — re-installing the same bundle digest is a no-op.
- **Governed** — bundled `policy` and `mcp` sections are **queued for approval** (not applied silently)
  unless `bundles.autoApprovePolicy` / `bundles.autoApproveMcp` are set; approve them with **Approve** in the
  panel or `POST /api/bundles/:id/approve`. Approved MCP servers connect without a restart.
- **Sections replace** — an applied section replaces the whole matching config section of this instance.

State is stored by DB **migration #11** (`installed_bundles`); **migration #19** adds the contents of the sections that wait
for approval. Programmatically via the
`mercury.bundles` facade (`export`, `exportToFile`, `inspect`, `install`, `approvePending`, `list`).
Over HTTP: `GET/POST /api/bundles/*` (auth-gated). The web UI **Agent Bundles** panel (admin-only)
offers export/download, choosing a file (inspected at once), install and approve. Configure under `bundles` (see Appendix B) and the
[`bundles` help](help/bundles.md).

## 12.11 Governed long-term memory & knowledge

The memory subsystem is **policy-governed, PII-aware, retention-bounded, namespaced and
auditable**, plus a knowledge/RAG store with provenance. Everything is **off/soft by default** and
backward-compatible.

```bash
mercury memory remember "The report is due on Nov 22" --ns releases
mercury memory recall "release date" --ns releases
mercury memory ns                                  # namespaces with counts
mercury memory knowledge add "$(cat handbook.md)" --title Handbook
mercury memory knowledge add --file ./report.pdf --title "Q3 report"   # ingest a PDF/DOCX/XLSX/PPTX/MD/TXT/… file
mercury memory knowledge search "how do teams work"
mercury memory audit --decision redact            # governed decision ledger
```

- **Namespaces** add a dimension on top of the per-user scope; retention (`memory.retention.*`) prunes
  by TTL and max-items-per-namespace.
- **PII** is detected and either redacted (default) or blocked (`memory.governance.pii.*`); set
  `memory.governance.enforcePolicy` to route reads/writes through the policy engine.
- **Audit** — every governed decision lands in the queryable `memory_audit` ledger (`mercury memory
  audit`, `GET /api/memory/audit`) and the global audit bus.
- **Knowledge/RAG** — ingest documents (chunk + embed) and recall with provenance via hybrid
  FTS+vector search; when `memory.knowledge.enabled`, knowledge grounds the agent's context. Memory
  config is a shareable **bundle section**, and evals can measure the memory lift.
- **Document file ingestion** — ingest document *files* (PDF, DOCX, XLSX, PPTX, Markdown, TXT, JSON,
  CSV, HTML), not just pasted text, via `mercury memory knowledge add --file <path>`, the
  `POST /api/memory/knowledge` raw-body/base64 upload, the Web UI Memory file picker, or the
  `knowledge_ingest` agent tool. Text is extracted (PDFs via `pdftotext`, Office via `unzip`),
  size-capped (`memory.knowledge.maxIngestBytes`), truncated at 100 000 chars, and re-ingesting the same
  filename/uri updates in place. See the [`memory` help](help/memory.md).

Programmatically via the `mercury.memory` facade (new methods `namespaces`, `auditLog`,
`addKnowledge`, `searchKnowledge`); state is stored by DB **migrations #12–#13**. Configure under
`memory` (see Appendix B) and the [`memory` help](help/memory.md).

## 12.12 Multi-agent orchestration — teams

Compose role-specialised agents into one governed, budget-aware run. **Off by default**
(switch it on with `teams.enabled: true`).

```bash
mercury team create researchers \
  --members "lead:plan the research;writer:draft the report" --strategy coordinator
mercury team run researchers "Summarise the latest release" --budget 2
mercury team runs                                  # recent run records
mercury team show researchers
```

- **Strategies** — `coordinator` (plan → parallel workers → synthesise), `pipeline` (sequential, output
  chained) or `debate` (all answer → synthesise/pick).
- **Governed** — runs check `teams.run` policy, honour an optional approval gate and a per-run
  **budget ceiling** (members skipped once hit); `teams.manage` (admin) governs create/delete.
- **Resilient** — a failing member becomes an `error` step (run status `partial`) instead of crashing
  the whole run. Definitions and run records are persisted and auditable.

Programmatically via the `mercury.teams` facade; state is stored by DB **migrations #14–#15**.
Over HTTP: `GET/POST /api/teams/*` (auth-gated). The web UI **Teams** panel (admin-only) creates and
runs teams. Configure under `teams` (see Appendix B) and the [`teams` help](help/teams.md).

---

## Appendix A — Full CLI reference

The CLI is invoked as `mercury <command>` once installed (`npm link` or the published bin), or as
`node packages/cli/dist/bin.js <command>` from a source checkout. Every command accepts `--help`.
Global behaviour: configuration is resolved from defaults < `~/.mercury/config.yaml` < environment
variables < CLI flags (see Appendix B), and `MERCURY_HOME` overrides the data directory for any command.

| Command | Purpose | Key flags / sub-arguments |
| --- | --- | --- |
| `chat [message]` | One-shot or interactive chat with the agent. With no message, starts an interactive REPL. | `--model <id>`, `--session <id>`, `--pattern <name>`, `--folder <dir>`, `--no-folder`, `--user <id>` |
| `serve` | Start the HTTP server (REST + SSE + web UI + MCP endpoint). | `--port <n>` (default 3000) |
| `setup` | Interactive first-run wizard: creates the admin user, picks a provider and default model, chooses where shell/code run (isolated in Docker, or host), writes config. | `--username`, `--password`, `--provider`, `--model`, `--execution isolated\|host` |
| `model [provider/model]` | Show the active default model, or set it (e.g. `model openai/gpt-4o`). | — |
| `fallback` | Manage the automatic provider/model fallback chain (`llm.fallback`) tried, in order, when a model is unavailable. | `list`, `add <provider> <model> [--base-url u]`, `remove <provider> <model> --force`, `clear --force` |
| `route` | Manage criteria-based model selection (`llm.routing`): pick a model by request criteria/tags. | `list`, `add <provider> <model> [criteria...]`, `remove <provider> <model> --force`, `clear --force` |
| `tools` | Inspect and toggle tools; set a tool's approval traffic light. | `list`, `toolsets`, `enable <name>`, `disable <name>`, `state <tool> [green\|yellow\|red]` |
| `skills` | Manage skills (progressive-disclosure procedural memory). | `list`, `view <name>`, `install <src>` |
| `memory` | Governed long-term memory and knowledge layer; `memory provider` selects and checks the one external memory provider. | `remember <text>`, `recall <query>`, `forget <id>`, `ns`, `knowledge add\|search`, `audit`, `provider list\|status\|use <name>\|off` (`--json`) |
| `schedule` | Manage scheduled tasks. | `list`, `add --when "<cron / natural>"`, `pause <id>`, `resume <id>`, `delete <id>`, `run <id>` |
| `workflow` | Run and list multi-agent workflows (incl. `planner-executor`). | `list`, `run <name> <input>` |
| `learn` | Inspect learning from runs (experience hints, auto-tuned routing, failure playbooks). | `stats [bucket]`, `hints <task...>`, `playbooks`; `--json`, `--limit <n>` |
| `config` | Inspect and edit configuration. | `path`, `get <key>`, `set <key> <value>` |
| `gateway` | Manage the messaging gateway and device pairing. | `status`, `start`, `pending`, `pair <CODE>` |
| `mcp` | MCP client/server helpers and curated presets (incl. 14 optional integrations). | `status` (default), `presets` (`--json`), `enable <preset>` (`--name <n>`, `--connect`), `disable <server>`, `list`, `serve` |
| `user` | User administration (admin only). | `list`, `add`, `passwd`, `role`, `delete` |
| `token` | Manage API tokens. | `list`, `create <name> --scopes <...>`, `revoke <id>` |
| `audit` | Read and verify the hash-chained audit log (admin). | `list` (filters: `--actor <id>`, `--action <name\|prefix>`, `--target <t>`, `--since <ISO>`, `--until <ISO>`, `--limit <n>`, `--offset <n>`, `--json`), `verify` |
| `plugins` | List loaded plugins; install, update or remove plugins, including the bundled memory providers. | `list`, `bundled`, `install <name\|path\|git-url>` (`--name`, `--force`, `--build`), `update <name>\|--all`, `remove <name> --force` (`--json`) |
| `wiki` | Manage the LLM Wiki — ingest immutable sources, query synthesised pages, lint. See [WIKI.md](WIKI.md). | `init`, `status`, `ingest <path\|->` (`--name`, `--instruction`), `query "<q>"` (`--k <n>`), `lint` (`--delta`, `--no-llm`) |
| `addin` | Inspect or scaffold declarative add-ins (tools / personalities / permission profiles dropped into `<dataDir>/addins/`, no source edits). See [ADDINS.md](ADDINS.md). | `list`, `scaffold <name>` |
| `perms` | Inspect per-agent/personality permission profiles and their effective (intersection) policy. See [PERMISSIONS.md](PERMISSIONS.md). | `list`, `show <personality>` |
| `import-agent [path]` | Import an existing Hermes agent/config (default `~/.hermes`). | — |
| `new <kind> <name>` | Scaffold a new extension. `kind` ∈ `tool\|skill\|workflow\|adapter\|plugin`. | `--lang <python\|js\|go\|cpp\|java>` |
| `replay <runId>` | Re-run a recorded run from its persisted events (debugging). | — |
| `receipt` | **Signed run receipts**: what a run did, who approved each action, policy rule, cost, audit anchor. See [help/autonomy.md](help/autonomy.md). | `list` (`--json`), `<runId>`, `verify <runId>` |
| `undo <runId>` | **Undo**: restore the workspace files a run changed; files changed since are reported as conflicts and skipped. | `--force` |
| `autonomy` | **Per-tool autonomy levels 0-3**, earned by clean calls (admin for changes). | `list` (`--all`, `--json`), `mode <off\|track\|enforce>`, `pin <tool> <level>`, `reset <tool>` |
| `eval` | Run the built-in deterministic self-evaluation suite against the agent and report pass/score with per-run token/cost accounting. | `--tag <tag>` (filter: `basic\|tools\|memory\|reasoning\|grounding`), `--json` |
| `bundle <list\|export\|inspect\|install>` | **Sharable agent bundles** — export selected config sections to a signed bundle, inspect one without installing, install one (verify signature → check compat → idempotent governed apply), or list installed bundles. | `--sections <a,b>`, `--out <file>`, `--version <v>`, `--desc <text>`, `--author <name>`, `--json` |
| `doctor` | Environment / configuration health check (see Appendix E). | — |
| `update` | Update to the latest or a named release, depending on the install type: an npm install through `npm install`, a git checkout with `git pull --ff-only`, `npm install`, `npm run build`. Does not restart a running server; the Settings → Updates panel moves between release tags and restarts (see [help/updates.md](help/updates.md)). | — |
| `help [topic]` | Show help; with a topic, prints the matching help doc. | — |
| `version`, `-v` | Print the version (prints `mercury 6.8.0`). | — |

> **Version note.** This guide documents the **6.8.0** release (every workspace `package.json` is `6.8.0`).
> `mercury version` in `packages/cli/src/bin.ts` resolves its string dynamically from the CLI
> package.json, so it reports `mercury 6.8.0` and tracks the release automatically.

> Honest-status note: `update` was run against the real npm registry and the real GitHub repository on Ubuntu,
> macOS and Windows. `import-agent` has not been run against a real Hermes install, and `install.sh` has not been
> run at all.

---

## Appendix B — Full configuration key reference

Configuration lives in `~/.mercury/config.yaml` (YAML). Precedence, lowest to highest: **built-in
defaults → config file → environment variables → CLI flags**. Every key below is optional; the value
shown is the default applied when the key is omitted. Keys are grouped by their top-level section.

### Top level

| Key | Default | Notes |
| --- | --- | --- |
| `dataDir` | `''` | Data directory; empty means `~/.mercury` (or `MERCURY_HOME`). |
| `locale` | `'en'` | UI/response locale. |
| `logLevel` | `'info'` | One of `debug`, `info`, `warn`, `error`, `silent`. |
| `debug` | `false` | Enables verbose debug behaviour. |

### `server`

| Key | Default | Notes |
| --- | --- | --- |
| `server.host` | `0.0.0.0` | Bind address. |
| `server.port` | `3000` | Listen port. |
| `server.publicUrl` | *(unset)* | External base URL (for links/webhooks). |
| `server.rateLimit.windowMs` | `60000` | Rate-limit window (ms). SQLite-backed limiter (`rate_limits` table). |
| `server.rateLimit.max` | `300` | Max requests per window. |
| `server.maxBodyBytes` | `31457280` (30 MB) | Max request body size. |

### `auth`

| Key | Default | Notes |
| --- | --- | --- |
| `auth.tokenTtlHours` | `168` (7 days) | JWT lifetime. |
| `auth.allowRegistration` | `true` | Allow self-registration via `/api/auth/register`. |

### `llm`

| Key | Default | Notes |
| --- | --- | --- |
| `llm.defaultModel` | `'auto'` | `auto` defers to the router. |
| `llm.providers` | `{}` | Map of provider → `{ type, baseUrl?, apiKey?, apiKeyEnv?, headers?, enabled:true }`. |
| `llm.models` | `[]` | Each: `{ id, tags[], quality:0.5, costPer1MInput:0, costPer1MOutput:0, latencyMs:1000, contextWindow:8192, maxOutputTokens?, params?, tools:true, vision:false, audio:false, json:true, enabled:true }`. `maxOutputTokens`: longest answer (unset: the provider decides). `params`: `temperature` (`null` sends none) and further request fields. |
| `llm.retries` | `2` | Max retries of a retryable provider error (per model, before fallback). |
| `llm.retryBackoffMs` | `500` | Base delay for exponential backoff between retries (`base·2^attempt`). |
| `llm.retryJitter` | `0.5` | Jitter fraction (0..1) added to each backoff delay to avoid thundering-herd retries. |
| `llm.timeoutMs` | `120000` | LLM call timeout. For an answer that arrives piece by piece: the longest pause; in total it may take ten times as long. |
| `llm.circuitBreaker.enabled` | `true` | Per-model circuit breaker. A model that keeps failing with *retryable* errors (429/5xx/network) trips its breaker and is skipped fast (falling back to the next model) until it cools down; non-retryable 4xx/validation errors never trip it. Set `false` to bypass entirely. See [RELIABILITY.md](RELIABILITY.md). |
| `llm.circuitBreaker.failureThreshold` | `5` | Retryable failures within the window needed to open the breaker. |
| `llm.circuitBreaker.cooldownMs` | `30000` | Time the breaker stays open before allowing a trial call (ms). |
| `llm.circuitBreaker.halfOpenSuccesses` | `1` | Successful trial calls needed to close again from half-open. |
| `llm.circuitBreaker.windowMs` | `60000` | Rolling window (ms) over which failures are counted while closed. |
| `llm.fallback` | `[]` | **Automatic fallback chain.** Ordered list of `{provider, model, baseUrl?}` tried, in order, when the primary model is unavailable (model-not-found, bad/missing key, connection refused, rate-limit/overload). Request-intrinsic errors (context-overflow, bad-request, content-policy) are not retried on another model. Manage with `mercury fallback`. |
| `llm.routing` | `[]` | **Criteria-based model selection.** List of `{provider, model, criteria[]}`; per request the most-specific entry whose criteria (profile tags: general/code/reasoning/fast/cheap/vision/local/private) all match is chosen. Empty criteria or `['default']` = catch-all. The selected model still uses the fallback chain. Manage with `mercury route`. |

### `selfExtension` — self-extending tools / dynamic tool synthesis

**HIGH-RISK; disabled by default.** Lets Mercury look for missing tools in current and past requests and
build them. The whole subsystem is a hard no-op while `enabled` is false. Manage with `mercury selfextend`.

| Key | Default | Notes |
| --- | --- | --- |
| `selfExtension.enabled` | `false` | Master kill-switch. Everything is a no-op while false. |
| `selfExtension.missThreshold` | `3` | How many runs must have missed a tool before Mercury builds it unasked. A tool that was asked for is built at once. |
| `selfExtension.autoApprove` | `false` | If true, validated tools are approved automatically (NOT recommended). |
| `selfExtension.reflect` | `true` | Look for missing tools after each run and in past runs. |
| `selfExtension.autoBuild` | `true` | Build recognised missing tools unasked. With false, gaps are only listed. |
| `selfExtension.maxBuildsPerDay` | `3` | Upper limit of unasked builds in 24 hours. |
| `selfExtension.maxRepairs` | `2` | How often a draft that fails its checks goes back to the author with the error (0 to 5). |
| `selfExtension.lookBackHours` | `24` | Interval at which past requests are examined. `0`: only with `mercury selfextend reflect`. |
| `selfExtension.allowFilesystem` | `false` | Allow drafts to declare filesystem access (deny-by-default). |
| `selfExtension.allowNetwork` | `false` | Allow drafts to declare network access (deny-by-default). |
| `selfExtension.allowedHosts` | `[]` | Exact hosts or `*.suffix` wildcards a networked draft may reach. |
| `selfExtension.allowShell` | `false` | Allow drafts to declare shell access (strongly discouraged). |
| `selfExtension.runtimes` | `['python','node']` | Runtimes a draft may target. |
| `selfExtension.timeoutMs` | `15000` | Per-execution wall-clock limit (compile, test, run). |
| `selfExtension.maxOutputChars` | `20000` | Output cap per execution. |
| `selfExtension.dir` | *(dataDir/synth-tools)* | Where approved tool folders persist. |

### `router`

| Key | Default | Notes |
| --- | --- | --- |
| `router.enabled` | `true` | Enable model routing. |
| `router.weights.quality` | `1` | Scoring weight. |
| `router.weights.cost` | `0.3` | Scoring weight (lower cost preferred). |
| `router.weights.latency` | `0.2` | Scoring weight (lower latency preferred). |
| `router.rules` | `[]` | Each rule matches by regex/tags → forces a model. |
| `router.fallback` | `[]` | Ordered fallback model ids. |
| `router.useDecisions` | `true` | Let the decision engine pick among top candidates. |
| `router.topK` | `3` | Candidate pool size handed to the decision engine. |

### `budgets`

| Key | Default | Notes |
| --- | --- | --- |
| `budgets.enabled` | `true` | Enforce token/cost budgets. |
| `budgets.adminBypass` | `true` | Admins are not budget-limited. |
| `budgets.rules` | `[]` | Each: `{ user:'*', model:'*', period:'daily'\|'monthly', maxTokens?, maxCost? }`. |

### `decision`

| Key | Default | Notes |
| --- | --- | --- |
| `decision.provider` | `'auto'` | `auto`, `jev`, or `llm`. (`mock` removed from the enum; a mock provider is appended only under `MERCURY_ENABLE_MOCK=1`.) |
| `decision.jev.model` | `'typesafe/jev-1.16'` | Jev model id. |
| `decision.jev.baseUrl` | `'https://openrouter.ai/api/v1'` | Jev endpoint. |
| `decision.jev.apiKeyEnv` | `'OPENROUTER_API_KEY'` | Env var holding the key. Without it, the key of an enabled OpenRouter provider is used. |
| `decision.jev.timeoutMs` | `20000` | Jev call timeout. |
| `decision.llmModel` | `'auto'` | Model used when provider falls back to LLM. |
| `decision.thresholds.injection` | `0.7` | Prompt-injection block threshold, compared with the highest score of all pieces of the text. |
| `decision.thresholds.toolApproval` | `0.8` | Auto-approve confidence threshold. |
| `decision.thresholds.triageReview` | `0.8` | Gateway triage review threshold. |
| `decision.thresholds.retry` | `0.6` | Retry-decision threshold. |
| `decision.thresholds.answerQuality` | `0.5` | Reflection answer-quality threshold. |
| `decision.use.*` | all `true` | Toggles: `routing`, `patternSelection`, `toolGate`, `injection`, `triage`, `reflection`. |

### `agent`

| Key | Default | Notes |
| --- | --- | --- |
| `agent.pattern` | `'react'` | Default reasoning pattern. |
| `agent.maxIterations` | `12` | Max reasoning steps per turn. With a project folder: `tools.projectFolders.maxIterations`. |
| `agent.maxSubagents` | `3` | Max concurrent sub-agents. |
| `agent.maxDepth` | `2` | Max sub-agent nesting depth. |
| `agent.personality` | `'default'` | Personality profile. |
| `agent.temperature` | `0.3` | Sampling temperature. A `temperature` in `params` of the model counts more. |
| `agent.textReactFallback` | `true` | Use text-based ReAct when native tool calling is unavailable. |
| `agent.nudgeEvery` | `8` | Steps between progress nudges. |
| `agent.compression.threshold` | `0.75` | Context-fraction trigger for compression. It starts earlier when `maxOutputTokens` of the model needs more room. |
| `agent.compression.keepLast` | `6` | Recent messages kept verbatim. |
| `agent.toolTimeoutMs` | `60000` | Per-tool execution timeout. |

### `memory`

| Key | Default | Notes |
| --- | --- | --- |
| `memory.memoryCharLimit` | `2200` | Curated MEMORY.md size cap. |
| `memory.userCharLimit` | `1375` | Curated USER.md size cap. |
| `memory.recallK` | `5` | Items recalled per turn. |
| `memory.embeddings.provider` | `'hash'` | `hash`, `openai`, or `ollama`. |
| `memory.embeddings.model` | `'text-embedding-3-small'` | Embedding model (non-hash providers). |
| `memory.embeddings.dims` | `256` | Embedding dimensions. |
| `memory.embeddings.baseUrl` | *(unset)* | Override endpoint. |
| `memory.external.provider` | `'none'` | Active external memory provider (`mem0`, `hindsight`, `supermemory`); `none` = off. |
| `memory.external.redactPii` | `true` | Also scrub PII from provider traffic; secrets are always scrubbed. |
| `memory.external.maxRecall` | `3` | Max provider hits merged into one recall. |
| `memory.external.timeoutMs` | `5000` | Per-call timeout (min 100). Raise for slow providers. |
| `memory.external.prefetch` | `true` | Merge provider hits into the per-turn memory section. |
| `memory.external.syncTurns` | `false` | Send each completed turn to the provider (if supported). |
| `memory.external.retryQueueMax` | `100` | Size of the retry queue for failed background writes. |
| `memory.external.retryDelayMs` | `2000` | Delay before a queued retry. |
| `memory.external.allowPrivateNetworks` | `false` | Allow `localhost`/LAN providers (self-hosted). |
| `memory.external.allowedHosts` | `[]` | Optional egress allow-list; when set, redirects are not followed. |

### `skills`

| Key | Default | Notes |
| --- | --- | --- |
| `skills.dirs` | `[]` | Extra skill directories. |
| `skills.autoCreate` | `true` | Auto-distil skills from successful runs. |
| `skills.minToolCallsForSkill` | `4` | Minimum tool calls before a run becomes a skill. |
| `skills.distill.enabled` | `true` | **Self-distilling skills** master switch (distil / match / record). |
| `skills.distill.autoApprove` | `false` | Skip review and mark newly distilled skills approved immediately. |
| `skills.distill.minToolCalls` | `2` | A winning run must have made at least this many tool calls to distil a skill. |
| `skills.distill.matchMinSimilarity` | `0.3` | Min similarity (0..1) to reuse an approved skill for an incoming task. |
| `skills.distill.dedupMinSimilarity` | `0.6` | Min similarity (0..1) to treat a new trace as the same skill (dedup/version). |
| `skills.distill.minRunsBeforeRetire` | `5` | Uses required before a skill is eligible for auto-retire. |
| `skills.distill.retireBelowSuccessRate` | `0.5` | Auto-retire an approved skill below this observed success rate. |
| `skills.distill.maxSkills` | `500` | Hard cap on stored distilled skills (oldest retired pruned beyond it). |

### `replay`

| Key | Default | Notes |
| --- | --- | --- |
| `replay.enabled` | `true` | Persist a per-run bus-event trace for time-travel replay. |
| `replay.retainTraces` | `1000` | Max run traces retained (oldest pruned beyond it). |
| `replay.persistDeltas` | `false` | Also persist per-step state deltas (larger traces; faster state reconstruction). |

### `evals`

| Key | Default | Notes |
| --- | --- | --- |
| `evals.enabled` | `true` | Master switch for the eval harness, facade and endpoints (safe: read/score only). |
| `evals.retainScores` | `500` | Max recorded suite scores retained per suite (oldest pruned first). |
| `evals.weights.passRate` | `0.5` | Weight of pass-rate in the aggregate score (normalized internally). |
| `evals.weights.cost` | `0.2` | Weight of the cost-per-task metric. |
| `evals.weights.intervention` | `0.15` | Weight of the intervention-rate metric. |
| `evals.weights.similarity` | `0.15` | Weight of the output-similarity metric. |
| `evals.costCeiling` | `0.05` | Cost ($) treated as worst-acceptable cost-per-task (normalizes the cost metric **and** gates tuning). |
| `evals.autotune.enabled` | `false` | **Governed auto-tuner** master switch (it mutates config — off by default). |
| `evals.autotune.minImprovement` | `0.02` | Minimum absolute score gain (0..1) a proposal must deliver to be accepted. |
| `evals.autotune.maxProposals` | `8` | Max proposals evaluated per tune request (runaway guard). |
| `evals.autotune.autoApply` | `false` | Apply an accepted proposal automatically; when false, applying needs explicit approval. |

### `bundles`

| Key | Default | Notes |
| --- | --- | --- |
| `bundles.enabled` | `true` | Master switch for export/inspect/install (facade, CLI and endpoints). |
| `bundles.dir` | `''` | Bundle storage directory; empty → `<dataDir>/bundles`. |
| `bundles.signingSecret` | `mercury-bundle-default-key` | HMAC-SHA256 signing secret; **override in production** for authenticity. |
| `bundles.requireSignature` | `true` | Reject a bundle whose signature is missing or does not verify (tamper/compat guard). |
| `bundles.autoApprovePolicy` | `false` | Apply bundled policy-as-code rules immediately instead of queuing for approval. |
| `bundles.autoApproveMcp` | `false` | Apply bundled MCP presets/servers immediately instead of queuing for approval. |

### `memory` governance & knowledge

| Key | Default | Meaning |
|---|---|---|
| `memory.governance.mode` | `off` | `off` \| `soft` \| `strict`. `strict` enforces namespace allow-lists and PII blocking. |
| `memory.governance.enforcePolicy` | `false` | Route `remember`/`recall`/`forget` through the policy engine (`memory.read`/`memory.write`). |
| `memory.governance.pii.detect` | `true` | Detect PII (email, card, SSN, IP, phone) on write. |
| `memory.governance.pii.redact` | `true` | Replace detected PII with placeholders before storing. |
| `memory.governance.pii.block` | `false` | Reject writes that contain PII (instead of redacting). |
| `memory.retention.ttlDays` | `0` | Prune facts older than N days (0 = keep forever). |
| `memory.retention.maxItemsPerNamespace` | `0` | Max facts kept per namespace; oldest pruned (0 = unbounded). |
| `memory.namespaces.default` | `default` | Namespace used when none is given. |
| `memory.namespaces.allowed` | `[]` | When set (strict), only these namespaces are accepted. |
| `memory.knowledge.enabled` | `false` | Enable the knowledge/RAG store and ground `buildContext()` with it. |
| `memory.knowledge.chunkChars` | `900` | Target characters per knowledge chunk. |
| `memory.knowledge.chunkOverlap` | `120` | Character overlap between consecutive chunks. |
| `memory.knowledge.recallK` | `4` | Default number of knowledge chunks recalled. |

### `teams`

| Key | Default | Meaning |
|---|---|---|
| `teams.enabled` | `false` | Master switch for the teams module, facade, CLI and endpoints. |
| `teams.maxMembers` | `8` | Maximum members allowed in a team definition. |
| `teams.defaultStrategy` | `coordinator` | `coordinator` \| `pipeline` \| `debate` when a team omits a strategy. |
| `teams.budget` | `0` | Per-run total cost ceiling (0 = no ceiling); members are skipped once hit. |
| `teams.requireApproval` | `false` | Gate every team run behind an approval. |

### `reflection`

| Key | Default | Notes |
| --- | --- | --- |
| `reflection.enabled` | `true` | Enable post-run reflection. |
| `reflection.lessons` | `true` | Record lessons learned. |
| `reflection.userModel` | `true` | Update the per-user model. |

### `learning`

| Key | Default | Notes |
| --- | --- | --- |
| `learning.enabled` | `true` | Master switch for learning from runs. |
| `learning.hints.enabled` | `true` | Inject a hint from the most similar past successful run. |
| `learning.hints.maxExamples` | `1` | Past-success examples summarised into the hint. |
| `learning.hints.minSimilarity` | `0.15` | Min token-overlap similarity (0..1) to count as "similar". |
| `learning.hints.lookback` | `50` | Candidate past runs considered (most recent first). |
| `learning.routing.enabled` | `true` | Adjust routing from observed per-(bucket, model) outcomes. |
| `learning.routing.minSamples` | `5` | Min recorded runs for a pair before it influences routing. |
| `learning.routing.minSuccessRate` | `0.5` | A learned model must clear this success rate to be preferred. |
| `learning.playbooks.enabled` | `true` | Persist recurring failure signatures → remediation. |
| `learning.playbooks.minOccurrences` | `2` | Occurrences before a playbook is surfaced. |
| `learning.playbooks.minSimilarity` | `0.2` | Min task similarity (0..1) to surface a playbook. |

### `composition`

| Key | Default | Notes |
| --- | --- | --- |
| `composition.enabled` | `true` | Enable skill/tool composition (the `skill_compose` tool). |
| `composition.maxDepth` | `5` | Hard max nesting depth of sub-skill invocations (cycle guard). |
| `composition.maxSteps` | `40` | Max steps a single composition may run. |
| `composition.cache.enabled` | `true` | Cache intermediate composition results. |
| `composition.cache.ttlMs` | `300000` | Cache entry TTL (5 min). |
| `composition.cache.maxSize` | `500` | Max cached entries. |

### `workflows`

| Key | Default | Notes |
| --- | --- | --- |
| `workflows.planner.enabled` | `false` | Auto planner-executor pattern (off; the template is always usable by name). |
| `workflows.planner.minSteps` | `3` | Minimum steps a planned workflow must attempt. |
| `workflows.planner.targetSteps` | `5` | Target number of steps the planner aims for. |
| `workflows.planner.maxSteps` | `12` | Hard cap on steps (runaway guard; also bounded by the workflow budget). |
| `workflows.planner.replanOnFailure` | `true` | Re-plan remaining steps on a failed step instead of stopping. |

### `tools`

| Key | Default | Notes |
| --- | --- | --- |
| `tools.disabled` | `[]` | Globally disabled tool names. |
| `tools.toolsets` | `{}` | Per-toolset overrides. |
| `tools.platforms` | `{}` | `{ <name>: { disabledToolsets[] } }` per gateway platform. |
| `tools.approvals.mode` | `'manual'` | `manual`, `auto`, `smart`, or `deny`. |
| `tools.approvals.toolStates` | `{}` | Per-tool traffic light overrides: `{ <tool>: 'green' \| 'yellow' \| 'red' }` (defaults: red for the `exec` toolset and `delete_file`, else green). |
| `tools.approvals.permissionMode` | `'default'` | `plan` (read-only), `default`, `auto-edit`, or `yolo`. |
| `tools.approvals.rules` | `[]` | Admin approval rules `{ tool?, toolset?, risk?, appliesTo, decision }`; first match wins; `decision` = `allow` \| `deny` \| `gate` \| `ask`. |
| `tools.approvals.unattended` | `'gate'` | When no approver can answer: `gate`, `deny`, or `wait`. |
| `tools.approvals.apiAnswerablePlatforms` | `['web']` | Platforms whose approvals are answered via the HTTP API / web UI. Chat platforms where a person can answer need no entry. |
| `tools.approvals.timeoutMs` | `60000` | How long an answerable approval waits. |
| `tools.codeExecution.approval` | `'ask'` | Code-execution gate: `ask`, `allow`, or `deny`. |
| `tools.hostAccess.nonAdmin` | `'approve'` | Host-access tools for non-admins: `approve` (admin must approve), `deny`, or `allow`. |
| `tools.jail.roots` | `[]` | Allowed filesystem roots (path jail). |
| `tools.jail.allowOutside` | `false` | Allow access outside the jail. |
| `tools.terminal.backend` | `'auto'` | `auto` (Docker when reachable, else refused), `docker`, `local` (host), or `ssh`. |
| `tools.terminal.dockerImage` | `'node:22-slim'` | Image for the Docker backend. |
| `tools.terminal.ssh` | `{ host?, user?, keyPath? }` | SSH backend target. |
| `tools.terminal.timeoutMs` | `60000` | Terminal command timeout. The model may ask for up to 10 minutes. |
| `tools.projectFolders.image` | `'auto'` | Container image of project folders. `auto` builds one on first use. |
| `tools.projectFolders.memory` | `'4g'` | Memory of the container. |
| `tools.projectFolders.cpus` | `2` | Processors of the container. |
| `tools.projectFolders.maxIterations` | `100` | Steps one message may take in a project folder. |
| `tools.projectFolders.model` | `''` | Model for conversations with a project folder. Empty: the default model. A model the user chose wins. |
| `tools.codeMode.default` | `'ask'` | Mode of a new conversation with a project folder: `ask`, `plan`, `auto` or `off`. |
| `tools.codeMode.extraTools` | `[]` | Tools or toolsets to add to the ones for programming. |
| `tools.codeMode.finishCheck` | `true` | Changed files must be checked before a run ends. |
| `tools.codeMode.approvalTimeoutMs` | `900000` | How long a question to the user waits. |
| `tools.codeMode.shellUndo` | on, 10,000 files, 200 MB | Make changes by shell commands reversible (`enabled`, `maxFiles`, `maxMb`). |
| `tools.web.searchProvider` | `'duckduckgo'` | `duckduckgo`, `searxng`, or `brave`. (`mock` removed.) |
| `tools.web.searxngUrl` | *(unset)* | SearXNG instance URL. |
| `tools.web.braveUrl` | `https://api.search.brave.com` | Base address of the Brave Search API. Change it for a gateway that speaks the same API. The key is `BRAVE_API_KEY`. |
| `mcp.servers.<name>.timeoutMs` | *(unset)* | How long one call to a tool of this MCP server may take. Unset: `agent.toolTimeoutMs`. |
| `wiki.scope` | `'shared'` | `shared`: one wiki for all users. `user`: one wiki per user. See [WIKI.md](WIKI.md). |
| `tools.web.allowPrivateNetworks` | `false` | SSRF guard: allow private ranges. |
| `tools.web.maxBytes` | `2000000` | Max fetch size. |
| `tools.web.render` | `false` | `web_read` default backend: `false` = HTTP + HTML extraction; `true` = render via `tools.browser.backend` first. A per-call `render` arg overrides it. |
| `tools.browser.backend` | `'auto'` | Browser automation backend (`auto`/`playwright`/`cdp`/`fetch`); also the backend `web_read` renders through. |
| `tools.browser.cdpUrl` | *(unset)* | Chrome DevTools Protocol URL. |
| `tools.image.provider` | `'openai'` | Image generation provider (was `mock`; throws if `OPENAI_API_KEY` unset). |
| `tools.image.model` | `'dall-e-3'` | Image model. |
| `tools.executeCode.timeoutMs` | `30000` | Code-execution timeout. |
| `tools.executeCode.maxToolCalls` | `50` | Max nested tool calls from executed code. |
| `tools.executeCode.backend` | `'auto'` | `host`, `docker` (no network, no capabilities, read-only) or `auto` (docker when the terminal backend is `auto` with a reachable daemon or `docker`; refused when `auto` finds no daemon; host when the terminal is explicitly `local`/`ssh`). |
| `tools.executeCode.pythonImage` / `nodeImage` | `python:3.12-slim` / `node:22-slim` | Images for the docker backend. |
| `tools.polyglotDirs` | `[]` | Directories scanned for polyglot (multi-language) tools. |

### `mcp`

| Key | Default | Notes |
| --- | --- | --- |
| `mcp.servers` | `{}` | Each: `{ transport:'stdio'\|'http'\|'sse', command?, args[], env{}, url?, headers{}, include[], exclude[], trust:'untrusted', allowSampling:false, enabled:true }`. |
| `mcp.server.enabled` | `true` | Expose Mercury's own MCP server. |
| `mcp.server.path` | `'/mcp'` | MCP endpoint path. |

### `gateway`

| Key | Default | Notes |
| --- | --- | --- |
| `gateway.enabled` | `false` | Enable the messaging gateway. |
| `gateway.continuity` | `'per-user'` | `per-user` or `per-chat` session continuity. |
| `gateway.pairing` | `true` | Require device pairing codes. |
| `gateway.triage` | `false` | Enable inbound triage. |
| `gateway.adapters` | `{}` | Per-adapter configuration. |

### `scheduler`

| Key | Default | Notes |
| --- | --- | --- |
| `scheduler.enabled` | `true` | Enable the scheduler. |
| `scheduler.tickMs` | `30000` | Poll interval. |
| `scheduler.maxRetries` | `2` | Retries per scheduled run. |

### `attachments`

| Key | Default | Notes |
| --- | --- | --- |
| `attachments.maxBytes` | `26214400` (25 MB) | Max attachment size. |
| `attachments.allowedKinds` | `[image, audio, video, document, other]` | Permitted kinds. |
| `attachments.scanCommand` | *(unset)* | Optional external AV/scan command. |

### `voice`

| Key | Default | Notes |
| --- | --- | --- |
| `voice.stt.provider` | `'auto'` | Speech-to-text provider: `auto`, `local`, `openai`, `openrouter`, `whisper`, `command` (see 5.10). |
| `voice.stt.command` | *(unset)* | External STT command. |
| `voice.stt.model` | `'whisper-1'` | STT model. |
| `voice.tts.provider` | `'auto'` | Text-to-speech provider: `auto`, `local`, `openai`, `openrouter`, `piper`, `edge-tts`, `command` (see 5.10). |
| `voice.tts.command` | *(unset)* | External TTS command. |
| `voice.tts.voice` | `'alloy'` | TTS voice. |
| `voice.wakeWord.command` | *(unset)* | Wake-word detector command. |

### `security`

| Key | Default | Notes |
| --- | --- | --- |
| `security.injection.enabled` | `true` | Prompt-injection detection. |
| `security.injection.blockInput` | `false` | Block (vs. flag) suspicious input. |
| `security.injection.toolOutput` | `'block'` | Untrusted tool output that reaches the injection threshold or could not be checked: `block` withholds it, `warn` passes it on with a warning, `off` skips the check. |
| `security.redactSecrets` | `true` | Redact secrets from output. |
| `security.redactPiiInOutput` | `false` | Redact PII from output. |
| `security.audit` | `true` | Enable the hash-chained audit log. |

### `observability`

| Key | Default | Notes |
| --- | --- | --- |
| `observability.recordEvents` | `true` | Persist the event stream. |
| `observability.otlpEndpoint` | *(unset)* | OpenTelemetry OTLP endpoint. |
| `observability.metrics` | `true` | Expose `/metrics`. |

### `wiki`

The LLM-Wiki subsystem (`wiki_*` tools + `mercury wiki` CLI). See [WIKI.md](WIKI.md).

| Key | Default | Notes |
| --- | --- | --- |
| `wiki.enabled` | `true` | Master switch for the Wiki tools and CLI. |
| `wiki.dir` | `''` | Wiki root directory; empty → `<dataDir>/wiki`. |
| `wiki.schemaFile` | `'SCHEMA.md'` | Schema/convention file inside the wiki dir. |
| `wiki.stubMinChars` | `200` | Pages shorter than this (chars) are flagged as stubs by lint. |
| `wiki.autoContext` | `true` | Add the wiki pages that match a message to the context of the answer. |
| `wiki.autoContextPages` | `3` | At most this many pages per answer (1 to 20). |
| `wiki.autoContextChars` | `6000` | At most this many characters of page text per answer (400 to 100000). |

### `addins`

The declarative Add-In system — drop tools / personalities / permission profiles into `<dataDir>/addins/` with no source edits. Additive and backward-compatible with the legacy `personalities/`, `tools/` and `plugins/` scans. See [ADDINS.md](ADDINS.md).

| Key | Default | Notes |
| --- | --- | --- |
| `addins.enabled` | `true` | Master switch for discovering add-ins. |
| `addins.dir` | `''` | Add-ins root directory; empty → `<dataDir>/addins`. |

### `permissions`

Per-agent / per-personality permission profiles. The effective policy is the **intersection** (most-restrictive) of the base policy and the active profile — a profile can only further-restrict, never escalate. See [PERMISSIONS.md](PERMISSIONS.md).

| Key | Default | Notes |
| --- | --- | --- |
| `permissions.dir` | `''` | Permission-profiles directory; empty → `<dataDir>/permissions`. |

### `autonomy`

Earned Autonomy: signed run receipts, per-tool autonomy levels and undo of workspace file changes.
Levels: 0 = ask before every call (GREEN included), 1 = normal behaviour (traffic lights, risk,
approval mode), 2 = ask only for dangerous calls, 3 = run without asking, within budget. The effective
level is the pinned level, or else the earned level, capped by `maxLevel`. See the
[`autonomy`](help/autonomy.md) help topic for how levels combine with the traffic lights.

| Key | Default | Notes |
| --- | --- | --- |
| `autonomy.mode` | `track` | `off` (no track record; receipts and undo still work), `track` (record and show levels; approvals behave as level 1), `enforce` (the level drives the approval decision). |
| `autonomy.defaultLevel` | `1` | Level a tool starts at before it has a track record (0-3). |
| `autonomy.maxLevel` | `2` | Ceiling for earned and pinned levels (0-3). |
| `autonomy.promoteAfter` | `10` | Consecutive clean calls needed to move up one level. |
| `autonomy.pins` | `{}` | Admin pins: tool name -> fixed level (still capped by `maxLevel`). |
| `autonomy.undoRetentionDays` | `14` | Days to keep undo pre-images under `<dataDir>/undo`; older ones are pruned at startup. |
| `autonomy.evidenceChars` | `200` | Characters of each action's output kept in the receipt (0-2000); the full output is hashed. |

`mercury autonomy mode` and `mercury autonomy pin` write `config.yaml`; a running server picks them up
after a restart. **Settings -> Autonomy** and `PUT /api/autonomy/...` apply immediately.

### `plugins` and `hooks`

| Key | Default | Notes |
| --- | --- | --- |
| `plugins` | `[]` | Plugin specifiers to load. |
| `hooks` | `[]` | Each: `{ event, type:'log'\|'webhook', url? }`. |


---

## Appendix C — Full HTTP API reference

The server is built on Fastify. Unless noted, routes are under the `/api` prefix and require a bearer
token (JWT from login, or an API token with the appropriate scope). SSE streams use `text/event-stream`.
Admin-only routes require the `admin` role.

### Public (no auth)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness probe. |
| `GET` | `/metrics` | Prometheus metrics (when `observability.metrics`). |
| `GET`/`POST` | `/webhooks/:name` | Inbound webhooks (gateway/hooks). |
| `GET` | `/*` | SPA fallback (web UI). |

### Auth

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Register (when `auth.allowRegistration`). |
| `POST` | `/api/auth/login` | Log in, returns a JWT. |
| `GET` | `/api/auth/me` | Current user. |
| `PATCH` | `/api/auth/me` | Update current user. |
| `GET` | `/api/auth/status` | Auth/registration status. |

### Chat, sessions, runs, events

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/chat` | Send a turn (JSON response or SSE stream). |
| `GET` | `/api/sessions` | List or search (`?q=`) sessions; `total` and `own` are the counts. A session is created by the first `POST /api/chat`. |
| `DELETE` | `/api/sessions?confirm=all` | Delete all your sessions, as an admin those of all users. 400 without `confirm=all`. Answers `{ deleted, stopped, cancelled }`. |
| `GET`/`PATCH`/`DELETE` | `/api/sessions/:id` | Get / change / delete a session. `PATCH` takes `title`, `folder`, `code` (code mode) and `model` (`null`: the usual one). |
| `GET` | `/api/runs` | List runs. |
| `GET` | `/api/runs/:id/events` | Events for a run. |
| `POST` | `/api/runs/:id/feedback` | Submit feedback on a run. |
| `POST` | `/api/runs/:id/stop` | Abort a running turn. |
| `GET` | `/api/events` | Global event stream. |
| `GET` | `/api/decisions` | Decision-engine records. |
| `POST` | `/api/decisions/try` | Dry-run a decision. |
| `GET` | `/api/reflections` | Reflection records. |
| `GET` | `/api/commands` | Available slash commands. |
| `GET` | `/api/help` | Help index. |
| `GET` | `/api/i18n`, `/api/i18n/:locale` | i18n bundles. |
| `GET`/`POST` | `/api/settings` | Read / update runtime settings. |

### Memory

| Method | Path | Purpose |
| --- | --- | --- |
| `GET`/`POST` | `/api/memory` | List / add memory items. |
| `DELETE` | `/api/memory/:id` | Delete a memory item. |
| `PUT` | `/api/memory/curated/:which` | Replace curated MEMORY.md / USER.md. |
| `GET` | `/api/memory/provider` | External memory provider status plus a live health check (`memory.read`). |

### Skills, tools, models

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/skills` | List skills. |
| `GET` | `/api/skills/:name` | View a skill. |
| `POST` | `/api/skills` | Create a skill. |
| `PUT` | `/api/skills/:name` | Update a skill. |
| `GET` | `/api/tools` | List tools. |
| `POST` | `/api/tools/:name/run` | Run a tool directly. |
| `POST` | `/api/tools/toggle` | Enable/disable a tool. |
| `GET` | `/api/models` | List models; `defaultModel` and `folderModel` say which ones are used without a choice. |
| `POST` | `/api/models/route` | Ask the router to pick a model. |
| `POST` | `/api/llm/test` | Test one model with a short real call: `{model}` → `{status: ok/warning/error, issues, latencyMs, testedAt}`. |

### LLM panel: active model, models and providers

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/llm/active` | Active model, configured default, fallback chain, live provider ids and model profiles. |
| `POST` | `/api/llm/active` | Body `{ "model": "<id>"\|"auto", "persist"?: true }` switches the active model live; `persist` also writes `llm.defaultModel` (scope `config.manage`). |
| `GET` | `/api/llm/models` | Every model and provider with `userDefined`, `source`, `active`, `inUse` (active/default/fallback/routing) and `deletable`; providers report `hasApiKey`, never the key. |
| `POST` | `/api/llm/models` | Add a model and its provider (if new): `{ provider, model, type?, baseUrl?, apiKeyEnv?, apiKey?, displayName?, contextWindow?, maxOutputTokens?, params?, tools?, vision? }`. Persisted and live (scope `config.manage`). |
| `PUT` | `/api/llm/models/<id>` | Edit a user-entered model: `provider`, `model` (name without the provider prefix; a rename moves the active, default and fallback/routing references), `displayName` (`""` clears), `contextWindow`, `maxOutputTokens` (`""` clears; replaces a limit in `params`), `params` (`null` clears), `tools`, `vision`, and the provider's `type`, `baseUrl`, `apiKeyEnv`, `apiKey` (blank keeps it), `clearApiKey`. Built-in/environment models: 400; unknown: 404; rename onto an existing id: 409 (scope `config.manage`). |
| `DELETE` | `/api/llm/models/<id>` | Delete a user-entered model. **409** while it is the active model, the configured default or in the fallback/routing chain (scope `config.manage`). |
| `PUT` | `/api/llm/providers/<id>` | Edit a user-entered provider: `type`, `baseUrl`, `apiKeyEnv`, `apiKey`, `clearApiKey`, `enabled`. Disabling a provider that a referenced model uses: 409 (scope `config.manage`). |
| `DELETE` | `/api/llm/providers/<id>` | Delete a user-entered provider; 409 while any user-entered or referenced model uses it (scope `config.manage`). |

Model ids contain `/` (`provider/model`); the model routes accept them URL-encoded or not. Every change is
validated first, written to `config.yaml` in one validated write and then applied live; audited as
`llm.model.add|update|delete` and `llm.provider.update|delete`.

### Learning

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/learning` | Status, config flags, auto-tuned route stats and failure playbooks (scope `audit.read`). |
| `GET` | `/api/learning/stats` | Observed routing success rates; optional `?bucket` (scope `audit.read`). |
| `GET` | `/api/learning/playbooks` | Recorded failure playbooks; optional `?limit` (scope `audit.read`). |
| `GET` | `/api/learning/hint` | Preview the hint for a task; `?task` required (any authenticated user). |

### Workflows, schedules

| Method | Path | Purpose |
| --- | --- | --- |
| `GET`/`POST` | `/api/workflows` | List / create workflows. |
| `POST` | `/api/workflows/:name/run` | Run a workflow. |
| `GET`/`POST` | `/api/schedules` | List / create schedules. |
| `GET` | `/api/schedules/:id/history` | Run history for a schedule. |
| `PATCH`/`DELETE` | `/api/schedules/:id` | Update / delete a schedule. |
| `POST` | `/api/schedules/:id/:action` | Pause / resume / run now. |

### Attachments, voice, debug

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/attachments` | Upload an attachment. |
| `GET` | `/api/attachments/:id` | Download an attachment. |
| `GET` | `/api/voice/options` | Voices, default voice and availability of server speech. |
| `POST` | `/api/voice/speak` | TTS (`text`, optional `voice`, `provider: 'local'` for Mercury's own voice). |
| `POST` | `/api/voice/transcribe` | STT (`?provider=local` for Mercury's own voice). |
| `POST`/`DELETE` | `/api/voice/local` | Download / remove Mercury's own voice (admin). |
| `GET` | `/api/debug` | Debug state. |
| `POST` | `/api/debug/breakpoints` | Set breakpoints. |
| `POST` | `/api/debug/resume/:id` | Resume from a breakpoint. |

### Gateway, approvals, audit (admin)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/gateway` | Gateway status. |
| `POST` | `/api/gateway/pair/:code` | Confirm a pairing code. |
| `GET` | `/api/gateway/telegram` | State of the Telegram bot: where a token is stored (never the token), connected or why not, pending codes. |
| `POST` | `/api/gateway/telegram/test` | Check a bot token (`token`; omitted: the stored one). |
| `POST` | `/api/gateway/telegram` | Save a token and start the bot without a restart (`token`, `removeWebhook`). |
| `DELETE` | `/api/gateway/telegram` | Stop the bot and remove it from `config.yaml`. |
| `POST` | `/api/gateway/review/:id` | Resolve a triage review. |
| `GET` | `/api/approvals` | Pending tool approvals. |
| `POST` | `/api/approvals/:id` | Approve / deny. |
| `GET` | `/api/audit` | Hash-chained audit log; optional `actor`, `action` (exact or dotted prefix), `target`, `since`, `until`, `limit`, `offset` filters, returns `{ entries, total, integrity }`. |

### Receipts, undo, autonomy

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/receipts` | List receipts (`limit` default 50, max 500; `offset`). Non-admins see only their own. |
| `GET` | `/api/runs/:id/receipt` | One receipt by run id or receipt id; another user's receipt returns 404. |
| `GET` | `/api/runs/:id/receipt/verify` | Recompute hash and HMAC, check the `receipt.issued` and anchor audit entries and the audit chain. |
| `POST` | `/api/runs/:id/undo` | Revert the run's workspace file changes (scope `chat`; run owner or admin). Body `{ "force": true }` also restores files changed again since. |
| `GET` | `/api/autonomy` | Mode, default/maximum level, promotion threshold, undo retention and every tool with its level. Any authenticated user. |
| `PUT` | `/api/autonomy/mode` | Body `{ "mode": "off"\|"track"\|"enforce" }` (admin, scope `config.manage`). Audited as `autonomy.mode`. |
| `PUT` | `/api/autonomy/tools/:tool` | Body `{ "level": 0..maxLevel }` pins a tool; `{ "reset": true }` or `{ "level": null }` removes the pin and the track record (admin, scope `config.manage`). Audited as `autonomy.pin` / `autonomy.reset`. |

### Users, tokens, budgets (admin)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET`/`POST` | `/api/users` | List / create users. |
| `PATCH`/`DELETE` | `/api/users/:id` | Update / delete a user. |
| `GET`/`POST` | `/api/tokens` | List / create API tokens. |
| `DELETE` | `/api/tokens/:id` | Revoke a token. |
| `GET`/`POST` | `/api/budgets` | List / create budget rules. |
| `DELETE` | `/api/budgets/:id` | Delete a budget rule. |

### MCP

| Method | Path | Purpose |
| --- | --- | --- |
| `GET`/`POST` | `/api/mcp` | List / add MCP servers. |
| `DELETE` | `/api/mcp/:name` | Remove an MCP server. |
| `*` | `/mcp` | Streamable-HTTP MCP endpoint (bearer token, `mcp` scope). |

### Updates / self-update

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/version/latest` | Latest released version from GitHub (releases, falling back to tags); cached ~5 min. Any authenticated user. |
| `GET` | `/api/update/status` | `{ current, latest, updateAvailable }` — compares the running version with the latest release. Any authenticated user; never throws. Admins also get `originWarning` when the checkout's `origin` is not the release repository. |
| `POST` | `/api/update` | Trigger a self-update to the latest release (admin, scope `config.manage`); git checkouts and npm installs. `409` if already current or if the update cannot start (the body says why, e.g. npx cache, Windows, missing script), `503` if the latest version is unknown. |
| `GET` | `/api/update/progress` | Current update phase (admin) — fetching / switching / installing / building / restarting / complete — plus `restarted: true\|false` once done. |

The restart behaviour depends on `MERCURY_SELF_UPDATE_MODE` and the environment: under systemd the
server writes a trigger file that a separate, unsandboxed `mercury-update` path/service pair acts on
(git checkout of the tag → `npm install` → `npm run build` → `systemctl restart mercury`). Elsewhere
(e.g. on a Mac) the server spawns the update script itself and passes its PID, working directory,
command line and node directory: the script checks git/node/npm and the checkout **before** touching
anything, refuses a missing tag or a downgrade, then restarts via `launchctl kickstart -k
gui/<uid>/com.mercury.agent` when the LaunchAgent runs this server, or otherwise stops the old process
and relaunches the same command line in the background (log: `~/.mercury/logs/mercury-server.log`).
`restarted: false` means the new version is built but must be started by hand; the panel shows the
exact step. See the [`updates`](help/updates.md) help topic.

---

## Appendix D — Data directory layout

By default Mercury stores everything under `~/.mercury` (override with the `MERCURY_HOME` environment
variable or the `dataDir` config key). The layout:

```
~/.mercury/
├── config.yaml              # main configuration (Appendix B)
├── .env                     # environment overrides loaded at startup
├── mercury.db               # SQLite database (node:sqlite) with FTS5 full-text search
├── secret.key               # JWT signing key, mode 0600 — never commit or share
├── mcp.json                 # MCP server definitions (hot-reloaded)
├── users/
│   └── <userId>/
│       ├── MEMORY.md         # curated long-term memory
│       └── USER.md           # per-user model / profile
├── attachments/             # uploaded files
├── skills/                  # installed/distilled skills
├── tools/                   # custom + polyglot tools
├── workflows/               # workflow definitions
├── plugins/                 # plugins
├── adapters/                # gateway adapters
├── personalities/           # personality profiles
├── patterns/                # custom reasoning patterns
└── checkpoints/
    └── <sessionId>/<n>/      # session checkpoints for replay/rewind
```

`undo/<runId>/` holds the pre-images of workspace files a run changed (kept for
`autonomy.undoRetentionDays`, default 14), and receipts and the autonomy track record live in
`mercury.db` (tables `receipts` and `autonomy_track`).

Backup = copy the whole directory (stop the server first, or use a SQLite-aware snapshot for
`mercury.db`). The database requires **Node ≥ 22.5** for the built-in `node:sqlite` module.

---

## Appendix E — Troubleshooting & `mercury doctor`

Run `mercury doctor` first — it checks the Node version, the data directory, the config file, configured
providers, provider keys and Docker reachability, prints the effective execution backend of the shell
and `execute_code` tools (warning when they run on the host), and reports what is missing.

| Symptom | Cause | Fix |
| --- | --- | --- |
| `node:sqlite` not found / DB won't open | Node older than 22.5 | Upgrade Node to ≥ 22.5. |
| Agent can't answer, "no provider" | No LLM provider configured/enabled | Run `mercury setup`, or set a provider key env var (e.g. `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `CHATLLM_API_KEY`) — matching providers auto-enable. |
| `esbuild` postinstall warning | Pre-approved via `allowScripts` in `package.json`; may still appear on older npm | Benign — ignore. |
| "ExperimentalWarning: SQLite is an experimental feature" | Expected with `node:sqlite` | Ignore (or set `NODE_NO_WARNINGS=1`). |
| Want to try it with no real provider | — | Set `MERCURY_ENABLE_MOCK=1` to enable the mock LLM. |
| Port already in use | Another process on 3000 | `serve --port <n>` or free the port. |
| *Refused to run this shell command / this execute_code script: isolated execution is the default (backend "auto") and no Docker daemon is reachable* | These tools run in Docker by default and refuse without a daemon | Start Docker (Docker Desktop, or `sudo systemctl start docker`), or opt into host execution: `mercury setup --execution host`. |
| Changes to `mcp.json` not picked up | — | It is hot-reloaded; check the file is valid JSON and the server logs. |

> Honest-status note: the mock LLM and the full offline path are exercised by the test suite
> (1060+ tests passing). Real external integrations — live LLM providers, the Jev API, chat-platform
> adapters, STT/TTS engines, Docker/SSH terminal backends, `install.sh`, systemd deployment and
> `update` — have **not** been validated end-to-end against live services in this repository.

---

## Appendix F — Glossary

| Term | Meaning |
| --- | --- |
| **Jev** | A typed decision/judgment model (`typesafe/jev-1.16`) used by the decision engine to make small structured choices (routing, tool gating, triage, reflection) instead of a general LLM. |
| **Pattern** | A reasoning strategy for a turn: `react`, `cot`, `plan-execute`, `reflexion`, `tot`, `self-consistency`, `critic`. |
| **Toolset** | A named group of tools that can be enabled/disabled together, including per gateway platform. |
| **Skill** | Procedural memory: a reusable, progressively disclosed how-to distilled from successful runs or installed manually. |
| **Adapter** | A gateway connector to a messaging platform (telegram, discord, slack, whatsapp, signal, matrix, mattermost, teams, irc, email, sms, homeassistant, rss, webhook, webchat, cli). |
| **Gateway** | The subsystem that bridges external messaging platforms to the agent. |
| **Pairing code** | A short code used to authorise (pair) an external chat/device with a Mercury user. |
| **Spotlighting** | Marking external/untrusted content so the model treats it as data, not instructions. |
| **Path jail** | A filesystem sandbox limiting tool access to configured roots. |
| **SSRF guard** | The web-fetch protection that blocks requests to private network ranges by default. |
| **Budget** | A per-user/per-model token or cost limit, enforced per day or month. |
| **Reflection** | Post-run self-evaluation that records lessons and updates the user model. |
| **Continuity** | How gateway sessions are grouped: `per-user` or `per-chat`. |
| **MCP** | Model Context Protocol — Mercury is both an MCP client (consuming external servers) and an MCP server (exposing its own tools). |
| **Polyglot tool** | A tool implemented in another language (Python, Go, C++, Java, JS) via the polyglot protocol. |
| **Blackboard** | A shared memory space used by multi-agent workflows to coordinate. |
| **Checkpoint** | A saved session state enabling replay and rewind. |
| **Canary** | A planted marker used to detect prompt-injection / data exfiltration attempts. |

---

*End of the Full Guide to Mercury.*
