# Supermemory als Speicher-Provider

Das mitgelieferte Plugin `memory-supermemory` spiegelt Mercurys Fakten nach
[Supermemory](https://supermemory.ai) und mischt Supermemorys Suchergebnisse in den Recall von Mercury.
Supermemory macht aus jedem Dokument, das es erhält, Erinnerungen und ein Nutzerprofil, legt jeden Nutzer
in einem eigenen **Namespace** ab und durchsucht Erinnerungen und Dokumentabschnitte gemeinsam. Das Plugin
spricht die Supermemory-**API v5** über reines HTTP und lädt kein Supermemory-SDK.

Mercurys eigenes Gedächtnis bleibt die maßgebliche Quelle. Supermemory erhält nichts, solange Sie es
nicht auswählen, und alles, was es erhält, wird vorher bereinigt: Geheimnisse werden immer entfernt, PII
ebenfalls, solange `memory.external.redactPii` aktiv ist (Standard). Die allgemeinen Regeln stehen unter
`mercury help memory`.

## Installieren und auswählen

```
mercury plugins install memory-supermemory
# SUPERMEMORY_*-Variablen in ~/.mercury/.env eintragen, Mercury neu starten, dann:
mercury memory provider use supermemory
mercury memory provider status        # Zustand, Fehler, Verknüpfungen, offene Löschungen
mercury memory provider off           # nichts mehr an Supermemory senden
```

## Umgebungsvariablen

| Variable | Standard | Bedeutung |
|---|---|---|
| `SUPERMEMORY_BASE_URL` | `https://api.supermemory.ai` | Die Supermemory-API: die Cloud oder Ihr lokaler Server (`http://localhost:6767`) |
| `SUPERMEMORY_API_KEY` | leer (Pflicht) | Wird als `Authorization: Bearer <key>` gesendet. Ohne ihn meldet der Zustand den fehlenden Schlüssel, und es wird nichts gesendet |
| `SUPERMEMORY_NAMESPACE` | `mercury-{userId}` | Namespace pro Mercury-Nutzer; muss `{userId}` enthalten und darf drumherum nur Buchstaben, Ziffern, `_` und `-` verwenden. Andere Zeichen in der Nutzer-ID werden zu `_` |
| `SUPERMEMORY_SEARCH_MODE` | `hybrid` | `hybrid` (Erinnerungen und Dokumentabschnitte), `memories` (nur extrahierte Erinnerungen) oder `chunks` (nur rohe Dokumentabschnitte) |

Der Schlüssel wird nur aus der Umgebung gelesen. Er landet nie in `config.yaml`, in Logs oder in
Fehlermeldungen. Eine Namespace-Vorlage oder ein Suchmodus, mit dem Mercury nichts anfangen kann, hält das
Plugin beim Start mit einer klaren Meldung an.

## Cloud oder lokaler Server

**Cloud:** Legen Sie in der Supermemory-Konsole einen API-Schlüssel an und setzen Sie
`SUPERMEMORY_API_KEY`; die Standardadresse zeigt bereits auf die Cloud. Erwägen Sie
`memory.external.allowedHosts: [api.supermemory.ai]`.

**Lokaler Server:** `npx supermemory local` startet Supermemory auf Ihrem Rechner unter
`http://localhost:6767`. Beim ersten Start fragt er nach einem Schlüssel für einen LLM-Anbieter (OpenAI,
Anthropic, Gemini, Groq oder ein OpenAI-kompatibler Endpunkt wie Ollama) und erzeugt einen API-Schlüssel,
den er unter `~/.supermemory/` ablegt. Das Plugin braucht Serverversion 0.0.9 oder neuer; ältere lokale
Server sprechen nur die abgeschaltete API v3/v4 (`supermemory-server upgrade` aktualisiert sie). Ein
Server auf localhost oder im LAN wird vom Egress-Schutz blockiert, bis Sie ihn erlauben:

```yaml
memory:
  external:
    provider: supermemory
    allowPrivateNetworks: true
```

```
SUPERMEMORY_BASE_URL=http://localhost:6767
SUPERMEMORY_API_KEY=<der Schlüssel, den der lokale Server erzeugt hat>
```

**API-Version:** Supermemory v5 hat Container-Tags durch Namespaces und den Suchmodus `documents` durch
`chunks` ersetzt. Die APIs v3 und v4 wurden zum 2026-12-31 abgeschaltet (Organisationen, die seit
2026-12-12 angelegt wurden, erhalten dort bereits HTTP 410), daher nutzt das Plugin nur v5.

## Was Mercury sendet

- **Schreiben:** `POST /ns/{namespace}/document` mit dem Fakt als `content`, der Dokument-ID
  `mercury-fact-<Fakt-ID>` und den Metadaten `{ source: "mercury", mercury_doc, kind }`. Eine
  Wiederholung ist unbedenklich: dieselbe ID ersetzt die frühere Kopie. Supermemory verarbeitet das
  Dokument im Hintergrund.
- **Recall:** `POST /ns/{namespace}/search` mit `query`, `searchMode` und `limit`. Erinnerungen tragen die
  Metadaten des Dokuments, aus dem sie stammen; ein Treffer aus einem Ihrer Fakten meldet daher
  `mercury-fact-<id>` und wird als Kopie des lokalen Fakts erkannt. Ein Namespace, den es noch nicht gibt
  (404), ist einfach leer.
- **Gesprächsrunden:** nur mit `memory.external.syncTurns: true` (standardmäßig aus). Die API v5 kann
  nichts an ein Dokument anhängen, daher ist jede Runde ein eigenes Dokument
  (`mercury-turn-<Sitzungs-ID>-<Zeit>`) mit den Metadaten `{ source: "mercury", kind: "turn", session }`.
- **Zustand:** `GET /namespaces?limit=1` (prüft den Schlüssel und ob die API antwortet).

## Das Werkzeug supermemory_profile

Das Plugin fügt das Agenten-Werkzeug `supermemory_profile` hinzu (Toolset `memory`, Risiko sicher). Es
liest das Profil des aktuellen Nutzers über `POST /ns/{namespace}/profile` und gibt den **statischen**
Teil (dauerhafte Fakten) und den **dynamischen** Teil (aktueller Kontext) zurück oder meldet, dass
Supermemory noch kein Profil hat. Es liest nur, sendet keinen Nutzertext und verweigert die Arbeit,
solange Supermemory nicht der aktive Provider ist; deshalb startet es **GRÜN**. Ein Admin kann das wie bei
jedem Werkzeug ändern:

```
mercury tools state supermemory_profile           # green (Standard)
mercury tools state supermemory_profile yellow    # vor jedem Aufruf fragen
```

## Vergessen und seine Grenzen

- **Einen Fakt vergessen** (`mercury memory forget <id>`): Mercury löscht das Dokument des Fakts
  (`DELETE /ns/{namespace}/document` mit `ids: [mercury-fact-<id>]`) und damit die Erinnerungen, die
  Supermemory daraus extrahiert hat. Ein Dokument, das es nicht mehr gibt, gilt als gelöscht. Ein
  Dokument, das **noch verarbeitet wird**, lässt sich noch nicht löschen: die Löschung bleibt offen und
  wird beim Start und bei `mercury memory provider use supermemory` wiederholt, genau wie eine Löschung,
  die an einem nicht erreichbaren Supermemory gescheitert ist.
- **Per Text vergessen:** Mercury lässt Supermemory sein semantisches Vergessen als Probelauf ausführen
  (`DELETE /ns/{namespace}/memories/semantic` mit `dryRun: true`), behält nur die Kandidaten, deren Text
  das zu Vergessende enthält, und vergisst genau diese (`DELETE /ns/{namespace}/memories` mit ihren IDs).
  Supermemory blendet vergessene Erinnerungen aus Suche und Profil aus; die Dokumente, aus denen sie
  stammen, bleiben bis zu ihrer eigenen Löschung bestehen. Das erreicht nur die Kandidaten, die der
  Probelauf liefert.
- **Synchronisierte Gesprächsrunden** sind ein Dokument pro Runde ohne zugehörigen Mercury-Fakt; was
  Supermemory daraus extrahiert hat, erreicht daher nur das Vergessen per Text.
- Das Plugin löscht nie einen ganzen Namespace.

## Fehlerbehebung

- `supermemory: SUPERMEMORY_API_KEY is not set`: Schlüssel in `~/.mercury/.env` eintragen und Mercury neu
  starten.
- `ssrf_blocked ... (self-hosted provider? set memory.external.allowPrivateNetworks: true)`: siehe oben.
- `HTTP 401`: falscher Schlüssel, oder ein Cloud-Schlüssel gegen einen lokalen Server (oder umgekehrt).
- `HTTP 410`: ein alter lokaler Server, der nur v3/v4 spricht; `supermemory-server upgrade` ausführen.
- `supermemory could not delete ...: Document is still processing`: kurz warten; die offene Löschung wird
  automatisch wiederholt.
- `failed: ... (ECONNREFUSED)`: unter `SUPERMEMORY_BASE_URL` lauscht nichts; `npx supermemory local`
  starten oder den Port prüfen (6767).

API-Referenz: https://supermemory.ai/docs/migration/api-v5 und https://api.supermemory.ai/v5/openapi;
Selbst-Hosting: https://supermemory.ai/docs/self-hosting/quickstart.
