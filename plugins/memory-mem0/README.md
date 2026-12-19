# memory-mem0

Mem0 memory provider for Mercury (provider name `mem0`). Full guide: `mercury help memory-mem0`.

- **Sends:** redacted Mercury facts (and, only with `memory.external.syncTurns: true`, redacted turns) to
  a self-hosted Mem0 server or the Mem0 Platform; searches Mem0 on recall; deletes Mem0 memories when
  the linked Mercury fact is forgotten.
- **Reads (from `~/.mercury/.env`):** `MEM0_MODE` (`oss` | `platform`, default `oss`), `MEM0_BASE_URL`
  (default `http://localhost:8888` or `https://api.mem0.ai`), `MEM0_API_KEY`, `MEM0_AGENT_ID`,
  `MEM0_INFER` (default `false`).
- **No SDK:** plain HTTP through Mercury's guarded client, so no SDK telemetry.

## Quick start (self-hosted server)

```
mercury plugins install memory-mem0
# ~/.mercury/.env: MEM0_MODE=oss, MEM0_BASE_URL=http://localhost:8888, MEM0_API_KEY=<server admin key>
# config.yaml:     memory.external.allowPrivateNetworks: true, memory.external.timeoutMs: 30000
mercury memory provider use mem0          # then restart Mercury
mercury memory provider status            # expect "mem0" ACTIVE and Health: OK
```

Live-tested on 2026-12-19 with a self-hosted Mem0 server using OpenRouter (setup in
`mercury help memory-mem0`, section "Tested setup"). The Mem0 Platform is not live-tested yet.
