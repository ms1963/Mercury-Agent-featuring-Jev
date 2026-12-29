# Mercury aktualisieren

Mercury kann prüfen, ob eine neuere Version veröffentlicht wurde, und sich im Einstellungsbereich
selbst auf diese Version aktualisieren.

## Version prüfen

Öffnen Sie **Einstellungen → Updates**. Dort gibt es zwei Prüfungen:

- **Nach Updates suchen** — fragt sofort die neueste veröffentlichte Version ab und zeigt an, ob
  Sie auf dem aktuellen Stand sind. Für jede angemeldete Person verfügbar.
- **Selbst-Update** (nur Administratoren) — zeigt `Aktuell: X.Y.Z · Neueste: A.B.C` und eine
  Schaltfläche **Auf vA.B.C aktualisieren**. Die Schaltfläche ist nur aktiv, wenn die laufende
  Version hinter dem neuesten Release liegt; andernfalls ist sie ausgegraut mit dem Hinweis
  *Sie verwenden die neueste Version.* Konnte die neueste Version nicht abgefragt werden, steht auf der
  Schaltfläche *Neueste Version nicht bekannt*, und der Grund wird angezeigt.

Woher die Antwort kommt, hängt von der Installation ab: Eine npm-Installation fragt die
npm-Registry, denn von dort wird das Update geladen; ein Git-Checkout fragt GitHub; ein Paket aus
Homebrew, winget, Scoop, apt, dnf oder zypper fragt, was dieser Paketmanager anbietet. Der Status wird beim
Öffnen des Einstellungsbereichs abgerufen und etwa fünf Minuten behalten. **Nach Updates suchen** fragt
immer neu, sodass auch ein eben erst erschienenes Release gefunden wird.

## Ein Update ausführen

Klicken Sie auf **Auf vA.B.C aktualisieren** und bestätigen Sie. Was Mercury dann im Hintergrund
ausführt, hängt davon ab, wie es installiert wurde.

**Git-Checkout** (installiert mit `install.sh` oder `git clone`):

1. Abrufen des neuesten Release-Tags von GitHub.
2. Ihr Branch wird auf dieses Tag vorgezogen. Ein Branch mit eigenen Commits wird nie verschoben: Dann
   wird das Tag daneben ausgecheckt, und Ihr Branch bleibt, wie er war.
3. Installieren der Abhängigkeiten (`npm install`).
4. Bauen (`npm run build`).
5. Neustart, damit die neue Version läuft.

**Mit npm installiert** (`npm install -g mercury-agent-jev` oder als Abhängigkeit eines Projekts):

1. Das Update-Skript wird aus dem Paket nach `~/.mercury/self-update.sh` kopiert und diese Kopie
   ausgeführt, weil npm das Paketverzeichnis während des Updates ersetzt.
2. Das Release wird an dieselbe Stelle installiert, an der die laufende Kopie liegt:
   `npm install -g --prefix <prefix> mercury-agent-jev@A.B.C` bei einer globalen Installation (auf
   einem Mac ist der Prefix meist `/opt/homebrew` oder `/usr/local`), oder `npm install
   mercury-agent-jev@A.B.C` im Projekt bei einer lokalen Installation. Git und ein Build-Schritt
   sind nicht nötig.
3. Prüfung, dass das installierte Paket die Version A.B.C meldet.
4. Neustart, damit die neue Version läuft.

**Mit Homebrew installiert:** Die Schaltfläche führt `brew update` und `brew upgrade ms1963/mercury/mercury-agent` aus, prüft
die installierte Version und startet Mercury neu.

**Mit winget, Scoop, apt, dnf oder zypper installiert:** Es gibt keine Schaltfläche. Diese Paketmanager ersetzen die Dateien,
während Mercury beendet ist, oder brauchen Administratorrechte. Deshalb zeigt der Bereich den Befehl für das Terminal.

Der Bereich fragt den Fortschritt ab und zeigt jede Phase (*Abrufen… → Wechsel… → Installieren… →
Bauen… → Neustart… → Update abgeschlossen*). **Der Dienst wird während des Updates neu gestartet**,
daher trennt sich die Web-Oberfläche kurz und verbindet sich erneut (*Mercury startet neu — warte,
bis es wieder erreichbar ist…*); das ist zu erwarten. Sobald die neue Version antwortet, lädt die
Seite sich selbst neu, damit auch der Browser die neue Oberfläche verwendet. Wenn Sie die Seite während
des Updates schließen oder neu laden, öffnen Sie die Einstellungen erneut: Das laufende Update wird
erkannt und sein Fortschritt wieder angezeigt. Solange ein Update läuft, startet die Schaltfläche kein
zweites.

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

`mercury update` erkennt, wie Mercury installiert wurde, und aktualisiert es auf dem passenden Weg.
Einen laufenden Server startet es nie neu — stoppe und starte Mercury danach (oder
`systemctl restart mercury` bzw. `launchctl kickstart -k gui/$(id -u)/com.mercury.agent`), um die
neue Version auszuführen.

```bash
mercury update                 # neuestes Release (npm) / neuester Commit deines Branches (Git-Checkout)
mercury update --check         # nur melden, ob es ein Update gibt; ändert nichts
mercury update --dry-run       # die genauen Befehle ausgeben, ohne sie auszuführen
mercury update next            # npm-Installationen: dem Kanal "next" (Vorabversionen) folgen
mercury update <version>       # npm-Installationen: genau diese Version installieren (auch zurück)
```

**Aus npm installiert** (`npm install -g mercury-agent-jev` oder als Abhängigkeit eines Projekts) —
`mercury update` fragt die Registry nach der neuesten Version (`npm view mercury-agent-jev`) und führt
`npm install -g --prefix <dein npm-Präfix> mercury-agent-jev@<version>` (globale Installation) bzw.
`npm install mercury-agent-jev@<version>` im Projektverzeichnis (lokale Installation) aus. Der Befehl
wird vor dem Ausführen ausgegeben, die Bestätigung lautet *Updated mercury-agent-jev X.Y.Z -> A.B.C*.
Dein Datenverzeichnis (`~/.mercury`) bleibt unberührt; Konfigurationsmigrationen laufen beim nächsten
Start.

- Ohne Argument geht es auf den Kanal `latest` und stuft nie herab. Läuft bei dir etwas Neueres (etwa
  eine Vorabversion), sagt es das und tut nichts. Nenne eine Version, um sie festzulegen oder
  zurückzugehen.
- Eine Version, die nicht in der Registry liegt, wird mit einer Liste aktueller Versionen abgelehnt;
  ein unbekannter Kanal mit der Liste der Kanäle.
- Kann npm nicht in sein globales Präfix schreiben (häufig, wenn Node auf dem Mac über den offiziellen
  Installer kam), zeigt die Fehlermeldung denselben Befehl mit `sudo`; oder verlege npm einmalig auf
  ein Präfix im eigenen Benutzerverzeichnis mit `npm config set prefix ~/.npm-global` (und nimm
  `~/.npm-global/bin` in deinen `PATH` auf).
- Läuft Mercury über `npx`? Dann gibt es nichts an Ort und Stelle zu aktualisieren —
  `npx mercury-agent-jev@latest <befehl>` startet immer die neueste Version;
  `npm install -g mercury-agent-jev@latest` installiert sie dauerhaft.
- Windows: Der Updater ruft `npm.cmd` über die Shell auf. Schlägt `mercury update` bei einer alten
  npm-Installation unter Windows fehl, führe einmalig `npm install -g mercury-agent-jev@latest` aus.
- Jeder Push auf `main` startet den Workflow install-smoke auf GitHub-gehosteten Linux-, macOS- und
  Windows-Runnern: frische `npm install -g`-Installation des gepackten Tarballs, `mercury update --check` /
  `--dry-run` und (nach jeder npm-Veröffentlichung) ein echtes `mercury update` von einem älteren Release auf
  das neueste.

**Mit einem Paketmanager installiert** — der Paketmanager übernimmt das Update:

| Installiert mit | Aktualisieren | Entfernen |
|---|---|---|
| Homebrew | `mercury update` | `brew uninstall mercury-agent` |
| winget | `winget upgrade --id ms1963.MercuryAgent` | `winget uninstall --id ms1963.MercuryAgent` |
| Scoop | `scoop update mercury-agent` | `scoop uninstall mercury-agent` |
| apt | `sudo apt update && sudo apt install --only-upgrade mercury-agent` | `sudo apt remove mercury-agent` |
| dnf | `sudo dnf upgrade --refresh mercury-agent` | `sudo dnf remove mercury-agent` |
| zypper | `sudo zypper refresh && sudo zypper update mercury-agent` | `sudo zypper remove mercury-agent` |

Bei Homebrew ruft `mercury update` selbst `brew` auf. Bei den anderen zeigt es den Befehl, weil sie Administratorrechte brauchen
oder Dateien ersetzen müssen, die gerade benutzt werden. `mercury update --check` sagt, ob sie etwas Neueres anbieten, und
`mercury doctor` zeigt in der ersten Zeile, wie Mercury installiert wurde. Eine bestimmte Version oder den Kanal `next` gibt es nur
mit npm. Ihre Einstellungen, Schlüssel und Erinnerungen in `~/.mercury` bleiben erhalten, auch wenn Sie Mercury entfernen.

Ein neues Release kommt zuerst zu GitHub und npm und etwas später zu den anderen Paketmanagern. winget ist der letzte, weil
Microsoft jede Version prüft.

**Git-Checkout** (installiert mit `install.sh` oder `git clone`) — `mercury update` aktualisiert den
Code an Ort und Stelle:

1. `git pull --ff-only` im Installationsverzeichnis (nur Fast-Forward — bricht ab, wenn der
   Arbeitsbaum abgewichen ist oder lokale Änderungen enthält). Steht der Checkout auf keinem Branch, wie
   ihn ältere Versionen des Panel-Updates hinterließen, wechselt `mercury update` zuerst auf den
   Hauptbranch zurück.
2. `npm install`.
3. `npm run build`.

Jeder Befehl wird beim Ausführen ausgegeben, zum Schluss erscheint *Updated. Config migrations run
automatically on next start.* `--check` holt den Stand vom Server und sagt, wie viele Commits dein
Branch zurückliegt. Ein Checkout folgt seinem Branch, daher wird `mercury update <version>` dort
abgelehnt; nutze das Einstellungs-Panel (oder `git checkout v<version>`), um zwischen getaggten
Releases zu wechseln.

Das Selbst-Update im Einstellungs-Panel (oben) funktioniert für Git-Checkouts und für
npm-Installationen. Meldet die Schaltfläche einer alten npm-Installation *Could not start the update.
internal error; see server logs*, enthält deren Paket noch kein Update-Skript. Aktualisieren Sie eine solche Installation einmal im Terminal und starten Sie Mercury
danach neu:

```bash
mercury update                                  # oder: npm install -g mercury-agent-jev@latest
# EACCES? einmal mit sudo:  sudo npm install -g mercury-agent-jev@latest
launchctl kickstart -k gui/$(id -u)/com.mercury.agent   # LaunchAgent; sonst Strg+C und 'mercury serve' neu starten
```

Danach funktioniert die Schaltfläche im Panel. Läuft Mercury über `npx`, meldet das Panel, dass der
npx-Cache nicht an Ort und Stelle aktualisiert werden kann (starten Sie stattdessen
`npx mercury-agent-jev@latest serve`). Unter Windows braucht das Panel-Update bash; es verweist dort
auf `mercury update` und einen Neustart von Mercury.

## Wie der Neustart funktioniert

- **Auf der VM / unter Linux mit systemd** — Mercury läuft unter einem gehärteten `mercury`-Dienst,
  der sich nicht direkt selbst neu starten kann. Stattdessen schreibt der Server eine Trigger-Datei,
  die ein separater, nicht sandboxed `mercury-update`-Dienst überwacht; dieser erledigt die
  git-/npm-/build-Arbeit und führt `systemctl restart mercury` aus. Da er außerhalb der Prozessgruppe
  von Mercury läuft, übersteht er den Neustart, sodass Mercury automatisch mit der neuen Version
  zurückkehrt.
- **systemd nur, wenn systemd diesen Server betreibt.** Unter Linux startet das Skript die
  systemd-Unit `mercury` nur dann neu, wenn diese Unit den zu aktualisierenden Server betreibt (die PID
  des Servers liegt in der cgroup der Unit oder ist ihre Haupt-PID). Jedes andere Mercury, etwa eine im
  Terminal gestartete npm-Installation, wird direkt neu gestartet.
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
  `node` sowie `/opt/homebrew/bin` und `/usr/local/bin`, und `scripts/mercury-setup.sh` schreibt
  einen `PATH` in den LaunchAgent. Wurde der LaunchAgent mit einer älteren Version eingerichtet,
  führen Sie `scripts/mercury-setup.sh` einmal erneut aus.

## Fehlerbehebung

- *Schaltfläche bleibt ausgegraut* — Sie verwenden bereits die neueste Version, oder die neueste
  Version konnte nicht abgefragt werden. Dann nennt die Zeile daneben den Grund, zum Beispiel dass
  `registry.npmjs.org` oder `api.github.com` nicht erreichbar war oder das Stundenlimit von GitHub
  aufgebraucht ist. Versuchen Sie es erneut mit **Nach Updates suchen**.
- *Update fehlgeschlagen* — die Fortschrittszeile zeigt den Fehler. Häufige Ursachen sind ein
  geänderter Arbeitsbaum, fehlendes Netzwerk oder fehlende Build-Werkzeuge. Beheben Sie die Ursache
  und versuchen Sie es erneut; Ihre Daten in `~/.mercury` bleiben von einem Update unberührt. Die
  vollständige Befehlsausgabe steht in `~/.mercury/logs/self-update.log`, der letzte
  Fortschrittsstand in `~/.mercury/update-status.json`.
- *„npm not found on PATH" / „node not found on PATH"* — Mercury wurde von launchd ohne brauchbaren
  PATH gestartet. Führen Sie `scripts/mercury-setup.sh` erneut aus (es schreibt PATH in den
  LaunchAgent) oder aktualisieren Sie einmal von Hand (siehe unten). Es wurde nichts verändert.
- *„release tag vA.B.C was not found in this checkout's origin"* — Ihr Checkout zeigt auf ein
  Repository ohne die Release-Tags. Richten Sie es auf das Release-Repository und versuchen Sie es
  erneut: `git -C <checkout> remote set-url origin https://github.com/ms1963/Mercury-Agent-featuring-Jev.git`.
  Das Panel warnt außerdem, wenn `origin` nicht das Release-Repository ist. Mercury weicht nie auf
  einen älteren Tag aus.
- *„Could not start the update. internal error; see server logs"* — eine alte
  npm-Installation, deren Paket kein Update-Skript enthält. Aktualisieren Sie einmal im Terminal mit
  `mercury update` und starten Sie Mercury neu (siehe oben). Die aktuelle Version nennt den
  tatsächlichen Grund, wenn ein Update nicht starten kann.
- *„self-update script not found"* — der Server konnte seinen Checkout nicht finden. Setzen Sie
  `MERCURY_REPO_DIR` auf den Checkout und starten Sie Mercury neu. Bei einer npm-Installation lautet
  die Meldung *this npm install has no update script*: einmal mit `mercury update` aktualisieren.
- *„npm install failed: no write permission for the npm install location (EACCES)"* — der globale
  npm-Prefix gehört root (häufig, wenn Node mit dem offiziellen Installer installiert wurde). Führen
  Sie den `sudo npm install -g ...`-Befehl aus der Meldung einmal im Terminal aus und starten Sie
  Mercury neu, oder legen Sie npm einen eigenen Prefix an: `npm config set prefix ~/.npm-global`
  (und `~/.npm-global/bin` in den `PATH` aufnehmen).
- *„npm finished, but ... reports version X, not A.B.C"* — npm hat an einer anderen Stelle installiert
  als die laufende Kopie. Führen Sie den Befehl aus der Meldung von Hand aus und starten Sie Mercury neu.
- *Update von Hand* (funktioniert immer):
  `cd <checkout> && git fetch --tags --force origin && git checkout -f vA.B.C && npm install && npm run build`,
  danach Mercury neu starten.
- *Privates Repository / Ratenlimits* — die Versionsprüfung funktioniert ohne Authentifizierung, aber
  Sie können über `MERCURY_GITHUB_TOKEN` (oder `GITHUB_TOKEN` / `GH_TOKEN`) ein GitHub-Token setzen,
  um das Ratenlimit zu erhöhen.
