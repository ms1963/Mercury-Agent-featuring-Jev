# Working with the Web UI (instead of the CLI)

Mercury can be driven almost entirely from a browser. The web UI and the HTTP
API are served by the **same** process, so once the server is running, nearly
every CLI command has an equivalent panel in the UI. This guide explains how to
start the UI, sign in, and which panel replaces which command.

> The only steps that remain at the terminal are the one‑time `serve` (and,
> optionally, `setup`) and — if you prefer the command line — LLM provider
> configuration, which also has a UI panel.

---

## 1. Start the server

```bash
# From a built checkout:
node packages/cli/dist/bin.js serve            # web UI + API on http://localhost:3000

# Or, if you installed the global binary (./install.sh):
mercury serve                                  # add --port 3000 or --host 0.0.0.0

# Or with Docker:
docker compose up -d                           # data persists in the mercury-data volume
```

`serve` starts the HTTP API, the static web UI, the scheduler, the chat
gateways and the MCP endpoint together. Then open:

```
http://localhost:3000
```

---

## 2. Register and sign in

The landing screen is a login card.

1. Click **Register**.
2. Create the first account. **The first account that registers becomes the
   admin.**
3. You are now signed in. Your browser session authenticates you — there is no
   separate token step for using the UI itself. (API tokens are only needed for
   scripts and gateways; you mint those later in the **Account** panel.)

Before the agent can actually answer, **one LLM provider must be configured**
(see §4). Until then, Chat will connect but has no model to call.

---

## 3. The layout

After login you get:

- A left **navigation** rail, organised into **collapsible, labelled sections**
  rather than one long flat list:
  - **Workspace** — Chat, Sessions, Memory & Knowledge
  - **Build** — Skills, Tools, Workflows, Self-Extend, Agent Bundles, Teams
  - **Operate** — Runs, Scheduler, Integrations, Models, Proactive, Reflections
  - **Insights** — Evaluations, Learning, Distilled Skills, Run Replay,
    Verification, Reliability
  - **Admin** — Users, Governance, Debug (set off by a divider + label to mark
    the privilege boundary)

  Each group's open/closed state persists per group (under `mercury.nav.<group>`);
  the heavier **Insights** and **Admin** groups start collapsed, and the group
  that contains the active route auto‑expands. It is still a hash router, so every
  panel remains a bookmarkable URL — `#chat`, `#memory`, `#users`, and so on.
- **Settings**, **Account** and **Help** are pinned to the sidebar foot,
  separate from the groups.
- The main **view**, which renders the selected panel.
- Sidebar‑foot controls: a **language** selector (English / German), a **theme**
  toggle (dark / light, the `◐` button), and **Log out**. Appearance, language,
  voice and chat defaults are also consolidated in the **Settings** panel (§5a).

**On a phone or narrow window** the sidebar is hidden and a top app bar
with a hamburger (`☰`) opens it as a slide‑over drawer over a backdrop, closing
when you pick a panel. Wide tables scroll horizontally inside their own container
instead of overflowing the view.

**Panels load on demand.** The hash router **lazy‑loads** each panel's code the
first time you visit it (via dynamic `import()`, resolved through
`js/panel-registry.js`), showing a brief skeleton while the module is fetched, so
the initial page payload stays small. Catalog‑style data (models, tools,
locales) is cached client‑side for a few minutes and refreshed automatically
after any change, so repeat navigation does not refetch it.

Admin‑only panels (for example **Users**, **Governance**, **Verification**,
**Reliability**, **Distilled Skills**, **Run Replay**, **Evaluations & Auto-tune**,
**Agent Bundles**, **Proactive** and **Learning**) appear in the nav only when you
are signed in as an admin. These are gated client‑side by an `ADMIN_ONLY` set in
`js/panel-registry.js` (the nav entry is filtered out for non‑admins) and
server‑side by the scope each backing route requires — the **Learning** panel,
for instance, calls `/api/learning*`, which require the `audit.read` scope.

Each panel's nav label is localised: the **Learning** entry is rendered from the
`nav.learning` i18n key (and the panel's own strings from the `learning.*` keys)
in both `locales/en.json` and `locales/de.json`, so it follows the language
selector like every other panel. Section headers come from the
`nav.groups.*` keys.

---

## 4. Configure an LLM provider

You need exactly one provider enabled before Chat will respond.

- **In the UI:** admins open the **LLM** panel to add a model and its provider
  (provider id, type, model id, base URL, display name, API key env var or a raw
  API key) and to switch the active model. The models and providers
  entered there (or in `config.yaml` under `llm.models` / `llm.providers`) can
  also be **edited** and **deleted** in the same panel; see the LLM row in
  section 5. The **Models** panel shows routing and budgets.
- **At the CLI (one line):**

  ```bash
  # Local, no API key — run Ollama or LM Studio first, then:
  mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
  ```

See [docs/PROVIDERS.md](PROVIDERS.md) for the full list of providers.

---

## 5. Panel reference — and the CLI command each one replaces

| Panel (nav)       | What you do there                                                                                                                              | CLI equivalent                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Chat**          | Talk to the agent with live streaming, inline approvals, attachments (with thumbnails + sizes), an auto‑growing composer, a microphone button and per‑message feedback. An in‑place **conversation switcher** (the clock at the top) lists, continues/restores, renames and deletes recent sessions without leaving Chat; the buttons below every answer are **Read aloud** (press again to stop; works for every answer, also when the loudspeaker at the top right is off), **Copy**, **Regenerate** and **Edit & resend**; replies render richer markdown (including GitHub‑style tables) with a **Copy code** button on every code block; **Copy chat** at the top copies the whole conversation; files that Mercury made are links you can save; a collapsible **Activity** strip shows each reply's tool calls, subagents and guardrails (expandable to the raw event stream); and model / pattern / personality are in the **Run settings** (the sliders at the top; the current model stands beside them). A fresh chat shows an empty state with example prompts. Each agent reply carries a collapsed **receipt card** (actions, approvals, cost, receipt hash); expanding it lists every action with risk, autonomy level, outcome and approval, has a **Verify** button (hash, signature, audit anchor and chain) and offers **Undo** for workspace file changes (with **Force undo** after a conflict). | `mercury chat`, `mercury receipt`, `mercury undo` |
| **Sessions**      | Browse and search past conversations; **Continue** reopens one in Chat; **Delete all** removes every listed conversation after you approve (an admin: those of all users) | chat history, `mercury sessions` |
| **Runs**          | Inspect agent and sub‑agent runs — the reason‑and‑act trace                                                                                    | (UI only)                          |
| **Workflows**     | View and launch multi‑agent workflows                                                                                                          | workflow commands                  |
| **Memory**        | Read and edit agent notes and user notes; search memory; external memory provider card with **Check health**                          | memory commands                    |
| **Skills**        | List and manage installed skills                                                                                                               | `mercury skills`                   |
| **Tools**         | Browse the built‑in tools and add / remove MCP servers                                                                                         | `mercury tools`, `mercury mcp`     |
| **Scheduler**     | Create, edit (inline Name/When/Task editor — the **Task** field is a multi‑line textarea for longer instructions), run now, inspect history, pause/resume/delete scheduled tasks                                       | `mercury schedule`                 |
| **Integrations**  | Chat‑gateway pairing; admins get a review queue to respond to or dismiss messages                                                              | `mercury gateway`                  |
| **Models**        | Route a task to a model; view model (with lane), router and budget configuration; a **cost‑vs‑value** card per active task (cost so far, projected final cost, value/cost ratio, budget‑used) | `mercury config` (`llm.*`)         |
| **LLM** (admin)   | Switch the **active model** live (optionally persisted), view the default and fallback chain, **add** a model and its provider, and **edit or delete** the models and providers you entered: every row of the **Configured models** and **Configured providers** tables shows **Edit** and **Delete** for user-entered entries (built-in and environment entries are read-only). The edit dialog changes provider, model id (a rename moves the active/default/fallback references), display name, context window, **maximum output tokens** (how long one answer may get; empty: the provider decides), tools/vision, quality and prices, and the provider settings type, base URL, API key env var and raw API key (write-only: blank keeps the stored key, a checkbox removes it). Provider settings are shared by all models of that provider. **The active model cannot be deleted**: its Delete button is disabled with a tooltip, and so is Delete for the configured default and fallback/routing models and for a provider that is still in use. | `mercury model`, `mercury config` (`llm.*`); API `GET/POST /api/llm/models`, `PUT/DELETE /api/llm/models/<id>`, `PUT/DELETE /api/llm/providers/<id>` |
| **Governance** (admin) | Issue / revoke least‑privilege **credential grants**, list and **test policy‑as‑code** rules, and open a **replayable run trace** ("why did you do that?") | (UI only; `GET /api/grants` · `/api/policies` · `/api/runs/:id/trace`) |
| **Verification** (admin) | Inspect evidence‑based completion checks and aggregate **confidence** scores, run an ad‑hoc verification, and review / resolve low‑confidence **escalations** | `GET /api/verifications[/:id]` · `POST /api/verify` · `GET /api/escalations` · `POST /api/escalations/:id/resolve` |
| **Reliability** (admin) | View per‑agent **SLOs** (success / intervention / cost vs targets), record a run and **replay** it as a regression diff, and see **chaos** fault‑injection status (off by default) | `mercury reliability` · `GET /api/slo` · `/api/chaos` · `GET/POST /api/recordings` · `POST /api/recordings/:id/replay` |
| **Proactive** (admin) | Review notification **rules**, recent **events** (interrupt vs defer), the **digest queue**; flush the digest, poll sources, or inject a test event | `mercury proactive` · `GET /api/proactive` · `POST /api/proactive/events \| digest/flush \| poll` |
| **Learning** (admin) | Review what Mercury has learned from completed runs: the current learning **status** (on / off — on by default), the **auto‑tuned routing** table (observed success rate and average cost per difficulty bucket / model), the recorded **failure playbooks** (error signature → remediation that later worked), and the **recurring tool errors** with what helped | `mercury learn stats \| hints \| playbooks` · `GET /api/learning` · `/api/learning/stats` · `/api/learning/playbooks` · `/api/learning/hint` |
| **Distilled Skills** (admin) | Review self‑distilled skills: the current distill **status** (on / off — on by default; a new skill is used only after someone approved it), the review queue, and each skill's trigger, version and stats (uses, success rate, average cost); **Show the procedure** opens inputs, steps, pitfalls and check; **approve** or **retire** a skill | (UI only; `GET /api/distilled-skills` · `POST /api/distilled-skills/:id/approve \| retire`) |
| **Run Replay** (admin) | **Time‑travel debugging**: list traced runs, scrub a run's **timeline**, inspect the **reconstructed state** at any step (LLM/tool calls, cost, tokens, taint), and **edit an input + re‑run from a step** — forking a new linked run that reuses the upstream prefix and recomputes downstream | (UI only; `GET /api/traces` · `/api/runs/:id/timetravel` · `/api/runs/:id/state?step=N` · `POST /api/runs/:id/replay`) |
| **Evaluations & Auto-tune** (admin) | **Evaluation-driven self-improvement**: browse eval **suites** and their cases, **promote** a run into a case, **run a suite** for a deterministic weighted score (pass-rate / cost / intervention / similarity) and view its **trend**, and **propose / apply / revert** governed auto-tunes (accepted only if they improve the score without breaking the budget ceiling or governance-protected config) | (UI only; `GET/POST /api/evals/*`) |
| **Agent Bundles** (admin) | **Sharable agent bundles**: **export** selected sections (skills, workflows, personality, policy, MCP) to a signed bundle and **download** it, **choose a bundle file** (inspected at once, nothing is changed), **install** it (signature verified, compatibility checked, idempotent), and **approve** its policy/MCP sections in the list of installed bundles; each applied section replaces the current one | `mercury bundle list\|export\|inspect\|install`; `GET/POST /api/bundles/*` |
| **Memory & Knowledge** | **Governed memory & knowledge layer**: add/search facts, edit curated agent/user notes, **ingest knowledge documents** and **search them with provenance** (hybrid FTS+vector), and view the **governed audit log** of memory decisions (allow/deny/redact), and see the **external memory provider** card (active provider, errors, links, pending deletes, **Check health**) | `mercury memory remember\|recall\|forget\|ns\|knowledge add\|knowledge search\|audit`; `mercury memory provider status`; `GET/POST /api/memory/*` |
| **Teams** (admin) | **Multi-agent orchestration**: **create** teams of role-specialised members with a strategy (coordinator / pipeline / debate), **run** a team against a task with an optional **budget ceiling**, **delete** teams, and review **recent run records** (status, cost, per-member trace) | `mercury team list\|create\|show\|delete\|run\|runs`; `GET/POST /api/teams/*` |
| **Users** (admin) | Add users, change roles, delete users — every action is audited                                                                                | `mercury user add \| role \| delete` |
| **Debug**         | Live run / event stream and diagnostics                                                                                                        | `mercury doctor`                   |
| **Reflections**   | View the agent's self‑reflections                                                                                                              | (UI only)                          |
| **Help**          | Built‑in help topics                                                                                                                           | `mercury help`                     |
| **Settings**      | One place for **theme**, **language**, **voice** toggles (read‑aloud / auto‑send) and **chat defaults** (model / pattern / personality). All controls read and write the same shared preference store as the scattered sidebar‑foot and chat controls — no duplicated state. An **Autonomy** card shows the autonomy mode and each tool's level, clean-call count and last incident; admins can change the mode, pin a tool to a level or reset its track record (applied immediately, audited). | `mercury config` (`locale`, `voice.*`, `llm.*`), `mercury autonomy` |
| **Account**       | Change your own account; **issue scoped API tokens**                                                                                           | `mercury token`                    |

---

## 5a. A note on dialogs, forms and feedback

The UI does not use the browser's native `prompt()` / `confirm()` pop‑ups
anywhere. Every rename, confirm and input flow runs through a single built‑in
**modal** that matches the app's theme:

- It is keyboard‑accessible and focus‑trapped — focus moves into the dialog on
  open and is restored when it closes, **Tab** stays inside it, and **Esc**,
  the backdrop, or **Cancel** all dismiss it.
- **Destructive deletes** use a danger‑styled confirm, and **high‑risk** ones
  (deleting a user, removing an MCP server) require typing the exact name before
  the danger button enables.
- **Running a tool** from the **Tools** panel shows a **form generated from that
  tool's parameter schema** — typed fields for string / number / boolean / enum
  values — instead of asking you to hand‑type raw JSON (a JSON textarea remains
  as a fallback for tools without a schema).
- **Toasts** come in success / error / info variants, and some actions offer an
  **Undo** — for example, deleting a session briefly holds the delete so you can
  take it back. **Delete all** in **Sessions** has no Undo: it asks first and says
  how many sessions will be deleted.

Throughout, panels show lightweight **loading skeletons** while they fetch and
purpose‑written **empty states** when there is nothing yet, and status badges in
**Runs** and **Scheduler** use distinct **running / queued / failed** colours so
you can triage at a glance.

### Accessibility

The UI ships a **skip‑to‑content** link, visible keyboard **focus rings**,
`role="navigation"` / `role="main"` landmarks, and `aria-label`s on icon‑only
buttons (translated, so they follow the language selector). Focus moves to the
panel heading on every route change, colours meet WCAG‑AA contrast in both
themes, and animations are suppressed when the OS requests
`prefers-reduced-motion`. A **density toggle** (comfortable / compact) tightens
table‑heavy admin panels and is remembered across sessions.

---

## 6. Issuing API tokens (Account panel)

API tokens are created in **Account**, not in Users.

1. Open the **Account** panel.
2. Under **New token**, give the token a name and tick the **scopes** you want
   (for example `chat`).
3. Generate it, then copy the value — it is shown once.

This is the UI equivalent of `mercury token`. Existing tokens are listed with
their scopes, creation and expiry times, and an active / revoked badge; the `×`
button revokes one.

You can also change your own password from the Account panel.

---

## 7. Auditing (admin)

Every privileged action you take in the UI — logins, token issue and revoke,
pairing approvals and rejections, and user add / role / delete — is written to
the audit log and attributed to you. Administrators can read it through the
`GET /api/audit` endpoint (filterable by actor, action, target and time window),
the same trail exposed by the `mercury audit list | verify` command.

---

## 8. Notes and limits

- The UI is a **dependency‑free**, no‑build single‑page app (vanilla ES modules)
  that talks to the REST API over HTTP and Server‑Sent Events — that is what
  powers streaming replies, the per‑reply Activity trace and the Debug event
  feed. Panel modules are lazy‑loaded via native dynamic `import()`, so there is
  no bundler or build step for the front end.
- The microphone feature needs browser mic access, which browsers grant only
  over HTTPS or on `localhost`.
- Everything done in the UI is subject to the same authentication, policy /
  permission checks and rate limiting the API enforces. If you expose the server
  beyond `localhost`, run it behind TLS and keep those protections in place.
