# Mercury — Build Status (honest snapshot, 2026-12-23, through v5.23.0)

This file says what is tested and what is not. "Offline-tested" means covered by the vitest suite
(mock LLM, mocked HTTP), not run against the real service. "Live" means it was exercised on the
running deployment (Linux VM, systemd unit `mercury`, OpenRouter) and the evidence is quoted here.

Gates for v5.23.0: `npx eslint .` exits 0; `npm run build` passes; vitest: 140 files, 2532 tests, 2528 passed, 1 failed, 3 skipped
(one full run).
The single failing test is SC-24 in `tests/security-gaps-residual.test.ts`, a known residual-gap
marker that is deliberately left failing.

**v5.23.0 (2026-12-23): a "Read aloud" button on every answer (GAPS §2cd).** Operated in a real browser against a separate
instance with Mercury's own voice: Chromium in English with the light theme, WebKit with an iPad profile in German with the
dark theme. A typed question was answered with the loudspeaker at the top right off, and its button read the answer. Also
operated: change to another answer, stop by a second press, the end of the reading, another panel and back, a reload with
older answers, reading by itself with the loudspeaker on, New session, an answer that is only code, and an answer stopped
halfway. **Not checked:** a real iPad, the sound by ear, and a paid speech service (no paid press was made for this).
*After the release:* npm `latest` is 5.23.0 (published 2026-12-23 21:27 UTC, run 51441559689). The install smoke run on the
published package (51442232263) passed: upgrade from npm on Ubuntu, macOS and Windows, and the update button in Settings on
Ubuntu and macOS. The live server runs 5.23.0. Its chat was opened in Chromium and in WebKit with an iPad profile, with the
loudspeaker at the top right off: both older answers show "Read aloud". The button was not pressed there, because reading
aloud is set to a paid service on the live server.

**v5.22.0 (2026-12-23): "Delete all" in the Sessions panel (GAPS §2cc).** Operated in a real browser against a separate
instance, in Chromium and in WebKit with an iPad profile, as an ordinary user in German and as an admin in English. Cancel, Esc
and a click beside the question send nothing and keep every session; approval sends one request and empties the list. An
ordinary user's "Delete all" left the admin's sessions in place, an admin's covers those of all users. **Not checked:** a real
iPad. On the live server the button was not pressed, because that would delete real sessions.
*After the release:* npm `latest` is 5.22.0 (published 2026-12-23 20:44 UTC). The first publish runs (51429562367, 51432194688)
failed because npm no longer accepted the access token; with a new token run 51433220756 passed. The install smoke run on the
published package (51433945904) passed on Ubuntu, macOS and Windows: upgrade from npm on all three, and the update button in
Settings on Ubuntu and macOS.
Later that evening the button was used on a real iPad: the audit log of the live server has one `sessions.delete_all`
from Chrome for iOS with 45 sessions deleted.

**v5.21.2 (2026-12-23): choosing a bundle file, and an Approve that applies (GAPS §2cb).** Operated in a real browser against
a separate instance: Chromium with a German locale and WebKit with an iPad profile. With EN selected both file fields are
English, with DE German. A file with broken JSON and a JSON file that is not a bundle each give their own message, a bundle
is inspected at once, and the same file can be chosen again. An install from before migration #19 answers Approve with the
reason; after installing the same bundle again Approve applied policy and MCP, and `config.yaml` contained them. A bundle with a local
MCP server was chosen, installed and approved the same way: the server was connected with its tool, without a restart. **Not
checked:** a real iPad (the report came from one), and a bundle whose MCP servers are real external services.

**v5.21.1 (2026-12-23): README in English throughout, dead link removed (GAPS §2ca).** Documentation only; the code is that of
v5.21.0, so the gates and the live checks below apply to it. Build, eslint and the documentation and version tests were run
again; the full suite was not repeated.

**v5.21.0 (2026-12-23): voice without any provider, Telegram setup in the web UI, and the update button proven by pressing
it (GAPS §2bz).** *Update:* the button was pressed in a real browser against real npm installs. On this VM 5.20.0 became
5.20.1 in 9 seconds and 5.19.1 became 5.20.1 in 20 seconds, including the restart. On GitHub's machines (run 51206619940)
the same press worked on Ubuntu, on macOS started by hand, and on macOS as a LaunchAgent; `mercury version` in a new
shell was the new version too. Installs of 5.19.0 and older must run `mercury update` once in a terminal.
*Voice:* tested in Chromium with Ollama as the only provider and no key at all: download of 318 MB in 11 seconds, a spoken
sample, English and German sentences from a fake microphone written down correctly, removal, German interface. On GitHub's
machines (run 51217327083, Ubuntu x64, macOS on Apple silicon, Windows x64) the package was installed with npm, the voice
downloaded, an English and a German sentence spoken and written down again word for word, with no key and no model server.
*Telegram:* the whole card was operated in English (1200 px) and German (390 px) against a stand-in for Telegram's API.
**Not checked:** the sound of the voices by ear, the browsers' own speech recognition, a microphone or loudspeaker on a real Mac,
Mercury's own voice on Intel Macs and on ARM computers with Linux or Windows, and creating a new bot at the real Telegram (the running bot
of the live deployment uses the same adapter).
*Live and after the release:* npm and GitHub carry 5.21.0; the live service was restarted on it (`/health` = 5.21.0). The button
was pressed again with the published release: 5.20.1 became 5.21.0 on this VM as an npm install (23 seconds) and as a git
checkout (27 seconds, with `npm install` and build), and on GitHub's machines (run 51218830480) on Ubuntu, on macOS started by
hand and on macOS as a LaunchAgent (15 to 22 seconds). The live server itself was updated from the command line; its own route
for the button (`mercury-update.path`) is active and last ran on 2026-12-15 for v5.10.0, it was not pressed for this release.
On the live page the Telegram card shows the connected bot and the linked account, and Mercury's own voice was downloaded
with the button, spoke a German sentence and wrote it down again word for word. The live setting for reading aloud was left
on OpenRouter.

**v5.20.1 (2026-12-23): the active model is always listed in the LLM panel (GAPS §2by).** Patch found by checking the
live page of v5.20.0: the active model, set only as `llm.defaultModel`, had no row and no test button. Checked with one
new test and the affected test files; the full suite was run for v5.20.0 and not repeated for this patch.

**v5.20.0 (2026-12-23): LLM panel with connection test, router fixes, natural voices, Jev key (GAPS §2bx).** Checked
in a scratch instance with a real OpenRouter key, in headless Chromium: add, test, edit, activate, deactivate via
"auto" and delete a model; 14 models tested, with real green results for gpt-4o-mini and claude-sonnet-4.5, red for a
bad key, an unknown model and an offline server, and yellow for stub servers that answer with problems. Router with
real chats: small talk went to the cheapest sufficient model, a proof and a coding task to claude-sonnet-4.5, and
after a failing model (bad key, no credit) the next one answered. Voice: `/audio/speech` and transcription ran live through OpenRouter; a spoken
sentence from a fake microphone was transcribed word for word, sent, and the answer was spoken. Jev: the reported state
(key only in the LLM panel) is covered by `tests/jev-openrouter-key.test.ts`. **Not checked:** the sound of the voices by
ear, the browsers' own speech recognition, a real Mac, the OpenAI audio endpoints. No Telegram setup form was added.

**v5.19.1 (2026-12-21): Settings self-update works for npm installs (GAPS §2bw).** A user on a Mac reported that
**Update to vX.Y.Z** in Settings → Updates always failed with "Could not start the update. internal error; see server
logs". Reproduced on the VM with a scratch global npm install of 5.18.0: `POST /api/update` returned HTTP 500
"internal error". Cause: the npm package shipped no `scripts/self-update.sh` and has no `.git`, so the server looked
for the script in the current directory and failed, and the route reported that as a 500, which `http.ts` masks.
The user's Mac was not inspected, so this is the most likely cause, not a confirmed one. Fix: `detectServerInstall()`
tells git, global npm, local npm and npx apart; the package ships the script; for npm installs the server copies it
to `~/.mercury/self-update.sh` and runs it, and the script installs `mercury-agent-jev@<tag>` with npm into the prefix
the running copy lives in, checks the installed version and restarts Mercury (LaunchAgent kickstart or re-exec).
`EACCES` ends with the `sudo npm install -g ...` command; npx, Windows and a missing script give a 409 with the reason.
A bug found during the end-to-end test is fixed too: on Linux the restart step ran `systemctl restart mercury`
whenever such a unit existed, so the scratch update restarted the live `mercury` service once (14:58:45 CET; it came
back healthy). The unit is now restarted only when it runs the server being updated (cgroup or `MainPID` match).
Offline: `tests/self-update-npm.test.ts` (19) plus one packing test in `tests/npm-stage.test.ts`. Live on the VM
(Linux, not a Mac): a scratch global install of the packed 5.19.1 tarball, version set to 5.18.9, answered
`POST /api/update` with HTTP 200 `{"started":true,"tag":"5.19.0","mode":"spawn"}`, installed 5.19.0 from the registry
and re-executed itself (`/health` reported 5.19.0 from the new PID); the live service was not restarted by the fixed
script. Not run on a real Mac; the LaunchAgent restart is covered by stubs. `tsc -p tsconfig.tests.json` still reports
the 51 known type errors in test files (unchanged). npm installs of 5.19.0 and older update once with `mercury update`.
Released: commit `1c1baaa` on `main`, tag `v5.19.1`, GitHub release 491320832 with asset
`mercury-agent-jev-5.19.1.tgz`, npm `latest` 5.19.1 (published by the tag workflow; the published tarball contains
`scripts/self-update.sh`, mode 755). On `1c1baaa`: CI, CodeQL and the install smoke test (push) passed; Publish to npm
(tag `v5.19.1`) passed. Live (2026-12-21): the `mercury` service was found stopped at 15:02:37 CET after the scratch
test cleanup (clean exit, status 0); a database backup was taken (`~/.mercury/backups/pre-5.19.1-20261221T141205Z`,
integrity check ok) and the service was started on the 5.19.1 build at 15:12:12 CET; `/health` reports 5.19.1 locally
and via the public URL, and the service is active.

**v5.19.0 (2026-12-21): DRY proactive delivery, no repeated companion messages (GAPS §2bv).** A user reported
that the companion sent the same "Interest news" (for the learned interest "environment-variable-based
configuration") every day. Cause: the daemon builds one plan per profile value and ran each plan on every cycle
that had room, with no memory of what it had delivered. Fix: every delivered companion event stores a fingerprint
(`data.dedup`: subject key, text hash, source URLs, headlines, content words; no migration), the subagent task
lists what was already delivered and asks for `NO_NEW_ITEMS` when nothing is new, already-delivered items are
stripped and a message with nothing new is not delivered (counted as `repeats`), and on the schedule a subject
runs at most once per `proactive.dedup.rerunHours` (20; `urgent-mail` 0), least recently run first. Manual runs
ignore the gap, not the content check. Events from before the upgrade are fingerprinted from their body. Config
`proactive.dedup` (`enabled`, `rerunHours`, `windowDays` 30). Offline-tested: `tests/proactive-dedup.test.ts`
(18 tests, stub subagent and injected clock). Not exercised against a live LLM. The `npm run lint` type check of
the test files reports the same 51 `tsconfig.tests.json` errors as before this release (none in the new test).
Released: commit `df407a6` on `main`, tag `v5.19.0`, GitHub release 491106330 with asset
`mercury-agent-jev-5.19.0.tgz`, npm `latest` 5.19.0 (published by the tag workflow). On `df407a6`: CI, CodeQL and the
install smoke test (push) passed; Publish to npm (tag `v5.19.0`) passed; the install smoke "upgrade from npm" run
after the publish passed. Live (2026-12-21, deployment after
`systemctl restart mercury`, `/health` reports 5.19.0 locally and via the public URL): a database backup was taken
before the restart (`~/.mercury/backups/pre-5.19.0-20261221T112932Z`, integrity check ok); the service is active.
The live database had no companion events before the upgrade, so there was no backlog to fingerprint.

**v5.18.0 (2026-12-19): external memory providers (GAPS §2bu). Released: merged via pull request #6 (merge commit
`ce88208`), tag `v5.18.0`, GitHub release 489410693 with asset `mercury-agent-jev-5.18.0.tgz`, npm `latest` 5.18.0.** Optional
external memory providers, off by default (`memory.external.provider: none`): bundled plugins `memory-mem0`,
`memory-hindsight` and `memory-supermemory` (Holographic is not included), installed with
`mercury plugins install <name>` and selected with `mercury memory provider use <name>`. Outbound text is redacted
whatever the governance mode, egress goes through the SSRF guard and the policy pseudo-tool
`memory.external.<provider>`, deleting a fact deletes the provider copy (migration #18 `memory_provider_links`), and
recall merges at most `memory.external.maxRecall` (3) deduplicated provider hits. CLI `mercury memory provider`,
`GET /api/memory/provider` and a provider card with "Check health" in the Web UI Memory panel.
Offline-tested: 112 new tests (`memory-external-providers` 34, `memory-provider-conformance` 16, `memory-mem0` 22,
`memory-hindsight` 16, `memory-supermemory` 14, `plugins-bundled` 10), all against mocked HTTP.
Live (2026-12-19, local servers on this VM, a throw-away `MERCURY_HOME`, the live service untouched): **Hindsight**
(Docker `images.hindsight.ai/hindsight:latest`, OpenRouter `openai/gpt-4o-mini`): `mercury memory provider status`
reported `Health: OK (21 ms)`; `mercury memory remember` stored the fact and a link to Hindsight document
`mercury-fact-<id>` (retain 3.65 s); `mercury memory recall` returned the local fact plus the Hindsight hit "User's
favourite city for conferences is Lisbon."; `mercury memory forget <id>` returned `{"removed": 1}`, Hindsight logged
`delete_document`, the document then answered 404 and recall on the bank was empty. **Supermemory** (local
`supermemory-server` v0.0.9 from `npx supermemory local install`): `Health: OK (56 ms)`; remember stored the
document (search similarity 0.84 with `metadata.mercury_doc`); recall showed only the local fact, because the
provider hit maps to the same fact and is deduplicated as designed; forget returned `{"removed": 1}` and a search
afterwards was empty. **Mem0** (run after the release with the released 5.18.0 build; OSS server built from
`mem0ai/mem0` `server/` with mem0ai 2.2.1 plus `pgvector/pgvector:pg17`, LLM `openai/gpt-4o-mini` and embedder
`openai/text-embedding-3-small` both through OpenRouter via `OPENAI_BASE_URL`): `Health: OK (61 ms)`. With
`MEM0_INFER=false`, remember stored the fact verbatim (Mem0 `POST /memories` 200, 1536-dim vector, link row), recall
returned the local fact (the Mem0 hit was deduplicated), and forget returned `{"removed": 1}` with Mem0
`DELETE /memories/<id>` 200 and 0 pgvector rows left. With `MEM0_INFER=true`, Mem0 extracted 2 memories from one fact
("User always books an aisle seat when flying", "User is a vegetarian"), recall "Do I eat meat?" returned the hit
`mem0 | User is a vegetarian`, and forget deleted both ids.

Second round for all three providers (2026-12-19, Mercury's own model `openrouter/openai/gpt-4o-mini`,
`memory.external.syncTurns: true`, a throw-away `MERCURY_HOME` per provider, test user `tester`):

| Feature | Mem0 | Hindsight | Supermemory |
|---|---|---|---|
| Turn sync | pass | pass | pass (after ~16 min) |
| Recall | pass | pass | pass |
| Prefetch | pass | pass | pass |
| Provider tool | none | `hindsight_reflect` pass | `supermemory_profile` pass |
| Forget by text | pass | pass | FAIL (server 500) |

Turn sync: the chat "Do not use any tools for this. FYI, my sister Clara is a marine biologist in Kiel. Reply with
just OK." created no local fact, but each provider stored it (Mem0 memory "User has a sister named Clara who is a
marine biologist in Kiel.", Hindsight document `mercury-session-<id>`, Supermemory turn document). Prefetch: a new chat
without tools answered "Your sister Clara is a marine biologist in Kiel." (Mem0: "... based in Kiel.") from the
provider context alone.
`hindsight_reflect` at its default state yellow was denied in CLI chat ("no approver; gate rejected"), which is the
approval gate working as designed; after `mercury tools state hindsight_reflect green` it returned the correct answer
in 5970 ms. `supermemory_profile` returned a dynamic list of 6 memories. Supermemory extracted memories from a turn
only about 16 minutes later (turn 21:49, memories about 22:05), because the server's default "dynamic" dreaming mode
seals a batch at 10k tokens or when the oldest document is 15 minutes old.
**Known issue, Supermemory forget by text:** the local fact and the fact document are deleted (`DELETE /document`
200), but the plugin's `DELETE /memories/semantic` call gets HTTP 500 `{"error":"Failed to forget memories"}` from
supermemory-server v0.0.9 when it runs against an OpenAI-compatible base URL, so the extracted memories stay. Root
cause (confirmed with a logging proxy): the server's semantic forget sends `response_format: {"type":"json_object"}`
without the word "json" in the prompt, which OpenAI models reject (OpenRouter 400); with
`google/gemini-2.5-flash-lite` the call succeeded but returned the wrong shape, giving the same 500. This does not
depend on Mercury. Mercury logs `warn memory provider error ... op forget`, and the status `errors` count stays 0.
In batched mode, some extracted memories also carry the metadata of another document (a turn document), so Mercury
cannot map them back to the fact. Workaround: forget facts by id, and remove leftovers in Supermemory itself.
Side effects seen with all providers: `forget` reports `removed` for local facts only, while the provider deletes still
happen (`forget "marine biologist"` returned `{"removed": 0}` and Mem0 got `DELETE /memories/<id>` 200); Mercury's
automatic "lesson" facts are mirrored to the provider; synced turns add unrelated hits to later recalls; the Mem0 plugin
always sends `infer: true` for synced turns. Not live-tested: Mem0 Platform, Hindsight Cloud, Supermemory cloud (they
need vendor accounts). Candidate plugin changes, not implemented: send `dreaming: "instant"` to Supermemory, forget by
text through search plus delete by id, and count provider forget failures in `errors`. All keys were kept in chmod-600
env files and shredded afterwards; the live service was not touched. Usage is documented in `mercury help memory`,
`mercury help memory-mem0`, `memory-hindsight` and `memory-supermemory` (English and German), HANDBOOK §5.10 and
GUIDE §5.5.
`mercury eval` (built-in suite, live model): 2/5 passed, mean 0.60,
memory-write 0.50 (`memory_store` was called, the reply lacked the expected "Stored memory"); the eval run is not
specific to providers and `measureMemoryLift` was not run.
Live (2026-12-19, deployment after `systemctl restart mercury`, `/health` reports 5.18.0 locally and via the public
URL): a database backup was taken before the restart; the service is active. Migration #18 is present
(`memory_provider_links` exists, 0 rows); it had already been applied at 16:05 UTC by an earlier CLI run on the same
data directory, so the restart did not apply it. `mercury memory provider status --json`: configured `none`, state
`off`, no provider plugins installed, `config.yaml` has no `memory.external` block, so there is no external memory
traffic. On `ce88208`: CI, CodeQL and the install smoke test (push) passed; Publish to npm (tag `v5.18.0`) passed
including the registry check; the install smoke "upgrade from npm" run after the publish passed on Linux, macOS and
Windows. Dependency Review on pull request #6 failed only because the dependency graph is not enabled in the
repository settings (not a code failure).

**v5.17.0 (2026-12-19): edit and delete user-entered models and providers in the LLM panel (GAPS §2bt).** Admins
can edit the models and providers entered in the LLM panel or in `config.yaml` (`llm.models`, `llm.providers`):
provider, model id, display name, context window, tools/vision, and the provider's type, base URL, API key env var
and raw API key (write-only). They can also delete them. The active model, the configured default and
fallback/routing models cannot be deleted (409, Delete disabled with a tooltip), and neither can a provider in use.
Built-in and environment entries stay read-only. New routes `PUT`/`DELETE /api/llm/models/<id>` and
`PUT`/`DELETE /api/llm/providers/<id>`.
Offline-tested: `tests/llm-models-edit-delete.test.ts` (21). Browser-checked on a throw-away instance (mock LLM,
1024 px, light and dark theme): added `bcprov/bc-model-1`, then edited it in the modal (base URL, display name, rename
to `bcprov/bc-model-2`). The change showed in the table and in `config.yaml`. With it active, Delete was disabled with
the tooltip "The active model cannot be deleted" and the API refused with 409 (409 also for deleting its provider,
400 for a built-in model, 404 for an unknown id). After switching back to `auto` it was deleted through the
type-to-confirm dialog. The provider was then edited (base URL, disabled, raw key set and removed again; the key was
never returned by the API, and `config.yaml` stayed mode 600) and deleted. Audit entries `llm.model.add|update|delete`
and `llm.provider.update|delete` were recorded. Two layout bugs found in the check were fixed before the release:
"null" text in the provider section of the edit modal, and a horizontal scroll on the providers table.
Live (2026-12-19, deployment after `systemctl restart mercury`, `/health` reports 5.17.0; temporary admin token, via
the public URL): added `lt517prov/lt-model-1` (200), then edited it to `lt517prov/lt-model-2` with a new display name
and base URL (200, `renamed: true`, provider updated; the old id was gone). Next came a provider base URL change (200).
`DELETE` of the live active model `openrouter/deepseek/deepseek-v4.1-flash-1017` was refused with 409 ("is the active
model and cannot be deleted"), and so was deleting `lt517prov` while still in use. Deleting the model, then the provider,
returned 200 each. The active model stayed unchanged, no raw `apiKey` field appeared in any GET, and the five audit
entries were recorded. Afterwards `config.yaml` differed from the backup only by an empty `llm.models: []` and was
restored byte for byte; the token was revoked (then 401). Not live-tested: the panel UI on the deployment (the live
config has no user-entered models; the UI was checked on the throw-away instance above).

**v5.16.0 (2026-12-18): Earned Autonomy (GAPS §2bs) and the policy-approve fix (GAPS §2br).** Signed run receipts,
per-tool autonomy levels 0-3 (mode `track` by default, `enforce` opt-in) and undo of workspace file changes, in the web UI
(receipt card, Settings -> Autonomy), CLI (`receipt`, `undo`, `autonomy`), chat apps (`/receipt`, `/undo`) and API.
Offline-tested: 83 new tests (receipts 13, autonomy track 19, undo 14, gateway receipts 6, routes 7, web helpers 24) plus
`tests/policy-approve-any-state.test.ts` (10). Browser-checked on a separate throwaway instance with the mock model
(Verify, Undo with conflict and "Overwrite anyway", history card, Settings -> Autonomy, dark theme). Live on this VM after
the restart: `/health` reports 5.16.0 locally and on the public URL, `GET /api/autonomy` returns 200 with mode `track`,
`GET /api/receipts` returns 200, unauthenticated requests get 401.
**Receipts, undo and enforce are live-verified** (2026-12-18, real model runs on the deployment, model
`openrouter/deepseek/deepseek-v4.1-flash-1017`, test files in a throwaway workspace folder, removed afterwards):
- Receipt from a real scheduled run: `mercury receipt verify run_a0e84c97302a4f80a2f8` (receipt `r_0ff7a7`, 27 actions:
  current_time, web_search, web_fetch, execute_code) reports VERIFIED: hash, HMAC signature, audit entry and anchor ok,
  audit chain intact (3090 entries).
- Live undo: run `run_543ccf434bb346959a76` changed one file and created another (receipt `r_6a75fe`, 4 actions,
  2 reversible). `POST /api/runs/:id/undo` restored the original text and removed the new file on disk; the receipt
  shows `undone` and still verifies; a second undo reports "2 already restored"; write_file was demoted to level 0
  with reason "run undone (r_6a75fe)".
- Undo conflict: after run `run_de38884e6d9049de9f15` (receipt `r_491107`) the file was edited by hand; undo skipped
  it as a conflict and left the hand edit, `{"force":true}` then restored the pre-run text.
- Enforce mode: with `autonomy.mode: enforce` and write_file at level 0, a write_file call (a green tool) raised an
  approval (receipt `r_d63cb7`: asked, approved by user, level 0). With write_file pinned to level 2 the same kind
  of call ran without a prompt (receipt `r_34c1ce`). On this instance every non-dangerous tool is green and green
  tools never ask above level 0, so levels 1-3 differ only for yellow tools; with write_file set to yellow for the
  test, level 1 asked (receipt `r_d723be`, approved) and level 2 did not (receipt `r_ddf165`, "asks only for
  dangerous calls"). All receipts verified. Mode, pins, tool state, the test token and the test files were restored
  or removed afterwards; the test sessions and receipts remain in the database.

**v5.15.1 (2026-12-18): Discord replies fixed (GAPS §2bq).** The answer to `/ask` now replaces the deferred
"... is thinking" response through the interaction webhook (edit `@original`, then follow-ups), with the channel
message as fallback; failed Discord sends raise an error; replies disable mentions. Offline-tested in
`tests/discord-adapter.test.ts` (7). Live on this VM with the real bot: Discord accepted
`https://14444ce25a.abacusai.cloud/webhooks/discord` as the Interactions Endpoint after the 5.15.1 restart (Discord
sends a signed PING and checks the answer before it saves the URL), an unsigned request gets 401, `/api/gateway`
shows `discord` connected, and `/ask` is registered for servers, the bot's DMs and user installs. **Not yet
live:** a real `/ask` round trip, because the bot has not been added to a server or a user account yet.
**Telegram is live-verified** (2026-12-18, bot on long polling): pairing code approved, then "What is 17 times 23"
answered "391" in the same Telegram chat (session `ses_a1569c1588ae4134bfd3`), and an outbound message was delivered.

**v5.15.0 (2026-12-18): new logo, no functional changes.** `assets/mercury_agent.png` is the new logo (glass sphere
with a gold orbit ring; see CHANGELOG 5.15.0). The web UI icon
`packages/server/public/mercury_agent.png` (128x128) was regenerated from it and is requested as
`/mercury_agent.png?v=5.15.0`; the sidebar logo in the five `docs/screenshots/` images was replaced. Live: after the
restart both `/health` endpoints reported 5.15.0, the icon served on the public URL had the same sha256 as the file in
the repository, and the login page in a browser showed the new logo in the card and the browser tab.

## 0. New in v5.14.0 — isolated execution by default, Docker CI fixed, npm install smoke test

- **Shell and `execute_code` run in a Docker container by default** (offline-tested, `tests/isolation.test.ts`, 24 tests,
  including real-container tests that ran on this VM with Docker 29.1.3). `tools.terminal.backend` now defaults to `auto`:
  Mercury probes Docker; if it is reachable, `terminal` runs in a throwaway container (workspace mounted at `/workspace`,
  non-root user, all capabilities dropped, `no-new-privileges`, memory/CPU/PID limits) and `execute_code` (backend `auto`)
  follows it into a container. If Docker is not reachable, both tools refuse with a message that names the two ways out
  (start Docker, or opt in to host execution) instead of silently running on the host. Explicit `local`/`host` settings
  are honoured unchanged. `mercury setup` asks (or `--execution isolated|host`), `mercury doctor` prints an Execution
  section. The Docker images set `local`/`host` because the container is already the isolation boundary.
  Live on this VM (2026-12-17, deployed build, `POST /api/tools/<name>/run` with a temporary `tools` token, revoked
  afterwards): `terminal` printed `/.dockerenv` present, hostname `f8ded47b8c9b` (VM: `vm`), `uid=2000` (the service
  user), cwd `/workspace`; `execute_code` (python) printed `/.dockerenv` True, hostname `72ebe572cc42`, uid 65534, after
  pulling `python:3.12-slim` on first use. `mercury doctor` reports both as "docker container (auto)". The refusal path
  without Docker is unit-tested only (Docker is installed on this VM).
- **Not covered by the new default:** the opt-in `exec` toolset (off by default, every call approval-gated, host by
  design) and polyglot tools (`tools.polyglotBackend`, unchanged). See GAPS §2bp.
- **Docker CI job fixed** (live: CI runs 50178224514 at 6bc6fbc and 50178593360 at 327c259, *docker image builds*
  green, image prints `mercury 5.14.0`; the anonymous Docker Hub pull worked, the ECR fallback did not trigger).
  Root cause: the hosted runner image shipped Docker Hub credentials that hit `429 Too Many Requests: too many failed
  login attempts` when pulling `node:22-slim`. The job now pulls anonymously, falls back to the ECR Public mirror, and
  smoke-tests the built image.
- **npm install smoke test** (`.github/workflows/install-smoke.yml`): fresh global install and upgrade from the previous
  npm release on ubuntu-latest, macos-latest and windows-latest (GitHub-hosted runners, not a user's own Mac).
  *Fresh install* passed on all three (run 50178593420 at 327c259; macOS runner `macos-26-arm64`, Windows runner
  `windows-2025-vs2026`): `mercury --version` = 5.14.0, `mercury update --check` reported
  `mercury-agent-jev 5.14.0 (global install, prefix C:\npm\prefix)` on Windows and the toolcache prefix on macOS, and
  the `--dry-run` pin printed the in-place `npm install -g --prefix ...` command. The first push of the workflow was
  rejected before any job ran (`runner.temp` in job-level `env`); fixed in 327c259. *Upgrade from npm* (run 50180472567,
  triggered by *Publish to npm* run 50180010739) passed on all three: Linux and macOS `mercury update` 5.13.2 -> 5.14.0;
  on Windows the 5.13.2 updater could not start npm (known, fixed in 5.14.0), the job used `npm install -g @latest`
  with a warning, and then the 5.14.0 updater replaced itself in place (5.14.0 -> 5.13.2) on all three, Windows
  included. `mercury update` now calls `npm.cmd` on Windows; `scripts/npm-stage.mjs`
  too.

## 0-prev. New in v5.13.2 — `mercury update` for npm installs, npm publish on release tags

- **`mercury update` detects the install type** (offline-tested, `tests/npm-update.test.ts`, 33 tests; live-checked).
  npm global or local installs are upgraded with `npm install [-g --prefix <prefix>] mercury-agent-jev@<version>` after a
  registry lookup; `--check`, `--dry-run`, `next` and exact versions are supported; git checkouts still pull and rebuild;
  npx runs get a hint. Live on this VM: a real global install of 5.13.1 in a temporary npm prefix reported "Up to date",
  refused the non-existent `next` channel and version `9.9.9`, and `mercury update 5.13.0` installed 5.13.0
  (`mercury version` → 5.13.0).
- **npm publish on release tags** (`.github/workflows/npm-publish.yml`, live). The `v5.13.2` tag push ran it (run
  49897957453): tag/version check, build, eslint, release tests, staging and `npm publish --provenance` succeeded;
  `mercury-agent-jev@5.13.2` is on the registry as `latest` with an SLSA provenance attestation. The final
  "Verify on the registry" step timed out after 2 minutes because npm was still processing the upload; the window is now
  10 minutes (fixed on `main` after the tag).
- **Not verified:** the npm path on macOS and Windows (only Linux was exercised; the Windows prefix layout is unit-tested).

## 0-prev2. New in v5.13.1 — policy `approve` binds GREEN tools, package on the npm registry

- **Policy `approve` rules now prompt for GREEN tools** (offline-tested, `tests/policy-approve-green.test.ts`, 11 tests).
  Before, the GREEN short-circuit in `approve()` returned before an `approve` verdict was considered, so a GREEN payment
  above the cap ran without asking (the known gap from v5.13.0). Now a matching `approve` rule asks a human; calls the rule
  does not match still run without a prompt. Unattended: `deny` refuses, `wait` queues, `gate` uses the smart gate but fails
  closed for dangerous tools, untrusted-derived calls and non-admin host access. `deny` still beats `approve`. Bus event
  `policy.approval` (state `green`) and audit `policy.approve`.
- **npm registry publish** (live-verified): `mercury-agent-jev@5.13.0` was published on 2026-12-16 (dist-tag `latest`);
  `npx -y mercury-agent-jev@5.13.0 version` in a clean directory printed `mercury 5.13.0`. 5.13.1 is published the same way.

## 0-prev3. New in v5.13.0 — four adapters and voice verified live, installable package, launch cleanup

Live tests on 2026-12-16 against real servers on this VM (LLM: OpenRouter `deepseek/deepseek-v4.1-flash-1017`),
driven by `scripts/gateway-livetest/` (ngIRCd, Conduit Matrix homeserver, GreenMail):

| Surface | Evidence | Result |
|---|---|---|
| Webhook | signed POST; wrong signature | answer in 1.1 s; bad signature → 401 |
| Email (IMAP/SMTP) | GreenMail, real mail in, threaded reply out | reply with `In-Reply-To` in 6.3 s |
| IRC | ngIRCd: DM, channel mention, unmentioned line | DM 5.1 s, mention 5.3 s, unmentioned ignored |
| Matrix | Conduit: invite, room message | auto-join, answer in 1.1 s |
| Voice | Piper TTS and Whisper STT on the live deployment | TTS 200 in 1.2 s; STT transcript exact in 3.8 s |

- **Bugs found by the live tests and fixed:** IRC ignored `432/433` (erroneous or taken nick) and server `ERROR`, so it never
  registered on ngIRCd; it now falls back to a safe nick and reconnects. Matrix never joined rooms it was invited to and
  replied to old timeline events after a restart; it now auto-joins on invite and skips events older than its start.
  Offline-tested in `tests/gateway-live-fixes.test.ts`, then confirmed live.
- **Still not live-tested (as of v5.13.0; Telegram verified live in v5.15.1, see the top):** Telegram, Discord, Slack, WhatsApp, Signal, Mattermost, Teams, Facebook, X, LinkedIn, SMS,
  Home Assistant, RSS. The README now says "20 gateway adapters, 4 verified live".
- **GREEN `web_read` live check:** a GREEN `web_read` after `web_search` ran with 0 approval prompts (audit
  `tool.green.override`, run `run_b966d8f4657b445ca4b5`).
- **Self-extend pending tools survive a restart** (`.pending/<id>.json`); live: pending → restart → approve → edit → run → delete.
- **Installable package:** `scripts/npm-stage.mjs` builds `mercury-agent-jev`; the release `.tgz` passed global install,
  `mercury version`, `serve`, web UI, i18n and `npx -p`. Published to the npm registry on 2026-12-16 (see v5.13.1 above).
- **UI fixes:** workflow edit dialog wording; Jev calibration shown as `n` and Brier score instead of raw JSON;
  object answers no longer render as `[object Object]`; replay timeline no longer double-numbered.
- **Known gap at the time:** a policy rule with `effect: approve` did not prompt for a GREEN tool, because
  GREEN is binding (v5.12.0). Closed in v5.13.1 (GAPS §2bn).

## 0-prev4. New in v5.12.0 — GREEN is binding, Jev made visible, edit/delete user items

- **GREEN is binding** (live root cause confirmed in the audit DB, fix offline-tested). `web_read` is
  a sensitive tool. After untrusted output (`web_search`), a GREEN call used to fall through to the Jev
  smart gate (threshold 0.8; scores about 0.6 to 0.78). The user was re-prompted again and again. Now
  GREEN skips the prompt and the gate; YELLOW always asks; RED is always blocked. Hard denials still
  win. A GREEN override is audited as `tool.green.override` and published on the bus. Tests:
  `tests/approval-tristate.test.ts`, `tests/approvals-gating.test.ts`, `tests/security-gaps-core.test.ts`.
- **Jev on untrusted tool output** (offline-tested, `tests/jev-wiring.test.ts`). `classifyInjection`
  screens untrusted tool output, memoised. Controlled by `security.injection.toolOutput`
  (`block` | `warn` | `off`).
- **Decision-layer status and live check.**
  - `mercury decisions status` / `GET /api/decisions/status` and the Settings card; fallbacks are
    logged, put on the bus and kept in a ring buffer.
  - `mercury decisions check` / `POST /api/decisions/check`.
  - Live evidence on the deployment (no secrets): `mercury decisions check` on 2026-12-16T14:39:21Z after the v5.12.0 deploy:
    `✔ Jev jev · typesafe/jev-1.13-20260917 · 128 ms` and
    `✔ LLM openrouter · openrouter/deepseek/deepseek-v4.1-flash-1017 · 531 ms · reply "OK"`.
    Before the deploy, `decisions status` showed provider `jev` with the key present, 221 decisions
    in the last 24 h answered by Jev, and 0 fallbacks.
- **Router.** Jev model selection is unit-tested. It is **not** active on the live VM:
  `router.enabled` is false and only one real chat model is configured. Enabling it would need at
  least two real candidates.
- **Edit and delete user-defined items** (API offline-tested in `tests/edit-delete-user-items.test.ts`;
  CLI smoke-tested; the browser UI flows were **not** exercised in a real browser):
  - skills, workflows, schedules (audit), distilled skills, synthesized tools, MCP servers
    (persist, edit with masked secrets, delete) and plugins;
  - built-ins stay read-only (403) and show a *built-in* badge.
- **Docs.** STATUS rewritten (this file); version pointers are guarded by
  `tests/docs-version-pointers.test.ts`.
- **Untested:** the macOS install of 5.12.0, and the new Web UI edit/delete forms in a real browser.

## 0.1 v5.2.0 – v5.11.2 at a glance (from CHANGELOG.md)

| Version | What changed | Test status |
|---|---|---|
| 5.11.2 | HANDBOOK brought up to date; GUIDE/README consistency pass; TOOLS.md regenerated | docs only |
| 5.11.1 | Settings-panel self-update fixed on macOS (launchd PATH, preflight, no silent downgrade) | offline-tested; the Mac run was reported by the user, not reproduced here |
| 5.11.0 | Documentation index `docs/README.md`, HTTP-API reference for self-update, docs overhaul | docs only |
| 5.10.0 | Bundled skills quality pass (agentskills.io practices), `tests/skills-quality.test.ts` | offline-tested |
| 5.9.0 | Self-update from the Settings panel (pathunit mode on systemd); `generate_image` (gpt-image-1) | self-update live on the Linux VM (update-status.json: v5.10.0 ok); `generate_image` untested against OpenAI |
| 5.7.0 | Tools panel keeps state on traffic-light change; learning and distilling on by default; edit schedules | offline-tested |
| 5.6.1 | Per-tool GREEN/YELLOW/RED approval model (`tools.approvals.toolStates`) | offline-tested; GREEN semantics corrected in 5.12.0 |
| 5.6.0 | Security-scope approval guardrail (retired in 5.6.1) | superseded |
| 5.5.0 | Code-execution approval gate; .pptx generation; per-session LLM selection | offline-tested |
| 5.4.0 | Session-scoped background agents; switching sessions keeps generation alive | offline-tested |
| 5.3.1 – 5.3.4 | Unified text-based proactive skills; chat data-loss fixes; UI fixes | offline-tested |
| 5.3.0 | Companion background skills, per-user workspace, LLM panel, ordered fallbacks | offline-tested; LLM failover not exercised against a real outage |
| 5.2.0 | Chat message actions layout fix | offline-tested |

---

## Earlier snapshot (2026-12-13, through v5.1.0)


## 0. New in v5.1.0 — Duet alignment: morning briefing, calendar adapter, chief-of-staff panel (offline-tested)

- **Morning briefing** (`packages/core/src/proactive/briefing.ts`): a new `morningBriefing` proactive
  skill that aggregates top priorities (existing priority ranking), today's meetings with prep, and
  pending companion items into one digest. Produced at the end of each daemon cycle and ingested as a
  Duet item; also on demand via `mercury proactive briefing` and the `/briefing` slash command. Draws
  from the profile and degrades gracefully (empty state). Config `proactive.skills.morningBriefing`.
- **Calendar adapter** (`packages/core/src/proactive/calendar.ts` + `packages/gateway/src/adapters/calendar.ts`):
  the previously no-op calendar skill is now backed by a file-backed `FileCalendarProvider` (JSON
  events file; read-only; degrades to empty on missing/malformed). Registered as the 20th built-in
  adapter. Feeds deterministic meeting prep into the skill and the briefing.
- **Duet panel reframed** (`packages/server/public/js/duet.js` + EN/DE locales) as a proactive chief
  of staff (status line, empty state, off-hint, tagline). API routes unchanged.
- New tests `tests/{briefing,calendar-adapter}.test.ts`. Build + eslint clean; full suite 1 expected
  failure (SC-24); live `/health` reports `5.1.0`.

## 0b. New in v5.0.0 — proactive companion agent & user profile (offline-tested)

- **User profile** (`~/.mercury/user-profile.json`): user-authored `expectations` / `preferences`
  plus an append-only `learned` section; zod-validated, created 0600, redacted from logs/audit.
  Modules `packages/core/src/profile/{schema,store,learner,index}.ts`.
- **Session reflection → durable learning**: appends learned facts to the profile regardless of the
  Proactive toggle (`packages/core/src/reflection/reflector.ts`).
- **Proactive toggle + background daemon** (`packages/core/src/proactive/{daemon,skills,service}.ts`):
  when ON, a scheduled daemon spawns subagents for six independently-toggleable, gracefully-degrading
  skills (team news, calendar, movies, product offers, mail, interest news); OFF = learning continues,
  no proactive actions.
- **Claude-Duet-style companion side panel** (`packages/server/public/js/duet.js`) with keep / dismiss /
  send-to-chat. CLI `mercury user-profile show|reflect`, `mercury proactive daemon`; slash `/profile`,
  `/reflect`. Bilingual EN/DE. New tests `tests/{profile,profile-learning,proactive-daemon}.test.ts`.
  Build + eslint clean; full suite 1 expected failure (SC-24); live `/health` reports `5.0.0`.

**Overall:** all 8 packages compile. From a clean build, `npm install && npm run build && npm test`
passes (**71 files, 1255 passed / 2 skipped**, offline — up from 549 at v1.8.0 as the v1.9.0 through v3.0.1
subsystems landed with their own offline suites). The v1.4.0 subsystems — multi-agent teams/orchestration
and the governed long-term memory & knowledge/RAG layer — are covered by the offline suite
(`tests/teams.test.ts`, `tests/memory.test.ts`). `npx eslint .` exits 0. The CLI, HTTP server and web UI
run end-to-end with the offline mock LLM and mock decision provider. **The core agent loop has now
also been exercised against real LLMs** — see §0. The Jev API and chat platforms remain offline/mock-only.
(Note: one test, `security-gaps-residual.test.ts` SC-24, fails **only on the live deployment host**
because that host carries an untracked `deploy/<host>.conf` nginx vhost; the repository ships no such
file, so CI is green — the latest CI run passes build & test on node 22 and node 24 plus the
docker image build.)

## 0. New in v2.3.0 — real download links (offer_download) (offline-tested)

- **What it is.** A new builtin file tool, `offer_download` (toolset `files`, risk `safe`), lets the agent
  hand back a file it actually produced as a **real, clickable download link** instead of fabricating a
  dead `sandbox:/` path. It registers the file with the `AttachmentStore` and returns an attachment served
  by `GET /api/attachments/:id`; a whole directory is zipped into a single `.zip` (via the host `zip`,
  recursive, the directory basename as the top-level folder) and offered as one download. MIME type is
  derived from the extension (e.g. `.zip` → `application/zip`).
- **Anti-fabrication prompt guidance.** `packages/core/src/agent/prompt.ts` now steers the model away from
  inventing `sandbox:/`, `file://` or bare-path "download" links and toward calling `offer_download`, so a
  user is never handed a link that 404s.
- **Code.** `packages/tools/src/builtin/files.ts` (the tool) + `packages/core/src/agent/prompt.ts` (the
  guidance). The default `attachments.allowedKinds` already permits kind `other`, so no allow-list change
  was needed; `attachment_kind` / `attachment_too_large` are surfaced as tool `isError` results.
- **Tested.** 6 offline unit tests in `tests/offer-download.test.ts` (single file, directory→zip, MIME
  derivation, error mapping) with a stubbed store/host. **NOT CI-verified end-to-end:** real browser
  download of the served attachment and live-LLM link behaviour. See `docs/GAPS.md` §2h.

## 0d. New in v2.2.1 — hands-free voice mode in the web chat (offline-tested)

- **What it is.** The web Chat panel gained a ChatLLM-style voice layer: read-aloud of assistant replies
  (🔊/🔇, `localStorage` `mercury.voice.autospeak`), a hands-free microphone (browser-native
  `SpeechRecognition` first, with `MediaRecorder` → `POST /api/voice/transcribe` (Whisper) as fallback),
  and optional auto-send of a finished utterance (🗣/🖐, `localStorage` `mercury.voice.autosend`). **All
  three toggles are OFF by default.** Speech language follows the UI locale (de → `de-DE`, else `en-US`);
  the manual per-message 🔊 button is retained.
- **Code.** Pure/injectable helpers in `packages/server/public/js/voice.js` (markdown→speakable-text
  stripper, language/voice resolution, capability/fallback selection), consumed by
  `packages/server/public/js/chat.js`; styles in `packages/server/public/styles.css`; EN+DE i18n keys
  (`chat.readAloud*`, `chat.listening`, `chat.autoSend*`) at full parity. Server fallbacks: Whisper
  (`/api/voice/transcribe`) and Piper (`/api/voice/speak`).
- **Tested.** 23 offline unit tests in `tests/voice-web.test.ts` using fake browser globals (no real
  mic/speaker/DOM). **NOT CI-verified:** the DOM wiring in `chat.js`, live microphone capture and real
  `speechSynthesis` playback; browser-support varies (Firefox/older Safari lack `SpeechRecognition`). See
  `docs/GAPS.md` §2c.

## 0b. New in v2.1.0 — complete EN/DE internationalization (offline-tested)

- **Full English + German coverage.** Every `docs/help/` topic now has a German counterpart under
  `docs/help/de/` (42 each, in sync, incl. new `fallback`/`route` topics), and the shared UI/CLI message
  catalogs `locales/en.json` / `locales/de.json` are at full key parity (475 keys each). A `resolveLocale()`
  helper honours `MERCURY_LANG`/`MERCURY_LOCALE`/`config.locale` (default English), and the
  `fallback`/`route`/`hooks` command output is routed through the catalog so it localizes. Covered by
  `tests/i18n.test.ts` (resolver, help-topic parity, catalog key parity). Version bumped to 2.1.0.

## 0a. New in v2.2.0 — self-extending tools / dynamic tool synthesis (offline-tested, DISABLED by default)

- **What it is.** Mercury can DRAFT a new tool when a capability is repeatedly missed. It is a Mercury-only
  extra and HIGH-RISK, so it is **disabled by default** behind `selfExtension.enabled = false` — a hard,
  localized no-op on CLI/Web/API while off.
- **Pipeline (gated at every step).** `tool.miss` event → threshold gap detection (`missThreshold`, default
  3) → LLM authoring of a draft (impl + generated unit test + least-privilege capability manifest) →
  validation BEFORE registration (manifest deny-by-default → compile → generated unit test, out-of-process,
  never `eval`) → approval gating (PENDING until approved; `autoApprove` opt-in) → sandboxed out-of-process
  execution as a persisted polyglot tool folder (scrubbed env, no network unless declared, time/output caps)
  → provenance + audit → persistence across sessions.
- **Surfaces.** `mercury selfextend status|enable|disable|list|gaps|synthesize|approve|deny` (`--json`); Web
  UI **Self-Extend** admin panel; API `GET /api/selfextend`, `POST /api/selfextend/toggle`,
  `POST /api/selfextend/:id/approve|deny`. New `selfExtension.*` config; EN+DE help + full EN/DE i18n.
- **Code.** Pure/injectable logic in `packages/core/src/synthesis/*`; real out-of-process compile/test
  runners in `packages/tools/src/synthesis/runners.ts`; runtime wiring in `packages/runtime/src/mercury.ts`.
  Covered by `tests/synthesis.test.ts` (stubbed LLM + real local compile/test runners).
- **Honesty note.** Infrastructure implemented and offline-tested. NOT CI-verified: real production-LLM
  draft quality, and execution inside the full polyglot/Docker host sandbox (CI exercises the lighter host
  child-process compile/test path). Treat real-LLM authoring and production-sandbox execution as
  experimental. See `docs/GAPS.md` §2b for the threat model.

## 0c. New since v1.8.0 — v1.9.0 and v2.0.0 subsystems (offline-tested)

These subsystems shipped after the v1.8.0 snapshot above and are each covered by the offline vitest
suite. Like the rest of §1, "tested" means offline/deterministic coverage, not validation against real
external editors/clients:

- **v1.9.0 — Plugin lifecycle (`mercury plugins install|update|remove|list`)** — install from a local
  path or git URL with install-manifest tracking, update via git pull / re-copy, gated removal; covered
  by `tests/plugins-manage.test.ts`.
- **v1.9.0 — Agent Client Protocol server (`mercury acp serve`)** — ACP over stdio (newline-delimited
  JSON-RPC 2.0) exposing the same agent + tool surface as the MCP server to editors/IDEs; covered by
  `tests/acp.test.ts`.
- **v1.9.0 — Insights (`mercury insights`)** — usage/cost/latency rollups over the runs table; covered
  by `tests/insights.test.ts`.
- **v1.9.0 — Memory graph & journey timeline (`mercury memory-graph`, `mercury journey`)** — graph and
  chronological views over stored memory; covered by `tests/memgraph.test.ts`.
- **v2.0.0 — Shell-script lifecycle hooks (`mercury hooks list|events|add|remove|run`)** — run a
  configured shell command at real lifecycle events, routed through the existing approvals layer before
  the command is spawned; 35 offline tests in `tests/hooks.test.ts`.
- **v2.0.0 — Language Server Protocol server (`mercury lsp serve`)** — LSP over stdio (JSON-RPC 2.0 with
  Content-Length framing) exposing the same agent + tool surface to LSP-capable editors; 47 offline
  tests in `tests/lsp.test.ts`.
- **v2.0.0 — Operator conveniences (`mercury completion|logs|prompt-size|migrate|console`)** —
  shell-completion generation, read-only log views over the runs table, assembled-prompt size report,
  migration status/apply over the existing runner, and an operator REPL banner; covered by
  `tests/operator.test.ts`. **Untested live:** these are exercised offline only; the LSP/ACP servers
  have not been driven by a real editor/IDE client (see §2).

## 0a. Document/spreadsheet generation + voice, verified end-to-end (2026-11-23, v1.6.0)

The v1.6.0 generation and media tools were driven **through their real handlers** (offline, no public
server) and produced valid files, each returned as an attachment exactly as the live agent would:

- **`document_generate`** → real `e2e.docx` (valid OOXML, `word/document.xml`), `e2e.pptx`
  (`ppt/presentation.xml`), `e2e.pdf` (`%PDF`, via libreoffice), `e2e.html`, `e2e.md` — all from the
  host `pandoc`/`libreoffice`.
- **`spreadsheet_generate`** → real `e2e.xlsx` (valid OOXML, `xl/workbook.xml`) from JSON rows, via the
  host `zip`.
- **`text_to_speech`** → real `speech.wav` (RIFF/WAVE, 16-bit PCM) through a real `VoiceService` on the
  offline **piper** provider — proving text-in → audio-file-out as an attachment.
- **OOXML extraction round-trip** — the generated docx/pptx/xlsx fed back through `extractText` are
  classified as `document`, MIME-sniffed, and text-extracted correctly (xlsx numeric cells correctly
  stay out of the text layer by design).
- **`image_generate`** — implemented and registered, but hardwired to the OpenAI image API
  (needs `OPENAI_API_KEY`); **no offline provider**, so it was **not** exercised live. Verified by code
  and registration only.

## 0. Live test against real LLMs (2026-11-23)

The core agent loop was run against **real LLMs** via the Abacus **RouteLLM** endpoint
(`https://routellm.abacus.ai/v1`, the built-in OpenAI-compatible `chatllm` provider), with no mock
(`MERCURY_ENABLE_MOCK` unset). Models exercised: `chatllm/route-llm`, `chatllm/gpt-5.5` and
`chatllm/claude-sonnet-5`. These were real, billed, non-deterministic calls. What was verified
end-to-end against the live models:

- **Agent loop + tool execution** — multi-turn runs that wrote files (`write_file`) and ran them
  (`terminal`), returning correct real output (e.g. prime/square/factorial/Fibonacci scripts).
- **Self-distilling skills** — booting the runtime with services on (`startServices: true`, the path
  `mercury serve` uses), a novel successful run **auto-distilled** an approved skill
  (`auto-write-python-file-tmp`: generalized `write_file → terminal` with `{path}`/`{content}`/
  `{command}`/`{timeout_s}` params); subsequent similar runs **matched and reused** it (uses=5,
  successes=5) instead of re-distilling.
- **Routing-learning stats** — `learning_route_stats` populated per (difficulty bucket, model) from
  real outcomes: for the same `low` bucket at 100% success, gpt-5.5 cost ~20× less than
  claude-sonnet-5 (6.7k vs 43.7k tokens). This is real learned cost/success data the router can act on.
- **Experience hints** — `learn hints` returns a real hint distilled from a prior successful run.
- **Reflection, memory writes, token/cost accounting** — all recorded from the live runs.

**Note on one-shot mode.** The CLI `chat` command boots with services **off**
(`bin.ts` sets `startServices` true only for `serve` / `mcp serve`), and `mercury.ts` returns before
attaching the background `run.end` subscribers when `services === false`. So auto-distillation and
routing-learning accumulate under `mercury serve` (or an equivalent services-on process), **not** in
one-shot `mercury chat`. The subsystems themselves are functional, as proven above.

**Still NOT exercised against real services** (see §2): the Jev decision engine, real chat-platform
adapters, real STT/TTS/voice, external MCP servers, Docker/SSH terminal backends, the Playwright
browser backend, web-search/image-gen providers, the deployment scripts, and LLM Wiki
synthesis/answer/contradiction **quality** against a real model.

## 1. Fully implemented and tested

Tested here means covered by the vitest suite (`tests/`) and/or run by hand in this environment.

| Area | Evidence |
|---|---|
| Agent loop (mock LLM) | tests: plain answer + session persistence, tool call fed back, streaming deltas + run events, slash commands (/new /usage /undo /help), multi-turn continuity |
| Tools | tests: built-in catalogue registered, safe tool runs, polyglot **Python** and **JavaScript** tools run, disabling a tool |
| Memory | tests: facts remember/recall/forget per user, curated MEMORY.md / USER.md. External memory providers (v5.18.0): 112 tests against mocked HTTP, plus live runs against self-hosted Mem0, Hindsight and Supermemory servers (see §0, v5.18.0) |
| Router & budgets | tests: routes to configured model, explicit model honoured, token budget blocks a user, router tag inference (code/reasoning/writing/fast) |
| Resilience (retries) | tests: jittered exponential-backoff math with injectable RNG; a **retryable** provider error is retried on the same model and recovers (emitting `llm.retry`); a **non-retryable** error fails fast without retrying. Fault injected via the mock provider's scripted-response queue |
| Reliability & efficiency patterns | tests (`tests/reliability.test.ts`, 36, offline + deterministic via injectable clocks/RNG): **CircuitBreaker** state machine (opens at threshold, fast-rejects with `CircuitOpenError` while open, OPEN→HALF_OPEN after cooldown, HALF_OPEN→CLOSED after successes, re-opens on a half-open failure, rolling-window pruning, non-failure predicate ignored, `onStateChange` events, `reset()`, `resetTimeoutMs` alias, `CircuitOpenError` name/`retryAfterMs`/code/503 metadata, `halfOpenMaxConcurrent` trial saturation); **Saga** success + reverse-order compensation, per-step result passed to compensate, compensation errors collected without masking the original, `onEvent` lifecycle phases, named-saga error message; **TtlCache** TTL expiry, per-entry override, LRU eviction, `wrap` memoizer, `delete`/`clear`, lazy expiry purge via `size`; **SingleFlight** concurrent-call dedup + key release **and shared-rejection error propagation**; **retry** wrapper (reuses `backoffDelay`, aborts on an aborted signal). Wired into `LLMService` as one breaker per model (only `ProviderError.retryable` trips it); declarative `llm.circuitBreaker.*` config keys (default on). See [docs/RELIABILITY.md](docs/RELIABILITY.md) |
| LLM Wiki (ingestion-time synthesis) | tests (`tests/wiki.test.ts`, 19, offline + deterministic via a test-local fake LLM): `init` seeds the layout; `ingest` stores the source read-only, writes a page, updates index + log, records `synthesized`, **re-ingest updates the page and accumulates its sources**, **file-path ingest** (not just literal text) with a read-only copy, **unique raw-name de-duplication**, missing-file rejection; `query` answers and cites raw sources, returns a "no pages" answer on an empty wiki, rejects an empty question, and **coalesces identical concurrent queries into one `answer()` call**; `status` reports uninitialized→page/source counts; every **deterministic** lint check (orphan, broken-link, stub, stale) and **delta** mode run with **no LLM**; the contradiction check runs with an injected fake LLM and is verified skipped under `no_llm`. Runtime wires the real `LLMService` (inherits circuit-breaker + retry); no mock in any runtime path. CLI `mercury wiki init\|status\|ingest\|query\|lint [--delta] [--no-llm]`; tools `wiki_ingest` / `wiki_query` / `wiki_lint`. See [docs/WIKI.md](docs/WIKI.md). **Untested:** synthesis/answer/contradiction quality against a real LLM API (see §2) |
| Add-Ins & permission profiles | tests (`tests/addins.test.ts` 13 + `tests/permissions.test.ts` 16, offline + deterministic, temp dirs): the **add-in loader** (valid manifest contributes personalities + polyglot tool dirs + permission profiles; `enabled:false` contributes nothing; malformed manifest skipped with a warning and never throws; **path-traversal guard** rejects `../` personality/tool paths; missing personality file + tool dir without `tool.json` warned; non-directory entries ignored; aggregated permission profiles; duplicate-name guard; legacy coexistence); the **permission-profile loader** (single-policy and name→policy files; invalid skipped); the **scaffold** (writes a loadable add-in; rejects bad names / overwrite); the **`effectivePolicy` merge** (profile restricts a user-allowed tool; cannot escalate a user-denied tool; `maxToolRisk` min; deny-list union; allow-list intersection incl. **glob patterns**) end-to-end through `PolicyEngine` for **`tool.use`, `model.use` and `workflow.run`**, plus **API-token scope** enforcement and admin bypass. CLI `mercury addin list\|scaffold` and `mercury perms list\|show` smoke-run by hand. Runtime discovers add-ins + profiles at start (pure FS+parse, no mocks). See [docs/ADDINS.md](docs/ADDINS.md), [docs/PERMISSIONS.md](docs/PERMISSIONS.md). **Untested:** execution of a scaffolded polyglot tool depends on the interpreter being installed |
| Cost/token accounting | tests: `costOf` math (per-1M-token input/output rates; 0 when no model profile); per-run token/cost totals aggregated from `llm.response` events |
| Self-eval harness | tests: pure `scoreTask` scoring (pass/partial/notContains/regex/error), tag-filtered `selectEvals`, and an **end-to-end run of the built-in suite (5/5 tasks pass)** through the real agent loop on the mock LLM. CLI: `mercury eval [--tag <t>] [--json]` run by hand → 5/5 passed |
| Scheduler | tests: natural-language + cron parsing; create/pause/resume/run/delete. Edit/update supported via `scheduler.update()`, `PATCH /api/schedules/:id`, CLI `schedule edit` and the web Scheduler panel's inline editor (change when/name/task/delivery/retries; CLI edit path not yet covered by an automated test) |
| Workflows & skills | tests: bundled specs/templates load, pipeline workflow with subagents, debate workflow, list/create skills |
| Auth & RBAC | tests: first user admin, JWT login, bad password rejected, role policies, scoped API tokens + revocation |
| Audit log (auth/authz events) | tests (`tests/audit.test.ts`, 20): successful login (`auth.login`) and each failure branch (`auth.login_failed` with reason `unknown_user` / `bad_password` / `account_disabled`, attempted password never stored), token issue/revoke (`token.issue` / `token.revoke`, no double-log on repeat revoke), pairing approve/reject (`pairing.approve` / `pairing.reject`), filtered+paginated `AuditLog.query` (exact + dotted-prefix action match, actor filter, `since` window, `total`, limit clamping), and tamper-evident chain `verify()`; user lifecycle (`user.register` / `user.update` / `user.delete`) audited at the service layer so CLI admin ops are captured too, each with the operating principal. Server test: `GET /api/audit` is admin-only (403 for a plain user) and honours `?action=` filters |
| Guardrails / prompt injection | tests: heuristic detection vs benign text, untrusted input blocked (authenticated user only warned), spotlight markers, secret redaction + canary leak detection, dangerous shell commands, path jail, webhook HMAC |
| Jev decision provider | tests with **mocked HTTP**: request/answer parsing, retry on transient errors, fail fast on 4xx, fallback chain to next provider |
| MCP | tests: in-memory client↔server roundtrip (list + call `mercury_calculator`), HTTP `/mcp` initialize only with `mcp` scope |
| Gateway | tests: webhook signature rejection, pairing code for unknown user → admin approval → identity linked → conversation continues; Telegram adapter (MockTransport) polls, transcribes a voice memo (mock STT), replies; Slack bad signature rejected |
| HTTP server | tests: health + UI, first user admin/second user, auth + admin-only routes, chat JSON + SSE, attachment upload, management lists, `/metrics` |
| CLI (manual) | `mercury chat "hello"` → `Echo: hello` (exit 0); `chat 'call:calculator {"expression":"6*7"}'` → 42; `help`, `doctor`, `skills list`, `workflow list`, `tools list`, `plugins` |
| Plugins (manual) | the hello plugin from docs/EXTENDING.md loaded from `$MERCURY_HOME/plugins` and its tool was called through `mercury chat` |
| Web UI (manual, browser) | register/login, streaming chat with markdown + usage + feedback + conversation switcher + per-message actions, grouped sidebar navigation with lazy-loaded panels rendering without errors, accessible focus-trapped modals (no native prompt/confirm), German locale, dark theme; served through the preview URL (HTTP 200) |
| Server (manual) | started on port 3000; `/health`, SSE chat with tool call through the public preview URL, `/metrics` |

## 2. Implemented but untested against real external services

These areas have code that compiles. In most cases it also has mock-based tests. Except where §0 notes it was exercised live, none of it has run against the real service:

- **LLM providers:** the **OpenAI-compatible** provider **has** been exercised against a real API — the Abacus RouteLLM endpoint via the built-in `chatllm` provider, including real tool-calling (see §0). Streaming against a real API, and the **Anthropic**, **Ollama**, **LM Studio** and direct **OpenAI/OpenRouter** providers, remain unexercised live.
- **LLM Wiki against a real model:** page synthesis, grounded answering and contradiction detection call the real `LLMService`, but their output quality has only been exercised with a test-local fake LLM. The model-output JSON parsing is defensive; real-model page/answer quality is unmeasured here.
- **Jev decisions:** *(superseded in v5.12.0)*: the real OpenRouter API (`typesafe/jev-1.13`) is now exercised live on the deployment. See §0 for the `decisions check` evidence.
- **Gateway adapters:** *(updated in v5.13.0)* webhook, email, IRC and Matrix are verified live against local real servers (see §0). Telegram is verified live since v5.15.1, and Discord's endpoint check since v5.15.1. Not live-tested against the real platforms: Slack, WhatsApp, Signal, Mattermost, Teams, Facebook, X, LinkedIn, SMS/Twilio, Home Assistant, RSS.
- **Voice:** *(updated in v5.13.0)* Piper TTS and Whisper STT are verified live (see §0). OpenAI, edge-tts and command providers remain unexercised live; the browser mic was not recorded with real audio. *(updated in v5.21.0)* Mercury's own voice speaks and listens in a real browser (see the top).
- **MCP client:** connections to external MCP servers (stdio/HTTP/SSE) and sampling.
- **Terminal backends:** SSH. *(updated in v5.14.0)* The Docker terminal and `execute_code` backends now run against a real Docker daemon in `tests/isolation.test.ts` and on the live deployment (see §0). **Browser backend:** Playwright (fetch backend only).
- **Web search providers:** DuckDuckGo, SearXNG, Brave. Image generation providers.
- **Go polyglot tool** (`tools/hash_go`): no Go toolchain is installed here.
- **Deployment:**
  - `Dockerfile` / `docker-compose.yml`: *(updated in v5.14.0)* the image is built and smoke-tested (`--version`) by the CI job *docker image builds*; `docker compose up` itself has not been run.
  - `deploy/mercury.service`, `install.sh` and `.github/workflows/ci.yml` have not been run.
- **`mercury update`**, `skills install <git-url>` and `import-agent` from a real Hermes install.
- **External memory providers, cloud variants:** Mem0 Platform, Hindsight Cloud and Supermemory cloud. The self-hosted servers of all three were exercised live (see §0, v5.18.0).

## 3. Limitations

- **Mock model:** the mock LLM echoes text and only calls tools on explicit `call:<tool> {json}` syntax. Real agent quality depends on the configured model.
- **Prompt injection:** the guardrails are heuristics plus a classifier. They reduce prompt-injection risk but cannot eliminate it.
- **Audit log coverage:** registration, user updates, config changes, logins (success + failure),
  token issuance/revocation and gateway pairing approvals/rejections are now audited. Mercury has no
  token-*edit* operation, so "token changes" covers issue and revoke only (not an in-place mutation).
- **Server scale:** single process; no cross-host horizontal scaling (that would need an external shared store such as Postgres/Redis). Persistence uses `node:sqlite`, which Node 22 still marks experimental. The rate limiter is now backed by that SQLite database (`rate_limits` table), so its counters survive restarts and are shared across all requests in the process — but, like the rest of the store, it is single-process-shared, not cross-host.
- **External memory providers:** with supermemory-server v0.0.9 and an OpenAI-compatible base URL, forget by text fails on the server (HTTP 500), so extracted Supermemory memories stay; forget by id works. Provider forget failures are logged as warnings but not counted in the status `errors`, and `forget` reports `removed` for local facts only. See §0, v5.18.0.
- **Feature parity:** Hermes parity covers features, not behaviour. Many features have only smoke-level test depth.
- **Locales:** the UI ships English and German, and the help docs now ship English and German too — the German help docs are served when the effective locale is `de` (via `config.locale`), with the English docs as fallback for any topic without a translation.
- **Lint:** `npx eslint .` exits 0 with the rules hardened — `@typescript-eslint/no-explicit-any` is `error` and `no-unused-expressions` allows no short-circuit or ternary statements. The only `any` left is a single, commented `eslint-disable` on the existential `AnyTool` container type (heterogeneous tool registry), which TypeScript cannot express without `any`.
