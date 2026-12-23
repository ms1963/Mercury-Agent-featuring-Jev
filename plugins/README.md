# Bundled plugins

First-party plugins that ship with Mercury (in the repo, the npm package and the Docker image) but are
**not loaded** until you install them. Mercury only loads plugins from `<dataDir>/plugins`
(`~/.mercury/plugins`), at startup.

```
mercury plugins bundled                  # list what ships here
mercury plugins install memory-<name>    # copy plugins/memory-<name>/ into ~/.mercury/plugins
mercury plugins install memory-<name>    # again: "unchanged" (same version) or refreshed (newer version)
# restart Mercury / the server, then:
mercury memory provider use <name>       # select the one external memory provider
mercury memory provider status --json    # selection, health, error counts, links
mercury memory provider off              # stop sending anything to it
```

Installing copies files only. It does not select a memory provider, enable tools or change approvals:
a memory provider receives nothing until `memory.external.provider` names it, and tools a plugin
registers follow the normal tool states (`mercury tools state <tool> yellow` to require approval).
`--force` reinstalls from scratch.

## What ships here

| Plugin | Provider name | Talks to | Help |
|---|---|---|---|
| `memory-mem0` | `mem0` | self-hosted Mem0 server or the Mem0 Platform (`MEM0_*` env vars) | `mercury help memory-mem0` |
| `memory-hindsight` | `hindsight` | a Hindsight server or Hindsight Cloud (`HINDSIGHT_*` env vars); tool `hindsight_reflect` (yellow) | `mercury help memory-hindsight` |
| `memory-supermemory` | `supermemory` | the Supermemory cloud or a local server (`SUPERMEMORY_*` env vars); tool `supermemory_profile` (green) | `mercury help memory-supermemory` |

How to use them, step by step (which provider to choose, the settings, how to check it works, how to turn it
off): `mercury help memory`. Each provider's help topic has a tested self-hosted setup with OpenRouter; all
three passed a live test on 2026-12-19 (details and the known Supermemory forget-by-text issue in
`docs/CHANGELOG_DETAILS.md`). Each plugin folder's README has a quick start.

## Layout

```
plugins/
  memory-<name>/
    package.json      name, version (used for idempotent installs), description, "type": "module"
    index.mjs         default export: { name, version, setup(api) { ... } }   (or index.js / dist/index.js)
    README.md         what it sends where, the env vars it reads
```

A bare name passed to `mercury plugins install` resolves here when it is not an existing local path.

## Memory provider plugins

A memory provider plugin calls `api.registerMemoryProvider(provider)` with a `MemoryProvider`
(see `packages/core/src/memory/providers.ts`):

- `remember(userId, content, meta?)`: `meta` carries `kind`, `namespace`, `scope`, `tags`, `source`, the
  Mercury `factId` and an abort `signal`. Return the provider's id (a string or `{ id }`) so Mercury can
  propagate deletes.
- `recall(userId, query, k, opts?)`: `opts` carries `namespace`, `scope`, `sessionId`, `signal`.
- `forget?(userId, id, opts?)`: `opts.match` is `'id'` (a provider id returned by `remember`) or `'text'`.
- `health?()` and `syncTurn?(userId, sessionId, messages, opts?)` are optional.

Mercury redacts everything before it reaches the provider, applies `memory.external.timeoutMs`, retries a
failed write once and never lets a provider error break a memory operation.

Use `api.safeFetch(url, init, { timeoutMs })` for all HTTP calls: it applies Mercury's SSRF guard,
`memory.external.allowedHosts` and the timeout. Read configuration from `memory.external.*` and from
environment variables in `~/.mercury/.env` (custom top-level config keys are dropped by the schema).

For JSON APIs, `api.createHttpClient({ name, baseUrl, headers, timeoutMs })` wraps `api.safeFetch`:
`client.request(method, path, { body, query, signal, allowStatus })` sends JSON, parses the answer
(`undefined` when empty or when the status is listed in `allowStatus`, e.g. `[404]`) and throws short
errors without the header values (keys): `<name> <METHOD> <path> -> HTTP <status>: <excerpt>` (code
`provider_http`, `err.upstreamStatus`) or `<name> <METHOD> <path> failed: <reason>` (code
`provider_unreachable`, also for timeouts). It lives in core (`packages/core/src/memory/http.ts`)
because an installed plugin is a copied folder that cannot import repo files or `@mercury/core`.
A self-hosted provider on localhost or the LAN needs `memory.external.allowPrivateNetworks: true`.

## Plugin tools and approvals

Tools registered with `api.registerTool` go through the normal executor: policy, permissions and the
traffic-light state. A plugin tool may set `defaultState: 'yellow'` (approval required) or `'red'`
(blocked) as its default; without it the default is green. An admin override always wins:
`mercury tools state <tool> green|yellow|red` (setting the default again clears the override).

## Testing

`tests/helpers/memory-provider-conformance.ts` is the conformance kit every bundled provider passes:
`runMemoryProviderConformance({ provider, pluginPath, createMock, env, apiKey })` runs remember, recall,
forget by id and by text, user isolation, error surfacing, timeout, id mapping, outbound redaction and
dedup with local facts against a `node:http` mock (`startMock`) that reproduces the provider's API.
