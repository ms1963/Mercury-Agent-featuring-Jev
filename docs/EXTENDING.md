# Extending Mercury

Mercury loads extensions from the repository (bundled) and from `$MERCURY_HOME` (default `~/.mercury`).
Scaffold any of them with `mercury new <tool|skill|workflow|adapter|plugin> <name>`.

| Extension | Location | Format |
|---|---|---|
| Polyglot tool | `tools/<name>/`, `$MERCURY_HOME/tools/<name>/`, `tools.polyglotDirs` | `tool.json` + any executable |
| Skill | `skills/<name>/`, `$MERCURY_HOME/skills/<name>/`, `skills.dirs` | `SKILL.md` (agentskills.io frontmatter) |
| Workflow | `workflows/*.yaml`, `$MERCURY_HOME/workflows/*.yaml` | YAML naming a template `type` |
| Personality | `personalities/*.md` | Markdown system-prompt overlay |
| Add-In | `$MERCURY_HOME/addins/<name>/` | declarative bundle of tools / personalities / permission profiles (no source edits) |
| Permission profile | `$MERCURY_HOME/permissions/` | declarative per-agent/personality policy (single policy or name→policy map) |
| Plugin | `$MERCURY_HOME/plugins/<name>.mjs` or `<name>/index.js`, `plugins: [...]` in config | ES module exporting a `Plugin` |
| Gateway adapter | via plugin `registerAdapter()`, or in-repo `packages/gateway/src/adapters/` + `registry.ts` | class extending `BaseAdapter` / implementing `Adapter` |
| MCP server tools | `mcp.servers` in config / `mercury mcp` | any MCP server (stdio / HTTP) |

## Polyglot tools (any language)

A tool is a folder with a `tool.json` manifest. Mercury writes the JSON arguments to the process's
**stdin** and returns its **stdout** as the tool result (a non-zero exit code is reported as an error).

```json
{
  "name": "slugify",
  "description": "Turn a title into a URL-friendly slug.",
  "toolset": "polyglot",
  "risk": "safe",
  "parameters": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] },
  "command": ["node", "main.mjs"],
  "requires": ["node"]
}
```

- `risk`: `safe` runs freely; riskier levels go through approval gating (see [SECURITY.md](SECURITY.md)).
- `requires`: binaries that must exist on `PATH`; the tool is hidden when they are missing.
- Examples: `tools/word_count_py` (Python), `tools/slugify_js` (JavaScript), `tools/hash_go` (Go).

## Skills

```markdown
---
name: code-review
description: Review a code change for bugs and security issues. Use when the user asks for a review.
metadata: { version: 1, tags: [code, quality] }
---
# Code review
1. Read the files — do not guess.
...
```

The `description` is shown to the model so it can decide when to load the skill. Skills are also
exposed as MCP prompts and `skill://` resources. Install with `mercury skills install <path|git-url>`.

## Workflows

```yaml
name: debate
description: Two agents argue, a judge decides.
type: debate            # single | pipeline | round-robin | coordinator-worker | tree |
                        # map-reduce | router | blackboard | debate
agents:
  - { name: proponent, role: Argue FOR the proposition. }
  - { name: opponent,  role: Argue AGAINST the proposition. }
  - { name: judge,     role: Weigh both sides and give a verdict. }
options: { rounds: 2 }
budget: { maxRuns: 8 }
```

Run with `mercury workflow run debate "Remote work is better"`, from the web UI, or via the
`run_workflow` MCP tool. `auto` lets the decision engine pick a workflow.

## Add-Ins (declarative, no source edits)

An **Add-In** is a self-contained bundle under `$MERCURY_HOME/addins/<name>/` that can ship
polyglot tools, personality `*.md` overlays and permission profiles together — end users install
capabilities by dropping a folder in, never by editing Mercury's source. Discovery is additive and
backward-compatible: the legacy `personalities/`, `tools/` and `plugins/` scans keep working. The
loader skips malformed manifests and any entry that tries to escape the add-ins root (`../` paths),
recording a warning rather than failing. Scaffold and inspect:

```bash
mercury addin scaffold my_pack     # writes a starter bundle under <dataDir>/addins/my_pack
mercury addin list                 # shows discovered add-ins and any load warnings
```

Full manifest format and layout: [ADDINS.md](ADDINS.md).

## Permission profiles

A permission profile is a declarative policy bound to an agent or personality, placed under
`$MERCURY_HOME/permissions/` (a single policy, or a `name → policy` map). The effective policy for a
run is the **strict intersection** of the base policy and the active profile — deny-lists union,
`maxToolRisk` takes the minimum, and allow-lists are intersected — so a profile can only
further-restrict, never escalate privileges. Inspect with `mercury perms list` and
`mercury perms show <personality>`. Semantics and a worked example: [PERMISSIONS.md](PERMISSIONS.md).

### Code-execution approval policy

Code-execution tools (toolsets `code`, `exec`, `process`) are gated by a dedicated policy
independent of a tool's `risk`:

```yaml
tools:
  codeExecution:
    approval: ask      # ask (default) | allow | deny
    timeoutMs: 120000  # how long an approval request waits before timing out
```

`deny` blocks every code-execution tool outright; `allow` runs non-tainted calls straight through;
`ask` routes each call through the approval seam, which in the web UI renders an inline Approve/Deny
card showing the code about to run. For the human-in-the-loop answer to work, the requesting platform
must be in `security.apiAnswerablePlatforms` (defaults to `['web']`). An admin `deny` permission rule
still wins over `allow`.

## Plugins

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

## Writing a memory provider

A memory provider mirrors Mercury's facts to an external memory service and adds its hits to
recall. Mercury ships three as bundled plugins (Mem0, Hindsight, Supermemory; Holographic is not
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
5. **Restart** Mercury — unlike tools/skills (which hot-reload), plugins and adapters are wired at
   startup. Verify with `mercury plugins` and `mercury gateway status`.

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
- **Restart after plugin/adapter changes** — they are wired at startup (tools and skills hot-reload;
  adapters do not).
- Let errors in `poll(fn)` propagate — `BaseAdapter` logs them and backs off; swallowing them hides
  outages from `status()`.

### See also

- [Plugins](#plugins) — the `registerAdapter` entry point and the full `PluginAPI`.
- **MCP server tools** (`mcp.servers` in config / `mercury mcp`) — exposing tools/prompts over the
  Model Context Protocol is a different integration surface from gateway adapters; see the MCP section
  of [HANDBOOK.md](HANDBOOK.md).
- The gateway user guide in [HANDBOOK.md](HANDBOOK.md) covers per-platform config keys and pairing.

## LLM and decision providers

An `LLMProvider` implements `chat()` / streaming for a `provider/model` id; a `DecisionProvider`
answers typed questions (`choice`, `boolean`, `score` …) with confidences. Register both from a plugin.
The built-in Jev provider (`packages/core/src/decision/jev.ts`) is a compact reference.

### Configuring LLM models at runtime

Models and providers can be listed, added and selected without editing `config.yaml` by hand, from the
LLM panel or the API:

- `GET /api/llm/models` — the active/default model, the configured providers, and every known model
  profile (the data the LLM panel renders).
- `POST /api/llm/models` (auth `config.manage`) — register a provider (if new) and a model profile,
  persist both to `config.yaml`, and register them live so the model is immediately selectable. Body:
  `{ provider, model, type?, baseUrl?, apiKeyEnv?, apiKey?, displayName?, params?, tags?, contextWindow?, maxOutputTokens?, vision?, tools? }`.
  `params` (`temperature`, `top_p`, `seed`, ...) and `maxOutputTokens` are sent with every request to the
  model. Fields that Mercury sets itself, such as `messages` or `stream`, are refused (400).
  Prefer `apiKeyEnv` so no secret is written to disk; a raw `apiKey`, if supplied, is persisted with
  the config file locked to `0600`. An invalid provider type/baseUrl is rejected before anything is
  persisted.
- `PUT` / `DELETE /api/llm/models/<id>` and `PUT` / `DELETE /api/llm/providers/<id>` (auth
  `config.manage`): edit or delete the models and providers a user entered (`llm.models`,
  `llm.providers`); built-in and environment entries are read-only (400). The active model, the
  configured default and fallback/routing models cannot be deleted (409), nor can a provider in use.
  A raw `apiKey` is write-only (blank keeps it, `clearApiKey: true` removes it).
- `POST /api/llm/active` — set the active model live; pass `{ persist: true }` to also write it to
  `config.yaml` so it survives a restart.

Per session, `POST /api/chat` accepts a `model` so a new chat runs on a chosen model, falling back to
the default/fallback chain when it is unavailable.

### Presentation (.pptx) generation tool

The built-in `generate_pptx` tool (`packages/tools/src/builtin/presentations.ts`) renders a structured
outline into a valid PowerPoint deck via python-pptx and validates it by re-parsing the output. It
pairs with the `skills/pptx-deck/` skill (`SKILL.md` + standalone `gen_pptx.py`), which is the model to
follow for any tool that shells out to a language runtime and then verifies its own artifact.

## Proactive agent & user profile

Mercury has a proactive "companion" agent: a background daemon that reads a user-owned
profile, runs profile-driven skills on a schedule, and surfaces suggestions/digests in the Web UI
(the "Duet" side panel in chat) and over configured notification channels. This section documents the
profile file, its sensitivity, the Proactive toggle behaviour, the shipped skills, and how to add one.

### The user profile file

Path: `<dataDir>/user-profile.json` (default `~/.mercury/user-profile.json`, or `config.profile.path`
if set). A copy of the template is in [user-profile.example.json](user-profile.example.json). The
schema (`packages/core/src/profile/schema.ts`, zod-validated) has three parts:

- `expectations` (string[]) - free-form statements of what you want Mercury to do proactively, e.g.
  "Tell me about new FC Bayern results" or "Warn me about urgent mail". USER-AUTHORED.
- `preferences` (object) - structured settings the skills read: `favouriteTeams`, `interests`,
  `movieGenres`, `watchedProducts`, plus `locale`, `timezone` and a `notify` target
  (`{platform, target}`). Unknown keys are preserved (passthrough). USER-AUTHORED.
- `learned` (array) - facts Mercury appends from session reflection, each with `category`
  (interest/like/dislike/team/product/person/topic/preference/other), `value`, `provenance`,
  `timestamp` and a 0..1 `confidence`. MERCURY-OWNED (append-only).

Ownership rule enforced by the store (`packages/core/src/profile/store.ts`): the user edits
`expectations` and `preferences` by hand; Mercury ONLY appends/extends `learned` and never clobbers
user-authored fields.

### Sensitivity and permissions

The profile is treated as highly sensitive:

- The file is written with mode `0600` (owner read/write only); the store re-asserts this on every save.
- Logs and the Web UI receive only a REDACTED view (`store.redact()`): expectation/learned counts and
  preference KEY names, never the values. No profile contents are ever logged.
- The Duet/companion surfaces show a content-free profile summary line (counts), not raw facts.

### How learning works (reflection)

After a session, the reflector (`packages/core/src/reflection/reflector.ts`) can extract observations
about the user; the `ProfileLearner` (`packages/core/src/profile/learner.ts`) categorises them and
appends de-duplicated items to `learned` (a repeated observation reinforces confidence rather than
adding a duplicate). Trigger it manually with `mercury user-profile reflect` or the `/reflect` slash
command; inspect the profile with `mercury user-profile show` or `/profile`.

IMPORTANT: learning runs regardless of the Proactive toggle. `config.profile.learnFromReflection`
(default true) gates learning; `config.proactive.enabled` gates only the proactive ACTIONS. Turning the
companion off does not stop Mercury from learning about you (and vice versa).

### The Proactive toggle and the companion daemon

Two independent switches, both configurable in the Web UI (Operate > Proactive) and in config:

- `config.proactive.enabled` (default FALSE) - master switch. OFF = the daemon takes no proactive
  actions at all (no skills run, no notifications sent). Event rules/digests are unaffected.
- `config.proactive.daemon.enabled` (default FALSE) - runs the companion on a schedule
  (`daemon.cron`, default every 4 hours; `daemon.maxPerRun`, default 4 skills per cycle). With the
  master switch ON but the daemon OFF, you can still run a cycle on demand ("Run now" / the daemon
  command).

The daemon (`packages/core/src/proactive/daemon.ts`) reads the profile + connected adapters and spawns
a subagent per enabled skill; results flow to the pending/digest surface and to `config.proactive.delivery`
(or a skill/profile `notify` override). The Web UI "Duet" side panel in chat is the user-facing
presentation of this output: suggestions can be kept, dismissed, or sent into the main chat.

### The shipped profile-driven skills

Each is independently toggleable under `config.proactive.skills.*` (all default true):

- `teamNews` - results/fixtures for `preferences.favouriteTeams`.
- `calendar` - today's meetings with deterministic prep (backed by the calendar
  adapter).
- `movies` - recommendations matching `preferences.movieGenres`.
- `productOffers` - price/offer drops for `preferences.watchedProducts`.
- `mail` - urgent/important unread mail (needs a mail adapter).
- `interestNews` - news digests for `preferences.interests`.
- `morningBriefing` - a daily digest aggregating top priorities, today's meetings and
  pending companion items; see "Morning briefing" below.

Graceful degradation: if a skill's required adapter or credential is not configured, the skill SKIPS
with a clear log line - it never crashes the daemon or the cycle. (Mercury's own gateway adapters are
used; there is deliberately no synthetic data.)

### Proactive (companion) skills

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
4. Add bilingual strings for any built-in slug to `locales/en.json` and `locales/de.json` under
   `proactive.skill.*`.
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

### Calendar adapter

The `calendar` proactive skill and the morning briefing read real meetings from a file-backed
calendar. There are two pieces:

- **Core provider** (`packages/core/src/proactive/calendar.ts`). `FileCalendarProvider` implements the
  `CalendarProvider` contract (`listEvents(opts?)`), reading events from a JSON file. The file is
  either a bare array or a `{ "events": [...] }` wrapper; each event has `id`, `title` (or `summary`),
  `start` (ISO-8601; `startsAt`/`when` also accepted), and optional `end`, `location`, `attendees`,
  `notes`, `context`. Entries without a usable title or a parseable start are skipped. A missing or
  malformed file yields an empty calendar (it never throws). Helpers `parseCalendarEvents`,
  `eventsOnDay`, `upcomingEvents`, `formatEventWhen` and `buildMeetingPrep` are exported; meeting prep
  is a deterministic checklist derived only from the event fields (no LLM, no network).
- **Gateway adapter** (`packages/gateway/src/adapters/calendar.ts`). `CalendarAdapter` (type
  `calendar`) wraps `FileCalendarProvider`. It is read-only: `send()` is a no-op (there is no outbound
  channel to a calendar). It exposes `listEvents(opts?)` and `meetingPrep(day?)`, and is registered in
  the adapter registry (bringing the built-in count to 20).

Configuration. The file path comes from `config.proactive.calendar.file`, or env
`MERCURY_CALENDAR_FILE`, defaulting to `<dataDir>/calendar.json`. Example events file:

    {
      "events": [
        {
          "id": "standup-2026-06-15",
          "title": "Team standup",
          "start": "2026-06-15T09:00:00.000Z",
          "end": "2026-06-15T09:15:00.000Z",
          "attendees": ["Alice", "Bob"],
          "location": "Room 4",
          "context": "PRD-12"
        }
      ]
    }

The daemon reads the provider directly: when a calendar is wired, the `calendar` skill is fulfilled
deterministically from it (instead of spawning a subagent), so it always produces real meeting prep.

### Morning briefing

`buildMorningBriefing` (`packages/core/src/proactive/briefing.ts`) is a pure function that composes one
daily digest as short Markdown. It lists up to three top priorities (headline, subject and source, ranked by
the stored priority score, ties broken by recency), today's meetings from the calendar provider with
prep, the pending items that are not among the priorities, and the look-ups that brought nothing. An
earlier briefing is never an item. A look-up without a result (`isLookupWithoutResult` in `dedup.ts`) is
never ranked. The function draws expectations from the profile when there is nothing to report. It is
deterministic (locale-independent date label) and never performs I/O itself.

Learned interests are sentences written by session reflection. `interestTopic`
(`packages/core/src/profile/interest-topic.ts`) extracts the subject from them, and
`UserProfileStore.forSkills` passes only subjects on to the skills. A sentence about how the user works
has no subject and starts no search.

The daemon exposes `generateBriefing(now?)` (build on demand) and `runBriefing(now?)` (build and ingest
as a companion event). `runOnce()` produces the briefing at the END of each cycle, AFTER the normal
skills, and ingests it as a Duet item; it does not spawn a subagent and is excluded from the
`maxPerRun` cap and the `ran` count. Surfaces:

- CLI: `mercury proactive briefing` prints the briefing body.
- Chat: the `/briefing` slash command (wired through the runtime, consistent with `/profile` and
  `/reflect`).
- Config: `config.proactive.skills.morningBriefing` (default true) toggles the scheduled Duet item;
  the CLI and slash command generate on demand regardless of the toggle.
