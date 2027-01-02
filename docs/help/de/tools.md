# Tools

Mercury liefert 127 integrierte Tools in Toolsets (files, shell, web, code, memory, skills, documents, exec,
scheduling, media, messaging, …). Jedes Tool hat eine Risikostufe: `safe`, `moderate` oder
`dangerous`. Gefährliche Tools erfordern eine Freigabe, sofern die Richtlinie sie nicht erlaubt.

- `mercury tools list` / `mercury tools toolsets`
- `mercury tools enable|disable <tool-or-toolset>`
- Web-UI → Tools & MCP

## Steuerung pro Tool und pro Kategorie

Sie können Tools auf **zwei Ebenen** ein- oder ausschalten — eine ganze Kategorie (Toolset) *und* ein
einzelnes Tool —, und beide sind unabhängig: Ein Tool kann AN sein, während seine Kategorie AUS ist,
und AUS, während seine Kategorie AN ist.

**Konfiguration** (`tools`-Block):

- `tools.toolsets.<name>: true|false` — eine ganze Kategorie aktivieren/deaktivieren.
- `tools.disabled: ["tool_name", ...]` — ein einzelnes Tool AUS erzwingen (auch wenn die Kategorie an ist).
- `tools.enabled: ["tool_name", ...]` — ein einzelnes Tool AN erzwingen (auch wenn die Kategorie aus ist).

**Vorrang** (höchster gewinnt): `disabled` > `allowedToolsets`-Bereich pro Lauf > `enabled` >
Kategorie-Standard. Eine explizite Einstellung pro Tool schlägt immer die Kategorie, und `disabled`
schlägt immer `enabled`.

**CLI:**

- `mercury tools list` — nach Kategorie gruppiert; jede Zeile zeigt `[x]`/`[ ]` für den effektiven
  Zustand sowie eine Markierung `[tool-off]`/`[tool-on]`, wenn eine Übersteuerung pro Tool aktiv ist.
  `--toolset <name>` filtert auf eine Kategorie; `--json` gibt maschinenlesbaren Zustand aus.
- `mercury tools enable <tool>` / `mercury tools disable <tool>` — ein einzelnes Tool umschalten (ein
  Tool-Name gewinnt gegenüber einem gleichnamigen Toolset).
- `mercury tools enable <toolset>` / `disable <toolset>` — eine ganze Kategorie umschalten.

**Web-UI → Tools:** Jede Kategorie ist eine aufklappbare Zeile mit eigenem Aktivieren/Deaktivieren-
Button und einer Zählung „N/M an". Klappen Sie sie auf, um jedes Tool zu sehen — jeweils mit eigenem
Button und einem `tool-on`/`tool-off`-Abzeichen, das eine Übersteuerung pro Tool anzeigt.

## Wie Tools geladen werden

Ein Modell kann ein Tool nur benutzen, wenn es dessen Beschreibung hat. Die Beschreibungen gehen bei jedem Schritt an
das Modell und zählen als Eingabe-Token: etwa 16.000 für die eingebauten Tools, 100.000 und mehr mit einem großen
MCP-Server. `tools.loading` legt fest, was gesendet wird:

| Wert | Was das Modell bekommt |
|---|---|
| `all` (Standard) | jede Beschreibung |
| `auto` | die Tools für den Alltag, wenn dadurch mindestens 5.000 Token wegfallen und das Modell damit umgehen kann. Sonst jede Beschreibung |
| `on-demand` | die Tools für den Alltag, bei jedem Modell |

Zum Alltag gehören die Tools für Dateien, Terminal, Web, Code, Gedächtnis, die Liste der Schritte und Fragen an Sie.
Von allen anderen sieht das Modell nur die Namen. Braucht es eines, liest es die Beschreibung mit `find_tools` und ruft
das Tool mit `use_tool` auf. Im Chat sehen Sie den Schritt **Werkzeug gesucht** und danach das Tool selbst.

**Sonst ändert sich nichts.** Ampel, Grenzen, Regeln, Beleg, Ablauf und Audit-Log sehen das echte Tool. Ein
abgeschaltetes oder verbotenes Tool lässt sich nicht finden.

**Umschalten:** Web-UI → **Werkzeuge & MCP** → **Wie Werkzeuge geladen werden**. Die Karte zeigt die Token jeder
Möglichkeit für Ihre Installation; die Änderung gilt ab der nächsten Nachricht. Im Terminal:

```
mercury tools loading                # was eingestellt ist, und die Token jeder Möglichkeit
mercury tools loading auto
mercury tools keep rss_read          # dieses Tool immer laden, oder ein ganzes Toolset wie git
mercury tools unkeep rss_read
```

Ein laufender Server übernimmt eine Änderung aus dem Terminal nach einem Neustart. Die Liste von `keep` steht als
`tools.alwaysLoaded` in der Konfiguration. Tragen Sie dort die Tools ein, die Sie täglich brauchen; die Karte schlägt
einige vor.

**Welcher Wert?**

- Große MCP-Server, oder Sie bezahlen Token: `auto`.
- Ein kleines Modell auf dem eigenen Rechner: `all`. Kleine Modelle kommen besser zurecht, wenn sie alle Tools vor sich
  haben. `auto` weiß das und gibt ihnen alle Tools, ebenso einigen größeren Modellen, die oft nicht nach einem Tool suchen.
- Wenige Tools eingeschaltet: Es macht keinen Unterschied.

Das Nachschlagen ist ein zusätzlicher Schritt des Modells. Eine Antwort, die ein seltenes Tool braucht, kann einige
Sekunden länger dauern.

Im [Code-Modus](code-mode.md) sind die Tools zum Programmieren immer geladen. Nachgeschlagen werden nur Tools aus
`tools.codeMode.extraTools`.

## Einen MCP-Server mit Zugangsdaten verbinden (Web-UI)

**Web-UI → Tools & MCP → Verbindungsformular.** Neben einem Servernamen, dem Transport
(`stdio` / `http` / `sse`) und dem Befehl/der URL können Sie die Zugangsdaten oder Zusatzinfos
angeben, die ein Server benötigt:

- **Umgebungsvariablen** (bei Transport `stdio`) oder **Header** (bei Transport `http`/`sse`) — fügen
  Sie beliebig viele **Schlüssel/Wert-Zeilen** mit **+ Hinzufügen** hinzu und entfernen Sie einzelne
  mit **×**. Die Abschnittsbezeichnung wechselt automatisch mit dem gewählten Transport. Env-Zeilen
  füllen `config.env` (z. B. `CALDAV_USERNAME` / `CALDAV_PASSWORD`, `API_TOKEN`); Header-Zeilen füllen
  `config.headers` (z. B. `Authorization` / `Bearer …`).
- **Maskierte Werte.** Jedes Wertfeld ist standardmäßig verborgen; nutzen Sie den Umschalter
  **anzeigen/verbergen** pro Zeile, um es beim Tippen sichtbar zu machen.
- **Secret-Referenzen.** Statt ein Geheimnis im Klartext einzufügen, können Sie eine
  `${SECRET:key}`-Referenz eingeben (optional mit Backend-Präfix). Sie wird unverändert gespeichert und
  beim Verbinden von Mercury auf dem Server aufgelöst — und in Logs maskiert —, sodass der Klartext nie
  in der Konfiguration abgelegt wird. Der Browser löst die Referenz weder auf noch validiert er sie.
- **Vertrauen.** Wählen Sie `nicht vertrauenswürdig` (Standard) oder `vertrauenswürdig` für den Server;
  dies setzt `config.trust`.

Diese entsprechen denselben `McpServerConfig`-Feldern, die CLI/Konfiguration verwenden, sodass sich ein
über die Web-UI verbundener Server identisch zu einem in der `config` definierten verhält.

## Dokumente, lokale Medien und Programmausführung

- **Dokumente** (`documents`-Toolset): `document_read` (eine .docx/.md/.txt/.pdf/.html-Datei im
  Arbeitsbereich lesen + analysieren + gliedern) und `document_write` (ein Dokument an einen Pfad auf
  der Festplatte erstellen/speichern; Format wird durch die Endung bestimmt). `document_generate` /
  `spreadsheet_generate` geben stattdessen Anhänge zurück.
- **Medien** (`media`-Toolset): `open_image`, `open_audio`, `open_video` — eine **lokale** Datei aus
  dem Arbeitsbereich anzeigen/abspielen. Sie geben einen renderbaren ```media-Block zurück, den die
  Web-UI einbettet, und öffnen die Datei zusätzlich mit dem Standard-Handler des Betriebssystems, wenn
  ein Desktop verfügbar ist (fällt ohne Desktop sauber zurück). Für Medien aus dem Web verwenden Sie
  stattdessen `show_image` / `play_audio` / `play_video`.
- **Ausführung** (`exec`-Toolset, **standardmäßig deaktiviert**): `run_python`, `run_shell_script`
  (bash/sh/pwsh/powershell) und `run_application`. Lesen Sie den Sicherheitshinweis unten, bevor Sie
  es aktivieren.

## Sicherheitsmodell der Ausführungs-Tools

Das `exec`-Toolset führt beliebige Programme auf dem Host aus und ist damit das gefährlichste, das
Mercury mitliefert:

- Es ist **standardmäßig AUS** (`DEFAULT_OFF`). Aktivieren Sie es ausdrücklich:
  `tools.toolsets.exec = true`, `mercury tools enable exec` oder aktivieren Sie ein einzelnes
  exec-Tool (`mercury tools enable run_python`).
- Jedes exec-Tool ist `risk: dangerous`, `sensitive: true` und `hostAccess: true`. Folgen:
  Nicht-Admin-Aufrufe unterliegen `tools.hostAccess.nonAdmin` (Standard: Admin-Freigabe; `deny`
  blockiert sie), jeder Aufruf löst **immer** die Freigabe-Prüfung aus (fail-closed für unbeaufsichtigte
  Läufe), und ein aus nicht vertrauenswürdigem Inhalt abgeleiteter Aufruf wird nie stillschweigend
  automatisch freigegeben.
- Arbeitsverzeichnisse sind auf das Path-Jail beschränkt; die Umgebung des gestarteten Befehls wird
  bereinigt (keine Provider-Schlüssel/Secrets gelangen hinein); die Ausgabe wird vor der Rückgabe
  begrenzt. Jeder Lauf hat ein Timeout (Standard 60s, max. 600s).

**Polyglott-Tools**: Jeder Ordner mit einem `tool.json`-Manifest in `<repo>/tools`, `~/.mercury/tools`
oder `tools.polyglotDirs` wird zu einem Tool. Argumente kommen als JSON über stdin an; geben Sie
reinen Text oder `{"content": "...", "isError": false}` aus. Erstellen Sie eines mit `mercury new tool mytool --lang python`.
Ein laufendes Mercury lädt es nach wenigen Sekunden. Ein Tool, das ein nicht installiertes Programm braucht, wird
ausgelassen und unter der Liste genannt.

**Web-Lesen (`web_read`)**: ruft eine Webseite ab und extrahiert ihren Hauptinhalt (entfernt
Navigation, Kopf-/Fußzeile, Formulare). Es hat die Risikostufe `moderate`, ist als sensibel
markiert und läuft hinter der bestehenden Freigabe-/Richtlinien-Engine und dem SSRF-Schutz — es
verweigert private/Loopback-Adressen und alles, was die Richtlinie ablehnt, genau wie andere
sensible Netzwerk-Tools. Seine Ausgabe gilt als nicht vertrauenswürdig. Standardmäßig nutzt es
einfaches HTTP; mit `render=true` (oder `tools.web.render: true`) wird die Seite zuerst in einem
Headless-Browser gerendert, was bei JavaScript-lastigen Seiten hilft. Ist kein Browser-Backend
installiert, fällt es auf HTTP zurück.

**Skill-Komposition (`skill_compose`)**: führt einen Skill zusammen mit anderen Skills und Tools
als kleinen zusammengesetzten Plan aus, mit zwischengespeicherten Ergebnissen (TTL) und einem
Rekursionsschutz. Tiefe und Schritt-Budgets stammen aus `composition` in der Konfiguration
(`maxDepth`, `maxSteps`, `cache`). Ein zusammengesetzter Schritt, der auf einen bereits im Stack
befindlichen Skill zurückgreift, wird abgelehnt, sodass Kompositionen nicht endlos laufen können.

## Ampel: GRÜN ist verbindlich

Unter **Tools & MCP** markiert ein Admin jedes Tool GRÜN, GELB oder ROT:

- **GRÜN** läuft ohne Rückfrage und ohne intelligente Prüfung, auch wenn der Zug schon nicht
  vertrauenswürdige Inhalte gesehen hat (Websuche, MCP-Ausgaben). Stattdessen prüft der
  Jev-Injection-Klassifikator nicht vertrauenswürdige Tool-Ausgaben. Was nicht geprüft werden konnte,
  wird zurückgehalten (`security.injection.toolOutput`, siehe `/help decisions`).
  Ein Aufruf, der sonst geprüft worden wäre, wird als `tool.green.override` protokolliert.
- **GELB** fragt bei jedem Aufruf einen Menschen.
- **ROT** ist immer gesperrt.

Harte Verbote haben auch gegenüber GRÜN Vorrang: Grants, Policy-Verbote, Verbote des
Berechtigungsmodus, `tools.hostAccess.nonAdmin: deny`, `tools.codeExecution.approval: deny` und
Admin-Verbotsregeln.

Eine Policy-as-Code-Regel mit `effect: approve` gilt auch für GRÜNE Tools: Genau der
Aufruf, auf den die Regel passt (etwa eine Zahlung über dem Limit oder eine Mail an eine externe
Domain), braucht eine Freigabe; alle anderen Aufrufe des Tools laufen weiter ohne Rückfrage. Ist
niemand da, der antworten kann, entscheidet `tools.approvals.unattended` (`deny` lehnt ab, `gate`
überlässt die Entscheidung der intelligenten Prüfung).

Jedes Tool hat außerdem eine Autonomiestufe (0 bis 3). Im Standardmodus `track` wird
die Stufe nur erfasst. Im Modus `enforce` fragt Stufe 0 vor jedem Aufruf, auch bei GRÜN, und die
Stufen 2 und 3 lassen ein GELBES Tool ohne Rückfrage laufen (Stufe 2 fragt bei einem gefährlichen
Aufruf weiterhin). ROT bleibt auf jeder Stufe gesperrt. Bei einem GRÜNEN Tool ändert nur Stufe 0
etwas. Siehe `/help autonomy`.

## Bearbeiten und Löschen

- MCP-Server: **Bearbeiten** (JSON-Konfiguration; maskierte Zugangsdaten bleiben erhalten) und
  **×** zum Löschen. `mercury mcp edit <server> --set url=...,trust=trusted` und
  `mercury mcp remove <server>`. Ein gespeicherter eigener Server wird aus der Konfiguration entfernt,
  ein kuratiertes Preset stattdessen deaktiviert.
- Plugins (Admin): Die Karte *Plugins* listet installierte Plugins. Löschen deinstalliert ein Plugin
  sofort und meldet seine Tools ab (`DELETE /api/plugins/:name`).
- Synthetisierte Tools: siehe `/help selfextend`. Eingebaute Tools lassen sich nicht löschen; deaktiviere
  sie oder markiere sie ROT.
