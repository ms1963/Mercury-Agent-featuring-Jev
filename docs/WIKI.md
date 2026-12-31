# LLM Wiki

Mercury includes an **LLM Wiki** subsystem — an implementation of Andrej
Karpathy's "LLM wiki" pattern. Instead of doing retrieval at *query* time (classic
RAG), the LLM synthesises knowledge into a human-readable, cross-linked markdown wiki
at **ingestion** time. Queries then read the finished pages, and a dedicated **lint**
pass keeps the wiki healthy as it grows.

The subsystem is available four ways:

- by itself, in every answer: Mercury adds the pages that belong to a message to the context of the model
  (see [Matching pages in every answer](#matching-pages-in-every-answer)),
- a `WikiService` class (`@mercury/core`) you can embed,
- three built-in agent tools (`wiki_ingest`, `wiki_query`, `wiki_lint`),
- a `mercury wiki` CLI command group.

---

## Why ingestion-time synthesis

Query-time RAG re-reads raw chunks on every question and leaves the knowledge
unstructured. The LLM-wiki approach does the reading-and-writing work **once**, when a
source is ingested: the model folds the new material into a small set of focused,
cross-linked pages. The result is a corpus a *human* can read and audit, queries that
consult coherent pages rather than disconnected chunks, and a structure a linter can
reason about (orphans, broken links, stale pages…).

## Directory layout

Everything lives under a single wiki directory (default `<dataDir>/wiki`, i.e.
`~/.mercury/wiki`). It is created lazily on first use:

```
wiki/
  raw/              immutable original sources (stored read-only; read, never modified)
  wiki/             LLM-authored markdown pages, one topic per file (<slug>.md)
  index.md          table of contents (regenerated deterministically on every ingest)
  log.md            append-only log of ingest and lint operations
  SCHEMA.md         your rules for the pages (seeded once; sent to the model once you have changed it)
  history/          earlier versions of each page (<slug>/<time>.md, the newest 50 are kept)
  .wiki-state.json  small state file (last-ingest / last-lint markers)
  users/<user id>/  a complete wiki per user, only with `wiki.scope: user`
  .wiki-lock        present while an ingest writes, so that two processes do not overwrite each other
```

Each page is markdown with YAML frontmatter:

```markdown
---
title: Topic A
slug: topic-a
sources:
  - raw/notes.txt
synthesized: 2026-02-01T00:00:00.000Z
links:
  - topic-b
---

Prose synthesised by the LLM, cross-linking [Topic B](topic-b.md) or [[topic-b]].
```

### Design note: who maintains what

The **LLM authors page bodies** and declares each page's outgoing links. The
**index is maintained deterministically** by the service (`index.md` is regenerated
from the set of pages on every ingest), not by the LLM. This keeps the table of
contents always parseable and in sync — which the orphan/broken-link checks rely on —
and avoids the LLM silently dropping entries.

Raw sources are copied into `raw/` under a unique filename and `chmod`'d read-only, so
re-ingesting never overwrites an earlier source.

## The three operations

### 1. Ingest

`ingest(pathOrText, opts)` copies the source into `raw/` (immutably), asks the LLM to
synthesise or update the relevant wiki page(s) — reusing existing slugs so a topic is
updated rather than duplicated — maintains cross-links, regenerates `index.md`, and
appends a line to `log.md`. A page accumulates every source that contributed to it.

**An ingest does not delete what a page already says.** The model writes what is new, and Mercury inserts it into the
page. A statement that the source changes gets its new wording, and the former value stays behind it, for example
"room 555 (formerly room 102)". A complete new version of a page is accepted only if nothing from the old one is missing.
The version before the change goes to `history/`.

**A long source is read to its end**, in parts of 12,000 characters (at most 60 parts, one model call each). If something could not be taken
over, the CLI and the tool say so ("Not taken over: ..."). The source itself always stays complete in `raw/`.

To remove outdated text, edit the page file yourself.

### 2. Query

`query(question, opts)` looks for pages that share words with the question, in the title and in the text. If the words do
not match, because the question is in another language or uses other terms, the model chooses the pages from the list of all
pages. It then answers **using only those pages** and cites the underlying raw source file(s). Identical concurrent queries
are answered once (single-flight).

### 3. Lint (and delta-lint)

`lint(opts)` runs quality checks over the wiki:

| Check | How it works | LLM? |
|---|---|---|
| **orphan** | a page that no other page links to (`index.md` lists every page and does not count); skipped when there is only one page | no |
| **broken-link** | an outgoing link (frontmatter `links` or body `[t](slug.md)` / `[[slug]]`) to a page that does not exist | no |
| **stub** | body shorter than `wiki.stubMinChars`, or containing a placeholder marker (TODO/TBD/FIXME/WIP/…) | no |
| **stale** | the file a source was read from has changed since, or it was read again and the page still rests on the older version | no |
| **contradiction** | the LLM is asked whether any pages factually conflict | **yes** |

The four deterministic checks never call the LLM. The contradiction check is the only
LLM-assisted one and is **skippable** — pass `--no-llm` (CLI) / `no_llm` (tool) or run
with no provider configured, and lint degrades gracefully to the deterministic checks.

**Delta-lint** (`--delta`) only checks pages created or modified since the last lint
pass (tracked in `.wiki-state.json`), for scale. Both modes update the last-lint
marker.

## Matching pages in every answer

Before the model answers, Mercury searches the wiki for the message and adds what fits to the system prompt, in a section
`## Wiki`: up to three pages with title, sources and the matching passages. The model does not have to decide to look
there, so this works with every model. A short follow-up question is searched together with the message before it.

If no page shares words with the message, the section only says how many pages there are and asks the model to call
`wiki_query` before it says that it does not know something. This is how a question in another language finds its page.

**Nothing is added** for greetings, for runs that a mail or a webhook started, for subagents, when the wiki is empty, and when
the user may not use `wiki_query` without approval. A wiki that cannot be read never stops an answer.

**Pages count as untrusted text**, because their content comes from outside sources. Secrets are masked, each version of a page
is checked once for hidden instructions, and a page that fails the check is left out. As after `wiki_query`, sensitive tool calls
that follow in the same run may need approval.

To turn it off, run `mercury config set wiki.autoContext false` and restart Mercury. The event `wiki.context` of a run shows
how many pages were added and how long the search took.

## Configuration

Add a `wiki` section to your config (all keys are optional and backward-compatible):

| Key | Default | Meaning |
|---|---|---|
| `wiki.enabled` | `true` | Master switch for the tools + CLI. When `false`, the tools report the subsystem as disabled. |
| `wiki.dir` | `""` → `<dataDir>/wiki` | Wiki root directory. |
| `wiki.scope` | `"shared"` | `shared`: one wiki for all users. `user`: every user has a wiki of their own and never sees pages of others. Changing it moves nothing. |
| `wiki.schemaFile` | `"SCHEMA.md"` | Name of the file with your rules inside the wiki dir. Its text goes along with every ingest once you have edited it. |
| `wiki.stubMinChars` | `200` | Pages whose body is shorter than this are flagged as stubs. |
| `wiki.autoContext` | `true` | Add the pages that match a message to the context of the answer. |
| `wiki.autoContextPages` | `3` | At most this many pages per answer (1 to 20). |
| `wiki.autoContextChars` | `6000` | At most this many characters of page text per answer (400 to 100000). |

Example (`~/.mercury/config.json` or `.yaml`):

```json
{
  "wiki": { "enabled": true, "stubMinChars": 150 }
}
```

> **Customisation without touching the source.** Per Mercury's design, user
> customisation lives entirely under the data dir: your sources, pages, schema and the
> config above. You never edit `packages/**` to run or tune the wiki.

## CLI

```bash
mercury wiki init                      # create the directory layout
mercury wiki status                    # pages, sources, last ingest/lint
mercury wiki ingest ./notes.md         # ingest a file
cat notes.md | mercury wiki ingest -   # ingest from stdin
mercury wiki ingest ./a.txt --name intro.txt --instruction "focus on setup"
mercury wiki query "how do I configure providers?"
mercury wiki lint                      # full lint (incl. LLM contradiction check)
mercury wiki lint --delta --no-llm     # only changed pages, deterministic checks only
mercury wiki lint --json               # machine-readable report
mercury wiki status --user michael     # with wiki.scope user: the wiki of this user
```

`lint` prints a report grouped by issue type and **exits non-zero when any issue is
found** (so it is CI-friendly), matching the exit-code convention of `mercury eval`.

Ingest and query require a configured LLM provider; `init`, `status` and the
deterministic part of `lint` do not.

## Tools

| Tool | Risk | Purpose |
|---|---|---|
| `wiki_ingest` | moderate (writes) | Ingest literal `text` or a file `path`; optional `name`, `instruction`. |
| `wiki_query` | safe (output tagged untrusted) | Answer a `question` from the wiki, citing sources; optional `k`. |
| `wiki_lint` | safe | Run the checks; optional `delta`, `no_llm`. |

The `explore` role of `delegate_task` may use `wiki_query`. It cannot write to the wiki.

They are part of the `wiki` toolset and are listed in
[docs/reference/TOOLS.md](reference/TOOLS.md) (auto-generated). All LLM work goes through the existing
`LLMService`, so wiki calls inherit its circuit-breaker + retry/backoff.

## Status: tested vs. untested

In the same terms as [STATUS.md](../STATUS.md):

**Tested (offline, deterministic, `tests/wiki.test.ts`):**

- `init` creates the layout and seeds schema/index/log.
- `ingest` stores the source read-only, writes a page, updates the index and log, and
  records `synthesized` — using a **test-local fake LLM** (no network).
- `query` answers from the wiki and cites the underlying raw sources (fake LLM).
- Every **deterministic** lint check — orphan, broken-link, stub, stale — and
  **delta** mode, all run **with no LLM at all**.
- The contradiction check is exercised with an injected fake LLM, and verified to be
  **skipped** under `no_llm`.

- `tests/wiki-content.test.ts`: merging without loss, long sources, history, the lock and the search.
- `tests/wiki-proactive.test.ts`: matching pages in the context, who gets them, screening, and the access of `explore`.

**Measured with real models** (2026-12-27; GPT-5.6 Luna, Claude Haiku 5.5 and Qwen4 35B through OpenRouter, and Abacus
RouteLLM; invented facts, so that no model could know them):

| Check | Result |
|---|---:|
| Right answers without mentioning the wiki, matching pages on | 72 of 72 |
| The same questions, matching pages off | 15 of 72 |
| Entries lost in 36 updates of a page with 48 entries | 0 |
| A fact at the end of a 27,459-character source taken over | 12 of 12 |

A third of the 72 questions were German, over an English wiki. In a further test with 36 runs of other German questions, two
answers missed the page. In one of the 36 updates the model did not take over a new fact, and nothing reported it; the fact is
still in `raw/`. The samples are small, so they show no error rate. A search took about 25 ms with 1,000 pages after a first
search of half a second.

**Not measured:** how well a model finds contradictions between pages, and wikis of real users.

No mock LLM runs in any runtime path: mocks exist only in the test files.
