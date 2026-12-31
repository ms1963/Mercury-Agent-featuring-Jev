# ACP server (Agent Client Protocol)

Expose Mercury over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP) so external
*clients* — editors and IDEs such as Zed, VS Code, Neovim and Emacs — can open a session and drive the Mercury agent. ACP
**complements the MCP server**: where `mercury mcp serve` lets MCP clients call Mercury's tools,
`mercury acp serve` lets an ACP client prompt the Mercury agent and reach the same underlying tool
surface.

## Run the server — `mercury acp serve`

ACP speaks JSON-RPC 2.0 over a bidirectional stream. Mercury serves it over **stdio** as
newline-delimited JSON (one message per line): requests arrive on stdin, responses and
`session/update` notifications are written to stdout. The process runs until stdin closes.

- `mercury acp serve` — start the stdio server bound to the local admin user.
- `mercury acp serve --user <name>` — bind the session to a specific Mercury user.

This is the mode an ACP client launches as a subprocess. You normally configure your editor to run
`mercury acp serve` rather than invoking it by hand.

## Inspect the protocol surface

- `mercury acp` / `mercury acp info` — show the negotiated protocol version, advertised capabilities and
  the implemented method surface. Add `--json` for the structured form (including the reachable tool
  names).
- `mercury acp methods` — list the JSON-RPC methods this server handles (`--json` for structured output).

## Wire surface (JSON-RPC 2.0 over stdio)

| Method | Kind | Purpose |
|---|---|---|
| `initialize` | request (client→agent) | Negotiate the integer protocol version and exchange capabilities. No auth methods are advertised; the client's `fs` / `terminal` capabilities are captured. |
| `session/new` | request (client→agent) | Open a conversation session → `{ sessionId }`. Mercury works in the folder given as `cwd` (see `mercury help project-folders`). The answer also carries the modes Plan, Ask, Auto and Chat and the models you may use, as `configOptions`; the editor shows them as menus. |
| `session/set_config_option` | request (client→agent) | Change the mode or the model of a session (see `mercury help code-mode`). A new model counts from the next message on. |
| `session/set_mode` | request (client→agent) | Change the mode; for editors that do not know `configOptions`. |
| `session/load` | request (client→agent) | Open an earlier conversation again (`loadSession: true`). What was said and done is sent once more as `session/update`, then the answer carries the menus. Only conversations that began in an editor, and only your own. |
| `session/list` | request (client→agent) | List open and earlier conversations, with `cwd` only those of this folder. |
| `session/prompt` | request (client→agent) | Run one prompt turn; streams `session/update` notifications, then answers `{ stopReason }`. |
| `session/cancel` | notification (client→agent) | Abort the in-flight turn for a session (real abort). |
| `_mercury/tools/list` | request (client→agent) | List Mercury tool specs (vendor extension; ACP reserves the `_` prefix). |
| `_mercury/tools/call` | request (client→agent) | Invoke one Mercury tool by name (vendor extension). |

During a `session/prompt` turn the agent streams `session/update` notifications back to the client:
`agent_message_chunk` as the assistant text is produced (incremental), plus a `tool_call` (status
`in_progress`) and a `tool_call_update` (`completed` / `failed`) for each tool the agent runs. A call has a
readable title such as "Edit src/price.js", a kind, and the file it is about. A finished change of a file carries the file
before and after it (`diff`), so the editor shows it in its own view. The task list of Mercury arrives as `plan`, and the
commands you can type after `/` as `available_commands_update`: `/changes`, `/undo`, `/model`, `/compress` and others. When the
turn ends, the `session/prompt` response carries a `stopReason` (`end_turn`, `cancelled`, `error`).

### Agent→client requests (bidirectional)

The transport is bidirectional: when the client advertises the matching capability in `initialize`, the
agent also issues requests **to** the client during a turn.

| Method | Direction | Purpose |
|---|---|---|
| `session/request_permission` | agent→client | Surface a Mercury permission-engine ASK to the editor (options allow-once and reject-once, and allow-always where Mercury remembers it: all file changes, or commands that begin alike, for this session) and honor its reply (fail-closed on error). It names the tool call it belongs to. For a change of a file it carries the lines, for a command its text and why Mercury asks. |
| `fs/read_text_file` | agent→client | Read a file through the editor (so unsaved buffers are served) when the client advertises `fs.readTextFile`; otherwise Mercury reads from disk. |
| `fs/write_text_file` | agent→client | Write a file through the editor when the client advertises `fs.writeTextFile`; otherwise Mercury writes to disk. |

Request ids are always a string or integer (never `null`), and each message is handled individually (no
JSON-RPC batching).

### Configure your editor

The [editor guide](https://github.com/ms1963/Mercury-Agent-featuring-Jev/blob/main/docs/EDITOR_GUIDE.md) shows it step by step for Zed, VS Code, JetBrains IDEs, Neovim and Emacs. In every
editor the command is `mercury` and the arguments are `acp` and `serve`. This is the entry for Zed:

```jsonc
{
  "agent_servers": {
    "Mercury": { "type": "custom", "command": "mercury", "args": ["acp", "serve"] }
  }
}
```

Then open Zed's agent panel, press **+** and choose **Mercury**. Two menus below the message box show the mode (Plan, Ask, Auto or Chat) and the model; choose another one there at any time. Zed remembers
your choice for new threads.

The line `"type": "custom"` matters: without it Zed forgets the command as soon as you choose a mode or a model, and the next start fails with "not registered".

- Files and folders you drop into the message become part of it.
- Save your files before Mercury works on them. Some of its tools change files on the disk directly and do not see
  text you have not saved.

### Not supported (by design)

- `auth/login` / `auth/logout` / `authenticate` — the agent advertises an empty `authMethods` array, so
  these must not be called (they return a JSON-RPC *method not found* error). Authentication is bound at
  launch via `--user`.
- `terminal/*` client methods — not used; terminal work falls back to Mercury's own terminal tool.
- Image / audio prompt blocks degrade to text.

## Capabilities advertised in `initialize`

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": true,
    "promptCapabilities": { "image": false, "audio": false, "embeddedContext": true },
    "sessionCapabilities": { "list": {} }
  },
  "authMethods": [],
  "agentInfo": { "name": "mercury", "version": "<Mercury version>" }
}
```

## Architecture

The core logic lives in `packages/core/src/acp/acp.ts`, split into **pure** request parsing/dispatch
functions (unit-testable with an injected agent stub and an injected notification sink) and a thin stdio
transport (`serveAcpStdio`) that frames newline-delimited JSON and routes the bidirectional agent→client
request/response traffic. The runtime adapter `m.acpAgent(principal)` (`packages/runtime/src/backend.ts`)
binds a principal via closure — exactly as the MCP server's `serveStdio` binds a principal — and wires the
real agent to this server: it streams `agent_message_chunk` from the agent's deltas and `tool_call` /
`tool_call_update` from the event bus, routes the permission engine's ASK outcomes to
`session/request_permission`, and builds a client-mediated fs bridge when the client advertises `fs`
capabilities.

## Status / honesty

Every method handler, the JSON-RPC framing, capability negotiation, the bidirectional request/response
routing, the real `session/cancel` abort and the error paths are exercised offline and deterministically
by `tests/acp.test.ts` against injected stubs (55 tests). `tests/editor-connection.test.ts` covers reopening, diffs, the task list and commands. The runtime adapter's real streaming, permission
routing and fs-bridge selection are covered through its unit-tested pure helpers (`permissionDecision`,
`requestPermissionFromClient`, `clientFsBridge`). `tests/code-mode.test.ts` and `tests/model-choice.test.ts` run the
full adapter with a real Mercury instance and a stand-in model. In a real editor it was tried by hand in Zed 1.33.0 on
Linux: questions, refusals and Stop with a stand-in model, a repair with two real models, both menus, the comparison view, the task list, the commands, and a conversation
opened again after a restart of Zed.
VS Code 1.151 (extension ACP Client), Neovim 0.13 (CodeCompanion) and Emacs 29.3 (agent-shell) did a repair with a stand-in model on Linux. JetBrains
IDEs, macOS and Windows were not tried.
