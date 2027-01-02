# HTTP API

<!-- Written by scripts/gen-reference.mjs from packages/server/src/routes and scripts/docs/http-api.txt. Change it there, not here. -->

All 231 addresses of the server. Everything the web interface does goes through them, so that you can do it from your own programs, too. How to connect another program step by step is in the [integration guide](../INTEGRATION_GUIDE.md#your-own-programs-over-http).

## Basics

Send and receive JSON (`content-type: application/json`). Sign in with a header `Authorization: Bearer <token>`. The token is an API token (`mercury token create <name> --scopes chat --user <user>`, or the panel Account in the web interface) or the answer of `POST /api/auth/login`. Only `GET /api/events` also takes it as `?token=`, because browsers cannot send headers there.

```bash
curl -s http://127.0.0.1:3000/api/chat \
  -H 'authorization: Bearer mrc_…' -H 'content-type: application/json' \
  -d '{"message":"What time is it in Tokyo?"}'
```

An error has a status of 400 or more and the body `{"error": "what happened", "code": "…", "help": "topic"}`. `code` and `help` are there when Mercury knows more; `mercury help <topic>` explains it. Errors inside the server only say `internal error; see server logs`. The answer 429 means that more than `server.rateLimit.max` requests came from one address in `server.rateLimit.windowMs`.

### Permissions

Each address names the permission it needs. People who sign in have all permissions of their role. An API token has only those of its scopes, and never more than its owner.

| Permission | Scope of the token | Who |
|---|---|---|
| `chat` | `chat` | everybody, within the policy of the user |
| `agent.run` | `agent` | everybody, within the policy of the user |
| `workflow.run` | `workflow` | everybody, within the policy of the user |
| `tool.use` | `tools` | everybody, within the policy of the user |
| `model.use` | `chat` | everybody, within the policy of the user |
| `memory.read` | `memory` | everybody, within the policy of the user |
| `memory.write` | `memory` | everybody, within the policy of the user |
| `teams.manage` | `admin` | administrators |
| `teams.run` | `workflow` | everybody, within the policy of the user |
| `skills.manage` | `skills` | everybody, within the policy of the user |
| `schedule.manage` | `schedule` | everybody, within the policy of the user |
| `tools.manage` | `admin` | administrators |
| `mcp.access` | `mcp` | everybody, within the policy of the user |
| `config.manage` | `admin` | administrators |
| `users.manage` | `admin` | administrators |
| `budgets.manage` | `admin` | administrators |
| `gateway.manage` | `admin` | administrators |
| `audit.read` | `admin` | administrators |
| `debug` | `agent` | everybody, within the policy of the user |

The scope `*` contains all scopes, and `agent` contains `chat`. "signed in" means that any valid token is enough.

## Contents

[Health and measurements](#health-and-measurements) · [Sign in and own account](#sign-in-and-own-account) · [Users](#users) · [Chat](#chat) · [Project folders](#project-folders) · [Conversations](#conversations) · [Files and speech](#files-and-speech) · [Approvals](#approvals) · [Webhooks and MCP](#webhooks-and-mcp) · [Updates](#updates) · [Telegram bot](#telegram-bot) · [Tools, MCP servers and plugins](#tools-mcp-servers-and-plugins) · [Skills](#skills) · [Memory and knowledge](#memory-and-knowledge) · [Teams](#teams) · [Workflows](#workflows) · [Schedules](#schedules) · [Chat platforms](#chat-platforms) · [Models and providers](#models-and-providers) · [Budgets and tasks](#budgets-and-tasks) · [Decisions](#decisions) · [Runs, events and debugging](#runs-events-and-debugging) · [Receipts, undo and autonomy](#receipts-undo-and-autonomy) · [Governance](#governance) · [Reliability](#reliability) · [Proactive work and companion](#proactive-work-and-companion) · [Learning, distilled skills and new tools](#learning-distilled-skills-and-new-tools) · [Evaluation](#evaluation) · [Bundles](#bundles) · [Help, languages and settings](#help-languages-and-settings) · [Web interface](#web-interface)

## Health and measurements

### `GET /health`

Permission: none, or as described

Is the server alive? Answer: `{ok, version, uptimeSec}`. Use it for load balancers and monitoring.

### `GET /metrics`

Permission: `audit.read`, administrators

Numbers for Prometheus as text. Allowed with `Authorization: Bearer <observability.metricsToken>`, for administrators, and without any token from the same computer when no proxy is in between. 404 when `observability.metrics` is off.

## Sign in and own account

### `GET /api/auth/status`

Permission: none, or as described

Before signing in: how many accounts exist and whether people may register. Answer: `{users, allowRegistration}`. With 0 users registration is always open, and the first account becomes administrator.

### `POST /api/auth/register`

Permission: none, or as described

Create an account. Body: `username`, `password` (at least 8 characters), `displayName`. Answer: `{token, user}`. 403 when `auth.allowRegistration` is off.

### `POST /api/auth/login`

Permission: none, or as described

Sign in. Body: `username`, `password`. Answer: `{token, user}`; the token is a JWT that is valid for `auth.tokenTtlHours`. After 10 wrong passwords within 15 minutes the account is locked for 15 minutes.

### `GET /api/auth/me`

Permission: signed in

Who am I? Answer: `{principal, user, identities}`. `identities` are the chat accounts linked to this user.

### `PATCH /api/auth/me`

Permission: signed in

Change the own account. Body: `displayName`, `locale`, or `password` together with `currentPassword`. A new password makes all earlier sign-ins invalid; the answer carries a new `token`. API tokens cannot change the password.

### `GET /api/tokens`

Permission: signed in

The own API tokens, without their values, and all scopes that exist.

### `POST /api/tokens`

Permission: signed in

Create an API token. Body: `name`, `scopes` (default `["chat"]`), `ttlDays`. The value is in this answer and never shown again. An API token cannot create another one.

### `DELETE /api/tokens/:id`

Permission: signed in

Withdraw an API token. Administrators may withdraw those of others.

## Users

### `GET /api/users`

Permission: `users.manage`, administrators

All accounts.

### `POST /api/users`

Permission: `users.manage`, administrators

Create an account. Body: `username`, `password`, `role` (`user` or `admin`).

### `PATCH /api/users/:id`

Permission: `users.manage`, administrators

Change an account. Body: `role`, `disabled`, `policy` (what this user may do, see the administrator guide).

### `DELETE /api/users/:id`

Permission: `users.manage`, administrators

Delete an account. You cannot delete your own.

## Chat

### `POST /api/chat`

Permission: `chat`

Send a message and get the answer. Body: `message` (required), `sessionId` (continue a conversation), `stream` (`true`: server-sent events), `model`, `pattern`, `personality`, `folder` (project folder, `null` takes it away), `codeMode` (`plan`, `ask`, `auto` or `null`), `attachments` (ids from `POST /api/attachments`). Slash commands work as a message, too. Without `stream` the answer is JSON: `{output, sessionId, command, run, data, queued}`. With `stream` the events are `delta` (`{text}`), then `done` (the same facts plus `usage`, `receipt`, `changes`) or `error`. Closing the connection does not stop the work. When the conversation is busy the message waits, and `queued` names its place.

### `POST /api/chat/attach`

Permission: `chat`

Connect again to an answer that is still being written. Body: `sessionId`. Server-sent events as above, starting with what was written so far; 204 when nothing is running.

### `GET /api/commands`

Permission: signed in

All slash commands with a description.

### `POST /api/runs/:id/stop`

Permission: `chat`

Stop a run. Users can stop their own, administrators all.

### `GET /api/agents`

Permission: `chat`

Conversations in which Mercury is working or has just finished.

### `POST /api/agents/:sessionId/:op`

Permission: `chat`

`op` is `pause` (no more output to the connected clients, the work goes on), `resume` (send what was held back) or `delete` (stop and remove).

### `GET /api/queue`

Permission: `chat`

Messages that wait because their conversation is busy. Query: `sessionId`.

### `POST /api/queue/:id/cancel`

Permission: `chat`

Take a waiting message out of the queue.

### `POST /api/runs/:id/feedback`

Permission: signed in

Thumbs up or down. Body: `positive` (true or false). A thumbs up can also make a skill out of the run.

## Project folders

### `GET /api/folders`

Permission: `chat`

The own project folders and the code mode a new conversation starts with (`tools.codeMode.default`).

### `POST /api/folders`

Permission: `chat`

Create a folder. Body: `name`, `url` (a Git repository to copy); one of them is required. Answers at once; `GET /api/folders` shows `state` until the copy is complete.

### `DELETE /api/folders/:name`

Permission: `chat`

Delete a folder with everything in it.

### `GET /api/sessions/:id/changes`

Permission: `memory.read`

What a conversation changed in its folder: files with added and removed lines, at most 200 of them. Query: `run` for the changes of one answer.

### `POST /api/sessions/:id/changes/undo`

Permission: `chat`

Take back the changes of one file. Body: `path`. 409 while Mercury is working in this conversation, or when the folder of the file was moved.

## Conversations

### `GET /api/sessions`

Permission: `memory.read`

The newest 200 conversations; administrators see those of all users. Answer: `{sessions, running, total, own}`. With `q` it searches the text of the own conversations instead.

### `GET /api/sessions/:id`

Permission: `memory.read`

One conversation with its messages, receipts and notes, and whether an answer is being written.

### `PATCH /api/sessions/:id`

Permission: `memory.write`

Change a conversation. Body: `title`, `folder`, `code` (code mode), `model`. `null` takes a value away. A code mode needs a folder.

### `DELETE /api/sessions/:id`

Permission: `memory.write`

Delete one conversation.

### `DELETE /api/sessions`

Permission: `memory.write`

Delete all own conversations, for administrators those of all users. Needs `?confirm=all`. Running answers are stopped, waiting messages cancelled.

## Files and speech

### `POST /api/attachments`

Permission: `chat`

Upload a file. The body is the file itself, its name is in the query (`?name=report.pdf`), its type in `Content-Type`. Answer: the attachment with its `id`. A copy goes to `uploads/` in the user's workspace. Limits: `attachments.maxBytes` and `server.maxBodyBytes`.

### `GET /api/attachments/:id`

Permission: signed in

Get a file back. Pictures, sound, video and PDF are shown, everything else is downloaded.

### `GET /api/workspace`

Permission: `chat`

The files in the own workspace (`uploads/`, `docs/`).

### `GET /api/voice/options`

Permission: `chat`

What this server can do with speech: services, models, voices, and the state of Mercury's own voice.

### `POST /api/voice/speak`

Permission: `chat`

Read a text aloud. Body: `text`, `voice`, `provider` (`local` for Mercury's own voice). Answer: a sound file.

### `POST /api/voice/transcribe`

Permission: `chat`

Write down a recording. The body is the sound file, `Content-Type` its type; `?provider=local` uses Mercury's own voice. Answer: `{text, attachment}`.

### `POST /api/voice/local`

Permission: `config.manage`, administrators

Download Mercury's own voice in the background. `GET /api/voice/options` shows the progress.

### `DELETE /api/voice/local`

Permission: `config.manage`, administrators

Remove Mercury's own voice from this computer.

## Approvals

### `GET /api/approvals`

Permission: signed in

Calls that wait for a yes or no; administrators see those of all users.

### `POST /api/approvals/:id`

Permission: signed in

Answer a call. Body: `approved` (true or false), `always` (allow this and the like for the rest of the conversation, code mode only).

## Webhooks and MCP

### `GET /webhooks/:name`

Permission: none, or as described

Entry point for a chat platform or service, `name` is the name of the adapter. Some services check the address with GET.

### `POST /webhooks/:name`

Permission: none, or as described

Entry point for messages from a chat platform or service. There is no sign-in; the adapter checks the signature or the secret of the service.

### `POST /mcp`

Permission: `mcp.access`

Mercury as MCP server (streamable HTTP, stateless). The path is `mcp.server.path`. Needs an API token with the scope `mcp` or a JWT.

### `GET /mcp`

Permission: none, or as described

Always answers 405: this MCP server only takes POST.

## Updates

### `GET /api/version/latest`

Permission: signed in

Is there a newer release? Answer: `{current, latest, upToDate, url}`. `?refresh=1` asks again instead of using the stored answer.

### `GET /api/update/status`

Permission: signed in

The same for the Settings panel, with the way this copy was installed and, for administrators, a warning when the Git origin is not the release repository.

### `GET /api/update/progress`

Permission: `config.manage`, administrators

How far the running or last update is.

### `POST /api/update`

Permission: `config.manage`, administrators

Install the newest release and restart. 409 when Mercury is up to date or an update is running, 503 when the newest version cannot be found out.

## Telegram bot

### `GET /api/gateway/telegram`

Permission: `gateway.manage`, administrators

State of the Telegram bot: name, whether a token is saved and where it comes from, whether the bot runs, open pairing codes and linked accounts. The token itself is never sent.

### `POST /api/gateway/telegram/test`

Permission: `gateway.manage`, administrators

Try a bot token without saving anything. Body: `token`; without it the saved one is tried.

### `POST /api/gateway/telegram`

Permission: `gateway.manage`, administrators

Save a bot token and switch the bot on, but only when Telegram accepts the token. Body: `token`, `removeWebhook`. When the bot still has a webhook elsewhere, the answer is `{ok: false, needs: "removeWebhook"}`; send the request again with `removeWebhook: true`.

### `DELETE /api/gateway/telegram`

Permission: `gateway.manage`, administrators

Stop the bot and forget its token. Linked accounts stay linked.

## Tools, MCP servers and plugins

### `GET /api/tools`

Permission: signed in

All tools with toolset, risk level, effect and state, and the toolsets with their switch. `unavailable` names the tools that are left out and the programs they need.

### `GET /api/tools/loading`

Permission: signed in

How tools are loaded: `loading`, `alwaysLoaded`, `core` (the tools of everyday work), tools and tokens with `all` and `onDemand`, and for the usual model `model`, whether it `suits` and whether it gets its tools on demand now (`active`). Administrators also get `often`, the tools used most in the last 30 days.

### `POST /api/tools/loading`

Permission: `tools.manage`, administrators

Change it. Body: `loading` (`all`, `auto`, `on-demand`), `alwaysLoaded` (names of tools and toolsets), one or both. Counts from the next message on and is saved.

### `POST /api/tools/state`

Permission: `tools.manage`, administrators

Set the permission light of a tool. Body: `tool`, `state` (`green` runs, `yellow` asks, `red` never runs).

### `POST /api/tools/toggle`

Permission: `tools.manage`, administrators

Switch a toolset or a single tool on or off. Body: `toolset` or `tool`, and `enabled`. The choice is saved.

### `POST /api/tools/:name/run`

Permission: `tool.use`

Run one tool directly. The body holds its arguments. The rules, permissions and limits of the tool apply as in a conversation.

### `GET /api/mcp`

Permission: signed in

MCP servers: state (`connected`, `connecting`, `enabled`), tools, `error`, and in `missing` the variables that are not set. Secret values are masked.

### `POST /api/mcp`

Permission: `tools.manage`, administrators

Connect a new MCP server. Body: `name`, `config` (the same fields as below `mcp.servers` in the configuration), `persist` (write it to the configuration file).

### `PUT /api/mcp/:name`

Permission: `tools.manage`, administrators

Change an MCP server, in the file it stands in (`config.yaml` or `mcp.json`). Body: `config`, `persist`. A value that is sent back masked keeps the stored secret.

### `DELETE /api/mcp/:name`

Permission: `tools.manage`, administrators

Remove an own MCP server. A server from the built-in list is only switched off.

### `GET /api/plugins`

Permission: `tools.manage`, administrators

Installed plugins with version, permissions, tools and errors.

### `DELETE /api/plugins/:name`

Permission: `tools.manage`, administrators

Remove a plugin.

### `GET /api/integrations`

Permission: signed in

The built-in list of MCP servers for other products: what each one offers, which variables it needs, which of them are missing, whether it is on, connected or still starting, and the `error`.

### `POST /api/integrations/:name/enable`

Permission: `tools.manage`, administrators

Switch an entry of that list on and connect. The answer waits at most five seconds: `connected`, `connecting`, `tools`, `error`, `missingEnv` and a `note` in words. Keys belong into `~/.mercury/.env`; with a missing one Mercury connects as soon as it is there.

### `POST /api/integrations/:name/disable`

Permission: `tools.manage`, administrators

Switch an entry of that list off.

## Skills

### `GET /api/skills`

Permission: signed in

All skills with description, source and tags.

### `GET /api/skills/:name`

Permission: signed in

One skill with its text and its files.

### `POST /api/skills`

Permission: `skills.manage`; `tools.manage`, administrators

Write a skill or install a pack. Body: `name`, `description`, `body`, `tags`; or `source` (folder, archive or Git address) to install a pack, which needs `tools.manage`.

### `PUT /api/skills/:name`

Permission: `skills.manage`

Change a skill. Only its author and administrators; built-in skills are read-only (403).

### `DELETE /api/skills/:name`

Permission: `skills.manage`

Delete a skill. Only its author and administrators; built-in skills are read-only (403).

## Memory and knowledge

### `GET /api/memory`

Permission: `memory.read`

What Mercury remembers: `MEMORY.md`, `USER.md` and stored facts. `?q=` searches.

### `GET /api/memory/provider`

Permission: `memory.read`

The external memory service in use, with a live check of the connection.

### `POST /api/memory`

Permission: `memory.write`

Remember a fact. Body: `content`, `kind`, `tags`.

### `DELETE /api/memory/:id`

Permission: `memory.write`

Forget a fact.

### `PUT /api/memory/curated/:which`

Permission: `memory.write`

Replace a memory file. `which` is `memory` (`MEMORY.md`) or `user` (`USER.md`). Body: `content`.

### `GET /api/memory/namespaces`

Permission: `memory.read`

Namespaces of the shared memory and who may read and write them.

### `GET /api/memory/audit`

Permission: `memory.read`

Who read or wrote which memory. Query: `namespace`, `action`, `decision`, `limit`, `offset`.

### `GET /api/memory/knowledge`

Permission: `memory.read`

Without `q`: the documents in the knowledge base. With `q`: passages that fit, `k` of them, optionally only from one `namespace`.

### `POST /api/memory/knowledge`

Permission: `memory.write`

Add a document to the knowledge base, in one of four ways: the raw file as body with `?ingest=file&name=…&title=…&uri=…&tags=…&ns=…`; JSON with `base64` and `filename`; JSON with `path` (only inside `memory.knowledge.ingestDir`); JSON with `title`, `uri`, `content`, `tags`, `namespace`. The size limit is `memory.knowledge.maxIngestBytes`.

## Teams

### `GET /api/teams`

Permission: `teams.manage`, administrators

Own and built-in teams.

### `POST /api/teams`

Permission: `teams.manage`, administrators

Create or change a team: name, pattern, members with role and model, limits.

### `GET /api/teams/runs`

Permission: `teams.run`

Runs of teams, `?team=` only those of one team.

### `GET /api/teams/runs/:id`

Permission: `teams.run`

One run of a team with the work of each member.

### `GET /api/teams/:id`

Permission: `teams.manage`, administrators

One team.

### `DELETE /api/teams/:id`

Permission: `teams.manage`, administrators

Delete a team.

### `POST /api/teams/:id/run`

Permission: `teams.run`

Give a team a task. Body: `task`, `approve` (agree to steps that would ask), `budget` (US dollars).

## Workflows

### `GET /api/workflows`

Permission: signed in

All workflows and templates; `source` says whether a workflow is `bundled`, `user` or `override` (an own version of a bundled one).

### `POST /api/workflows`

Permission: `workflow.run`

Save a workflow. Only administrators may replace an existing one.

### `PUT /api/workflows/:name`

Permission: `workflow.run`

Change a workflow. The name stays the same.

### `DELETE /api/workflows/:name`

Permission: `workflow.run`

Delete an own workflow. When there is a bundled one with this name, it is used again.

### `POST /api/workflows/:name/run`

Permission: `workflow.run`

Run a workflow. Body: `input`. Answer: server-sent events `event`, then `done` or `error`.

## Schedules

### `GET /api/schedules`

Permission: `schedule.manage`

Own schedules; administrators see all. `timezone` is the time zone of the scheduler, `schedules[].timezone` that of a task with its own.

### `POST /api/schedules`

Permission: `schedule.manage`

Create a schedule. Body: `when` (cron, `every 2h`, a date, or words such as `every weekday at 9`), `task`, `name`, `timezone` and the options of `mercury schedule add`. Names of the form `__name__` are reserved.

### `PATCH /api/schedules/:id`

Permission: `schedule.manage`

Change a schedule. An empty `timezone` takes its own time zone away.

### `DELETE /api/schedules/:id`

Permission: `schedule.manage`

Delete a schedule.

### `POST /api/schedules/:id/:action`

Permission: `schedule.manage`

`action` is `pause`, `resume` or `run`. `run` starts it now and answers at once.

### `GET /api/schedules/:id/history`

Permission: `schedule.manage`

Earlier runs with result and errors.

## Chat platforms

### `GET /api/gateway`

Permission: signed in

All adapters with state and errors, open pairing codes, linked accounts, messages that wait for review.

### `POST /api/gateway/pair/:code`

Permission: `gateway.manage`, administrators

Answer a pairing code. Body: `userId` (link to this account), `relink` (move an existing link), or `reject`.

### `POST /api/gateway/review/:id`

Permission: `gateway.manage`, administrators

Answer a message that waits for review. Body: `action` (`respond` or `dismiss`).

### `POST /api/gateway/adapters/:name/enable`

Permission: `gateway.manage`, administrators

Switch an adapter on, without a restart.

### `POST /api/gateway/adapters/:name/disable`

Permission: `gateway.manage`, administrators

Switch an adapter off, without a restart.

### `GET /api/adapters/settings`

Permission: `config.manage`, administrators

Settings of chat adapters and MCP servers for the forms of the web interface. Secret values are masked.

### `POST /api/adapters/settings`

Permission: `config.manage`, administrators

Save such settings. Body: `scope` (`gateway` or `mcp`), `name`, `settings`.

## Models and providers

### `GET /api/models`

Permission: signed in

Models that can be chosen, the model for code, and what each one can do.

### `PUT /api/models/code`

Permission: `chat`

Choose the own model for code mode. Body: `model`, `null` for the default.

### `POST /api/models/route`

Permission: signed in

Which model would the router choose? Body: `task`, `tools`. Nothing is sent to a model.

### `GET /api/llm/active`

Permission: signed in

The default model.

### `POST /api/llm/active`

Permission: `config.manage`, administrators

Change the default model. Body: `model`, `persist`. Without `persist` it lasts until the next restart.

### `GET /api/llm/models`

Permission: signed in

Configured models and providers, without keys; says only whether a key is there.

### `POST /api/llm/test`

Permission: `config.manage`, administrators

Send a small request to a model. Body: `model`. Answer 200 with `status` `ok`, `warning` or `error` and an explanation.

### `POST /api/llm/models`

Permission: `config.manage`, administrators

Add a model. Body: `provider`, `model`, `displayName`, `contextWindow`, `maxOutputTokens`, `params`, `tools`, `vision`; for a new provider also `type`, `baseUrl`, `apiKeyEnv` or `apiKey`.

### `PUT /api/llm/models/*`

Permission: `config.manage`, administrators

Change a model; the id may contain slashes. Same fields, and `clearApiKey`. When the id changes, all places that name the model follow.

### `DELETE /api/llm/models/*`

Permission: `config.manage`, administrators

Remove a model. 409 while something still uses it; the answer says what.

### `PUT /api/llm/providers/:id`

Permission: `config.manage`, administrators

Change a provider. Body: `type`, `baseUrl`, `apiKeyEnv`, `apiKey`, `clearApiKey`, `enabled`.

### `DELETE /api/llm/providers/:id`

Permission: `config.manage`, administrators

Remove a provider. 409 while models of it are in use.

## Budgets and tasks

### `GET /api/budgets`

Permission: signed in

Budget rules, use of the last 30 days, and hints where money goes.

### `POST /api/budgets`

Permission: `budgets.manage`, administrators

Add or change a budget rule.

### `DELETE /api/budgets/:id`

Permission: `budgets.manage`, administrators

Delete a budget rule.

### `GET /api/tasks`

Permission: signed in

Tasks of agents and subagents.

### `GET /api/tasks/:id`

Permission: signed in

One task with its steps.

## Decisions

### `GET /api/reflections`

Permission: signed in

What the agent wrote down when it looked back at its work.

### `GET /api/decisions`

Permission: signed in

Decisions of the policy (Jev or the built-in rules). `?purpose=` filters.

### `POST /api/decisions/try`

Permission: `config.manage`, administrators

Ask the policy for a decision without acting on it. Body: `state`, `questions`.

### `GET /api/decisions/status`

Permission: `config.manage`, administrators

Which policy decides, whether it is reachable, what it costs.

### `POST /api/decisions/check`

Permission: `config.manage`, administrators

Try it for real: one decision of Jev and one completion. This costs a little.

## Runs, events and debugging

### `GET /api/runs`

Permission: signed in

The last 100 runs.

### `GET /api/runs/:id/events`

Permission: signed in

All events of a run.

### `GET /api/runs/:id/trace`

Permission: signed in

A run as a tree of steps with duration, tokens and cost.

### `GET /api/traces`

Permission: signed in

The last traces, `?limit=`.

### `GET /api/runs/:id/timetravel`

Permission: signed in

Steps of a run that you can go back to. 404 when `replay.enabled` is off, as for the next two.

### `GET /api/runs/:id/state`

Permission: signed in

What the agent knew at a step: `?step=`.

### `POST /api/runs/:id/replay`

Permission: `chat`

Start a run again from a step. Body: `fromStep`, `edits` (changes to messages or results).

### `GET /api/events`

Permission: signed in

Everything that happens, live, as server-sent events. This is the only route that also takes the token as `?token=`, because browsers cannot set a header here.

### `GET /api/debug`

Permission: `debug`

Breakpoints and runs that are halted.

### `POST /api/debug/breakpoints`

Permission: `config.manage`, administrators

Set or clear breakpoints.

### `POST /api/debug/resume/:id`

Permission: `debug`

Let a halted run continue.

## Receipts, undo and autonomy

### `GET /api/receipts`

Permission: signed in

Receipts of work that was done. Query: `limit` (at most 500, default 50), `offset`. Administrators see those of all users.

### `GET /api/runs/:id/receipt`

Permission: signed in

Receipt of one run: what was done, what it cost, what can be undone.

### `GET /api/runs/:id/receipt/verify`

Permission: signed in

Check that a receipt was not changed afterwards.

### `POST /api/runs/:id/undo`

Permission: `chat`

Undo what a run did, as far as possible. Body: `force` (also when files were changed since).

### `GET /api/autonomy`

Permission: signed in

How much Mercury may do on its own: mode, levels, and the track record of each tool.

### `PUT /api/autonomy/mode`

Permission: `config.manage`, administrators

Set the mode. Body: `mode` (`off`, `track` or `enforce`).

### `PUT /api/autonomy/tools/:tool`

Permission: `config.manage`, administrators

Fix the level of a tool. Body: `level` (0 up to the highest level), or `reset: true` to forget level and track record.

## Governance

### `GET /api/audit`

Permission: `audit.read`, administrators

The audit log. Query: `actor`, `action`, `target`, `since`, `until`, `limit`, `offset`. The answer also says whether the chain of hashes is intact.

### `GET /api/grants`

Permission: `audit.read`, administrators

Permissions that were given for a limited time.

### `POST /api/grants`

Permission: `config.manage`, administrators

Give a permission for a limited time. Body: `capability`, `taskId`, `scope`, `ttlMs`, `maxUses`.

### `DELETE /api/grants/:id`

Permission: `config.manage`, administrators

Withdraw such a permission.

### `GET /api/policies`

Permission: `audit.read`, administrators

The policies in force.

### `POST /api/policies/test`

Permission: `audit.read`, administrators

What would the policies say about a call? Body: `tool`, `args`, `tainted`. Nothing is run.

### `GET /api/verifications`

Permission: `audit.read`, administrators

Results of checks, `?taskId=` only those of one task.

### `GET /api/verifications/:id`

Permission: `audit.read`, administrators

One result.

### `POST /api/verify`

Permission: signed in

Check a result. Body: `checks`, `taskId`, `runId`, `goal`, `output`, `result`, `threshold`. Users who are not administrators may only use checks of the kind `schema`.

### `GET /api/escalations`

Permission: `audit.read`, administrators

Cases that Mercury handed to a person. `?status=` filters.

### `POST /api/escalations/:id/resolve`

Permission: `config.manage`, administrators

Answer such a case.

## Reliability

### `GET /api/slo`

Permission: `audit.read`, administrators

Service level goals and how well they are met. `?days=` sets the period.

### `GET /api/chaos`

Permission: `audit.read`, administrators

State of the fault injection for tests.

### `POST /api/chaos`

Permission: `config.manage`, administrators

Set it. Body: `enabled`, `failureProbability`, `timeoutProbability`, `latencyMs`. Never on a server that people work with.

### `GET /api/recordings`

Permission: `audit.read`, administrators

Recorded runs.

### `POST /api/recordings`

Permission: `config.manage`, administrators

Record a run. Body: `runId`, `name`.

### `POST /api/recordings/:id/replay`

Permission: `config.manage`, administrators

Play a recording and compare the result.

### `DELETE /api/recordings/:id`

Permission: `config.manage`, administrators

Delete a recording.

## Proactive work and companion

### `GET /api/proactive`

Permission: `audit.read`, administrators

State of the proactive work: switches, proactive skills, last runs.

### `POST /api/proactive/toggle`

Permission: `config.manage`, administrators

Body: `enabled` (everything), `daemon` (background work), or `skill` with `skillEnabled`.

### `POST /api/proactive/daemon/run`

Permission: `config.manage`, administrators

Run the background work once, now.

### `POST /api/proactive/skills`

Permission: `skills.manage`

Write a proactive skill. Body: `name`, `description`, `body`, `tags`, `profileField`, `requiresPlatform`.

### `POST /api/proactive/derive`

Permission: `config.manage`, administrators

Let Mercury propose proactive skills from what it knows about you.

### `POST /api/proactive/events`

Permission: `config.manage`, administrators

Tell Mercury that something happened. Body: `source`, `kind`, `title`, `body`.

### `POST /api/proactive/digest/flush`

Permission: `config.manage`, administrators

Send the collected digest now.

### `POST /api/proactive/poll`

Permission: `config.manage`, administrators

Ask the connected sources now.

### `GET /api/profile`

Permission: `audit.read`, administrators

The structured user profile.

### `POST /api/profile/reflect`

Permission: `config.manage`, administrators

Update the profile from the last conversations.

### `GET /api/companion`

Permission: none, or as described

Suggestions for the companion panel. The older paths below `/api/duet` do the same.

### `POST /api/companion/:id/accept`

Permission: `audit.read`, administrators

Accept a suggestion.

### `POST /api/companion/:id/dismiss`

Permission: `audit.read`, administrators

Put a suggestion away.

### `POST /api/companion/:id/send`

Permission: none, or as described

Continue with a suggestion in a conversation.

## Learning, distilled skills and new tools

### `GET /api/learning`

Permission: `audit.read`, administrators

State of the learning from earlier runs.

### `GET /api/learning/stats`

Permission: `audit.read`, administrators

Which approach worked how often, `?bucket=` for one kind of task.

### `GET /api/learning/playbooks`

Permission: `audit.read`, administrators

Lessons that were written down, `?limit=`.

### `GET /api/learning/hint`

Permission: signed in

What Mercury would take from earlier runs for `?task=`.

### `POST /api/learning/toggle`

Permission: `config.manage`, administrators

Body: `enabled`.

### `GET /api/distilled-skills`

Permission: `audit.read`, administrators

Skills that were made from successful runs, `?status=` filters.

### `GET /api/distilled-skills/:id`

Permission: `audit.read`, administrators

One of them.

### `PATCH /api/distilled-skills/:id`

Permission: `config.manage`, administrators

Change `name` or `trigger`.

### `DELETE /api/distilled-skills/:id`

Permission: `config.manage`, administrators

Delete one.

### `POST /api/distilled-skills/:id/approve`

Permission: `config.manage`, administrators

Allow its use.

### `POST /api/distilled-skills/:id/retire`

Permission: `config.manage`, administrators

Take it out of use, keep it.

### `POST /api/distilled-skills/distill`

Permission: `config.manage`, administrators

Make a skill from a run. Body: `runId`.

### `GET /api/distilled-skills/match/preview`

Permission: `audit.read`, administrators

Which of them would be used for `?task=`?

### `POST /api/distilled-skills/toggle`

Permission: `config.manage`, administrators

Body: `enabled`.

### `POST /api/distilled-skills/config`

Permission: `config.manage`, administrators

Body: `autoApprove`, `matchMinSimilarity`.

### `GET /api/selfextend`

Permission: `audit.read`, administrators

Tools that Mercury wrote itself and gaps it noticed; `?state=` filters.

### `POST /api/selfextend/toggle`

Permission: `config.manage`, administrators

Body: `enabled`. The other routes of this group answer 409 while it is off.

### `POST /api/selfextend/config`

Permission: `config.manage`, administrators

Body: `autoApprove`, `allowFilesystem`, `allowNetwork`, `allowShell`, `missThreshold`, `reflect`, `autoBuild`, `allowedHosts`.

### `POST /api/selfextend/reflect`

Permission: `config.manage`, administrators

Look for gaps now. Body: `build` (also write the tools).

### `POST /api/selfextend/gaps/:id/build`

Permission: `config.manage`, administrators

Write a tool for a gap.

### `POST /api/selfextend/gaps/:id/dismiss`

Permission: `config.manage`, administrators

Drop a gap.

### `POST /api/selfextend/:id/approve`

Permission: `config.manage`, administrators

Allow the use of such a tool.

### `POST /api/selfextend/:id/deny`

Permission: `config.manage`, administrators

Refuse it.

### `PATCH /api/selfextend/:id`

Permission: `config.manage`, administrators

Change its `description`.

### `DELETE /api/selfextend/:id`

Permission: `config.manage`, administrators

Delete it.

## Evaluation

### `GET /api/evals`

Permission: `audit.read`, administrators

Test suites with their last results.

### `POST /api/evals/toggle`

Permission: `config.manage`, administrators

Body: `enabled`.

### `GET /api/evals/suites/:id`

Permission: `audit.read`, administrators

One suite with its cases and runs.

### `POST /api/evals/suites`

Permission: `config.manage`, administrators

Create a suite. Body: `name`, `agent`, `description`.

### `POST /api/evals/cases`

Permission: `config.manage`, administrators

Add a case. Body: `suiteId`, `name`, `input`, `expected`, `tags`.

### `DELETE /api/evals/cases/:id`

Permission: `config.manage`, administrators

Delete a case.

### `POST /api/evals/promote`

Permission: `config.manage`, administrators

Make a case from a real run. Body: `runId`, `suiteId` or `suiteName`, `name`, `expected`, `tags`.

### `POST /api/evals/suites/:id/run`

Permission: `config.manage`, administrators

Run a suite. Body: `label`. Every case costs a model call or more.

### `GET /api/evals/suites/:id/trend`

Permission: `audit.read`, administrators

Results over time.

### `POST /api/evals/suites/:id/tune`

Permission: `config.manage`, administrators

Try changes to the instructions of an agent against the suite. Body: `proposals`.

### `POST /api/evals/suites/:id/apply-tune`

Permission: `config.manage`, administrators

Use one of these changes.

### `GET /api/evals/tunes`

Permission: `audit.read`, administrators

Changes that were applied, `?suiteId=` filters.

### `POST /api/evals/tunes/:id/revert`

Permission: `config.manage`, administrators

Take one back.

## Bundles

### `GET /api/bundles`

Permission: `audit.read`, administrators

Installed bundles and the settings for them.

### `POST /api/bundles/config`

Permission: `config.manage`, administrators

Body: `enabled`, `requireSignature`, `autoApprovePolicy`, `autoApproveMcp`.

### `POST /api/bundles/export`

Permission: `config.manage`, administrators

Pack parts of this Mercury into a bundle. Body: `name`, `version`, `sections`, `description`, `author`.

### `POST /api/bundles/inspect`

Permission: `audit.read`, administrators

Show what a bundle holds, without installing it. The body is the bundle.

### `POST /api/bundles/install`

Permission: `config.manage`, administrators

Install a bundle. Body: `bundle`, `source`.

### `POST /api/bundles/:id/approve`

Permission: `config.manage`, administrators

Approve the parts of a bundle that wait for it. Body: `sections`, `bundle`.

## Help, languages and settings

### `GET /api/help`

Permission: none, or as described

Help topics. `?topic=` one topic, `?locale=` the language, `?q=` search.

### `GET /api/i18n`

Permission: none, or as described

Languages that exist.

### `GET /api/i18n/:locale`

Permission: none, or as described

All texts of the interface in one language.

### `GET /api/settings`

Permission: `config.manage`, administrators

The settings in force, without secrets.

### `POST /api/settings`

Permission: `config.manage`, administrators

Write a setting to the configuration file. Body: `key` (with dots), `value`. Most settings need a restart.

## Web interface

### `GET /*`

Permission: none, or as described

All other addresses: the files of the web interface. Unknown addresses below `/api` answer 404 as JSON.
