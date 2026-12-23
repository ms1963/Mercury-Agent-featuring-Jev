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

You need no terminal and no restart, and Telegram needs no public address. Setting it up takes an admin.

1. In Telegram, open a chat with **@BotFather**, send `/newbot`, answer its two questions, and copy the token.
2. In Mercury, open **Integrations**. In the **Telegram** card, paste the token and press **Save and switch on**.
   **Test connection** checks the token first, if you like: green works, yellow works but needs attention, red does
   not work, with the reason next to it.
3. Write any message to your bot. It answers with a **pairing code**, and the same code appears in the card within
   a few seconds. Press **Link to me**. From then on the bot answers you.

The card also switches the bot off and on, takes a new token, and removes the bot from Mercury. The token is stored in
`~/.mercury/config.yaml`, readable only by you, and is never shown again.

If the card says **not connected**, it gives the reason:

- *Another program is using the same bot.* One bot belongs to one Mercury only; two of them take messages away from
  each other. Stop the other one, or create a second bot.
- *The bot sends its messages to another program (webhook).* When you save, Mercury asks whether it may remove that.
- *Telegram did not accept the token.* Copy it again from @BotFather.

In group chats the bot answers only when it is mentioned.

### The same in a terminal

Add `TELEGRAM_BOT_TOKEN=<your token>` to `~/.mercury/.env`, run these three commands, and restart Mercury:

```sh
mercury config set gateway.enabled true
mercury config set gateway.adapters.telegram.type telegram
mercury config set gateway.adapters.telegram.enabled true
```

`mercury gateway status` must list `telegram`. Approve the pairing code with `mercury gateway pair CODE`.

## Voice memos and triage

Voice memos are transcribed automatically. Messages the Jev triage is unsure about land in
the human review queue.

Since v5.16.0 a reply whose run used tools ends with a short receipt line
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, plus an undo hint when files changed).
`/receipt <id>` shows the full receipt and `/undo <id> [force]` reverts the run's workspace file
changes. `/approve <id>` and `/deny <id>` resolve pending tool approvals. See `/help autonomy`.
