# Messaging-Gateway

Das Gateway verbindet Mercury mit Chat-Plattformen: Telegram, Discord, Slack, WhatsApp (Cloud API),
Signal (signal-cli REST), Matrix, Mattermost, E-Mail (IMAP/SMTP), SMS (Twilio), Microsoft Teams,
IRC, Home Assistant, RSS-Feeds, generische Webhooks, Web-Chat und die CLI.

1. Konfigurieren Sie einen Adapter in `~/.mercury/config.yaml` unter `gateway.adapters` (Tokens über Umgebungsvariablen).
2. Führen Sie `mercury serve` aus (oder `mercury gateway start`).
3. Unbekannte Chat-Benutzer erhalten einen **Kopplungscode** (Pairing-Code). Verknüpfen Sie ihn mit `mercury gateway pair CODE`
   oder dem Integrations-Panel; die Chat-Identität wird dann Ihrem Mercury-Benutzer zugeordnet und
   Gespräche werden plattformübergreifend fortgesetzt.

## Telegram Schritt für Schritt

Sie brauchen kein Terminal und keinen Neustart, und Telegram braucht keine öffentliche Adresse. Einrichten kann es
ein Admin.

1. Öffnen Sie in Telegram einen Chat mit **@BotFather**, senden Sie `/newbot`, beantworten Sie die zwei Fragen und
   kopieren Sie das Token.
2. Öffnen Sie in Mercury **Integrationen**. Fügen Sie das Token in der Karte **Telegram** ein und klicken Sie auf
   **Speichern und einschalten**. Mit **Verbindung testen** können Sie das Token vorher prüfen: Grün funktioniert, Gelb
   funktioniert, braucht aber Aufmerksamkeit, Rot funktioniert nicht. Der Grund steht daneben.
3. Schreiben Sie Ihrem Bot eine beliebige Nachricht. Er antwortet mit einem **Kopplungscode**, und derselbe Code
   erscheint nach wenigen Sekunden in der Karte. Klicken Sie auf **Mit mir verknüpfen**. Ab dann antwortet Ihnen der Bot.

In der Karte schalten Sie den Bot auch aus und ein, geben ein neues Token ein oder entfernen den Bot aus Mercury. Das
Token liegt in `~/.mercury/config.yaml`, ist nur für Sie lesbar und wird nie wieder angezeigt.

Steht in der Karte **nicht verbunden**, nennt sie den Grund:

- *Ein anderes Programm verwendet denselben Bot.* Ein Bot gehört zu genau einem Mercury; zwei nehmen sich gegenseitig
  Nachrichten weg. Beenden Sie das andere, oder legen Sie einen zweiten Bot an.
- *Der Bot schickt seine Nachrichten an ein anderes Programm (Webhook).* Beim Speichern fragt Mercury, ob es das
  entfernen darf.
- *Telegram hat das Token nicht akzeptiert.* Kopieren Sie es noch einmal von @BotFather.

In Gruppen antwortet der Bot nur, wenn er erwähnt wird.

### Dasselbe im Terminal

Tragen Sie `TELEGRAM_BOT_TOKEN=<Ihr Token>` in `~/.mercury/.env` ein, führen Sie diese drei Befehle aus und starten Sie
Mercury neu:

```sh
mercury config set gateway.enabled true
mercury config set gateway.adapters.telegram.type telegram
mercury config set gateway.adapters.telegram.enabled true
```

`mercury gateway status` muss `telegram` auflisten. Den Kopplungscode bestätigen Sie mit `mercury gateway pair CODE`.

## Discord Schritt für Schritt

Discord schickt jede Frage an Ihren Server, deshalb braucht Mercury eine öffentliche https-Adresse. Sie benötigen das
Terminal dieses Servers.

1. Öffnen Sie https://discord.com/developers/applications und klicken Sie auf **New Application**. Kopieren Sie den
   **Public Key** aus **General Information** und das Token aus **Bot** (dort **Reset Token**).
2. Tragen Sie beides in `~/.mercury/.env` ein, führen Sie die Befehle aus und starten Sie Mercury neu:

   ```sh
   # in ~/.mercury/.env
   DISCORD_BOT_TOKEN=<Ihr Token>
   DISCORD_PUBLIC_KEY=<Ihr Public Key>

   # im Terminal
   mercury config set gateway.enabled true
   mercury config set gateway.adapters.discord.type discord
   ```

   Mercury prüft beide Werte beim Start und meldet den Befehl `/ask` bei Discord an.
3. Tragen Sie in **General Information** unter **Interactions Endpoint URL** die Adresse
   `https://<Ihr Server>/webhooks/discord` ein und speichern Sie. Discord akzeptiert sie nur, während Mercury läuft.
4. Öffnen Sie `https://discord.com/oauth2/authorize?client_id=<Application ID>` und fügen Sie den Bot Ihrem Konto oder
   einem Server hinzu. Die Application ID steht in **General Information**.
5. Schreiben Sie `/ask` und eine Frage. Der Bot antwortet mit einem **Kopplungscode**. Bestätigen Sie ihn unter
   **Integrationen** oder mit `mercury gateway pair CODE` und fragen Sie noch einmal.

Haben Sie den Bot Ihrem Konto hinzugefügt, funktioniert `/ask` in jedem Chat, auch ohne Server. Der Bot sieht nur, was Sie nach `/ask` schreiben. Andere Nachrichten liest er nicht und braucht deshalb keinen Message
Content Intent. Soll Mercury von sich aus schreiben (Erinnerungen, Berichte), fügen Sie den Bot einem Server mit der
Berechtigung **Nachrichten senden** hinzu. Discord lehnt Nachrichten eines Bots an Personen ab, mit denen er keinen
Server teilt.

## Slack Schritt für Schritt

Auch Slack braucht die öffentliche https-Adresse Ihres Servers.

1. Öffnen Sie https://api.slack.com/apps, klicken Sie auf **Create New App** und **From a manifest** und wählen Sie
   Ihren Workspace. Fügen Sie den Text von [docs/slack-app-manifest.yaml](https://github.com/ms1963/Mercury-Agent-featuring-Jev/blob/main/docs/slack-app-manifest.yaml)
   ein, mit Ihrer Adresse statt `mercury.example.com`.
2. Klicken Sie auf **Install to Workspace**. Kopieren Sie das **Bot User OAuth Token** aus **OAuth & Permissions** und
   das **Signing Secret** aus **Basic Information**.
3. Tragen Sie beides in `~/.mercury/.env` ein, führen Sie die Befehle aus und starten Sie Mercury neu:

   ```sh
   # in ~/.mercury/.env
   SLACK_BOT_TOKEN=<Ihr Bot-Token>
   SLACK_SIGNING_SECRET=<Ihr Signing Secret>

   # im Terminal
   mercury config set gateway.enabled true
   mercury config set gateway.adapters.slack.type slack
   ```

4. Öffnen Sie in den Einstellungen der Slack-App **Event Subscriptions** und klicken Sie neben der Request URL auf
   **Retry**, bis dort **Verified** steht. Das klappt nur, während Mercury mit dem Signing Secret läuft.
5. Schreiben Sie dem Bot eine Direktnachricht. Er antwortet mit einem **Kopplungscode**. Bestätigen Sie ihn unter
   **Integrationen** oder mit `mercury gateway pair CODE` und schreiben Sie noch einmal.

Einen Kanal nutzen Sie so: Laden Sie den Bot mit `/invite @Mercury` ein und erwähnen Sie ihn. Nachrichten ohne
Erwähnung ignoriert er.

## Wenn eine Nachricht nicht ankommt

**Integrationen** zeigt den letzten Grund, aus dem eine Plattform eine Nachricht abgelehnt hat, zum Beispiel `missing_scope, the app needs the permission chat:write`. Der Hinweis verschwindet, sobald
wieder eine Nachricht ankommt.

## Sprachnachrichten und Triage

Sprachnachrichten werden automatisch transkribiert. Nachrichten, bei denen sich die Jev-Triage unsicher ist, landen in
der menschlichen Prüfungs-Warteschlange.

Eine Antwort, deren Lauf Werkzeuge benutzt hat, endet mit einer kurzen Belegzeile
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, dazu ein Rückgängig-Hinweis, wenn Dateien
geändert wurden). `receipt <id>` zeigt den vollständigen Beleg, `undo <id> [force]` macht die
Dateiänderungen des Laufs im Arbeitsbereich rückgängig. Siehe `/help autonomy`.

## Wenn Mercury um Erlaubnis fragt

Ein gelb markiertes Werkzeug wartet auf Sie. Mercury schreibt, was es tun will, und einen kurzen Code, zum Beispiel
`Reply approve 7f3a or deny 7f3a within 60 seconds.` Senden Sie eines von beiden: `approve` erlaubt, `deny` lehnt ab.
Ohne Antwort läuft das Werkzeug nicht.

- **Discord:** `/ask approve 7f3a`.
- **Slack-Kanal, Telegram-Gruppe:** Erwähnen Sie den Bot, zum Beispiel `@mercury approve 7f3a`.
- **Überall sonst:** `approve 7f3a`.

Die Wörter funktionieren auch mit einem Schrägstrich davor. Die Programme von Slack, Mattermost und Matrix behalten
solche Nachrichten aber für sich. Mercury fragt in Telegram, Discord, Slack, WhatsApp, Signal, Matrix, Mattermost, Teams
und Messenger. Per SMS, IRC und E-Mail fragt es nicht, weil sich dort ein Absender fälschen lässt.
`tools.approvals.timeoutMs` legt fest, wie lange es wartet.
