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
daher trennt sich die Web-Oberfläche kurz und verbindet sich erneut; das ist zu erwarten. Nach
Abschluss wird die Versionszeile auf die neue Version aktualisiert.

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
- **Auf einem Mac (oder überall dort, wo Mercury direkt und nicht über einen Dienstmanager gestartet
  wurde)** — Mercury startet das Update-Skript selbst. Es lädt die neue Version herunter und baut sie,
  und versucht dann einen bestmöglichen Neustart. Wenn der Prozess nicht automatisch neu gestartet
  werden kann, **ist die neue Version installiert, muss aber manuell neu gestartet werden** (beenden
  und erneut starten), um zu laufen. Die Oberfläche weist darauf hin.

## Fehlerbehebung

- *Schaltfläche bleibt ausgegraut* — Sie verwenden bereits die neueste Version, oder die
  GitHub-Prüfung konnte nicht ausgeführt werden (offline / Ratenlimit). Versuchen Sie es später
  erneut mit **Nach Updates suchen**.
- *Update fehlgeschlagen* — die Fortschrittszeile zeigt den Fehler. Häufige Ursachen sind ein
  geänderter Arbeitsbaum, fehlendes Netzwerk oder fehlende Build-Werkzeuge. Beheben Sie die Ursache
  und versuchen Sie es erneut; Ihre Daten in `~/.mercury` bleiben von einem Update unberührt.
- *Privates Repository / Ratenlimits* — die Versionsprüfung funktioniert ohne Authentifizierung, aber
  Sie können über `MERCURY_GITHUB_TOKEN` (oder `GITHUB_TOKEN` / `GH_TOKEN`) ein GitHub-Token setzen,
  um das Ratenlimit zu erhöhen.
