# Documentation of Mercury Agent

Each subject has one home. The guides explain and show the way, the help topics describe one feature completely, and the reference lists everything.

## By role

| You are | Start with | Then |
|---|---|---|
| new | [Installation guide](INSTALL_GUIDE.md) | [User guide](USER_GUIDE.md) |
| a user | [User guide](USER_GUIDE.md) | cheat sheets for the [web interface](Mercury_WebUI_Cheatsheet.pdf) and the [command line](Mercury_CLI_Cheatsheet.pdf) |
| an administrator | [Administration guide](ADMIN_GUIDE.md) | [Security model](SECURITY.md), [Integration guide](INTEGRATION_GUIDE.md) |
| a programmer who wants help with code | [Editor guide](EDITOR_GUIDE.md) | [code-mode](help/code-mode.md), [project-folders](help/project-folders.md) |
| a developer of Mercury | [Developer guide](DEVELOPER_GUIDE.md) | [Architecture](ARCHITECTURE.md), [Source map](reference/SOURCE_MAP.md) |

## By question

| Question | Answer |
|---|---|
| How do I install, update or remove Mercury? | [Installation guide](INSTALL_GUIDE.md) |
| Which language model can I use, and how do I set the key? | [Installation guide](INSTALL_GUIDE.md) |
| It does not start. What now? | [When something does not work](INSTALL_GUIDE.md#when-something-does-not-work) |
| What do the panels and buttons do? | [The web interface](USER_GUIDE.md#the-web-interface) |
| How do I take back what Mercury did? | [Check and take back](USER_GUIDE.md#check-and-take-back) |
| How do I write code with Mercury in Zed, VS Code, a JetBrains IDE, Neovim or Emacs? | [Editor guide](EDITOR_GUIDE.md) |
| How do I connect Telegram, Slack, GitHub, Mem0 or my own program? | [Integration guide](INTEGRATION_GUIDE.md) |
| Who may do what, and when does Mercury ask? | [What people and agents may do](ADMIN_GUIDE.md#what-people-and-agents-may-do); every detail in the [security model](SECURITY.md#what-an-agent-may-do) |
| How do I limit costs? | [Costs and limits](ADMIN_GUIDE.md#costs-and-limits) |
| Where are my data, and how do I save them? | [Data, backup and restore](ADMIN_GUIDE.md#data-backup-and-restore) |
| How do I write a tool, skill, plugin or adapter? | [Extend Mercury](DEVELOPER_GUIDE.md#extend-mercury) |
| What was tested with real services? | [Status](../STATUS.md) |
| What is new? | [Change log](../CHANGELOG.md), with all [details](CHANGELOG_DETAILS.md) |

## Look something up

| Reference | Content |
|---|---|
| [Commands](reference/COMMANDS.md) | every command of `mercury` and every command in a conversation |
| [Configuration](reference/CONFIGURATION.md) | every setting with type, usual value and meaning |
| [Environment](reference/ENVIRONMENT.md) | every variable |
| [Tools](reference/TOOLS.md) | every built-in tool with its arguments |
| [Built-in parts](reference/BUILT_IN.md) | ways of working, workflows, skills, personalities, tool servers, voices |
| [HTTP API](reference/HTTP_API.md) | every address with permission and content |
| [Data and events](reference/DATA.md) | every table and every event |
| [Source map](reference/SOURCE_MAP.md) | every source file |

Tests compare the reference with the code. A setting, address, table, event or command without an explanation stops the build.

## Help topics

One topic for each feature, in English and [German](help/de/). `mercury help <topic>` shows the same text in a terminal, the panel **Help** in the web interface.

| Subject | Topics |
|---|---|
| Models | [models](help/models.md), [route](help/route.md), [fallback](help/fallback.md), [moa](help/moa.md), [decisions](help/decisions.md), [prompt-size](help/prompt-size.md) |
| Code | [code-mode](help/code-mode.md), [project-folders](help/project-folders.md), [ci](help/ci.md) |
| Memory and learning | [memory](help/memory.md), [memory-mem0](help/memory-mem0.md), [memory-hindsight](help/memory-hindsight.md), [memory-supermemory](help/memory-supermemory.md), [memory-graph](help/memory-graph.md), [learning](help/learning.md), [distilling](help/distilling.md), [journey](help/journey.md), [wiki](WIKI.md) |
| Work by itself | [scheduler](help/scheduler.md), [workflows](help/workflows.md), [teams](help/teams.md), [proactive](help/proactive.md) |
| Connections | [gateway](help/gateway.md), [integrations](help/integrations.md), [mcp](help/mcp.md), [acp](help/acp.md), [lsp](help/lsp.md), [voice](help/voice.md) |
| Skills and tools | [skills](help/skills.md), [tools](help/tools.md), [plugins](help/plugins.md), [bundles](help/bundles.md), [hooks](help/hooks.md), [selfextend](help/selfextend.md), [extending](help/extending.md) |
| Safety | [security](help/security.md), [autonomy](help/autonomy.md), [auth](help/auth.md), [secrets](help/secrets.md) |
| Operation | [getting-started](help/getting-started.md), [updates](help/updates.md), [backup](help/backup.md), [migrate](help/migrate.md), [profile](help/profile.md), [project](help/project.md), [logs](help/logs.md), [insights](help/insights.md), [completion](help/completion.md), [commands](help/commands.md) |
| Look inside | [console](help/console.md), [sessions](help/sessions.md), [debugging](help/debugging.md), [replay](help/replay.md), [evals](help/evals.md), [aborted](help/aborted.md) |

## Background

| Document | Content |
|---|---|
| [Architecture](ARCHITECTURE.md) | how Mercury is built and why |
| [Security model](SECURITY.md) | what protects you, and where the protection ends |
| [Reliability patterns](RELIABILITY.md) | the parts that deal with failures, for developers |
| [Mercury and Hermes Agent](GAPS.md) | what both have, what Mercury adds, what it lacks |
| [Contributing](../CONTRIBUTING.md) | how to send a change |
| [Report a security problem](../SECURITY.md) | whom to tell, and what to include |
