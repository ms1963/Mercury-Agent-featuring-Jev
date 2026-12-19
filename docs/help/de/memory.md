# Gedächtnis

Mercury merkt sich Informationen über Sitzungen hinweg mithilfe mehrerer Schichten:

- **Fakten** — durchsuchbare Langzeit-Erinnerungen (Tools `memory_remember`, `memory_recall`; Web-Panel „Memory").
- **Kuratiertes Gedächtnis** — `MEMORY.md` (Agenten-Notizen) und `USER.md` (über Sie), in der Größe begrenzt, in jeden Prompt eingefügt.
- **Benutzermodell** — ein Profil der aus Gesprächen gelernten Vorlieben.
- **Sitzungssuche** — Volltextsuche über vergangene Gespräche.
- **Blackboard** — gemeinsamer Notizraum für Multi-Agenten-Workflows.

Verwenden Sie `/memory` im Chat oder das Memory-Panel, um Inhalte zu durchsuchen, zu bearbeiten und zu vergessen.

## Gesteuertes Gedächtnis & Wissen (v1.4.0)

Das Gedächtnis kann richtliniengesteuert, PII-bewusst, aufbewahrungsbegrenzt, namensraumfähig und
auditierbar sein. All dies ist **standardmäßig aus/weich** und abwärtskompatibel — bestehende Aufrufe
funktionieren weiter.

```yaml
memory:
  governance:
    mode: off            # off | soft | strict
    enforcePolicy: false # remember/recall/forget über die Richtlinien-Engine leiten
    pii:
      detect: true
      redact: true       # erkannte PII durch Platzhalter ersetzen
      block: false       # Schreibvorgänge mit PII ablehnen (strict)
  retention:
    ttlDays: 0                 # 0 = unbegrenzt behalten
    maxItemsPerNamespace: 0    # 0 = unbegrenzt; sonst älteste entfernen
  namespaces:
    default: default
    allowed: []                # wenn gesetzt (strict), nur diese Namensräume zulassen
  knowledge:
    enabled: false
    chunkChars: 900
    chunkOverlap: 120
    recallK: 4
```

- **Namensräume** ergänzen eine Dimension zusätzlich zum Nutzer-Scope; `remember`/`recall`/`forget`
  akzeptieren eine `namespace`-Option, und `mercury memory ns` listet sie mit Anzahl auf.
- **PII** wird erkannt (E-Mail, Karte, SSN, IP, Telefon) und je nach Konfiguration maskiert oder
  blockiert.
- **Aufbewahrung** entfernt beim Schreiben nach TTL und/oder maximaler Anzahl pro Namensraum.
- **Audit** — jede gesteuerte Entscheidung wird im abfragbaren `memory_audit`-Protokoll erfasst
  (`mercury memory audit`, `GET /api/memory/audit`), zusätzlich zum globalen Audit-Bus.
- **Wissen/RAG** — `mercury memory knowledge add` nimmt ein Dokument auf (zerteilt + eingebettet) und
  `mercury memory knowledge search` ruft Abschnitte mit **Herkunftsnachweis** über hybride
  FTS+Vektor-Suche ab. Bei `knowledge.enabled` fließt Wissen in `buildContext()` ein.
- Die Gedächtnis-Konfiguration ist ein **Bundle-Abschnitt** und kann mit Agent-Bundles exportiert/
  installiert werden.

## Externe Speicher-Provider (v5.18.0)

Mercury kann seine Fakten an **einen** externen Speicher-Provider spiegeln und dessen Treffer in den
Recall mischen. Provider werden als mitgelieferte Plugins ausgeliefert und erhalten nichts, bis Sie einen
auswählen:

```
mercury plugins bundled                    # was mit Mercury ausgeliefert wird
mercury plugins install memory-<name>      # nach ~/.mercury/plugins kopieren (wählt nichts aus)
# Provider-Variablen in ~/.mercury/.env, Mercury neu starten, dann:
mercury memory provider use <name>
mercury memory provider status             # Zustand, Fehler, Verknüpfungen, offene Löschungen
mercury memory provider off
```

Die Einstellungen stehen unter `memory.external`: `provider` (Standard `none`), `redactPii` (true),
`maxRecall` (3), `timeoutMs` (5000), `prefetch` (true), `syncTurns` (false), `allowPrivateNetworks`
(false, nötig für einen Provider auf localhost oder im LAN) und `allowedHosts` (leer). Provider-Schlüssel
kommen nur aus Umgebungsvariablen. Geheimnisse werden aus allem Ausgehenden immer entfernt, das Löschen
eines lokalen Fakts löscht auch seine Kopie beim Provider (oder hält die Löschung offen, bis der Provider
erreichbar ist), und ein Provider-Fehler bricht nie eine Gedächtnis-Operation ab.

| Provider | Speicher | Lizenz | Selbst gehostet / Cloud | Zusätzliche Tools | Hilfe |
|---|---|---|---|---|---|
| Mem0 (`memory-mem0`) | Vektorspeicher (standardmäßig pgvector beim selbst gehosteten Server); auf der Platform verwaltet | Apache-2.0 | Beides: selbst gehosteter Server oder Mem0 Platform | keine | `memory-mem0` |
| Hindsight (`memory-hindsight`) | Eine Memory Bank pro Nutzer: per LLM extrahierte Fakten und Entitäten in PostgreSQL (im Docker-Image eingebettet) mit Wissensgraph | MIT | Beides: selbst gehostet (Docker, Port 8888) oder Hindsight Cloud | `hindsight_reflect` (gelb: fragt nach Freigabe) | `memory-hindsight` |
| Supermemory (`memory-supermemory`) | Ein Namespace pro Nutzer: Dokumente, per LLM extrahierte Erinnerungen und ein Nutzerprofil (API v5) | MIT | Beides: Supermemory-Cloud oder lokaler Server (`npx supermemory local`, Port 6767) | `supermemory_profile` (grün: nur lesend) | `memory-supermemory` |

### Einen Provider nutzen, Schritt für Schritt

1. **Provider wählen** (siehe "Welcher Provider passt" unten) und seinen Server starten oder ein Konto
   beim Cloud-Dienst anlegen. Jedes Provider-Thema enthält ein live getestetes Beispiel:
   `mercury help memory-mem0`, `mercury help memory-hindsight`, `mercury help memory-supermemory`.
2. **Plugin installieren:** `mercury plugins install memory-<name>`. Das kopiert es nach
   `~/.mercury/plugins` und wählt noch nichts aus.
3. **Provider-Variablen setzen** in `~/.mercury/.env` (Basis-URL, API-Schlüssel, Modus). Schlüssel gehören
   nur dorthin, nie in `config.yaml`.
4. **Lokalen Server erlauben und ihm Zeit geben.** Ein Server auf localhost oder im LAN wird vom
   Egress-Schutz blockiert, bis Sie private Netze erlauben. Provider, die bei jedem Schreiben ein LLM
   aufrufen, brauchen mehr als das Standard-Timeout von 5 s:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true   # nur für einen Server auf localhost oder im LAN
       timeoutMs: 30000             # Live-Tests: 30000 für Mem0, 60000 für Hindsight und Supermemory
   ```

5. **Auswählen:** `mercury memory provider use <name>`, danach Mercury neu starten, damit der laufende
   Server das Plugin und die Auswahl lädt (als Dienst: `sudo systemctl restart mercury`).
6. **Prüfen:** `mercury memory provider status` sollte den Provider als `ACTIVE` und
   `Health: OK (... ms)` zeigen. Das Gedächtnis-Panel der Web-Oberfläche zeigt dasselbe in seiner
   Provider-Karte (Schaltfläche "Zustand prüfen"), und `GET /api/memory/provider` liefert es als JSON.
7. **Ausprobieren:**

   ```
   mercury memory remember "Meine Lieblingsstadt für Konferenzen ist Lissabon"
   mercury memory recall "Welche Stadt mag ich für Konferenzen?"
   mercury memory forget <fakt-id>
   ```

   Recall listet lokale Fakten und Provider-Treffer (die Quelle ist der Provider-Name). Ein
   Provider-Treffer, der zu einem lokalen Fakt gehört, erscheint nur einmal. Nach dem Löschen zeigt
   `status` wieder weniger `links` und `pendingDeletes=0`.
8. **Optional:** `memory.external.syncTurns: true` schickt jeden abgeschlossenen Chat-Turn an den
   Provider, sodass er ohne ausdrückliches remember aus Gesprächen lernt. `prefetch` (standardmäßig an)
   fügt vor jeder Antwort Provider-Treffer in den Kontext ein, sodass der Agent auch eine Erinnerung
   nutzen kann, die nur beim Provider existiert.
9. **Beenden:** `mercury memory provider off`, dann neu starten. Danach wird nichts mehr gesendet; was der
   Provider schon gespeichert hat, bleibt dort, bis Sie es beim Provider löschen.

Im Chat und in der Web-Oberfläche ändert sich sonst nichts: die Tools `memory_remember` und
`memory_recall`, `/memory` und das Gedächtnis-Panel funktionieren weiter, und die Kopie beim Provider folgt
jedem remember und forget.

### Welcher Provider passt

| Sie möchten | Wählen Sie |
|---|---|
| Fakten wörtlich speichern | Mem0 mit `MEM0_INFER=false` |
| Ein LLM, das Fakten extrahiert und zusammenführt | Mem0 (`MEM0_INFER=true`), Hindsight oder Supermemory |
| Fragen über alle Erinnerungen beantworten | Hindsight (`hindsight_reflect`) |
| Eine Profil-Zusammenfassung des Nutzers | Supermemory (`supermemory_profile`) |
| Ein Docker-Container, sonst nichts | Hindsight |
| Eine lokale Installation ohne Docker | Supermemory (`npx supermemory local`) |
| Zuverlässiges Löschen per Text | Mem0 oder Hindsight |

### Stand der Live-Tests (2026-12-19)

| Provider | Selbst gehosteter Server | Cloud-Dienst |
|---|---|---|
| Mem0 | bestanden | nicht getestet |
| Hindsight | bestanden | nicht getestet |
| Supermemory | bestanden, außer Löschen per Text | nicht getestet |

Die selbst gehosteten Tests liefen mit OpenRouter als LLM-Backend. Sie umfassten remember, recall,
Löschen per ID und per Text, Turn-Sync, Prefetch und die Provider-Tools. Details und Belege stehen in
`STATUS.md`.

### Gut zu wissen

- `forget` meldet `removed` **nur für lokale Fakten**. Auch `{"removed": 0}` kann Erinnerungen beim
  Provider löschen, zum Beispiel solche aus einem synchronisierten Turn.
- Mercurys automatische "Lesson"-Fakten werden wie jeder andere Fakt an den Provider gespiegelt.
- Mit `syncTurns` können spätere Recalls fremde Treffer aus älteren Turns enthalten.
- Eine fehlgeschlagene Löschung beim Provider wird als Warnung protokolliert
  (`memory provider error ... op forget`), aber der `errors`-Zähler in `status` zählt sie nicht. Prüfen
  Sie das Log, wenn ein forget scheinbar nichts bewirkt.
- Provider mit LLM brauchen Sekunden pro Schreibvorgang (in den Live-Tests etwa 2 bis 5 s). Mercury
  schreibt im Hintergrund, der Chat wird also nicht langsamer, aber `timeoutMs` muss hoch genug sein.
