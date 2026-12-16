# Mercury aktualisieren

Mercury kann prüfen, ob eine neuere Version veröffentlicht wurde, und sich im Einstellungsbereich
selbst auf diese Version aktualisieren.

## Version prüfen

Öffnen Sie **Einstellungen → Updates**. Dort gibt es zwei Prüfungen:

- **Nach Updates suchen** — fragt bei GitHub die neueste veröffentlichte Version ab und zeigt an, ob
  Sie auf dem aktuellen Stand sind. Für jede angemeldete Person verfügbar.
- **Selbst-Update** (nur Administratoren) — zeigt `Aktuell: X.Y.Z · Neueste: A.B.C` und eine
  Schaltfläche **Auf vA.B.C aktualisieren**. Die Schaltfläche ist nur aktiv, wenn die laufende
  Version hinter dem neuesten GitHub-Release liegt; andernfalls ist sie ausgegraut mit dem Hinweis
  *Sie verwenden die neueste Version.*

Der Versionsstatus wird beim Öffnen des Einstellungsbereichs automatisch abgerufen und etwa fünf
Minuten zwischengespeichert, sodass wiederholtes Öffnen die GitHub-API nicht überlastet.

## Ein Update ausführen

Klicken Sie auf **Auf vA.B.C aktualisieren** und bestätigen Sie. Mercury führt dann im Hintergrund aus:

1. Abrufen des neuesten Release-Tags von GitHub.
2. Auschecken dieses Tags.
3. Installieren der Abhängigkeiten (`npm install`).
4. Bauen (`npm run build`).
5. Neustart, damit die neue Version läuft.

Der Bereich fragt den Fortschritt ab und zeigt jede Phase (*Abrufen… → Wechsel… → Installieren… →
Bauen… → Neustart… → Update abgeschlossen*). **Der Dienst wird während des Updates neu gestartet**,
daher trennt sich die Web-Oberfläche kurz und verbindet sich erneut (*Mercury startet neu — warte,
bis es wieder erreichbar ist…*); das ist zu erwarten. Sobald die neue Version antwortet, lädt die
Seite sich selbst neu, damit auch der Browser die neue Oberfläche verwendet.

Das Ergebnis ist immer eines von dreien, und die Fortschrittszeile ist entsprechend eingefärbt:

- **Grün — neu gestartet.** Mercury läuft mit der neuen Version; die Seite wird neu geladen.
- **Gelb — installiert, läuft aber noch nicht.** Die neue Version wurde heruntergeladen und gebaut,
  Mercury konnte aber nicht automatisch neu gestartet werden. Die Meldung endet mit dem genauen
  Schritt, zum Beispiel *Restart it: stop the running Mercury (Ctrl+C in the Terminal running 'mercury
  serve') and start it again, or run: launchctl kickstart -k gui/501/com.mercury.agent.*
- **Rot — fehlgeschlagen.** Die Meldung nennt Grund und Abhilfe (siehe Fehlerbehebung). Fehler, bevor
  der Code umgestellt wurde, enden mit *Nothing was changed.*

Nur Administratoren können ein Update auslösen, und nur, wenn tatsächlich eine neuere Version
existiert.

## Update über die Kommandozeile — `mercury update`

Wenn du Mercury aus einem Git-Checkout betreibst und das Terminal bevorzugst, aktualisiert
`mercury update` den Code an Ort und Stelle:

1. `git pull --ff-only` im Installationsverzeichnis (nur Fast-Forward — bricht ab, wenn der
   Arbeitsbaum abgewichen ist oder lokale Änderungen enthält).
2. `npm install`.
3. `npm run build`.

```bash
mercury update
```

Jeder Befehl wird beim Ausführen ausgegeben, zum Schluss erscheint *Updated. Config migrations run
automatically on next start.* Anders als das Selbst-Update aus dem Einstellungs-Panel **startet
`mercury update` einen laufenden Server nicht neu** — stoppe und starte Mercury danach
(oder `systemctl restart mercury`), um die neue Version auszuführen. Außerdem zieht es den neuesten
Commit deines aktuellen Branches statt einen bestimmten Release-Tag auszuchecken; nutze es also, wenn
du `main` verfolgst, und das Einstellungs-Panel, um zwischen getaggten Releases zu wechseln.

## Wie der Neustart funktioniert

- **Auf der VM / unter Linux mit systemd** — Mercury läuft unter einem gehärteten `mercury`-Dienst,
  der sich nicht direkt selbst neu starten kann. Stattdessen schreibt der Server eine Trigger-Datei,
  die ein separater, nicht sandboxed `mercury-update`-Dienst überwacht; dieser erledigt die
  git-/npm-/build-Arbeit und führt `systemctl restart mercury` aus. Da er außerhalb der Prozessgruppe
  von Mercury läuft, übersteht er den Neustart, sodass Mercury automatisch mit der neuen Version
  zurückkehrt.
- **Auf einem Mac, eingerichtet mit `scripts/mercury-setup.sh` (LaunchAgent `com.mercury.agent`)** —
  Mercury startet das Update-Skript selbst. Nach dem Bauen prüft das Skript, dass der launchd-Job der
  Prozess ist, der das Update angefordert hat, und führt
  `launchctl kickstart -k gui/<uid>/com.mercury.agent` aus; launchd startet sofort die neue Version.
- **Auf einem Mac (oder einem anderen Rechner), auf dem Sie `mercury serve` im Terminal gestartet
  haben** — es gibt keinen Dienstmanager, daher startet das Skript Mercury selbst neu: Es beendet den
  alten Prozess (SIGTERM, bis zu 20 Sekunden, dann SIGKILL) und startet *dieselbe Befehlszeile* aus
  demselben Verzeichnis im Hintergrund erneut. Ihr Terminal kehrt zur Eingabeaufforderung zurück; die
  Ausgabe des neuen Servers landet in `~/.mercury/logs/mercury-server.log`. Später beenden mit
  `pkill -f "bin.js serve"` (oder selbst im Terminal neu starten).
- **Ist kein Neustart möglich**, meldet das Panel dies gelb mit dem genauen Befehl. Ein Neustart wird
  nur gemeldet, wenn tatsächlich einer ausgelöst wurde.
- **PATH-Hinweis (macOS).** launchd startet Jobs mit einem minimalen PATH (`/usr/bin:/bin:/usr/sbin:/sbin`),
  der Homebrews `node`/`npm` nicht enthält. Das Update ergänzt selbst das Verzeichnis des laufenden
  `node` sowie `/opt/homebrew/bin` und `/usr/local/bin`, und `scripts/mercury-setup.sh` schreibt nun
  einen `PATH` in den LaunchAgent. Wurde der LaunchAgent mit einer älteren Version eingerichtet,
  führen Sie `scripts/mercury-setup.sh` einmal erneut aus.

## Fehlerbehebung

- *Schaltfläche bleibt ausgegraut* — Sie verwenden bereits die neueste Version, oder die
  GitHub-Prüfung konnte nicht ausgeführt werden (offline / Ratenlimit). Versuchen Sie es später
  erneut mit **Nach Updates suchen**.
- *Update fehlgeschlagen* — die Fortschrittszeile zeigt den Fehler. Häufige Ursachen sind ein
  geänderter Arbeitsbaum, fehlendes Netzwerk oder fehlende Build-Werkzeuge. Beheben Sie die Ursache
  und versuchen Sie es erneut; Ihre Daten in `~/.mercury` bleiben von einem Update unberührt. Die
  vollständige Befehlsausgabe steht in `~/.mercury/logs/self-update.log`.
- *„npm not found on PATH" / „node not found on PATH"* — Mercury wurde von launchd ohne brauchbaren
  PATH gestartet. Führen Sie `scripts/mercury-setup.sh` erneut aus (es schreibt PATH in den
  LaunchAgent) oder aktualisieren Sie einmal von Hand (siehe unten). Es wurde nichts verändert.
- *„release tag vA.B.C was not found in this checkout's origin"* — Ihr Checkout zeigt auf ein
  Repository ohne die Release-Tags. Richten Sie es auf das Release-Repository und versuchen Sie es
  erneut: `git -C <checkout> remote set-url origin https://github.com/ms1963/Mercury-Agent-featuring-Jev.git`.
  Das Panel warnt außerdem, wenn `origin` nicht das Release-Repository ist. Mercury weicht nie auf
  einen älteren Tag aus.
- *„self-update script not found"* — der Server konnte seinen Checkout nicht finden. Setzen Sie
  `MERCURY_REPO_DIR` auf den Checkout und starten Sie Mercury neu.
- *Update von Hand* (funktioniert immer):
  `cd <checkout> && git fetch --tags --force origin && git checkout -f vA.B.C && npm install && npm run build`,
  danach Mercury neu starten.
- *Privates Repository / Ratenlimits* — die Versionsprüfung funktioniert ohne Authentifizierung, aber
  Sie können über `MERCURY_GITHUB_TOKEN` (oder `GITHUB_TOKEN` / `GH_TOKEN`) ein GitHub-Token setzen,
  um das Ratenlimit zu erhöhen.
