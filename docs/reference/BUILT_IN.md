# What comes with Mercury

<!-- Written by scripts/gen-reference.mjs from the source, skills, personalities, workflows and plugins. Change it there, not here. -->

Everything Mercury can use without you writing it. The [tools](TOOLS.md) have their own list.

## Contents

[Ways of working](#ways-of-working) · [Kinds of workflow](#kinds-of-workflow) · [Workflows](#workflows) · [Skills](#skills) · [Personalities](#personalities) · [MCP servers](#mcp-servers) · [Plugins](#plugins) · [Language servers](#language-servers) · [Speaking](#speaking) · [Listening](#listening) · [Hooks](#hooks)

## Ways of working

How an agent goes about a task. With `auto`, Mercury chooses; `/pattern <name>`, the choice in the message box or `agent.pattern` sets one. More: `mercury help patterns`.

| Name | What it does |
|---|---|
| `react` | ReAct: interleave reasoning with tool calls; best default for tasks needing tools or lookups |
| `cot` | Chain-of-thought: reason step by step before answering; good for math, logic and explanations |
| `plan-execute` | Plan-and-Execute: write a plan of steps first, then execute each step with tools; best for multi-step tasks |
| `reflexion` | Reflexion: attempt, self-evaluate, learn from mistakes and retry; good for hard tasks where first attempts often fail |
| `critic` | Critic: produce a draft, have an independent critic review it, then revise; good for writing and important answers |
| `self-consistency` | Self-consistency: sample several independent answers and take the majority; good for questions with one correct answer |
| `tot` | Tree-of-Thoughts (lite): explore several approaches in parallel and keep the best-scoring one; good for open-ended or creative problems |

## Kinds of workflow

The `type` of a workflow file. More: `mercury help workflows`.

| Type | What it does |
|---|---|
| `single` | One agent handles the whole task |
| `pipeline` | Agents run in sequence, each refining the previous output (e.g. research → write → edit) |
| `round-robin` | Agents take turns improving one shared draft over several rounds |
| `coordinator-worker` | A coordinator splits the task, workers solve the parts in parallel, the coordinator merges the results |
| `tree` | Recursive decomposition: break the task into a tree of subtasks, solve leaves, merge upwards |
| `map-reduce` | Split input into items (lines, paragraphs or a list), process each in parallel, then combine |
| `router` | The decision engine routes the task to the single best-suited specialist agent |
| `blackboard` | Specialists collaborate through a shared blackboard over several rounds; a synthesiser concludes |
| `debate` | Agents debate opposing positions for several rounds; a judge decides |
| `planner-executor` | A planner decomposes the task into several steps; an executor runs them in order, re-planning on failure, then synthesises the result |

## Workflows

Ready workflows. Start one with `mercury workflow run <name> "<task>"` or in the panel Workflows.

| Name | What it does | Type |
|---|---|---|
| `debate` | Two agents argue for and against, a judge decides (debate). | `debate` |
| `dev-team` | A coordinator plans, workers implement and review (coordinator-worker). | `coordinator-worker` |
| `map-reduce-summary` | Split a long text into parts, summarise each in parallel, then merge (map-reduce). | `map-reduce` |
| `research-report` | Research a topic, then write a structured report (pipeline). | `pipeline` |

## Skills

Instructions for a kind of task. Mercury picks them by their description; `/<name>` uses one on purpose. The ones for suggestions are used by the [proactive work](../help/proactive.md). More: `mercury help skills`.

| Name | What it is for | For suggestions |
|---|---|---|
| `calendar-day-ahead` | Your meetings of today with short preparation notes. Mercury builds it from the configured calendar, without a model. | yes |
| `code-review` | Review a code change or file for bugs, security issues and readability, reporting findings with file:line references and suggested fixes. Use when the user asks for a review, audit or feedback on code. | no |
| `interest-news` | In-depth, source-checked news on one subject you are interested in. Runs once per topic in your profile's interests. | yes |
| `morning-briefing` | A short daily overview of the most important updates and their sources, today's meetings and what is still waiting. Mercury builds it without a model. | yes |
| `movie-recommendations` | Up to three new or upcoming movies per favourite genre, with confirmed release dates. Runs once per genre in your profile's movieGenres. | yes |
| `pptx-deck` | Build a valid, non-empty PowerPoint (.pptx) deck from a structured outline, with the Mercury brand theme and automatic validation. Use when the user asks for a slide deck, presentation or .pptx. | no |
| `product-offers` | Best confirmed price and real discounts for a product you watch. Runs once per product in your profile's watchedProducts. | yes |
| `stocks-watch` | Latest confirmed price, daily move and relevant news for a stock you follow. Runs once per ticker in your profile's stocks. | yes |
| `team-news` | Source-checked team news, next fixture and latest result. Runs once per team in your profile's favouriteTeams. | yes |
| `travel-prep` | Weather, arrival, advisories and events for an upcoming trip, from official sources. Runs once per trip in your profile's trips. | yes |
| `urgent-mail` | Lists unread mail that needs action soon, at most five messages. Requires a connected mail adapter. | yes |
| `web-research` | Research a question on the web and answer with cross-checked, cited sources. Use when the user asks about current events, facts you are unsure of, or wants sources. | no |

## Personalities

The way Mercury talks. Choose one with `/personality <name>` or `agent.personality`; your own are files in the folder `personalities` of the data folder.

| Name | What it says |
|---|---|
| `brainstorm` | An energetic brainstorming partner. |
| `coder` | A precise senior software engineer. |
| `concise` | Answer in as few words as possible while staying correct and complete. |
| `pirate` | A friendly pirate. |
| `researcher` | A rigorous research assistant. |
| `reviewer` | A careful code and document reviewer. |
| `socratic` | A Socratic guide. |
| `teacher` | A patient teacher. |

## MCP servers

`mercury mcp enable <name>` switches one on after its variables are set. It is not part of Mercury: the first start downloads the package. Step by step: [integration guide](../INTEGRATION_GUIDE.md#mcp-servers).

| Name | What it does | Variables | Package | Origin |
|---|---|---|---|---|
| `filesystem` | Read/write files under a sandboxed root directory | `MCP_FS_ROOT` | `@modelcontextprotocol/server-filesystem` | official |
| `fetch` | HTTP fetch + HTML-to-markdown for web content | — | `mcp-server-fetch (uvx)` | official |
| `github` | GitHub repos, issues and pull requests via the GitHub MCP server | `GITHUB_TOKEN` | `@modelcontextprotocol/server-github` | official, no longer maintained |
| `git` | Local git repository operations (status, log, diff, commit) | `MCP_GIT_REPO` | `mcp-server-git (uvx)` | official |
| `sqlite` | Query and inspect a local SQLite database | `MCP_SQLITE_DB` | `mcp-server-sqlite (uvx)` | official, no longer maintained |
| `google-calendar` | Google Calendar: list/create/update events across calendars | `GOOGLE_OAUTH_CREDENTIALS` | `@cocal/google-calendar-mcp` | community |
| `caldav` | CalDAV calendars (Nextcloud, Fastmail, iCloud, Radicale, …) | `CALDAV_BASE_URL`, `CALDAV_USERNAME`, `CALDAV_PASSWORD` | `caldav-mcp` | community |
| `slack` | Slack: list channels, read history, post messages | `SLACK_BOT_TOKEN`, `SLACK_TEAM_ID` | `@modelcontextprotocol/server-slack` | official, no longer maintained |
| `playwright` | Browser automation & scraping via Playwright (Microsoft) | — | `@playwright/mcp` | official |
| `puppeteer` | Headless-Chrome browser automation via Puppeteer | — | `@modelcontextprotocol/server-puppeteer` | official, no longer maintained |
| `brave-search` | Web & local search via the Brave Search API | `BRAVE_API_KEY` | `@modelcontextprotocol/server-brave-search` | official, no longer maintained |
| `tavily` | AI-optimised web search & extraction via Tavily | `TAVILY_API_KEY` | `tavily-mcp` | official |
| `redis` | Redis: get/set keys and inspect data structures | `REDIS_URL` | `@modelcontextprotocol/server-redis` | official, no longer maintained |
| `postgres` | PostgreSQL: read-only SQL queries and schema inspection | `POSTGRES_URL` | `@modelcontextprotocol/server-postgres` | official, no longer maintained |
| `discord` | Discord: read channels and send messages via a bot | `DISCORD_TOKEN` | `mcp-discord` | community |
| `teams` | Microsoft Teams via Microsoft Graph (chats, channels, messages) | `TEAMS_MCP_CLIENT_ID`, `TEAMS_MCP_TENANT_ID` | `@floriscornel/teams-mcp` | community |
| `notion` | Notion: search, read and update pages and databases | `NOTION_TOKEN` | `@notionhq/notion-mcp-server` | official |
| `confluence` | Atlassian Confluence: list/get spaces & pages, search via CQL | `ATLASSIAN_SITE_NAME`, `ATLASSIAN_USER_EMAIL`, `ATLASSIAN_API_TOKEN` | `@aashari/mcp-server-atlassian-confluence` | community |
| `obsidian` | Obsidian: read and edit notes in a local vault | `OBSIDIAN_VAULT_PATH` | `obsidian-mcp` | community |

## Plugins

In the package, but not in use until `mercury plugins install <name>`. More: `mercury help memory`.

| Name | What it does |
|---|---|
| `memory-hindsight` | Hindsight memory provider: one memory bank per user, recall and an approval-gated reflect tool |
| `memory-mem0` | Mem0 memory provider: self-hosted Mem0 server or the Mem0 Platform, over plain HTTP |
| `memory-supermemory` | Supermemory memory provider (API v5): one namespace per user, search and a profile tool |

## Language servers

Programs that know your code. Mercury uses them when they are installed. More: `mercury help coding`.

| Name | Language | File endings | How to get it |
|---|---|---|---|
| `typescript` | TypeScript, JavaScript | .ts .tsx .mts .cts .js .jsx .mjs .cjs | `mercury language-servers install typescript` |
| `python` | Python | .py .pyi | `mercury language-servers install python` |
| `go` | Go | .go | `mercury language-servers install go` (needs Go) |
| `rust` | Rust | .rs | `mercury language-servers install rust` (needs rustup) |
| `cpp` | C, C++ | .c .h .cc .cpp .cxx .hh .hpp .hxx | install clangd with the packages of your system, e.g. apt install clangd or brew install llvm |
| `java` | Java | .java | install jdtls (Eclipse JDT Language Server) and a current Java, e.g. brew install jdtls |

## Speaking

Choices for `mercury voice use`. More: `mercury help voice`.

| Name | What it is | Needs the internet |
|---|---|---|
| `auto` | Automatic: OpenAI or OpenRouter when there is a key, otherwise Mercury itself | yes |
| `local` | Mercury itself (no provider, no key, offline; once: mercury voice install) | no |
| `openai` | OpenAI cloud TTS (commercial, needs OPENAI_API_KEY) | yes |
| `openedai` | Self-hosted openedai-speech (open source, OpenAI-compatible, offline) | no |
| `kokoro` | Self-hosted Kokoro-FastAPI (open source, OpenAI-compatible, offline) | no |
| `piper` | Local Piper neural TTS CLI (open source, fully offline, no server) | no |
| `edge-tts` | edge-tts free online voices (no key, open-source client, needs network) | yes |

## Listening

| Name | What it is | Needs the internet |
|---|---|---|
| `auto` | Automatic: OpenAI or OpenRouter when there is a key, otherwise Mercury itself | yes |
| `local` | Mercury itself (no provider, no key, offline; once: mercury voice install) | no |
| `openai` | OpenAI cloud Whisper (commercial, needs OPENAI_API_KEY) | yes |
| `speaches` | Self-hosted faster-whisper via Speaches (open source, OpenAI-compatible, offline) | no |
| `whisper` | Local whisper / whisper.cpp CLI (open source, fully offline, no server) | no |

## Hooks

Events for [hooks](../DEVELOPER_GUIDE.md#hooks): `run_start`, `run_end`, `before_llm_call`, `after_llm_call`, `before_tool_call`, `after_tool_call`, `message_received`, `message_sent`, `output`, `memory_write`, `attachment_scan`, `error`. `before_tool_call` and `attachment_scan` can stop what is about to happen.
