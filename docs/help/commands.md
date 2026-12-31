# Slash commands

Commands work in the CLI REPL, the web chat and every chat platform, with the exceptions noted
below for chat apps (Telegram, Discord, Slack, ...).

| Command | Effect |
|---|---|
| /new, /reset | Start a fresh session |
| /model [provider/model] | Show or switch the model for this session |
| /pattern [name] | Reasoning pattern (react, plan-execute, reflexion, …) |
| /personality [name] | Switch persona |
| /retry | Re-run the last user message |
| /undo | Remove the last exchange (web chat and CLI) |
| /stop | Abort the running agent |
| /compress | Summarise the session to save context |
| /folder [name], /folder new ..., /folder author ..., /folder none | List, choose, create or leave a project folder |
| /code [plan\|ask\|auto\|off] | Show or change what Mercury may do in the project folder without asking |
| /usage | Token and cost usage |
| /insights | Usage insights over 30 days |
| /skills | List skills |
| /rollback [n] | Restore a file checkpoint |
| /approve, /deny [id] | Resolve pending tool approvals |
| /memory, /feedback, /debug, /tools, /sessions | Inspect state |
| /help [topic] | This help |

## Receipts and undo in chat apps

In a chat app, a reply whose run used tools ends with a receipt line. Two commands work on it:

| Command | Effect |
|---|---|
| /receipt <id> | Show the receipt of a run (receipt id or run id) |
| /undo <id> [force] | Revert the workspace file changes of that run; `force` also restores files that were changed again afterwards |

In a chat app `/undo` always needs an id; a bare `/undo` only answers with its usage. You can only
see and undo your own runs; admins can see and undo all. See `/help autonomy`.
