# Integration guide

How to connect Mercury Agent with other programs and services: language models, chat platforms, mail, calendars, home automation, tool servers, code hosting, editors, memory services, speech, and programs you write yourself.

Mercury must be [installed](INSTALL_GUIDE.md) first. Most connections on this page are set up by an administrator.

## Find your integration

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/integrations-dark.svg">
  <img alt="Editors, your own programs and programs that speak MCP use Mercury. Mercury uses language models, MCP servers, calendars, speech and web search. Chat platforms, email, Home Assistant, GitHub and CI, webhooks and memory services work in both directions." src="diagrams/integrations.svg" width="960">
</picture>

| I want to connect | Go to | Direction |
|---|---|---|
| a language model | [Language models](#language-models) | Mercury asks it |
| Telegram, Discord, Slack, WhatsApp and other chats | [Chat platforms](#chat-platforms) | both |
| a mailbox | [Email](#email) | both |
| Google Calendar, a CalDAV calendar | [Calendars](#calendars) | Mercury reads and writes |
| Home Assistant | [Home Assistant](#home-assistant) | both |
| Notion, Confluence, Obsidian, PostgreSQL, Redis, a browser | [MCP servers](#mcp-servers) | Mercury uses their tools |
| Claude Desktop or another program that speaks MCP | [Mercury as an MCP server](#mercury-as-an-mcp-server) | it uses Mercury's tools |
| GitHub, a CI job | [Code hosting and CI](#code-hosting-and-ci) | both |
| Zed, VS Code, a JetBrains IDE, Neovim, Emacs | [Editors](#editors) | the editor uses Mercury |
| any system that can send a web request | [Webhooks](#webhooks) | both |
| your own program | [Your own programs over HTTP](#your-own-programs-over-http) | it uses Mercury |
| Mem0, Hindsight, Supermemory | [Memory services](#memory-services) | both |
| speech recognition and voices | [Speech](#speech) | Mercury uses them |
| a search engine, a running browser | [Web search and browser](#web-search-and-browser) | Mercury uses them |
| a program for which nothing exists yet | [When nothing fits](#when-nothing-fits) | |

What was tried with the real service, and what only with tests, is listed [at the end](#what-was-tried-with-the-real-service).

## Rules for every integration

**Keys and passwords** go into the file `.env` in the data folder (`~/.mercury/.env`), one `NAME=value` in each line. Mercury reads this file when it starts, so restart it after a change. A key never belongs into `config.yaml`. To keep keys in Bitwarden or 1Password instead, see [secrets](help/secrets.md).

**Settings** go into `config.yaml` in the data folder. You can edit the file, use `mercury config set <name> <value>`, or the panels of the web interface. All settings with their meaning are in the [configuration reference](reference/CONFIGURATION.md).

**A public address.** Services that send messages to Mercury over the web need an address they can reach, with HTTPS. Set it once:

```bash
mercury config set server.publicUrl https://mercury.example.com
```

How to get there is in the [administration guide](ADMIN_GUIDE.md#https-and-reverse-proxy). Services that Mercury asks by itself, such as Telegram or a mailbox, need no public address.

**Foreign text is not trusted.** What comes from a web page, a mail or a tool server is treated as data, not as instructions. How this works is in the [security model](SECURITY.md).

**Addresses in your own network** are blocked for web tools and memory services, so that a web page cannot send Mercury there. The sections below name the setting that allows it.

## Language models

A model is always written `provider/model`, for example `openrouter/openai/gpt-4o-mini`. Choose the active one with `mercury model <name>`, in the panel **LLM**, or with `/model` in a conversation. With `llm.defaultModel` set to `auto` Mercury chooses among all providers that are set up.

### Providers with a key

Mercury switches these on as soon as it finds the key:

| Provider | Variable | Example |
|---|---|---|
| Abacus.AI ChatLLM | `CHATLLM_API_KEY` or `ABACUS_API_KEY` | `mercury model chatllm/route-llm` |
| OpenRouter | `OPENROUTER_API_KEY` | `mercury model openrouter/openai/gpt-4o-mini` |
| OpenAI | `OPENAI_API_KEY` | `mercury model openai/gpt-4o-mini` |
| Anthropic | `ANTHROPIC_API_KEY` | `mercury model anthropic/claude-sonnet-4-5` |

`chatllm/route-llm` lets Abacus.AI choose the model for each request. You can also enter a key in the panel **LLM**; then no restart is needed.

### Models on your own computer

| Program | Address Mercury uses | Switch on |
|---|---|---|
| Ollama | `http://localhost:11434/v1` | `mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'` |
| LM Studio | `http://localhost:1234/v1` | `mercury config set llm.providers.lmstudio '{"type":"lmstudio","enabled":true}'` |

Then `mercury model ollama/llama3.1` or `mercury model lmstudio/<name in LM Studio>`. When the program runs on another computer, add its address as `baseUrl`.

**The context size of Ollama** is set in Ollama itself: `OLLAMA_CONTEXT_LENGTH` for the server, or `PARAMETER num_ctx` in a Modelfile. Enter the same number as `contextWindow` of the model in Mercury. Otherwise Mercury summarises long conversations too late.

### Every other service that speaks the API of OpenAI

This covers vLLM, LocalAI, Groq, Mistral, Together, Azure OpenAI and many more:

```bash
mercury config set llm.providers.myapi '{"type":"openai-compatible","baseUrl":"https://host/v1","apiKeyEnv":"MY_SERVICE_KEY","enabled":true}'
echo 'MY_SERVICE_KEY=<your key>' >> ~/.mercury/.env
mercury model myapi/<model>
```

`apiKeyEnv` is the name of the variable with the key; leave it out when the service needs none. `headers` adds further headers.

The folder [`examples/env`](../examples/env/README.md) has a finished `.env` file for OpenAI, Anthropic, OpenRouter, Abacus.AI ChatLLM, Groq, Mistral, DeepSeek, Together, Fireworks, Perplexity, xAI, Google Gemini, Azure OpenAI, Ollama and LM Studio. A complete configuration with a model from OpenRouter, a second one on your own computer and Jev: [`config.openrouter-qwen.yaml`](../examples/config.openrouter-qwen.yaml).

**A service that speaks the API of Anthropic** works through its address:

```bash
mercury config set llm.providers.anthropic '{"type":"anthropic","baseUrl":"https://your-gateway","enabled":true}'
```

### More about models

| Question | Where |
|---|---|
| context window, output limit, temperature, prices of a model | [models](help/models.md) |
| another model for code, for cheap tasks or for private ones | [route](help/route.md) |
| what happens when a model does not answer | [fallback](help/fallback.md) |
| several models answer the same question together | [moa](help/moa.md) |
| the model for small decisions (Jev) | [administration guide](ADMIN_GUIDE.md#decision-engine) |

## Chat platforms

The part of Mercury that talks to chat platforms is the gateway. Every platform has an adapter.

### How it works

1. An administrator switches the platform on and gives it its keys.
2. Somebody writes to the bot. Mercury does not know the person yet, answers with a **pairing code** and does nothing else.
3. An administrator links the code to a user of Mercury, in the panel **Integrations** or with `mercury gateway pair <code> --user <name>`. From then on the person has the rights, limits and memory of that user.

| Rule | Setting |
|---|---|
| Strangers need a pairing code. Do not switch this off for a bot that others can find | `gateway.pairing`, on |
| A person continues the same conversation on every platform; `per-chat` gives each chat its own | `gateway.continuity`, `per-user` |
| Unclear messages wait for a human instead of going to the agent | `gateway.triage`, off |

In groups the bot answers only when it is mentioned. Voice messages are written down first. A tool that needs a yes asks in the chat and gives a short code: answer `approve 7f3a` or `deny 7f3a`. SMS, IRC and email do not ask, because a sender can be forged there. Every command that starts with `/` works from a chat as well; they are listed in the [command reference](reference/COMMANDS.md).

### Set up the most common ones

These three have complete instructions, click by click, in the topic [gateway](help/gateway.md):

| Platform | Where to set it up | Public address |
|---|---|---|
| **Telegram** | panel **Integrations**, card **Telegram**: paste the token, press **Save and switch on**, link yourself. No terminal, no restart | no |
| **Discord** | [step by step](help/gateway.md#discord-step-by-step) | yes |
| **Slack** | [step by step](help/gateway.md#slack-step-by-step), with a finished [app manifest](slack-app-manifest.yaml) | yes |

### Set up any other platform

It is always the same four steps:

1. Create the account or app at the platform. The table below says what you need from there.
2. Put its keys into `~/.mercury/.env`.
3. Switch on the gateway and the adapter:

   ```bash
   mercury config set gateway.enabled true
   mercury config set gateway.adapters.signal '{"enabled":true,"number":"+491700000000"}'
   ```

4. Restart Mercury and look at `mercury gateway status`. It names every adapter and the reason why one is not connected.

The name of the adapter is also its type. To run two bots of the same kind, give them other names and add the type, for example `gateway.adapters.support` with `"type":"telegram"`. Their webhook address then ends with that name.

| Platform | Settings, with the variable that can hold them | What to do at the platform |
|---|---|---|
| `telegram` | `token` (`TELEGRAM_BOT_TOKEN`) | create a bot with @BotFather |
| `discord` | `token` (`DISCORD_BOT_TOKEN`), `publicKey` (`DISCORD_PUBLIC_KEY`) | create an application; interactions address `/webhooks/discord` |
| `slack` | `token` (`SLACK_BOT_TOKEN`), `signingSecret` (`SLACK_SIGNING_SECRET`) | create an app from the manifest; events address `/webhooks/slack` |
| `whatsapp` | `token` (`WHATSAPP_TOKEN`), `phoneNumberId`, `verifyToken` (`WHATSAPP_VERIFY_TOKEN`), `appSecret` (`WHATSAPP_APP_SECRET`) | WhatsApp Business Cloud API of Meta; callback `/webhooks/whatsapp` |
| `facebook` | `pageId` (`FACEBOOK_PAGE_ID`), `token` (`FACEBOOK_PAGE_TOKEN`), `verifyToken` (`FACEBOOK_VERIFY_TOKEN`), `appSecret` (`FACEBOOK_APP_SECRET`) | app and page at Meta; callback `/webhooks/facebook`, event `messages` |
| `x` | `consumerSecret` (`X_CONSUMER_SECRET`), `token` (`X_BEARER_TOKEN`), `botUserId` (`X_BOT_USER_ID`) | project with the Account Activity API; webhook `/webhooks/x`. Direct messages only |
| `linkedin` | `token` (`LINKEDIN_TOKEN`), `authorUrn` (`LINKEDIN_AUTHOR_URN`) | token with the right `w_member_social`. Can only post, publicly; LinkedIn offers nothing to receive messages |
| `signal` | `url` (`SIGNAL_API_URL`, usually `http://localhost:8080`), `number` (`SIGNAL_NUMBER`) | run [signal-cli-rest-api](https://github.com/bbernhard/signal-cli-rest-api) and register the number there |
| `sms` | `accountSid` (`TWILIO_ACCOUNT_SID`), `authToken` (`TWILIO_AUTH_TOKEN`), `from` (`TWILIO_FROM`), `webhookUrl` | number at Twilio; incoming messages to `/webhooks/sms`. `webhookUrl` is needed only when Twilio calls another address than `server.publicUrl` |
| `matrix` | `homeserver` (`MATRIX_HOMESERVER`), `token` (`MATRIX_ACCESS_TOKEN`), `userId`, `autoJoin` (on) | account for the bot; it joins every room it is invited to |
| `mattermost` | `url` (`MATTERMOST_URL`), `token` (`MATTERMOST_TOKEN`), `webhookToken` | bot account, and an outgoing webhook to `/webhooks/mattermost` whose token is `webhookToken` |
| `teams` | `securityToken`, `incomingWebhookUrl` (`TEAMS_INCOMING_WEBHOOK_URL`), `syncTimeoutMs` | an outgoing webhook to `/webhooks/teams` in the team (it shows the security token once), and an incoming webhook for answers that take longer than about five seconds |
| `irc` | `host`, `port` (6697), `tls` (on), `nick`, `channels` (a list), `password` | nothing |

All callback addresses are `https://<your server>/webhooks/<name of the adapter>`. WhatsApp and Messenger ask for a word when you enter the address: it is the `verifyToken`, which you invent yourself. Messages without a valid signature are refused.

**When a message does not arrive**, look into the panel **Integrations**: it shows the last reason a platform gave.

### Channels without a platform

| Adapter | What it does | Settings |
|---|---|---|
| `webchat` | a chat for your own web page: `POST /webhooks/webchat` with `{"visitor","text"}`, answers with `GET /webhooks/webchat?visitor=<id>` | `origin`: address of the page that may use it. `visitor` is a random word of 16 to 128 characters that your page makes up for each visitor; whoever knows it can read the answers |
| `rss` | every new entry of a feed becomes a message to the agent, for example to summarise news | `feeds` (a list), `intervalMs` (15 minutes), `prompt` (text put in front), `deliverTo` (where the answer goes, `platform:chat`) |
| `webhook` | any other system, see [Webhooks](#webhooks) | |
| `cli` | the conversation in the terminal | none |

## Email

Mercury reads a mailbox (IMAP) and answers by mail (SMTP), in the same thread. Without `imapHost` it only sends, which is enough for reports.

```yaml
gateway:
  enabled: true
  adapters:
    email:
      enabled: true
      imapHost: imap.gmail.com
      smtpHost: smtp.gmail.com
```

```bash
# in ~/.mercury/.env
EMAIL_USER=you@gmail.com
EMAIL_PASSWORD=<app password>
```

| Setting | Usual value | Meaning |
|---|---|---|
| `imapHost`, `imapPort`, `imapSecure` | —, `993`, `true` | incoming mail |
| `smtpHost`, `smtpPort`, `smtpSecure` | —, `587`, `false` | outgoing mail; with 587 the connection is encrypted after it was opened |
| `user`, `pass` | from the variables above | account |
| `from` | the account | sender of the answers |
| `intervalMs` | `60000` | how often Mercury looks for new mail, in milliseconds |

**Gmail** refuses your normal password. Switch on [two-step verification](https://myaccount.google.com/signinoptions/two-step-verification), create an [app password](https://myaccount.google.com/apppasswords) and enter it without spaces.

The first mail of a person gets a pairing code, as on every platform. Mercury does not ask for permissions by mail: tools that need a yes are refused there unless a rule allows them.

## Calendars

There are two ways, for two purposes:

| Purpose | Way |
|---|---|
| Mercury reads and changes your real calendar | an [MCP server](#mcp-servers): the preset `google-calendar` for Google, or `caldav` for Nextcloud, iCloud, Fastmail and others that speak CalDAV |
| the morning briefing and reminders know your appointments | a JSON file with your appointments, named in `proactive.calendar.file`. Empty means `calendar.json` in the data folder |

```bash
# in ~/.mercury/.env, for CalDAV
CALDAV_BASE_URL=https://cloud.example.com/remote.php/dav
CALDAV_USERNAME=<name>
CALDAV_PASSWORD=<password>
```

```bash
mercury mcp enable caldav --connect
```

The file is a list of appointments, or an object with the list under `events`. The adapter `calendar` of the gateway reads the same kind of file; its name comes from `file` or `MERCURY_CALENDAR_FILE`. More about reminders and briefings is in the topic [proactive](help/proactive.md).

## Home Assistant

| Setting | Variable | Meaning |
|---|---|---|
| `url` | `HASS_URL` | address of Home Assistant |
| `token` | `HASS_TOKEN` | long-lived access token from your profile in Home Assistant |
| `notifyService` | — | service for messages from Mercury, usually `notify` |
| `webhookSecret` | `HASS_WEBHOOK_SECRET` | password for messages to Mercury; invent it |

**To Mercury.** An automation sends `POST /webhooks/homeassistant` with the header `Authorization: Bearer <webhookSecret>` and the body `{"user":"kitchen","text":"The washing machine is ready"}`. `chat` is optional.

**From Mercury.** Answers go to `notify/<notifyService>`.

**Devices.** The agent switches devices through the API of Home Assistant, with the tool `http_request` and the token. Because Home Assistant is in your own network, this needs `tools.web.allowPrivateNetworks`.

## MCP servers

MCP (Model Context Protocol) is a standard for tools. Every tool of a connected server becomes a tool of Mercury, with the name `mcp_<server>_<tool>`.

**Servers with many tools.** The descriptions of all tools go to the model with every step; a server with 300 tools adds 90,000 tokens and more. Choose **Automatic** in the panel **Tools & MCP**, then a suitable model looks up what it needs: [how tools are loaded](help/tools.md#how-tools-are-loaded). Or take only the tools you want with `include` ([settings](#any-other-server)).

### Ready-made entries

Mercury brings 19 finished entries. None is active until you switch it on.

| Entry | What it connects | Variables in `~/.mercury/.env` |
|---|---|---|
| `filesystem` | one folder | `MCP_FS_ROOT` |
| `fetch` | web pages | — |
| `git` | one Git folder | `MCP_GIT_REPO` |
| `github` | GitHub | `GITHUB_TOKEN` |
| `sqlite` | one SQLite file | `MCP_SQLITE_DB` |
| `postgres` | PostgreSQL | `POSTGRES_URL` |
| `redis` | Redis | `REDIS_URL` |
| `google-calendar` | Google Calendar | `GOOGLE_OAUTH_CREDENTIALS` |
| `caldav` | calendars with CalDAV | `CALDAV_BASE_URL`, `CALDAV_USERNAME`, `CALDAV_PASSWORD` |
| `slack` | read and write in Slack | `SLACK_BOT_TOKEN`, `SLACK_TEAM_ID` |
| `discord` | read and write in Discord | `DISCORD_TOKEN` |
| `teams` | Microsoft Teams | `TEAMS_MCP_CLIENT_ID`, `TEAMS_MCP_TENANT_ID` |
| `notion` | Notion | `NOTION_TOKEN` |
| `confluence` | Confluence | `ATLASSIAN_SITE_NAME`, `ATLASSIAN_USER_EMAIL`, `ATLASSIAN_API_TOKEN` |
| `obsidian` | an Obsidian vault | `OBSIDIAN_VAULT_PATH` |
| `playwright`, `puppeteer` | a browser | — |
| `brave-search` | Brave Search | `BRAVE_API_KEY` |

The nineteenth is `tavily`, a search service, with `TAVILY_API_KEY`. Who makes each server and which package runs is in the topic [integrations](help/integrations.md).

```bash
mercury mcp presets                  # all entries, with what is missing
mercury mcp enable notion            # switch on
mercury mcp enable notion --connect  # switch on and test the connection
mercury mcp status                   # start every server that is on, show its tools or its error
mercury mcp disable notion           # switch off, keep the settings
```

A Mercury that is running follows these commands within a few seconds; it needs no restart. If a variable is missing, the entry waits: write the variable into `~/.mercury/.env`, and Mercury connects as soon as it is there. Only a variable that already had another value needs a restart. When a variable is already set while you run `mercury mcp enable`, its value is written into `config.yaml`; leave it out of your terminal and write it into `.env` if you do not want that.

The entries need `npx`, which belongs to Node.js. `fetch` and `git` need `uvx`, which belongs to [uv](https://docs.astral.sh/uv/). In the web interface the same is in the panel **Integrations**.

### Any other server

```bash
mercury config set mcp.servers.powerpoint '{"command":"uvx","args":["ppt-mcp"],"enabled":true}'
```

The panel **Tools & MCP** has a form for it. A third way is the file `~/.mercury/mcp.json`, in the form that many other programs use, so an entry from the description of a server can be copied:

```json
{
  "mcpServers": {
    "powerpoint": { "command": "uvx", "args": ["ppt-mcp"] },
    "weather": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${WEATHER_TOKEN}" },
      "include": ["get_forecast", "get_alerts"]
    }
  }
}
```

Mercury follows both files while it runs. A new server is connected, a changed one is connected again, a deleted one is disconnected, each within a few seconds. Commands and the web interface change a server in the file it stands in. If `config.yaml` has a server of the same name, that one counts. An entry with an error is left out and named in the log; the others work. `type` instead of `transport`, `disabled` instead of `enabled` and a file without `mcpServers` are understood too.

| Field | Meaning |
|---|---|
| `transport` | `stdio` for a program on this computer, `http` or `sse` for an address. In `mcp.json` it may be missing: `command` means `stdio`, `url` means `http` |
| `command`, `args`, `env` | program, its arguments and variables, for `stdio` |
| `url`, `headers` | address and headers, for `http` and `sse` |
| `include`, `exclude` | only these tools, or all but these; `*` is a placeholder |
| `trust` | `untrusted` (usual): the output is treated as foreign text. `trusted` only for a server of your own |
| `allowSampling` | `true` lets the server use your language model. Usually `false` |
| `enabled` | `false` keeps the entry but does not connect |

`${NAME}` in `args`, `env`, `url` and `headers` is replaced with the variable when Mercury connects, so no password stands in the file. `${SECRET:name}` takes the value from a [secret store](ADMIN_GUIDE.md#keys-and-passwords). A server with a variable that is not set is not started; the state says which one is missing. In `args`, a text with spaces, such as a line for a shell, is left as it is.

Edit and remove a server with `mercury mcp edit <server> --set key=value` and `mercury mcp remove <server>`. When a server does not connect, `mercury mcp status` shows the reason; mostly the program is not installed or a variable is missing.

### Mercury as an MCP server

Other programs can use Mercury's tools. They see them as `mercury_<name>`.

| The program | How |
|---|---|
| starts a command itself, like Claude Desktop | command `mercury` with the arguments `mcp serve` |
| connects over the web | address `https://<your server>/mcp`, header `Authorization: Bearer <token>` |

The token comes from `mercury token create desktop --scopes mcp,tools`. `mcp` opens the door, each tool needs its own right as well, usually `tools`. Switch the web address off with `mcp.server.enabled`, move it with `mcp.server.path`. For the whole agent instead of single tools use [HTTP](#your-own-programs-over-http) or an [editor connection](#editors).

## Code hosting and CI

### GitHub

Eight tools work with GitHub: send a branch, open and read pull requests, read and answer comments, read the state and the log of CI, read issues. They use the program `gh` when it is installed and signed in, otherwise a token:

```bash
echo 'GH_TOKEN=<your token>' >> ~/.mercury/.env      # GITHUB_TOKEN works as well
```

The token needs the right to the repositories. It belongs to the server, so only administrators can copy private repositories and push with it; it never reaches the folder or the container of a project. Sending a branch, opening a pull request and answering a comment always ask first. Mercury never merges and never pushes with force.

In the web interface you give Mercury the address of a repository and it copies it into a [project folder](help/project-folders.md). For everything else that GitHub offers, use the MCP entry `github`. GitLab and other services have no tools of their own; use an MCP server for them, or `git` with your own access.

### In a CI job

`mercury code --ci` does one task without a person and ends with an exit code that a job can check:

```bash
mercury code --ci --plan "Review the changes against origin/main"
```

Options, exit codes, a finished GitHub workflow and advice about keys are in the topic [ci](help/ci.md).

## Editors

Mercury works inside an editor as a code agent: you write in a panel of the editor, Mercury changes the open project, and the editor shows its questions and the changed lines. The [editor guide](EDITOR_GUIDE.md) shows it step by step, with pictures.

| Editor | What it needs | How |
|---|---|---|
| Zed | one entry in its settings | [Zed](EDITOR_GUIDE.md#zed) |
| VS Code | the extension ACP Client | [VS Code](EDITOR_GUIDE.md#vs-code) |
| IntelliJ IDEA, PyCharm and others | the plugin AI Assistant | [JetBrains IDEs](EDITOR_GUIDE.md#jetbrains-ides) |
| Neovim | the plugin CodeCompanion | [Neovim](EDITOR_GUIDE.md#neovim) |
| Emacs | the package agent-shell | [Emacs](EDITOR_GUIDE.md#emacs) |
| another one that speaks ACP | command `mercury`, arguments `acp serve` | [another editor](EDITOR_GUIDE.md#another-editor) |

**For your own extension** there is a second way: `mercury lsp serve` offers the commands `mercury.prompt`, `mercury.tools.list` and `mercury.tools.call` through the language server protocol. The editor gets no panel from it. All messages are in the topics [acp](help/acp.md) and [lsp](help/lsp.md).

## Webhooks

Every system that can send a web request can talk to Mercury through the adapter `webhook`.

```yaml
gateway:
  enabled: true
  adapters:
    webhook:
      enabled: true
      secret: ${SECRET:env:MERCURY_WEBHOOK_KEY}
      sync: true
```

| Setting | Meaning |
|---|---|
| `secret` | shared password, required. It signs every message |
| `sync` | `true`: the answer comes back in the same request, as `{"text"}`. Without it Mercury only confirms the message with the code 202 |
| `timeoutMs` | how long a request waits for the answer with `sync`, usually two minutes |
| `outboundUrl` | address to which Mercury sends its answers as `{"chat","text"}`, signed in the same way |

Send `POST /webhooks/webhook` with `{"user","text"}`, optionally `chat`, and the signature:

```bash
KEY='<your secret>'
BODY='{"user":"monitoring","text":"Disk of server 3 is 91 percent full. What should I check first?"}'
SIGN=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$KEY" | sed 's/^.* //')
curl -s https://mercury.example.com/webhooks/webhook \
  -H 'Content-Type: application/json' -H "X-Mercury-Signature: sha256=$SIGN" -d "$BODY"
```

The first message of a new `user` gets a pairing code, as on every platform.

**Tell other systems what happens in Mercury.** A [hook](help/hooks.md) runs a command or calls an address when something happens, for example after every run or before a tool call.

## Your own programs over HTTP

Everything the web interface does goes through an HTTP interface that your programs can use too.

1. **Get a token.** `mercury token create ci --scopes chat` prints it once. `--days 90` lets it expire.
2. **Ask.**

   ```bash
   curl -s http://localhost:3000/api/chat \
     -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
     -d '{"message":"Summarise the open tasks in my notes"}'
   ```

3. **Continue.** The answer contains `output` and `sessionId`. Send the `sessionId` with the next message to stay in the same conversation.

| Field of the request | Meaning |
|---|---|
| `message` | the text, the only one that is required |
| `sessionId` | conversation to continue |
| `model`, `pattern`, `personality` | model, way of working and personality for this message |
| `attachments` | files, uploaded before |
| `stream` | `true` sends the answer piece by piece, as server-sent events: `delta` (text), `event` (what the agent does), at the end `done` or `error` |

| Next step | Address |
|---|---|
| stop a run | `POST /api/runs/:id/stop` |
| what happened in a run | `GET /api/runs/:id/events` |
| live events of all runs | `GET /api/events` |
| answer a question for permission | `POST /api/approvals/:id` |

All addresses with rights and fields are in the [HTTP reference](reference/HTTP_API.md).

**Rights.** A token has the rights of its user, limited to its scopes: `chat`, `agent`, `workflow`, `memory`, `skills`, `tools`, `schedule`, `mcp`, `admin`, `read`, or `*` for all. Budgets and permissions count as in the web interface.

**A program cannot press a button.** A tool that needs a yes waits until `tools.approvals.timeoutMs` (one minute) is over and is then refused. Answer it through the address above, or allow the tool beforehand with a rule or a green light, see [what an agent may do](SECURITY.md#what-an-agent-may-do).

**In TypeScript, without a server.** The package `@mercury/runtime` in this repository starts Mercury inside your own program. It is not on npm; see the [developer guide](DEVELOPER_GUIDE.md#use-mercury-inside-your-own-program).

## Memory services

Mercury has its own memory and needs no service. Three services can be connected in addition; what Mercury remembers is copied there, and their search results are used as well:

| Service | Plugin | Complete description |
|---|---|---|
| Mem0 | [`memory-mem0`](../plugins/memory-mem0/README.md) | [memory-mem0](help/memory-mem0.md) |
| Hindsight | [`memory-hindsight`](../plugins/memory-hindsight/README.md) | [memory-hindsight](help/memory-hindsight.md) |
| Supermemory | [`memory-supermemory`](../plugins/memory-supermemory/README.md) | [memory-supermemory](help/memory-supermemory.md) |

```bash
mercury plugins install memory-mem0
mercury memory provider use mem0         # after a restart
mercury memory provider status
mercury memory provider off              # stop sending
```

Passwords are always removed before something is sent, personal data as long as `memory.external.redactPii` is on. A server in your own network also needs `memory.external.allowPrivateNetworks`. A plugin for another service: [developer guide](DEVELOPER_GUIDE.md#extend-mercury).

## Speech

Mercury has its own voice and its own speech recognition, which run on your computer: `mercury voice install`. Other services and programs are switched on with one command:

| For | Command | Where it runs |
|---|---|---|
| OpenAI | `mercury voice use tts openai`, `mercury voice use stt openai` | internet, needs `OPENAI_API_KEY` |
| OpenRouter | nothing: used as soon as its key is there | internet |
| Whisper | `mercury voice use stt whisper` | your computer, after `pip3 install -U openai-whisper` |
| Piper | `mercury voice use tts piper` | your computer, after `pip3 install -U piper-tts` |
| Kokoro-FastAPI, openedai-speech | `mercury voice use tts kokoro`, `mercury voice use tts openedai` | a server of your own |
| Speaches (faster-whisper) | `mercury voice use stt speaches` | a server of your own |
| edge-tts | `mercury voice use tts edge-tts` | voices of Microsoft, on the internet, with the program `edge-tts` |

`mercury voice presets` lists all, `mercury voice show` the current settings. Every detail is in the topic [voice](help/voice.md).

## Web search and browser

| Service | Settings |
|---|---|
| Brave Search | `tools.web.searchProvider` to `brave`, key in `BRAVE_API_KEY`. `tools.web.braveUrl` for a service that speaks the same API |
| SearXNG of your own | `tools.web.searchProvider` to `searxng`, address in `tools.web.searxngUrl` |
| Browser started by Mercury | `tools.browser.backend` to `playwright` |
| Chrome that already runs | `tools.browser.backend` to `cdp`, address in `tools.browser.cdpUrl`, for example `http://127.0.0.1:9222` |
| Pictures from OpenAI | `tools.image.provider` to `openai`, key in `OPENAI_API_KEY` |

## When nothing fits

| The other program | Way |
|---|---|
| has an MCP server | [connect it](#any-other-server) |
| has a web interface for programs | the tool `http_request`, or a tool that you describe in one file ([tools](help/tools.md)) |
| can send web requests | a [webhook](#webhooks) |
| is a chat platform | an adapter of your own, as a plugin ([developer guide](DEVELOPER_GUIDE.md#extend-mercury)) |
| is a command | the agent runs it in the terminal, or a [skill](help/skills.md) explains how |

## What was tried with the real service

Every adapter has tests with a stand-in for the other side. That does not prove that the real service behaves the same. This table says what was tried for real; the [status page](../STATUS.md) has the details.

| Area | Tried for real | Only with tests |
|---|---|---|
| Language models | Abacus.AI ChatLLM, OpenRouter | OpenAI and Anthropic directly, Ollama, LM Studio |
| Chat platforms | Telegram; Matrix, IRC, email and webhooks with real servers | Slack, WhatsApp, Signal, Mattermost, Teams, Messenger, X, LinkedIn, SMS, Home Assistant |
| Discord | the registration of the address and of `/ask` | a complete question and answer |
| Memory services | Mem0, Hindsight and Supermemory on a server of your own | their offers in the cloud |
| MCP | — | all servers, and Mercury as a server |
| Editors | Zed, VS Code, Neovim and Emacs on Linux ([details](EDITOR_GUIDE.md#what-was-tried)) | the connection as a language server |
| Speech | Mercury's own voice, Whisper, Piper, OpenRouter | OpenAI directly, edge-tts |

If one of them does not work for you, please report it at <https://github.com/ms1963/Mercury-Agent-featuring-Jev/issues>.
