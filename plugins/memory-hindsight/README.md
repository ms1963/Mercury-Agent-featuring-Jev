# memory-hindsight

Hindsight memory provider for Mercury (provider name `hindsight`). Full guide: `mercury help memory-hindsight`.

- **Sends:** redacted Mercury facts (one Hindsight document per fact, and, only with
  `memory.external.syncTurns: true`, redacted turns) to a Hindsight server, one memory bank per user;
  recalls from that bank; deletes the document when the linked Mercury fact is forgotten.
- **Reads (from `~/.mercury/.env`):** `HINDSIGHT_BASE_URL` (default `http://localhost:8888`),
  `HINDSIGHT_API_KEY` (optional Bearer key), `HINDSIGHT_BANK_TEMPLATE` (default `mercury-{userId}`),
  `HINDSIGHT_BUDGET` (`low` | `mid` | `high`, default `mid`).
- **Tool:** `hindsight_reflect` (toolset `memory`, risk moderate) asks Hindsight to answer a question from
  the user's bank. It starts YELLOW, so every call needs approval until an admin changes its state.
- **No SDK:** plain HTTP through Mercury's guarded client.

## Quick start (Docker)

```
mercury plugins install memory-hindsight
# ~/.mercury/.env: HINDSIGHT_BASE_URL=http://127.0.0.1:8889   (host port 8889 avoids Mem0's 8888)
# config.yaml:     memory.external.allowPrivateNetworks: true, memory.external.timeoutMs: 60000
mercury memory provider use hindsight     # then restart Mercury
mercury memory provider status            # expect "hindsight" ACTIVE and Health: OK
mercury tools state hindsight_reflect green   # optional: CLI chat has no approver for YELLOW tools
```

Live-tested on 2026-12-19 with the Hindsight Docker image using OpenRouter (setup in
`mercury help memory-hindsight`, section "Tested setup"). Hindsight Cloud is not live-tested yet.
