# Gateway live-test harness

This harness runs Mercury's chat gateways against **real protocol servers** on one machine, with a
real LLM behind them. It is how the v5.13.0 live results in `STATUS.md` were produced. Nothing here
needs an external account: every server is a local, throwaway instance.

| Gateway | Local server | Port(s) |
|---|---|---|
| IRC | ngircd (apt package) | 6667 |
| Matrix | Conduit homeserver (Docker `matrixconduit/matrix-conduit`) | 6167 |
| Email | GreenMail SMTP + IMAP (Docker `greenmail/standalone:2.1.2`) | 3025, 3143 |
| Webhook | Mercury itself (`POST /webhooks/<name>`, HMAC-signed) | Mercury port |

Telegram, Discord, Slack, WhatsApp, Signal, Teams and the other cloud chat services need real
accounts and bot tokens, so they are not covered by this harness.

## 1. Start the servers

```bash
export GW_MAIL_BOT_PASS=<choose-a-password>     # mailbox of the bot (mercury@local.test)
export GW_MAIL_USER_PASS=<choose-a-password>    # mailbox of the test user (alice@local.test)
./servers.sh up       # ngircd + Conduit + GreenMail; ./servers.sh down removes them again
```

ngircd limits nicknames to 9 characters by default. Keep `nick: mercurybot` (10 characters) in the
config on purpose: it exercises the 432 "erroneous nickname" fallback added in v5.13.0.

## 2. A separate Mercury home

Use a scratch home so the test never touches your real data:

```bash
export MERCURY_HOME=$HOME/gwtest-home
mkdir -p "$MERCURY_HOME" && cp ~/.mercury/.env "$MERCURY_HOME/"   # only the LLM key is needed
mercury user add alice <password>                                  # first user becomes admin
python3 livetest.py matrix-setup                                   # registers @mercury and @alice on Conduit
```

`matrix-setup` writes `mx-state.json` (mode 0600) with the two Matrix access tokens. Put the
`@mercury:localhost` token into the config, then merge `config.example.yaml` into
`$MERCURY_HOME/config.yaml` and fill in the placeholders. Start the instance:

```bash
mercury serve --host 127.0.0.1 --port 3100
```

## 3. Run the checks

```bash
export GW_HOOK_SECRET=<same value as gateway.adapters.hook.secret>
python3 livetest.py webhook "What is the capital of Australia?"
python3 livetest.py email   "Who wrote Dune?"            --subject "Quick question"
python3 livetest.py irc     "Name the largest planet."   --target mercurybo      # DM to the fallback nick
python3 livetest.py irc     "mercurybo: largest planet?" --target '#mercury-test'
python3 livetest.py matrix  "Who wrote Dune?"
```

The first message from each sender returns a **pairing code**. Link it to the Mercury user and send
again:

```bash
mercury gateway pending
mercury gateway pair <CODE> --user alice
```

Each command prints the bot's reply and the time it took. In a channel, Mercury answers only when
it is mentioned; an unmentioned channel message must stay unanswered.

## 4. Clean up

```bash
./servers.sh down
rm -rf "$MERCURY_HOME" mx-state.json mx-room.json
```
