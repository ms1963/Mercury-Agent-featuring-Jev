# Configuration reference

<!-- Written by scripts/gen-reference.mjs from packages/core/src/config/schema.ts and scripts/docs/settings.txt. Change it there, not here. -->

All 447 settings with their values and defaults. How to work with the configuration (files, order, profiles, secrets) is in the [administration guide](../ADMIN_GUIDE.md#configuration).

A setting is written in `config.yaml` in the levels its name shows: `server.port` is `port` below `server`. `<name>` stands for a name you choose, `[]` for the entries of a list. A default of — means: not set.

| You want to | Command |
|---|---|
| see the value of a setting | `mercury config get server.port` |
| change it | `mercury config set server.port 8080` |
| see the whole configuration that is in use | `mercury config get` |
| find the file | `mercury config path` |
| go back to the default | delete the line in the file |
| check the file | `mercury doctor`; a mistake in the file also stops the start with a message that names the setting |
| set it only for one start | `MERCURY__server__port=8080 mercury serve` |

A running server reads the file only when it starts, except for changes made in the web interface or through the [HTTP API](HTTP_API.md): they are in use at once where this is possible, and the interface says where a restart is needed.

## Sections

[General](#general) · [server](#server) · [auth](#auth) · [llm](#llm) · [router](#router) · [budgets](#budgets) · [decision](#decision) · [agent](#agent) · [memory](#memory) · [skills](#skills) · [reflection](#reflection) · [tools](#tools) · [mcp](#mcp) · [gateway](#gateway) · [scheduler](#scheduler) · [attachments](#attachments) · [voice](#voice) · [security](#security) · [verification](#verification) · [reliability](#reliability) · [profile](#profile) · [proactive](#proactive) · [observability](#observability) · [replay](#replay) · [wiki](#wiki) · [addins](#addins) · [permissions](#permissions) · [learning](#learning) · [composition](#composition) · [workflows](#workflows) · [evals](#evals) · [bundles](#bundles) · [teams](#teams) · [moa](#moa) · [selfExtension](#selfextension) · [secrets](#secrets) · [autonomy](#autonomy) · [plugins and hooks](#plugins-and-hooks)

## General

| Setting | Values | Default | What it does |
|---|---|---|---|
| `dataDir` | text | empty | Folder for the database, workspaces, skills and all other data. Empty: `~/.mercury`, or the folder in `MERCURY_HOME`. Everything else in this list that says "in the data folder" means this one. |
| `locale` | text | `en` | Language of the interface and of messages that Mercury writes itself, for example `en` or `de`. Each user can choose another one. |
| `logLevel` | `debug`, `info`, `warn`, `error`, `silent` | `info` | How much goes into the log. |
| `debug` | `true`, `false` | `false` | Writes more about what happens inside, and shows causes of errors to the caller. Only for finding errors. |

## server

The web server behind the interface and the HTTP API.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `server.host` | text | `0.0.0.0` | Address the server listens on. `127.0.0.1` allows only this computer. |
| `server.port` | number | `3000` | Port the server listens on. |
| `server.publicUrl` | text | — | Address under which people reach Mercury from outside, such as `https://mercury.example.com`. Chat adapters need it to check signatures (SMS) and to print the right webhook address (Discord). |
| `server.rateLimit.windowMs` | number | `60000` | Length of the period in which requests are counted, in ms. |
| `server.rateLimit.max` | number | `300` | Requests to `/api` one IP address may send in this period; more get the answer 429. |
| `server.maxBodyBytes` | number | `31457280` | Largest request in bytes. Uploads in conversations must fit in here, too. |
| `server.trustProxy` | `true`, `false` or text or number | `false` | Believe the `X-Forwarded-*` headers. Switch it on only behind a reverse proxy of your own; otherwise a client could pretend to be another address and escape the rate limit. |
| `server.maxConcurrentAgents` | whole number, from 1 | `8` | Agents that may answer at the same time over the web interface and the API, for all users together. Further messages wait in line. |

## auth

| Setting | Values | Default | What it does |
|---|---|---|---|
| `auth.tokenTtlHours` | number | `168` | How long a sign-in lasts, in hours. |
| `auth.allowRegistration` | `true`, `false` | `true` | May people create an account themselves? The very first account can always be created, and it becomes administrator. |
| `auth.apiTokenMaxTtlDays` | whole number, from 0 | `365` | Longest life of an API token in days. Tokens made without an end get this one. `0` means no limit. |

## llm

Providers and models. The integration guide lists the providers with their addresses and keys.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `llm.defaultModel` | text | `auto` | Model for everything that does not name another one, written `provider/model`. `auto` leaves the choice to the router. |
| `llm.providers` | names with entries | empty | The providers, each under a name you choose. |
| `llm.providers.<name>.type` | text | — | Kind of provider: `openai`, `anthropic`, `openrouter`, `chatllm`, `ollama`, `lmstudio` or `openai-compatible`. Required. |
| `llm.providers.<name>.baseUrl` | text | — | Address of the service. Needed for `openai-compatible`; the others know theirs. |
| `llm.providers.<name>.apiKey` | text | — | The key itself. Better use `apiKeyEnv`, so that no key is in this file. |
| `llm.providers.<name>.apiKeyEnv` | text | — | Name of the environment variable that holds the key. |
| `llm.providers.<name>.headers` | names with text | — | Further HTTP headers for each request to this provider. |
| `llm.providers.<name>.enabled` | `true`, `false` | `true` | `false` takes the provider out of use and keeps its settings. |
| `llm.models` | list of entries | empty list | The models, one entry each. A model that is not listed can be used as well; Mercury then assumes usual values for it. |
| `llm.models[].id` | text | — | `provider/model`, for example `openai/gpt-4o-mini`. |
| `llm.models[].displayName` | text | — | Name shown in lists. |
| `llm.models[].params` | names with any value | — | Fields for each request to this model, for example `{ temperature: 0.7, top_p: 0.9 }`. `temperature: null` sends none, which some models require. |
| `llm.models[].tags` | list of text | empty list | What the model is good at, such as `code`, `reasoning`, `fast`, `cheap`, `vision`, `private`. The router prefers models whose tags fit the task. |
| `llm.models[].quality` | number, 0 to 1 | `0.5` | How good the model is, from 0 to 1. The router uses it. |
| `llm.models[].costPer1MInput` | number | `0` | US dollars for a million input tokens. Costs, budgets and the router depend on it. |
| `llm.models[].costPer1MOutput` | number | `0` | US dollars for a million output tokens. |
| `llm.models[].costPer1MCached` | number, from 0 | — | US dollars for a million input tokens that the provider took from its cache. Unset: a tenth of the input price for Claude, the full price for others. |
| `llm.models[].latencyMs` | number | `1000` | Usual time until the answer begins, in ms. The router uses it. |
| `llm.models[].contextWindow` | number | `8192` | Tokens the model can take in at once. Mercury shortens long conversations so that they fit. |
| `llm.models[].maxOutputTokens` | whole number, from 0 | — | Longest answer in tokens. Unset: the provider decides. |
| `llm.models[].tools` | `true`, `false` | `true` | Can the model call tools itself? With `false`, Mercury describes the tools in the text (see `agent.textReactFallback`). |
| `llm.models[].vision` | `true`, `false` | `false` | Can the model see images? |
| `llm.models[].audio` | `true`, `false` | `false` | Can the model hear audio? |
| `llm.models[].json` | `true`, `false` | `true` | Says that the model can answer in JSON. Kept as information; Mercury does not use it. |
| `llm.models[].lane` | `local`, `frontier`, `default` | `default` | Place in the choice by cost: `local` for models on own hardware that cost nearly nothing, `frontier` for expensive strong ones, `default` for the rest. |
| `llm.models[].enabled` | `true`, `false` | `true` | `false` takes the model out of use and keeps its entry. |
| `llm.retries` | number | `2` | How often a request is repeated after a passing error, before another model is tried. |
| `llm.timeoutMs` | number | `120000` | Longest time for one request in ms. For an answer that arrives piece by piece it is the longest pause; in total the answer may take ten times as long. |
| `llm.retryBackoffMs` | number | `500` | Pause before the first repetition in ms. It doubles with each further one. |
| `llm.retryJitter` | number, 0 to 1 | `0.5` | Random share added to each pause, so that many requests do not come back at the same moment. |
| `llm.circuitBreaker.enabled` | `true`, `false` | `true` | Leave out a model for a while when it keeps failing with passing errors (429, 5xx, network). Errors in the request itself do not count. |
| `llm.circuitBreaker.failureThreshold` | whole number, from 0 | `5` | Failures within `windowMs` after which the model is left out. |
| `llm.circuitBreaker.cooldownMs` | whole number, from 0 | `30000` | How long it is left out before one trial request, in ms. |
| `llm.circuitBreaker.halfOpenSuccesses` | whole number, from 0 | `1` | Trial requests that must succeed before the model is used normally again. |
| `llm.circuitBreaker.windowMs` | whole number, from 0 | `60000` | Period in which failures are counted, in ms. |
| `llm.fallback` | list of entries | empty list | Models to try in this order when the chosen one is not available: unknown model, missing or wrong key, no connection, rate limit, overload. Errors in the request itself (too long, not allowed) do not lead to another model. Command: `mercury fallback`. |
| `llm.fallback[].provider` | text | — | Provider of this step. |
| `llm.fallback[].model` | text | — | Model of this step. |
| `llm.fallback[].baseUrl` | text | — | Other address for this step only. |
| `llm.routing` | list of entries | empty list | Fixed choice of a model by kind of task. The entry whose criteria all fit and that names the most of them wins. Command: `mercury route`. |
| `llm.routing[].provider` | text | — | Provider of this entry. |
| `llm.routing[].model` | text | — | Model of this entry. |
| `llm.routing[].criteria` | list of text | empty list | Kinds of task: `general`, `code`, `reasoning`, `fast`, `cheap`, `vision`, `local`, `private`. An empty list or `default` fits everything. |
| `llm.default.provider` | text | — | Other way to write `llm.defaultModel`: the provider. Counts only while `llm.defaultModel` is `auto`. |
| `llm.default.model` | text | — | The model that belongs to it. |
| `llm.fallbacks` | list of entries | empty list | Other name for `llm.fallback`. Counts only while `llm.fallback` is empty. |
| `llm.fallbacks[].provider` | text | — | Provider of this step. |
| `llm.fallbacks[].model` | text | — | Model of this step. |
| `llm.fallbacks[].baseUrl` | text | — | Other address for this step only. |

## router

How Mercury chooses a model when none is named and `llm.defaultModel` is `auto`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `router.enabled` | `true`, `false` | `true` | Apply `router.rules` also when `llm.defaultModel` names a model. With `auto` the router always chooses, whatever is set here. |
| `router.weights.quality` | number | `1` | Weight of `quality`. |
| `router.weights.cost` | number | `0.3` | Weight of a low price. |
| `router.weights.latency` | number | `0.2` | Weight of a short waiting time. |
| `router.rules` | list of entries | empty list | Fixed rules, looked at first. The first one that fits decides. |
| `router.rules[].match` | text | — | Regular expression the task must match; upper and lower case do not matter. |
| `router.rules[].tags` | list of text | — | Tags the task must have, for example `code` or `vision`. |
| `router.rules[].model` | text | — | Model that is then used. |
| `router.fallback` | list of text | empty list | Models to try afterwards, as `provider/model`. `llm.fallback` is the newer way. |
| `router.useDecisions` | `true`, `false` | `true` | Let the decision policy choose among the best candidates. |
| `router.topK` | number | `3` | How many candidates it gets. |
| `router.economics.enabled` | `true`, `false` | `true` | Take the cheapest model that is good enough for the task. `false`: only the weights count. |
| `router.economics.localLaneMaxDifficulty` | number, 0 to 1 | `0.55` | Up to this estimated difficulty (0 to 1) a task counts as simple and may go to a model of the lane `local`. |
| `router.economics.qualityMargin` | number, 0 to 1 | `0` | How far `quality` of a model must lie above the estimated difficulty. |

## budgets

Limits for tokens and money. Command: `mercury budget`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `budgets.enabled` | `true`, `false` | `true` | Apply the limits. |
| `budgets.adminBypass` | `true`, `false` | `true` | Limits do not hold for administrators. |
| `budgets.rules` | list of entries | empty list | Limits per user, model and period. |
| `budgets.rules[].user` | text | `*` | User id, or `*` for each user. |
| `budgets.rules[].model` | text | `*` | Model id, or `*` for all models. |
| `budgets.rules[].period` | `daily`, `monthly` | `daily` | Day or month, by UTC. |
| `budgets.rules[].maxTokens` | number | — | Most tokens in this period. |
| `budgets.rules[].maxCost` | number | — | Most US dollars in this period. |
| `budgets.perTask.enabled` | `true`, `false` | `true` | Apply the limits for a single task. |
| `budgets.perTask.maxCost` | number, from 0 | — | Most US dollars one task may cost. Unset: no limit. |
| `budgets.perTask.maxTokens` | number, from 0 | — | Most tokens one task may use. Unset: no limit. |
| `budgets.perTask.onExceed` | `escalate`, `halt` | `escalate` | What happens at the limit: `halt` stops, `escalate` stops and asks a person. |
| `budgets.perTask.projectedSteps` | whole number, from 0 | `6` | Steps Mercury assumes for a task when it estimates what the task will cost. |

## decision

The policy that answers small questions while an agent works: which model, which pattern, is this call safe, is this text an attack? See the help topic `decisions`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `decision.provider` | `auto`, `jev`, `llm` | `auto` | `jev` (a small model made for such questions, through OpenRouter), `llm` (the normal model) or `auto`: Jev when there is a key for OpenRouter, otherwise the normal model. |
| `decision.jev.model` | text | `typesafe/jev-1.16` | Name of the Jev model at OpenRouter. |
| `decision.jev.baseUrl` | text | `https://openrouter.ai/api/v1` | Address of the service. |
| `decision.jev.apiKeyEnv` | text | `OPENROUTER_API_KEY` | Variable that holds the key. When it is empty, the key of a configured OpenRouter provider is used. |
| `decision.jev.timeoutMs` | number | `20000` | Longest time for one decision in ms. |
| `decision.llmModel` | text | `auto` | Model for decisions with `llm`. `auto`: the default model. |
| `decision.thresholds.injection` | number | `0.7` | From this probability on a text counts as an attempt to give the agent orders. The highest value of all parts of the text counts. |
| `decision.thresholds.toolApproval` | number | `0.8` | From this probability on a call counts as harmless and runs without a question, where the approval mode allows that. |
| `decision.thresholds.triageReview` | number | `0.8` | Below this confidence an incoming message is put aside for a person. |
| `decision.thresholds.retry` | number | `0.6` | From this probability on the pattern `reflexion` tries once more. |
| `decision.thresholds.answerQuality` | number | `0.5` | Below this value Mercury counts an answer as not good when it looks back. |
| `decision.use.routing` | `true`, `false` | `true` | Use the policy to choose the model. |
| `decision.use.patternSelection` | `true`, `false` | `true` | Use it to choose the way of working (`agent.pattern: auto`). |
| `decision.use.toolGate` | `true`, `false` | `true` | Use it to judge calls of tools. |
| `decision.use.injection` | `true`, `false` | `true` | Use it to find attacks in texts. |
| `decision.use.triage` | `true`, `false` | `true` | Use it to sort incoming messages. |
| `decision.use.reflection` | `true`, `false` | `true` | Use it to judge results. |

## agent

| Setting | Values | Default | What it does |
|---|---|---|---|
| `agent.pattern` | text | `react` | Way of working when none is named: `react` (act, look, act again), `cot` (think, then answer), `plan-execute`, `reflexion`, `critic`, `self-consistency`, `tot`, or `auto` (the decision policy chooses). |
| `agent.maxIterations` | number | `12` | Most steps for one message. With a project folder, `tools.projectFolders.maxIterations` counts. |
| `agent.maxSubagents` | number | `3` | Subagents one agent may have at the same time. |
| `agent.maxDepth` | number | `2` | How deep subagents may start further ones. |
| `agent.personality` | text | `default` | Personality when none is chosen. |
| `agent.temperature` | number | `0.3` | How freely the model writes, from 0. A `temperature` in `params` of the model counts more. |
| `agent.textReactFallback` | `true`, `false` | `true` | Describe tools in the text for models that cannot call them. |
| `agent.nudgeEvery` | number | `8` | After this many turns of a conversation, Mercury reminds the model to consider whether something is worth remembering or worth a skill. `0`: never. |
| `agent.compression.threshold` | number | `0.75` | Share of the context window from which older messages are summarised. It starts earlier when `maxOutputTokens` of the model needs more room. |
| `agent.compression.keepLast` | number | `6` | Newest messages that are never summarised. |
| `agent.toolTimeoutMs` | number | `60000` | Longest time for one call of a tool in ms, unless the tool has its own limit. |

## memory

What Mercury remembers about people and work. See the help topic `memory`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `memory.memoryCharLimit` | number | `2200` | Largest size of `MEMORY.md` in characters. |
| `memory.userCharLimit` | number | `1375` | Largest size of `USER.md` in characters. |
| `memory.recallK` | number | `5` | Remembered facts added to a message. |
| `memory.embeddings.provider` | `hash`, `openai`, `ollama` | `hash` | How texts are compared: `hash` works without a service, `openai` and `ollama` understand meaning better. |
| `memory.embeddings.model` | text | `text-embedding-3-small` | Model for `openai` and `ollama`. |
| `memory.embeddings.dims` | number | `256` | Length of the vectors. It must fit the model. |
| `memory.embeddings.baseUrl` | text | — | Other address of the service. |
| `memory.governance.mode` | `off`, `soft`, `strict` | `off` | `off`: no checks. `soft`: personal data is masked and each access is logged. `strict`: also rejects what the rules forbid. |
| `memory.governance.enforcePolicy` | `true`, `false` | `false` | Ask the policies (`memory.read`, `memory.write`) for each access. |
| `memory.governance.pii.detect` | `true`, `false` | `true` | Look for personal data (mail address, phone, card number, US social security number, IP address) in what is stored. |
| `memory.governance.pii.redact` | `true`, `false` | `true` | Replace it by placeholders. |
| `memory.governance.pii.block` | `true`, `false` | `false` | Reject such an entry instead. Only with `strict`. |
| `memory.retention.ttlDays` | number | `0` | Delete facts after this many days. `0`: never. |
| `memory.retention.maxItemsPerNamespace` | number | `0` | Most facts per user and namespace; the oldest go first. `0`: no limit. |
| `memory.namespaces.default` | text | `default` | Namespace when none is named. |
| `memory.namespaces.allowed` | list of text | empty list | Namespaces that may be used with `strict`. Empty: all. |
| `memory.knowledge.enabled` | `true`, `false` | `false` | Use the knowledge base: documents you add, from which Mercury quotes. |
| `memory.knowledge.chunkChars` | number | `900` | Size of the pieces a document is cut into, in characters. |
| `memory.knowledge.chunkOverlap` | number | `120` | Characters that neighbouring pieces share. |
| `memory.knowledge.recallK` | number | `4` | Pieces added to a message. |
| `memory.knowledge.maxIngestBytes` | number | `10000000` | Largest document in bytes. |
| `memory.knowledge.ingestDir` | text | empty | Folder on the server from which documents may be added over HTTP by their path. Empty: not at all. The command line is not restricted. |
| `memory.external.provider` | text | `none` | External memory service: `none`, `mem0`, `hindsight`, `supermemory` or the name of a plugin. Only one at a time. |
| `memory.external.redactPii` | `true`, `false` | `true` | Mask personal data in what goes there. Keys and passwords are always removed. |
| `memory.external.maxRecall` | whole number, from 0 | `3` | Most entries of the service added to a message. |
| `memory.external.timeoutMs` | whole number, from 100 | `5000` | Longest time for one request to it in ms, at least 100. |
| `memory.external.prefetch` | `true`, `false` | `true` | Ask the service before each answer. |
| `memory.external.syncTurns` | `true`, `false` | `false` | Send each finished turn there, if the service supports it. |
| `memory.external.retryQueueMax` | whole number, from 0 | `100` | Failed writes that wait for a second attempt. |
| `memory.external.retryDelayMs` | whole number, from 0 | `2000` | Pause before this attempt in ms. |
| `memory.external.allowPrivateNetworks` | `true`, `false` | `false` | Allow a service on this computer or in the local network. |
| `memory.external.allowedHosts` | list of text | empty list | Hosts the service may use, such as `api.mem0.ai` or `*.example.com`. Empty: every public host. With a list, redirects are not followed. |

## skills

Written instructions for kinds of tasks. See the help topics `skills` and `distilling`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `skills.dirs` | list of text | empty list | Further folders with skills. |
| `skills.autoCreate` | `true`, `false` | `true` | Write a skill by itself after a successful longer task. Only in runs of administrators, because skills hold for everybody. |
| `skills.minToolCallsForSkill` | number | `4` | Calls of tools a task must have had for that. |
| `skills.distill.enabled` | `true`, `false` | `true` | Make skills with parameters from the steps of successful runs, and use approved ones again. |
| `skills.distill.autoApprove` | `true`, `false` | `false` | Use such skills without approval. |
| `skills.distill.minToolCalls` | whole number, from 0 | `2` | Calls of tools a run must have had. |
| `skills.distill.matchMinSimilarity` | number, 0 to 1 | `0.3` | How similar a task must be to use such a skill, from 0 to 1. |
| `skills.distill.dedupMinSimilarity` | number, 0 to 1 | `0.6` | From this similarity on a new one counts as a new version of an existing one. |
| `skills.distill.minRunsBeforeRetire` | whole number, from 0 | `5` | Uses before one can be taken out of use automatically. |
| `skills.distill.retireBelowSuccessRate` | number, 0 to 1 | `0.5` | Below this share of success it is taken out of use. |
| `skills.distill.maxSkills` | whole number, from 0 | `500` | Most of them kept; the oldest unused ones go first. |

## reflection

| Setting | Values | Default | What it does |
|---|---|---|---|
| `reflection.enabled` | `true`, `false` | `true` | Look back at each finished run. |
| `reflection.lessons` | `true`, `false` | `true` | Write down what was learned. |
| `reflection.userModel` | `true`, `false` | `true` | Write down preferences of the user. |

## tools

What an agent may use and when it must ask. See the help topics `tools` and `security`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `tools.disabled` | list of text | empty list | Tools that are off, by name. Counts more than everything else. |
| `tools.enabled` | list of text | empty list | Tools that are on although their toolset is off. |
| `tools.toolsets` | names with `true`, `false` | empty | Toolsets on or off, for example `browser: false`. |
| `tools.loading` | `all`, `auto`, `on-demand` | `all` | What the model gets with every step: `all` descriptions, only those of everyday work with `on-demand` (it looks up the others), or `auto`: on demand when that leaves out at least 5,000 tokens and the model can work with it. See [tools](../help/tools.md#how-tools-are-loaded). Command: `mercury tools loading`. |
| `tools.alwaysLoaded` | list of text | empty list | Tools or toolsets that are never left out, in addition to those of everyday work, for example `["rss_read", "git"]`. Command: `mercury tools keep`. |
| `tools.platforms` | names with entries | empty | Settings for single platforms, by name (`telegram`, `web`, `cli` …). |
| `tools.platforms.<name>.disabledToolsets` | list of text | empty list | Toolsets that are off on this platform. |
| `tools.approvals.mode` | `manual`, `auto`, `smart`, `deny` | `manual` | Who decides about calls that need approval: `manual` asks the person, `smart` lets the decision policy pass harmless ones, `auto` allows them, `deny` refuses them. |
| `tools.approvals.permissionMode` | `plan`, `default`, `auto-edit`, `yolo` | `default` | Coarse rule before all others: `plan` only reads, `default` changes nothing, `auto-edit` changes files without a question, `yolo` allows everything except the commands that are always forbidden (see the administrator guide). |
| `tools.approvals.timeoutMs` | whole number, from 0 | `60000` | How long a question waits for an answer in ms. |
| `tools.approvals.noHandlerTimeoutMs` | whole number, from 0 | `60000` | The same where nobody can answer and `unattended` is `wait`. |
| `tools.approvals.unattended` | `gate`, `deny`, `wait` | `gate` | When nobody can answer: `gate` lets the decision policy pass harmless calls and refuses the rest, `deny` refuses all, `wait` waits for an answer over the API. |
| `tools.approvals.apiAnswerablePlatforms` | list of text | `["web"]` | Platforms whose questions are answered over the HTTP API, as the web interface does. Chat platforms where a person can answer need no entry. |
| `tools.approvals.toolStates` | names with `green`, `yellow`, `red` | empty | Traffic light per tool: `green` always runs, `yellow` always asks, `red` never runs. Without an entry the tools of the toolset `exec` and `delete_file` are red and all others green. |
| `tools.approvals.rules` | list of entries | empty list | Rules for calls that need approval, looked at from top to bottom; the first one that fits decides. |
| `tools.approvals.rules[].tool` | text | — | Name of the tool; `*` stands for any characters. |
| `tools.approvals.rules[].toolset` | text | — | Toolset of the tool. |
| `tools.approvals.rules[].risk` | `safe`, `moderate`, `dangerous` | — | Risk level of the tool. |
| `tools.approvals.rules[].appliesTo` | `all`, `non-admin`, `admin` | `non-admin` | For whom the rule holds. |
| `tools.approvals.rules[].decision` | `allow`, `deny`, `gate`, `ask` | — | `allow` runs, `deny` refuses, `gate` asks the decision policy, `ask` asks a person. |
| `tools.codeExecution.approval` | `ask`, `allow`, `deny` | `ask` | Tools that run code (`execute_code`, `run_python`, `run_shell_script`, `terminal`, `process_start`): `ask` a person, `allow` or `deny`. |
| `tools.codeExecution.timeoutMs` | whole number, from 0 | `120000` | How long this question waits in ms. |
| `tools.hostAccess.nonAdmin` | `approve`, `deny`, `allow` | `approve` | Tools that reach the computer itself, used by people who are not administrators: `approve` needs the yes of an administrator, `deny` refuses, `allow` treats them like any other tool. |
| `tools.jail.roots` | list of text | empty list | Folders in which file tools may work. Empty: the workspace of the user, on the command line the current folder. Project folders on this computer must lie inside, too. |
| `tools.jail.allowOutside` | `true`, `false` | `false` | Allow all other folders as well. |
| `tools.projectFolders.image` | text | `auto` | Container image for project folders. `auto` builds one with git, Node.js, Python, a C compiler and ripgrep on first use, which takes a few minutes. |
| `tools.projectFolders.memory` | text | `4g` | Memory of such a container. |
| `tools.projectFolders.cpus` | number, from 0 | `2` | Processors of such a container. |
| `tools.projectFolders.maxIterations` | whole number, from 0 | `100` | Most steps for one message in a conversation with a project folder. |
| `tools.projectFolders.model` | text | empty | Model for conversations with a project folder. Empty: the default model. A model chosen by the user counts more. |
| `tools.codeMode.default` | `plan`, `ask`, `auto`, `off` | `ask` | Mode of a new conversation with a project folder: `plan` reads and writes a plan, `ask` asks before it changes something, `auto` works alone, `off` is a normal conversation. |
| `tools.codeMode.extraTools` | list of text | empty list | Tools or toolsets offered in addition to those for work on code, for example `browser`. |
| `tools.codeMode.finishCheck` | `true`, `false` | `true` | Remind the model when it wants to finish without having tested changed files. |
| `tools.codeMode.approvalTimeoutMs` | whole number, from 0 | `900000` | How long a question to the user waits in ms. |
| `tools.codeMode.shellUndo.enabled` | `true`, `false` | `true` | Make changes that shell commands made to files reversible. |
| `tools.codeMode.shellUndo.maxFiles` | whole number, from 0 | `10000` | Only for projects with at most this many files. |
| `tools.codeMode.shellUndo.maxMb` | number, from 0 | `200` | Only for projects of at most this size in MB. |
| `tools.codeMode.ownCopies.enabled` | `true`, `false` | `true` | Give each subagent that changes files its own copy of the project, when several work at once. |
| `tools.codeMode.ownCopies.maxFiles` | whole number, from 0 | `50000` | Only for projects with at most this many files; larger ones share one folder. |
| `tools.codeMode.ownCopies.maxMb` | number, from 0 | `1000` | Only for projects of at most this size in MB. |
| `tools.codeMode.languageServers.enabled` | `true`, `false` | `true` | Use language servers: find definitions and uses, rename, show errors right after a change. |
| `tools.codeMode.languageServers.afterEdit` | `true`, `false` | `true` | Add the errors a change brought to its result. |
| `tools.codeMode.languageServers.trust` | `true`, `false` | `false` | On the own computer, also start servers that run build scripts of the project (Rust, Java) in the modes `plan` and `ask`. |
| `tools.codeMode.languageServers.idleMinutes` | number, from 0 | `10` | Stop a server after this many minutes without a question. |
| `tools.codeMode.languageServers.maxRunning` | whole number, from 0 | `4` | Servers running at the same time, for all users together. |
| `tools.codeMode.languageServers.servers` | names with entries | empty | Other command for a known language, or a further language. |
| `tools.codeMode.languageServers.servers.<name>.command` | list of text | — | Command and arguments as a list, for example `["phpactor", "language-server"]`. |
| `tools.codeMode.languageServers.servers.<name>.extensions` | list of text | — | File name endings that belong to it, for example `["php"]`. |
| `tools.codeMode.languageServers.servers.<name>.enabled` | `true`, `false` | — | `false` switches this language off. |
| `tools.terminal.backend` | text | `auto` | Where shell commands run: `docker` in a container, `local` on this computer, `ssh` on another one, `auto` in a container when Docker answers and otherwise not at all. Plugins can add names. |
| `tools.terminal.dockerImage` | text | `node:22-slim` | Container image for shell commands. |
| `tools.terminal.ssh.host` | text | — | Computer for `ssh`. |
| `tools.terminal.ssh.user` | text | — | User name there. |
| `tools.terminal.ssh.keyPath` | text | — | File with the private key. |
| `tools.terminal.timeoutMs` | number | `60000` | Longest time for a command in ms. The model may ask for up to 10 minutes. |
| `tools.terminal.envPassthrough` | list of text | empty list | Names of environment variables that commands may see. Usually they see none that could hold a key. `["*"]` passes all; not recommended. |
| `tools.web.searchProvider` | `duckduckgo`, `searxng`, `brave` | `duckduckgo` | Service for web search. `searxng` needs `searxngUrl`, `brave` needs the variable `BRAVE_API_KEY`. |
| `tools.web.searxngUrl` | text | — | Address of a SearXNG server. |
| `tools.web.braveUrl` | text | `https://api.search.brave.com` | Address of the Brave Search API. Change it for a service that speaks the same API. |
| `tools.web.allowPrivateNetworks` | `true`, `false` | `false` | Allow web tools to open addresses in the local network. Off, so that a web page cannot send the agent there. |
| `tools.web.maxBytes` | number | `2000000` | Most bytes read from a page. |
| `tools.web.render` | `true`, `false` | `false` | `web_read` opens pages in a real browser, so that pages built by JavaScript are complete. The model can ask for it in a single call. |
| `tools.browser.backend` | text | `auto` | `playwright` starts its own browser, `cdp` uses a running Chrome, `fetch` only loads pages without a browser, `auto` tries `playwright` and then `fetch`. |
| `tools.browser.cdpUrl` | text | — | Address of the running Chrome for `cdp`, for example `http://127.0.0.1:9222`. |
| `tools.image.provider` | text | `openai` | Service that makes images. `openai` is the only one and needs `OPENAI_API_KEY`. |
| `tools.image.model` | text | `dall-e-3` | Model for images. |
| `tools.executeCode.timeoutMs` | number | `30000` | Longest time for code the model runs, in ms. |
| `tools.executeCode.maxToolCalls` | number | `50` | Calls of tools such code may make. |
| `tools.executeCode.backend` | `auto`, `host`, `docker` | `auto` | Where such code runs: `docker` (without network), `host`, or `auto`: with Docker if it answers. Without Docker it is refused, unless `tools.terminal.backend` is `local` or `ssh`. |
| `tools.executeCode.pythonImage` | text | `python:3.12-slim` | Container image for Python. |
| `tools.executeCode.nodeImage` | text | `node:22-slim` | Container image for JavaScript. |
| `tools.polyglotDirs` | list of text | empty list | Folders with own tools in any language (see the developer guide). |
| `tools.polyglotBackend` | `auto`, `host`, `docker` | `auto` | Where such tools run: `host`, `docker` (without network, needs an image), or `auto`: with Docker when shell commands run there and an image is known, otherwise on the host. |

## mcp

Connections to MCP servers, and Mercury as one. See the integration guide.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `mcp.servers` | names with entries | empty | Servers Mercury connects to, each under a name you choose. |
| `mcp.servers.<name>.transport` | `stdio`, `http`, `sse` | `stdio` | `stdio` starts a program, `http` and `sse` call an address. |
| `mcp.servers.<name>.command` | text | — | Program for `stdio`. |
| `mcp.servers.<name>.args` | list of text | empty list | Its arguments. |
| `mcp.servers.<name>.env` | names with text | empty | Its environment variables. `${SECRET:name}` takes the value from a secret store. |
| `mcp.servers.<name>.url` | text | — | Address for `http` and `sse`. |
| `mcp.servers.<name>.headers` | names with text | empty | HTTP headers for each request, for example `Authorization`. |
| `mcp.servers.<name>.include` | list of text | empty list | Only these tools of the server. Empty: all. |
| `mcp.servers.<name>.exclude` | list of text | empty list | Not these tools. |
| `mcp.servers.<name>.trust` | `trusted`, `untrusted` | `untrusted` | What a server with `untrusted` returns is checked for hidden orders like a web page. `trusted` skips that. |
| `mcp.servers.<name>.allowSampling` | `true`, `false` | `false` | May the server ask the model something through Mercury? You pay for it. |
| `mcp.servers.<name>.timeoutMs` | whole number, 1000 to 21600000 | — | Longest time for a call in ms. Unset: `agent.toolTimeoutMs`. |
| `mcp.servers.<name>.enabled` | `true`, `false` | `true` | `false` keeps the entry and does not connect. |
| `mcp.server.enabled` | `true`, `false` | `true` | Offer Mercury itself as MCP server over HTTP. |
| `mcp.server.path` | text | `/mcp` | Path of this server. |

## gateway

Chat platforms, mail, SMS and webhooks. The integration guide describes each adapter with its settings.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `gateway.enabled` | `true`, `false` | `false` | Switch the gateway on. |
| `gateway.continuity` | `per-user`, `per-chat` | `per-user` | `per-user`: a person continues the same conversation on each platform. `per-chat`: each chat has its own. |
| `gateway.pairing` | `true`, `false` | `true` | Strangers get a code and can talk to Mercury only after it was approved. Never switch this off for a bot that others can find. |
| `gateway.triage` | `true`, `false` | `false` | Let the decision policy sort incoming messages and put unclear ones aside. |
| `gateway.adapters` | names with names with any value | empty | Settings of the adapters, each under its name. `enabled: true` switches one on. |

## scheduler

| Setting | Values | Default | What it does |
|---|---|---|---|
| `scheduler.enabled` | `true`, `false` | `true` | Run schedules. |
| `scheduler.tickMs` | number | `30000` | How often Mercury looks for work that is due, in ms. |
| `scheduler.maxRetries` | number | `2` | Repetitions after a failed run. |
| `scheduler.timezone` | text | — | Time zone of the schedules that have none of their own, for example `Europe/Berlin`. Unset: that of the computer. Command: `mercury timezone`. |

## attachments

| Setting | Values | Default | What it does |
|---|---|---|---|
| `attachments.maxBytes` | number | `26214400` | Largest attachment in bytes. `server.maxBodyBytes` must be larger. |
| `attachments.allowedKinds` | list of text | `["image","audio","video","document","other"]` | Kinds of files that are accepted. |
| `attachments.scanCommand` | text | — | Program that checks each upload, for example `clamdscan --no-summary`. The path is added; an exit code other than 0 rejects the file. |

## voice

Speaking and listening. See the help topic `voice`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `voice.stt.provider` | text | `auto` | Who writes down speech: `auto`, `local` (Mercury's own voice), `openai`, `openai-compatible`, `openrouter`, `whisper` or `command` (a program). `auto` takes OpenAI or OpenRouter when there is a key, otherwise the own voice. |
| `voice.stt.command` | text | — | Program for `whisper` and `command`. |
| `voice.stt.model` | text | `whisper-1` | Model of the service. |
| `voice.stt.baseUrl` | text | — | Address of a service that speaks the API of OpenAI, for example an own server. |
| `voice.stt.apiKeyEnv` | text | `OPENAI_API_KEY` | Variable that holds the key. |
| `voice.stt.format` | text | — | Format of the answer the service is asked for (`json`, `text`). |
| `voice.tts.provider` | text | `auto` | Who speaks: `auto`, `local`, `openai`, `openai-compatible`, `openrouter`, `piper`, `edge-tts` or `command`. |
| `voice.tts.command` | text | — | Program for `piper`, `edge-tts` and `command`. |
| `voice.tts.voice` | text | `alloy` | Voice. |
| `voice.tts.baseUrl` | text | — | Address of a service that speaks the API of OpenAI. |
| `voice.tts.apiKeyEnv` | text | `OPENAI_API_KEY` | Variable that holds the key. |
| `voice.tts.model` | text | `gpt-4o-mini-tts` | Model of the service. |
| `voice.tts.format` | text | — | Sound format the service is asked for (`mp3`, `wav`, `opus`). |
| `voice.wakeWord.command` | text | — | Program that prints a line each time it hears a wake word. For own code that uses the voice service (`startWakeWord`); no part of Mercury itself starts it. |

## security

See [Security](../SECURITY.md) and the administrator guide.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `security.injection.enabled` | `true`, `false` | `true` | Look for texts that try to give the agent orders. |
| `security.injection.blockInput` | `true`, `false` | `false` | Refuse such a message of a user. `false` only marks it. |
| `security.injection.toolOutput` | `block`, `warn`, `off` | `block` | Results of tools from outside (web pages, mail, untrusted MCP servers) in which orders are found, or that could not be checked: `block` keeps them from the model, `warn` passes them on with a warning, `off` does not check. |
| `security.redactSecrets` | `true`, `false` | `true` | Remove keys and passwords from what is shown and logged. |
| `security.redactPiiInOutput` | `true`, `false` | `false` | Remove personal data from answers. |
| `security.audit` | `true`, `false` | `true` | Write the audit log, whose entries are chained by hashes. |
| `security.grants.enabled` | `true`, `false` | `true` | Sensitive actions need a permission that was given for this task and ends by itself. |
| `security.grants.defaultTtlMs` | whole number, from 0 | `300000` | How long such a permission lasts in ms. |
| `security.grants.maxTtlMs` | whole number, from 0 | `3600000` | Longest time that can be asked for, in ms. |
| `security.policies.enabled` | `true`, `false` | `true` | Check calls against the policies before they run. |
| `security.policies.builtins` | `true`, `false` | `true` | Use the built-in policies: payments above a limit and mail to other domains need approval. |
| `security.policies.paymentApprovalThreshold` | number, from 0 | `100` | Payments up to this amount need no approval. |
| `security.policies.currency` | text | `EUR` | Currency of this amount. |
| `security.policies.allowedEmailDomains` | list of text | empty list | Domains to which mail may go without approval. |
| `security.policies.rules` | list of entries | empty list | Own policies. The first `allow` that fits ends the check; otherwise `deny` counts before `approve`. |
| `security.policies.rules[].id` | text | — | Name of the policy. |
| `security.policies.rules[].description` | text | empty | What it is for; shown when it applies. |
| `security.policies.rules[].tool` | text | `*` | Tools it holds for; `*` stands for any characters. |
| `security.policies.rules[].effect` | `allow`, `deny`, `approve` | `approve` | `allow`, `deny`, or `approve` (ask a person). |
| `security.policies.rules[].maxAmountField` | text | — | Argument that holds an amount. |
| `security.policies.rules[].maxAmount` | number | — | The policy applies when the amount is larger. |
| `security.policies.rules[].field` | text | — | Argument whose value is checked. |
| `security.policies.rules[].allowedValues` | list of text | — | The policy applies when the value is not in this list; `*` stands for any characters. |
| `security.policies.rules[].whenTainted` | `true`, `false` | `false` | Apply only when the conversation contains text from outside. |

## verification

Checks that show whether a task is really done.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `verification.enabled` | `true`, `false` | `true` | Allow checks. |
| `verification.confidenceThreshold` | number, 0 to 1 | `0.7` | Below this confidence a result does not count as done. |
| `verification.escalate` | `true`, `false` | `true` | Then hand the case to a person. |
| `verification.checks` | list of `test`, `schema`, `critic`, `assertion` | `["test","schema","critic","assertion"]` | Kinds of checks that are carried out. |
| `verification.autoVerify` | `true`, `false` | `false` | Let a model check each finished run. This costs one more request per run. |

## reliability

Recordings, artificial faults and service level goals.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `reliability.record` | `true`, `false` | `false` | Record finished runs, so that they can be played again as tests. |
| `reliability.chaos.enabled` | `true`, `false` | `false` | Make calls fail on purpose, to test how the agent copes. Never in normal operation. |
| `reliability.chaos.failureProbability` | number, 0 to 1 | `0` | Share of calls that fail. |
| `reliability.chaos.timeoutProbability` | number, 0 to 1 | `0` | Share of calls that hang. |
| `reliability.chaos.latencyMs` | whole number, from 0 | `1000` | How long these hang in ms. |
| `reliability.chaos.tools` | list of text | empty list | Only these tools. Empty: all. |
| `reliability.chaos.seed` | whole number | — | Fixed start value, so that a test can be repeated. |
| `reliability.slo.targetSuccessRate` | number, 0 to 1 | `0.9` | Goal for the share of successful runs. |
| `reliability.slo.maxInterventionRate` | number, 0 to 1 | `0.1` | Goal for the share of runs that needed a person. |
| `reliability.slo.maxCostPerTask` | number, from 0 | `0.5` | Goal for the average cost of a run in US dollars. |
| `reliability.slo.windowDays` | whole number, from 0 | `30` | Days that are counted. |

## profile

The structured user profile. See the help topic `profile`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `profile.enabled` | `true`, `false` | `true` | Use the profile. |
| `profile.path` | text | empty | File of the profile. Empty: `user-profile.json` in the data folder. |
| `profile.learnFromReflection` | `true`, `false` | `true` | Add observations from finished runs. |

## proactive

Work Mercury does without being asked: background tasks, events, digest. See the administrator guide.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `proactive.enabled` | `true`, `false` | `false` | Switch everything in this section on. |
| `proactive.interruptThreshold` | number, 0 to 1 | `0.7` | From this priority on an event is reported at once; below it goes into the digest. |
| `proactive.digestCron` | text | `0 9 * * *` | When the digest is sent, as a cron expression. |
| `proactive.daemon.enabled` | `true`, `false` | `false` | Work in the background on the proactive skills. |
| `proactive.daemon.intervalMinutes` | whole number, from 0 | `15` | How often, in minutes. |
| `proactive.daemon.cron` | text | `0 */4 * * *` | Instead of the interval, a cron expression. Counts only when it differs from the default. |
| `proactive.daemon.maxPerRun` | whole number, from 0 | `4` | Skills carried out each time. |
| `proactive.dedup.enabled` | `true`, `false` | `true` | Do not report the same thing twice. |
| `proactive.dedup.rerunHours` | number, 0 to 720 | `20` | Shortest time between two runs of a skill on the same subject. A skill can set its own with `metadata.rerunHours`. |
| `proactive.dedup.windowDays` | whole number, 1 to 365 | `30` | How long Mercury remembers what it reported. |
| `proactive.skills` | names with `true`, `false` | empty | Proactive skills on or off, by name. A skill without an entry is on. |
| `proactive.calendar.file` | text | empty | JSON file with appointments. Empty: `calendar.json` in the data folder. For real calendars see the integration guide. |
| `proactive.delivery.platform` | text | `web` | Where reports go: `web` or the name of an adapter. |
| `proactive.delivery.target` | text | empty | Chat, channel or address there. |
| `proactive.rules` | list of entries | empty list | Rules that turn an event into a task. |
| `proactive.rules[].id` | text | — | Name of the rule. |
| `proactive.rules[].description` | text | empty | What it is for. |
| `proactive.rules[].source` | text | `*` | Source of the event, for example `email` or `ci`; `*` stands for any characters. |
| `proactive.rules[].kind` | text | `*` | Kind of event, for example `build.failed`. |
| `proactive.rules[].contains` | text | — | Text that must occur in title or body. |
| `proactive.rules[].action` | text | — | Task for the agent. `{{title}}` and `{{body}}` are replaced. |
| `proactive.rules[].priority` | number, 0 to 1 | `0.5` | Priority from 0 to 1. |
| `proactive.rules[].route` | `interrupt`, `digest` | — | Always report at once (`interrupt`) or always in the digest (`digest`). Unset: by priority. |

## observability

| Setting | Values | Default | What it does |
|---|---|---|---|
| `observability.recordEvents` | `true`, `false` | `true` | Store all events in the database. The Runs panel and the debugger need them. |
| `observability.otlpEndpoint` | text | — | Address of an OpenTelemetry collector, for example `http://localhost:4318`. Traces go to `/v1/traces` below it. |
| `observability.metrics` | `true`, `false` | `true` | Offer `/metrics` for Prometheus. |
| `observability.metricsToken` | text | — | Token for `/metrics`. Without it only this computer and administrators can read them. |

## replay

Go back in a finished run and continue from there. See the help topic `replay`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `replay.enabled` | `true`, `false` | `true` | Keep what is needed for that. |
| `replay.retainTraces` | whole number, from 0 | `1000` | Runs that are kept. |
| `replay.persistDeltas` | `true`, `false` | `false` | Also store the state after each step. Needs more space and is faster. |

## wiki

The LLM Wiki: pages that Mercury writes and keeps in order. See the help topic `wiki`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `wiki.enabled` | `true`, `false` | `true` | Offer the wiki. |
| `wiki.dir` | text | empty | Folder of the wiki. Empty: `wiki` in the data folder. |
| `wiki.scope` | `shared`, `user` | `shared` | One wiki for all users (`shared`) or one each (`user`). |
| `wiki.schemaFile` | text | `SCHEMA.md` | File in the wiki with its own rules. |
| `wiki.stubMinChars` | whole number, from 0 | `200` | The check reports pages shorter than this. |
| `wiki.autoContext` | `true`, `false` | `true` | Add pages that fit a message to the answer. Never for messages from strangers. |
| `wiki.autoContextPages` | whole number, 1 to 20 | `3` | Most pages for that. |
| `wiki.autoContextChars` | whole number, 400 to 100000 | `6000` | Most characters for that. |

## addins

Own tools, personalities and permission profiles as folders. See the developer guide.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `addins.enabled` | `true`, `false` | `true` | Load add-ins. |
| `addins.dir` | text | empty | Folder with add-ins. Empty: `addins` in the data folder. |

## permissions

| Setting | Values | Default | What it does |
|---|---|---|---|
| `permissions.dir` | text | empty | Folder with permission profiles for agents and personalities. Empty: `permissions` in the data folder. |

## learning

Learning from finished runs without a model call. See the help topic `learning`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `learning.enabled` | `true`, `false` | `true` | Learn from finished runs. |
| `learning.hints.enabled` | `true`, `false` | `true` | Add a hint from the most similar successful run. |
| `learning.hints.maxExamples` | whole number, from 0 | `1` | Runs summarised in the hint. |
| `learning.hints.minSimilarity` | number, 0 to 1 | `0.15` | How similar a run must be, from 0 to 1. |
| `learning.hints.lookback` | whole number, from 0 | `50` | Newest runs that are searched. |
| `learning.routing.enabled` | `true`, `false` | `true` | Prefer models that did well on similar tasks. |
| `learning.routing.minSamples` | whole number, from 0 | `5` | Runs needed before that counts. |
| `learning.routing.minSuccessRate` | number, 0 to 1 | `0.5` | Share of success a model needs for it. |
| `learning.playbooks.enabled` | `true`, `false` | `true` | Remember which remedy helped against which error. |
| `learning.playbooks.minOccurrences` | whole number, from 0 | `2` | How often an error must have occurred. |
| `learning.playbooks.minSimilarity` | number, 0 to 1 | `0.2` | How similar a task must be, from 0 to 1. |

## composition

Skills that call other skills and tools (`skill_compose`).

| Setting | Values | Default | What it does |
|---|---|---|---|
| `composition.enabled` | `true`, `false` | `true` | Allow that. |
| `composition.maxDepth` | whole number, from 0 | `5` | How deep skills may call each other. |
| `composition.maxSteps` | whole number, from 0 | `40` | Most steps in total. |
| `composition.cache.enabled` | `true`, `false` | `true` | Reuse results of equal steps. |
| `composition.cache.ttlMs` | whole number, from 0 | `300000` | For how long, in ms. |
| `composition.cache.maxSize` | whole number, from 0 | `500` | Most stored results. |

## workflows

| Setting | Values | Default | What it does |
|---|---|---|---|
| `workflows.planner.enabled` | `true`, `false` | `false` | Reserved for choosing the workflow template `planner-executor` automatically. By name it can always be used. |
| `workflows.planner.minSteps` | whole number, from 0 | `3` | Fewest steps of a plan. |
| `workflows.planner.targetSteps` | whole number, from 0 | `5` | Steps the planner aims at. |
| `workflows.planner.maxSteps` | whole number, from 0 | `12` | Most steps. |
| `workflows.planner.replanOnFailure` | `true`, `false` | `true` | Make a new plan for the rest after a failed step, instead of stopping. |

## evals

Test suites for agents and automatic tuning. See the help topic `evals`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `evals.enabled` | `true`, `false` | `true` | Offer test suites. |
| `evals.retainScores` | whole number, from 0 | `500` | Results kept per suite. |
| `evals.weights.passRate` | number, from 0 | `0.5` | Weight of passed cases in the overall score. |
| `evals.weights.cost` | number, from 0 | `0.2` | Weight of low cost. |
| `evals.weights.intervention` | number, from 0 | `0.15` | Weight of few interventions by people. |
| `evals.weights.similarity` | number, from 0 | `0.15` | Weight of similarity to the expected answer. |
| `evals.costCeiling` | number, from 0 | `0.05` | US dollars per task that count as the worst value for cost; tuning may not exceed it. |
| `evals.autotune.enabled` | `true`, `false` | `false` | Allow Mercury to try changes to its own settings against a suite. |
| `evals.autotune.minImprovement` | number, 0 to 1 | `0.02` | Improvement of the score a change must bring. |
| `evals.autotune.maxProposals` | whole number, from 0 | `8` | Changes tried per request. |
| `evals.autotune.autoApply` | `true`, `false` | `false` | Use a successful change without approval. |

## bundles

Skills, workflows, a personality, policies and MCP servers in one file, to pass on. See the help topic `bundles`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `bundles.enabled` | `true`, `false` | `true` | Allow export and installation. |
| `bundles.dir` | text | empty | Folder for bundles. Empty: `bundles` in the data folder. |
| `bundles.signingSecret` | text | `mercury-bundle-default-key` | Secret with which bundles are signed. The default is public: it shows damage, not who made the bundle. Set your own, the same on all computers that exchange bundles. |
| `bundles.requireSignature` | `true`, `false` | `true` | Refuse bundles without a valid signature. |
| `bundles.autoApprovePolicy` | `true`, `false` | `false` | Use policies from a bundle without approval. |
| `bundles.autoApproveMcp` | `true`, `false` | `false` | Use MCP servers from a bundle without approval. |

## teams

Several agents with roles for one task. See the help topic `teams`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `teams.enabled` | `true`, `false` | `false` | Offer teams. |
| `teams.maxMembers` | number | `8` | Most members of a team. |
| `teams.defaultStrategy` | `coordinator`, `pipeline`, `debate` | `coordinator` | How a team works when it does not say: `coordinator` distributes the work, `pipeline` passes it on from one to the next, `debate` compares opinions. |
| `teams.budget` | number | `0` | Most US dollars for one run of a team. `0`: no limit. |
| `teams.requireApproval` | `true`, `false` | `false` | Each run of a team needs approval. |

## moa

Ask several models the same and combine the answers. See the help topic `moa`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `moa.proposers` | list of text | empty list | Models that are asked. Empty: the default model. |
| `moa.aggregator` | text | `auto` | Model that writes the final answer. |
| `moa.strategy` | `synthesize`, `vote` | `synthesize` | `synthesize` writes one answer from all, `vote` takes the most frequent one. |

## selfExtension

Mercury writes missing tools itself. Off by default. See the help topic `selfextend`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `selfExtension.enabled` | `true`, `false` | `false` | Allow that. |
| `selfExtension.missThreshold` | whole number, from 0 | `3` | Runs in which a tool must have been missing before Mercury writes it unasked. A tool that was asked for is written at once. |
| `selfExtension.autoApprove` | `true`, `false` | `false` | Use tested tools without approval. Not recommended. |
| `selfExtension.allowFilesystem` | `true`, `false` | `false` | Such tools may use files. |
| `selfExtension.allowNetwork` | `true`, `false` | `false` | Such tools may use the network. |
| `selfExtension.allowedHosts` | list of text | empty list | Hosts they may reach: exact names or `*.example.com`. |
| `selfExtension.allowShell` | `true`, `false` | `false` | Such tools may run shell commands. Not recommended. |
| `selfExtension.runtimes` | list of `python`, `node` | `["python","node"]` | Languages they may be written in. |
| `selfExtension.timeoutMs` | whole number, from 0 | `15000` | Longest time for one run in ms. |
| `selfExtension.maxOutputChars` | whole number, from 0 | `20000` | Most characters of a result. |
| `selfExtension.dir` | text | — | Folder for them. Empty: `synth-tools` in the data folder. |
| `selfExtension.reflect` | `true`, `false` | `true` | Look for missing tools after each run and in earlier runs. |
| `selfExtension.autoBuild` | `true`, `false` | `true` | Write a recognised missing tool unasked. `false` only lists it. |
| `selfExtension.maxBuildsPerDay` | whole number, from 0 | `3` | Most tools written unasked in 24 hours. |
| `selfExtension.maxRepairs` | whole number, 0 to 5 | `2` | How often a draft that failed its tests goes back to the model. |
| `selfExtension.lookBackHours` | number, from 0 | `24` | How often earlier runs are searched, in hours. `0`: only on request. |

## secrets

Values such as `${SECRET:bitwarden:name}` in the configuration come from a secret store. See the help topic `secrets`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `secrets.defaultBackend` | text | `env` | Store for `${SECRET:name}` without a store: `env` (environment variables), `bitwarden` or `onepassword`. |
| `secrets.bitwarden.enabled` | `true`, `false` | `false` | Use Bitwarden through its program. |
| `secrets.bitwarden.command` | text | `bw` | Name or path of this program. |
| `secrets.onepassword.enabled` | `true`, `false` | `false` | Use 1Password through its program. |
| `secrets.onepassword.command` | text | `op` | Name or path of this program. |

## autonomy

Receipts, undo and levels of independence per tool. See the help topic `autonomy`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `autonomy.mode` | `off`, `track`, `enforce` | `track` | `off`: no track record; receipts and undo still work. `track`: keep and show it; approvals stay as they are. `enforce`: the level decides whether a call asks. |
| `autonomy.defaultLevel` | whole number, 0 to 3 | `1` | Level of a tool without a track record: 0 always asks, 1 follows the normal rules, 2 asks only for dangerous calls, 3 does not ask. |
| `autonomy.maxLevel` | whole number, 0 to 3 | `2` | Highest level a tool can reach or be set to. |
| `autonomy.promoteAfter` | whole number, from 0 | `10` | Calls in a row without a problem for the next level. |
| `autonomy.pins` | names with whole number, 0 to 3 | empty | Fixed levels by name of the tool. |
| `autonomy.undoRetentionDays` | whole number, from 0 | `14` | Days for which work can be undone. |
| `autonomy.evidenceChars` | whole number, 0 to 2000 | `200` | Characters of each result kept in the receipt; the whole result is hashed. |

## plugins and hooks

| Setting | Values | Default | What it does |
|---|---|---|---|
| `plugins` | list of text | empty list | Plugins to load: folders, files or npm packages. See the help topic `plugins`. |
| `hooks` | list of entries | empty list | Actions on events. See the help topic `hooks`. |
| `hooks[].event` | text | — | Event, for example `run_end` (list: `mercury hooks events`). |
| `hooks[].type` | `log`, `webhook`, `shell` | `log` | Write to the log, call an address, or run a shell command. |
| `hooks[].url` | text | — | Address for `webhook`. |
| `hooks[].name` | text | — | Name of a shell hook. |
| `hooks[].command` | text | — | Command of a shell hook. |
| `hooks[].enabled` | `true`, `false` | `true` | `false` keeps a shell hook and does not run it. |
| `hooks[].requiresApproval` | `true`, `false` | `true` | A shell hook runs only after approval. |
