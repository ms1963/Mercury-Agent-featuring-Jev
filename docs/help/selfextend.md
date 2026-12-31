# Self-extending tools (dynamic tool synthesis)

Mercury looks at your current and past requests, recognises which tools it lacked, and can **build them
itself**. This is a **high-risk** feature: Mercury is writing and running
code it authored itself. For that reason it is **DISABLED BY DEFAULT** and every step of the pipeline
is gated.

> While `selfExtension.enabled = false` (the default), the whole subsystem is a hard no-op: no gaps
> are tracked, no drafts are authored, nothing is registered, and the CLI/Web/API surfaces reply with
> a localized "disabled" message. The master switch is the kill-switch.

## The pipeline (every step gated)

1. **Recognising a gap.** Mercury examines each finished run and, every `lookBackHours` hours, past runs (the
   first time up to 90 days back, two minutes after the server has started). It looks for signs of a missing tool:
   you asked for one, the answer says that something was not possible, programs were written for one use, a tool
   was called four times or more, calls kept failing, or the result was rated poorly. A model then reads the
   request and the calls and says what was missing. Text from web pages, mails or files is never shown to it.
   Some gaps need a setting instead of a tool, such as a key for the web search; they are listed with an advice.
   A tool you ask for is built at once. A gap that Mercury noticed itself is built after `missThreshold` runs
   (default **3**), at most `maxBuildsPerDay` a day.
2. **Authoring (LLM).** An injected LLM runner is asked to author a draft: a tool name, description,
   input schema, an implementation (Python or Node), a **generated unit test**, and a
   **least-privilege capability manifest** declaring exactly what the tool needs (filesystem /
   network / specific hosts / shell).
3. **Validation (before registration).** The draft must pass, in order:
   - **Manifest policy (deny-by-default):** every capability the draft requests must be explicitly
     granted in config. A draft that asks for an undeclared or disallowed capability is **rejected** —
     Mercury never widens its own privileges.
   - **Compile check:** the implementation must compile (`python3 -m py_compile` / `node --check`),
     run out-of-process with a scrubbed environment and a timeout.
   - **Generated unit test:** the test authored alongside the tool must pass, again out-of-process.

   If a check fails, the author gets the error and tries again, up to `maxRepairs` times. A draft that still
   fails never becomes a registered tool.
4. **Approval gating.** A validated draft is stored as **PENDING**. It cannot run until a human
   approves it (`selfextend approve <id>`), unless `selfExtension.autoApprove = true` is explicitly
   configured. Denial (`selfextend deny <id>`) marks it permanently unrunnable and removes any
   persisted folder.
5. **Sandboxed execution.** Approved tools persist as **polyglot tool folders** (`tool.json` +
   `main.py` / `main.mjs`) under `<dataDir>/synth-tools/` and run **out-of-process** behind the
   existing sandbox boundary — never `eval`'d in the main runtime. The environment is scrubbed of
   secrets, and output/time are capped. With the Docker backend the network is blocked unless the manifest
   declared it. The host backend cannot block it; there the hosts are only checked in the draft.
6. **Provenance & audit.** Every author / validate / approve / deny / run is recorded in the audit
   log, and each tool folder keeps a `.synth.json` with its provenance (capability, prompt digest,
   manifest, validation result, approver).
7. **Persistence.** Approved tools reload automatically on the next launch, so the capability survives
   across sessions.

## Usage

The shortest way is to ask in the chat: "Build a tool that converts CSV files to JSON". Mercury builds and tests
it with its tool `extend_yourself` and uses it in the same answer if it is approved. On the command line:

```
mercury selfextend status [--json]
mercury selfextend enable | disable
mercury selfextend list [pending|approved|denied] [--json]
mercury selfextend gaps [--json]
mercury selfextend reflect [--no-build] [--json]
mercury selfextend build <gap-id> [--json]
mercury selfextend dismiss <gap-id>
mercury selfextend hosts [add|remove <host...>]
mercury selfextend synthesize <capability...> [--json]
mercury selfextend approve <id>
mercury selfextend deny <id>
```

- `status` — show whether the feature is enabled and the current policy + counts. `--json` for raw.
- `enable` / `disable` — toggle `selfExtension.enabled` in the config file (the master kill-switch).
- `list [state]` — list synthesized tools, optionally filtered by `pending` / `approved` / `denied`.
- `gaps` — what was missing, in how many cases, the state and the advice.
- `reflect` — look through past requests now. With `--no-build`, gaps are only listed.
- `build <gap-id>` — build the tool for a gap now.
- `dismiss <gap-id>` — this gap is not wanted; Mercury does not build it.
- `hosts` — show or change the hosts that self-built tools may reach.
- `synthesize <capability...>` — author + validate a tool for a capability now (creates a PENDING
  record). Fails loudly if the feature is disabled.
- `approve <id>` — approve a validated tool for its first run (persists + hot-registers it).
- `deny <id>` — deny a tool (it can never run) and remove any persisted folder.

## Configuration

Under `selfExtension:` in the config file:

| Key | Default | Meaning |
|-----|---------|---------|
| `enabled` | `false` | Master kill-switch. Everything is a no-op while false. |
| `missThreshold` | `3` | How many runs must have missed a tool before Mercury builds it unasked. |
| `autoApprove` | `false` | If true, validated tools are approved automatically (NOT recommended). |
| `reflect` | `true` | Look for missing tools after each run and in past runs. |
| `autoBuild` | `true` | Build recognised missing tools unasked. With `false`, gaps are only listed. |
| `maxBuildsPerDay` | `3` | Upper limit of unasked builds in 24 hours. |
| `maxRepairs` | `2` | How often a failed draft goes back to the author (0 to 5). |
| `lookBackHours` | `24` | Interval at which past requests are examined. `0`: only with `reflect`. |
| `allowFilesystem` | `false` | Allow drafts to declare filesystem access. |
| `allowNetwork` | `false` | Allow drafts to declare network access. |
| `allowedHosts` | `[]` | Exact hosts or `*.suffix` wildcards a networked draft may reach. |
| `allowShell` | `false` | Allow drafts to declare shell access (strongly discouraged). |
| `runtimes` | `['python','node']` | Which runtimes a draft may target. |
| `timeoutMs` | `15000` | Per-execution wall-clock limit (compile, test, and run). |
| `maxOutputChars` | `20000` | Output cap per execution. |
| `dir` | *(dataDir/synth-tools)* | Where approved tool folders persist. |

You can also toggle the feature from the Web UI (**Self-Extend** panel, admin only) and via the API
(`GET /api/selfextend`, `POST /api/selfextend/toggle|config|reflect`,
`POST /api/selfextend/gaps/:id/build|dismiss`, `POST /api/selfextend/:id/approve|deny`).

## Why was no tool built?

`mercury selfextend gaps` shows it. A gap in the state `blocked` names the right it needs: a host, file access or
commands. Allow a host with `mercury selfextend hosts add api.example.com`, or set `allowFilesystem` or
`allowShell`, then run `build`. A gap in the state `draft` has a finished tool that waits for your approval. Unasked
builds come only from the runs of an administrator. A tool with file or command access that was derived from
runs which read outside content waits for approval, even with `autoApprove`.

## Safety / threat model

See the dedicated threat-model section in `docs/USER_GUIDE.md` and `docs/CHANGELOG_DETAILS.md` (§2b). In short, the
mitigations are: **disabled by default (kill-switch)**, **deny-by-default capability manifest**,
**no ambient secrets** passed to generated code, **mandatory approval before first run**, a
**validation + generated-test gate before registration**, **out-of-process sandboxed execution**
(never `eval`), **resource/time/output limits**, a **full audit trail with provenance**, and
**refusal of over-privileged drafts**.

### Honest status

The test suite uses a scripted model and real local compile and test runners. In addition, four different requests
from real use were repeated with real models: three asked for a tool and all three got one that worked, in 36 to
101 seconds. The fourth was a question and was answered as one. A generated test only proves what it checks, so look
at a tool before you approve it. Execution inside the Docker sandbox is not verified in CI.

## Editing and deleting synthesized tools

Admins can change a synthesized tool's description (`PATCH /api/selfextend/:id`, Web UI **Edit**,
`mercury selfextend edit <id> --description d`). They can also delete it: the record, its folder and
the live registration are removed (`DELETE /api/selfextend/:id`, `mercury selfextend delete <id>`).
Both actions are audited (`synth.edited`, `synth.deleted`).
