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

- **Built-in types (19):** `telegram`, `discord`, `slack`, `whatsapp`, `signal`, `email`, `matrix`,
  `homeassistant`, `webhook`, `mattermost`, `teams`, `irc`, `sms`, `rss`, `webchat`, `cli`,
  `facebook`, `x`, `linkedin`.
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
