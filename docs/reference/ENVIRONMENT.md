# Environment variables

<!-- Written by scripts/gen-reference.mjs from the source and scripts/docs/environment.txt. Change it there, not here. -->

Mercury reads variables from its surroundings and from the files `.env` in the current folder and `~/.mercury/.env`, one `NAME=value` per line. A variable that is set already is not changed by the files, and the current folder counts more than `~/.mercury`. Keep `~/.mercury/.env` readable only for yourself (`chmod 600`).

## Contents

[Where Mercury finds its data](#where-mercury-finds-its-data) · [Short forms of settings](#short-forms-of-settings) · [Secrets of the server](#secrets-of-the-server) · [Keys of model providers and services](#keys-of-model-providers-and-services) · [Chat platforms, mail and home](#chat-platforms-mail-and-home) · [Memory services](#memory-services) · [MCP servers of the built-in list](#mcp-servers-of-the-built-in-list) · [Logs and output](#logs-and-output) · [Update from the web interface](#update-from-the-web-interface) · [Installation scripts](#installation-scripts) · [Own voice](#own-voice) · [What programs get from Mercury](#what-programs-get-from-mercury) · [Tests](#tests) · [What commands of the agent can see](#what-commands-of-the-agent-can-see)

## Where Mercury finds its data

| Variable | What it does |
|---|---|
| `MERCURY_HOME` | Home folder of Mercury with configuration, keys and data. Default: `~/.mercury`. |
| `MERCURY_CONFIG` | Configuration file. Default: `mercury.yaml` in the current folder, then `config.yaml` in the home folder of Mercury. |
| `MERCURY_PROFILE` | Profile to use, see the help topic `profile`. |
| `MERCURY_PROFILES_HOME` | Folder with the home folders of the profiles. Default: `~/.mercury-profiles`. |
| `MERCURY_PROFILES_DIR` | Folder with the list of profiles. Default: `~/.config/mercury`. |
| `MERCURY_PROJECT` | Project to use, see the help topic `project`. |
| `MERCURY_ASSETS` | Folder with the parts that come with Mercury (skills, workflows, help, languages). Found by itself. |

## Short forms of settings

Each sets one setting of the [configuration](CONFIGURATION.md) and counts more than the file. Every other setting can be set as `MERCURY__section__key=value`, for example `MERCURY__server__trustProxy=true`; values are read as JSON where they are JSON.

| Variable | What it does |
|---|---|
| `MERCURY_PORT` | `server.port` |
| `MERCURY_HOST` | `server.host` |
| `MERCURY_MODEL` | `llm.defaultModel` |
| `MERCURY_LOG_LEVEL` | `logLevel` |
| `MERCURY_LOCALE` | `locale` |
| `MERCURY_LANG` | `locale`; counts more than `MERCURY_LOCALE`. |
| `MERCURY_DATA_DIR` | `dataDir` |
| `MERCURY_DEBUG` | `debug` |
| `MERCURY_APPROVALS` | `tools.approvals.mode` |
| `MERCURY_DECISION_PROVIDER` | `decision.provider` |

## Secrets of the server

| Variable | What it does |
|---|---|
| `MERCURY_JWT_SECRET` | Secret that signs the sign-ins. Unset: Mercury makes one and keeps it in the data folder. Set the same on all servers that share accounts. |
| `MERCURY_AUDIT_KEY` | Secret for the hashes of the audit log and for receipts. Unset: made and kept in the data folder. |

## Keys of model providers and services

The names below are the usual ones. `apiKeyEnv` of a provider can name any other variable.

| Variable | What it does |
|---|---|
| `OPENAI_API_KEY` | OpenAI: models, images, speech, embeddings. |
| `ANTHROPIC_API_KEY` | Anthropic. |
| `OPENROUTER_API_KEY` | OpenRouter: models, the decision model Jev, speech. |
| `CHATLLM_API_KEY` | Abacus.AI ChatLLM. |
| `ABACUS_API_KEY` | The same, when `CHATLLM_API_KEY` is not set. |
| `BRAVE_API_KEY` | Brave Search: web and image search. |
| `GITHUB_TOKEN` | GitHub: tools for pull requests and issues, MCP server, question for the newest release. |
| `GH_TOKEN` | The same. |
| `MERCURY_GITHUB_TOKEN` | Only for the question for the newest release; counts more than the two above. |
| `MERCURY_GH_TOKEN_FILE` | JSON file that holds such a token. |
| `MERCURY_DISABLE_GH` | `1`: never use the program `gh`. |

## Chat platforms, mail and home

Each stands for a setting of an adapter, which counts more when it is set. The [integration guide](../INTEGRATION_GUIDE.md) says where to get the values.

| Variable | What it does |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Telegram: token of the bot. |
| `DISCORD_BOT_TOKEN` | Discord: token of the bot. |
| `DISCORD_PUBLIC_KEY` | Discord: public key of the application. |
| `SLACK_BOT_TOKEN` | Slack: token of the app (`xoxb-…`). |
| `SLACK_SIGNING_SECRET` | Slack: signing secret. |
| `MATTERMOST_URL` | Mattermost: address of the server. |
| `MATTERMOST_TOKEN` | Mattermost: token of the bot. |
| `MATRIX_HOMESERVER` | Matrix: address of the server. |
| `MATRIX_ACCESS_TOKEN` | Matrix: access token. |
| `TEAMS_SECURITY_TOKEN` | Microsoft Teams: security token of the outgoing webhook. |
| `TEAMS_INCOMING_WEBHOOK_URL` | Microsoft Teams: address for messages Mercury sends first. |
| `SIGNAL_NUMBER` | Signal: own number. |
| `SIGNAL_API_URL` | Signal: address of `signal-cli-rest-api`. |
| `WHATSAPP_TOKEN` | WhatsApp: access token. |
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp: id of the number. |
| `WHATSAPP_VERIFY_TOKEN` | WhatsApp: word for the check of the webhook. |
| `WHATSAPP_APP_SECRET` | WhatsApp: secret of the app, checks signatures. |
| `FACEBOOK_PAGE_ID` | Messenger: id of the page. |
| `FACEBOOK_PAGE_TOKEN` | Messenger: token of the page. |
| `FACEBOOK_VERIFY_TOKEN` | Messenger: word for the check of the webhook. |
| `FACEBOOK_APP_SECRET` | Messenger: secret of the app, checks signatures. |
| `TWILIO_ACCOUNT_SID` | SMS: account at Twilio. |
| `TWILIO_AUTH_TOKEN` | SMS: its token. |
| `TWILIO_FROM` | SMS: number of the sender. |
| `LINKEDIN_TOKEN` | LinkedIn: access token. |
| `LINKEDIN_AUTHOR_URN` | LinkedIn: author of the posts. |
| `X_BEARER_TOKEN` | X: access token. |
| `X_CONSUMER_SECRET` | X: secret that checks webhooks. |
| `X_BOT_USER_ID` | X: own user id, so that Mercury does not answer itself. |
| `EMAIL_USER` | Mail: user name. |
| `EMAIL_PASSWORD` | Mail: password, usually one for apps. |
| `HASS_URL` | Home Assistant: address. |
| `HASS_TOKEN` | Home Assistant: long-lived access token. |
| `HASS_WEBHOOK_SECRET` | Home Assistant: secret for messages to Mercury. |
| `MERCURY_CALENDAR_FILE` | Calendar adapter: file with appointments. |

## Memory services

Needed only for the plugin you install, see the help topics `memory-mem0`, `memory-hindsight` and `memory-supermemory`.

| Variable | What it does |
|---|---|
| `MEM0_MODE` | `oss` (own server, default) or `platform` (Mem0 Platform). |
| `MEM0_BASE_URL` | Where Mem0 runs. Default: `http://localhost:8888`, for the platform `https://api.mem0.ai`. |
| `MEM0_API_KEY` | Key. Needed for the platform. |
| `MEM0_AGENT_ID` | Limits everything that is written and searched to this `agent_id`. |
| `MEM0_INFER` | `true`: Mem0 takes the facts apart with its own model. Default: `false`, facts are stored word for word. |
| `HINDSIGHT_BASE_URL` | Where Hindsight runs. Default: `http://localhost:8888`. |
| `HINDSIGHT_API_KEY` | Key. Needed for Hindsight Cloud and for a server that asks for one. |
| `HINDSIGHT_BANK_TEMPLATE` | Name of the memory bank of each user, with `{userId}` in it. Default: `mercury-{userId}`. |
| `HINDSIGHT_BUDGET` | How deep a search goes: `low`, `mid` (default) or `high`. |
| `SUPERMEMORY_BASE_URL` | Where Supermemory runs. Default: `https://api.supermemory.ai`. |
| `SUPERMEMORY_API_KEY` | Key. Always needed. |
| `SUPERMEMORY_NAMESPACE` | Name of the space of each user, with `{userId}` in it. Default: `mercury-{userId}`. |
| `SUPERMEMORY_SEARCH_MODE` | `hybrid` (default), `memories` or `chunks`. |

## MCP servers of the built-in list

Needed only for the entry you switch on, see the [integration guide](../INTEGRATION_GUIDE.md).

| Variable | What it does |
|---|---|
| `TAVILY_API_KEY` | Tavily: web search. |
| `SLACK_TEAM_ID` | Slack: id of the workspace. |
| `DISCORD_TOKEN` | Discord: token of the bot. |
| `NOTION_TOKEN` | Notion: token of the integration. |
| `POSTGRES_URL` | PostgreSQL: address with user and password. |
| `REDIS_URL` | Redis: address. |
| `MCP_SQLITE_DB` | SQLite: file. |
| `MCP_FS_ROOT` | Files: folder the server may use. |
| `MCP_GIT_REPO` | Git: repository. |
| `OBSIDIAN_VAULT_PATH` | Obsidian: folder of the vault. |
| `GOOGLE_OAUTH_CREDENTIALS` | Google Calendar: file with the client of the Google project. |
| `CALDAV_BASE_URL` | CalDAV: address of the calendar server. |
| `CALDAV_USERNAME` | CalDAV: user name. |
| `CALDAV_PASSWORD` | CalDAV: password. |
| `ATLASSIAN_SITE_NAME` | Jira and Confluence: name of the site. |
| `ATLASSIAN_USER_EMAIL` | Jira and Confluence: address of the account. |
| `ATLASSIAN_API_TOKEN` | Jira and Confluence: API token. |
| `TEAMS_MCP_CLIENT_ID` | Microsoft Teams: id of the registered application. |
| `TEAMS_MCP_TENANT_ID` | Microsoft Teams: id of the organisation. |

## Logs and output

| Variable | What it does |
|---|---|
| `MERCURY_LOG_JSON` | Any value: log lines as JSON also in a terminal. Without a terminal they are always JSON. |
| `NO_COLOR` | Any value: no colours in the terminal. |

## Update from the web interface

Only for installations where the update button does not find out by itself how to restart Mercury.

| Variable | What it does |
|---|---|
| `MERCURY_REPO_DIR` | Folder of the source code that is updated. |
| `MERCURY_SELF_UPDATE_MODE` | `spawn` (default) or `pathunit`: the server only writes a trigger file, and a systemd unit with the rights for it does the update. |
| `MERCURY_LAUNCHD_LABEL` | Name of the launchd job on a Mac. Default: found out, else `com.mercury.agent`. |
| `MERCURY_SERVICE_NAME` | Name of the systemd unit. Default: `mercury`. |
| `MERCURY_RESTART_CMD` | Command that restarts Mercury, instead of all that is found out. |
| `MERCURY_RESTART_TIMEOUT` | Seconds to wait for the old process to end. Default: 20. |
| `MERCURY_RESTART_SETTLE` | Seconds the new process must live to count as started. Default: 3. |
| `MERCURY_UPDATE_REPO` | Repository releases are taken from. Default: `ms1963/Mercury-Agent-featuring-Jev`. |
| `MERCURY_UPDATE_EXTRA_PATH` | Further folders with programs, separated by `:`. Default: `/usr/local/bin:/opt/homebrew/bin`. |
| `MERCURY_UPDATE_DRYRUN` | `1`: go through all steps without changing anything. |
| `MERCURY_UPDATE_TAG` | Release to install; set by the server. |
| `MERCURY_UPDATE_KIND` | `git`, `npm` or `brew`; set by the server, as are the next ones. |
| `MERCURY_UPDATE_PLATFORM` | Operating system. |
| `MERCURY_CURRENT_VERSION` | Version that runs. |
| `MERCURY_SERVER_PID` | Process that runs. |
| `MERCURY_SERVER_CWD` | Its folder. |
| `MERCURY_SERVER_ARGV_FILE` | File with its command line. |
| `MERCURY_NODE_BIN_DIR` | Folder of its Node.js. |
| `MERCURY_NPM_PACKAGE` | Package at npm. |
| `MERCURY_NPM_PREFIX` | Folder of global npm packages. |
| `MERCURY_NPM_PROJECT` | Folder of the npm project Mercury is installed in. |
| `MERCURY_BREW_PREFIX` | Folder of Homebrew. |
| `MERCURY_BREW_FORMULA` | Name of the formula. |

## Installation scripts

For `install.sh`, `scripts/mercury-setup.sh` and `scripts/mercury-setup.ps1`, see the [installation guide](../INSTALL_GUIDE.md).

| Variable | What it does |
|---|---|
| `MERCURY_REPO` | Repository to clone. |
| `MERCURY_DIR` | Folder for the source code. |
| `MERCURY_PROVIDER` | `openrouter` or `ollama`. |
| `MERCURY_OLLAMA_BASE` | Address of Ollama. Default: `http://localhost:11434/v1`. |
| `MERCURY_JEV` | `yes` or `no`: use the decision model Jev. |
| `MERCURY_VOICE` | `yes` or `no`: set up speaking and listening. |
| `MERCURY_ADMIN_USER` | Name of the administrator. |
| `MERCURY_ADMIN_PASS` | Password of the administrator. |

## Own voice

| Variable | What it does |
|---|---|
| `MERCURY_VOICE_REGISTRY` | Where the speech program is downloaded. Default: `https://registry.npmjs.org`. |
| `MERCURY_VOICE_MODELS` | Where the voices are downloaded. Default: `https://huggingface.co`. |

## What programs get from Mercury

Set for shell hooks and for own tools in other languages, not for you to set.

| Variable | What it does |
|---|---|
| `MERCURY_HOOK_EVENT` | Hooks: name of the event. |
| `MERCURY_HOOK_TS` | Hooks: time of the event. |
| `MERCURY_RUN_ID` | Hooks: id of the run. |
| `MERCURY_USER_ID` | Hooks: id of the user. |
| `MERCURY_PLATFORM` | Hooks: platform, such as `web`. |
| `MERCURY_SESSION_ID` | Hooks: id of the conversation. |
| `MERCURY_TOOL` | Hooks: name of the tool. `MERCURY_MODEL` holds the model there. |
| `MERCURY_STATUS` | Hooks: `ok` or `error`. |
| `MERCURY_WORKDIR` | Own tools: working folder of the user. Relative paths start here. |
| `MERCURY_USER` | Own tools: name of the user. |

## Tests

| Variable | What it does |
|---|---|
| `MERCURY_ENABLE_MOCK` | `1`: allow the artificial model, decision and speech providers of the tests. Never on a real server. |
| `MERCURY_LS` | Folder with language servers inside the container of project folders. |

## What commands of the agent can see

A command the agent runs does not get the variables of Mercury, so that no key can leak. It gets only these, all that begin with `LC_`, and the names in `tools.terminal.envPassthrough`: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LANGUAGE`, `TERM`, `TZ`, `TMPDIR`, `TEMP`, `TMP`, `PWD`, `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `http_proxy`, `https_proxy`, `no_proxy`, `SSH_AUTH_SOCK`, `DOCKER_HOST`, `DOCKER_CONFIG`, `DOCKER_CONTEXT`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `XDG_RUNTIME_DIR`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME`, `JAVA_HOME`, `MAVEN_HOME`, `GRADLE_USER_HOME`, `GOPATH`, `GOROOT`, `GOMODCACHE`, `GOCACHE`, `CARGO_HOME`, `RUSTUP_HOME`, `PYENV_ROOT`, `VIRTUAL_ENV`, `CONDA_PREFIX`, `DOTNET_ROOT`, `ANDROID_HOME`, `NVM_DIR`, `PNPM_HOME`, `COREPACK_HOME`.
