# Sicherheit

- Passwörter werden mit scrypt gehasht; Sitzungen verwenden signierte JWTs; API-Tokens (`mrc_…`) werden gehasht gespeichert und tragen Scopes.
- Rollenbasierte Zugriffssteuerung (`admin`, `user`) sowie benutzerspezifische Richtlinien-Überschreibungen.
- Gefährliche Tools erfordern eine Freigabe; Shell-Befehle werden gegen eine Sperrliste geprüft; Datei-Tools sind auf den Arbeitsbereich beschränkt.
- Tool-Ausgaben aus dem Web/aus Dateien werden als nicht vertrauenswürdig markiert; Guardrails erkennen Prompt-Injection-Muster und blockieren riskante Folgeaktionen. Die Entscheidungsschicht prüft die ganze Ausgabe, auch Fehlertexte; Inhalte, die als Angriff gelten oder nicht geprüft werden konnten, werden zurückgehalten (`/help decisions`).
- Geheimnisse werden aus Logs und der Einstellungs-API entfernt; das Audit-Log ist per Hash-Kette gesichert.

## Isolierte Ausführung (Standard)

Die Tools `terminal`/`process_start` und `execute_code` laufen standardmäßig in einem Docker-Container, nicht auf dem Host:

- `tools.terminal.backend` und `tools.executeCode.backend` stehen standardmäßig auf `auto`: Docker, wenn ein Daemon
  erreichbar ist (Prüfung mit 3 Sekunden Timeout, Ergebnis zwischengespeichert). **Ohne Docker wird der Aufruf
  abgelehnt**, mit einer Meldung, wie man Docker startet oder die Host-Ausführung ausdrücklich wählt. Mercury weicht
  nie von selbst auf den Host aus.
- Shell-Container: Nur dein benutzereigener Arbeitsbereich wird eingebunden (lesend und schreibend, unter
  `/workspace`); Nicht-Root-Benutzer, alle Linux-Capabilities entfernt, `no-new-privileges`, 1 GB Speicher, 1 CPU,
  512 Prozesse. Das Standard-Bridge-Netzwerk bleibt aktiv, damit Paketinstallationen funktionieren; Sperrliste und
  Freigaben für Shell-Befehle gelten weiterhin.
- `execute_code`-Container: kein Netzwerk, schreibgeschütztes Root-Dateisystem, Code schreibgeschützt eingebunden,
  512 MB Speicher.
- Images (`tools.terminal.dockerImage`, `tools.executeCode.pythonImage`/`nodeImage`) werden beim ersten Gebrauch
  einmal gezogen; ein fehlgeschlagener Pull liefert eine klare Fehlermeldung.
- `mercury doctor` zeigt die wirksamen Backends und die Erreichbarkeit von Docker und warnt, wenn Befehle auf dem
  Host laufen.
- `mercury setup --execution isolated|host` schreibt die Wahl ausdrücklich in die Konfiguration. Das Verhalten vor
  5.14 (Ausführung auf dem Host) stellst du mit `mercury setup --execution host` wieder her, oder mit
  `tools.terminal.backend: local` und `tools.executeCode.backend: host`.
- Nicht von diesem Standard erfasst: Das optionale `exec`-Toolset (`run_python`, `run_shell_script`,
  `run_application`; standardmäßig aus, jeder Aufruf freigabepflichtig) läuft bewusst auf dem Host, und
  Polyglot-Tools behalten ihre eigene Einstellung `tools.polyglotBackend` (siehe Thema `tools`).

## Supply-Chain-Audit — `mercury security audit`

Prüft deine Abhängigkeiten über die kostenlose [OSV.dev](https://osv.dev)-API (ohne API-Schlüssel) auf bekannte Schwachstellen:

- `mercury security audit` — menschenlesbarer Bericht, gruppiert nach Quelle (npm / mcp / plugin).
- `mercury security audit --json` — vollständiger maschinenlesbarer Bericht.
- Einschränkende Flags (Standard = alle Quellen): `--npm`, `--mcp`, `--plugins`.
- `--lockfile <pfad>` — überschreibt den Pfad der npm-Lockfile (Standard: `package-lock.json` im Repo).
- Exit-Codes (CI-tauglich): `0` sauber, `1` Schwachstellen gefunden, `2` nicht abschließbar (z. B. OSV nicht erreichbar).

Geprüfte Quellen: npm-Pakete aus `package-lock.json`, npm-Pakete hinter konfigurierten MCP-Servern sowie
installierte Plugins samt ihrer npm-Abhängigkeiten. Jeder Fund zeigt die CVE-/Advisory-ID, den Schweregrad
und die behobene Version (sofern von OSV geliefert), eine kurze Zusammenfassung und die Quelle an.

Siehe docs/SECURITY.md im Repository für das vollständige Modell.
