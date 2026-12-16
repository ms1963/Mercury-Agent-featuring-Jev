# Model Context Protocol

Mercury ist sowohl ein MCP-**Client** als auch ein MCP-**Server**.

- Client: Fügen Sie Server unter `mcp.servers` in der Konfiguration oder im Panel „Tools & MCP" hinzu (stdio-Befehl oder HTTP-URL). Ihre Tools erscheinen als `mcp_<server>_<tool>`.
- Server: `mercury serve` stellt die Tools von Mercury unter `/mcp` bereit (streambares HTTP). Erstellen Sie ein Token mit dem Scope `mcp`: `mercury token create claude --scopes mcp`, und senden Sie dann `Authorization: Bearer mrc_…`.
- Stdio: `mercury mcp serve` für Desktop-Clients.

## Kuratierte Presets

Mercury liefert kuratierte Connector-Presets mit, damit Sie sich keine Befehlszeilen merken müssen.
Die Kern-Presets sind `filesystem`, `fetch`, `github`, `git`, `sqlite`, und v1.8.0 fügt **14 optionale
Integrationen** hinzu — siehe das eigene Hilfethema `integrations`. Verwaltung:

- `mercury mcp presets` — listet jedes Preset mit Herkunft, benötigten Umgebungsvariablen und Zustand auf.
- `mercury mcp status` — zeigt verbundene Server sowie welche konfigurierten Server aktiviert sind.
- `mercury mcp enable <preset> [--name myname] [--connect]` — schreibt ein Preset in `mcp.servers`
  und markiert es als **aktiviert**.
- `mercury mcp disable <server>` — setzt `enabled: false` und trennt die Verbindung (die Konfiguration bleibt erhalten).

Jedes Preset ist **standardmäßig deaktiviert** — das Aktivieren ist immer eine ausdrückliche Aktion,
und `connectAll` überspringt jeden Server, dessen `enabled` false ist. Presets enthalten niemals
Geheimnisse. Sie verweisen auf Platzhalter wie `${GITHUB_TOKEN}`, `${SLACK_BOT_TOKEN}` oder
`${POSTGRES_URL}`, die beim Verbinden aus der Umgebung aufgelöst werden; legen Sie sie in
`~/.mercury/.env` ab. `mercury mcp enable` meldet alle erforderlichen Variablen, die nicht gesetzt
sind. Alle Preset-Server werden als `untrusted` registriert — ihre Tool-Ausgabe gilt als nicht
vertrauenswürdig und unterliegt weiterhin Richtlinie/Freigabe.

## ppt-mcp verbinden (macOS)

`ppt-mcp` ist ein MCP-Server zur PowerPoint-Automatisierung, der die PowerPoint-Desktop-App unter
macOS steuert. Da er kein kuratiertes Preset von Mercury ist, fügen Sie ihn als eigenen Server hinzu
(`mercury mcp enable` funktioniert nur für kuratierte Presets):

1. Installieren Sie die `uv`-Toolchain (stellt `uvx` bereit), die den Server ohne manuelle
   Installation ausführt:

   ```bash
   brew install uv
   ```

2. Tragen Sie den Server in Mercurys Konfiguration ein. Der JSON-Wert wird vom Konfigurationslader
   (`coerceValue`) geparst, übergeben Sie ihn daher als einzelnes JSON-Objekt:

   ```bash
   mercury config set mcp.servers.powerpoint '{"command":"uvx","args":["ppt-mcp"],"enabled":true}'
   ```

3. Prüfen Sie, dass er konfiguriert und verbunden ist:

   ```bash
   mercury mcp status
   ```

4. Beim ersten Start zeigt macOS eine **Automatisierungs**-Berechtigungsabfrage, in der Mercury (bzw.
   Ihr Terminal) „Microsoft PowerPoint" steuern darf. Bestätigen Sie sie — die PowerPoint-
   Automatisierung schlägt stillschweigend fehl, bis dies erteilt ist (erneut prüfbar unter
   Systemeinstellungen -> Datenschutz & Sicherheit -> Automatisierung).

PowerPoint selbst muss auf dem Mac installiert sein und laufen. Die Tools des Servers erscheinen dann
als `mcp_powerpoint_<tool>` und sind, wie bei jedem MCP-Server, als `untrusted` registriert und
unterliegen weiterhin Mercurys Richtlinien-/Freigaberegeln.

## Server speichern, bearbeiten und löschen (v5.12.0)

- `POST /api/mcp` mit `persist: true` speichert einen eigenen Server in `config.yaml`.
- `PUT /api/mcp/:name` (Web UI **Bearbeiten**) ändert die Konfiguration und verbindet neu.
  Zugangsdaten kommen maskiert zurück, und ein maskierter Wert behält das gespeicherte Geheimnis.
- `DELETE /api/mcp/:name` entfernt einen gespeicherten eigenen Server aus der Konfiguration; ein
  kuratiertes Preset wird stattdessen deaktiviert.
- CLI: `mercury mcp edit <server> --set key=value[,key=value]` und `mercury mcp remove <server>`.
- Änderungen werden protokolliert (`mcp.add`, `mcp.edit`, `mcp.delete`).
