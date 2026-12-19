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
