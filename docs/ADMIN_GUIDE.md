# Administration guide

For the person who runs Mercury Agent for others: on a server, in a team, or simply with care. It covers the server, settings, people and their rights, costs, data, monitoring and problems.

Installing and updating is in the [installation guide](INSTALL_GUIDE.md), connecting other programs in the [integration guide](INTEGRATION_GUIDE.md).

## Checklist for a new server

1. [Install](INSTALL_GUIDE.md) Mercury as a user of its own, not as `root`.
2. Start it, open it in the browser and register. The first account is the administrator.
3. Close the registration: `mercury config set auth.allowRegistration false`.
4. Put [HTTPS](#https-and-reverse-proxy) in front and let Mercury listen on `127.0.0.1` only.
5. Set `server.publicUrl` to the address people use, and the [time zone](#time-zone).
6. Set a [limit for costs](#costs-and-limits).
7. Leave the question for permission on `manual` ([permissions](#what-people-and-agents-may-do)) and keep Docker running, so that commands stay separated from the server.
8. Switch on a daily [backup](#data-backup-and-restore) and try once whether it can be restored.
9. Run `mercury doctor` and `mercury security audit`.

## Run Mercury on a server

### What it needs and what it can do

Mercury is one process with one SQLite file. That is enough for a person or a team and has consequences:

| Limit | Meaning |
|---|---|
| one process | never start two servers with the same data folder |
| `server.maxConcurrentAgents`, usually 8 | so many answers are worked on at the same time over the web; more wait in line |
| `server.rateLimit`, usually 300 requests in a minute | for each address; more get the code 429 |
| `server.maxBodyBytes`, 30 MB | largest request |
| `attachments.maxBytes`, 25 MB | largest file; must be smaller than the request |

### As a service on Linux

The packages for apt, dnf and zypper bring a service for your own user ([start with the computer](INSTALL_GUIDE.md#start-with-the-computer)). For a server that others use, take a service of the system. The file [`deploy/mercury.service`](../deploy/mercury.service) is a finished one with strict protection: it may write only to the data folder and the program folder. Change the user and the folders to yours, then:

```bash
sudo cp deploy/mercury.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mercury
journalctl -u mercury -f
```

**Updates from the web interface.** A protected service cannot restart itself. The two files `deploy/mercury-update.path` and `deploy/mercury-update.service` do it: Mercury leaves a file, systemd sees it, updates and restarts. Copy both next to the first one and run `sudo systemctl enable --now mercury-update.path`. The variable `MERCURY_SELF_UPDATE_MODE=pathunit` in the service file belongs to it.

Docker is described in the [installation guide](INSTALL_GUIDE.md#docker).

### HTTPS and reverse proxy

Mercury speaks plain HTTP. As soon as others can reach it, put a reverse proxy with a certificate in front: nginx, Caddy or Traefik.

```bash
mercury config set server.host 127.0.0.1
mercury config set server.publicUrl https://mercury.example.com
mercury config set server.trustProxy true
```

`server.trustProxy` lets Mercury believe the proxy which address a visitor has. Switch it on only behind a proxy of your own; otherwise anybody could pretend to be another address.

[`deploy/nginx.conf.example`](../deploy/nginx.conf.example) is a finished configuration for nginx. What a proxy must do:

| Rule | Why |
|---|---|
| allow requests of at least 30 MB | uploads |
| wait at least five minutes for data | answers arrive piece by piece, as server-sent events |
| not hold back answers. Mercury tells nginx with `X-Accel-Buffering: no`; for other proxies switch buffering off | otherwise the answer appears only at the end |
| pass on `Host`, `X-Forwarded-Proto` and `X-Forwarded-For` | addresses, limits |
| never keep answers of `/api` in a shared cache | they belong to one person |
| let `/webhooks/...` through | chat platforms call it |

The microphone in the browser works only over HTTPS or on `localhost`.

### Time zone

Schedules such as "every day at 8" need the right time zone:

```bash
mercury timezone set Europe/Berlin
```

It holds for every schedule without a [time zone of its own](help/scheduler.md).

## Configuration

### Where a setting comes from

Four places, the later one wins:

1. the value that is built in
2. the file `config.yaml`
3. variables of the environment, also those in the file `.env`
4. options of the command, such as `--port`

Mercury takes the first configuration file it finds: the one named with `--config`, the one in `MERCURY_CONFIG`, `mercury.yaml` in the current folder, `config.yaml` in the data folder. `mercury config path` says which one it is. An empty file is fine: only what you change must be in it.

`.env` is read from the current folder and from the data folder. What is already in the environment counts more than what is in the file.

Every setting can also be a variable: `MERCURY__server__port=8080` is `server.port`.

### Change a setting

```bash
mercury config get llm.defaultModel
mercury config set server.port 8080
mercury config set budgets.rules '[{"user":"*","period":"daily","maxTokens":500000}]'
```

Lists and groups are written as JSON. In the web interface administrators change the most common ones in **Settings**, **LLM**, **Models & budgets**, **Tools & MCP** and **Integrations**.

**When a change takes effect.** Changes in the panels of the web interface usually count at once. Changes with `mercury config set` or in the file need a restart of the server, with one exception: [MCP servers](INTEGRATION_GUIDE.md#any-other-server) in `config.yaml` and `mcp.json` are followed while Mercury runs. Tools, skills and other extensions have [their own rules](DEVELOPER_GUIDE.md#when-a-change-counts).

All settings with type, usual value and meaning are in the [configuration reference](reference/CONFIGURATION.md), all variables in the [environment reference](reference/ENVIRONMENT.md).

### Keys and passwords

Keys belong into `.env` in the data folder, never into `config.yaml`. The folder must be readable only by the user Mercury runs as.

A setting may point to a secret instead of holding it: `${SECRET:env:NAME}` takes a variable, `bitwarden` and `onepassword` instead of `env` ask these programs. More in the topic [secrets](help/secrets.md).

### Several configurations on one computer

A profile has its own data folder, settings and database. See [profile](help/profile.md).

## People and sign-in

### Accounts

| Role | May |
|---|---|
| `admin` | everything: settings, people, other people's runs, the audit log |
| `user` | work with Mercury. Conversations, memory, schedules and runs of others are invisible |

The first account is an administrator, all later ones are users.

```bash
mercury user list
mercury user add anna '<password>'            # --admin makes an administrator
mercury user passwd anna '<new password>'
mercury user role anna admin
mercury user delete anna
```

The same is in the panel **Users**. The last administrator cannot be deleted, disabled or made a user.

**Forgotten password.** `mercury user passwd` on the server sets a new one, also for the administrator.

**After ten wrong passwords** within 15 minutes an account is locked for 15 minutes. A sign-in lasts seven days (`auth.tokenTtlHours`). A new password, another role or disabling ends all sign-ins of this person at once.

### API tokens

Programs get a token instead of a password:

```bash
mercury token create ci --scopes chat --days 90     # shown once
mercury token list
mercury token revoke <id>
```

A token has the rights of its user, limited by its scopes: `chat`, `agent`, `workflow`, `memory`, `skills`, `tools`, `schedule`, `mcp`, `admin`, `read` and `*` for all. Give every program its own token with as few scopes as possible, so that you can withdraw one alone. A token lasts at most a year (`auth.apiTokenMaxTtlDays`). It cannot create other tokens or change a password.

### Chat accounts

People who write from Telegram, Slack or another platform are linked to an account with a pairing code: panel **Integrations** or `mercury gateway pair <code> --user <name>`. See the [integration guide](INTEGRATION_GUIDE.md#chat-platforms).

## What people and agents may do

There are four controls. They work together; the strictest one counts.

| Control | Answers the question | Where |
|---|---|---|
| Limits of a user or a personality | which tools, models and workflows may this person use at all? | [below](#limits-for-a-user-or-a-personality) |
| Traffic light of a tool | does this tool run, ask or stay blocked? | panel **Tools & MCP**, `mercury tools state <tool> green\|yellow\|red` |
| Way of asking | who answers when a tool asks? | `tools.approvals.mode` |
| Place of execution | where do commands run? | `mercury setup --execution isolated\|host` |

### The settings you should know

| Setting | Usual | Advice |
|---|---|---|
| `tools.approvals.mode` | `manual`: a person decides | leave it whenever Mercury reads web pages, mail or files of others. `smart` lets the decision engine pass harmless calls, `auto` allows everything, `deny` refuses everything |
| `tools.approvals.timeoutMs` | one minute | how long a question waits before it counts as no |
| `tools.approvals.unattended` | `gate` | what happens when nobody can answer, for example in a schedule: `gate` lets the decision engine pass harmless calls and refuses the others, `deny` refuses all, `wait` waits |
| `tools.hostAccess.nonAdmin` | `approve` | tools that reach the server itself, used by normal users: an administrator must say yes. `deny` forbids them |
| `tools.codeExecution.approval` | `ask` | the same question for every tool that runs code |
| `tools.terminal.backend`, `tools.executeCode.backend` | `auto` | commands run in a Docker container. Without Docker they are refused, never silently run on the server |
| `tools.jail.roots` | the working folder | folders in which file tools may work |
| `tools.web.allowPrivateNetworks` | `false` | web tools cannot reach your own network |

**Tools that run programs directly on the server** (`run_python`, `run_shell_script`, `run_application`) are off. Switch them on only if you need them: `mercury tools enable exec`.

The complete order in which Mercury decides about a call, with every exception, is in [what an agent may do](SECURITY.md#what-an-agent-may-do).

### Limits for a user or a personality

Each user can have a policy. Set it with `PATCH /api/users/:id` and the field `policy`. The same fields make a **permission profile** for a personality, as a file in the folder `permissions` of the data folder. The name of the file is the name of the personality:

```yaml
# ~/.mercury/permissions/researcher.yaml
allowedTools: [web_search, web_fetch, read_file]
deniedToolsets: [terminal]
maxToolRisk: moderate
```

| Field | Meaning | When both have it |
|---|---|---|
| `allowedTools`, `allowedModels`, `allowedWorkflows` | only these; `*` is a placeholder | only what both allow |
| `deniedTools`, `deniedToolsets`, `deniedModels` | not these | what one of them forbids |
| `maxToolRisk` | highest risk: `safe`, `moderate`, `dangerous` | the lower one |

A profile can only take rights away, never give any. Example: Alice may use `web_search`, `read_file` and `terminal`. The personality `researcher` allows `web_search`, `read_file` and `write_file`. As `researcher` Alice has `web_search` and `read_file`.

These limits do not hold for administrators. One file can also hold several profiles, each under its name. Look at them with `mercury perms list` and `mercury perms show researcher`. The folder can be moved with `permissions.dir`.

### Policies as rules

Rules in the configuration decide about single calls, whatever the traffic light says:

```yaml
security:
  policies:
    allowedEmailDomains: [example.com]        # mail to others needs a yes
    paymentApprovalThreshold: 100             # payments above need a yes
    rules:
      - id: no-production-database
        tool: mcp_postgres_*
        effect: deny
        whenTainted: true                     # only when the conversation contains foreign text
```

The first `allow` that fits ends the check; otherwise `deny` counts before `approve`. Try a rule before you rely on it in the panel **Governance**. There you also give and withdraw **grants**: permissions for one task that end by themselves.

### Earned trust

`autonomy.mode` set to `enforce` lets tools earn the right to run without a question by working without errors. Usually Mercury only keeps the record. See [autonomy](help/autonomy.md).

## Costs and limits

Without a limit a loop can cost money. Limits count tokens or US dollars, for a user, a model and a day or month, and are checked before every call of a model:

```bash
mercury budget add --user '*' --period daily --max-cost 5
mercury budget add --user alice --model 'openai/*' --period monthly --max-cost 50
mercury budget add --user system --period daily --max-cost 1    # Mercury's own work in the background
mercury budget list
mercury budget usage --user alice --days 7
mercury budget remove <id> --force
```

| Setting | Meaning |
|---|---|
| `budgets.adminBypass` | on: limits do not hold for administrators. Switch it off to include them |
| `budgets.rules` | limits in the configuration; `mercury budget list` shows them, but they can be changed only there |
| `budgets.perTask` | a limit for a single run, with `maxCost`, `maxTokens` and what happens then (`halt` or `escalate`) |

Days and months are counted in UTC. Costs are only as right as the prices of the models: check them in the panel **LLM**.

**Who costs what:** `mercury insights --by model --since 30d`, or by `day`, `agent` (user) and `session`. See [insights](help/insights.md).

**Spend less.** Mercury can take a cheap model for easy tasks and a strong one for hard ones: `router.enabled` and `router.economics`, explained in the [configuration reference](reference/CONFIGURATION.md). Fixed rules, such as another model for code, are in the topic [route](help/route.md). With many tools, `mercury tools loading auto` lets the model look up the rare ones instead of getting every description with every step: [how tools are loaded](help/tools.md#how-tools-are-loaded).

## Decision engine

Mercury has to answer small questions all the time: is this text a trick, is this call harmless, which model fits, was the answer good enough? A small model named Jev does this quickly and cheaply. It runs on OpenRouter and needs only a key for OpenRouter. Without it your normal language model answers.

| `decision.provider` | Who decides |
|---|---|
| `auto` (usual) | Jev when there is a key for OpenRouter, otherwise or on an error your language model |
| `jev` | only Jev. When Jev fails, nobody takes over |
| `llm` | only your language model |

```bash
mercury decisions status     # who decides, and what happened lately
mercury decisions check      # one real question to each
```

When nobody can say whether a foreign text is a trick, Mercury keeps it from the agent. If harmless pages are held back with the note "could not be checked", run `mercury decisions check`: the reason is almost always a key without credit. All details, thresholds and single switches: [decisions](help/decisions.md).

## Chat platforms

How to connect them is in the [integration guide](INTEGRATION_GUIDE.md#chat-platforms). As an administrator you look at three things in the panel **Integrations**: open pairing codes, messages that wait for a person when `gateway.triage` is on, and the reason when a platform refuses messages. In a terminal: `mercury gateway status` and `mercury gateway pending`.

## Data, backup and restore

### What is where

Everything is in the data folder, usually `~/.mercury`:

| File or folder | What it holds |
|---|---|
| `config.yaml` | settings |
| `mcp.json` | MCP servers, if you keep them in a file of their own |
| `.env` | keys |
| `secret.key` | signs the sign-ins. Without it everybody must sign in again |
| `audit.key` | signs the audit log and the receipts. Without it old entries cannot be checked |
| `mercury.db`, with `-wal` and `-shm` | accounts, conversations, facts, runs, usage |
| `users` | the notes `MEMORY.md` and `USER.md` of each person |
| `workspace` | working folders and project folders of each person |
| `attachments`, `screenshots` | uploaded and made files, pictures of web pages |
| `user-profile.json`, `calendar.json` | profile and calendar for the [proactive work](help/proactive.md) |
| `wiki` | pages of the [wiki](WIKI.md) |
| `skills`, `tools`, `workflows`, `personalities`, `permissions`, `plugins`, `addins` | what you added |
| `synth-tools` | tools Mercury proposed |
| `bundles` | exported bundles |
| `undo`, `checkpoints`, `folder-snapshots` | old versions of changed files. `undo` keeps them for 14 days (`autonomy.undoRetentionDays`) |
| `copies` | separate copies of a project folder for subagents |
| `voice`, `language-servers` | downloaded programs. `voice` is never part of a backup |
| `tmp`, `logs` | temporary files, log of the update from the web interface |

A folder appears when it is needed for the first time. All tables of the database are in the [data reference](reference/DATA.md).

### Back up

```bash
mercury backup --out /backup/mercury-$(date +%F).mbak
mercury backup --include-secrets --out /safe/mercury-full.mbak
mercury backup inspect /backup/mercury-2026-12-31.mbak
```

The server can keep running. Without `--include-secrets` the files `.env` and `audit.key` are left out, so keep these two somewhere safe as well. Put the command into `cron` or a systemd timer for a daily backup; Mercury does not make one by itself, except before `mercury import`.

### Restore

```bash
mercury import /backup/mercury-2026-12-31.mbak --force
```

`--force` replaces what is there and saves it first. Then restart Mercury. A damaged or changed file is refused. The format and all options: [backup](help/backup.md).

### How long data stays

Conversations, runs and events stay until somebody deletes them. In a busy installation the events are the largest part. Delete old conversations with `mercury sessions prune` ([sessions](help/sessions.md)) or in the panel **Sessions**. With `observability.recordEvents` off no events are kept, but then the panel **Runs** and the debugger show nothing.

## Watch it

| Question | Where |
|---|---|
| Is it alive? | `GET /health` answers `{ok, version, uptimeSec}`, without sign-in |
| Is anything missing? | `mercury doctor` |
| What was done? | `mercury logs`, panel **Runs** |
| Why did it do that? | panel **Runs**, open a run; `mercury replay <run>` |
| What happens right now? | panel **Observability** |
| What does it cost? | `mercury insights` |
| Who changed something? | `mercury audit list`, `GET /api/audit` |
| Did somebody change the audit log? | `mercury audit verify` |
| Are there known weaknesses in packages? | `mercury security audit` |
| Do the agents get better or worse? | `mercury reliability slo`, panels **Reliability** and **Evaluations** |

### Prometheus and OpenTelemetry

`GET /metrics` offers numbers for Prometheus. From the same computer it needs no sign-in, from elsewhere set a word of your own:

```bash
mercury config set observability.metricsToken '<token>'
mercury config set observability.otlpEndpoint http://localhost:4318    # traces for OpenTelemetry
```

### Audit log

It records sign-ins and failed ones, accounts and roles, changes of settings, tokens, pairing, decisions about permissions, promotions of tools and receipts. Entries cannot be changed or deleted, and each one carries the check sum of the one before.

```bash
mercury audit list --action auth.login_failed --since 2026-12-01
mercury audit list --action token               # everything that begins with token
```

### Stop a run and look inside

A run is stopped in the conversation, in the panel **Runs** or with `POST /api/runs/:id/stop`. In the panel **Observability** or with `/debug tool` Mercury waits before each tool until you continue. See [debugging](help/debugging.md).

## Regular work

| When | What |
|---|---|
| every day, automatically | backup |
| every week | `mercury doctor`, `mercury insights --by agent --since 7d`, failed sign-ins in the audit log |
| every month | [update](INSTALL_GUIDE.md#update), `mercury security audit`, remove tokens and accounts nobody needs, look at the size of the data folder |
| after every update | `mercury doctor` and one question to the agent |
| twice a year | restore a backup on another computer |

New skills that Mercury wrote itself, tools it proposed and parts of bundles wait for a yes. Look into the panels **Distilled Skills**, **Self-Extending Tools** and **Agent Bundles**.

## Other parts an administrator switches on

| Part | What it does | Setting | Described in |
|---|---|---|---|
| Schedules | tasks at fixed times | `scheduler.enabled`, on | [scheduler](help/scheduler.md) |
| Proactive work | reacts to events, writes on its own | `proactive.enabled`, off | [proactive](help/proactive.md) |
| Checking results | a run counts as finished only with evidence | `verification.autoVerify`, off | [security model](SECURITY.md#verification-and-escalation-human-in-the-loop-safety-net) |
| Learning from runs | hints, better choice of model | `learning.enabled`, on | [learning](help/learning.md) |
| New tools made by the agent | proposals that need a yes | `selfExtension.enabled`, off | [selfextend](help/selfextend.md) |
| Teams | several agents with roles | panel **Teams** | [teams](help/teams.md) |
| Bundles | carry skills and settings to another Mercury | panel **Agent Bundles** | [bundles](help/bundles.md) |
| Recording and comparing runs, artificial faults | tests before a change | `reliability` | [architecture](ARCHITECTURE.md) |

## Troubleshooting

Always begin with `mercury doctor`. Problems with installing, starting, keys and models are in the [installation guide](INSTALL_GUIDE.md#when-something-does-not-work).

| What you see | Likely reason | What to do |
|---|---|---|
| a run does not move | a tool waits for a yes | `/approvals`, then `/approve <id>`; or set the traffic light of the tool |
| a schedule or program never gets its tool | nobody is there to say yes | `tools.approvals.unattended`, or make the tool green |
| "Refused to run this shell command" | Docker is not running | start Docker, or `mercury setup --execution host` |
| a normal user reads "needs an admin's approval" | the tool reaches the server itself | approve it, or change `tools.hostAccess.nonAdmin` |
| the answer stops in the middle | limit of tokens, steps or costs | the text below the answer says which; raise it or write "continue" |
| "budget exceeded" | a limit is used up | `mercury budget list` |
| web pages are held back | the check for tricks failed or found something | `mercury decisions check` |
| answers appear only at the end | the proxy holds them back | [rules for the proxy](#https-and-reverse-proxy) |
| code 429 | too many requests from one address, or behind a proxy all from one | `server.trustProxy`, `server.rateLimit` |
| code 413 at an upload | the proxy or Mercury allows less | `client_max_body_size` in nginx, `server.maxBodyBytes`, `attachments.maxBytes` |
| Slack, Discord or WhatsApp cannot reach Mercury | address or signature | `server.publicUrl`, the last reason in **Integrations** |
| an MCP server does not connect | program missing, variable missing | `mercury mcp status` |
| the database is locked | a second Mercury with the same folder | end one of them |
| everybody was signed out | `secret.key` is new | restore it from the backup |
| `mercury audit verify` reports an error | `audit.key` is another one, or the database was changed | restore the key; otherwise treat it as an incident |
| the update fails | several | [updating Mercury](help/updates.md#troubleshooting) |

**Find the reason step by step.** Open the run in the panel **Runs** and read the first red entry: it carries the message of the tool or the model. Repeat the task with `/debug tool` to stop before each step. `logLevel` set to `debug` writes more into the log.

When you report an error, add the output of `mercury doctor`, the version (`mercury version`) and the red entry of the run. Security problems are reported [privately](../SECURITY.md).
