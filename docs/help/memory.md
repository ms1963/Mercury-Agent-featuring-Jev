# Memory

Mercury remembers across sessions with several layers:

- **Facts** — searchable long-term memories (`memory_remember`, `memory_recall` tools; web Memory panel).
- **Curated memory** — `MEMORY.md` (agent notes) and `USER.md` (about you), bounded in size, injected into every prompt.
- **User model** — a profile of preferences learned from conversations.
- **Session search** — full-text search over past conversations.
- **Blackboard** — shared scratch space for multi-agent workflows.

Use `/memory` in chat or the Memory panel to browse, edit and forget.

## Governed memory & knowledge (v1.4.0)

Memory can be policy-governed, PII-aware, retention-bounded, namespaced and auditable. All of this is
**off/soft by default** and backward-compatible — existing calls keep working.

```yaml
memory:
  governance:
    mode: off            # off | soft | strict
    enforcePolicy: false # route remember/recall/forget through the policy engine
    pii:
      detect: true
      redact: true       # replace detected PII with placeholders
      block: false       # reject writes that contain PII (strict)
  retention:
    ttlDays: 0                 # 0 = keep forever
    maxItemsPerNamespace: 0    # 0 = unbounded; otherwise prune oldest
  namespaces:
    default: default
    allowed: []                # when set (strict), only these namespaces are accepted
  knowledge:
    enabled: false
    chunkChars: 900
    chunkOverlap: 120
    recallK: 4
    maxIngestBytes: 10000000   # size cap for a single ingested document file (10 MB)
    ingestDir: ''              # when set, the only directory a server-side path ingest may read (realpath jail)
```

- **Namespaces** add a dimension on top of the per-user scope; `remember`/`recall`/`forget` accept a
  `namespace` option, and `mercury memory ns` lists them with counts.
- **PII** is detected (email, card, SSN, IP, phone) and either redacted or blocked per config.
- **Retention** prunes by TTL and/or max-items-per-namespace on write.
- **Audit** — every governed decision is recorded in the queryable `memory_audit` ledger
  (`mercury memory audit`, `GET /api/memory/audit`) in addition to the global audit bus.
- **Knowledge/RAG** — `mercury memory knowledge add` ingests a document (chunked + embedded) and
  `mercury memory knowledge search` recalls chunks with **provenance** via hybrid FTS+vector search.
  When `knowledge.enabled`, knowledge grounds `buildContext()`.
- **Document file ingestion** — ingest a *file* instead of pasted text:
  - **CLI:** `mercury memory knowledge add --file ./report.pdf [--title "Q3 report"] [--uri doc://q3] [--tags a,b] [--ns <namespace>]`.
    Supported formats: PDF, DOCX, XLSX, PPTX, Markdown, TXT, JSON, CSV, HTML. Image/audio/video files are
    rejected. PDFs need `pdftotext` (poppler-utils) and Office files need `unzip` on the host; without them
    the ingest fails cleanly rather than storing a placeholder.
  - **HTTP:** `POST /api/memory/knowledge?ingest=file&name=report.pdf&title=…&uri=…&ns=…&tags=a,b` with the
    file bytes as the raw request body (the `Content-Type` header is the MIME hint), or JSON
    `{ "base64": "…", "filename": "report.pdf", "title": "…" }`. For security the HTTP API never reads an
    arbitrary server path — a `{ "path": … }` body is only honoured when it resolves inside the configured
    `memory.knowledge.ingestDir` jail.
  - **Web UI:** the Memory panel has a file picker ("Ingest file") that uploads the selected file.
  - **Agent tool:** the `knowledge_ingest` built-in tool (memory toolset) lets the agent ingest a file
    from inside its path jail.
  - **Idempotency:** the default `sourceId` is `uri || filename`, so re-ingesting a revised file of the same
    name replaces its previous chunks instead of duplicating them.
  - **Extraction cap:** text extraction is capped at 100 000 characters, so **large PDFs are truncated**;
    the whole-file size cap is `memory.knowledge.maxIngestBytes` (10 MB default).
- Memory config is a **bundle section**, so it can be exported/installed with agent bundles.

## External memory providers (v5.18.0)

Mercury can mirror its facts to **one** external memory provider and merge that provider's results into
recall. Providers ship as bundled plugins and receive nothing until you select one:

```
mercury plugins bundled                    # what ships with Mercury
mercury plugins install memory-<name>      # copy it to ~/.mercury/plugins (selects nothing)
# provider variables into ~/.mercury/.env, restart Mercury, then:
mercury memory provider use <name>
mercury memory provider status             # health, errors, links, pending deletes
mercury memory provider off
```

Settings live under `memory.external`: `provider` (default `none`), `redactPii` (true), `maxRecall` (3),
`timeoutMs` (5000), `prefetch` (true), `syncTurns` (false), `allowPrivateNetworks` (false, needed for a
provider on localhost or the LAN) and `allowedHosts` (empty). Provider keys come from environment
variables only. Secrets are always removed from everything sent out, deleting a local fact also deletes
its provider copy (or keeps the delete pending until the provider is reachable), and a provider error
never breaks a memory operation.

| Provider | Storage | License | Self-hosted / cloud | Extra tools | Help |
|---|---|---|---|---|---|
| Mem0 (`memory-mem0`) | Vector store (pgvector by default on the self-hosted server); managed on the Platform | Apache-2.0 | Both: self-hosted server or Mem0 Platform | none | `memory-mem0` |
| Hindsight (`memory-hindsight`) | One memory bank per user: LLM-extracted facts and entities in PostgreSQL (embedded in the Docker image) with a knowledge graph | MIT | Both: self-hosted (Docker, port 8888) or Hindsight Cloud | `hindsight_reflect` (yellow: asks for approval) | `memory-hindsight` |
| Supermemory (`memory-supermemory`) | One namespace per user: documents, LLM-extracted memories and a user profile (API v5) | MIT | Both: Supermemory cloud or a local server (`npx supermemory local`, port 6767) | `supermemory_profile` (green: read-only) | `memory-supermemory` |

### How to use a provider, step by step

1. **Pick a provider** (see "Which provider to choose" below) and start its server, or create an account
   with its cloud service. Each provider topic has an example that was tested live:
   `mercury help memory-mem0`, `mercury help memory-hindsight`, `mercury help memory-supermemory`.
2. **Install the plugin:** `mercury plugins install memory-<name>`. This copies it to `~/.mercury/plugins`
   and selects nothing yet.
3. **Set the provider variables** in `~/.mercury/.env` (base URL, API key, mode). Keys belong there only,
   never in `config.yaml`.
4. **Allow a local server and give it time.** A server on localhost or the LAN is blocked by the egress
   guard until you allow private networks. Providers that run an LLM on every write need more than the
   default 5 s timeout:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true   # only for a server on localhost or the LAN
       timeoutMs: 30000             # live tests: 30000 for Mem0, 60000 for Hindsight and Supermemory
   ```

5. **Select it:** `mercury memory provider use <name>`, then restart Mercury so the running server loads
   the plugin and the selection (as a service: `sudo systemctl restart mercury`).
6. **Check it:** `mercury memory provider status` should show the provider as `ACTIVE` and
   `Health: OK (... ms)`. The Web UI Memory panel shows the same in its provider card ("Check health"),
   and `GET /api/memory/provider` returns it as JSON.
7. **Try it:**

   ```
   mercury memory remember "My favourite city for conferences is Lisbon"
   mercury memory recall "Which city do I like for conferences?"
   mercury memory forget <fact-id>
   ```

   Recall lists local facts and provider hits (the source is the provider name). A provider hit that
   belongs to a local fact is shown only once. After the forget, `status` shows the `links` count down
   again and `pendingDeletes=0`.
8. **Optional:** `memory.external.syncTurns: true` sends every finished chat turn to the provider, so it
   learns from conversations without an explicit remember. `prefetch` (on by default) adds provider hits
   to the context before each answer, so the agent can use a memory that exists only at the provider.
9. **Stop:** `mercury memory provider off`, then restart. Nothing is sent afterwards; what the provider
   already stored stays there until you delete it in the provider.

In chat and in the Web UI nothing else changes: the `memory_remember` and `memory_recall` tools, `/memory`
and the Memory panel keep working, and the provider copy follows every remember and forget.

### Which provider to choose

| You want | Choose |
|---|---|
| Facts stored word for word | Mem0 with `MEM0_INFER=false` |
| An LLM that extracts and merges facts | Mem0 (`MEM0_INFER=true`), Hindsight or Supermemory |
| Questions answered across all memories | Hindsight (`hindsight_reflect`) |
| A profile summary of the user | Supermemory (`supermemory_profile`) |
| One Docker container, nothing else | Hindsight |
| A local install without Docker | Supermemory (`npx supermemory local`) |
| Reliable forget by text | Mem0 or Hindsight |

### Live test status (2026-12-19)

| Provider | Self-hosted server | Cloud service |
|---|---|---|
| Mem0 | passed | not tested |
| Hindsight | passed | not tested |
| Supermemory | passed, except forget by text | not tested |

The self-hosted tests ran with OpenRouter as the LLM backend. They covered remember, recall, forget by id
and by text, turn sync, prefetch and the provider tools. Details and evidence are in `STATUS.md`.

### Good to know

- `forget` reports `removed` for **local facts only**. `{"removed": 0}` can still delete provider
  memories, for example memories that came from a synced turn.
- Mercury's automatic "lesson" facts are mirrored to the provider like any other fact.
- With `syncTurns` on, later recalls can contain unrelated hits from older turns.
- A failed provider delete is logged as a warning (`memory provider error ... op forget`), but the
  `errors` count in `status` does not include it. Check the log when a forget seems to have no effect.
- LLM-backed providers take seconds per write (about 2 to 5 s in the live tests). Mercury writes in the
  background, so chat is not slowed down, but `timeoutMs` must be high enough.
