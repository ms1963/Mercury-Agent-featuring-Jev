# Mem0 als Speicher-Provider

Das mitgelieferte Plugin `memory-mem0` spiegelt Mercurys Fakten nach [Mem0](https://github.com/mem0ai/mem0)
(Apache-2.0) und mischt die Suchtreffer von Mem0 in den Recall. Es funktioniert mit einem **selbst
gehosteten Mem0-Server** und mit der gehosteten **Mem0 Platform**. Es nutzt reines HTTP und lädt kein
Mem0-SDK.

Mercurys eigenes Gedächtnis bleibt die maßgebliche Quelle. Mem0 erhält nichts, solange Sie es nicht
auswählen, und alles, was es erhält, wird vorher bereinigt: Geheimnisse werden immer entfernt, PII
ebenfalls, solange `memory.external.redactPii` aktiv ist (Standard). Die allgemeinen Regeln stehen unter
`mercury help memory`.

## Installieren und auswählen

```
mercury plugins install memory-mem0
# MEM0_*-Variablen in ~/.mercury/.env eintragen, Mercury neu starten, dann:
mercury memory provider use mem0
mercury memory provider status        # Zustand, Fehler, Verknüpfungen, offene Löschungen
mercury memory provider off           # nichts mehr an Mem0 senden
```

## Umgebungsvariablen

| Variable | Standard | Bedeutung |
|---|---|---|
| `MEM0_MODE` | `oss` | `oss` = selbst gehosteter Server, `platform` = Mem0 Platform |
| `MEM0_BASE_URL` | `http://localhost:8888` (oss), `https://api.mem0.ai` (platform) | Adresse von Mem0 |
| `MEM0_API_KEY` | leer | oss: wird als `X-API-Key` gesendet (leer lassen, wenn der Server mit `AUTH_DISABLED=true` läuft); platform: wird als `Authorization: Token <key>` gesendet, Pflicht |
| `MEM0_AGENT_ID` | leer | Jedes Schreiben und Suchen zusätzlich auf diese `agent_id` beschränken |
| `MEM0_INFER` | `false` | `true` lässt Mem0 Fakten mit seinem eigenen LLM extrahieren und zusammenführen; `false` speichert Mercurys Fakten wörtlich |

Der Schlüssel wird nur aus der Umgebung gelesen. Er landet nie in `config.yaml`, in Logs oder in
Fehlermeldungen.

## Selbst gehosteter Server (MEM0_MODE=oss)

Der Mem0-REST-Server liegt im Ordner `server/` des Mem0-Repositorys. Das Docker-Compose-Setup
veröffentlicht Port **8888**; das reine Docker-Image oder `uvicorn` lauscht auf **8000**, dann also
`MEM0_BASE_URL=http://localhost:8000` setzen. Der Server braucht einen eigenen LLM- und Embedding-Schlüssel
(zum Beispiel `OPENAI_API_KEY`) für Suchen und, bei `MEM0_INFER=true`, auch für das Hinzufügen. Jeder
OpenAI-kompatible Endpunkt funktioniert, zum Beispiel OpenRouter (siehe "Getestetes Setup" unten).

Ein Server auf localhost oder im LAN wird vom Egress-Schutz blockiert, bis Sie ihn erlauben:

```yaml
memory:
  external:
    provider: mem0
    allowPrivateNetworks: true
```

**Portkonflikt:** Hindsight nutzt ebenfalls standardmäßig Port 8888. Um beide zu betreiben,
veröffentlichen Sie einen davon auf einem anderen Port, zum Beispiel Hindsight mit `-p 8889:8888` und
`HINDSIGHT_BASE_URL=http://localhost:8889`.

Verwendete Endpunkte (ohne `/v1`-Präfix): `POST /memories`, `POST /search` (mit `filters.user_id`),
`DELETE /memories/{id}` und `GET /memories?user_id=...` als Zustandsprüfung.

### Getestetes Setup: selbst gehostetes Mem0 mit OpenRouter

Dieses Setup hat den Live-Test am 2026-12-19 bestanden (remember, recall, Vergessen per ID und per Text,
Turn-Sync, Prefetch, mit `MEM0_INFER` false und true). Es braucht Docker und einen OpenRouter-Schlüssel,
keinen OpenAI-Schlüssel.

1. Server holen und seine Umgebungsdatei anlegen:

   ```
   git clone https://github.com/mem0ai/mem0
   cd mem0/server
   cp .env.example .env
   ```

2. Diese Werte in `server/.env` setzen (Datei privat halten, `chmod 600 .env`):

   ```
   OPENAI_API_KEY=<Ihr OpenRouter-Schlüssel>
   OPENAI_BASE_URL=https://openrouter.ai/api/v1
   MEM0_DEFAULT_LLM_MODEL=openai/gpt-4o-mini
   MEM0_DEFAULT_EMBEDDER_MODEL=openai/text-embedding-3-small
   POSTGRES_PASSWORD=<ein Passwort wählen>
   ADMIN_API_KEY=<einen langen Zufallsschlüssel wählen>
   AUTH_DISABLED=false
   MEM0_TELEMETRY=false
   ```

   `OPENROUTER_API_KEY` auf dem Server nicht setzen, wie im getesteten Setup: die Mem0-Bibliothek liest
   diese Variable nur für das LLM, LLM und Embedder könnten dann bei verschiedenen Endpunkten landen.

3. Starten: `docker compose up -d`. Die API ist dann unter `http://localhost:8888` erreichbar (Postgres
   mit pgvector läuft daneben). Compose veröffentlicht den Port auf allen Schnittstellen; binden Sie ihn
   an `127.0.0.1`, wenn der Rechner von außen erreichbar ist. Der Live-Test nutzte dieselben Variablen
   mit einem aus `server/Dockerfile` gebauten Image (mem0ai 2.2.1) und `pgvector/pgvector:pg17`,
   veröffentlicht auf `127.0.0.1:8890`.

4. Mercury-Seite, in `~/.mercury/.env`:

   ```
   MEM0_MODE=oss
   MEM0_BASE_URL=http://localhost:8888
   MEM0_API_KEY=<der ADMIN_API_KEY aus Schritt 2>
   MEM0_INFER=false
   ```

   und in `config.yaml`:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true
       timeoutMs: 30000
   ```

5. `mercury plugins install memory-mem0`, `mercury memory provider use mem0`, Mercury neu starten, dann
   `mercury memory provider status` (erwartet: `"mem0" ACTIVE` und `Health: OK`).

Mit `MEM0_INFER=false` dauerte ein remember etwa 2 s, und Mem0 speicherte den Fakt wörtlich. Mit
`MEM0_INFER=true` dauerte es etwa 4 s, und Mem0 teilte "When I fly I always book an aisle seat, and I am
vegetarian" in zwei Erinnerungen auf, beide mit dem einen Mercury-Fakt verknüpft und beide durch dessen
forget gelöscht.

## Mem0 Platform (MEM0_MODE=platform)

Verwendete Endpunkte: `POST /v3/memories/add/`, `GET /v1/event/{event_id}/`, `POST /v3/memories/search/`,
`DELETE /v1/memories/{id}/` und `GET /v1/ping/` (Zustand). Um ausgehenden Verkehr auf Mem0 zu
beschränken, setzen Sie `memory.external.allowedHosts: [api.mem0.ai]`.

Das Hinzufügen auf der Platform ist **asynchron**: Mem0 antwortet mit einer `event_id` und verarbeitet die
Erinnerung im Hintergrund, ein Recall direkt nach dem Schreiben findet sie also eventuell noch nicht.
Mercury prüft das Ereignis bis zu zwei Sekunden lang (höchstens die Hälfte von
`memory.external.timeoutMs`). Ist es fertig, speichert die Verknüpfung die Erinnerungs-IDs; sonst
speichert sie `evt:<event_id>`, und die IDs werden beim Löschen des Fakts nachgeschlagen.

## Was Mercury sendet

- **Schreiben:** eine Nachricht `{ role: "user", content: <Fakt> }` mit Ihrer Benutzer-ID, den Metadaten
  `{ source: "mercury", kind, mercury_fact }` und `infer` aus `MEM0_INFER`.
- **Recall:** eine Suche mit `filters: { user_id }` (plus `agent_id`, falls gesetzt) und `top_k`.
- **Gesprächsrunden:** nur mit `memory.external.syncTurns: true` (standardmäßig aus). Die eingezäunten,
  bereinigten Nachrichten von Nutzer und Assistent gehen mit `infer: true` an den Add-Endpunkt (auch bei
  `MEM0_INFER=false`), Mem0 entscheidet also selbst, was es behält, und sein LLM läuft bei jeder Runde;
  die Sitzungs-ID steht in `metadata.session`.

## Vergessen und seine Grenzen

- **Einen Fakt vergessen** (`mercury memory forget <id>`): Mercury löscht die verknüpften
  Mem0-Erinnerungen per `DELETE`. Eine Erinnerung, die Mem0 nicht mehr kennt (404), gilt als gelöscht. Ist
  Mem0 nicht erreichbar, bleibt die Löschung offen und wird beim Start und bei
  `mercury memory provider use mem0` wiederholt.
- **Per Text vergessen:** Mercury sucht den Text in Mem0 und löscht jeden Treffer, dessen Inhalt ihn
  enthält. Mem0 kennt kein "Löschen per Text", daher erreicht das nur Erinnerungen, die die Suche liefert
  (bis zu 50).
- **Platform, noch in Arbeit:** Das Löschen einer `evt:`-Verknüpfung schlägt absichtlich fehl, solange das
  Ereignis läuft, und bleibt offen, bis es fertig ist. Ein fehlgeschlagenes Ereignis hat nichts
  gespeichert.
- **`MEM0_INFER=true`:** Mem0 kann Fakten umschreiben oder zusammenführen. Die Verknüpfung enthält dann
  die IDs, die Mem0 für dieses Hinzufügen gemeldet hat (`id1,id2`); eine Erinnerung, die Mem0 später mit
  anderen Fakten zusammenführt, wird als Ganzes gelöscht.
- **Erinnerungen aus Gesprächsrunden** haben keinen Mercury-Fakt dahinter; nur Vergessen per Text
  entfernt sie.

## Telemetrie

Das `mem0ai`-SDK sendet Nutzungstelemetrie (PostHog), außer bei `MEM0_TELEMETRY=false`. Dieses Plugin
nutzt das SDK nicht. Der selbst gehostete Server baut auf der Mem0-Bibliothek auf; setzen Sie
`MEM0_TELEMETRY=false` daher auch in der Umgebung des Servers, wenn Sie sie dort abschalten wollen.

## Fehlerbehebung

- `ssrf_blocked ... (self-hosted provider? set memory.external.allowPrivateNetworks: true)`: siehe oben.
- `HTTP 401`: falscher oder fehlender `MEM0_API_KEY` (oss: `X-API-Key`; platform: ein Platform-API-Schlüssel).
- `failed: ... (ECONNREFUSED)`: unter `MEM0_BASE_URL` lauscht nichts; Port prüfen (8888 oder 8000).
- `mem0 platform: MEM0_API_KEY is not set`: der Platform-Modus braucht immer einen Schlüssel.
- `timed out after 5000 ms` als letzter Fehler in `status`: LLM oder Embedder des Servers sind langsam;
  `memory.external.timeoutMs` erhöhen (30000 funktionierte im Live-Test).
- Recall findet nichts, obwohl `links` wächst: der Server erreicht seinen Embedder nicht. Prüfen Sie das
  Log des Mem0-Servers und dessen `OPENAI_API_KEY` / `OPENAI_BASE_URL`.
- `forget "<text>"` zeigt `{"removed": 0}`: die Zahl zählt nur lokale Fakten; passende Mem0-Erinnerungen
  werden trotzdem gelöscht (im Mem0-Log nach `DELETE /memories/<id>` sehen).

API-Referenzen: https://docs.mem0.ai/open-source/features/rest-api (selbst gehostet) und
https://docs.mem0.ai/api-reference/memory/add-memories (Platform).
