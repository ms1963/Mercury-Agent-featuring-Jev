# Developer guide

For people who change Mercury, extend it, or build it into their own program. If you only want to call a running Mercury from another program, the [integration guide](INTEGRATION_GUIDE.md#your-own-programs-over-http) is enough.

| I want to | Go to |
|---|---|
| build and test the code | [Build and test](#build-and-test) |
| find the right file | [How the code is organized](#how-the-code-is-organized) |
| add a tool, skill, workflow or personality | [Extend Mercury](#extend-mercury) |
| add a chat platform | [Gateway adapters](#gateway-adapters) |
| add a memory service | [Writing a memory provider](#writing-a-memory-provider) |
| run something at an event | [Hooks](#hooks) |
| start Mercury inside my program | [Use Mercury inside your own program](#use-mercury-inside-your-own-program) |
| change a document | [Documentation](#documentation) |

## Build and test

You need Node.js 22.5 or newer and npm.

```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury
cd mercury
npm install
npm run build                              # all seven packages
npm test                                   # all tests, without network and without a key
npx vitest run tests/agent.test.ts         # one file
npx eslint .
node packages/cli/dist/bin.js serve        # start what you built
```

Tests use a language model that only plays its part. It exists only while `MERCURY_ENABLE_MOCK=1` is set, which the tests do themselves; a normal Mercury never uses it. To try something without touching your own data, set another data folder: `MERCURY_HOME=/tmp/mercury-test`.

`scripts/gateway-livetest/` starts real servers for IRC, Matrix and mail on your computer to try adapters.

How to send a change, the rules for commits and the steps of a release are in [CONTRIBUTING](../CONTRIBUTING.md). What was tested with real services and what was not is in [STATUS](../STATUS.md).

## How the code is organized

| Package | What it holds | May use |
|---|---|---|
| `core` | agent, models, tools framework, memory, skills, workflows, security, database | only `zod`, `yaml` and Node.js itself. No web server |
| `tools` | built-in tools, containers, language servers | `core` |
| `mcp` | tool servers, both directions | `core` |
| `gateway` | chat platforms | `core` |
| `runtime` | puts everything together: `createMercury()` | all above |
| `server` | HTTP API and web interface (`public/`, plain JavaScript without a build) | `runtime` |
| `cli` | the program `mercury` | `runtime`, `server` |

The direction is a rule: a package never uses one that stands below it in this table.

| Document | What it tells |
|---|---|
| [Architecture](ARCHITECTURE.md) | how a message becomes an answer, and how each part works |
| [Source map](reference/SOURCE_MAP.md) | every source file with one sentence |
| [Data and events](reference/DATA.md) | every table and every event |
| [HTTP API](reference/HTTP_API.md) | every address |
| [Configuration](reference/CONFIGURATION.md) | every setting |
| [Reliability patterns](RELIABILITY.md) | circuit breaker, saga, cache, retry for your code |

**Where to change what**

| Change | Place |
|---|---|
| a setting | `packages/core/src/config/schema.ts`, and its explanation in `scripts/docs/settings.txt` |
| a table | a new step in `packages/core/src/db/migrations.ts`, never an old one, and `scripts/docs/tables.txt` |
| a built-in tool | `packages/tools/src/`, registered in its `index.ts` |
| an address of the API | `packages/server/src/routes/`, and `scripts/docs/http-api.txt` |
| a slash command | `packages/core/src/agent/commands.ts` |
| a command of `mercury` | `packages/cli/src/bin.ts` and `commands.ts` |
| a panel | `packages/server/public/js/panel-registry.js` and `nav-groups.js` |
| a text of the interface | `locales/en.json` and `locales/de.json`, always both |
| a help topic | `docs/help/` and `docs/help/de/`, always both |

## Extend Mercury

Everything here is added without changing the source. Files go into the data folder (`~/.mercury`), and this command writes a working beginning:

```bash
mercury new tool my_tool --lang python     # or js, go, cpp, java
mercury new skill my-skill
mercury new workflow my-flow
mercury new plugin my-plugin
mercury new adapter my-platform
```

| Kind | Choose it for | Folder | Format |
|---|---|---|---|
| Tool | something Mercury should be able to do, in any language | `tools/<name>/` | `tool.json` and a program |
| Skill | instructions for a kind of task | `skills/<name>/` | `SKILL.md` |
| Workflow | a fixed cooperation of several agents | `workflows/` | YAML |
| Personality | tone and role | `personalities/` | Markdown |
| Permission profile | limits for a personality | `permissions/` | YAML, see the [administration guide](ADMIN_GUIDE.md#limits-for-a-user-or-a-personality) |
| Add-in | tools, personalities and profiles in one folder | `addins/<name>/` | `addin.yaml` |
| Plugin | everything else: model providers, hooks, memory, ways of working, adapters | `plugins/<name>/index.js` or `index.mjs`, or the list `plugins` in the configuration | JavaScript module |
| MCP server | a tool server that already exists | `mcp.json` or `config.yaml` | see the [integration guide](INTEGRATION_GUIDE.md#any-other-server) |

### When a change counts

| What you change | When it counts |
|---|---|
| `tool.json`, a new or a deleted tool folder, also inside an add-in | after two to three seconds |
| the program of a tool | at the next call; a compiled one is built again first |
| `SKILL.md`, a new or a deleted skill | after two to three seconds |
| a workflow | at the next use |
| an MCP server in `mcp.json` or `config.yaml` | after two to three seconds, plus the time the server takes to start |
| a new add-in, a plugin, an adapter | after a restart |

Mercury looks at these files once a second and waits until a file has stopped changing. A `tool.json` with an error takes the tool away until it is corrected; the log names the file and the reason.

**One exception.** What the file tools of an agent may write is read once, at the start, and then not again. Otherwise a model could write a program and have it running on your computer a moment later. This concerns tool folders and `mercury.yaml` inside the folders of `tools.jail.roots`, which is usually the folder Mercury was started in. The data folder is not one of them.

### Ten ways to add a tool

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/tools-dark.svg">
  <img alt="Ten ways to add a tool. Without programming: ask Mercury to build it, switch on a ready-made server, connect any MCP server, install a plugin, take over a package. For developers: a tool folder, a plugin, an MCP server of your own, a built-in tool, Mercury inside your own program. All of them end in the same list of tools, so traffic light, limits and records hold for each." src="diagrams/tools.svg" width="960">
</picture>

| | Way | How | Counts |
|---|---|---|---|
| 1 | ask Mercury to build it | switch on [self-extension](help/selfextend.md), then say in the chat what you need | after your approval |
| 2 | ready-made server | `mercury mcp enable notion`, or the panel **Integrations**; 19 entries, [list](INTEGRATION_GUIDE.md#ready-made-entries) | in seconds |
| 3 | any other MCP server | panel **Tools & MCP**, or [a file or a command](INTEGRATION_GUIDE.md#any-other-server) | in seconds |
| 4 | plugin of somebody else | `mercury plugins install <folder or Git address>` | after a restart |
| 5 | package of somebody else | copy a tool folder to `~/.mercury/tools` or an add-in to `~/.mercury/addins`, or install a [bundle](help/bundles.md), which can bring MCP servers | folder: in seconds, add-in: after a restart, bundle: after your approval |
| 6 | tool folder of your own | `mercury new tool my_tool`, see [below](#tools-in-any-language) | in seconds |
| 7 | plugin of your own | `mercury new plugin my-plugin` and `api.registerTool`, see [plugins](#plugins) | after a restart |
| 8 | MCP server of your own | any language with an MCP library; other programs can use it too | in seconds |
| 9 | built-in tool | `packages/tools/src/`, see [where to change what](#how-the-code-is-organized) | after build and restart |
| 10 | inside your own program | `m.tools.register(tool)` after `createMercury()`, see [the last part](#use-mercury-inside-your-own-program) | at once |

Choose 2 or 3 when a server for the other product exists, 6 for a program of your own in any language, 7 when the tool needs the inside of Mercury, for example its memory or its models.

Whatever the way, the tool stands in the same list. So the traffic light, the limits of a user, the rules, the time limit and the audit log hold for it, and chat, editors, the HTTP API and MCP clients can all use it. `mercury tools` shows it; the panel **Tools & MCP** can run it on trial.

**Write a good description.** Say in one or two English sentences what the tool does and when to use it. With [tools on demand](help/tools.md#how-tools-are-loaded) the model first sees only the name and finds the tool by its name and description.

### Tools in any language

A tool is a folder with `tool.json` and a program. Mercury writes the arguments as JSON to the standard input of the program and reads the result from its standard output. The result is plain text or `{"content": "...", "isError": false, "data": {}}`. An exit code other than 0 is an error.

```json
{
  "name": "slugify",
  "description": "Turn a title into a URL-friendly slug.",
  "risk": "safe",
  "parameters": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] },
  "command": ["node", "main.mjs"],
  "requires": ["node"]
}
```

| Field | Usual | Meaning |
|---|---|---|
| `name`, `description`, `command` | needed | letters, digits, `_` and `-`; the description tells the model when to use the tool |
| `parameters` | none | JSON schema of the arguments |
| `toolset` | `polyglot` | group of tools it belongs to |
| `risk` | `moderate` | `safe`, `moderate` or `dangerous`; limits such as `maxToolRisk` use it |
| `requires` | none | programs that must exist, by name or as `./program` in the folder. Without them the tool is left out |
| `build` | none | command that builds the program before its first use, and again when a source file in the folder is newer. Without the compiler the program that is there is used |
| `timeoutMs` | 30 seconds | longest run |
| `maxOutputChars` | general limit | longest result |
| `untrustedOutput` | `false` | set it to `true` when the result contains text from outside |
| `image`, `network`, `workdir` | from the language, `false`, `ro` | for a run in a container: image, access to the network, how the working folder is attached (`none`, `ro`, `rw`) |

`mercury tools`, `mercury doctor` and the panel **Tools & MCP** name the tools that are left out and the program each one needs. After you have installed the program, the tool appears by itself. `requires` is not checked when the tool runs in a container, and the compiler is not needed any more once the program is built.

A tool folder with the name of a built-in tool replaces it; the built-in one comes back when the folder goes. The name of a tool from a plugin or an MCP server cannot be taken over.

`tools.polyglotBackend` says whether these tools run in a container. Examples are in the folder `tools` of the repository: Python, JavaScript and Go.

### Skills

```markdown
---
name: code-review
description: Review a code change for bugs and security issues. Use when the user asks for a review.
metadata: { version: 1, tags: [code, quality] }
---
# Code review
1. Read the files. Do not guess.
2. ...
```

Only name and description are always known to the model, so the description must say when the skill fits. The format is the open one of agentskills.io; `license`, `compatibility` and `allowed-tools` are possible too. Install one with `mercury skills install <folder or git address>`. MCP clients see skills as prompts and as `skill://` resources.

### Workflows

```yaml
name: debate
description: Two agents argue, a judge decides.
type: debate
agents:
  - { name: proponent, role: Argue FOR the proposition. }
  - { name: opponent, role: Argue AGAINST the proposition. }
  - { name: judge, role: Weigh both sides and give a verdict. }
options: { rounds: 2 }
budget: { maxRuns: 8 }
```

The types are in the [list of built-in parts](reference/BUILT_IN.md#kinds-of-workflow). An agent can have its own `model`, `pattern` and tool sets. In a `task`, `{input}` is the question and `{previous}` the result of the agent before. More: [workflows](help/workflows.md).

### Personalities

A Markdown file. The first heading is the title, the rest is the instruction, the name of the file is the name of the personality.

### Add-ins

One folder that brings several things and can be passed on:

```yaml
# ~/.mercury/addins/my-pack/addin.yaml (addin.json works too)
name: my-pack
version: 0.1.0
description: What this add-in brings.
enabled: true
personalities: [personalities/pirate.md]
tools: [tools/greet]
permissions:
  pirate:
    deniedToolsets: [terminal]
    maxToolRisk: safe
```

```bash
mercury addin scaffold my-pack     # a complete example to change
mercury addin list                 # what was found, and warnings
```

Each entry of `tools` is a tool folder as described [above](#tools-in-any-language). Mercury finds a new add-in at its start. A damaged add-in is left out with a warning and never stops Mercury. Paths outside its folder are refused. When two have the same name, the first counts. Settings: `addins.enabled`, `addins.dir`.

### Plugins

```js
// ~/.mercury/plugins/hello.mjs
export default {
  name: 'hello',
  version: '1.0.0',
  setup(api) {
    api.registerTool({
      name: 'hello',
      description: 'Say hello',
      toolset: 'custom',
      risk: 'safe',
      parameters: { type: 'object', properties: { who: { type: 'string' } } },
      async execute(args) { return `Hello, ${args.who ?? 'world'}!`; },
    });
    // Hooks receive a payload and may return a patch object (or nothing).
    api.registerHook('before_tool_call', (payload) => { api.logger.info('tool', { tool: payload.tool }); });
  },
};
```

`PluginAPI` (see `packages/core/src/plugins/plugin.ts`) offers `registerTool`, `registerHook`,
`registerMemoryProvider`, `registerContextEngine`, `registerLLMProvider`, `registerDecisionProvider`,
`registerPattern`, `registerWorkflowTemplate` and `registerAdapter`. `mercury plugins` lists loaded
plugins and load errors. Use `mercury new plugin <name>` for an exact, up-to-date skeleton.

Set `untrustedOutput: true` on a tool that returns text from outside, such as a web page or the answer
of a service. Mercury then checks this text for hidden instructions before the model sees it, and
marks it as untrusted. That includes errors, returned or thrown. If you wrote an error text yourself
and it holds nothing from outside, return it with `untrusted: false`, and it is passed on as it is:

```js
async execute(args) {
  if (!args.city) return { content: 'Name a city.', isError: true, untrusted: false };
  const res = await fetch(`https://weather.example/${encodeURIComponent(args.city)}`);
  return { content: await res.text(), isError: !res.ok, data: { status: res.status } };
},
```

An HTTP status in `data.status` or an exit code in `data.exitCode` still reaches the model when the
error text itself is withheld.

What `api` offers:

| Call | Adds |
|---|---|
| `registerTool(tool)` | a tool |
| `registerHook(event, handler, priority)` | a [hook](#hooks); a lower number runs first |
| `registerLLMProvider(provider)` | a language model service: `id`, `type`, `capabilities()`, `listModels()`, `chat()` |
| `registerDecisionProvider(provider)` | a decision engine: `name`, `available()`, `decide()`. `packages/core/src/decision/jev.ts` is a short example |
| `registerPattern(pattern)` | a way of working: `name`, `description`, `run(ctx)` |
| `registerWorkflowTemplate(template)` | a kind of workflow: `type`, `description`, `run(ctx)` |
| `registerMemoryProvider(provider)` | a [memory service](#writing-a-memory-provider) |
| `registerContextEngine(engine)` | text for the system prompt: `name`, `contribute()` |
| `registerAdapter(type, factory)` | a [chat platform](#gateway-adapters) |
| `config`, `logger`, `safeFetch`, `createHttpClient`, `redactOutbound` | settings, log, protected access to the network, removal of secrets |

Often you need no plugin for a model service: every service with the interface of OpenAI works with a few settings, see the [integration guide](INTEGRATION_GUIDE.md).

#### Presentation (.pptx) generation tool

The built-in `generate_pptx` tool (`packages/tools/src/builtin/presentations.ts`) renders a structured
outline into a valid PowerPoint deck via python-pptx and validates it by re-parsing the output. It
pairs with the `skills/pptx-deck/` skill (`SKILL.md` + standalone `gen_pptx.py`), which is the model to
follow for any tool that shells out to a language runtime and then verifies its own artifact.


## Hooks

A hook runs something of yours at an event of a run.

**In the configuration**, without code:

```yaml
hooks:
  - { event: run_end, type: webhook, url: https://example.com/mercury }     # sends the event as JSON
  - { event: before_tool_call, type: log }                                  # writes a line into the log
  - { event: error, type: shell, name: alarm, command: "notify-send Mercury" }
```

`*` stands for all events. Shell hooks need a permission before each run unless `requiresApproval` is `false`; the command gets the details as variables. See [hooks](help/hooks.md).

**In a plugin**, with `api.registerHook`. The function gets the data and may return changes:

| Event | Data | What you can return |
|---|---|---|
| `run_start` | `runId`, `sessionId`, `principal`, `input`, `platform` | |
| `before_llm_call` | `model`, `messages`, `runId` | `messages`: other messages |
| `after_llm_call` | `model`, `response`, `runId` | |
| `before_tool_call` | `tool`, `args`, `principal`, `runId` | `block`: reason to refuse; `args`: other arguments, which are checked again |
| `after_tool_call` | `tool`, `args`, `result`, `runId` | `result`: another result |
| `memory_write` | `userId`, `content`, `opts` | `block`: reason to refuse |
| `attachment_scan` | `attachment` | `block`: reason to refuse |
| `output` | `runId`, `output`, `principal` | `output`: another answer |
| `run_end` | `runId`, `status`, `output` | |
| `error` | `runId`, `error` | |

`message_received` and `message_sent` can be named, but nothing calls them yet. When a hook for `before_tool_call` or `attachment_scan` fails, the action is refused. Failures of all others are only written to the log.

## Writing a memory provider

A memory provider mirrors Mercury's facts to an external memory service and adds its hits to
recall. Mercury ships three as [bundled plugins](../plugins/README.md) (Mem0, Hindsight, Supermemory; Holographic is not
included). A new provider is a plugin that calls `api.registerMemoryProvider`. Only the provider
named by `memory.external.provider` ever receives data (`mercury memory provider use <name>`), so
installing a provider plugin sends nothing on its own.

### The interface

The types live in `packages/core/src/memory/providers.ts`. Everything except `name`, `remember`
and `recall` is optional, and a provider written for an older Mercury keeps working.

```ts
interface MemoryProvider {
  name: string; // the value of memory.external.provider
  remember(userId, content, meta?): Promise<void | string | { id: string }>;
  recall(userId, query, k, opts?): Promise<MemoryItem[]>; // { id, content, score?, kind?, ... }
  forget?(userId, idOrText, opts?): Promise<void>;        // opts.match: 'id' | 'text'
  health?(): Promise<{ ok: boolean; detail?: string }>;
  syncTurn?(userId, sessionId, messages, opts?): Promise<void>; // only with memory.external.syncTurns
}
```

- `remember` gets `meta` with `kind`, `namespace`, `scope`, `tags`, `source`, `factId` (the local
  fact it mirrors) and `signal`. Return the provider's id for the stored item. Mercury keeps it in
  `memory_provider_links` and later calls `forget(userId, thatId, { match: 'id' })` when the fact
  is deleted (by id, by text or by retention pruning). A stable id derived from `meta.factId`
  (the Hindsight and Supermemory plugins use `mercury-fact-<factId>`) makes writes idempotent and deletes exact.
- `recall` returns at most `k` items. If an item's `id` is the id you returned from `remember`,
  Mercury maps it back to the local fact and hides it when that fact is already in the result or
  was deleted. Hits with the same text as a local fact are merged into it. Mercury normalises the
  scores and keeps at most `memory.external.maxRecall` provider hits (default 3).
- `forget` with `match: 'text'` means the user forgot by text: delete only items that contain the
  text. A missing item counts as deleted (do not throw for a 404).
- `health` should be cheap (one small GET). `mercury memory provider status` and the Memory
  panel show its result and latency.
- Pass `meta.signal` / `opts.signal` to every request. Mercury aborts a call after
  `memory.external.timeoutMs` (default 5000 ms).
- Just throw on failure. Mercury catches the error, emits `memory.provider.error`, counts it in
  the provider status and retries a failed write once. A provider error never breaks a memory
  operation.

### What Mercury does for you

- Redaction: `content`, tags, queries and synced turns are already scrubbed by `redactOutbound`
  (secrets always, PII while `memory.external.redactPii` is on). A plugin tool that sends user
  text to the service directly should call `api.redactOutbound(text)` itself.
- Egress: `api.safeFetch` is fetch behind the SSRF guard, `memory.external.allowedHosts` and the
  timeout. Self-hosted services on localhost or the LAN need
  `memory.external.allowPrivateNetworks: true`. Do not use the global `fetch`.
- Policy: policy-as-code sees the pseudo-tool `memory.external.<name>`. `deny` and `approve` both
  block the provider.

### The HTTP client

`api.createHttpClient` wraps `api.safeFetch` for JSON APIs. Error messages never contain header
values, so API keys do not leak into logs or events.

```js
const http = api.createHttpClient({
  name: 'acme',                                    // used in error messages
  baseUrl: process.env.ACME_BASE_URL || 'http://localhost:9000',
  headers: { authorization: `Bearer ${process.env.ACME_API_KEY}` },
});
// Resolves the parsed JSON body (raw text if not JSON, undefined if empty).
const r = await http.request('POST', '/search', {
  body: { query, limit: k },                       // sent as JSON
  query: { user: userId },                         // undefined values are skipped
  signal: opts.signal,
  allowStatus: [404],                              // resolve undefined instead of throwing
  timeoutMs: 10000,                                // optional, per request
});
```

A non-2xx answer throws `<name> <METHOD> <path> -> HTTP <status>: <short body excerpt>`. A network
failure or timeout throws `<name> <METHOD> <path> failed: <reason>`.

### A minimal provider

```js
// plugins/memory-acme/index.mjs
const env = globalThis.process?.env ?? {};

export default {
  name: 'memory-acme',
  version: '1.0.0',
  setup(api) {
    if (typeof api.createHttpClient !== 'function') throw new Error('memory-acme needs a newer Mercury version');
    const key = (env.ACME_API_KEY ?? '').trim();
    const http = api.createHttpClient({ name: 'acme', baseUrl: env.ACME_BASE_URL || 'http://localhost:9000',
      headers: key ? { authorization: `Bearer ${key}` } : {} });
    const docId = (meta) => (meta.factId ? `mercury-fact-${meta.factId}` : undefined);

    api.registerMemoryProvider({
      name: 'acme',
      async remember(userId, content, meta = {}) {
        const r = await http.request('POST', '/memories', { body: { user: userId, id: docId(meta), content }, signal: meta.signal });
        return r?.id ?? docId(meta);
      },
      async recall(userId, query, k, opts = {}) {
        const r = await http.request('POST', '/search', { body: { user: userId, query, limit: k }, signal: opts.signal, allowStatus: [404] });
        return (r?.results ?? []).map((h) => ({ id: String(h.id), content: String(h.text), score: h.score }));
      },
      async forget(userId, idOrText, opts = {}) {
        if (opts.match === 'text') return; // implement only if the service can delete by text
        await http.request('DELETE', `/memories/${encodeURIComponent(idOrText)}`, { signal: opts.signal, allowStatus: [404] });
      },
      async health() {
        await http.request('GET', '/health');
        return { ok: true, detail: `acme at ${http.baseUrl}` };
      },
    });
  },
};
```

Rules the bundled plugins follow:

- Keys and URLs come from environment variables only (`~/.mercury/.env`), never from
  `config.yaml`. Document them in the plugin README and in `.env.example`.
- Keep one store per Mercury user (a bank, namespace or user id derived from `userId`), so users
  never see each other's memory.
- No vendor SDKs and no dependencies: an installed plugin is a copied folder in
  `<dataDir>/plugins/`, where nothing but Node built-ins and the `api` object resolve.
- Extra tools go through `api.registerTool`. Set `defaultState: 'yellow'` on a tool that should
  need approval by default (it is green otherwise; an admin can change it with
  `mercury tools state`). Check that your provider is the active one before the tool calls out.

### Bundled layout

A provider that ships with Mercury lives in `plugins/memory-<name>/`:

```
plugins/memory-<name>/
  package.json   name, version, description, "type": "module"
  index.mjs      the plugin (default export with setup(api))
  README.md      setup, env vars, limits
```

`mercury plugins bundled` lists it and `mercury plugins install memory-<name>` copies it into
`<dataDir>/plugins/` (idempotent, `--force` to overwrite). Plugins load at startup, so restart
Mercury after installing, then select the provider with `mercury memory provider use <name>`.

### Conformance tests

`tests/helpers/memory-provider-conformance.ts` runs the behaviours every provider must pass
(health, remember/recall/forget by id and by text, link-based deletes, redaction, timeouts,
errors without the API key, turn sync) against an in-process mock of the service:

```ts
import { join } from 'node:path';
import { runMemoryProviderConformance, startMock, type ConformanceSpec } from './helpers/memory-provider-conformance.js';

const KEY = 'acme_test_key_0123456789';
const spec: ConformanceSpec = {
  provider: 'acme',
  pluginPath: join(process.cwd(), 'plugins', 'memory-acme', 'index.mjs'),
  createMock: () => startMock((req) => { /* answer like the real API, keep an in-memory store */ }),
  env: (mock) => ({ ACME_BASE_URL: mock.url, ACME_API_KEY: KEY }),
  apiKey: KEY,      // must never appear in errors, events or request bodies
  syncTurn: false,  // set when the provider has no syncTurn
};
runMemoryProviderConformance(spec);
```

`tests/memory-supermemory.test.ts`, `tests/memory-hindsight.test.ts` and `tests/memory-mem0.test.ts`
are complete examples, including request-shape tests next to the shared suite.

## Gateway adapters

An **adapter** connects one messaging platform (Telegram, Slack, email, …) to the Mercury
**gateway**. It has exactly two jobs:

- **Inbound:** turn platform events into normalized `InboundMessage` objects and push each one into
  the gateway's *sink*. The gateway then handles pairing/identity, voice-memo transcription, triage,
  and runs an agent turn.
- **Outbound:** take an `OutboundMessage` (the agent's reply) and deliver it to the platform.

The adapter never talks to the agent directly — it only speaks the small `Adapter` contract. That
keeps every platform isolated and unit-testable.

### Architecture map (`packages/gateway/src/`)

| File | Role |
|---|---|
| `types.ts` | The SDK contract: `Adapter`, `AdapterFactory`, `AdapterDeps`, `InboundMessage`, `OutboundMessage`, `AdapterStatus`, `WebhookRequest`/`WebhookResponse`, `HttpTransport`. |
| `base.ts` | `BaseAdapter` (shared plumbing) + the `chunkText(text, max)` helper. |
| `registry.ts` | The `type` → factory map, plus `registerAdapterType()`, `adapterFactory()`, `adapterTypes()`. |
| `adapters/*.ts` | One file per platform (`telegram.ts`, `slack.ts`, `email.ts`, …). |
| `gateway.ts` | Instantiates adapters from config, routes inbound/outbound, and mounts webhooks at `/webhooks/<name>`. |
| `transport.ts` | The real `FetchTransport` used in production. |
| `index.ts` | Re-exports the whole package as `@mercury/gateway`. |

### The `Adapter` contract

```ts
interface Adapter {
  readonly name: string;                         // the config instance name (e.g. "telegram")
  readonly type: string;                         // the adapter type (e.g. "telegram")
  readonly textOnly?: boolean;                   // true → platform renders plain text only
  readonly canApprove?: boolean;                 // true -> people here are asked for approvals
  typed?(command: string, chatId: string): string; // how "approve 7f3a" has to be typed here
  start(sink: InboundSink): Promise<void>;       // begin polling / connect; push InboundMessage to sink
  stop(): Promise<void>;                         // stop loops and disconnect
  send(out: OutboundMessage): Promise<void>;     // deliver a reply
  status(): AdapterStatus;                        // { connected, detail?, error?, lastActivity? }
  handleWebhook?(req: WebhookRequest): Promise<WebhookResponse>; // only for HTTP-push platforms
}
```

A factory wires the contract to config and shared services:

```ts
type AdapterFactory = (name: string, config: Record<string, unknown>, deps: AdapterDeps) => Adapter;

interface AdapterDeps {
  transport: HttpTransport;   // ALWAYS do HTTP through this (testable, no real network in tests)
  logger: { info; warn; debug };
  publicUrl?: string;         // the server's public base URL (needed to register webhooks)
}
```

### What `BaseAdapter` gives you

Most adapters extend `BaseAdapter` instead of implementing the raw interface. It provides:

- **Config readers with env fallback:** `opt(key, ENV?)` returns the config value or the env var (or
  `undefined`); `need(key, ENV?)` does the same but throws a clear error if neither is set. Secret
  values support `${SECRET:name}` references (resolved and masked by core — see
  [SECURITY.md](SECURITY.md)).
- **Lifecycle:** `start(sink)` stores the sink, calls your `connect()`, and marks the adapter
  connected; `stop()` aborts all poll loops and calls your `disconnect()`. Both `connect()` and
  `disconnect()` are overridable no-ops.
- **`receive(msg)`** — push an inbound message. You omit `platform`; `BaseAdapter` stamps it with
  `this.name` and updates `lastActivity`.
- **`poll(fn, intervalMs = 0)`** — run `fn(signal)` in a loop until `stop()`. On error it logs and
  backs off exponentially (1s → 60s), then resumes. Ideal for long-polling.
- **`chunkText(text, max)`** (exported from `base.ts`) — split a long reply on paragraph/line/space
  boundaries so it fits the platform's size limit.
- `textOnly` defaults to `true`; set it to `false` when the platform renders rich markdown.
- `canApprove` defaults to `false`. Set it to `true` only when a person reads the platform and the platform vouches for
  the sender. Then a yellow tool asks in the chat. Otherwise `tools.approvals.unattended` decides.
- `typed(command, chatId)` returns the command itself. Override it when the platform needs a prefix (Discord: `/ask`).
- `inOrder(chat, text, handle)` - for adapters that poll: answers without holding up the next fetch, one chat in order,
  and lets the answer to an approval request go ahead.
- `send(out)` stays **abstract** — you must implement it.

### Two inbound patterns

**(a) Polling** — the adapter pulls from the platform on a loop. Use it when the platform has no way
to push to you (or you have no public URL). Examples: `telegram.ts` (long-polls `getUpdates`),
`email.ts` (polls an IMAP inbox for unseen mail; it is send-only if no `imapHost` is configured).
Pattern: verify credentials in `connect()`, then `this.poll(fn)`; inside `fn`, fetch new items and
call `receive()` per message.

**(b) HTTP-push webhooks** — the platform POSTs events to you. Implement `handleWebhook(req)`; the
gateway mounts it at **`/webhooks/<name>`** (so this needs `publicUrl` / a reachable server).
Examples: `slack.ts`, `webhook.ts`, `discord.ts`, `whatsapp.ts`. **Always verify the signature using
the raw `req.body`** (not a re-serialized object) before trusting the payload, then call `receive()`.

Some adapters do both or neither: `rss.ts` and `webchat.ts` are inbound-oriented, `linkedin.ts` is
effectively send-only.

### Configuring and activating an adapter

An adapter runs purely from config — no code toggles. Under `gateway` in your config:

```jsonc
{
  "gateway": {
    "enabled": true,                 // master switch; nothing runs if false
    "continuity": "per-user",        // or "per-chat"
    "adapters": {
      "telegram": {                  // <- the instance name (becomes adapter.name)
        "type": "telegram",          // <- REQUIRED: which factory to use
        "token": "${SECRET:tg_bot}"  // <- adapter-specific settings
      }
    }
  }
}
```

The gateway looks up the factory by `type` and throws `unknown adapter type "<type>"` if it is not
registered. Credentials come from the adapter's `need()/opt()` keys or their env fallbacks (e.g.
Telegram reads `token` or `TELEGRAM_BOT_TOKEN`; email reads `user`/`pass` or
`EMAIL_USER`/`EMAIL_PASSWORD`). Prefer `${SECRET:...}` references so secrets are stored and masked by
core rather than written in plaintext.

### Seeing the available adapters

- **Built-in types (20):** `telegram`, `discord`, `slack`, `whatsapp`, `signal`, `email`, `matrix`,
  `homeassistant`, `webhook`, `mattermost`, `teams`, `irc`, `sms`, `rss`, `webchat`, `cli`,
  `facebook`, `x`, `linkedin`, `calendar`.
- **`mercury gateway status`** prints `{ enabled, configured: [...instance names...], running: {...} }`
  for the current config.
- **`mercury plugins`** lists loaded plugins — a plugin may register *additional* adapter types.
- **`adapterTypes()`** (from `@mercury/gateway`) returns the full, sorted list of registered types at
  runtime (built-ins + any registered by plugins).

### Adding a new adapter

There are two routes. Pick **(a) the plugin route** for a private/third-party platform with no core
edits; pick **(b) the in-repo route** to contribute a first-class adapter to Mercury itself.

#### Route (a): plugin (recommended, no source edits)

1. Scaffold: `mercury new adapter myplatform` → writes `<dataDir>/plugins/myplatform/index.mjs`.
2. The skeleton registers the adapter via `api.registerAdapter(type, factory)`:

```js
// <dataDir>/plugins/myplatform/index.mjs
export default {
  name: 'myplatform-adapter',
  setup(api) {
    api.registerAdapter('myplatform', (config) => {
      let sink;
      let connected = false;
      return {
        name: 'myplatform',
        type: 'myplatform',
        textOnly: true,
        async start(s) { sink = s; connected = true; /* TODO connect / start polling */ },
        async stop() { connected = false; },
        async send(out) { api.logger.info('myplatform send', { chatId: out.chatId, text: out.text }); },
        status() { return { connected, detail: config.detail ?? '' }; },
        // Call this from your transport when a platform message arrives:
        receive(text, userId, chatId) { return sink?.({ platform: 'myplatform', userId, chatId: chatId ?? userId, text }); },
      };
    });
  },
};
```

3. Fill in `start`/`send` (and `handleWebhook` if the platform pushes). `api.registerAdapter`
   forwards to `registerAdapterType`, so your `type` becomes selectable in config.
4. Enable it: add `gateway.adapters.myplatform = { type: 'myplatform', ... }` and set
   `gateway.enabled: true`, then make sure the plugin is loaded (`plugins: [...]` in config).
5. **Restart** Mercury: plugins and adapters are connected at the start ([when a change counts](#when-a-change-counts)). Verify with `mercury plugins` and `mercury gateway status`.

#### Route (b): first-class, in-repo

1. Create `packages/gateway/src/adapters/<name>.ts` extending `BaseAdapter`.
2. Register it in `packages/gateway/src/registry.ts` (import + a factory entry).
3. Re-export it from `packages/gateway/src/index.ts`.

Below is a **complete, realistic polling adapter** for a fictional HTTP chat platform called
"Pigeon". It verifies a token in `connect()`, long-polls for new messages in `pollOnce()`, and sends
chunked replies. Every HTTP call goes through `deps.transport` so the adapter is fully unit-testable.

```ts
// packages/gateway/src/adapters/pigeon.ts
/**
 * Pigeon chat adapter (example). Inbound: long polling via GET /messages?since=<cursor>.
 * Outbound: POST /rooms/<room>/messages (1000-char chunks).
 * Config: token (or PIGEON_TOKEN), apiBase (optional, defaults to the public API; handy for tests).
 */
import { BaseAdapter, chunkText } from '../base.js';
import type { OutboundMessage } from '../types.js';

interface PigeonMessage {
  id: string;
  from: string;    // sender id
  room: string;    // conversation id
  body: string;
}

export class PigeonAdapter extends BaseAdapter {
  readonly type = 'pigeon';
  private cursor = '0';

  private get api(): string {
    return this.opt('apiBase') ?? 'https://api.pigeon.example';
  }

  private get auth(): Record<string, string> {
    return { authorization: `Bearer ${this.need('token', 'PIGEON_TOKEN')}` };
  }

  protected override async connect(): Promise<void> {
    const me = await this.deps.transport.request(`${this.api}/me`, { headers: this.auth });
    if (!me.ok) throw new Error(`pigeon /me failed: HTTP ${me.status}`);
    this.state.detail = 'long polling';
    this.poll((signal) => this.pollOnce(signal));
  }

  /** Fetch one batch of new messages (exposed for tests). */
  async pollOnce(signal?: AbortSignal): Promise<void> {
    const res = await this.deps.transport.request(
      `${this.api}/messages?since=${encodeURIComponent(this.cursor)}`,
      { headers: this.auth, signal, timeoutMs: 35_000 },
    );
    const data = await res.json<{ messages: PigeonMessage[] }>();
    for (const m of data.messages ?? []) {
      this.cursor = m.id;
      await this.receive({
        userId: m.from,
        chatId: m.room,
        text: m.body,
        messageId: m.id,
      });
    }
  }

  async send(out: OutboundMessage): Promise<void> {
    for (const text of chunkText(out.text, 1000)) {
      await this.deps.transport.request(`${this.api}/rooms/${encodeURIComponent(out.chatId)}/messages`, {
        method: 'POST',
        headers: { ...this.auth, 'content-type': 'application/json' },
        body: JSON.stringify({ body: text }),
      });
    }
  }
}
```

Then register the type in `registry.ts`:

```ts
// packages/gateway/src/registry.ts
import { PigeonAdapter } from './adapters/pigeon.js';          // add with the other imports

const factories = new Map<string, AdapterFactory>([
  // ...existing entries...
  ['pigeon', (n, c, d) => new PigeonAdapter(n, c, d)],         // add this entry
]);
```

And re-export it from `index.ts`:

```ts
// packages/gateway/src/index.ts
export * from './adapters/pigeon.js';                          // add with the other adapter exports
```

Rebuild (`npm run build`) and restart. `adapterTypes()` and `mercury gateway status` will now include
`pigeon`, and you can enable it with `gateway.adapters.mypigeon = { type: 'pigeon', token: '...' }`.

### A complete unit test (MockTransport)

Adapters are tested with the project's scriptable `MockTransport` (`tests/mock-transport.ts`) — no
real network. It records every request and answers from registered routes. Mirror the style of the
existing adapter tests in `tests/integrations.test.ts`:

```ts
// tests/adapter-pigeon.test.ts
import { describe, expect, it } from 'vitest';
import { createLogger } from '@mercury/core';
import { PigeonAdapter, type InboundMessage } from '@mercury/gateway';
import { MockTransport } from './mock-transport.js';

describe('PigeonAdapter', () => {
  it('polls new messages into the sink and sends chunked replies', async () => {
    const transport = new MockTransport()
      .on('/me', { body: { ok: true } })
      .on('/messages', { body: { messages: [{ id: 'm1', from: 'u42', room: 'r7', body: 'hello pigeon' }] } })
      .on('/rooms/', { body: { ok: true } });

    const inbound: InboundMessage[] = [];
    const pigeon = new PigeonAdapter(
      'pigeon',
      { token: 'T', apiBase: 'http://pigeon.test' },
      { transport, logger: createLogger('error') },
    );

    await pigeon.start(async (m) => void inbound.push(m));
    await pigeon.pollOnce();           // drive one poll deterministically
    await pigeon.stop();

    expect(inbound[0]).toMatchObject({ platform: 'pigeon', userId: 'u42', chatId: 'r7', text: 'hello pigeon' });

    await pigeon.send({ chatId: 'r7', text: 'hi back' });
    const sent = transport.last('/rooms/')!;
    expect(sent.method).toBe('POST');
    expect(JSON.parse(sent.body!)).toMatchObject({ body: 'hi back' });
  });

  it('reports a clear error when the token is rejected', async () => {
    const transport = new MockTransport().on('/me', { status: 401, body: 'nope' });
    const pigeon = new PigeonAdapter('pigeon', { token: 'bad', apiBase: 'http://pigeon.test' }, { transport, logger: createLogger('error') });
    await expect(pigeon.start(async () => undefined)).rejects.toThrow(/HTTP 401/);
  });
});
```

Run just this file with `npx vitest run tests/adapter-pigeon.test.ts`. (The Pigeon adapter above is a
documentation example and is not shipped; copy it into the repo if you want to try the test live.)

### Conventions and gotchas

- **Always use `deps.transport`** for HTTP — never `fetch` directly — or your adapter can't be tested
  with `MockTransport`.
- **Chunk outbound text** with `chunkText(out.text, <limit>)` to respect platform size caps.
- **Keep `textOnly` honest:** `true` for plain-text platforms (SMS, IRC), `false` when markdown is
  rendered.
- **Read secrets via `need()/opt()` with an env fallback**, and prefer `${SECRET:...}` references.
- **Verify webhook signatures against the raw `req.body`.** Re-serializing the JSON changes bytes and
  breaks HMAC/Ed25519 checks. Treat all webhook input as untrusted.
- **Restart after a change** to a plugin or an adapter.
- Let errors in `poll(fn)` propagate — `BaseAdapter` logs them and backs off; swallowing them hides
  outages from `status()`.

## Proactive skills

What the proactive work does and how to switch it on is in the topic [proactive](help/proactive.md). This part is for writing a skill for it.

Proactive skills are not code. They are the same text-based AgentSkills.io SKILL.md skills as the Skills panel, so there is a single skill model across the product. A proactive
skill is an ordinary SKILL.md whose `metadata` carries the proactive behaviour. Because they are
normal registry skills, they also appear in the Skills panel (marked with a "Proactive" badge); the
Proactive panel manages their enablement and the companion's behaviour.

Proactive metadata fields (in the SKILL.md YAML `metadata` block):

- `proactive: true` - marks the skill as a proactive/companion skill (this is what lists it in the
  Proactive panel and loads it via `loadProactiveSkills`).
- `kind` - the plan kind, e.g. `team.news`, `calendar.dayahead`, `briefing.morning`. Deterministic
  kinds (`calendar.dayahead`, `briefing.morning`) are carried through without an LLM task.
- `trigger` - the user-profile field that fires the skill, e.g. `favouriteTeams`, `interests`,
  `movieGenres`, `watchedProducts`, `stocks`, `trips`. For each value in that field a plan is built.
- `requiresPlatform` - an adapter the skill needs (e.g. `calendar`, `email`); when it is missing the
  skill skips gracefully.
- `deterministic: true` - the plan is produced without an LLM call.
- `rerunHours` - minimum hours between two scheduled runs of this skill for the same
  subject. Without it the skill uses `proactive.dedup.rerunHours` (20). Use `0` for a skill that
  must check on every daemon cycle, as `urgent-mail` does.

The body may contain `{{value}}` (the current trigger value, e.g. one team or one interest) and, for
travel, `{{destination}}` / `{{dates}}` / `{{notes}}`. `buildPlans(view, config, defs)` loads the
proactive skill definitions, expands each trigger field across the profile, and substitutes those
placeholders. The nine built-ins live under `skills/<slug>/SKILL.md` (team-news, calendar-day-ahead,
movie-recommendations, product-offers, urgent-mail, interest-news, stocks-watch, travel-prep,
morning-briefing).

How the companion DERIVES skills. As the companion learns about a user - from `USER.md` and
`~/.mercury/user-profile.json` - `deriveProactiveSkills` (in `packages/core/src/proactive/derive.ts`)
turns the user's expectations and learned preferences into new proactive SKILL.md skills that help
fulfil those expectations. Derivation never overwrites an existing skill, dedups within a run,
respects a configurable cap (`DEFAULT_DERIVE_MAX`), and skips expectations already covered by a skill.
It runs automatically on companion cycles and on demand via the Proactive panel's "Derive skills from
my preferences" button (`POST /api/proactive/derive`).

To add a proactive skill:

1. By hand / bundled: add `skills/<slug>/SKILL.md` with the proactive `metadata` above. Use
   `{{value}}` in the body if it has a `trigger` field.
2. From the UI: use the "Add a proactive skill" form in the Proactive panel (name, description,
   trigger, body), which calls `POST /api/proactive/skills` and writes a user SKILL.md with the
   proactive metadata.
3. Per-skill enablement lives in `config.proactive.skills` keyed by the skill slug; legacy camelCase
   keys migrate automatically on config load.
4. Give a built-in skill its texts in `locales/en.json` and `locales/de.json`, in the group for proactive skills.
5. Add offline tests in `tests/proactive-daemon.test.ts` (loadProactiveSkills + buildPlans +
   derivation).

### Not repeating yourself: DRY delivery

The daemon runs every few minutes and builds one plan per trigger value, so the same skill sees the
same subject (one interest, one team, one product) many times. The companion remembers
what it has delivered and sends each piece of information once, so an interest such as
"environment-variable-based configuration" does not produce the same message with the same sources
every day. The helpers are pure functions in `packages/core/src/proactive/dedup.ts`; the daemon
uses them in four places.

1. Subject key. Every plan has a key `skill::subject`, where the subject is the trigger value,
   lowercased and with punctuation collapsed (`subjectKey`). Everything below is per key.
2. Prompt. Before the subagent runs, the daemon reads what was delivered for the key in the last
   `proactive.dedup.windowDays` days (`ProactiveService.deliveryHistory`) and appends a block
   "## Do not repeat yourself" to the task (`dedupNote`). It lists the headlines and sources already
   delivered and tells the subagent to reply with exactly `NO_NEW_ITEMS` when it found nothing new.
   A skill body does not need to repeat this rule, but it may (see `skills/interest-news`).
3. Delivery check. Before a result becomes a companion event (`ProactiveDaemon.deliver`):
   - a `NO_NEW_ITEMS` reply is not delivered;
   - a message whose normalised text equals an earlier delivery is not delivered;
   - item blocks are removed when all their source URLs were delivered before, or, for an item
     without URLs, when its headline was (`dropSeenItems`); their lines in a trailing "Sources:"
     list go too;
   - the rest is checked again (`compareWithHistory`): it is a repeat when all its URLs, or all its
     headlines, were delivered before, or, with neither, when its wording is nearly the same
     (token Jaccard 0.85 or more).
   A suppressed message counts in `DaemonRunResult.repeats`. URLs are compared without `www.`, the
   fragment, tracking parameters such as `utm_*`, `ref`, `fbclid` and `gclid`, and a trailing slash.
   Sources delivered by the same skill for another subject also count as seen, so two overlapping
   interests do not both deliver one article.
4. Rerun gap. On the schedule a key is not run again until its rerun gap has passed
   (`metadata.rerunHours` or `proactive.dedup.rerunHours`). The time of the last attempt is kept in
   the kv table (`proactive.attempt:<key>`), also when nothing was delivered. The plans that are due
   run least-recently-run first, so `proactive.daemon.maxPerRun` rotates through all subjects.
   Manual runs ("Run companion now", `POST /api/proactive/daemon/run`, `mercury proactive daemon`)
   call `runOnce({ force: true })`: they skip the gap but not the delivery check.

What gets stored. Each delivered event carries `data.dedup`: the key, a sha256 of the normalised
text, the normalised URLs, the item headlines (bold lead-ins such as `**Headline**` and Markdown
headings; labels such as "Why it matters:" are not headlines) and a capped list of content words.
There is no extra table. Events without `data.dedup` (written by an old installation) are matched by
kind and title and fingerprinted from their body.

Writing a skill that works well with this. Start each item with a bold headline on its own line and
give its source URL in the item, for example:

    **dotenv 17 ships encrypted .env files** (2026-12-19)
    One or two sentences on what changed.
    Source(s): https://example.org/dotenv-17

Items without a URL can only be matched by headline, and a message without headlines or URLs only
by its wording.

Configuration (`proactive.dedup` in `config.yaml`):

- `enabled` (default `true`) - `false` turns the repeat check off.
- `rerunHours` (default `20`, 0 to 720) - minimum gap between two scheduled runs of one skill for
  one subject; 0 means every daemon cycle.
- `windowDays` (default `30`, 1 to 365) - how far back deliveries are remembered.

The digest of deferred low-priority events (`proactive.digestCron`) lists the same title and lead
headline once with a count, for example `(x3)`. Offline tests: `tests/proactive-dedup.test.ts`.

## Use Mercury inside your own program

`@mercury/runtime` starts a complete Mercury in your own Node.js program. It is not on npm by itself, so your code must live in a copy of the repository or link to one.

```ts
import { createMercury } from '@mercury/runtime';

const m = await createMercury({ startServices: false });
const r = await m.commands.handle({ principal: m.principalFor(), input: 'Hello', platform: 'cli' });
console.log(r.output, r.sessionId);
await m.shutdown();
```

| Option | Meaning |
|---|---|
| `configFile` | another configuration file |
| `overrides` | settings that win over all others |
| `isolated` | ignore configuration files and environment |
| `startServices` | `false`: no schedules, chat platforms and tool servers |
| `logger`, `transport` | your own log, your own HTTP client for the adapters |

`m.principalFor()` is the first administrator, `m.principalFor('anna')` another user. The rights and limits of this user hold here too.

## Documentation

Each subject has one home; other documents link to it. The map is [docs/README](README.md).

| Document | How it is made |
|---|---|
| `docs/reference/`, except `COMMANDS.md` | written by `node scripts/gen-reference.mjs` from the code and the explanations in `scripts/docs/`. Never change these files by hand |
| `docs/reference/COMMANDS.md` and the guides | by hand |
| `docs/diagrams/` | drawn by `node scripts/gen-diagrams.mjs`, for light and dark pages. Change the script, never the pictures |
| `docs/help/` and `docs/help/de/` | by hand, in both languages; `mercury help` and the web interface show them |

`tests/docs-complete.test.ts` fails when a setting, address, table, event, variable or command has no explanation, and when a document names one that does not exist or links to a missing heading. Documents describe the current version only; older ones belong into the two change logs.
