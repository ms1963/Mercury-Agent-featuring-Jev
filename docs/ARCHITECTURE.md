# Mercury — Architecture

Mercury is a self-hosted, extensible agentic AI platform written in TypeScript (Node 22+, ESM,
npm-workspaces monorepo). It aims for feature parity with Hermes Agent (Nous Research) and adds
multi-agent workflows, multi-agent teams/orchestration, a governed long-term memory & knowledge/RAG
layer, a typed decision engine (Jev), RBAC, token budgets and an MCP server.

This document explains *how the system is put together*. For security details see
[SECURITY.md](SECURITY.md); for writing extensions see [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md).

Subsystems that are easy to overlook:

- **Proactive companion**: a sensitive user profile (`~/.mercury/user-profile.json`, 0600, redacted;
  `packages/core/src/profile/`), session reflection that extends the profile's `learned` section, and
  a Proactive toggle that gates a scheduled background daemon. The daemon spawns subagents for
  profile-driven skills (`packages/core/src/proactive/`) and reports in the companion side panel of the
  chat (`packages/server/public/js/duet.js`).
- **Self-extending tools** (§5.25): dynamic tool synthesis, disabled by default.
- **Hands-free voice mode** in the web chat (§5.26), a front end over the voice subsystem of §5.4 and §7.
- **Earned autonomy** (§5.27): signed run receipts, a per-tool track record and run undo.
- **LLM model and provider configuration** (§5.28) in the web UI.
- **`offer_download`** returns a file the agent produced (or a whole directory, zipped) as a real
  download link, served through the `AttachmentStore` and `GET /api/attachments/:id`.
- **Web UI**: grouped collapsible navigation with a mobile drawer, accessible focus-trapped modals,
  tool-run forms generated from each tool's parameter schema, lazy-loaded panel modules and a
  client-side catalog cache. See [USER_GUIDE.md](USER_GUIDE.md).

This document describes the current release. What changed when is in [CHANGELOG.md](../CHANGELOG.md)
and, in more detail, in [CHANGELOG_DETAILS.md](CHANGELOG_DETAILS.md).

---

## 1. Design principles

1. **Small, explicit interfaces.** Every subsystem is behind a TypeScript interface
   (`LLMProvider`, `Tool`, `Pattern`, `WorkflowTemplate`, `DecisionProvider`, `Adapter`,
   `MemoryProvider`, `Plugin`, `SttProvider`, `TtsProvider`, `TerminalBackend`, `BrowserBackend`).
2. **Offline first.** A deterministic `mock` LLM, `mock` decision provider, hash embeddings and
   mock STT/TTS let everything run and be tested without API keys or network.
3. **One composition root.** `@mercury/runtime` (`createMercury()`) wires all services. The CLI,
   the HTTP server, the gateway, the scheduler and the MCP server are thin front-ends over it.
4. **Everything is an event.** Every LLM call, tool call, memory op, decision and thought is
   published on the `EventBus`, persisted as a trace and streamable to the UI.
5. **Untrusted by default.** Content that did not come from the authenticated user (tool output,
   web pages, e-mails, attachments, MCP results) is tagged and spotlighted, and can never trigger
   sensitive tools without approval.

---

## 2. Layered architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/layers-dark.svg">
  <img alt="Six layers from top to bottom: frontends, composition, orchestration, judgment, capabilities, foundation. Learning stands beside orchestration, judgment and capabilities." src="diagrams/layers.svg" width="960">
</picture>

| Layer | Responsibility | Packages / folders |
|---|---|---|
| Frontends | Human & machine entry points | `packages/cli`, `packages/server` (+`public/` SPA), `packages/mcp` (server), `packages/gateway`, scheduler in core |
| Composition | Builds and owns all services | `packages/runtime` |
| Orchestration | Agent loop, reasoning patterns, workflows, subagents, reflection | `core/src/agent`, `core/src/workflows`, `core/src/reflection` |
| Judgment | Typed calibrated decisions (Jev) for routing and meta-cognition | `core/src/decision` |
| Capabilities | LLMs, router, tools, memory, skills (incl. composition), voice, attachments | `core/src/llm`, `core/src/router`, `packages/tools`, `core/src/memory`, `core/src/skills`, `core/src/voice`, `core/src/attachments` |
| Learning | Experience hints, auto-tuned routing, failure playbooks (from run history) | `core/src/learning` |
| Foundation | Config, DB, events, logging, security, auth, budgets, i18n, help | `core/src/{config,db,events,logging,security,auth,budgets,i18n,help}` |

**Reading the diagram.** The graph is read top-to-bottom as a strict dependency gradient: every
box only ever calls boxes *below* it, never above or sideways out of its layer, which is what keeps
the system testable in isolation. At the top, the five **Frontends** are interchangeable skins —
the CLI/REPL, the web SPA (talking HTTP+SSE to the Fastify server), the MCP *server* (exposing
Mercury to other agents over stdio/HTTP), the messaging gateway and the scheduler — and each one
does nothing but translate its transport into a call on the single composition root `RT`
(`createMercury()`). Because they all share that one root, a capability added once (a new tool, a
new pattern) appears on every frontend at the same time with no per-frontend wiring. **Orchestration**
is the agent loop and the workflow engine that drives it; a workflow is
just a structured way to spawn and sequence agents, not a parallel code path. The agent fans out to
three services — the model **Router**, the **Tool Executor** and **Reflection** — and each of those
consults the **Judgment** layer (Jev/LLM/Mock decisions) rather than hard-coding a choice; that
single point is why routing, tool-approval gating and self-scoring can all be
swapped between a real decision model and a deterministic mock without touching their callers.
**Capabilities** (LLM providers, memory, skills, the tool catalog) are leaf services that hold no
orchestration logic. **Learning** sits off to the side on purpose: it only *observes* the run
history (agent and router write it to the database) and feeds back a suggestion the router is free to ignore, so it can
be disabled with zero behavioural change. Everything ultimately rests on **Foundation** — config,
the SQLite+FTS5 database, the event bus/tracer, and the security/auth/budget gates — which is the
only layer every other layer is allowed to depend on. The table above maps each of these boxes to
the concrete package or folder that implements it.

---

## 3. Package map

**Packages**

| Folder | Package | Content |
|---|---|---|
| `packages/core` | `@mercury/core` | domain logic and interfaces, no HTTP server |
| `packages/tools` | `@mercury/tools` | 127 built-in tools in 25 toolsets, runner for tools in other languages, sandbox of `execute_code`, terminal and browser backends, compilers and test runners for synthesized tools |
| `packages/mcp` | `@mercury/mcp` | client for MCP servers, Mercury as an MCP server, ready-made entries |
| `packages/gateway` | `@mercury/gateway` | adapter SDK, runner, 20 adapters |
| `packages/runtime` | `@mercury/runtime` | `createMercury()`, the composition root |
| `packages/server` | `@mercury/server` | REST and SSE API on Fastify, webhooks, `/mcp`, web interface |
| `packages/cli` | `@mercury/cli` | the program `mercury`, REPL, subcommands, scaffolding |

**Inside `packages/core/src`**

| Subject | Folders |
|---|---|
| Agent | `agent/`, `agent/patterns/`, `tools/` (registry and executor), `workflows/`, `teams/`, `moa/` (several models at once), `scheduler/`, `proactive/`, `operator/`, `sessions/`, `reflection/`, `verification/` |
| Models | `llm/`, `router/`, `decision/`, `budgets/`, `insights/` |
| Knowledge | `memory/`, `skills/` (with the composer), `memgraph/`, `wiki/`, `documents/`, `learning/`, `distill/`, `profile/` |
| Code | `projects/`, `workspace/`, `lsp/` (language servers), `acp/` (editors), `checkpoints/` |
| Safety | `security/`, `auth/`, `autonomy/`, `secrets/`, `reliability/`, `timetravel/`, `eval/`, `evals/`, `backup/` |
| Extension | `plugins/`, `extensions/`, `addins/`, `hooks/`, `bundles/`, `synthesis/` (tools that Mercury makes itself) |
| Base | `types/`, `config/`, `db/`, `events/`, `logging/`, `attachments/`, `voice/`, `profiles/`, `text/`, `i18n/`, `help/` |

Every file with its purpose is in the [source map](reference/SOURCE_MAP.md).

**Content that is not code**

| Folder | Content |
|---|---|
| `skills/` | bundled skills (`SKILL.md`, format of agentskills.io) |
| `tools/` | example tools in Python, JavaScript, C++, Java and Go, each with `tool.json` |
| `workflows/` | bundled workflows (YAML) |
| `personalities/` | bundled personalities (Markdown) |
| `locales/` | texts in English and German |
| `docs/` | guides, reference and help topics |
| `deploy/` | `Dockerfile`, `Dockerfile.voice` (speech without internet), `docker-compose.yml`, systemd unit |

Dependency direction: `cli, server → runtime → {tools, mcp, gateway} → core`. `core` depends
only on `zod` and `yaml` (and Node built-ins, including `node:sqlite`).

**Reading the tables.** The repository is an npm-workspaces monorepo, and the packages mirror the
dependency rule stated just above: the seven `packages/*` are the only publishable units, and the
arrow `cli, server → runtime → {tools, mcp, gateway} → core` is acyclic — `core` is the leaf that
everything imports and that imports nothing from its siblings, which is why its only third-party
dependencies are `zod` (schema validation) and `yaml`. Everything under `packages/core/src/` is a
*folder per subsystem*, and each of those folders maps one-to-one to a numbered subsection of §5
below (e.g. `decision/` → §5.2, `synthesis/` → §5.25), so the two listings are meant to be read
together. The split between `core/src/synthesis/` and `packages/tools/src/synthesis/` is the
load-bearing design choice behind self-extending tools (§5.25): all the *pure, injectable* logic
(gap detection, authoring prompts, policy checks, the registry) lives in `core` with no ability to
spawn a process, while the part that actually compiles and executes a drafted tool out-of-process
lives in `packages/tools` — so `core` stays side-effect-free and unit-testable, and the dangerous
capability is isolated in one auditable place. The remaining top-level folders (`skills/`,
`tools/`, `workflows/`, `personalities/`, `locales/`, `docs/`, `deploy/`) are **content, not code**:
they are the bundled defaults and the i18n/documentation/deployment assets that ship with the
product and are also the discovery roots that user extensions (under `~/.mercury/…`) layer on top of
(§6). `deploy/` carries two Dockerfiles because offline voice (piper/whisper) pulls in heavy native
binaries kept out of the default image.

---

## 4. Main data flow (one chat turn)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/turn-dark.svg">
  <img alt="Eleven steps. Before the loop: message, check of the input, context, choice of the model. In the loop: budget, model, usage, tools. After the loop: check of the output, answer, look back." src="diagrams/turn.svg" width="960">
</picture>

**Reading the diagram.** This is the life of a single chat turn, and the order of the steps is the
order the guarantees are enforced. The turn begins when any frontend normalizes its input and calls
`run()` with a `{sessionId, userId, input}` triple — the `userId` is what every downstream scope
(memory, budgets, RBAC) keys on, so authentication has already happened before the agent sees the
message. The **first** thing the agent does is run the *input* guardrail (injection heuristics,
classifier, PII) — deliberately before any model or memory access, so a prompt-injection attempt is
caught before it can influence context assembly. Context is then *built, not just fetched*: SOUL/AGENTS
files, curated `MEMORY.md`/`USER.md`, the skills index (names+descriptions only — progressive
disclosure, §5.5), semantic recall and the learned experience hint (§5.17) are assembled into the
prompt. Model selection happens once per turn through the router (§5.3), which may consult Jev and the
learned-routing table. The **loop** is the ReAct pattern by default (other patterns from §5.1 slot in
here unchanged): every iteration does a *pre-call* budget check (so a turn cannot overspend by making
the call first and counting after), streams the LLM response as `llm.delta` events, records actual
usage, and then runs any tool calls through the full `ToolExecutor` pipeline (policy → grants →
approval → sandbox → timeout → taint, §5.6/§5.13). Results from outside come back tagged `<untrusted>`:
the trust boundary in action — anything a tool brought back from outside is marked so it can never
silently trigger a sensitive action later. After the loop, the *output* guardrail redacts secrets/PII
from the final answer, the answer streams back to the frontend, and only then — out of the user's
critical path — does post-task **reflection** score the run, extract lessons, create/refine skills and
feed the calibration loop. When self-extending tools are enabled (§5.25), the gap service then examines the
run for signs of a missing tool; a call that matches no registered tool (`tool.miss`) is one of them.

Every step above emits an event (`run.start`, `llm.request`, `llm.delta`, `llm.response`,
`tool.call`, `tool.result`, `tool.miss` (§5.25), `decision`, `memory.*`, `guardrail.*`, `run.end`)
carrying `runId`, `spanId` and `parentSpanId`. Events are persisted (`events` table) for replay and
debugging — this single stream is also the substrate every later subsystem reuses: traces (§5.20),
learning (§5.17), evals (§5.21) and the governance audit trail (§5.13) are all just different folds
over it, which is why "everything is an event" (§1) is a load-bearing principle and not a slogan.

---

## 5. Key subsystems

### 5.1 Agent core (`core/src/agent`)
* `Agent.run()` prepares context, selects a model and a `Pattern`, runs it, applies output
  guardrails, persists messages and triggers reflection.
* `ReactLoop` is the primitive: LLM call → native tool calls (or text-ReAct fallback parsing
  `Action:`/`Action Input:` for models without tool calling) → execute → repeat, with retries,
  abort signal (`/stop`), max-iteration limit, streaming deltas and debug breakpoints.
* Patterns (`core/src/agent/patterns`): `react`, `cot`, `plan-execute`, `reflexion`, `tot`,
  `self-consistency`, `critic`; selectable explicitly, by config, or automatically by Jev.
* Slash commands (`/new /reset /model /retry /undo /stop /compress /usage /insights /skills
  /rollback /personality /pattern /help /<skill>`) are implemented once in
  `agent/commands.ts` and reused by CLI, web UI and gateway.

### 5.2 Decision engine — Jev (`core/src/decision`)
* `DecisionEngine` exposes `choice`, `noul`, `score` and batch `decide()` with typed answers
  (`{choice, confidence, probabilities}`, `{noul}`, `{score, probabilities, confidence}`).
* Providers: `JevDecisionProvider` (OpenRouter Decisions API `POST /api/v1/decisions`,
  model `typesafe/jev-1.16`), `LlmDecisionProvider` (structured JSON + self-reported
  confidence), `MockDecisionProvider` (deterministic keyword heuristics). Chain with fallback.
* The engine checks every answer against its question (`validateAnswers`). A refusal, a missing answer or an
  unknown option is an error, so the next provider is asked.
* `Judgment.classifyInjection` judges the whole text in overlapping pieces (`screeningChunks`: 6,000
  characters, 1,000 overlap, four at a time), returns the highest score, and throws
  `InjectionScreeningError` when a piece got no verdict. Callers treat that as unchecked, never as harmless.
* **(a) Routing/judgment**: model selection, pattern/workflow selection, tool-approval gating,
  prompt-injection classification, message/mail triage with a human-review queue.
* **(b) Meta-cognition**: step and answer scoring (Score), retry/escalate (Noul), next
  strategy (Choice), and calibration (predicted vs. observed outcome, Brier score).

### 5.3 LLM layer and router (`core/src/llm`, `core/src/router`, `core/src/budgets`)
* Unified `ChatMessage` with attachments (image/audio/video/document); providers degrade
  gracefully (audio → transcript, video → frames/transcript, image → description) when the
  model lacks a capability.
* Providers: `openai`, `anthropic`, `openrouter`, `ollama`, `lmstudio`, `openai-compatible`
  (any number of named endpoints), `mock`.
* `ModelRouter`: explicit model > rules (regex/tags) > capability filter > weighted score
  (quality, cost, latency) > optional Jev choice among top-k > fallback chain on errors.
* `BudgetService`: per user × model × period (daily/monthly) limits on tokens and cost,
  checked before (estimate) and after (actual) each call, admin override, usage ledger.
* **Economics & routing** (`router.economics`, `core/src/budgets/task-budgets.ts`): each model
  profile carries a `lane` (`local` | `frontier` | `default`); `inferDifficulty` scores a task
  from cheap offline signals and `selectCheapestSufficient` picks the cheapest model whose quality
  tier clears that bar (routine tasks stay on the near-zero-cost local lane, harder tasks exclude
  local). `TaskBudgetService` enforces a cost/token ceiling scoped to one task/run, checked by the
  `LLMService` before every call — exceeding it throws `TaskBudgetExceededError` and the task is
  halted or escalated (`budgets.perTask.onExceed`). A running **cost-vs-value** estimate is exposed
  via `GET /api/tasks`. The `RouteDecision` now also reports `lane` and `qualityNeed`.
* **Learned routing hook** (`RouteLearner`): the router exposes an optional `setLearner()` seam.
  After its economics/decision choice it asks the learner to `suggest(bucket, candidates)` the model
  with the best *observed* success rate for the task's difficulty bucket; when the learner has enough
  data it overrides the choice and the `RouteDecision` is flagged `adjustedByLearning`, otherwise the
  router keeps its own pick (graceful, backward-compatible). The implementation is the
  `LearningService` (§5.17); `routeBucket`/`inferDifficulty` are shared between the two.

### 5.4 Memory (`core/src/memory`)
| Kind | Implementation |
|---|---|
| Working | message window + `ContextCompressor` (`/compress`, automatic at threshold) |
| Episodic | `sessions`/`messages` tables + FTS5 `messages_fts`; `search_sessions` with LLM summary |
| Semantic | `facts` table + FTS5 + hand-written cosine vector index; pluggable embeddings |
| Curated | bounded `MEMORY.md` + `USER.md` per user (Hermes-compatible, char limits) |
| Procedural | skills (see 5.5) + skill statistics |
| User model | dialectic profile (observations → traits with confidence), Honcho-like |
| Blackboard | shared key/value + posts per workflow run (persisted) |
| External | `MemoryProvider` interface, registered by plugins; one active provider (see below) |

All memory is scoped by `userId` (and optional `scope` such as a project or workflow run).

#### External memory providers (`memory/manager.ts`, `memory/external.ts`)
- **Selection.** Plugins may register several providers, but only the one named by `memory.external.provider` (default `none`) receives data, and only if policy-as-code allows it. A provider that is registered but not selected, or selected but not loaded (`missing`), is never contacted. CLI: `mercury memory provider list|status|use <name>|off [--json]`; API: `GET /api/memory` (`providerStatus`) and `GET /api/memory/provider` (status + health of the active provider); Web UI: provider card in the Memory panel. Selection changes made with the CLI apply to a running server after a restart.
- **Interface.** `remember(userId, content, meta?) → void | string | {id}`, `recall(userId, query, k, opts?)`, optional `forget(userId, id, {match:'id'|'text'})`, `health()`, `syncTurn(userId, sessionId, messages)`. `meta` carries kind, namespace, scope, tags, source, factId and an `AbortSignal`; recall options carry namespace, scope, sessionId and a signal. Legacy two-method providers keep working.
- **Redaction.** Everything that leaves the host (writes, tags, source, recall queries, prefetch queries, synced turns, text forgets) passes `redactOutbound`: secrets and URL credentials always, PII as well while `memory.external.redactPii` is on (default). Local storage is unchanged. Tool arguments reach providers only through these manager paths.
- **Deletes.** A returned provider id is stored in `memory_provider_links` (migration 18: fact id, provider, external id, user id). Deleting a fact by id, by text (plus a provider `forget(text, {match:'text'})`) or by governed retention pruning removes the provider copy. Links whose fact is gone are pending deletes, retried at startup and on `memory provider use`; provider copies of deleted facts are hidden from recall.
- **Errors.** A provider failure never breaks a memory operation: it emits `memory.provider.error` (provider, op, redacted message), logs a warning and is counted in the provider status.
- **Merge.** Provider hits are normalised per source, deduplicated against local facts and each other, limited to `memory.external.maxRecall` (default 3) and capped at k together with local facts.
- **Concurrency.** Every call has the timeout `memory.external.timeoutMs` (default 5000, via `AbortSignal`). Writes and turn syncs are fire-and-forget; a failure is retried once after `retryDelayMs` from a bounded in-memory queue (`retryQueueMax`), otherwise dropped and counted. The queue is lost on restart and drained (bounded) on shutdown. Recall, forget and health are awaited with the timeout.
- **Prefetch, turn sync, fencing.** With a provider active, recalled memory in the system prompt is wrapped in `<memory-context>`; a `ContextEngine` with `provider` set runs only for the active provider while `memory.external.prefetch` is on. `memory.external.syncTurns` (off by default) hands completed top-level turns to `syncTurn()` with fenced memory stripped.
- **Egress.** Plugins get `api.safeFetch` (`createGuardedFetch`): the SSRF guard of the web tools, optional `memory.external.allowedHosts` (no redirects then), private networks only with `allowPrivateNetworks`, and the timeout. Policy-as-code evaluates the pseudo-tool `memory.external.<provider>` (arg `provider`, tainted); `deny` and `approve` both block the provider.
- **Governed audit.** With governance on, `provider.write`, `provider.recall`, `provider.forget` and `provider.sync` are recorded in the memory ledger.
- **Bundled plugins.** First-party plugins ship in `plugins/<name>/` (package.json + `index.mjs`, layout `plugins/memory-<name>/`). `mercury plugins bundled` lists them; `mercury plugins install <name>` copies one into `<dataDir>/plugins/` (idempotent; refreshed when Mercury ships a newer version). Plugins still load at startup only, and installing never selects a provider.
- **Plugin kit** (`memory/http.ts`). `api.createHttpClient({name, baseUrl, headers})` returns a small JSON client on top of `api.safeFetch` (base URL join, query, timeout and caller `AbortSignal`, `allowStatus`, errors that never contain header values); `api.redactOutbound` exposes the same redaction for plugin-side text. Plugin tools can declare `defaultState` (`green|yellow|red`), the default of the traffic-light approval state (an admin override in `tools.approvals.toolStates` still wins). `tests/helpers/memory-provider-conformance.ts` is the shared conformance kit.
- **Bundled providers.** `memory-mem0` (Mem0 OSS server or Mem0 Platform, no tools), `memory-hindsight` (one bank per user, tool `hindsight_reflect`, yellow) and `memory-supermemory` (Supermemory v5 API, one namespace per user, tool `supermemory_profile`, green). Each one reads its URL and key from environment variables (`MEM0_*`, `HINDSIGHT_*`, `SUPERMEMORY_*`). Hindsight and Supermemory store each fact under the stable document id `mercury-fact-<id>`; Mem0 returns its own memory ids (the Platform answers with an event id that is resolved later). Either way the id goes into `memory_provider_links`, so deletes and dedup work. Holographic is not included.

### 5.5 Skills (`core/src/skills`)
`SKILL.md` with agentskills.io frontmatter (`name`, `description`, optional `license`,
`compatibility`, `allowed-tools`, `metadata`). Progressive disclosure: the system prompt carries
only the index (name + description); `skill_view` loads full content; supporting files on
demand. Skills are discovered from bundled, `~/.mercury/skills` and `./.mercury/skills`,
installable from a folder or git URL, created autonomously by reflection and refined by
`skill_update` with success statistics.

**Skill composition** (`core/src/skills/composer.ts`, config `composition`): a `SkillComposer` runs a
small pipeline whose steps are either tool calls (`{tool, args}`) or nested sub-skill compositions
(`{skill, steps, inputs}`). Every tool step goes back through the **real** `ToolExecutor`, so policy,
approval, audit, taint and chaos all still apply. Intermediate results are memoised in a bounded
`TtlCache` (keyed on skill + inputs + steps) and runaway is guarded two ways — a hard depth limit
(`composition.maxDepth`) with active-stack cycle detection, and a per-composition step budget
(`composition.maxSteps`). Exposed as the `skill_compose` tool (§5.6). Additive: nothing runs it unless
the tool (or an explicit caller) is used.

### 5.6 Tools (`core/src/tools`, `packages/tools`, `packages/mcp`)
* `Tool` = name, toolset, description, zod/JSON schema, `risk` (`safe|moderate|dangerous`),
  `untrustedOutput` flag, `execute(args, ctx)`. A tool sets `untrusted: false` on an error whose text Mercury
  wrote itself; every other error of an `untrustedOutput` tool is treated as foreign text.
* `ToolExecutor` pipeline: policy (RBAC/ABAC) → **policy-as-code** (`PolicyCodeEngine`:
  `allow`/`deny`/`approve`, strictest wins) → **grant check** (`GrantBroker`: least-privilege,
  time-limited, no standing keys) → trust check (untrusted-derived calls) → Jev/LLM gate →
  approval → `before_tool_call` hooks → checkpoint → execute with timeout → `after_tool_call`
  hooks → redaction → **taint tracking** (`TaintTracker`), injection screening and spotlighting of
  untrusted output, errors included → audit (replayable via `buildTrace`). See 5.13 and [SECURITY.md](SECURITY.md).
* Toolsets can be enabled/disabled globally and per platform (`cli`, `web`, `telegram`, …).
* Loading on demand (`tools/on-demand.ts`, `tools.loading`): a `ToolOffer` belongs to one run and decides for each model what is sent,
  all tools or `CORE_TOOLS`, `tools.alwaysLoaded` and the two tools `find_tools` and `use_tool`. The names of the others stand in the
  system message. `find_tools` searches names and descriptions in memory, without a model. `use_tool` is taken apart before anything else
  looks at the call (`realCall`), so executor, permissions, receipt, trace and events only know the real tool. The list of tools stays the same
  during a run, so the prompt cache of a provider keeps working. `auto` asks `suitsOnDemand` whether the model can do it.
* Polyglot tools: any executable with a `tool.json` manifest speaking JSON over stdio.
* MCP client tools are namespaced `mcp_<server>_<tool>` and filtered per server.
* **Gated web reader** (`web_read`, toolset `web`): fetches a page through the SSRF-guarded
  `safeFetch` and returns the *readable main content* (title + article text, boilerplate stripped by
  `extractMainContent`), optionally with the page's links. Unlike `web_fetch` (risk `safe`), it is
  risk-tagged `moderate` and marked `sensitive`: unless the tool is GREEN (the default state) it
  requests approval, and policy-as-code and the audit log apply in every state. Its output is tainted. It has two interchangeable backends behind the one `extractMainContent` pipeline: the
  default **HTTP** backend (one `safeFetch`, no JavaScript) and an opt-in **headless-browser** backend
  (`render=true`, or `tools.web.render`) that renders the live DOM through `tools.browser.backend`
  (playwright/cdp) for client-rendered pages, then extracts from it. The entry URL is SSRF-validated
  with `assertSafeUrl` before any real-browser navigation, and when no browser backend is installed the
  tool transparently degrades to the HTTP path (`renderPage` in `browser/backends.ts`).
* **Skill composition tool** (`skill_compose`, toolset `skills`, risk `moderate`): drives the
  `SkillComposer` (§5.5) behind `ctx.services.composition`; returns an error (not a throw) when
  composition is disabled.

### 5.7 Multi-agent workflows (`core/src/workflows`)
Templates: `single`, `pipeline`, `blackboard`, `coordinator-worker`, `tree`, `debate`,
`map-reduce`, `router`, `round-robin`, `planner-executor`. A workflow spec (YAML/JSON) names a template,
agents (role, model, toolsets, pattern) and budgets. `WorkflowContext.spawn()` enforces
`maxSubagentsPerAgent` (concurrency, default 3), `maxDepth`, and per-run budgets (agents,
steps, tokens, wall-clock). `delegate_task` uses the same mechanism.

**Planner-executor** (`workflows/templates/planner.ts`, config `workflows.planner`): the fix for
workflows terminating too early. A planner makes one structured LLM call to decompose the goal into an
ordered list of between `minSteps` and `maxSteps` steps (aiming for `targetSteps`); an executor agent
runs each step in turn, fed the accumulated results of prior steps, emitting one `workflow.step` per
step; on a failed step, if `replanOnFailure` is set, it re-plans the remaining work once
(`workflow.replan`) and continues, bounded by the hard `maxSteps` cap and the workflow budget; a
`synthesizer` agent (or a final `complete` call) merges the step outputs into one answer. Planning
degrades gracefully — when the LLM returns no usable JSON the plan is padded with deterministic generic
steps so the workflow still runs the configured depth. The planner is **off by default**; step budgets
come from config and can be overridden per workflow via `spec.options`.

### 5.8 Gateway (`packages/gateway`)
One process hosts many `Adapter`s. Inbound messages are normalized to `InboundMessage`
(text, attachments, sender, chat), voice memos are transcribed, unknown senders receive a DM
pairing code, identities are linked to Mercury users, conversation continuity is per user across
platforms (configurable), optional Jev triage routes low-confidence items to a review queue.

### 5.9 Scheduler (`core/src/scheduler`)
Persistent schedules (cron, natural language, intervals, one-shot), each in the time zone of the scheduler or its own, running agents or workflows
with attached skills, delivering to gateway targets; pause/resume/edit/run-now, history,
retries, budgets.

### 5.10 Reliability & efficiency primitives (`core/src/reliability`)
A small set of composable, dependency-free primitives: a `CircuitBreaker` (closed → open →
half-open), a `Saga`/`runSaga` compensation orchestrator (forward steps with LIFO rollback on
failure), a `TtlCache` (lazy-expiring, size-bounded), `SingleFlight` (coalesces concurrent calls
for the same key into one in-flight promise), and `retry`/`backoffDelay` (exponential backoff with
bounded jitter; the backoff logic is shared with `core/src/llm/backoff.ts`). The LLM layer wires the
circuit breaker and retry/backoff into provider calls (`llm.circuitBreaker.*`, `llm.retries`). See
[RELIABILITY.md](RELIABILITY.md).

### 5.11 LLM Wiki (`core/src/wiki`)
An ingestion-time knowledge base (Karpathy's "LLM wiki" pattern): raw sources are stored immutably
under `raw/`, the LLM synthesises/updates cross-linked markdown pages under `wiki/`, and `index.md` /
`log.md` track the corpus. Operations: **ingest** (store raw + synthesise), **query** (consult index,
read relevant pages, answer with citations) and **lint** (orphans, broken links, stubs, staleness,
LLM-assisted contradictions, plus a delta-lint of recently touched pages). Exposed as the `wiki_*`
tools and `mercury wiki ...`. An ingest merges into a page and never drops a line of it (`wiki/merge.ts`); earlier
versions go to `history/`. Before each answer `agent/wiki-context.ts` adds the pages that match the message to the
system prompt, screened and marked as untrusted (`wiki.autoContext`). Measured results are in [WIKI.md](WIKI.md).

### 5.12 Add-Ins & permission profiles (`core/src/addins`, `core/src/auth/policy.ts`)
A unified declarative Add-In loader discovers tools, personalities and permission profiles dropped
into `<dataDir>/addins/` (and `<dataDir>/permissions/`) without source edits — additive and
backward-compatible with the legacy `personalities/`, `tools/` and `plugins/` scans; malformed
manifests and path-escaping entries are skipped with warnings. `effectivePolicy()` merges a base
policy with a per-agent/personality profile by **strict intersection** (deny = union, max tool-risk =
min, allow-lists intersected) so a profile can only further-restrict, never escalate. CLI:
`mercury addin list|scaffold`, `mercury perms list|show`. See [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) and
[ADMIN_GUIDE.md](ADMIN_GUIDE.md).

### 5.13 Governance & security (`core/src/auth/grants.ts`, `core/src/security/{policy-code,taint}.ts`, `core/src/events/replay.ts`)
Four governance layers in front of sensitive actions, all config-driven and backward-compatible:
* **`GrantBroker`** — least-privilege, time-limited credential grants bound to a task (no standing
  keys). Ephemeral credentials are minted in memory against a grant and never persisted; capability
  checks deny with `GrantDeniedError` when no live grant exists. Config `security.grants`.
* **`PolicyCodeEngine`** — declarative policy-as-code (`allow`/`deny`/`approve`, strictest wins) with
  a built-in payment-cap + external-email rule set, evaluated before sensitive tool actions. Config
  `security.policies`.
* **`TaintTracker`** — marks tool outputs crossing the trust boundary as tainted, propagates taint
  monotonically across a run, and keeps a value-level provenance graph; policy rules gate on
  `whenTainted`.
* **`buildTrace`** — turns a run's event stream into an ordered, replayable audit trace (per-step
  explanations + run totals). Exposed via `GET /api/runs/:id/trace` and the Governance panel.

See [SECURITY.md](SECURITY.md).

### 5.14 Verification (`core/src/verification`)
Evidence-based completion checking so "done" rests on evidence, not optimism. `runCheck` executes
pluggable checks — `test` (a real shell command; exit 0 = pass), `schema` (JSON-schema validation of
output), `assertion` (substring/regex/predicate), `critic` (reuses the Jev decision engine
`decisions.noul` as an LLM judge — no mock) — each returning a 0..1 confidence and a reason. The
`Verifier` aggregates per-check confidences into one score; when it is below
`verification.confidenceThreshold` the run is **escalated for human review** (persisted) rather than
silently passing. Wired into the runtime as `m.verifier`; API `GET /api/verifications[/:id]`,
`POST /api/verify`, `GET /api/escalations`, `POST /api/escalations/:id/resolve`; **Verification**
panel. Present by default but every check is opt-in per step, so existing flows are unchanged. Config
`verification`.

### 5.15 Reliability engineering (`core/src/reliability/{regression,chaos,slo}.ts`)
Turns real runs into regression tests, injects controlled faults, and tracks per-agent SLOs — distinct
from the low-level primitives of §5.10, which it builds on. `RunRecorder` snapshots a real run
(input, tool calls, output, model) and `ReplayService` re-runs it through the live agent, diffing
status, tool sequence and output similarity to flag regressions. `ChaosController` deterministically
(seedable) injects failures/timeouts/latency into the **real** tool-execution path
(`core/src/tools/executor.ts`), gated by a tool-glob allowlist, to prove retries/circuit-breakers/sagas
degrade gracefully — **off by default** (`reliability.chaos.enabled = false`). `SloService` computes
success rate, intervention/escalation rate and cost-per-task per agent over a window from the real run
history, flagging target breaches. Wired as `m.runRecorder`, `m.replay`, `m.chaos`, `m.slo`; API
`GET /api/slo|chaos|recordings`, `POST /api/recordings[/:id/replay]`, `DELETE /api/recordings/:id`;
CLI `mercury reliability`; **Reliability** panel. Config `reliability`.

### 5.16 Proactive (`core/src/proactive`)
An event-trigger framework so the agent reacts to the world without being annoying. `EventSource`s
produce events — `GatewayEmailSource` subscribes to the existing gateway's `gateway.inbound` event
(real inbound email), `WebhookSource` ingests generic webhook/CI events via
`POST /api/proactive/events`. Declarative rules (source/kind glob + substring) map an event to an
optional agent action and a base priority. The interrupt-timing model `scorePriority` scores each
event 0..1 (urgent/security/CI-fail signals raise it, newsletters/FYIs lower it); events at/above
`proactive.interruptThreshold` **interrupt** immediately (deliver + run action), the rest are
**deferred** into a digest queue. `ProactiveService.flushDigest` bundles the deferred queue into one
digest, delivered on a cron (`proactive.digestCron`) by **reusing the Scheduler** (a sentinel job).
Wired as `m.proactive`; API `GET /api/proactive`, `POST /api/proactive/events|digest/flush|poll`;
CLI `mercury proactive`; **Proactive** panel. **Disabled by default.** Config `proactive`.
The companion daemon (`daemon.ts`) avoids repeats: `dedup.ts` holds pure helpers
that fingerprint each delivered companion event (`data.dedup`: subject key, text hash, source URLs,
headlines), list earlier deliveries to the subagent, strip already-delivered items and suppress
repeats; a per-subject rerun gap (`proactive.dedup.rerunHours`, kv `proactive.attempt:<subject>`)
keeps the schedule from re-running a subject. Config `proactive.dedup`.

### 5.17 Learning from runs (`core/src/learning`)
The agent learns from its own completed runs, driven entirely by the real `runs` table and the
`EventBus` (no external state). The `LearningService` subscribes to `run.end` and does three things,
each independently toggleable. Learning is **on by default** (`learning.enabled = true`); setting the
master switch to `false` turns all three off:
* **1a Experience hints** — `hintFor(task, userId?)` finds the most similar past *successful* run(s)
  by cheap token-overlap (Jaccard) similarity and distils a short "Learned from past runs" hint that
  the agent injects into the run-start context via its system prompt. No sufficiently similar run →
  no hint. Config `learning.hints` (`enabled`, `maxExamples`, `minSimilarity`, `lookback`).
* **1b Auto-tuned routing** — each finished run upserts a `(difficulty bucket, model)` row (runs,
  successes, cost, tokens) into `learning_route_stats`. As the router's `RouteLearner` (§5.3),
  `suggest()` returns the model with the best observed success rate for a bucket once it clears
  `routing.minSamples` and `routing.minSuccessRate` (ties broken by lower average cost); otherwise it
  returns `null` and the router keeps its economics/decision choice. Config `learning.routing`.
* **1c Failure playbooks** — recurring error signatures (normalised by `errorSignature`, which strips
  ids/numbers/quoted paths/hex) are recorded in `learning_playbooks`; when a later similar task
  succeeds, what worked is stored as that signature's remediation. `playbookForTask` /
  `playbookForError` surface a remediation (with enough occurrences and task similarity) on the next
  matching task or failure. Config `learning.playbooks` (`enabled`, `minOccurrences`, `minSimilarity`).

Persistence is **migration #6**: `learning_route_stats` (PK `(bucket, model)`) and `learning_playbooks`
(unique `signature`), both indexed. Wired as `m.learning` (started/stopped with the runtime, attached
to the router via `setLearner`); reads are exposed via `GET /api/learning[/stats|/playbooks|/hint]` and
the CLI `mercury learn stats|hints|playbooks`; the admin **Learning** panel renders status, the routing
table and the playbooks. Learning must never break a run — recording is wrapped so a failure is
swallowed. Config `learning`.

### 5.18 Curated MCP presets (`packages/mcp/src/presets.ts`)
Ready-to-use `McpServerConfig`s for well-known reference MCP servers (`filesystem`, `fetch`, `github`,
`git`, `sqlite`), each with a safe default policy (`trust: 'untrusted'` so output is spotlighted,
sampling off) and **no hardcoded secrets** — anything sensitive is a `${ENV_VAR}` placeholder listed in
`requiredEnv`. `mercury mcp presets` lists them; `mercury mcp enable <preset>` resolves the placeholders
from the environment (`resolvePreset`, reporting any still-missing env vars) and writes the concrete
config under `mcp.servers.<name>`, after which the existing MCP client subsystem (§5.6) connects to it
like any user-defined server. Only the resolved config is ever written — the preset itself never holds a
secret value.

### 5.19 Self-distilling skills (`core/src/distill`)
Mercury distils reusable, parameterized skills from its own winning runs. The `Distiller` service
(`distill/distiller.ts`, behind the `DistillStore` port over `distill/store.ts`) subscribes to the
`EventBus`: on `run.end` with success — and on positive (👍) feedback — it loads the run's calls
(`learning/trace.ts`) and lets the model write the procedure (`distill/authoring.ts`): when to use it, inputs,
steps with arguments and reasons, pitfalls, a check and the result. The text is compared with the calls: unknown
tools or arguments are rejected, request-specific values become inputs, repeated calls are merged. Without a
model the calls are generalized locally. `catchUp()` examines runs that a short-lived process left behind and
rewrites or retires old skills that only list tool names. Distilling is **on by default**
(`skills.distill.enabled = true`), but a candidate does nothing until someone approves it
(`skills.distill.autoApprove = false`).

* **Dedup & versioning** — a new trace whose trigger is ≥ `dedupMinSimilarity` similar (Jaccard
  token-overlap) to an existing skill updates that skill and bumps its `version` instead of inserting
  a duplicate; otherwise a new row is created.
* **Governance** — candidates land as `status: pending` and are inert until approved (via the
  **Distilled Skills** panel or `POST /api/distilled-skills/:id/approve`), unless
  `skills.distill.autoApprove` promotes them on creation. A winning run must have made at least
  `minToolCalls` tool calls to be eligible.
* **Promote/demote by evidence** — each use updates `uses`/`successes`/`failures`/`cost_sum`/
  `tokens_sum`; an approved skill whose observed success rate falls below `retireBelowSuccessRate`
  after at least `minRunsBeforeRetire` uses is auto-retired. `maxSkills` caps retention (oldest
  retired pruned first).
* **Reuse** — `planHintFor(input)` finds an approved skill whose trigger matches the incoming task
  ≥ `matchMinSimilarity` and the agent (§5.1, depth 0 only) injects the proven path into the system
  prompt as a strong "proven skill" plan hint so it executes the known-good procedure.

Persistence is **migration #7** (and #20 for the column `details`): `distilled_skills` (PK `id`, unique `name`, indexed on
`(status, updated_at)`), storing `trigger`, JSON `params`/`steps`/`source_runs`, `version`, `status`
and the rolling stats counters. Wired as `m.distiller` (started/stopped with the runtime), read/managed
via `GET /api/distilled-skills` and `POST /api/distilled-skills/:id/{approve,retire}`. Distillation must
never break a run — recording is wrapped so a failure is swallowed. Config `skills.distill`.

### 5.20 Deterministic run replay & time-travel debugging (`core/src/timetravel`)
Every run's event stream is persisted as a per-run trace so a run can be inspected and re-run like a
recording. The `TimeTravelService` (`timetravel/service.ts`, behind the `TraceStore` port over
`timetravel/store.ts`) subscribes to the `EventBus` and records, per run, the `input`, the deterministic
`seed` (model/router inputs needed to reproduce choices), the ordered steps, and — for a forked run —
its lineage (`parent_run_id`, `from_step`, `edits`). **On by default** (`replay.enabled = true`);
backward-compatible.

* **Reconstruct state** — `getStateAt(runId, step)` folds the recorded events up to `step` into a
  reconstructed snapshot (LLM-call and tool-call counts, accumulated cost, tokens, taint flag). Deltas
  are recomputed on demand; set `replay.persistDeltas` to also persist per-step deltas (larger traces).
* **Fork & replay** — `replayFrom(runId, { fromStep, edits })` creates a new linked run that reuses the
  upstream prefix (events ≤ `fromStep`) verbatim and deterministically recomputes everything downstream
  from the (optionally edited) input, via the runtime's `forkRunner` (a session-based continuation of
  the agent loop). Because the recomputed portion runs the real agent path, **governance, policy and
  approvals (§5.13) still apply** to it; only the untouched prefix is replayed as-is.
* **Retention** — `retainTraces` caps stored traces (oldest pruned first).

Persistence is **migration #8**: `run_traces` (PK `run_id`, indexed on `(user_id, created_at)` and
`parent_run_id`) storing `input`, `seed`, `steps`, the fork lineage columns and optional `deltas`.
Exposed as the `mercury.traces` facade (`getTrace`, `getStateAt`, `listTraces`, `replayFrom`), the REST
endpoints `GET /api/traces`, `GET /api/runs/:id/timetravel`, `GET /api/runs/:id/state?step=N` and
`POST /api/runs/:id/replay {fromStep, edits}`, and the admin **Run Replay** panel. Config `replay`.

### 5.21 Evaluation-driven self-improvement (`core/src/evals`)
Closes the loop from observed runs to governed configuration changes. `EvalService`
(`evals/service.ts`, behind the `EvalStore`/`TuneStore` ports over `evals/store.ts`) turns real
behaviour into a scored regression gate and drives a governed auto-tuner. **Harness on by default**
(`evals.enabled = true`); **auto-tuning off by default** (`evals.autotune.enabled = false`).

* **Promote** — `promoteRun(runId)` reads a real (or 👍-rated) run from the `runs`/`events` log and
  derives a labeled `EvalCase`: the input plus the *expected* tool names, output substrings and a cost
  ceiling observed on that run. Cases are grouped into suites.
* **Deterministic scoring** — `runSuite(suiteId)` executes every case through an injected
  `EvalCaseRunner` (the runtime wires this to an ephemeral, non-reflecting agent run) and scores each
  with the pure functions in `evals/scorer.ts`: `scoreCase` (pass = no error ∧ all expected tools
  present ∧ all expected substrings present ∧ cost ≤ ceiling; `similarity` = Jaccard `textSimilarity`
  to the reference output; `intervened` = errored), then `aggregateScore` combines pass-rate,
  cost-per-task, intervention-rate and output-similarity into a single 0..1 score using
  `evals.weights`. Score points are persisted (retention `evals.retainScores`) and trendable.
* **Governed auto-tuner** — `proposeTune(suiteId, proposals?)` measures each `TuneProposal` (model
  routing, pattern, temperature, skill promote/retire, prompt) against the suite via
  `measureProposal`, and `evals/tuner.ts` gates it: `violatesGovernance` rejects any patch touching a
  governance-protected prefix (`security.*`, `governance.*`, `approvals.*`, `policies.*`); the per-task
  **budget ceiling** (`evals.costCeiling`) rejects a proposal whose cost-per-task exceeds it; a
  proposal is **accepted only if** it improves the aggregate score by at least
  `evals.autotune.minImprovement`. Proposals auto-apply only when **both** `evals.autotune.enabled`
  and `evals.autotune.autoApply` are set; otherwise they are returned for review.
* **Versioned & reversible** — `applyTune` captures the previous config values and writes a versioned
  `TuneRecord`; `revertTune(id)` restores the captured values and marks the record reverted
  (idempotent).

Persistence is **migrations #9 and #10**: `eval_suites`, `eval_cases`, `eval_scores` and `tune_history`.
Exposed as the `mercury.evals` facade (`promoteRun`, `runSuite`, `proposeTune`, `applyTune`,
`revertTune`, `listTunes`, suites/cases CRUD), the REST endpoints under `GET/POST /api/evals/*`
(read-gated by `audit.read`, mutations by `config.manage`), and the admin **Evaluations & Auto-tune**
panel. Config `evals`.

### 5.22 Sharable Agent Bundles (`core/src/bundles`)
Packages a running agent's configuration into one portable, signed artifact ("Mercury pack") and
installs it into another instance. `BundleService` (`bundles/service.ts`, behind the `BundleStore` port
over `bundles/store.ts`) with the pure pack/verify helpers in `bundles/bundle.ts`. **On by default**
(`bundles.enabled = true`).

* **Export** — `export(sections?)` reads the selected sections from the current config — `skills`,
  `workflows`, `personality` (`agent.personality`), `policy` (`security.policies`), `mcp`
  (`mcp.servers`) — into a `Bundle` with a manifest (name, description, author, bundle `version`,
  `mercuryVersion`, `formatVersion`) and an HMAC-SHA256 `signature` over the canonical JSON of
  `{manifest, contents}`. `exportToFile` writes it under `bundles.dir`.
* **Integrity & compatibility** — `verifyBundle(b, secret)` recomputes the HMAC and compares in
  constant time, so any tampering with manifest or contents fails verification (enforced on install
  when `bundles.requireSignature`). `checkCompat` rejects a bundle whose `formatVersion` exceeds the
  supported `BUNDLE_FORMAT_VERSION`, or whose major `mercuryVersion` exceeds the running major.
* **Idempotent, governed install** — `install(bundle, source)` verifies signature → checks compat →
  short-circuits if the same bundle digest is already recorded (idempotent) → applies ungoverned
  sections directly and **queues governed sections** (`policy`, `mcp`) for approval unless
  `bundles.autoApprovePolicy` / `bundles.autoApproveMcp` are set. `approvePending` applies a queued
  section through the same governance path. `inspect(bundle)` reports manifest, sections and
  verification/compat **without installing**.

Persistence is **migration #11**: `installed_bundles` (digest-keyed, with pending governed sections).
Exposed as the `mercury.bundles` facade (`export`, `exportToFile`, `inspect`, `install`,
`approvePending`, `list`), the CLI `mercury bundle export|inspect|install`, the REST endpoints under
`GET/POST /api/bundles/*` (auth-gated), and the admin **Agent Bundles** panel. Config `bundles`.

### 5.23 Governed long-term memory & knowledge (`core/src/memory`)
Extends the existing memory subsystem (§5.4) into a governed, auditable knowledge layer while keeping
every existing signature backward-compatible (governance is **off/soft by default**).

* **Governance** — `memory/governance.ts` provides `scanPii(text)` (regex detectors for email, credit
  card, SSN, IP and phone, returning redacted text + matches) and the queryable `MemoryAuditStore`
  (table `memory_audit`). `MemoryManager.remember/recall/forget` route through policy (when
  `memory.governance.enforcePolicy`), detect & **redact or block** PII per `memory.governance.pii.*`,
  enforce **namespace allow-lists** (strict mode), and record every decision (`allow`/`deny`/`redact`)
  to both the `memory_audit` ledger and the global audit bus.
* **Namespaces & retention** — facts carry a `namespace` dimension on top of per-user scope;
  `memory.retention.{ttlDays,maxItemsPerNamespace}` prune on write. `namespaces(userId)` and
  `count/prune` live in `memory/facts.ts`.
* **Knowledge / RAG** — `memory/knowledge.ts` (`chunkText`, `KnowledgeStore`) ingests documents
  (chunk → embed), stores them in the `knowledge` table + `knowledge_fts` FTS5 index, and recalls
  chunks with **provenance** via hybrid FTS+vector RRF. When `memory.knowledge.enabled`, knowledge
  grounds `buildContext()`. `memory/lift.ts` (`measureMemoryLift`) quantifies memory's eval lift.
* Memory config is an **ungoverned bundle section** (`memory`). Persistence is **migrations #12–#13**
  (`facts.namespace`, `memory_audit`, `knowledge`, `knowledge_fts`). Exposed as the existing
  `mercury.memory` facade (new methods `namespaces`, `auditLog`, `addKnowledge`, `searchKnowledge`),
  CLI `mercury memory remember|recall|forget|ns|knowledge add|knowledge search|audit`, REST
  `/api/memory/{namespaces,audit,knowledge}` (auth-gated), and the **Memory & Knowledge** panel.

### 5.24 Multi-agent orchestration — teams (`core/src/teams`)
A new core module that composes role-specialised agents into one governed run, reusing the spawner
(§5.7) and blackboard. `TeamsService` (`teams/service.ts`, behind the `TeamStore` port over
`teams/store.ts`; ports in `teams/ports.ts`). **Off by default** (`teams.enabled = false`).

* **Definitions & strategies** — a team is a named, persisted set of `members` (role, optional
  model/pattern/toolsets, task template) plus a `strategy`: **coordinator** (member[0] plans, workers
  run in parallel, outputs synthesised), **pipeline** (sequential, output chained), or **debate**
  (all answer, then synthesise/pick).
* **Governed & resilient** — `run()` checks `teams.run` policy, honours an optional approval gate and a
  **per-run budget ceiling** (further members recorded as `skipped` once hit), and wraps every member
  call in try/catch so one failing member becomes an `error` step (status `partial`) instead of
  crashing the run. Successful outputs are posted to the blackboard. Delegation is injected (the
  runtime wires a `TeamDelegate` over `Spawner.spawn` and a `TeamSynthesizer` over the LLM).
* `teams.manage` (admin) governs create/delete; `teams.run` governs runs. Persistence is
  **migrations #14–#15** (`teams`, `team_runs`). Exposed as the `mercury.teams` facade, CLI
  `mercury team list|create|show|delete|run|runs`, REST `GET/POST /api/teams/*` (auth-gated), and the
  admin **Teams** panel. Config `teams`.

### 5.25 Self-extending tools — dynamic tool synthesis (`core/src/synthesis`, `packages/tools/src/synthesis`)
When a capability is repeatedly needed but no registered tool provides it, Mercury can **draft, validate
and register a brand-new tool by itself**. This is the highest-risk subsystem in the platform, so it is
**disabled by default** behind a single master kill-switch (`selfExtension.enabled = false`); while off,
every entry point is a hard, localized no-op that returns a clear refusal (`SYNTH_DISABLED`). Pure,
injectable logic lives in `core/src/synthesis/*`; the only part that spawns a process — the real
out-of-process compile/test runners — is isolated in `packages/tools/src/synthesis/runners.ts` (see the
package-map note in §3 for why the split matters). Wired as `m.synthesizer`.

The pipeline is linear and **every step is a gate** — a draft that fails any stage never reaches the
next:
* **Gap recognition** (`gap-signals.ts`, `gap-service.ts`, `gap-store.ts`) — `gapSignals` finds signs of a missing
  tool in a run without a model. `GapService` shows the requests and calls of such runs to the model (never text
  that came from outside), merges the answer with the known gaps and stores it. It runs after each run and every
  `lookBackHours` hours over up to 500 past runs. A gap that was asked for, or seen in `missThreshold` runs
  (default 3), is built, at most `maxBuildsPerDay` a day and three times per gap. During an answer the agent can
  build a tool itself with `extend_yourself` (`tools/src/builtin/extend.ts`). `GapTracker` still counts `tool.miss`.
* **Authoring** (`authoring.ts`) — an injected `SynthLlmRunner` is prompted to produce a complete draft:
  a tool name, an input schema, the implementation (Python or Node per `runtimes`), a **generated unit
  test**, and a **least-privilege capability manifest** declaring exactly which of filesystem/network/
  shell it needs. `parseDraft`/`extractJsonObject` turn the raw LLM text into a typed
  `SynthesizedToolDraft` or a list of parse errors.
* **Validation before registration** (`validation.ts`, `policy.ts`) — three checks, strictest-first and
  all **out-of-process (never `eval`)**: the manifest is checked **deny-by-default** against the
  configured grants (`checkManifest` — a draft asking for more than `allowFilesystem`/`allowNetwork`/
  `allowShell`/`allowedHosts` permit is rejected), then a compile check, then the generated unit test is
  actually run by the `packages/tools` runners. A draft that fails goes back to the author with the error, up
  to `maxRepairs` times.
* **Approval gating** — a validated tool lands as `pending` (`SynthApprovalState`) and is inert until a
  human approves it, unless `autoApprove` is explicitly set (documented as dangerous).
* **Sandboxed execution & persistence** (`registry.ts`) — on approval the tool is written as a persisted
  polyglot tool folder under `<dataDir>/synth-tools` (config `selfExtension.dir`) with a `.synth.json`
  provenance file, after which it is loaded and run exactly like any hand-written polyglot tool (§5.6):
  scrubbed env, network blocked by the Docker backend unless declared (the host backend cannot block it), and `timeoutMs` / `maxOutputChars`
  caps. Because it persists on disk (not in a DB migration) and is picked up by the normal polyglot
  discovery path, a synthesized tool survives restarts and is subject to the same ToolExecutor policy,
  approval, audit and taint pipeline as every other tool.

Gaps are stored by **migration #20** (`capability_gaps`, `capability_gap_runs`; the same migration adds
`learning_state` and `learning_tool_errors`). Events: `gap.found`, `gap.built`, `gap.draft`, `gap.blocked`, `gap.failed`.

Surfaces: CLI `mercury selfextend status|enable|disable|list|gaps|reflect|build|dismiss|hosts|synthesize|approve|deny`,
REST `GET /api/selfextend`, `POST /api/selfextend/toggle|config|reflect`,
`POST /api/selfextend/gaps/:id/build|dismiss`, `POST /api/selfextend/:id/approve|deny`, and the admin
**Self-Extend** panel. EN+DE help (`docs/help/selfextend.md`, `docs/help/de/selfextend.md`) and full EN/DE i18n.
Covered by `tests/synthesis.test.ts` and `tests/capability-gaps.test.ts`. **Honesty note:** the tests use a
scripted model and real local compile/test runners. Drafts by real models were measured once by hand (§2cj);
execution inside the Docker sandbox is **not** CI-verified. Config
`selfExtension`; threat model in [CHANGELOG_DETAILS.md](CHANGELOG_DETAILS.md) §2b and [SECURITY.md](SECURITY.md).

### 5.26 Hands-free voice mode in the web chat (`packages/server/public/js/voice.js`)
A ChatLLM-style **hands-free layer** added to the browser chat UI. It is purely a front-end augmentation
of the existing voice subsystem (§5.4 "Voice memo transcription", §7, `core/src/voice`) and the existing
`POST /api/voice/speak` (piper TTS) and `POST /api/voice/transcribe` (whisper STT) endpoints; it needs
no server, agent or protocol support of its own. Two controls appear in the
chat header, both persisted in the browser and **OFF by default**: a **read-aloud toggle** (🔊/🔇) that
speaks each completed assistant reply, and a **hands-free mic** with an optional **auto-send** toggle
(🗣/🖐) so a spoken command submits itself.

Independent of both, **every answer has a Read aloud button**. `readButton(b)` in `chat.js`
builds it and gives the bubble a `b.read()` that a press and the automatic reading share. `chat.reading` holds the one
answer being read; `stopReading()` cancels the speech and resets its button. When the conversation is drawn again while an
answer is being read, the new button of the same answer takes over, so it can still be stopped; if the answer is gone,
`stopReadingIfGone()` ends the reading.

It is built as **progressive enhancement**. The primary, zero-setup path is the browser's own Web Speech
API — `window.speechSynthesis` for output and `SpeechRecognition`/`webkitSpeechRecognition` for input,
with the voice/recognition language derived from the UI language (`de-DE`/`en-US`). When those APIs are
absent (notably Firefox, and older Safari), it **degrades gracefully** to the server endpoints above.
The decision logic is isolated in a dependency-free module `packages/server/public/js/voice.js`
(pure helpers: markdown→speakable-text, language/voice resolution, capability + fallback-path selection,
and speaker/listener wrappers) consumed by `chat.js`. That separation is what makes the feature testable:
`tests/voice-web.test.ts` exercises the helpers with **26 offline unit tests** using fake browser globals
(no real microphone, speaker or DOM). The EN/DE i18n keys are `chat.readAloud*`, `chat.listening` and
`chat.autoSend*`. **Known limitation:** the thin DOM wiring in `chat.js` that
binds these helpers to the actual buttons is **not** covered by CI (the pure module is); see
[CHANGELOG_DETAILS.md](CHANGELOG_DETAILS.md) §2c for that caveat and the browser-support matrix.


### 5.27 Earned Autonomy (`core/src/autonomy`)
Three parts that share one module: signed run receipts, a per-tool autonomy track record, and undo of
workspace file changes. Config block `autonomy` (mode `off|track|enforce`, default `track`).

- `receipts.ts` (`ReceiptService`): the executor reports every tool call of a run (tool, risk, level,
  approval decision, outcome, cost, an evidence excerpt of `evidenceChars` characters and the SHA-256 of
  the full output). At the end of `agent.ts` the run calls `receipts.issue()`, which builds a canonical
  JSON body, hashes it, signs it with HMAC-SHA256 using the audit key, writes a `receipt.issued` audit
  entry and stores the audit-chain head (seq + hash) as anchor in table `receipts`. A failing issue never
  breaks the run. `verify()` re-checks hash, HMAC, audit entry, anchor and the full audit chain. `undo()`
  checks ownership (owner or admin, otherwise "not found"), restores the files and counts the revert as
  an incident for the affected tools.
- `track.ts` (`AutonomyTracker`): table `autonomy_track`, one row per tool. `promoteAfter` consecutive
  clean calls raise the level by one up to `maxLevel`; a tool error lowers it by one; an incident
  (approval rejected, policy deny hit, budget overrun in the run, run undone) drops it to 0. Effective
  level = min(pin or earned level, `maxLevel`). Audit and bus events `autonomy.promote` / `autonomy.demote`.
- `undo.ts` (`UndoStore`): before a file-writing call, `ToolExecutor.captureUndo()` resolves the targets
  through the path jail and copies their pre-images to `<dataDir>/undo/<runId>/` (files up to 25 MB,
  workspace roots only; anything else is marked not reversible). A restore is idempotent and detects
  conflicts by comparing the current file with the recorded post-image hash; `force` overrides. Old runs
  are pruned at startup after `undoRetentionDays`.
- Executor hook: `ToolExecutor.approve()` computes the effective level and, only in `enforce`, asks at
  level 0 (GREEN included) and skips the YELLOW prompt at levels 2/3 unless a keep condition applies
  (non-admin host access, untrusted-derived call, `approvals.mode: deny`, admin deny/ask/gate rule). Policy
  deny/approve, RED, grants, permission and code-exec denials and budgets are checked first at every
  level. Bus events `autonomy.ask` / `autonomy.allow`. The full order is in the [security model](SECURITY.md#what-an-agent-may-do).
- Surfaces: routes in `server/src/routes/autonomy.ts` (`GET /api/receipts`, `GET /api/runs/:id/receipt`,
  `.../receipt/verify`, `POST /api/runs/:id/undo`, `GET /api/autonomy`, admin `PUT /api/autonomy/mode` and
  `PUT /api/autonomy/tools/:tool`); CLI `mercury receipt|undo|autonomy`; gateway `/receipt <id>` and
  `/undo <id> [force]` for paired users (`gateway.ts`); the web receipt card under each reply (`chat.js`)
  and the Settings -> Autonomy card (`panels-settings.js`), both formatted by the DOM-free
  `receipt-format.js`.

Tests: `receipts`, `autonomy-track`, `undo`, `autonomy-routes`, `gateway-receipts` and `receipt-format`
(all offline). The receipt, the undo with conflict and force, and enforce mode at level 0 and level 2
were also checked live on 2026-12-18 (see [STATUS.md](../STATUS.md)).

### 5.28 LLM model and provider configuration (`server/src/routes/llm.ts`)
The routes behind the admin LLM panel (`renderLLM` in `panels-admin-core.js`); the active-model switch
(`GET`/`POST /api/llm/active`) stays in `routes/manage.ts`.

- `GET /api/llm/models`: every model profile and provider with `userDefined`, `source`, `active`, `inUse`
  (active, default, fallback, routing) and `deletable`; providers report `hasApiKey`, never the key.
- `POST /api/llm/models`: add a model and its provider. `PUT`/`DELETE /api/llm/models/<id>`
  (wildcard route; ids contain `/`) and `PUT`/`DELETE /api/llm/providers/<id>` edit and delete
  **user-entered** entries only, i.e. `llm.models` and `llm.providers` in `config.yaml`; built-in and
  environment entries answer 400. All mutations need scope `config.manage` and are audited
  (`llm.model.add|update|delete`, `llm.provider.update|delete`).
- Rules: the live active model, the configured default and fallback/routing models cannot be deleted
  (409); a provider in use cannot be deleted or disabled (409); a rename moves those references. Each
  request is validated first (provider instance built with `createProvider`, base URL, env-var name),
  then the `llm` section is written in one validated `setConfigValue('llm', ...)` call (0600 when it holds a raw key),
  then the change is applied live through `ProviderRegistry` (`register`, `upsertProfile`, and its
  `removeProfile`, `removeProvider`, `ensureBuiltinProfiles`, `capabilityOverrides`).

Tests: `llm-models` and `llm-models-edit-delete` (offline).

---

## 6. Extension points

| Extension | Interface | Discovery |
|---|---|---|
| Tool (TS/JS) | `Tool` | plugins, `registerTool`; in the source `packages/tools/src/` |
| Tool (any language) | `tool.json` and a program | `tools/`, `~/.mercury/tools/<name>/`, `tools.polyglotDirs`, add-ins |
| Tool server | MCP | config `mcp.servers`, `~/.mercury/mcp.json` |
| Skill | `SKILL.md` | `skills/`, `~/.mercury/skills`, `skills.dirs`, git |
| Workflow | YAML/JSON spec or `WorkflowTemplate` class | `workflows/`, `~/.mercury/workflows`, plugins |
| Pattern | `Pattern` | plugins |
| LLM provider | `LLMProvider` | config `providers`, plugins |
| Decision provider | `DecisionProvider` | plugins |
| Adapter | `Adapter` (extends `BaseAdapter`) | plugins |
| Plugin | `Plugin { setup(api) }` | `~/.mercury/plugins/*`, config `plugins` |
| Memory provider / context engine | `MemoryProvider`, `ContextEngine` | plugins |
| Personality | `*.md` | `personalities/`, `~/.mercury/personalities`, add-ins |
| Add-in (tools, personalities, profiles) | files and a manifest | `~/.mercury/addins/*` |
| Permission profile | policy (name to policy, or a single one) | `~/.mercury/permissions/*`, add-ins |
| Hooks | `HookName` handlers | plugins, config `hooks` (webhook/log) |

Scaffolding: `mercury new tool|skill|workflow|adapter|plugin <name>`.

**Following files while Mercury runs.** `core/workspace/file-watch.ts` looks at the files once a second and reports a change when two looks in a row are equal, so a half-written file is not read. It works the same on every system and on network drives. Three parts use it:

| Part | Follows | Does |
|---|---|---|
| `ToolFolders` (`tools/polyglot/tool-folders.ts`) | every `tool.json`, and the programs in `requires` that are missing | brings the tool registry in line |
| `SkillRegistry` (`core/skills/registry.ts`) | every `SKILL.md` | reads the skills again |
| `McpFiles` (`runtime/mcp-files.ts`) | `config.yaml`, `mcp.json`, `.env` | connects, connects again or disconnects the servers that changed |

None of them reads a file again that the file tools of an agent can write (`PathJail.contains`). Both a `tool.json` and an MCP entry name a program to start on this computer. What counts when, from the view of a user, is in the [developer guide](DEVELOPER_GUIDE.md#when-a-change-counts).

---

## 7. Security model (summary)

Principals: `admin`, `user`, `api_client` (API tokens with scopes). Trust levels for content:
`system > user > trusted_tool > untrusted`. Guardrails run on input, tool calls and output;
external content is spotlighted inside `<untrusted_content>` markers with an instruction
hierarchy in the system prompt; sensitive tools derived from untrusted content require approval;
terminal commands pass dangerous-pattern detection and approval; file tools are jailed; web tools
are SSRF-protected; secrets are redacted from logs/outputs; an append-only hash-chained audit
log records security-relevant actions. Governance adds least-privilege time-limited credential
**grants** (no standing keys), **policy-as-code** (`allow`/`deny`/`approve`, strictest wins) before
sensitive actions, **taint tracking** of untrusted tool output, and a **replayable audit trail**
(§5.13). **Verification** (§5.14) adds a human-in-the-loop safety net — low-confidence completions are
escalated for review instead of passing silently; **chaos** fault injection (§5.15) is **off by
default** and gated by a tool-glob allowlist so it can only run deliberately. The gated `web_read`
tool (§5.6) is `sensitive`: unless it is GREEN (the default state) it asks for approval, policy and
audit apply in every state, and its output is tainted.
**Self-extending tools** (§5.25) are the highest-risk capability and are therefore **off by default**;
when enabled, a drafted tool still clears a deny-by-default capability-manifest check, an
out-of-process compile+test gate and human approval before it can run, and once registered it executes
under the same jailed/sandboxed ToolExecutor path as any other tool.
**Earned autonomy** (§5.27) signs every run's receipt with the audit key and anchors it in the audit
chain; autonomy levels change approvals only in `enforce` mode, never override policy deny/approve,
budgets or hard denials, and level changes by admins are audited.
Full threat model: [SECURITY.md](SECURITY.md).

---

## 8. Data directory layout (`~/.mercury`, override with `MERCURY_HOME`)

| Path in the data folder | Content | Written by |
|---|---|---|
| `config.yaml` | settings of the user (layer 2) | you, setup |
| `.env` | keys and passwords (layer 3) | you, setup |
| `mcp.json` | MCP servers in a file of their own, beside `mcp.servers` in `config.yaml` | you, panel |
| `mercury.db` | SQLite: users, sessions, messages, facts, usage, schedules, events, audit | Mercury |
| `users/<id>/` | `MEMORY.md` and `USER.md` | Mercury, you |
| `attachments/` | uploaded files | Mercury |
| `skills/`, `tools/`, `workflows/`, `plugins/`, `personalities/` | your extensions | you, Mercury |
| `addins/`, `permissions/` | add-ins and permission profiles (§5.12) | you |
| `synth-tools/<name>/` | tools that Mercury made itself, with `.synth.json` (§5.25, when switched on) | Mercury |
| `bundles/` | exported and installed packs (§5.22) | Mercury |
| `checkpoints/<session>/<n>/` | files before a change, for `/rollback` | Mercury |
| `undo/<runId>/` | files before a run, kept 14 days (§5.27) | Mercury |
| `audit.key` | key of the audit chain and the receipts, mode 0600 | Mercury |
| `secret.key` | key that signs logins, mode 0600 | Mercury |

**Reading the layout.** `~/.mercury` (overridable with `MERCURY_HOME`) is the single writable root for
one install, and it embodies the three-layer config model: `config.yaml` is layer 2 (user config) and
`.env` is layer 3 (secrets), stacked on the built-in defaults that are layer 1. Almost all *state* lives
in the one `mercury.db` SQLite file — users, sessions, messages, facts, usage, schedules, the event log
and the audit chain, plus every migration-backed table from §5 (learning, distilled skills, traces,
evals, bundles, teams, memory/knowledge) — which is why a backup is essentially that file plus this
directory. The items that are **not** in the DB are the ones that are intentionally file-based so they can
be edited, inspected or version-controlled by hand: the per-user curated memory (`users/<id>/MEMORY.md`,
`USER.md`), the uploaded `attachments/`, and the whole family of extension/discovery folders
(`skills/ tools/ workflows/ plugins/ personalities/`, plus `addins/` and
`permissions/`) that mirror the bundled defaults from §3 and are merged on top of them at startup (§6).
Two folders are written by the agent itself rather than the user: `synth-tools/` holds self-extending
tools as persisted polyglot folders with their `.synth.json` provenance (§5.25, present only when that
feature is enabled), and `bundles/` holds exported/installed packs (§5.22). `checkpoints/<session>/<n>/`
backs the filesystem snapshot + `/rollback` feature, and `secret.key` (mode 0600) is the generated JWT signing key — losing it
invalidates issued tokens but nothing else.

---

## 9. Hermes Agent feature-parity matrix

| Hermes feature | Mercury module | Notes |
|---|---|---|
| Toolsets, 40+ tools, enable/disable per platform, `hermes tools` | `packages/tools/src/builtin/*`, `core/src/tools/registry.ts`, `mercury tools` | 127 tools in 25 toolsets |
| `execute_code` (script calling tools via RPC) | `packages/tools/src/sandbox/execute-code.ts` | child process, JSON-RPC over stdio, timeout, env scrub |
| Image generation (pluggable) | `packages/tools/src/builtin/media.ts` (`image_generate`) | mock (SVG) default, OpenAI-compatible provider |
| Skills, progressive disclosure, agentskills.io | `core/src/skills/*` | `skills_list`, `skill_view` |
| Autonomous skill creation / self-improvement | `core/src/reflection/reflector.ts`, `skill_create`, `skill_update` | success stats in `skill_stats` |
| `/skills`, `/<skill-name>` | `core/src/agent/commands.ts` | |
| Skill hub / install from folder or git | `core/src/skills/installer.ts`, `mercury skills install` | |
| MEMORY.md / USER.md bounded memory | `core/src/memory/curated.ts` | char limits configurable |
| FTS5 session search + LLM summarization | `core/src/memory/episodic.ts`, `search_sessions` | |
| User modeling (Honcho-like) | `core/src/memory/user-model.ts` | dialectic observations → traits |
| Pluggable external memory providers | `core/src/memory/providers.ts` | plugin API |
| Messaging gateway (Telegram, Discord, Slack, WhatsApp, Signal, Email, Matrix, HA, webhooks) | `packages/gateway/src/adapters/*` | + Mattermost, Teams, IRC, SMS, RSS, web chat, CLI |
| DM pairing codes | `core/src/auth/pairing.ts`, `gateway/src/gateway.ts` | |
| Cross-platform continuity | `gateway/src/gateway.ts` (`continuity: per-user`) | |
| Voice memo transcription | `gateway/src/gateway.ts` + `core/src/voice` | |
| Cron scheduler (NL + cron, skills, delivery, pause/resume/edit) | `core/src/scheduler/*` | |
| Subagent delegation (`delegate_task`, isolated, restricted toolsets, parallel) | `core/src/workflows/spawner.ts`, `packages/tools/src/builtin/agents.ts` | max 3/agent, max depth |
| MCP client (stdio, HTTP, SSE, filtering, sampling) | `packages/mcp/src/client.ts` | follows `mcp.json` and `config.yaml` while Mercury runs |
| Voice mode, STT/TTS (whisper, OpenAI, Edge/piper, custom CLI) | `core/src/voice/*`, CLI `/voice`, web mic | wake-word hook interface; **hands-free web voice mode (auto read-aloud + spoken input, §5.26)** |
| Vision / image input / attachments | `core/src/attachments/*`, `llm` content parts | |
| Browser automation (local, CDP, cloud) | `packages/tools/src/browser/*` | Playwright if installed; fetch-based fallback |
| Terminal backends (local, Docker, SSH, plugins) + approvals | `packages/tools/src/terminal/*`, `core/src/security/commands.ts` | |
| Context files (AGENTS.md, CLAUDE.md, SOUL.md, .cursorrules…) | `core/src/agent/context-files.ts` | |
| `@file` `@folder` `@diff` `@url` references | `core/src/agent/references.ts` | jail + SSRF + untrusted tagging |
| Filesystem checkpoints, `/rollback` | `core/src/checkpoints/checkpoints.ts` | |
| Plugin architecture (hooks, memory providers, context engines) | `core/src/plugins/*` | |
| Event hooks (logging, alerts, webhooks, interception, metrics, guardrails) | `core/src/plugins/hooks.ts`, `core/src/plugins/builtin-hooks.ts` | |
| Context compression `/compress` | `core/src/agent/compression.ts` | |
| `/usage`, `/insights` | `core/src/agent/insights.ts` | |
| Personalities, SOUL.md | `core/src/agent/personalities.ts` | |
| Slash commands `/new /reset /model /retry /undo /stop /compress /usage /insights /skills /rollback /help` | `core/src/agent/commands.ts` | |
| CLI: chat, model, tools, config, gateway, setup, update, doctor, plugins | `packages/cli/src/commands/*` | |
| `hermes claw migrate` style import | `mercury import-agent` (imports `~/.hermes`) | |
| CLI extras: user, token, schedule, skills, mcp, serve, help, new | `packages/cli/src/commands/*` | |

Mercury-only additions: Jev decision engine, reasoning patterns, multi-agent workflow templates
(including the `planner-executor` template), learning from runs (experience hints, auto-tuned routing,
failure playbooks), skill composition, curated MCP presets, the `web_read` tool,
**self-extending tools / dynamic tool synthesis (§5.25)**, RBAC/ABAC + API
tokens, token budgets, MCP *server*, hash-chained audit log, debug breakpoints and run replay, web UI
(with a **hands-free voice mode**, §5.26), i18n, polyglot tool protocol.
