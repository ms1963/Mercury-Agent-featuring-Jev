# Commands

Every command of the program `mercury` with its options, and every command you can type into a conversation. How to work with them is in the [user guide](../USER_GUIDE.md) and the [administration guide](../ADMIN_GUIDE.md). `mercury help <topic>` prints the help topics on this subject in the terminal.

## Rules for all commands

Without a command, `mercury` starts a conversation. Options are written `--name value` or `--name=value`. Everything after `--` belongs to the text and is no option.

| You want to | Type |
|---|---|
| see all commands | `mercury --help` |
| read about a subject | `mercury help <topic>`, for example `mercury help models` |
| see the version | `mercury --version` or `mercury -v` |
| use another configuration file | `--config <file>` with any command |
| get an answer for a program | `--json`, where the tables below name it |

In the tables `[ ]` marks what you can leave out, `|` separates choices, and `<name>` is a word you put in. Where a command takes a time span, write `90m`, `12h`, `30d`, `2w` or a date such as `2026-12-31`.

A command ends with 0 when it worked, with 1 when something failed and with 2 when the command does not exist. Commands with other results say so below.

## Conversations and work on code

| Command | What it does |
|---|---|
| `mercury chat [message]` | a conversation in the terminal; with a message, one answer. Inside a software project it works in the current folder |
| `mercury code [message]` | work on the software project in the current folder |
| `mercury code --ci [task]` | one task without a person, for build servers |
| `mercury console` | like `chat`, and shows user, model, data folder and database at the start |
| `mercury moa "<prompt>"` | ask several models the same question and make one answer of theirs |

| Option | For | Meaning |
|---|---|---|
| `--model <provider/model>` | chat, code, console | model for this conversation |
| `--session <id>` | chat, code, console | continue this conversation |
| `--pattern <name>` | chat, code, console | way of reasoning, see [built-in parts](BUILT_IN.md) |
| `--user <name>` | chat, code, console | work as this user; without it, the first administrator |
| `--folder <folder>` | chat, code, console | the project folder |
| `--no-folder` | chat, console | no project folder |
| `--plan` | code | reads and checks, changes nothing, answers with a plan |
| `--ask` | code | shows every change and command first and asks; the usual setting |
| `--auto` | code | works on its own, asks only before risky commands and before anything leaves the folder |
| `--mode <plan\|ask\|auto>` | code | the same as the three above, for scripts |

When Mercury asks in the terminal, `y` allows the step, `a` allows it from now on in this conversation, everything else refuses. `/exit` or `/quit` ends the conversation.

Options of `mercury code --ci`: `--json` writes one line per step, `--task-file <file>` and `--stdin` take the task from a file or the standard input, `--max-steps <n>`, `--max-minutes <n>`, `--max-tokens <n>` and `--max-cost <USD>` set limits, `--allow-unchecked` accepts changes that no check has tested. Results: 0 done, 1 error, 2 a check failed or is missing, 3 a limit was reached. More: `mercury help ci`.

Options of `mercury moa`: `--proposers <a,b>` the models asked, `--aggregator <model>` the model that writes the answer, `--strategy synthesize|vote`, `--system <text>`, `--show-proposals`, `--user <name>`, `--json`.

## Start, set up, update

| Command | What it does |
|---|---|
| `mercury setup` | first setup: administrator, model provider, where commands run |
| `mercury serve` | start the server: web interface, HTTP API, schedules, chat platforms |
| `mercury doctor` | check the installation and name what is missing |
| `mercury update [latest\|next\|<version>]` | update Mercury the way it was installed |
| `mercury completion <bash\|zsh\|fish>` | completion for your shell |
| `mercury migrate [status\|up]` | state of the database, or bring it up to date; `--json` |
| `mercury help [topic]` | help topics |
| `mercury version` | version |

Options of `setup`, for setting up without questions: `--username <name>`, `--password <password>`, `--provider chatllm|openrouter|ollama|lmstudio|openai|anthropic|openai-compatible`, `--model <name>`, `--base <address>`, `--execution isolated|host`.

Options of `serve`: `--port <n>`, `--host <address>`. Options of `update`: `--check` only looks, `--dry-run` shows the steps.

## Models and costs

| Command | What it does |
|---|---|
| `mercury model [provider/model]` | show or set the usual model |
| `mercury model --code [provider/model\|auto]` | your own model for all work on code; `--user <name>` for somebody else |
| `mercury fallback list` | models tried when the first one fails |
| `mercury fallback add <provider> <model>` | add one; `--base-url <address>` |
| `mercury fallback remove <provider> <model> --force` | remove one |
| `mercury fallback clear --force` | remove all |
| `mercury route list` | which model takes which kind of work |
| `mercury route add <provider> <model> [kinds]` | add a rule; kinds are `general`, `code`, `reasoning`, `fast`, `cheap`, `vision`, `local`, `private`; without a kind it takes everything |
| `mercury route remove <provider> <model> --force` | remove a rule |
| `mercury route clear --force` | remove all rules |
| `mercury budget list` | limits and what is used of them |
| `mercury budget add` | add a limit: `--user <id\|*>`, `--model <pattern\|*>`, `--period daily\|monthly`, `--max-tokens <n>`, `--max-cost <USD>` |
| `mercury budget remove <id> --force` | remove a limit; limits from the configuration file are changed there |
| `mercury budget usage` | use by day and model; `--user <id>`, `--days <n>` |
| `mercury insights` | use and costs; `--by day\|model\|agent\|session`, `--since <time>`, `--until <time>`, `--top <n>`, `--limit <n>` |
| `mercury prompt-size` | how much of the context the instructions and the tools take |
| `mercury decisions [status\|check]` | the decision engine: its state, or a real test; `check` ends with 1 when it fails |

All of them except `model` and `setup` take `--json`.

## Tools, skills and extensions

| Command | What it does |
|---|---|
| `mercury tools [list]` | tools with their lights; `--toolset <name>`, `--json` |
| `mercury tools toolsets` | groups of tools |
| `mercury tools enable <tool\|toolset>` | switch on |
| `mercury tools disable <tool\|toolset>` | switch off |
| `mercury tools loading [all\|auto\|on-demand]` | send every tool description, or let the model look up the rare ones; without a value: what is set and its tokens, `--json` |
| `mercury tools keep <tool\|toolset>` | always load it |
| `mercury tools unkeep <tool\|toolset>` | take it off that list |
| `mercury tools state <tool> [green\|yellow\|red]` | show or set the light of a tool |
| `mercury skills [list]` | skills |
| `mercury skills view <name>` | text of a skill |
| `mercury skills install <folder\|git-address>` | install a skill |
| `mercury skills edit <name>` | change it: `--description <text>`, `--tags <a,b>`, `--body-file <file>` |
| `mercury skills remove <name>` | delete it; built-in skills stay |
| `mercury skills distill [status\|on\|off]` | let Mercury write skills from good runs |
| `mercury skills distilled [list\|edit <id>\|delete <id>]` | those skills; `edit` takes `--name <text>`, `--trigger <text>` |
| `mercury plugins [list\|bundled]` | plugins in use, or plugins that come with Mercury |
| `mercury plugins install <name\|folder\|git-address>` | install; `--name <name>`, `--force`, `--build` |
| `mercury plugins update <name>` | update; `--all` instead of a name for all of them |
| `mercury plugins remove <name> --force` | remove |
| `mercury addin [list\|scaffold <name>]` | add-ins: tools, personalities and permissions without code; `--json` |
| `mercury bundle list` | installed packages of settings |
| `mercury bundle export <name>` | make one; `--version <v>`, `--sections <a,b>`, `--desc <text>`, `--author <name>`, `--out <file>` |
| `mercury bundle inspect <file>` | check one |
| `mercury bundle install <file>` | install one |
| `mercury new <tool\|skill\|workflow\|adapter\|plugin> <name>` | make the files for an extension; `--lang python\|js\|go\|cpp\|java`, `--dir <folder>` |
| `mercury language-servers [list]` | language servers for work on code; `--json` |
| `mercury language-servers install <language>` | install one: `typescript`, `python`, `go`, `rust` |
| `mercury selfextend status` | tools that Mercury builds itself; more below |

| Command | What it does |
|---|---|
| `mercury selfextend enable` | allow Mercury to build tools |
| `mercury selfextend disable` | forbid it |
| `mercury selfextend list [pending\|approved\|denied]` | tools built so far |
| `mercury selfextend gaps` | missing tools that were noticed |
| `mercury selfextend reflect` | look through earlier requests; `--no-build` only notes |
| `mercury selfextend build <gap>` | build the tool for a gap |
| `mercury selfextend dismiss <gap>` | build none |
| `mercury selfextend synthesize <what it should do>` | build a tool from a description |
| `mercury selfextend approve <id>` | allow a tool |
| `mercury selfextend deny <id>` | forbid it |
| `mercury selfextend edit <id> --description <text>` | change its description |
| `mercury selfextend delete <id>` | delete it |
| `mercury selfextend hosts [add\|remove <host>]` | servers that such tools may reach |

## Memory, knowledge and learning

| Command | What it does |
|---|---|
| `mercury memory remember <text>` | keep a fact; `--tags <a,b>` |
| `mercury memory recall <question>` | find facts; `--k <n>` |
| `mercury memory forget <id\|text>` | delete a fact |
| `mercury memory ns` | list the areas (namespaces) of the memory |
| `mercury memory knowledge add <text>` | add a text; or `--file <path>`; `--title <text>`, `--uri <address>`, `--tags <a,b>` |
| `mercury memory knowledge search <question>` | search the added texts; `--k <n>` |
| `mercury memory audit` | who read or changed what; `--action <name>`, `--decision <name>`, `--limit <n>` |
| `mercury memory provider [status\|list]` | the external memory service |
| `mercury memory provider use <name>` | use one; `--force` also when it is not installed |
| `mercury memory provider off` | use none |
| `mercury memory-graph` | connections between memories; `--since <time>`, `--until <time>`, `--limit <n>`, `--top <n>`, `--dot`, `--json` |
| `mercury wiki init` | create the wiki |
| `mercury wiki status` | its state |
| `mercury wiki ingest <file\|->` | take in a document, `-` reads the standard input; `--name <text>`, `--instruction <text>` |
| `mercury wiki query "<question>"` | ask it; `--k <n>` |
| `mercury wiki lint` | check it; `--delta` only what changed, `--no-llm` without a model, `--json`; ends with 1 when something is wrong |
| `mercury learn [stats\|hints <task>\|playbooks]` | what Mercury learned from its runs; `--limit <n>`, `--json` |
| `mercury user-profile [show\|reflect]` | what Mercury knows about you, or learn from the last conversations |
| `mercury journey` | what happened over time; `--since <time>`, `--until <time>`, `--limit <n>`, `--kind <a,b>`, `--session <id>`, `--json` |

The commands under `memory` take `--ns <area>`, `--user <name>` and `--json`, those under `wiki` `--user <name>`.

## Automation

| Command | What it does |
|---|---|
| `mercury schedule [list]` | timed tasks |
| `mercury schedule add --when "<time>" <task>` | add one, for example `--when "every day at 9am"`; `--timezone <zone>`, `--deliver <platform:target>` |
| `mercury schedule edit <id>` | change it: `--when <time>`, `--timezone <zone\|default>`, `--name <text>`, `--task <text>`, `--deliver <platform:target>`, `--max-retries <n>` |
| `mercury schedule pause <id>` | stop it for now |
| `mercury schedule resume <id>` | continue |
| `mercury schedule run <id>` | run it now |
| `mercury schedule delete <id>` | delete it |
| `mercury timezone [show\|set <zone>\|clear]` | time zone of the timed tasks, for example `Europe/Berlin`; `--json` |
| `mercury workflow [list]` | workflows |
| `mercury workflow run <name> <input>` | run one |
| `mercury workflow edit <name> --description <text>` | change its description |
| `mercury workflow delete <name>` | delete one |
| `mercury team [list]` | teams of agents |
| `mercury team create <name>` | `--members "<role>:<goal>;<role>:<goal>"`, `--strategy coordinator\|pipeline\|debate`, `--desc <text>` |
| `mercury team show <name>` | members and way of working |
| `mercury team run <name> <task>` | let the team work; `--budget <n>`, `--approve` |
| `mercury team runs` | earlier runs; `--team <name>` |
| `mercury team delete <name>` | delete it |
| `mercury hooks [list\|events]` | your own commands at certain moments, and the moments there are |
| `mercury hooks add <name>` | `--event <event>`, `--command <command>`, `--no-approval`, `--disabled` |
| `mercury hooks run <name>` | try it |
| `mercury hooks remove <name> --force` | remove it |
| `mercury proactive [rules\|events\|digest]` | what Mercury does by itself |
| `mercury proactive emit <source> <kind>` | send an event; `--title <text>`, `--body <text>` |
| `mercury proactive flush` | send the collected messages now |
| `mercury proactive poll` | ask the sources now |
| `mercury proactive daemon` | one round of the companion |
| `mercury proactive briefing` | the morning briefing |

`schedule`, `team`, `memory`, `wiki`, `mcp`, `acp` and `lsp` work for another user with `--user <name>`.

## Connections

| Command | What it does |
|---|---|
| `mercury gateway [status]` | chat platforms and their state |
| `mercury gateway start` | start the chat platforms without the web server |
| `mercury gateway pending` | people who wait for permission to write to Mercury |
| `mercury gateway pair <code>` | give it; `--user <name>` says which user they are |
| `mercury mcp [status]` | starts the MCP servers that are on and shows their tools or errors |
| `mercury mcp presets` | prepared connections; `--json` |
| `mercury mcp enable <preset>` | switch one on; `--name <name>`; `--connect` also tests the connection |
| `mercury mcp disable <server>` | switch it off and keep its settings |
| `mercury mcp edit <server> --set <key=value,…>` | keys: `url`, `command`, `transport`, `trust`, `enabled`, `env.NAME`, `headers.NAME` |
| `mercury mcp remove <server>` | remove it |
| `mercury mcp serve` | offer the tools of Mercury to other programs |
| `mercury acp [info\|methods\|serve]` | connection to editors such as Zed and VS Code ([editor guide](../EDITOR_GUIDE.md)); `--json` |
| `mercury lsp [info\|methods\|serve]` | connection to editors through the language server protocol; `--json` |
| `mercury voice [presets\|status\|show]` | speech recognition and voices |
| `mercury voice install` | download the voice that works without a provider |
| `mercury voice remove` | delete it |
| `mercury voice use <stt\|tts> <preset>` | choose speech recognition (`stt`) or voice (`tts`) |
| `mercury import-agent [folder]` | take over memories, profile and skills from Hermes Agent, usually `~/.hermes`; `--user <name>` |

## Users, rights and safety

| Command | What it does |
|---|---|
| `mercury user [list]` | users |
| `mercury user add <name> <password>` | add one; `--admin` makes an administrator |
| `mercury user passwd <name> <password>` | new password |
| `mercury user role <name> <admin\|user>` | change the role |
| `mercury user delete <name>` | delete a user |
| `mercury token [list]` | API tokens |
| `mercury token create <name>` | make one; `--scopes <a,b>`, `--days <n>`, `--user <name>` |
| `mercury token revoke <id>` | take it back |
| `mercury perms [list\|show <name>]` | permission profiles; `--json` |
| `mercury audit [list]` | the audit log; `--actor <id>`, `--action <name>`, `--target <name>`, `--since <time>`, `--until <time>`, `--limit <n>`, `--offset <n>`, `--json` |
| `mercury audit verify` | check that nobody changed it |
| `mercury receipt <run>` | what a run did; `--json` |
| `mercury receipt list` | receipts; `--limit <n>`, `--offset <n>`, `--user <name>` |
| `mercury receipt verify <run>` | check a receipt; ends with 1 when it is not genuine |
| `mercury undo <run>` | take back the changes a run made to files; `--force` also for files changed since, `--json` |
| `mercury autonomy [list]` | trust each tool has earned; `--all`, `--json` |
| `mercury autonomy mode <off\|track\|enforce>` | whether that trust counts; a running server needs a restart |
| `mercury autonomy pin <tool> <level>` | fix the level of a tool |
| `mercury autonomy reset <tool>` | start again |
| `mercury secrets [backends\|list]` | places where secrets are kept, and references in the configuration |
| `mercury secrets get <reference>` | look one up; `--reveal` shows the value |
| `mercury secrets resolve` | check all references; `--config <file>` |
| `mercury security audit` | known weaknesses in packages, MCP servers and plugins; `--npm`, `--mcp`, `--plugins`, `--lockfile <file>`, `--json`; ends with 0 nothing found, 1 found, 2 not everything could be checked |

## Data and maintenance

| Command | What it does |
|---|---|
| `mercury config path` | where the configuration file is |
| `mercury config get [setting]` | show one setting or all |
| `mercury config set <setting> <value>` | change one |
| `mercury backup` | save everything; `--out <file>`, `--include-secrets`, `--json` |
| `mercury backup inspect <file>` | check a backup |
| `mercury import <file>` | bring a backup back; `--force` over existing data, `--json`; also `mercury restore` |
| `mercury sessions [list]` | conversations; `--limit <n>`, `--search <text>` |
| `mercury sessions rename <id> <title>` | new title |
| `mercury sessions export <id>` | save one; `--format json\|md`, `--out <file>` |
| `mercury sessions delete <id> --force` | delete one |
| `mercury sessions prune` | show what would be deleted; `--older-than <time>`, `--keep <n>`, `--empty`; with `--force` it deletes |
| `mercury profile [list\|current\|show <name>]` | separate installations with their own data |
| `mercury profile create <name>` | `--home <folder>`, `--desc <text>`, `--use` |
| `mercury profile use <name>` | change to one |
| `mercury profile remove <name> --force` | forget one; `--purge` also deletes its data |
| `mercury project [list\|current\|show <name>]` | separate data within one installation |
| `mercury project create <name>` | `--dir <folder>`, `--folder <a,b>`, `--desc <text>`, `--use` |
| `mercury project use <name>` | change to one |
| `mercury project remove <name> --force` | forget one; `--purge` also deletes its data |
| `mercury logs` | what happened lately; `--limit <n>`, `--since <time>`, `--until <time>`, `--json` |
| `mercury replay <run>` | the steps of a run |
| `mercury reliability slo` | how reliably the agents work; `--days <n>` |
| `mercury reliability record <run>` | keep a run for comparison; `--name <text>` |
| `mercury reliability recordings` | the kept runs |
| `mercury reliability replay <recording>` | compare with one |
| `mercury reliability chaos` | state of the artificial faults for tests |
| `mercury eval` | test tasks for the agent; `--tag <name>`, `--json`; ends with 1 when one fails |

## Commands in a conversation

You type them as a message: in the web interface, in the terminal and on the chat platforms. Rights and limits are the same everywhere.

| Command | What it does |
|---|---|
| `/help [topic]` | all commands, or a help topic |
| `/new` | start a new conversation |
| `/reset` | empty this conversation |
| `/model [code] [provider/model\|auto]` | show or change the model of this conversation; with `code`, your model for all work on code |
| `/pattern [name\|auto]` | show or change the way of reasoning |
| `/personality [name]` | show or change the personality |
| `/folder [name]` | show or choose the project folder |
| `/folder new <name> [git-address]` | create one, or fetch it with git |
| `/folder author <name> <address>` | name and address for changes saved with git |
| `/folder none` | work without a folder |
| `/code [plan\|ask\|auto\|off]` | how much Mercury may do in the project folder |
| `/changes [file\|all\|undo <file>\|undo all]` | what this conversation changed in the folder, or take it back |
| `/rollback [checkpoint]` | take back the last change to files; `/rollback list` shows all |
| `/retry` | answer the last message again |
| `/undo` | remove the last message and its answer |
| `/stop` | stop the work that is running |
| `/queue [list\|cancel <id>]` | messages that wait until Mercury has finished |
| `/compress` | shorten older messages to free space |
| `/usage` | tokens and costs of this conversation |
| `/insights [days]` | tokens and costs over time; administrators add `all` |
| `/skills [name]` | skills, or the text of one |
| `/<name of a skill>` | use this skill |
| `/tools` | groups of tools on this platform |
| `/approvals` | questions that wait for your answer |
| `/approve <id> [always]` | allow a step |
| `/deny <id>` | refuse it |
| `/memory [question]` | what Mercury keeps in mind, or search it |
| `/feedback good\|bad` | rate the last answer; Mercury learns from it |
| `/sessions [question]` | list or search earlier conversations |
| `/profile` | what Mercury knows about you |
| `/reflect` | learn from the last conversations |
| `/briefing` | the morning briefing |
| `/debug on\|off\|llm\|tool\|list\|resume <id>\|skip <id>` | stop before every step to look at it |
