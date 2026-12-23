# Teilbare Agenten-Bundles („Mercury-Packs")

Ein Bundle verpackt eine Mercury-Konfiguration — ein Skill-Set, Workflows, Persönlichkeit,
Policy-as-Code und MCP-Voreinstellungen — in ein einziges **versioniertes, signiertes** Artefakt,
das Sie einer anderen Instanz übergeben und mit einem Befehl installieren können. Bundles sind
**standardmäßig an** (`bundles.enabled: true`).

## Was in einem Bundle steckt

Ein Bundle ist eine JSON-Datei mit einem `manifest`, den `contents` (nur die enthaltenen Abschnitte)
und einer `signature`. Die Abschnitte sind:

| Abschnitt     | Quell-Konfigurationsschlüssel | Reguliert |
|---------------|-------------------------------|-----------|
| `skills`      | `skills`                      | nein      |
| `workflows`   | `workflows`                   | nein      |
| `personality` | `agent.personality`           | nein      |
| `policy`      | `security.policies`           | **ja**    |
| `mcp`         | `mcp.servers`                 | **ja**    |
| `memory`      | `memory` (nur Einstellungen, nie gespeicherte Fakten oder Dokumente) | nein |

## Im Web-UI, Schritt für Schritt

Öffnen Sie als Admin **Erstellen → Agenten-Bundles**.

1. **Eine Bundle-Datei besorgen.** Tragen Sie auf der anderen Instanz unter *Bundle exportieren* einen Namen ein und drücken
   Sie **Exportieren & herunterladen**. Der Browser speichert `<name>-<version>.mercury.json`.
2. **Prüfen.** Drücken Sie unter *Bundle prüfen / installieren* auf **Datei auswählen** und wählen Sie die Datei. Sie wird
   sofort geprüft, geändert wird dabei nichts. Sie können das JSON auch in das Textfeld einfügen und **Prüfen** drücken. Ist
   die Datei kein Bundle, sagt eine rote Meldung, was nicht stimmt.
3. **Installieren.** Drücken Sie **Installieren**. Skills, Workflows, Persönlichkeit und Gedächtnis-Einstellungen werden
   angewendet.
4. **Den Rest freigeben.** Richtlinien und MCP-Server warten in der Tabelle *Installiert*. Drücken Sie dort **Freigeben**, um
   sie anzuwenden. Die MCP-Server verbinden sich ohne Neustart; ihr Zustand steht unter **Werkzeuge & MCP**.

**Jeder angewendete Abschnitt ersetzt den bisherigen dieser Instanz.** Enthält ein Bundle einen MCP-Server, haben Sie danach
diesen einen und nicht Ihre bisherigen plus einen. Exportieren Sie vorher Ihre eigene Konfiguration, wenn Sie zurück können
möchten.

## Export

Exportieren Sie die aktuelle Konfiguration (oder eine gewählte Teilmenge der Abschnitte) in ein
Bundle. Das Manifest hält die eigene Version des Bundles, die **Format-Version** des Wire-Formats und
die **Mercury-Version** fest, aus der es exportiert wurde. Das gesamte `{manifest, contents}` wird mit
HMAC-SHA256 signiert.

## Prüfen und installieren

**Prüfen** zeigt das Manifest, den Inhalts-Digest, ob die Signatur verifiziert und ob Format/Version
kompatibel sind — ohne etwas zu ändern.

**Installieren** ist durch Konstruktion sicher:

- **Signaturprüfung.** Mit `requireSignature: true` wird ein Bundle, dessen Signatur fehlt oder nicht
  verifiziert, abgelehnt — die Manipulation auch nur eines Bytes der Inhalte macht die Signatur
  ungültig.
- **Versions-/Kompatibilitätsprüfung.** Ein Bundle aus einem neueren Wire-Format-Major wird
  verweigert.
- **Idempotent.** Installationen werden über den Inhalts-Digest geschlüsselt; eine erneute
  Installation desselben Bundles ist ein No-Op (`alreadyInstalled`, Status `unchanged`).
- **Regulierte Abschnitte laufen über die Freigabe.** Die nicht regulierten Abschnitte (Skills,
  Workflows, Persönlichkeit, Gedächtnis) werden direkt angewendet; `policy` und `mcp` werden **zur Freigabe
  eingereiht** statt still angewendet zu werden, sofern nicht `autoApprovePolicy` /
  `autoApproveMcp` ausdrücklich eingeschaltet sind.
  Die Freigabe wendet an, was das installierte Bundle enthielt. Bei Bundles, die vor 5.21.2 installiert wurden, ist der Inhalt
  nicht gespeichert: Die Freigabe meldet das, und eine erneute Installation desselben Bundles trägt ihn nach.

## CLI

```
mercury bundle list                                               installierte Bundles (Ledger)
mercury bundle export <name> [--version v] [--sections a,b,c] [--out datei] [--desc ...] [--author ...]
mercury bundle inspect <datei>                                    Signatur + Kompatibilität prüfen
mercury bundle install <datei>                                    prüfen → installieren (reguliert)
```

Fügen Sie jedem Unterbefehl `--json` für maschinenlesbare Ausgabe hinzu.

## API

- `GET /api/bundles` — Status, Konfiguration und das Installations-Ledger.
- `POST /api/bundles/export {name, version?, sections?, description?, author?}` — exportieren und
  signieren.
- `POST /api/bundles/inspect` — ein gesendetes Bundle prüfen, ohne es zu installieren.
- `POST /api/bundles/install {bundle, source?}` — verifizieren und installieren.
- `POST /api/bundles/:id/approve` — die von einer Installation eingereihten regulierten Abschnitte
  anwenden; 409, wenn ihr Inhalt nicht gespeichert ist (vor 5.21.2 installiert: dasselbe Bundle erneut installieren).

Programmatisch wird dasselbe über die Fassade `mercury.bundles` bereitgestellt: `export`,
`exportToFile`, `read`, `inspect`, `install`, `approvePending`, `list`.

## Konfiguration

```yaml
bundles:
  enabled: true                               # Hauptschalter (Fassade, CLI und Endpunkte)
  dir: ''                                      # Speicherverzeichnis; leer → <dataDir>/bundles
  signingSecret: 'mercury-bundle-default-key'  # HMAC-Signaturgeheimnis — in Produktion überschreiben
  requireSignature: true                       # fehlende/ungültige Signaturen ablehnen (Manipulationsschutz)
  autoApprovePolicy: false                     # gebündelte Richtlinien sofort anwenden (sonst einreihen)
  autoApproveMcp: false                        # gebündelte MCP-Voreinstellungen sofort anwenden (sonst einreihen)
```

Die drei Schalter für Signaturpflicht, automatische Freigabe von Richtlinien und automatische Freigabe von MCP im Panel
wirken sofort.

Eine Signatur ist nur gültig, wenn beide Instanzen dasselbe `bundles.signingSecret` verwenden. Ist die Signaturpflicht
eingeschaltet, wird ein Bundle von einer Instanz mit einem anderen Geheimnis abgelehnt.
