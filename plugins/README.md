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

## Layout

```
plugins/
  memory-<name>/
    package.json      name, version (used for idempotent installs), description, "type": "module"
    index.mjs         default export: (api) => { ... }   (or index.js / dist/index.js)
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
