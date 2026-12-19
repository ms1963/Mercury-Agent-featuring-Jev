# Supermemory memory provider

The bundled `memory-supermemory` plugin mirrors Mercury's facts to [Supermemory](https://supermemory.ai)
and merges Supermemory's search results into Mercury's recall. Supermemory turns every document it
receives into memories and a user profile, keeps each user in an own **namespace** and searches memories
and document chunks together. The plugin speaks the Supermemory **API v5** over plain HTTP and loads no
Supermemory SDK.

Mercury's own memory stays the source of truth. Supermemory receives nothing until you select it, and
everything it receives is redacted first: secrets are always removed, PII too while
`memory.external.redactPii` is on (the default). See `mercury help memory` for the general rules.

## Install and select

```
mercury plugins install memory-supermemory
# put the SUPERMEMORY_* variables into ~/.mercury/.env, restart Mercury, then:
mercury memory provider use supermemory
mercury memory provider status        # health, errors, links, pending deletes
mercury memory provider off           # stop sending anything to Supermemory
```

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `SUPERMEMORY_BASE_URL` | `https://api.supermemory.ai` | The Supermemory API: the cloud, or your local server (`http://localhost:6767`) |
| `SUPERMEMORY_API_KEY` | empty (required) | Sent as `Authorization: Bearer <key>`. Without it, health reports the missing key and nothing is sent |
| `SUPERMEMORY_NAMESPACE` | `mercury-{userId}` | Namespace per Mercury user; must contain `{userId}` and may only use letters, digits, `_` and `-` around it. Other characters in the user id become `_` |
| `SUPERMEMORY_SEARCH_MODE` | `hybrid` | `hybrid` (memories and document chunks), `memories` (extracted memories only) or `chunks` (raw document chunks only) |

The key is read from the environment only. It never goes into `config.yaml`, logs or error messages. A
namespace template or search mode Mercury cannot use stops the plugin at startup with a clear message.

## Cloud or local server

**Cloud:** create an API key in the Supermemory console and set `SUPERMEMORY_API_KEY`; the default base
URL already points to the cloud. Consider `memory.external.allowedHosts: [api.supermemory.ai]`.

**Local server:** `npx supermemory local` starts Supermemory on your machine at `http://localhost:6767`.
On the first start it asks for an LLM provider key (OpenAI, Anthropic, Gemini, Groq or an
OpenAI-compatible endpoint such as Ollama) and generates an API key, stored under `~/.supermemory/`. The
plugin needs server version 0.0.9 or newer; older local servers only speak the retired v3/v4 API
(`supermemory-server upgrade` updates them). A server on localhost or the LAN is blocked by the egress
guard until you allow it:

```yaml
memory:
  external:
    provider: supermemory
    allowPrivateNetworks: true
```

```
SUPERMEMORY_BASE_URL=http://localhost:6767
SUPERMEMORY_API_KEY=<the key the local server generated>
```

**API version:** Supermemory v5 replaced container tags with namespaces and the `documents` search mode
with `chunks`. The v3 and v4 APIs shut down on 2026-12-31 (organisations created since 2026-12-12 already
get HTTP 410 there), so the plugin only uses v5.

## What Mercury sends

- **Write:** `POST /ns/{namespace}/document` with the fact as `content`, the document id
  `mercury-fact-<fact id>` and metadata `{ source: "mercury", mercury_doc, kind }`. A retry is safe: the
  same id replaces the earlier copy. Supermemory processes the document in the background.
- **Recall:** `POST /ns/{namespace}/search` with `query`, `searchMode` and `limit`. Memories carry the
  metadata of the document they came from, so a hit that stems from one of your facts reports
  `mercury-fact-<id>` and is recognised as a copy of the local fact. A namespace that does not exist yet
  (404) is simply empty.
- **Turns:** only with `memory.external.syncTurns: true` (off by default). The v5 API cannot append to a
  document, so every turn is an own document (`mercury-turn-<session id>-<time>`) with the metadata
  `{ source: "mercury", kind: "turn", session }`.
- **Health:** `GET /namespaces?limit=1` (checks the key and that the API answers).

## The supermemory_profile tool

The plugin adds the agent tool `supermemory_profile` (toolset `memory`, risk safe). It reads the current
user's profile from `POST /ns/{namespace}/profile` and returns its **static** part (stable facts) and its
**dynamic** part (recent context), or says that Supermemory has no profile yet. It is read-only, sends no
user text and refuses to run while Supermemory is not the active provider, so it starts **GREEN**. An admin
can change that like for any tool:

```
mercury tools state supermemory_profile           # green (default)
mercury tools state supermemory_profile yellow    # ask before every call
```

## Forget and its limits

- **Forget a fact** (`mercury memory forget <id>`): Mercury deletes the fact's document
  (`DELETE /ns/{namespace}/document` with `ids: [mercury-fact-<id>]`), which removes the memories
  Supermemory extracted from it. A document that no longer exists counts as deleted. A document that is
  **still being processed** cannot be deleted yet: the delete stays pending and is retried at startup and
  on `mercury memory provider use supermemory`, like a delete that failed because Supermemory was
  unreachable.
- **Forget by text:** Mercury asks Supermemory for a dry run of its semantic forget
  (`DELETE /ns/{namespace}/memories/semantic` with `dryRun: true`), keeps only the candidates whose text
  contains what you asked to forget, and forgets exactly those (`DELETE /ns/{namespace}/memories` with
  their ids). Supermemory hides forgotten memories from search and profile; the documents they came from
  stay until their own delete. This only reaches the candidates the dry run returns.
- **Synced turns** are one document per turn and have no Mercury fact behind them, so only a forget by text
  reaches what Supermemory extracted from them.
- The plugin never deletes a whole namespace.

## Troubleshooting

- `supermemory: SUPERMEMORY_API_KEY is not set`: add the key to `~/.mercury/.env` and restart Mercury.
- `ssrf_blocked ... (self-hosted provider? set memory.external.allowPrivateNetworks: true)`: see above.
- `HTTP 401`: wrong key, or a cloud key used against a local server (or the other way round).
- `HTTP 410`: an old local server that only speaks v3/v4; run `supermemory-server upgrade`.
- `supermemory could not delete ...: Document is still processing`: wait a moment; the pending delete is
  retried automatically.
- `failed: ... (ECONNREFUSED)`: nothing listens on `SUPERMEMORY_BASE_URL`; start `npx supermemory local`
  or check the port (6767).

API reference: https://supermemory.ai/docs/migration/api-v5 and https://api.supermemory.ai/v5/openapi;
self-hosting: https://supermemory.ai/docs/self-hosting/quickstart.
