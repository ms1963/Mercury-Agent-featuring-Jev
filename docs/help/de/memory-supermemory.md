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

### Getestetes Setup: lokales Supermemory mit OpenRouter

Dieses Setup hat den Live-Test vom 2026-12-19 für Merken, Recall, Vergessen per ID,
Rundensynchronisation, Prefetch und `supermemory_profile` bestanden. Das Vergessen per Text scheiterte auf
der Serverseite (siehe Vergessen und seine Grenzen weiter unten).

1. Lokalen Server installieren (im Test Version 0.0.9): `npx -y supermemory@latest local install`.
2. `supermemory-server` mit einem OpenAI-kompatiblen LLM starten, das auf OpenRouter zeigt. Der Test
   setzte diese Variablen in der Umgebung des Servers (in einer Datei mit `chmod 600` ablegen, nie in
   Mercurys `config.yaml`):

   ```
   OPENAI_API_KEY=<Ihr OpenRouter-Schlüssel>
   OPENAI_BASE_URL=https://openrouter.ai/api/v1
   OPENAI_MODEL=openai/gpt-4o-mini
   OPENAI_FAST_MODEL=openai/gpt-4o-mini
   OPENAI_TEXT_MODEL=openai/gpt-4o-mini
   SUPERMEMORY_DATA_DIR=<ein privater Ordner>     # Standard ~/.supermemory
   PORT=6767
   ```

   Die Embeddings laufen lokal (`Xenova/bge-base-en-v1.5`), OpenRouter bedient also nur die LLM-Aufrufe.
   Den erzeugten API-Schlüssel schreibt der Server in die Datei `api-key` in seinem Datenordner.
3. Auf Mercury-Seite in `~/.mercury/.env`: `SUPERMEMORY_BASE_URL=http://localhost:6767` und
   `SUPERMEMORY_API_KEY=<Inhalt der Datei api-key>`. In `config.yaml`:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true
       timeoutMs: 60000
   ```

4. `mercury plugins install memory-supermemory`, `mercury memory provider use supermemory`, Mercury neu
   starten, dann `mercury memory provider status` (erwartet: `"supermemory" ACTIVE` und `Health: OK`; im
   Test etwa 50 ms).

Eine direkte Suche im Namespace fand den gemerkten Fakt. `mercury memory recall` zeigte danach nur den
lokalen Fakt, weil die Supermemory-Kopie die ID des Fakts trägt und mit ihm zusammengeführt wird.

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

### Wann neue Erinnerungen auftauchen

Supermemory extrahiert Erinnerungen im Hintergrund und sammelt Dokumente im Standardmodus **dynamic**
zunächst in Stapeln. Ein Stapel wird verarbeitet, sobald er etwa 10.000 Tokens erreicht oder sein ältestes
Dokument 15 Minuten alt ist. Im Live-Test war eine synchronisierte Gesprächsrunde nach 20 Sekunden als roher
Dokumentabschnitt durchsuchbar, die daraus extrahierten Erinnerungen (und das daraus gebaute Profil)
erschienen aber erst etwa 16 Minuten später. In der Zwischenzeit fand der Recall die Runde über ihren rohen
Abschnitt, den der Suchmodus `hybrid` einschließt. Mit `SUPERMEMORY_SEARCH_MODE=memories` werden nur
extrahierte Erinnerungen durchsucht; eine neue Runde taucht dann erst nach der Verarbeitung ihres Stapels
auf.

In diesem Stapelmodus kann eine Erinnerung die Metadaten eines anderen Dokuments desselben Stapels tragen.
Im Test trugen zwei aus einem gemerkten Fakt extrahierte Erinnerungen die Metadaten einer synchronisierten
Runde, sodass Mercury sie nicht dem Fakt zuordnen konnte. Sie erscheinen trotzdem im Recall, als eigene
Supermemory-Treffer.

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

**Bekanntes Problem: Vergessen per Text scheitert mit supermemory-server 0.0.9 und einem
OpenAI-kompatiblen LLM.** Im Live-Test mit OpenRouter antwortete der Aufruf für semantisches Vergessen mit
HTTP 500 `{"error":"Failed to forget memories"}`; die passenden Erinnerungen blieben in Suche und Profil.
Mercury entfernte trotzdem den lokalen Fakt und löschte das Dokument des Fakts, protokollierte
`warn memory provider error ... op forget` und zählte den Fehler **nicht** unter `errors` in
`mercury memory provider status`. Die Ursache liegt im Server: er verlangt vom LLM ein JSON-Objekt, ohne im
Prompt "json" zu erwähnen, was OpenAI-Modelle ablehnen, und auch sein Ausweichweg für diesen Fall scheitert.
Ein Gemini-Modell half nicht (es antwortete im falschen Format). Bis der Server korrigiert ist:

- Fakten per ID vergessen (`mercury memory forget <id>`); das löscht das Dokument des Fakts und
  funktioniert;
- übrig gebliebene Erinnerungen in der Supermemory-Konsole oder über die Supermemory-API entfernen;
- im Mercury-Log auf Warnungen mit `op forget` achten, nicht nur auf die Zähler im Status.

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
- `forget "<Text>"` protokolliert `warn memory provider error ... op forget` mit `HTTP 500`: das bekannte
  Serverproblem oben; stattdessen per ID vergessen.
- Eine synchronisierte Runde oder ein neuer Fakt fehlt noch im Profil oder in der Suche `memories`: auf den
  Stapel warten (bis etwa 15 Minuten, siehe Wann neue Erinnerungen auftauchen).

API-Referenz: https://supermemory.ai/docs/migration/api-v5 und https://api.supermemory.ai/v5/openapi;
Selbst-Hosting: https://supermemory.ai/docs/self-hosting/quickstart.
