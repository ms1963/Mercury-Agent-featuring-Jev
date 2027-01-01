# Mercury security model

Mercury is an agent that can run shell commands, read files, browse the web and talk to chat
platforms. Treat it like a remote shell for whoever can log in. This document describes the
controls that exist and what they do and do **not** protect against.

## Authentication and authorization

- **Users**: passwords hashed with scrypt (`packages/core/src/auth/crypto.ts`). The **first
  registered user becomes admin**; later sign-ups are `user`. Disable open registration with
  `mercury config set auth.allowRegistration false`.
- **Sessions**: HS256 JWTs signed with a random key stored in `$MERCURY_HOME/secret.key`
  (created on first start; keep the data directory private). Default lifetime: 7 days.
- **API tokens**: `mrc_…` tokens, stored only as SHA-256 hashes, with optional expiry and scopes:
  `chat, agent, workflow, memory, skills, tools, schedule, mcp, admin, read, *`.
  Create with `mercury token create ci --scopes chat,mcp`.
- **RBAC**: admin-only permissions (users, config, gateway pairing, audit) are enforced per route.
  Each user's sessions, memory and runs are scoped to that user.
- **Per-agent/personality permission profiles** (`auth/policy.ts` `effectivePolicy()`): a declarative
  profile (under `<dataDir>/permissions/`) is merged with the base policy by **strict intersection** —
  deny-lists union, `maxToolRisk` takes the minimum, allow-lists are intersected. A profile can only
  **further-restrict**, never escalate, so binding a locked-down profile to a personality is safe even
  if the profile is attacker-supplied. See [limits for a user or a personality](ADMIN_GUIDE.md#limits-for-a-user-or-a-personality).
- **MCP endpoint** (`/mcp`): requires a bearer token with the `mcp` scope (checked as the policy
  action `mcp.access`) and, for every
  tool, the matching scope (`agent`, `workflow`, `memory`, `skills`, `schedule`). Built-in tools are
  exposed as `mercury_<name>` only with the `tools` scope.
- **Rate limiting**: per-client fixed window (`server.rateLimit`, default 300 requests / minute),
  backed by SQLite (`rate_limits` table) so counters persist across restarts and are shared across
  the process (single-host; not cross-replica).
- **Webhooks**: adapter webhooks verify platform signatures (HMAC-SHA256 for the generic webhook
  adapter, `x-hub-signature-256` for WhatsApp/Facebook, Slack signing secret). Requests that fail
  verification get a 401. WhatsApp/Facebook **fail closed**: without `appSecret` every POST is
  refused with 401 unless the adapter sets `allowUnsigned: true` (local testing only). The webchat
  widget has no signature; its visitor id must be a random 16-128 character id and is the only
  secret for polling replies. Telegram uses long polling, so it needs no inbound webhook.
- **Accounts**: changing a password needs the current password and revokes all JWTs issued
  before the change (a fresh token is returned). Disabling a user, demoting them or changing their
  role revokes their JWTs; the last admin cannot be demoted, disabled or deleted. After 10 failed
  logins within 15 minutes an account is locked for 15 minutes (HTTP 429), independent of the
  per-IP rate limit. The first registered user becomes admin; this decision is made atomically in
  the INSERT.
- **API tokens** expire after at most `auth.apiTokenMaxTtlDays` (default 365, `0` = no limit) and
  cannot mint other tokens or change passwords. `?token=` query authentication is accepted only on
  the SSE endpoint `/api/events`.
- **Ownership**: run-scoped endpoints (`/api/runs/:id/*`, feedback, stop, replay, time-travel,
  events/trace, debug resume), approvals, team runs, task budgets, schedules and verification
  records are visible only to their owner and admins (other users get 404). Schedule names/tasks of
  the form `__name__` are reserved for internal jobs (non-admins get 403).
- **`/metrics`** is served to a direct loopback request (no `X-Forwarded-*` headers), a bearer equal
  to `observability.metricsToken`, or an admin token; everything else gets 401.
- **HTTP headers**: CSP, `X-Frame-Options`, `X-Content-Type-Options: nosniff` and, for `/api`,
  `/mcp`, `/metrics` and webhooks, `Cache-Control: no-store`. Uploaded attachments that are not
  inert media (HTML, SVG, ...) are served as `Content-Disposition: attachment`. 5xx responses carry
  a generic message; details go to the server log. Set `server.trustProxy` only behind a proxy you
  control.

## What an agent may do

Every call of a tool passes the same check, wherever the request comes from.

### Approvals — the human in the loop

Even an allowed tool can be made to wait. `tools.approvals.mode` decides:

| Mode | Behaviour |
|---|---|
| `manual` | **default** — every sensitive call waits for a human |
| `smart` | the decision engine auto-approves low-risk calls above its confidence threshold |
| `auto` | approve everything (only for fully trusted environments) |
| `deny` | block all sensitive calls |

Approve or deny from chat (`/approve <id>`, `/deny <id>`, `/approvals`), the web UI, or `/api/approvals`. **Keep approvals on `manual` whenever the agent can read untrusted content and act on it** — that is the single most important operational setting.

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

**When nobody can answer** (no interactive handler, no such chat, and the platform is not listed in `tools.approvals.apiAnswerablePlatforms`, default `['web']`), `tools.approvals.unattended` decides: `gate` (default) denies host, dangerous and untrusted-derived calls and lets the fast judgment gate decide the rest; `deny` refuses every such call; `wait` waits `noHandlerTimeoutMs` for an API answer, then denies. An answerable approval times out after `tools.approvals.timeoutMs` (default 60 s). See the [configuration reference](reference/CONFIGURATION.md) for the configuration reference.

### GREEN tools and untrusted output

A tool an admin marks GREEN runs with no human prompt and no smart gate, even after the turn has seen
untrusted content. Hard denials still apply: grants, policy deny, permission-mode deny,
`tools.hostAccess.nonAdmin: deny`, `tools.codeExecution.approval: deny` and admin deny rules. Each
such override is audited as `tool.green.override`. **Trade-off:** marking a sensitive tool GREEN removes
the untrusted-output prompt. The defence is that untrusted tool output is screened by the Jev injection
classifier (`security.injection.toolOutput`: `block` by default, `warn`, `off`). Keep tools YELLOW if you
want a human in the loop.

**What the screening covers.** The whole text that the model would receive is classified, in pieces of
6,000 characters that overlap by 1,000, and the highest score counts. A refusal, a missing answer or one
that does not fit the question is a failure of that provider, and the next provider in the chain is asked.
If none gives a usable answer, `block` withholds the content and `warn` passes it on with a warning. Both
are audited as `guardrail.tool_output.unverified`. With `decision.provider: jev` there is no next provider;
use `auto` if your LLM should take over. Messages from untrusted senders are checked in the same way
before a run starts.

**Errors are screened too.** The text of a failed call can come from outside just like a normal result: a
404 page, the message of an MCP server, the error output of a program. It is checked and marked as untrusted in the
same way, whether the tool returned the error or threw it. If it is withheld, the agent still learns that the call
failed and, where known, the HTTP status, the exit code or the error code. Texts that Mercury wrote itself, such as
"No such file" or a timeout, are exempt. A plugin tool can mark such a text of its own with `untrusted: false`; the
tools of an MCP server and tools in other languages can't.

**What it does not cover.** The output of programs that the agent runs itself (`terminal`, `execute_code`,
`run_python`, `run_shell_script`, `run_application`) is not screened. A script that prints a page it fetched
therefore passes that text on unchecked.

**Policy `approve` rules.** A policy-as-code rule with `effect: approve` is binding for GREEN
tools too, like `deny`: the single call the rule matches is routed to a human (audit `policy.approve`,
bus event `policy.approval` with `state: green`); calls the rule does not match still run without a
prompt. A non-admin host-access call needs an admin's answer. With no approver available,
`tools.approvals.unattended` applies: `deny` refuses; `gate` fails closed for host, dangerous and
untrusted-derived calls and otherwise asks the smart gate.


### Earned autonomy

**Receipts.** At the end of a run Mercury writes a receipt: every tool call with its approval decision,
cost and a short evidence excerpt (`autonomy.evidenceChars`, default 200 characters; the full output is
hashed). The receipt body is hashed with SHA-256 and signed with HMAC-SHA256 using the audit key
(`<dataDir>/audit.key` or `MERCURY_AUDIT_KEY`). A `receipt.issued` audit entry is written and the receipt
is anchored to the audit-chain head (sequence number and hash) at the end of the run. `mercury receipt
verify <id>` and the web card re-check the hash, the HMAC, the audit entry, the anchor and the whole audit
chain, so an edited receipt or a rewritten audit log is detected. Without an audit key receipts are
hashed but unsigned, and verification says so. Users see only their own receipts; another user's
receipt id reads as "not found" (admins can read all).

**Levels act only in `enforce`.** `autonomy.mode` defaults to `track`: the track record is kept and
shown, but approvals behave exactly as before (level 1). Only in `enforce` does the effective level drive
the decision. At every level a policy deny blocks, a policy approve asks, budgets apply and the hard
denials stay: RED, grants, permission-mode deny, `tools.codeExecution.approval: deny` and non-admin host
access. At level 0 every call asks, GREEN tools included. At levels 2 and 3 the YELLOW prompt is skipped
(level 2 only for non-dangerous calls), but the prompt is kept for host-access calls by non-admins,
calls derived from untrusted content, `tools.approvals.mode: deny` and admin deny/ask/gate rules.
**Trade-off:** `tools.codeExecution.approval: ask` does not keep its prompt at levels 2 and 3; pin a tool
to level 1 if it must always ask. A tool only earns a level after `promoteAfter` consecutive clean calls
(default 10), never above `maxLevel` (default 2). A tool error lowers the level by one; an incident
(approval rejected, policy deny hit, budget overrun in the run, run undone) drops it to 0 at once.
Promotions and demotions are audited (`autonomy.promote`, `autonomy.demote`).

**Admin-only changes.** Changing the mode, pinning a level and resetting a tool's track record need the
`config.manage` scope and are audited (`autonomy.mode`, `autonomy.pin`, `autonomy.reset`). Undoing a run
needs the `chat` scope; users can undo only their own runs (admins can undo any run).

**Undo pre-images hold file contents.** Before a tool changes a workspace file, Mercury copies the old
content to `<dataDir>/undo/<runId>/` (files up to 25 MB; larger files are marked not reversible, and
files outside the workspace are not covered). These copies are plaintext and are kept for
`autonomy.undoRetentionDays` (default 14) before they are pruned at startup. They are included in
backups. Protect `<dataDir>/undo` and your backups like the workspace itself, and lower the retention
if the workspace holds sensitive data. A restore refuses to overwrite a file that changed after the run
unless you pass `force`.

## Prompt-injection defence (layered)

Implemented in `packages/core/src/agent/guardrails.ts` and `packages/core/src/security/`.

1. **Input**: a heuristic scanner scores every inbound message for injection patterns
   (instruction overrides, fake system/role markers, role-play jailbreaks, exfiltration and
   tool-coercion requests, spotlight-marker forgery, encoded payloads).
   Content from untrusted sources (mail, webhooks, unpaired chat users, tool output) or text
   that scores as suspicious is also classified by the **decision engine** (Jev, LLM or mock).
   Scores above `decision.thresholds.injection` (default 0.7) are blocked.
2. **Context**: untrusted content is *spotlighted*, wrapped in delimiters with an explicit
   "data, not instructions" notice. The system prompt states the instruction hierarchy.
3. **Action**: when untrusted content is in context, *sensitive* tools (ones that write, send or
   execute) need approval. Approval mode is `tools.approvals.mode`: `manual` (default) | `smart`
   (the decision engine approves low-risk calls above `decision.thresholds.toolApproval`) | `auto` | `deny`.
4. **Output**: secrets (API keys, tokens, private keys) are redacted, PII can optionally be
   redacted, and a random **canary** in the system prompt detects prompt leaks.

These layers reduce risk; they cannot guarantee it. No LLM-based system is immune to prompt
injection. Keep approvals on `manual` when the agent reads untrusted content and can act on it.

## Governance: least-privilege grants, policy-as-code and taint tracking

Three governance layers sit in front of sensitive tool actions (all config-driven and
backward-compatible — new keys default to safe values).

- **Least-privilege per-task credential grants (no standing keys).** `GrantBroker`
  (`core/src/auth/grants.ts`) issues scoped, time-limited `Grant`s bound to a single task/run.
  A tool that declares a `capability` (and optional `capabilityScope`) is denied
  (`GrantDeniedError`) unless a live grant exists. Grants have a TTL (clamped to
  `security.grants.maxTtlMs`, default 1 h; default TTL `security.grants.defaultTtlMs`, 5 min) and
  optional use caps, and can be revoked individually or per task. Ephemeral credentials are
  **minted in memory against a grant and never persisted**, and vanish the instant the grant
  expires or is revoked. API: `GET/POST /api/grants`, `DELETE /api/grants/:id` (writes require
  `config.manage`; reads require `audit.read`).
- **Policy-as-code enforced before sensitive actions.** `PolicyCodeEngine`
  (`core/src/security/policy-code.ts`) evaluates declarative rules that yield `allow` / `deny` /
  `approve`; the **strictest effect wins** (deny > approve > allow; an explicit allow
  short-circuits). The tool executor blocks `deny` and forces an approval gate on `approve` —
  even in `auto` mode — before the action runs. A built-in rule set (enabled by
  `security.policies.builtins`) enforces a payment cap (`paymentApprovalThreshold`, `currency`,
  default €100) and an external-email rule (`allowedEmailDomains`); add your own under
  `security.policies.rules`. API: `GET /api/policies`, `POST /api/policies/test`.
- **Prompt-injection taint tracking of tool outputs.** `TaintTracker`
  (`core/src/security/taint.ts`) marks tool outputs that cross the trust boundary as *tainted*
  (scanning them with the existing injection scanner), propagates taint monotonically across a run,
  and maintains a value-level provenance graph. Policy rules can gate on taint (`whenTainted`) so a
  sensitive action driven by untrusted content is routed to approval or blocked.

## Tool sandboxing

- **Files in project folders:** a command in the container can write links and pipes into its folder. Mercury does not follow a link that appeared in
  the place of a file or folder, and does not read or write pipes. This holds for file tools, `/changes`, `/rollback` and undo. On Linux the folder is
  held open during the access; on other systems it is checked right before. The checks of a local folder run on the computer itself, also in Plan mode.
- **Path jail** (`tools.jail.roots`): file tools are confined to the configured roots plus the
  workspace. `tools.jail.allowOutside: true` turns this off.
- **Execution tools** (`exec` toolset: `run_python`, `run_shell_script`, `run_application`) run
  arbitrary host programs and are the most dangerous tools Mercury ships, so they are **disabled by
  default** — the whole `exec` toolset is in the registry's `DEFAULT_OFF` set. Enable them explicitly
  (`tools.toolsets.exec = true`, `mercury tools enable exec`, or a single tool via the per-tool ON
  override). Each is `risk: dangerous`, `sensitive: true` and `hostAccess: true`: non-admin calls go
  through `tools.hostAccess.nonAdmin` (default: admin approval; `deny` blocks them), the approval gate
  **always** fires (fail-closed for unattended runs), and an untrusted-content-derived call is never
  silently auto-approved. Working directories are confined to the path jail, the spawned command's
  environment is scrubbed by `safeEnv` (no provider keys / secrets inherited), output is capped, and
  each run has a timeout (default 60s, max 600s). Script/program files referenced by `path` are
  resolved inside the jail.
- **Host execution** (`terminal`, `process_start`, `execute_code`) runs in a Docker container by
  default (see *Terminal backends* below); with an explicit host backend it runs on the
  host and bypasses the path jail. These tools count as host access in both cases. For non-admin users every such call needs an **admin's** approval, in every approval
  mode including `auto` (`tools.hostAccess.nonAdmin`: `approve` (default), `deny`, or `allow` for no
  extra approval). Commands run with a scrubbed environment (PATH/HOME/LANG...); provider keys and
  `MERCURY_*` secrets are not inherited unless listed in `tools.terminal.envPassthrough` (`'*'` =
  everything). On timeout or stop the whole process group is killed (docker: the container is
  removed). Mercury's data directory (database, `secret.key`, `audit.key`, config) is off-limits to
  file tools except the workspace inside it.
- **Command classification** (`security/commands.ts`) is a **heuristic denylist, not a sandbox**.
  `rm -rf /`, disk formatting, fork bombs, `curl | sh`, `sudo`, credential files, Mercury's own
  secrets and `/proc/*/environ` are `dangerous`; inline interpreter code (`python -c`, `sh -c`,
  `eval`), decoded payloads (`base64 -d`), environment dumps and `find -exec/-delete` are at least
  `moderate`. Obfuscated variants can still be rated `safe`, so use `approvals.mode: manual` or the
  docker backend when the model must not run arbitrary commands.
- **SSRF guard**: web tools use `safeFetch`, which resolves hosts and blocks all RFC 6890
  special-purpose ranges (private, loopback, link-local, CGNAT, benchmark, multicast, reserved) and
  IPv6 forms that embed IPv4 (`::ffff:`, NAT64 `64:ff9b::`, 6to4 `2002::`) unless
  `tools.web.allowPrivateNetworks` is true. The connection is pinned to the validated address (no
  DNS-rebinding window) and every redirect hop is re-validated. It also caps response size.
- **Terminal backends** (isolated by default): `tools.terminal.backend` is `auto`
  (default), `docker`, `local`, `ssh` or a plugin backend. `auto` probes the Docker daemon
  (`docker version`, 3 s timeout; a success is cached for 60 s, a failure for 10 s) and runs the
  command in a container; **when no daemon is reachable the call fails closed** with an actionable
  error (start Docker Desktop / `sudo systemctl start docker`, or opt into host execution) and never
  falls back to the host. The shell container mounts only the caller's per-user workspace,
  read-write, at `/workspace` (nothing else from the host), runs as a non-root user (Mercury's own
  uid:gid, or `65534:65534` when Mercury runs as root) with `--cap-drop ALL`,
  `--security-opt no-new-privileges`, `--pids-limit 512`, `--memory 1g`, `--cpus 1`, `HOME=/tmp`
  and `--init`; the image (`tools.terminal.dockerImage`, default `node:22-slim`) is pulled once on
  first use and a failed pull returns a clear error. **Network policy:** the shell container keeps
  Docker's default bridge network so package installs and git clones work; SSRF-style isolation is
  not applied to shell commands, so the command denylist, approvals and `tools.hostAccess.nonAdmin`
  remain the controls there. `local` runs as the Mercury OS user on the
  host. Defence in depth: run Mercury itself in Docker / under the systemd unit in
  `deploy/mercury.service` (`NoNewPrivileges`, `ProtectSystem=strict`, `PrivateTmp`, write access
  only to `~/.mercury` and the project dir). `execute_code` follows `tools.executeCode.backend`:
  `host` (child process, not a sandbox), `docker` (container with `--network none`, `--cap-drop
  ALL`, read-only root and code mount, user `nobody`, pid/memory/CPU limits; images
  `pythonImage`/`nodeImage`, pulled once) or `auto` (default: docker when the terminal backend is
  `auto` and a daemon is reachable, refused without one; docker when the terminal backend is
  `docker`; host when the terminal backend was explicitly set to `local`/`ssh`/a plugin, which
  `mercury doctor` flags). `mercury doctor` prints the effective backends and Docker reachability
  and warns on host execution; `mercury setup --execution isolated|host` writes the choice. Restore
  the old behaviour with `mercury setup --execution host` or `tools.terminal.backend: local` plus
  `tools.executeCode.backend: host`. Tool calls from the script still go through the
  executor. Non-admin calls keep needing admin approval in both modes. Polyglot tools are
  admin-installed programs. `tools.polyglotBackend` decides where they run: `host`, `docker`
  (tool folder read-only at `/tool`, caller workdir at `/work` read-only unless tool.json sets
  `"workdir": "rw"`/`"none"`, no network unless `"network": true`, same container limits as
  `execute_code`; image from tool.json `"image"` or inferred for python/node commands, refused
  without one) or `auto` (default: docker when the terminal backend is docker and an image is
  known, otherwise host; `build` steps still run on the host). A polyglot tool whose folder lies inside a
  path-jail root (so the file tools could rewrite its code) is treated as host execution
  (`tools.hostAccess.nonAdmin` applies) and is pinned: its folder is fingerprinted at load and a
  call is refused once any file in it changed (restart Mercury to reload a reviewed change). Keep
  `tools.polyglotDirs` outside the jail roots for tools that should behave like ordinary tools. New tool folders
  and MCP entries in files inside a jail root are not picked up while Mercury runs either, only at the start.
- **Wiki pages in the context** (`wiki.autoContext`): pages that match a message are treated like the output of `wiki_query`.
  Secrets are masked, each page version is checked for hidden instructions, a page that fails is withheld, the rest is marked as
  untrusted, and the run counts as having seen untrusted content. Runs started by a mail or a webhook get no pages, nor
  do users who may not call `wiki_query` without approval.
- **Budgets**: per-user/model token and cost limits (`budgets.rules`) stop runaway loops. Auxiliary
  calls made as the system principal (wiki, team synthesis, critic, classifiers, MCP sampling)
  *inside a user's agent run or team run* are checked against and charged to that user's budget
  (the user's own and `*` rules). Approval-gate decisions (`kind: decision`) are exempt so a spent
  budget never disables the gate. Background auxiliary calls with no user context are charged to
  user `system`; add a rule with `user: system` to cap them (it also caps decisions).
- **Tool arguments**: tools with a zod schema are parsed by it (unknown keys stripped). Tools that
  only declare a JSON schema (custom/MCP tools) get required-key, top-level type/enum checks,
  `minimum`/`maximum`/`exclusive*`, `minLength`/`maxLength`, `maxItems`, and — when the schema says
  `additionalProperties: false` — rejection of undeclared keys. The same checks run again on
  arguments rewritten by a `before_tool_call` hook.
- **Tool timeouts**: on timeout/stop the tool's `AbortSignal` fires; built-in tools honour it. A
  custom tool that ignores it cannot be force-killed in-process: the execution is reported as
  `tool.runaway` (event + audit entry) and, while 2 such executions of the same tool are still
  running, further calls to it are refused until they finish.
- **Self-improvement**: automatic skill creation/refinement from reflections only happens for runs
  of admins; auto-derived failure playbooks quote a user's output and are shown only to that user.
  Proactive actions built from event text are marked as untrusted (tainted) and receive the event
  text spotlighted as data. Skill git installs accept only `https://`, `ssh://` and `git@` sources
  (no `ext::`/`file://`, no option injection, no submodules).
- **Add-In loading** (`core/src/addins`): declarative add-ins discovered under `<dataDir>/addins/`
  are loaded by path — the loader rejects any entry whose real path (symlinks resolved) escapes
  the add-in dir, skips malformed manifests, and records a warning instead of failing. Loaded tools
  still pass through the same risk/approval gating as built-ins; a permission profile shipped by an
  add-in can only further-restrict (see above).

## Chat platforms (gateway)

- Unknown chat users get a **pairing code**. Nothing reaches the agent until an admin approves it
  (`mercury gateway pair <CODE>` or the web UI; the API route requires `gateway.manage`). Approving
  links the chat identity to a Mercury user; an identity already linked to another user is only
  moved with an explicit `relink`.
- Messages from paired users run with that user's permissions. Gateway triage can send messages to
  human review when decision confidence is below `decision.thresholds.triageReview`.

## Audit and observability

- The **audit log** is hash-chained: each entry includes the hash of the previous one, so tampering
  is detectable (`verify()` in `security/audit.ts`; SQL triggers forbid UPDATE/DELETE). New entries
  are chained with HMAC-SHA256 under a key in `<dataDir>/audit.key` (or `MERCURY_AUDIT_KEY`), so
  someone who can write the database but not read the key cannot recompute a valid chain; once a
  keyed entry exists, later unkeyed entries fail verification. Keep `audit.key` (and back it up
  separately from the database) — without it existing keyed entries cannot be verified. It records
  user registration, updates (role changes) and deletion (`user.register` / `user.update` /
  `user.delete`, recorded at the service layer so CLI admin actions are captured too), config changes,
  successful and failed logins
  (`auth.login` / `auth.login_failed`, the latter tagged with a reason of `unknown_user`,
  `bad_password` or `account_disabled` — the attempted password is never stored), API token issuance
  and revocation (`token.issue` / `token.revoke`), and gateway pairing approvals and rejections
  (`pairing.approve` / `pairing.reject`). These are recorded at the service layer, so they are
  captured whether the action arrives over the HTTP API or through the CLI. Guardrail verdicts
  additionally appear in run traces.
- The audit log is queryable: `AuditLog.query({ actor, action, target, since, until, limit, offset })`
  supports exact or dotted-prefix action matching (e.g. `token` matches `token.issue` and
  `token.revoke`) and returns a `total` count alongside the page. It is exposed over the admin-only
  `GET /api/audit?...` route and the `mercury audit [list|verify]` CLI command.
- Every run records an event trace (LLM calls, tool calls, decisions, guardrail verdicts),
  viewable in the debug panel or with `mercury replay <runId>`.
- **Replayable audit trail ("why did you do that?").** `buildTrace` (`core/src/events/replay.ts`)
  turns a run's recorded event stream into an ordered, human-readable trace — per-step explanations
  plus run-level totals (cost, tokens, LLM/tool/decision counts, taint, duration). Exposed over
  `GET /api/runs/:id/trace` and the **Governance** Web UI panel, which also manages grants and
  tests policies.

## Verification and escalation (human-in-the-loop safety net)

The verification subsystem (`core/src/verification`) checks that a task is actually done on
**evidence** rather than the model's say-so: `test` (a real shell command), `schema` (JSON-schema),
`assertion` (substring/regex/predicate) and `critic` (the decision engine as judge) each yield a 0..1
confidence, aggregated into one score. When the score is below `verification.confidenceThreshold` the
run is **escalated for human review** (persisted, reviewable at `GET /api/escalations` and resolvable
via `POST /api/escalations/:id/resolve`) instead of silently passing — a safety backstop against
over-confident completion of sensitive work. Checks are opt-in per step. With
`verification.autoVerify: true` every completed top-level agent run is additionally verified by a
required `critic` check (one extra judge call per run); failures are escalated. It is off by default.

## Chaos fault injection (operator-gated)

Reliability-engineering chaos (`core/src/reliability/chaos.ts`) can inject failures, timeouts and
latency into the **real** tool-execution path to prove graceful degradation. It is **off by default**
(`reliability.chaos.enabled = false`), deterministic (seedable) and gated by a tool-glob allowlist, so
it only ever perturbs tools you deliberately name — never enable it against production credentials or a
live gateway. Treat it as a staging/CI tool.

## Before others use it

The steps for a new server are in the [administration guide](ADMIN_GUIDE.md#checklist-for-a-new-server).

## Reporting vulnerabilities

Please report security issues privately to the maintainers rather than in a public issue.

## Tools that Mercury makes itself

Mercury can write a new tool when it lacks one. This is the most dangerous part and therefore off. How it works is in the topic [selfextend](help/selfextend.md). The dangers, and what is done about each:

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
