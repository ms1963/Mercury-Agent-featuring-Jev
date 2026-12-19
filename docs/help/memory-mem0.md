# Mem0 memory provider

The bundled `memory-mem0` plugin mirrors Mercury's facts to [Mem0](https://github.com/mem0ai/mem0)
(Apache-2.0) and merges Mem0's search results into recall. It works with a **self-hosted Mem0 server**
or with the hosted **Mem0 Platform**. It uses plain HTTP and loads no Mem0 SDK.

Mercury's own memory stays the source of truth. Mem0 receives nothing until you select it, and everything
it receives is redacted first: secrets are always removed, PII too while `memory.external.redactPii` is on
(the default). See `mercury help memory` for the general rules.

## Install and select

```
mercury plugins install memory-mem0
# put the MEM0_* variables into ~/.mercury/.env, restart Mercury, then:
mercury memory provider use mem0
mercury memory provider status        # health, errors, links, pending deletes
mercury memory provider off           # stop sending anything to Mem0
```

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `MEM0_MODE` | `oss` | `oss` = self-hosted server, `platform` = Mem0 Platform |
| `MEM0_BASE_URL` | `http://localhost:8888` (oss), `https://api.mem0.ai` (platform) | Where Mem0 runs |
| `MEM0_API_KEY` | empty | oss: sent as `X-API-Key` (leave empty if the server runs with `AUTH_DISABLED=true`); platform: sent as `Authorization: Token <key>`, required |
| `MEM0_AGENT_ID` | empty | Also scope every write and search to this `agent_id` |
| `MEM0_INFER` | `false` | `true` lets Mem0 extract and merge facts with its own LLM; `false` stores Mercury's facts word for word |

The key is read from the environment only. It never goes into `config.yaml`, logs or error messages.

## Self-hosted server (MEM0_MODE=oss)

The Mem0 REST server lives in the `server/` folder of the Mem0 repository. Its Docker Compose setup
publishes port **8888**; the plain Docker image or `uvicorn` listens on **8000**, so set
`MEM0_BASE_URL=http://localhost:8000` in that case. The server needs an LLM and embedder key of its own
(for example `OPENAI_API_KEY`) for searches, and for adds when `MEM0_INFER=true`. Any OpenAI-compatible
endpoint works, for example OpenRouter (see "Tested setup" below).

A server on localhost or the LAN is blocked by the egress guard until you allow it:

```yaml
memory:
  external:
    provider: mem0
    allowPrivateNetworks: true
```

**Port clash:** Hindsight also defaults to port 8888. To run both, publish one of them on another port,
for example Hindsight with `-p 8889:8888` and `HINDSIGHT_BASE_URL=http://localhost:8889`.

Endpoints used (no `/v1` prefix): `POST /memories`, `POST /search` (with `filters.user_id`),
`DELETE /memories/{id}`, and `GET /memories?user_id=...` as the health check.

### Tested setup: self-hosted Mem0 with OpenRouter

This setup passed the live test on 2026-12-19 (remember, recall, forget by id and by text, turn sync,
prefetch, with `MEM0_INFER` false and true). It needs Docker and an OpenRouter key; no OpenAI key.

1. Get the server and create its environment file:

   ```
   git clone https://github.com/mem0ai/mem0
   cd mem0/server
   cp .env.example .env
   ```

2. Set these values in `server/.env` (keep the file private, `chmod 600 .env`):

   ```
   OPENAI_API_KEY=<your OpenRouter key>
   OPENAI_BASE_URL=https://openrouter.ai/api/v1
   MEM0_DEFAULT_LLM_MODEL=openai/gpt-4o-mini
   MEM0_DEFAULT_EMBEDDER_MODEL=openai/text-embedding-3-small
   POSTGRES_PASSWORD=<choose a password>
   ADMIN_API_KEY=<choose a long random key>
   AUTH_DISABLED=false
   MEM0_TELEMETRY=false
   ```

   Leave `OPENROUTER_API_KEY` unset on the server, as in the tested setup: the Mem0 library reads that
   variable for the LLM only, so the LLM and the embedder could end up on different endpoints.

3. Start it: `docker compose up -d`. The API is then on `http://localhost:8888` (Postgres with pgvector
   runs next to it). Compose publishes the port on all interfaces; bind it to `127.0.0.1` if the machine
   is reachable from outside. The live test used the same variables with an image built from
   `server/Dockerfile` (mem0ai 2.2.1) and `pgvector/pgvector:pg17`, published on `127.0.0.1:8890`.

4. Mercury side, in `~/.mercury/.env`:

   ```
   MEM0_MODE=oss
   MEM0_BASE_URL=http://localhost:8888
   MEM0_API_KEY=<the ADMIN_API_KEY from step 2>
   MEM0_INFER=false
   ```

   and in `config.yaml`:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true
       timeoutMs: 30000
   ```

5. `mercury plugins install memory-mem0`, `mercury memory provider use mem0`, restart Mercury, then
   `mercury memory provider status` (expect `"mem0" ACTIVE` and `Health: OK`).

With `MEM0_INFER=false` a remember took about 2 s and Mem0 stored the fact word for word. With
`MEM0_INFER=true` it took about 4 s, and Mem0 split "When I fly I always book an aisle seat, and I am
vegetarian" into two memories, both linked to the one Mercury fact and both deleted by its forget.

## Mem0 Platform (MEM0_MODE=platform)

Endpoints used: `POST /v3/memories/add/`, `GET /v1/event/{event_id}/`, `POST /v3/memories/search/`,
`DELETE /v1/memories/{id}/` and `GET /v1/ping/` (health). To restrict egress to Mem0, set
`memory.external.allowedHosts: [api.mem0.ai]`.

Platform adds are **asynchronous**: Mem0 answers with an `event_id` and processes the memory in the
background, so a recall right after a write may not find it yet. Mercury checks the event for up to two
seconds (at most half of `memory.external.timeoutMs`). If it finished, the link stores the memory ids;
if not, the link stores `evt:<event_id>` and the ids are looked up when the fact is deleted.

## What Mercury sends

- **Write:** one message `{ role: "user", content: <fact> }` with your user id, metadata
  `{ source: "mercury", kind, mercury_fact }` and `infer` from `MEM0_INFER`.
- **Recall:** a search with `filters: { user_id }` (plus `agent_id` when set) and `top_k`.
- **Turns:** only with `memory.external.syncTurns: true` (off by default). The fenced, redacted user and
  assistant messages go to the add endpoint with `infer: true` (also when `MEM0_INFER=false`), so Mem0
  decides what is worth keeping and its LLM runs for every turn;
  the session id travels as `metadata.session`.

## Forget and its limits

- **Forget a fact** (`mercury memory forget <id>`): Mercury deletes the linked Mem0 memories with
  `DELETE`. A memory Mem0 no longer has (404) counts as deleted. If Mem0 is unreachable, the delete stays
  pending and is retried at startup and on `mercury memory provider use mem0`.
- **Forget by text:** Mercury searches Mem0 for the text and deletes every hit whose content contains it.
  Mem0 has no "delete by text" call, so this only reaches memories the search returns (up to 50).
- **Platform, still processing:** deleting an `evt:` link while the event is pending fails on purpose and
  stays pending until the event finished. A failed event stored nothing.
- **`MEM0_INFER=true`:** Mem0 may rewrite or merge facts. The link then holds the ids Mem0 reported for
  that add (`id1,id2`); a memory Mem0 later merges with other facts is deleted as a whole.
- **Turn memories** have no Mercury fact behind them, so only forget by text removes them.

## Telemetry

The `mem0ai` SDK sends usage telemetry (PostHog) unless `MEM0_TELEMETRY=false`. This plugin does not use
the SDK. The self-hosted server is built on the Mem0 library, so set `MEM0_TELEMETRY=false` in the
server's own environment if you want it off there as well.

## Troubleshooting

- `ssrf_blocked ... (self-hosted provider? set memory.external.allowPrivateNetworks: true)`: see above.
- `HTTP 401`: wrong or missing `MEM0_API_KEY` (oss: `X-API-Key`; platform: a Platform API key).
- `failed: ... (ECONNREFUSED)`: nothing listens on `MEM0_BASE_URL`; check the port (8888 vs 8000).
- `mem0 platform: MEM0_API_KEY is not set`: platform mode always needs a key.
- `timed out after 5000 ms` as the last error in `status`: the server's LLM or embedder is slow; raise
  `memory.external.timeoutMs` (30000 worked in the live test).
- Recall finds nothing although `links` grows: the server cannot reach its embedder. Check the Mem0
  server log and its `OPENAI_API_KEY` / `OPENAI_BASE_URL`.
- `forget "<text>"` prints `{"removed": 0}`: the count covers local facts only; matching Mem0 memories
  are still deleted (check the Mem0 log for `DELETE /memories/<id>`).

API references: https://docs.mem0.ai/open-source/features/rest-api (self-hosted) and
https://docs.mem0.ai/api-reference/memory/add-memories (Platform).
