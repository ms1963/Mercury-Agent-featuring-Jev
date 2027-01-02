# Data and events

<!-- Written by scripts/gen-reference.mjs from packages/core/src/db/migrations.ts, the source and scripts/docs/tables.txt and events.txt. Change it there, not here. -->

What Mercury stores and what it reports while it works. Where the files are, how to back them up and how long they are kept is in the [administration guide](../ADMIN_GUIDE.md#data-backup-and-restore).

## Contents

[Database](#database) · [Events](#events)

## Database

One SQLite file, `mercury.db` in the data folder, in WAL mode (so `mercury.db-wal` and `mercury.db-shm` belong to it while Mercury runs). It is at version 22, which `PRAGMA user_version` shows. Mercury brings an older file up to date when it starts; there is no way back to an older version except a backup. Times are UTC in ISO 8601, columns with structures hold JSON as text.

Read it as you like. Change it only with the commands or the HTTP API: they also keep the full-text index, the audit log and the files in step.

| Table | What it holds | Columns |
|---|---|---|
| `users` | Accounts. `password_hash` is made with scrypt, `policy` holds the limits of the user as JSON, `token_version` makes earlier sign-ins invalid when it rises. | `id`, `username`, `password_hash`, `role`, `display_name`, `locale`, `disabled`, `policy`, `created_at`, `token_version` |
| `api_tokens` | API tokens. Only a hash of each token is stored. | `id`, `user_id`, `name`, `token_hash`, `scopes`, `created_at`, `expires_at`, `last_used_at`, `revoked` |
| `identities` | Which chat account belongs to which user. | `platform`, `external_id`, `user_id`, `display_name`, `created_at` |
| `pairing_codes` | Codes that strangers got on a chat platform, open and answered. | `code`, `platform`, `external_id`, `chat_id`, `display_name`, `status`, `user_id`, `created_at`, `expires_at` |
| `sessions` | Conversations. `meta` holds project folder, mode and other choices as JSON. | `id`, `user_id`, `title`, `platform`, `model`, `pattern`, `personality`, `meta`, `created_at`, `updated_at` |
| `messages` | Messages of the conversations in their order. `untrusted` marks text from outside. | `id`, `session_id`, `user_id`, `seq`, `role`, `content`, `tool_calls`, `tool_call_id`, `name`, `attachments`, `untrusted`, `run_id`, `created_at` |
| `messages_fts` | Full-text index of `messages`. | `content`, `message_id`, `session_id`, `user_id` |
| `facts` | Remembered facts, with vector and namespace. | `id`, `user_id`, `scope`, `kind`, `content`, `tags`, `importance`, `embedding`, `source`, `created_at`, `updated_at`, `namespace` |
| `facts_fts` | Full-text index of `facts`. | `content`, `fact_id`, `user_id` |
| `user_profile` | Preferences Mercury observed. | `user_id`, `traits`, `observations`, `updated_at` |
| `blackboard` | Notes that the agents of one run share. | `id`, `run_id`, `key`, `value`, `author`, `created_at` |
| `usage` | Tokens and cost of each model call. | `id`, `user_id`, `model`, `input_tokens`, `output_tokens`, `cost`, `kind`, `run_id`, `ts` |
| `budgets` | Budget rules made with `mercury budget` or in the web interface. Rules in the configuration are not in here. | `id`, `user_id`, `model`, `period`, `max_tokens`, `max_cost`, `created_at` |
| `skill_stats` | How often each skill was used and with what success. | `name`, `uses`, `successes`, `failures`, `last_used`, `created_by` |
| `reflections` | What Mercury noted when it looked back at a run. | `id`, `run_id`, `user_id`, `session_id`, `score`, `verdict`, `lessons`, `skill`, `data`, `created_at` |
| `decisions` | Decisions of the policy; `outcome` says afterwards whether they were right. | `id`, `run_id`, `purpose`, `provider`, `model`, `question`, `answer`, `confidence`, `outcome`, `latency_ms`, `created_at` |
| `runs` | Runs of agents, with parent run for subagents. `notes` holds what stands under the answer. | `id`, `user_id`, `session_id`, `parent_run_id`, `kind`, `status`, `input`, `output`, `model`, `pattern`, `workflow`, `depth`, `started_at`, `ended_at`, `notes` |
| `events` | Everything that happened in the runs (see Events below). | `id`, `run_id`, `session_id`, `user_id`, `type`, `ts`, `span_id`, `parent_span_id`, `data` |
| `schedules` | Schedules. | `id`, `user_id`, `name`, `kind`, `spec`, `nl`, `task`, `delivery`, `status`, `next_run`, `last_run`, `max_retries`, `budget`, `run_count`, `created_at`, `timezone` |
| `schedule_runs` | Runs of the schedules. | `id`, `schedule_id`, `started_at`, `ended_at`, `status`, `attempt`, `output`, `error` |
| `attachments` | Uploaded and offered files. The files themselves are in the folder `attachments`. | `id`, `user_id`, `name`, `mime`, `size`, `kind`, `path`, `sha256`, `meta`, `created_at` |
| `audit` | Audit log. Each row holds the hash of the row before; triggers forbid changes and deletion. | `seq`, `ts`, `actor`, `action`, `target`, `details`, `prev_hash`, `hash` |
| `review_queue` | Messages from chat platforms that wait for a person. | `id`, `user_id`, `source`, `item`, `decision`, `status`, `created_at` |
| `kv` | Single values, for example which conversation a chat uses, own model for code, state of adapters. | `key`, `value` |
| `rate_limits` | Counters of the rate limit. | `bucket`, `window_start`, `count` |
| `verifications` | Results of checks. | `id`, `task_id`, `run_id`, `user_id`, `goal`, `passed`, `confidence`, `threshold`, `escalated`, `checks`, `summary`, `created_at` |
| `escalations` | Cases handed to a person. | `id`, `verification_id`, `task_id`, `run_id`, `user_id`, `reason`, `confidence`, `status`, `created_at`, `resolved_at` |
| `recordings` | Recorded runs for playing again. | `id`, `name`, `run_id`, `user_id`, `input`, `tool_calls`, `output`, `model`, `created_at` |
| `proactive_events` | Events and suggestions of the proactive work. | `id`, `source`, `kind`, `user_id`, `title`, `body`, `data`, `priority`, `decision`, `status`, `rule`, `created_at`, `handled_at` |
| `learning_route_stats` | Success and cost per kind of task and model. | `bucket`, `model`, `lane`, `runs`, `successes`, `cost_sum`, `tokens_sum`, `updated_at` |
| `learning_playbooks` | Which remedy helped against which error. | `id`, `signature`, `error_sample`, `task_sample`, `remediation`, `occurrences`, `successes`, `created_at`, `updated_at`, `user_id` |
| `distilled_skills` | Skills made from runs, with versions and state. | `id`, `name`, `trigger`, `params`, `steps`, `version`, `status`, `source_runs`, `uses`, `successes`, `failures`, `cost_sum`, `tokens_sum`, `last_used`, `created_at`, `updated_at`, `details` |
| `run_traces` | What replay needs, with the origin of forks. | `run_id`, `session_id`, `user_id`, `input`, `seed`, `steps`, `parent_run_id`, `from_step`, `edits`, `deltas`, `created_at`, `updated_at` |
| `eval_suites` | Test suites. | `id`, `name`, `agent`, `description`, `created_at`, `updated_at` |
| `eval_cases` | Their cases. | `id`, `suite_id`, `name`, `input`, `expected`, `source_run_id`, `tags`, `created_at`, `updated_at` |
| `eval_scores` | Their results. | `id`, `suite_id`, `agent`, `pass_rate`, `cost_per_task`, `intervention_rate`, `similarity`, `score`, `cases`, `label`, `created_at` |
| `tune_history` | Changes made by automatic tuning, with the state before. | `id`, `suite_id`, `agent`, `kind`, `summary`, `patch`, `previous`, `baseline_score`, `candidate_score`, `status`, `reverted`, `version`, `created_at`, `updated_at` |
| `installed_bundles` | Installed bundles; `pending_contents` holds the parts that wait for approval. | `id`, `name`, `version`, `digest`, `sections`, `applied`, `pending`, `status`, `source`, `created_at`, `updated_at`, `pending_contents` |
| `memory_audit` | Accesses to the memory while `memory.governance.mode` is on. | `id`, `user_id`, `actor`, `action`, `namespace`, `decision`, `reason`, `target`, `redactions`, `details`, `created_at` |
| `knowledge` | Documents of the knowledge base in pieces, with vector and origin. | `id`, `user_id`, `namespace`, `source_id`, `title`, `uri`, `chunk_ref`, `chunk_index`, `content`, `embedding`, `tags`, `created_at`, `updated_at` |
| `knowledge_fts` | Full-text index of `knowledge`. | `content`, `chunk_id`, `user_id`, `namespace` |
| `teams` | Teams. | `id`, `name`, `description`, `strategy`, `members`, `options`, `created_at`, `updated_at` |
| `team_runs` | Runs of teams. | `id`, `team_id`, `team_name`, `task`, `strategy`, `status`, `output`, `members`, `succeeded`, `failed`, `cost`, `trace`, `error`, `started_at`, `ended_at`, `user_id` |
| `receipts` | Receipts of runs, signed, with their place in the audit log. | `id`, `run_id`, `session_id`, `user_id`, `task_type`, `status`, `started_at`, `ended_at`, `actions`, `approvals`, `cost`, `body`, `hash`, `hmac`, `audit_seq`, `audit_hash`, `undone_at`, `undo_result`, `created_at` |
| `autonomy_track` | Track record and level of each tool. | `tool`, `level`, `clean_count`, `failures`, `incidents`, `last_incident_at`, `last_incident_reason`, `updated_at` |
| `memory_provider_links` | Which fact has which id at an external memory service, so that deleting reaches it. | `fact_id`, `provider`, `external_id`, `user_id`, `created_at` |
| `capability_gaps` | Tools that were missing. | `id`, `key`, `title`, `spec`, `kind`, `status`, `count`, `requested`, `admin_evidence`, `tainted`, `needs`, `evidence`, `advice`, `attempts`, `tool_name`, `tool_id`, `last_error`, `user_id`, `created_at`, `updated_at` |
| `capability_gap_runs` | In which runs they were missing. | `gap_id`, `run_id`, `created_at` |
| `learning_state` | How far the search through earlier runs got. | `key`, `value`, `updated_at` |
| `learning_tool_errors` | Frequent errors of tools and what helped. | `tool`, `signature`, `sample`, `occurrences`, `recovered`, `remedies`, `updated_at` |

## Events

Every step of a run is an event `{id, type, ts, runId, sessionId, userId, spanId, parentSpanId, data}`. You see them in the panel Observability, with `mercury replay <run>`, as a stream from `GET /api/events` and, for a plugin, from `ctx.bus`. They are stored in the table `events`, except where the list says otherwise. `data` holds the fields named here; not every field is always there.

| Event | When | Fields in `data` |
|---|---|---|
| `agent.status` | Short text on what an agent is doing at the moment, for the status line. | — |
| `approval.request` | A call waits for a yes or no. | `waitMs` |
| `approval.resolved` | It was answered, or the time was over. | `id`, `approved`, `tool`, `always` |
| `ask_user` | The agent asks the person something. | `question`, `options`, `platform` |
| `autonomy.allow` | A call ran without a question because of the level of the tool. | `tool`, `level`, `state` |
| `autonomy.ask` | A call asked because of the level of the tool. | `tool`, `level`, `state` |
| `autonomy.demote` | A tool lost its level after a failure. | `tool`, `from`, `to`, `kind`, `reason` |
| `autonomy.promote` | A tool reached the next level. | `tool`, `from`, `to` |
| `bundle.approved` | Parts of a bundle were approved. | `id`, `sections` |
| `bundle.exported` | A bundle was made. | `name`, `sections` |
| `bundle.installed` | A bundle was installed. | `name`, `applied`, `pending` |
| `bundle.rejected` | A bundle was refused. | `name`, `reason` |
| `bundle.unchanged` | The same bundle was installed before; nothing changed. | `name`, `digest` |
| `chaos.injected` | An artificial fault was set off. | `tool`, `injection`, `latencyMs` |
| `context.compressed` | Older messages were summarised. | `removed`, `cleared` |
| `critic.review` | The pattern `critic` judged a draft. | `critique` |
| `debug.paused` | A run stands at a breakpoint. | `id`, `kind`, `payload` |
| `debug.resumed` | It goes on. | `id`, `action` |
| `decision` | The policy decided something. | `id`, `purpose`, `provider`, `model`, `answers`, `latencyMs` |
| `decision.fallback` | The policy could not be reached; the next one took over. | — |
| `eval.case.promoted` | A run became a test case. | `caseId`, `suiteId` |
| `eval.suite.scored` | A test suite was run. | `suiteId`, `score`, `label` |
| `eval.tune.applied` | A tuned change is in use. | `id`, `suiteId`, `kind`, `version` |
| `eval.tune.proposed` | Changes were tried. | `suiteId`, `proposals`, `accepted` |
| `eval.tune.reverted` | A tuned change was taken back. | `id`, `suiteId` |
| `finish.check` | The model wanted to finish with untested changes and was reminded. | — |
| `gap.blocked` | A missing tool cannot be written because something it needs is not allowed. | `id`, `title`, `kind`, `status`, `count`, `tool`, `reason` |
| `gap.built` | A missing tool was written and is in use. | `id`, `title`, `kind`, `status`, `count`, `tool`, `reason` |
| `gap.draft` | A missing tool was written and waits for approval. | `id`, `title`, `kind`, `status`, `count`, `tool`, `reason` |
| `gap.failed` | Writing a missing tool failed. | `id`, `title`, `kind`, `status`, `count`, `tool`, `reason` |
| `gap.found` | A missing tool was noticed. | `id`, `title`, `kind`, `status`, `count`, `tool`, `reason` |
| `gap.progress` | What Mercury is doing while it writes a missing tool. | `id`, `message` |
| `gateway.inbound` | A message came in from a chat platform. | `platform`, `chatId`, `from`, `displayName`, `subject`, `preview` |
| `gateway.outbound` | A message went out to one. | `platform`, `chatId`, `chars` |
| `grant.denied` | A sensitive action had no permission. | `capability`, `scope`, `tool` |
| `grant.issued` | A permission for a limited time was given. | `grantId`, `capability`, `scope`, `expiresAt` |
| `grant.revoked` | It was withdrawn. | `grantId`, `capability`, `taskId`, `count` |
| `grant.used` | It was used. | `grantId`, `capability`, `scope`, `uses` |
| `guardrail` | A text was checked for attacks or secrets. | `layer`, `trust`, `redactions`, `leaked`, `tool`, `injection`, `classifierScore`, `threshold`, `blocked`, `unverified`, `error` |
| `llm.circuit` | The state of the circuit breaker of a model changed. | `model`, `from`, `to` |
| `llm.circuit_open` | A model was left out because of it. | `model`, `retryAfterMs` |
| `llm.delta` | A piece of the answer. Never stored in the database. | `text` |
| `llm.error` | A model call failed. | `model`, `error`, `willFallback` |
| `llm.params_ignored` | The model does not know a parameter; it was left out. | `model`, `param` |
| `llm.request` | A model call begins. | `model`, `messages`, `tools`, `onDemand`, `textMode` |
| `llm.response` | It is finished. | `model`, `inputTokens`, `outputTokens`, `cachedTokens`, `cost`, `durationMs`, `toolCalls`, `content`, `cutOff`, `maxTokens` |
| `llm.retry` | It is repeated. | `model`, `attempt`, `maxRetries`, `delayMs`, `error` |
| `llm.route` | A model was chosen. | `model`, `reason`, `criteria` |
| `memory.provider.error` | The external memory service failed. | `provider`, `op`, `message` |
| `memory.recall` | Something was looked up in memory. | `query`, `hits` |
| `memory.write` | Something was remembered. | `id`, `kind`, `namespace`, `content`, `source`, `chunks`, `target` |
| `pattern` | The way of working was chosen. | `pattern` |
| `plan` | The pattern `plan-execute` made a plan. | `steps` |
| `plan.step` | It finished a step of it. | `index`, `step`, `result` |
| `policy.approval` | A policy demands approval. | `tool`, `rule`, `reason`, `state` |
| `policy.denied` | A policy forbade a call. | `tool`, `rule`, `reason` |
| `proactive.ack` | Someone answered a suggestion. | `id`, `status` |
| `proactive.daemon` | The background work ran. | `ran`, `skipped`, `errors`, `repeats` |
| `proactive.digest` | The digest was sent. | `count`, `sources` |
| `proactive.event` | An event arrived and was judged. | `id`, `source`, `kind`, `priority`, `decision`, `rule` |
| `receipt.issued` | The receipt of a run is ready. | `receiptId`, `hash`, `actions` |
| `recording.created` | A run was recorded. | `id`, `toolCalls` |
| `reflection` | Mercury looked back at a run. | — |
| `reflexion.attempt` | The pattern `reflexion` rated an attempt. | `attempt`, `score` |
| `reflexion.retry` | It decided whether to try again. | `attempt`, `retry`, `probability` |
| `run.end` | A run ended. | `status`, `output`, `usage`, `toolCalls`, `pattern`, `error` |
| `run.start` | A run began. | `input`, `platform`, `depth`, `parentRunId` |
| `run.undo` | A run was undone. | `receiptId`, `status`, `restored`, `conflicts`, `files` |
| `schedule.run` | A schedule ran. | `scheduleId`, `name`, `status`, `attempt`, `error` |
| `self_consistency` | The pattern `self-consistency` compared several answers. | `samples`, `distinct`, `votes` |
| `skill.approved` | A distilled skill was approved. | `id`, `name`, `version` |
| `skill.created` | The agent wrote a skill. | `name` |
| `skill.deleted` | One was deleted. | `id`, `name`, `version` |
| `skill.distilled` | One was made. | `id`, `name`, `status` |
| `skill.edited` | One was changed. | `id`, `name`, `version` |
| `skill.retired` | One was taken out of use. | `id`, `name`, `version`, `reason` |
| `skill.updated` | The agent changed a skill. | `name` |
| `skill.versioned` | One got a new version. | `id`, `name`, `version` |
| `span.end` | A measured section ended. | `name`, `durationMs`, `status` |
| `span.start` | A measured section began. | `name`, `traceId` |
| `subagent.spawn` | A subagent was started. | `count` |
| `taint.mark` | Text from outside came into the conversation. | `source`, `suspicious`, `matches` |
| `task.budget.exceeded` | A task reached its limit. | `taskId`, `state`, `reason`, `cost` |
| `team.define` | A team was saved. | `name`, `strategy`, `members` |
| `team.run` | A team finished a run. | `team`, `status`, `cost`, `succeeded`, `failed` |
| `thought` | What the model thought before it acted. | `text` |
| `tool.call` | A tool is called. | `id`, `name`, `args`, `risk` |
| `tool.deleted` | A tool was deleted. | `kind`, `id`, `name`, `tools` |
| `tool.denied` | A call was refused. | `id`, `name`, `ok`, `error`, `durationMs` |
| `tool.gate.cache` | The answer of the policy to an equal call was used again. | `tool`, `hit` |
| `tool.green.override` | A call ran because the light of the tool is green, although another rule would have asked. | `tool`, `reasons` |
| `tool.miss` | The model called a tool that does not exist. | `id`, `name` |
| `tool.result` | A tool returned. | `id`, `name`, `ok`, `error`, `durationMs`, `untrusted`, `preview` |
| `tool.runaway` | A tool did not end after its time limit. | `id`, `name`, `running` |
| `tools.found` | The model looked for a tool that is loaded on demand. | `id`, `query`, `names` |
| `tot.branches` | The pattern `tot` rated several ways to go. | `branches` |
| `verification.escalated` | A result was handed to a person. | `id`, `taskId`, `confidence`, `reason` |
| `verification.result` | A result was checked. | `id`, `taskId`, `passed`, `confidence`, `escalated`, `checks` |
| `wiki.context` | Wiki pages were added to a message. | `total`, `pages`, `withheld`, `hint`, `durationMs`, `error` |
| `wiki.ingest` | A source was worked into the wiki. | `source`, `created`, `updated` |
| `workflow.end` | A workflow ended. | `workflow`, `status`, `steps`, `error` |
| `workflow.plan` | A workflow made a plan. | `subtasks`, `steps` |
| `workflow.replan` | It made a new plan after a failed step. | `steps` |
| `workflow.routed` | It gave the task to one of its agents. | `agent`, `confidence` |
| `workflow.start` | A workflow began. | `workflow`, `type`, `agents` |
| `workflow.step` | An agent of a workflow begins its part. | `agent`, `task` |
