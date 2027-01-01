# Optionale Integrationen

Mercury liefert **14 optionale MCP-Integrations-Presets** zusätzlich zu den fünf Kern-Presets
(`filesystem`, `fetch`, `github`, `git`, `sqlite`). Jede Integration ist **standardmäßig
deaktiviert** — nichts verbindet sich, bis Sie es ausdrücklich aktivieren. Jedes Preset ist ein
fertiger, geheimnisfreier `mcp.servers`-Eintrag: Er verweist auf `${ENV_VAR}`-Platzhalter, die beim
Verbinden aus der Umgebung aufgelöst und niemals in der Konfiguration gespeichert werden.

## Integrationen verwalten

- `mercury mcp presets` — listet jedes Preset mit Herkunft, npm-Paket, benötigten Umgebungsvariablen und Zustand auf.
- `mercury mcp enable <name> [--name myname] [--connect]` — schreibt das Preset als **aktiviert** in `mcp.servers`. `--connect` prüft zusätzlich die Verbindung.
- `mercury mcp disable <name>` — setzt `enabled: false`; ein laufendes Mercury trennt die Verbindung (der Eintrag bleibt erhalten).
- `mercury mcp status` — startet jeden eingeschalteten Server und zeigt seine Tools oder den Grund, warum er sich nicht verbindet.

In der Web-Oberfläche listet das Admin-Panel **Integrationen** alle Presets mit Aktivieren/Deaktivieren-
Schaltflächen auf, dazu den Zustand (verbunden, startet, wartet, Fehler) und die Variablen, die noch fehlen.

Legen Sie Geheimnisse in `~/.mercury/.env` ab (z. B. `SLACK_BOT_TOKEN=…`). Ein Neustart ist
nicht nötig: Mercury verbindet sich wenige Sekunden nach dem Aktivieren, oder sobald die letzte fehlende
Variable dort steht. Nur eine Variable, die schon einen anderen Wert hatte, braucht einen Neustart.
`mercury mcp enable` meldet jede noch nicht gesetzte erforderliche Variable.

## Herkunft (Provenance)

- **official** — ein aktuell gepflegter First-Party-Server (noch aktiver MCP-Referenzserver oder der eigene Server eines Anbieters).
- **official-archived** — ein First-Party-Referenzserver, der weiterhin auf npm veröffentlicht wird, aber jetzt im MCP-Repo `servers-archived` liegt. Er funktioniert, wird aber upstream nicht mehr aktiv gepflegt.
- **community** — ein bekannter Drittanbieter-Server. Auf npm als vorhanden verifiziert, aber nicht offiziell vom Anbieter; prüfen Sie ihn, bevor Sie ihm Zugangsdaten anvertrauen.

Jedes Paket unten wurde auf npm verifiziert (`npm view <pkg> version`). Keiner ist ein erfundener
oder Platzhalter-Name. Alle Preset-Server werden als `untrusted` registriert, sodass ihre Ausgabe
weiterhin der Taint-Verfolgung und Freigaberichtlinie von Mercury unterliegt.

## Katalog

| Integration | Preset-Name | Paket | Herkunft | Erforderliche Umgebungsvariablen |
|---|---|---|---|---|
| Google Calendar | `google-calendar` | `@cocal/google-calendar-mcp` | community | `GOOGLE_OAUTH_CREDENTIALS` |
| CalDAV | `caldav` | `caldav-mcp` | community | `CALDAV_BASE_URL`, `CALDAV_USERNAME`, `CALDAV_PASSWORD` |
| Slack | `slack` | `@modelcontextprotocol/server-slack` | official-archived | `SLACK_BOT_TOKEN`, `SLACK_TEAM_ID` |
| Playwright | `playwright` | `@playwright/mcp` | official | (keine) |
| Puppeteer | `puppeteer` | `@modelcontextprotocol/server-puppeteer` | official-archived | (keine) |
| Brave Search | `brave-search` | `@modelcontextprotocol/server-brave-search` | official-archived | `BRAVE_API_KEY` |
| Tavily | `tavily` | `tavily-mcp` | official | `TAVILY_API_KEY` |
| Redis | `redis` | `@modelcontextprotocol/server-redis` | official-archived | `REDIS_URL` |
| PostgreSQL | `postgres` | `@modelcontextprotocol/server-postgres` | official-archived | `POSTGRES_URL` |
| Discord | `discord` | `mcp-discord` | community | `DISCORD_TOKEN` |
| Microsoft Teams | `teams` | `@floriscornel/teams-mcp` | community | `TEAMS_MCP_CLIENT_ID`, `TEAMS_MCP_TENANT_ID` |
| Notion | `notion` | `@notionhq/notion-mcp-server` | official | `NOTION_TOKEN` |
| Confluence | `confluence` | `@aashari/mcp-server-atlassian-confluence` | community | `ATLASSIAN_SITE_NAME`, `ATLASSIAN_USER_EMAIL`, `ATLASSIAN_API_TOKEN` |
| Obsidian | `obsidian` | `obsidian-mcp` | community | `OBSIDIAN_VAULT_PATH` |

## Beispiel

```console
$ mercury mcp enable slack
Enabled MCP server "slack" from preset "slack" (saved to config, enabled=true).
⚠ Set these env vars in ~/.mercury/.env (placeholders left in config): SLACK_BOT_TOKEN, SLACK_TEAM_ID
A running Mercury connects to it once they are set, within a few seconds.
$ mercury mcp status
$ mercury mcp disable slack
```

Integrationen laufen über npx (Node-Pakete) oder uvx (die beiden Python-Kern-Presets). Stellen Sie
sicher, dass der jeweilige Runner installiert ist. Live-Konnektivität erfordert echte Zugangsdaten
und liegt außerhalb des automatisierten Testumfangs — die Testsuite prüft nur die Verdrahtung.
