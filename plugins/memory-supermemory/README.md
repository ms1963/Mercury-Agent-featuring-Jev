# memory-supermemory

Supermemory memory provider for Mercury (provider name `supermemory`, API v5). Full guide:
`mercury help memory-supermemory`.

- **Sends:** redacted Mercury facts (one Supermemory document per fact, and, only with
  `memory.external.syncTurns: true`, redacted turns) to Supermemory, one namespace per user; searches that
  namespace on recall; deletes the document when the linked Mercury fact is forgotten.
- **Reads (from `~/.mercury/.env`):** `SUPERMEMORY_BASE_URL` (default `https://api.supermemory.ai`),
  `SUPERMEMORY_API_KEY` (required), `SUPERMEMORY_NAMESPACE` (default `mercury-{userId}`),
  `SUPERMEMORY_SEARCH_MODE` (`hybrid` | `memories` | `chunks`, default `hybrid`).
- **Tool:** `supermemory_profile` (toolset `memory`, risk safe, read-only, GREEN) returns the user's
  static and dynamic profile.
- **No SDK:** plain HTTP through Mercury's guarded client.

## Quick start (local server)

```
mercury plugins install memory-supermemory
# ~/.mercury/.env: SUPERMEMORY_BASE_URL=http://localhost:6767, SUPERMEMORY_API_KEY=<content of <data dir>/api-key>
# config.yaml:     memory.external.allowPrivateNetworks: true, memory.external.timeoutMs: 60000
mercury memory provider use supermemory   # then restart Mercury
mercury memory provider status            # expect "supermemory" ACTIVE and Health: OK
```

For the cloud, set only `SUPERMEMORY_API_KEY` (the base URL defaults to the cloud). Live-tested on
2026-12-19 with a local server 0.0.9 using OpenRouter (setup in `mercury help memory-supermemory`, section
"Tested setup"); the cloud is not live-tested yet. Known issue: forget by text fails on that server
(HTTP 500), so forget facts by id. New memories can take about 16 minutes to appear (batched extraction).
