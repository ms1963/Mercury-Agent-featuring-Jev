# Earned autonomy (receipts, levels, undo)

Mercury earns trust per tool instead of asking for it. Three parts work together:
a signed receipt for every run, an autonomy level per tool that is earned by clean calls, and undo
for the workspace files a run changed.

## Receipts

After every run that called at least one tool, Mercury issues a receipt. It lists each action
(tool, risk class, a hash of the arguments, outcome, who approved it, the policy rule that matched,
whether it can be undone, a short piece of the output and the autonomy level used), the run's
tokens and cost, and an anchor into the audit chain. The receipt is hashed, signed with the audit
key and recorded as a `receipt.issued` audit entry.

- Web UI: a receipt card appears under the answer. Expand it to see the actions, then **Verify**
  or **Undo file changes**. Past sessions show the same card.
- CLI: `mercury receipt list`, `mercury receipt <runId>`, `mercury receipt verify <runId>`.
- Chat apps (Telegram, Discord, ...): replies end with a short receipt line in the form
  `Receipt <id>: <n> actions, <n> approvals, <cost>. Reply /undo <id> to revert file changes.`
  (the undo hint appears only when the run changed files). `/receipt <id>` shows the receipt and
  `/undo <id>` reverts it. In a chat app, `/undo` always
  needs a receipt or run id; to remove the last exchange, use `/undo` in the web chat or the CLI.
- API: `GET /api/receipts`, `GET /api/runs/:id/receipt`, `GET /api/runs/:id/receipt/verify`.

Verify recomputes the hash and the signature and checks that the audit chain is intact. You only
see your own receipts; admins see all.

## Autonomy levels

| Level | Meaning |
|---|---|
| 0 | Ask before every call, green tools included |
| 1 | Normal behaviour (traffic lights, risk, approval mode). The default. |
| 2 | Ask only for dangerous (red-risk) calls |
| 3 | Run without asking, within budget |

A tool moves up one level after `autonomy.promoteAfter` clean calls in a row (default 10). A call is
clean when it succeeded, was approved if it was asked, its run stayed within budget and it was not
undone. A tool error lowers the level by one. An incident (approval rejected, policy deny hit,
budget overrun, run undone) drops it to 0. The effective level never exceeds `autonomy.maxLevel`
(default 2).

Modes (`autonomy.mode`):

- `off`: no track record. Receipts and undo still work.
- `track` (default): the track record is kept and shown, but approvals behave as level 1.
- `enforce`: the effective level decides whether Mercury asks.

At every level a policy deny still blocks, a policy approve still asks, and budgets and the hard
denials still apply.

### Levels and the traffic lights

In enforce mode the level works together with the traffic light a tool has in **Tools & MCP**:

| Traffic light | Level 0 | Level 1 | Level 2 | Level 3 |
|---|---|---|---|---|
| GREEN | asks | runs | runs | runs |
| YELLOW | asks | asks | runs, asks if dangerous | runs |
| RED | blocked | blocked | blocked | blocked |

A GREEN tool already runs without asking at level 1, so for a GREEN tool only level 0 changes
anything. Levels 1, 2 and 3 differ only for YELLOW tools. Out of the box every tool is GREEN except
the `exec` toolset and `delete_file` (RED), so enforce mode has a visible effect only for tools that
dropped to level 0 or that an admin marked YELLOW. If you want a tool to earn its way out of
prompts, mark it YELLOW and switch to enforce.

Other settings can still ask or allow at levels 2 and 3: a non-admin host-access call, an
untrusted-derived sensitive call, `tools.approvals.mode: deny` and an admin approval rule
`deny`, `ask` or `gate` keep their normal effect. `tools.codeExecution.approval: allow` lets
code-running tools run at every level above 0; `ask` does not keep its prompt at levels 2 and 3
(the same as for a GREEN tool), so pin a code-running tool to level 1 if it must always ask.

### Trying enforce mode

1. `mercury autonomy mode enforce` (admin).
2. `mercury autonomy pin <tool> 0` and ask Mercury to use the tool: it asks first, even if the
   tool is GREEN.
3. `mercury autonomy pin <tool> 2` and repeat: a GREEN or YELLOW tool now runs without asking
   (a dangerous call still asks).
4. Every run's receipt shows the level that was applied and whether Mercury asked.
5. Back to normal: `mercury autonomy reset <tool>` and `mercury autonomy mode track`.

The CLI commands `mode` and `pin` write `config.yaml`; a running `mercury serve` picks them up
after a restart. **Settings -> Autonomy** in the web UI and the API change them immediately.

The same checks (level 0 asks, level 2 runs without asking, a YELLOW tool asks at level 1, the
receipt shows the level) were run on a live deployment with a real model on 2026-12-18; the
results are recorded in `docs/CHANGELOG_DETAILS.md`.

- Web UI: **Settings -> Autonomy** shows the mode and every tool with its level. Admins can switch
  the mode, pin a tool to a level and reset a tool.
- CLI: `mercury autonomy list`, `mercury autonomy mode enforce`, `mercury autonomy pin <tool> <level>`,
  `mercury autonomy reset <tool>`.
- API: `GET /api/autonomy`, `PUT /api/autonomy/mode`, `PUT /api/autonomy/tools/:tool` (admin).

## Undo

Before a file tool (`write_file`, `edit_file`, `delete_file`, `move_file`, `multi_edit`,
`notebook_edit`, `document_write`, `apply_patch`) changes a file in the run's workspace, Mercury keeps the old
content under `<dataDir>/undo/<runId>/`. Undo puts the old content back, newest change first.

- If a file was changed again after the run, it is reported as a conflict and left alone.
  Use force (`mercury undo <runId> --force`, **Overwrite anyway** in the web UI, `/undo <id> force`)
  to restore it anyway.
- Shell commands, web requests, messages, memory, schedules, skills and MCP tools cannot be undone;
  the receipt marks them as not reversible.
- Old content is kept for `autonomy.undoRetentionDays` days (default 14).
- An undone run counts as an incident for the tools it used.

CLI: `mercury undo <runId> [--force]`. API: `POST /api/runs/:id/undo`.
