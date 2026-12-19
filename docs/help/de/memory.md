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
