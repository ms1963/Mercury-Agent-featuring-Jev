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

## Discord, step by step

Discord sends each question to your server, so Mercury needs a public https address. You need the administrator's
terminal of that server.

1. Open https://discord.com/developers/applications and press **New Application**. Copy the **Public Key** from
   **General Information**, and the token from **Bot** (press **Reset Token**).
2. Add both to `~/.mercury/.env`, run the commands, and restart Mercury:

   ```sh
   # in ~/.mercury/.env
   DISCORD_BOT_TOKEN=<your token>
   DISCORD_PUBLIC_KEY=<your public key>

   # in the terminal
   mercury config set gateway.enabled true
   mercury config set gateway.adapters.discord.type discord
   ```

   Mercury checks both values when it starts, and registers the command `/ask`.
3. Back in **General Information**, enter `https://<your server>/webhooks/discord` as **Interactions Endpoint URL** and
   save. Discord accepts it only while Mercury is running.
4. Open `https://discord.com/oauth2/authorize?client_id=<application id>` and add the bot to your account or to a
   server. The application id is in **General Information**.
5. Type `/ask` and a question. The bot answers with a **pairing code**. Approve it in **Integrations** or with
   `mercury gateway pair CODE`, then ask again.

If you added the bot to your account, `/ask` works in every chat. It needs no server for that. The bot sees only what you write after `/ask`. It does not read other messages, so it needs no Message Content intent.
To let Mercury write on its own (reminders, reports), add the bot to a server with the permission **Send Messages**.
Discord refuses messages from a bot to a person who shares no server with it.

## Slack, step by step

Slack also needs the public https address of your server.

1. Open https://api.slack.com/apps, press **Create New App** and **From a manifest**, and choose your workspace. Paste
   the text of [docs/slack-app-manifest.yaml](https://github.com/ms1963/Mercury-Agent-featuring-Jev/blob/main/docs/slack-app-manifest.yaml)
   with your address in place of `mercury.example.com`.
2. Press **Install to Workspace**. Copy the **Bot User OAuth Token** from **OAuth & Permissions** and the
   **Signing Secret** from **Basic Information**.
3. Add both to `~/.mercury/.env`, run the commands, and restart Mercury:

   ```sh
   # in ~/.mercury/.env
   SLACK_BOT_TOKEN=<your bot token>
   SLACK_SIGNING_SECRET=<your signing secret>

   # in the terminal
   mercury config set gateway.enabled true
   mercury config set gateway.adapters.slack.type slack
   ```

4. In Slack's app settings open **Event Subscriptions** and press **Retry** next to the request URL until it says
   **Verified**. This works only while Mercury is running with the signing secret.
5. Write a direct message to the bot. It answers with a **pairing code**. Approve it in **Integrations** or with
   `mercury gateway pair CODE`, then write again.

In a channel, invite the bot with `/invite @Mercury` and mention it. It ignores messages that do not mention it.

## When a message does not arrive

**Integrations** shows the last reason a platform gave for refusing a message, for example
`missing_scope, the app needs the permission chat:write`. The note disappears when a message gets through again.

## Voice memos and triage

Voice memos are transcribed automatically. Messages the Jev triage is unsure about land in
the human review queue.

A reply whose run used tools ends with a short receipt line
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, plus an undo hint when files changed).
`receipt <id>` shows the full receipt and `undo <id> [force]` reverts the run's workspace file changes. See `/help autonomy`.

## When Mercury asks for permission

A tool marked yellow waits for you. Mercury writes what it wants to do and a short code, for example
`Reply approve 7f3a or deny 7f3a within 60 seconds.` Send one of the two. Without an answer the tool does not run.

- **Discord:** `/ask approve 7f3a`.
- **Slack channel, Telegram group:** mention the bot, for example `@mercury approve 7f3a`.
- **Everywhere else:** `approve 7f3a`.

The words also work with a slash in front, but Slack, Mattermost and Matrix programs keep such messages for themselves.
Mercury asks in Telegram, Discord, Slack, WhatsApp, Signal, Matrix, Mattermost, Teams and Messenger. It does not ask by
SMS, IRC or email, because a sender's name can be forged there. `tools.approvals.timeoutMs` sets how long it waits.
