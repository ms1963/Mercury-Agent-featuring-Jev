# Tools

Mercury ships 127 built-in tools in toolsets (files, shell, web, code, memory, skills, documents, exec,
scheduling, media, messaging, …). Each tool has a risk level: `safe`, `moderate` or
`dangerous`. Dangerous tools require approval unless policy allows them.

- `mercury tools list` / `mercury tools toolsets`
- `mercury tools enable|disable <tool-or-toolset>`
- Web UI → Tools & MCP

## Per-tool and per-category control

You can switch tools on or off at **two levels** — a whole category (toolset) *and* a single tool —
and the two are independent: a tool can be ON while its category is OFF, and OFF while its category
is ON.

**Config** (`tools` block):

- `tools.toolsets.<name>: true|false` — enable/disable a whole category.
- `tools.disabled: ["tool_name", ...]` — force a single tool OFF (even if its category is on).
- `tools.enabled: ["tool_name", ...]` — force a single tool ON (even if its category is off).

**Precedence** (highest wins): `disabled` > per-run `allowedToolsets` scope > `enabled` > category
default. An explicit per-tool setting always beats the category, and `disabled` always beats
`enabled`.

**CLI:**

- `mercury tools list` — grouped by category; each line shows `[x]`/`[ ]` for the effective state
  plus a `[tool-off]`/`[tool-on]` marker when a per-tool override is active. `--toolset <name>`
  filters to one category; `--json` prints machine-readable state.
- `mercury tools enable <tool>` / `mercury tools disable <tool>` — toggle a single tool (a tool name
  wins over a toolset of the same name).
- `mercury tools enable <toolset>` / `disable <toolset>` — toggle a whole category.

**Web UI → Tools:** each category is an expandable row with its own enable/disable button and an
"N/M on" count. Expand it to see every tool, each with its own enable/disable button and a
`tool-on`/`tool-off` badge showing any per-tool override.

## How tools are loaded

A model can use a tool only when it has the description of it. The descriptions go to the model with every step,
and they count as input tokens: about 16,000 for the built-in tools, 100,000 and more with a large MCP server.
`tools.loading` decides what is sent:

| Value | What the model gets |
|---|---|
| `all` (default) | every description |
| `auto` | the tools of everyday work, if that leaves out at least 5,000 tokens and the model can work with it. Otherwise every description |
| `on-demand` | the tools of everyday work, with every model |

The tools of everyday work are those for files, the terminal, the web, code, memory, the list of steps and questions
to you. Of all others the model sees only the names. When it needs one, it reads the description with `find_tools` and
runs the tool with `use_tool`. In the chat you see the step **Look for a tool** and then the tool itself.

**Nothing else changes.** Traffic light, limits, rules, receipt, trace and audit log see the real tool. A tool that is
switched off or forbidden cannot be found.

**Switch it:** Web UI → **Tools & MCP** → **How tools are loaded**. The card shows the tokens of each choice on your
installation, and the change counts from the next message on. In a terminal:

```
mercury tools loading                # what is set, and the tokens of each choice
mercury tools loading auto
mercury tools keep rss_read          # always load this tool, or a whole toolset such as git
mercury tools unkeep rss_read
```

A server that is already running takes a change from the terminal after a restart. The list of `keep` is
`tools.alwaysLoaded` in the configuration. Put the tools there that you use every day; the card suggests some.

**Which value?**

- Large MCP servers, or you pay for tokens: `auto`.
- A small model on your own computer: `all`. Small models do better with every tool in front of them. `auto` knows
  that and gives them all tools, as well as some larger models that often do not look for a tool.
- Few tools switched on: it makes no difference.

Looking up a tool is one more step of the model. An answer that needs a rare tool can take some seconds longer.

In [code mode](code-mode.md) the tools for programming are always loaded. Only tools from `tools.codeMode.extraTools`
are looked up.

## Connecting an MCP server with credentials (Web UI)

**Web UI → Tools & MCP → connect form.** Besides a server name, transport (`stdio` / `http` / `sse`)
and the command/URL, you can supply the credentials or extra info a server needs:

- **Environment variables** (when transport is `stdio`) or **Headers** (when transport is `http`/`sse`)
  — add as many **key/value rows** as you need with **+ Add**, and remove any with **×**. The section
  label switches automatically with the selected transport. Env rows populate `config.env` (e.g.
  `CALDAV_USERNAME` / `CALDAV_PASSWORD`, `API_TOKEN`); header rows populate `config.headers` (e.g.
  `Authorization` / `Bearer …`).
- **Masked values.** Each value field is hidden by default; use the per-row **show/hide** toggle to
  reveal it while typing.
- **Secret references.** Instead of pasting a plaintext secret you can enter a `${SECRET:key}`
  reference (optionally with a backend prefix). It is stored as-is and resolved — and masked in logs —
  by Mercury on the server when it connects, so the plaintext is never persisted in the config. The
  browser does not resolve or validate the reference.
- **Trust.** Choose `untrusted` (default) or `trusted` for the server; this sets `config.trust`.

These map to the same `McpServerConfig` fields the CLI/config use, so a server connected from the Web
UI behaves identically to one defined in `config`.

## Documents, local media and program execution

- **Documents** (`documents` toolset): `document_read` (read + analyse + outline a
  .docx/.md/.txt/.pdf/.html file in the workspace) and `document_write` (create/save a document to a
  path on disk; format chosen by the extension). `document_generate` /
  `spreadsheet_generate` return attachments instead of writing to disk.
- **Media** (`media` toolset): `open_image`, `open_audio`, `open_video` — show/play a **local** file
  from the workspace. They return a renderable ```media block the Web UI embeds, and also open the
  file with the OS default handler when a desktop is available (degrades gracefully when headless).
  For media on the web, use `show_image` / `play_audio` / `play_video` instead.
- **Execution** (`exec` toolset, **disabled by default**): `run_python`, `run_shell_script`
  (bash/sh/pwsh/powershell) and `run_application`. See the security note below before enabling.

## Execution tools security model

The `exec` toolset runs arbitrary programs on the host, so it is the most dangerous Mercury ships:

- It is **OFF by default** (`DEFAULT_OFF`). Turn it on explicitly: `tools.toolsets.exec = true`,
  `mercury tools enable exec`, or enable a single exec tool (`mercury tools enable run_python`).
- Every exec tool is `risk: dangerous`, `sensitive: true` and `hostAccess: true`. Consequences:
  non-admin calls are governed by `tools.hostAccess.nonAdmin` (default: admin approval; `deny` blocks
  them), every call **always** triggers the approval gate (fail-closed for unattended runs), and an
  untrusted-content-derived call is never silently auto-approved.
- Working directories are confined to the path jail; the spawned command's environment is scrubbed
  (no provider keys / secrets leak in); output is capped before it returns. Each run has a timeout
  (default 60s, max 600s).

**Polyglot tools**: any folder with a `tool.json` manifest in `<repo>/tools`, `~/.mercury/tools`
or `tools.polyglotDirs` becomes a tool. Arguments arrive as JSON on stdin; print plain text or
`{"content": "...", "isError": false}`. Scaffold one with `mercury new tool mytool --lang python`. A running
Mercury loads it within a few seconds. A tool that needs a program which is not installed is left out and named
below the list.

**Web read (`web_read`)**: fetches a web page and extracts its main text content (strips nav,
header, footer, forms). It is risk `moderate`, marked sensitive, and runs behind the existing
approval/policy engine and the SSRF guard — it refuses private/loopback addresses and anything
policy denies, exactly like other sensitive network tools. Its output is treated as untrusted.
By default it uses plain HTTP; pass `render=true` (or set `tools.web.render: true`) to render the
page in a headless browser first — useful for JavaScript-heavy pages — after which the same
extraction runs on the live DOM. When no browser backend is installed it falls back to HTTP.

**Skill composition (`skill_compose`)**: runs a skill together with other skills and tools as a
small composed plan, with results cached (TTL) and a recursion guard. Depth and step budgets come
from `composition` in config (`maxDepth`, `maxSteps`, `cache`). A composed step that cycles back
to a skill already on the stack is rejected, so compositions cannot loop forever.

## Traffic light: GREEN is binding

In **Tools & MCP**, an admin marks each tool GREEN, YELLOW or RED:

- **GREEN** runs with no prompt and no smart gate, even after the turn has seen untrusted content (web
  results, MCP output). The Jev injection classifier screens untrusted tool output instead, and output
  that could not be checked is withheld (`security.injection.toolOutput`, see `/help decisions`). A call that would otherwise have been gated is audited as
  `tool.green.override`.
- **YELLOW** asks a human for every call.
- **RED** is always blocked.

Hard denials still win over GREEN: grants, policy deny, permission-mode deny,
`tools.hostAccess.nonAdmin: deny`, `tools.codeExecution.approval: deny` and admin deny rules.

A policy-as-code rule with `effect: approve` also applies to GREEN tools: the one call
the rule matches (for example a payment above the cap, or mail to an external domain) asks for
sign-off; every other call of that tool still runs without a prompt. With nobody there to answer,
`tools.approvals.unattended` decides (`deny` refuses, `gate` lets the smart gate decide).

Each tool also has an autonomy level (0 to 3). In the default mode `track` the level
is only recorded. In mode `enforce` level 0 asks before every call, GREEN included, and levels 2
and 3 let a YELLOW tool run without asking (level 2 still asks for a dangerous call). RED stays
blocked at every level. For a GREEN tool only level 0 changes anything. See `/help autonomy`.

## Editing and deleting

- MCP servers: **Edit** (JSON config; masked credentials are kept) and **×** delete.
  `mercury mcp edit <server> --set url=...,trust=trusted` and `mercury mcp remove <server>`. A saved
  custom server is removed from config; a curated preset is disabled instead.
- Plugins (admin): the *Plugins* card lists installed plugins. Delete uninstalls a plugin live and
  unregisters its tools (`DELETE /api/plugins/:name`).
- Synthesized tools: see `/help selfextend`. Built-in tools cannot be deleted; disable them or mark
  them RED.
