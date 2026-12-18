# Messaging-Gateway

Das Gateway verbindet Mercury mit Chat-Plattformen: Telegram, Discord, Slack, WhatsApp (Cloud API),
Signal (signal-cli REST), Matrix, Mattermost, E-Mail (IMAP/SMTP), SMS (Twilio), Microsoft Teams,
IRC, Home Assistant, RSS-Feeds, generische Webhooks, Web-Chat und die CLI.

1. Konfigurieren Sie einen Adapter in `~/.mercury/config.yaml` unter `gateway.adapters` (Tokens über Umgebungsvariablen).
2. Führen Sie `mercury serve` aus (oder `mercury gateway start`).
3. Unbekannte Chat-Benutzer erhalten einen **Kopplungscode** (Pairing-Code). Verknüpfen Sie ihn mit `mercury gateway pair CODE`
   oder dem Integrations-Panel; die Chat-Identität wird dann Ihrem Mercury-Benutzer zugeordnet und
   Gespräche werden plattformübergreifend fortgesetzt.

Sprachnachrichten werden automatisch transkribiert. Nachrichten, bei denen sich die Jev-Triage unsicher ist, landen in
der menschlichen Prüfungs-Warteschlange.

Seit v5.16.0 endet eine Antwort, deren Lauf Werkzeuge benutzt hat, mit einer kurzen Belegzeile
(`Receipt <id>: <n> actions, <n> approvals, <cost>.`, dazu ein Rückgängig-Hinweis, wenn Dateien
geändert wurden). `/receipt <id>` zeigt den vollständigen Beleg, `/undo <id> [force]` macht die
Dateiänderungen des Laufs im Arbeitsbereich rückgängig. `/approve <id>` und `/deny <id>` lösen
ausstehende Tool-Freigaben. Siehe `/help autonomy`.
