# ACP-Server (Agent Client Protocol)

Stellt Mercury über das [Agent Client Protocol](https://agentclientprotocol.com) (ACP) bereit, sodass
externe *Clients* — Editoren und IDEs wie Zed, VS Code, Neovim und Emacs — eine Sitzung öffnen und den Mercury-Agenten steuern
können. ACP **ergänzt den MCP-Server**: Während `mercury mcp serve` MCP-Clients den Aufruf der
Mercury-Werkzeuge ermöglicht, lässt `mercury acp serve` einen ACP-Client den Mercury-Agenten anfragen
und erreicht dieselbe zugrunde liegende Werkzeugoberfläche.

## Server starten — `mercury acp serve`

ACP spricht JSON-RPC 2.0 über einen bidirektionalen Stream. Mercury bedient es über **stdio** als
zeilengetrenntes JSON (eine Nachricht pro Zeile): Anfragen kommen auf stdin an, Antworten und
`session/update`-Benachrichtigungen werden auf stdout geschrieben. Der Prozess läuft, bis stdin schließt.

- `mercury acp serve` — stdio-Server starten, an den lokalen Admin-Benutzer gebunden.
- `mercury acp serve --user <name>` — die Sitzung an einen bestimmten Mercury-Benutzer binden.

Dies ist der Modus, den ein ACP-Client als Unterprozess startet. Normalerweise konfiguriert man seinen
Editor so, dass er `mercury acp serve` ausführt, statt es von Hand aufzurufen.

## Protokolloberfläche inspizieren

- `mercury acp` / `mercury acp info` — zeigt die ausgehandelte Protokollversion, die beworbenen
  Fähigkeiten und die implementierte Methodenoberfläche. `--json` für die strukturierte Form
  (einschließlich der erreichbaren Werkzeugnamen).
- `mercury acp methods` — listet die JSON-RPC-Methoden auf, die dieser Server verarbeitet (`--json` für
  strukturierte Ausgabe).

## Wire-Oberfläche (JSON-RPC 2.0 über stdio)

| Methode | Art | Zweck |
|---|---|---|
| `initialize` | Request (Client→Agent) | Ganzzahlige Protokollversion aushandeln und Fähigkeiten austauschen. Es werden keine Auth-Methoden beworben; die `fs`- / `terminal`-Fähigkeiten des Clients werden erfasst. |
| `session/new` | Request (Client→Agent) | Eine Konversationssitzung öffnen → `{ sessionId }`. Mercury arbeitet in dem als `cwd` angegebenen Ordner (siehe `mercury help project-folders`). Die Antwort nennt als `configOptions` auch die Modi Plan, Ask, Auto und Chat und die Modelle, die Sie benutzen dürfen; der Editor zeigt sie als Menüs. |
| `session/set_config_option` | Request (Client→Agent) | Den Modus oder das Modell einer Sitzung ändern (siehe `mercury help code-mode`). Ein neues Modell gilt ab der nächsten Nachricht. |
| `session/set_mode` | Request (Client→Agent) | Den Modus ändern; für Editoren, die `configOptions` nicht kennen. |
| `session/load` | Request (Client→Agent) | Ein früheres Gespräch wieder öffnen (`loadSession: true`). Was gesagt und getan wurde, kommt noch einmal als `session/update`, danach die Antwort mit den Menüs. Nur Gespräche, die in einem Editor begannen, und nur die eigenen. |
| `session/list` | Request (Client→Agent) | Offene und frühere Gespräche auflisten, mit `cwd` nur die dieses Ordners. |
| `session/prompt` | Request (Client→Agent) | Einen Prompt-Turn ausführen; streamt `session/update`-Benachrichtigungen und antwortet dann mit `{ stopReason }`. |
| `session/cancel` | Benachrichtigung (Client→Agent) | Den laufenden Turn einer Sitzung abbrechen (echter Abbruch). |
| `_mercury/tools/list` | Request (Client→Agent) | Mercury-Werkzeugspezifikationen auflisten (Hersteller-Erweiterung; ACP reserviert den `_`-Präfix). |
| `_mercury/tools/call` | Request (Client→Agent) | Ein Mercury-Werkzeug per Name aufrufen (Hersteller-Erweiterung). |

Während eines `session/prompt`-Turns streamt der Agent `session/update`-Benachrichtigungen an den Client
zurück: `agent_message_chunk`, während der Assistententext entsteht (inkrementell), sowie ein `tool_call`
(Status `in_progress`) und ein `tool_call_update` (`completed` / `failed`) für jedes vom Agenten
ausgeführte Werkzeug. Wenn der Turn endet, trägt die `session/prompt`-Antwort einen `stopReason`
(`end_turn`, `cancelled`, `error`).

### Agent→Client-Anfragen (bidirektional)

Der Transport ist bidirektional: Wenn der Client in `initialize` die passende Fähigkeit bewirbt, stellt
der Agent während eines Turns auch Anfragen **an** den Client.

| Methode | Richtung | Zweck |
|---|---|---|
| `session/request_permission` | Agent→Client | Eine ASK-Entscheidung der Mercury-Berechtigungs-Engine im Editor anzeigen (Optionen allow-once und reject-once, dazu allow-always, wo Mercury es sich merkt: alle Dateiänderungen oder gleich beginnende Befehle, für diese Sitzung) und dessen Antwort berücksichtigen (bei Fehler fail-closed). Die Frage nennt den Werkzeugaufruf, zu dem sie gehört. Bei einer Dateiänderung enthält sie die Zeilen, bei einem Befehl seinen Text und den Grund der Frage. |
| `fs/read_text_file` | Agent→Client | Eine Datei über den Editor lesen (sodass ungespeicherte Puffer bedient werden), wenn der Client `fs.readTextFile` bewirbt; andernfalls liest Mercury von der Festplatte. |
| `fs/write_text_file` | Agent→Client | Eine Datei über den Editor schreiben, wenn der Client `fs.writeTextFile` bewirbt; andernfalls schreibt Mercury auf die Festplatte. |

Request-IDs sind stets eine Zeichenkette oder Ganzzahl (nie `null`), und jede Nachricht wird einzeln
verarbeitet (kein JSON-RPC-Batching).

### Editor konfigurieren

Die [Anleitung für Editoren](https://github.com/ms1963/Mercury-Agent-featuring-Jev/blob/main/docs/EDITOR_GUIDE.md) (Englisch) zeigt es Schritt für Schritt für Zed, VS Code, JetBrains-IDEs, Neovim
und Emacs. In jedem Editor heißt der Befehl `mercury`, die Argumente sind `acp` und `serve`. So sieht der Eintrag für Zed aus:

```jsonc
{
  "agent_servers": {
    "Mercury": { "type": "custom", "command": "mercury", "args": ["acp", "serve"] }
  }
}
```

Öffnen Sie dann in Zed die Agenten-Leiste, drücken Sie **+** und wählen Sie **Mercury**. Zwei Menüs unter dem Eingabefeld zeigen den Modus (Plan, Ask, Auto oder Chat) und das Modell; dort wählen Sie jederzeit ein anderes.
Zed merkt sich Ihre Wahl für neue Threads.

Die Zeile `"type": "custom"` ist wichtig: Ohne sie vergisst Zed den Befehl, sobald Sie einen Modus oder ein Modell wählen, und der nächste Start scheitert mit "not registered".

- Eine geänderte Datei erscheint in der Vergleichsansicht des Editors, die Aufgabenliste als Plan. Nach `/` bietet der Editor
  Befehle an, zum Beispiel `/changes`, `/undo` und `/model`.
- Dateien und Ordner, die Sie in die Nachricht ziehen, werden ein Teil davon.
- Speichern Sie Ihre Dateien, bevor Mercury daran arbeitet. Einige seiner Werkzeuge ändern Dateien direkt auf der
  Festplatte und sehen nicht gespeicherten Text nicht.

### Nicht unterstützt (bewusst)

- `auth/login` / `auth/logout` / `authenticate` — der Agent bewirbt ein leeres `authMethods`-Array, daher
  dürfen diese nicht aufgerufen werden (sie liefern einen JSON-RPC-Fehler *method not found*). Die
  Authentifizierung wird beim Start über `--user` gebunden.
- `terminal/*`-Client-Methoden — werden nicht genutzt; Terminal-Arbeit fällt auf Mercurys eigenes
  Terminal-Werkzeug zurück.
- Bild-/Audio-Prompt-Blöcke degradieren zu Text.

## In `initialize` beworbene Fähigkeiten

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": true,
    "promptCapabilities": { "image": false, "audio": false, "embeddedContext": true },
    "sessionCapabilities": { "list": {} }
  },
  "authMethods": [],
  "agentInfo": { "name": "mercury", "version": "<Mercury-Version>" }
}
```

## Architektur

Die Kernlogik liegt in `packages/core/src/acp/acp.ts`, aufgeteilt in **reine** Funktionen zum Parsen und
Verteilen von Anfragen (mit einem injizierten Agenten-Stub und einer injizierten
Benachrichtigungssenke unit-testbar) sowie eine dünne stdio-Transportschicht (`serveAcpStdio`), die
zeilengetrenntes JSON rahmt und den bidirektionalen Agent→Client-Anfrage/Antwort-Verkehr leitet. Der
Runtime-Adapter `m.acpAgent(principal)` (`packages/runtime/src/backend.ts`) bindet einen Principal per
Closure — genau wie der `serveStdio` des MCP-Servers einen Principal bindet — und verdrahtet den echten
Agenten mit diesem Server: Er streamt `agent_message_chunk` aus den Deltas des Agenten und `tool_call` /
`tool_call_update` aus dem Event-Bus, leitet die ASK-Entscheidungen der Berechtigungs-Engine an
`session/request_permission` und baut eine Client-vermittelte fs-Brücke, wenn der Client `fs`-Fähigkeiten
bewirbt.

## Status / Ehrlichkeit

Jeder Methoden-Handler, die JSON-RPC-Rahmung, die Fähigkeitsaushandlung, das bidirektionale
Anfrage/Antwort-Routing, der echte `session/cancel`-Abbruch und die Fehlerpfade werden offline und
deterministisch von `tests/acp.test.ts` gegen injizierte Stubs ausgeübt (55 Tests). Das echte Streaming,
das Berechtigungs-Routing und die fs-Brücken-Auswahl des Runtime-Adapters sind über dessen unit-getestete
reine Helfer (`permissionDecision`, `requestPermissionFromClient`, `clientFsBridge`) abgedeckt.
`tests/code-mode.test.ts` und `tests/model-choice.test.ts` führen den vollständigen Adapter mit einer echten Mercury-Instanz
und einem Ersatzmodell aus. In einem echten Editor wurde er von Hand in Zed 1.33.0 unter Linux erprobt: Fragen, Ablehnungen
und Stopp mit einem Ersatzmodell, eine Reparatur mit zwei echten Modellen und beide Menüs.
VS Code 1.151 (Erweiterung ACP Client), Neovim 0.13 (CodeCompanion) und Emacs 29.3 (agent-shell) erledigten unter Linux eine Reparatur mit einem
Ersatzmodell. JetBrains-IDEs, macOS und Windows wurden nicht erprobt.
