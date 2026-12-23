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

## Sprachnachrichten und Triage

Sprachnachrichten werden automatisch transkribiert. Nachrichten, bei denen sich die Jev-Triage unsicher ist, landen in
der menschlichen Prüfungs-Warteschlange.

Seit v5.16.0 endet eine Antwort, deren Lauf Werkzeuge benutzt hat, mit einer kurzen Belegzeile
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, dazu ein Rückgängig-Hinweis, wenn Dateien
geändert wurden). `/receipt <id>` zeigt den vollständigen Beleg, `/undo <id> [force]` macht die
Dateiänderungen des Laufs im Arbeitsbereich rückgängig. `/approve <id>` und `/deny <id>` lösen
ausstehende Tool-Freigaben. Siehe `/help autonomy`.
