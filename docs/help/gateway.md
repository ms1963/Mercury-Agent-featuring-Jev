# Messaging gateway

The gateway connects Mercury to chat platforms: Telegram, Discord, Slack, WhatsApp (Cloud API),
Signal (signal-cli REST), Matrix, Mattermost, Email (IMAP/SMTP), SMS (Twilio), Microsoft Teams,
IRC, Home Assistant, RSS feeds, generic webhooks, web chat and the CLI.

1. Configure an adapter in `~/.mercury/config.yaml` under `gateway.adapters` (tokens via env vars).
2. Run `mercury serve` (or `mercury gateway start`).
3. Unknown chat users receive a **pairing code**. Link it with `mercury gateway pair CODE`
   or the Integrations panel; the chat identity is then mapped to your Mercury user and
   conversations continue across platforms.

Voice memos are transcribed automatically. Messages the Jev triage is unsure about land in
the human review queue.

Since v5.16.0 a reply whose run used tools ends with a short receipt line
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, plus an undo hint when files changed).
`/receipt <id>` shows the full receipt and `/undo <id> [force]` reverts the run's workspace file
changes. `/approve <id>` and `/deny <id>` resolve pending tool approvals. See `/help autonomy`.
