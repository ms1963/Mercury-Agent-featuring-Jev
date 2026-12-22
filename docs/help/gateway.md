# Messaging gateway

The gateway connects Mercury to chat platforms: Telegram, Discord, Slack, WhatsApp (Cloud API),
Signal (signal-cli REST), Matrix, Mattermost, Email (IMAP/SMTP), SMS (Twilio), Microsoft Teams,
IRC, Home Assistant, RSS feeds, generic webhooks, web chat and the CLI.

1. Configure an adapter in `~/.mercury/config.yaml` under `gateway.adapters` (tokens via env vars).
2. Run `mercury serve` (or `mercury gateway start`).
3. Unknown chat users receive a **pairing code**. Link it with `mercury gateway pair CODE`
   or the Integrations panel; the chat identity is then mapped to your Mercury user and
   conversations continue across platforms.

## Telegram, step by step

The Integrations panel shows Telegram, and can switch it on and off, only after it has been configured. The
setup itself is done in a terminal on the computer that runs Mercury. Telegram needs no public address.

1. In Telegram, open a chat with **@BotFather**, send `/newbot`, choose a name, and copy the token.
2. Add this line to `~/.mercury/.env`: `TELEGRAM_BOT_TOKEN=<your token>`
3. Run these three commands:

```sh
mercury config set gateway.enabled true
mercury config set gateway.adapters.telegram.type telegram
mercury config set gateway.adapters.telegram.enabled true
```

4. Restart Mercury (`mercury serve`). `mercury gateway status` must list `telegram`.
5. Send your bot a message. It answers with a **pairing code**. Approve it in the Integrations panel, or with
   `mercury gateway pair CODE`.

In group chats the bot answers only when it is mentioned. Use one bot token for one Mercury only: two
installations with the same token take messages away from each other.

## Voice memos and triage

Voice memos are transcribed automatically. Messages the Jev triage is unsure about land in
the human review queue.

Since v5.16.0 a reply whose run used tools ends with a short receipt line
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, plus an undo hint when files changed).
`/receipt <id>` shows the full receipt and `/undo <id> [force]` reverts the run's workspace file
changes. `/approve <id>` and `/deny <id>` resolve pending tool approvals. See `/help autonomy`.
