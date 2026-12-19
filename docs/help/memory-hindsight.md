# Hindsight memory provider

The bundled `memory-hindsight` plugin mirrors Mercury's facts to [Hindsight](https://github.com/vectorize-io/hindsight)
and merges Hindsight's recall into Mercury's. Hindsight keeps every user's memories in an own **memory
bank**, extracts facts and entities with an LLM, links them in a knowledge graph and can **reflect**: answer
a question by reasoning over the whole bank. The plugin uses plain HTTP and loads no Hindsight SDK.

Mercury's own memory stays the source of truth. Hindsight receives nothing until you select it, and
everything it receives is redacted first: secrets are always removed, PII too while
`memory.external.redactPii` is on (the default). See `mercury help memory` for the general rules.

## Install and select

```
mercury plugins install memory-hindsight
# put the HINDSIGHT_* variables into ~/.mercury/.env, restart Mercury, then:
mercury memory provider use hindsight
mercury memory provider status        # health, errors, links, pending deletes
mercury memory provider off           # stop sending anything to Hindsight
```

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `HINDSIGHT_BASE_URL` | `http://localhost:8888` | Where the Hindsight API runs (your server, or your Hindsight Cloud API URL) |
| `HINDSIGHT_API_KEY` | empty | Sent as `Authorization: Bearer <key>`; needed for Hindsight Cloud or a server with authentication on |
| `HINDSIGHT_BANK_TEMPLATE` | `mercury-{userId}` | Bank id per Mercury user; must contain `{userId}`. Characters other than letters, digits, `.`, `_` and `-` in the user id become `_` |
| `HINDSIGHT_BUDGET` | `mid` | Recall budget: `low`, `mid` or `high` (more budget = a deeper, slower search) |

The key is read from the environment only. It never goes into `config.yaml`, logs or error messages.

## Running Hindsight

The quickest self-hosted setup is the Docker image with an embedded PostgreSQL. Hindsight needs an LLM
with structured output of its own; `HINDSIGHT_API_LLM_PROVIDER` selects it (`openai` by default, also
`openrouter`, `groq`, `ollama`, `anthropic` and more):

```
docker run -it --pull always --name hindsight --shm-size=1g -p 8888:8888 -p 9999:9999 \
  -e HINDSIGHT_API_LLM_API_KEY=$OPENAI_API_KEY \
  -v $HOME/.hindsight-docker:/home/hindsight/.pg0 \
  images.hindsight.ai/hindsight:latest
```

The API listens on port 8888, the web UI on 9999. A server on localhost or the LAN is blocked by the
egress guard until you allow it:

```yaml
memory:
  external:
    provider: hindsight
    allowPrivateNetworks: true
    timeoutMs: 30000      # a write waits for Hindsight's fact extraction (an LLM call)
```

**Port clash:** Mem0's self-hosted server also uses port 8888. To run both, publish Hindsight on another
port, for example `-p 8889:8888`, and set `HINDSIGHT_BASE_URL=http://localhost:8889`.

**Hindsight Cloud** runs the same API: set `HINDSIGHT_BASE_URL` to your Cloud API URL and
`HINDSIGHT_API_KEY` to a Cloud key, and consider `memory.external.allowedHosts` with that host.

## What Mercury sends

- **Write:** `POST /v1/default/banks/{bank}/memories` with one item: the fact as `content`, `context`
  (`mercury <kind>`), `document_id: mercury-fact-<fact id>`, string metadata
  `{ source: "mercury", kind, mercury_fact }` and `async: false`. The call returns after Hindsight
  extracted the facts, which takes an LLM call, so raise `memory.external.timeoutMs` (the default 5000 ms
  is often too short). A retry is safe: the same `document_id` replaces the earlier copy.
- **Recall:** `POST /v1/default/banks/{bank}/memories/recall` with `query` and `budget`. Each hit reports
  its `document_id` as the id, so Hindsight's version of one of your facts is recognised as a copy of the
  local fact even when Hindsight reworded it. A bank that does not exist yet (404) is simply empty: only
  writes create a bank.
- **Turns:** only with `memory.external.syncTurns: true` (off by default). Each session is one document
  (`mercury-session-<session id>`) that grows turn by turn (`update_mode: append`, queued with
  `async: true`); Hindsight extracts only from the new part.
- **Health:** `GET /health` (it also checks Hindsight's database).

By default Hindsight stores the facts its LLM extracts, not your text word for word. For verbatim storage,
start the server with `HINDSIGHT_API_RETAIN_EXTRACTION_MODE=verbatim`.

## The hindsight_reflect tool

The plugin adds the agent tool `hindsight_reflect` (toolset `memory`, risk moderate). It sends a question
to `POST /v1/default/banks/{bank}/reflect` for the current user and returns Hindsight's answer, or says
that Hindsight abstained for lack of information. The question is redacted like every other provider
call, and the tool refuses to run while Hindsight is not the active provider.

Reflect runs an LLM on the Hindsight server, so the tool starts **YELLOW**: every call asks for approval.
An admin can change that like for any tool:

```
mercury tools state hindsight_reflect            # yellow (default)
mercury tools state hindsight_reflect green      # run without asking
```

## Forget and its limits

Hindsight has no call that deletes a single memory unit. It deletes **documents** (with every memory
unit extracted from them) and it can **invalidate** memory units, which archives them and keeps them out
of recall. The plugin uses both:

- **Forget a fact** (`mercury memory forget <id>`): Mercury deletes the fact's document
  (`DELETE .../documents/mercury-fact-<id>`), which removes every memory unit Hindsight extracted from it.
  A document or bank that no longer exists (404) counts as deleted. If Hindsight is unreachable, the
  delete stays pending and is retried at startup and on `mercury memory provider use hindsight`.
- **Forget by text:** Mercury recalls the text and checks each hit. Hits from Mercury's own fact documents
  are deleted with their document. Other hits (synced turns, memories other clients wrote) are
  **invalidated**, not deleted: Hindsight keeps them archived and they can be restored there. Observations
  (summaries Hindsight builds from several facts) cannot be invalidated; Hindsight rebuilds them from the
  remaining facts. This only reaches what the recall returns.
- **Synced turns** belong to one session document. Mercury never deletes a whole session because of one
  matching fact; it invalidates the matching memory units instead.
- The plugin never uses the bank-wide calls that clear or delete a bank.

## Troubleshooting

- `ssrf_blocked ... (self-hosted provider? set memory.external.allowPrivateNetworks: true)`: see above.
- `timed out after 5000 ms` on writes: raise `memory.external.timeoutMs`; fact extraction takes an LLM call.
- `HTTP 401`: wrong or missing `HINDSIGHT_API_KEY`.
- `failed: ... (ECONNREFUSED)`: nothing listens on `HINDSIGHT_BASE_URL`; check the port (8888, or 8889
  if you moved it because of Mem0).
- Health `ok: false` with `HTTP 503`: Hindsight runs but cannot reach its database.

API reference: https://hindsight.ai/oss/openapi.json and https://hindsight.ai/oss/llms.txt.
