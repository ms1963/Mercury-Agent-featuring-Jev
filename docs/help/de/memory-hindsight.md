# Hindsight als Speicher-Provider

Das mitgelieferte Plugin `memory-hindsight` spiegelt Mercurys Fakten nach
[Hindsight](https://github.com/vectorize-io/hindsight) und mischt Hindsights Recall in den von Mercury.
Hindsight legt die Erinnerungen jedes Nutzers in einer eigenen **Memory Bank** ab, extrahiert Fakten und
Entitäten mit einem LLM, verknüpft sie in einem Wissensgraphen und kann **reflektieren**: eine Frage
beantworten, indem es über die ganze Bank nachdenkt. Das Plugin nutzt reines HTTP und lädt kein
Hindsight-SDK.

Mercurys eigenes Gedächtnis bleibt die maßgebliche Quelle. Hindsight erhält nichts, solange Sie es nicht
auswählen, und alles, was es erhält, wird vorher bereinigt: Geheimnisse werden immer entfernt, PII
ebenfalls, solange `memory.external.redactPii` aktiv ist (Standard). Die allgemeinen Regeln stehen unter
`mercury help memory`.

## Installieren und auswählen

```
mercury plugins install memory-hindsight
# HINDSIGHT_*-Variablen in ~/.mercury/.env eintragen, Mercury neu starten, dann:
mercury memory provider use hindsight
mercury memory provider status        # Zustand, Fehler, Verknüpfungen, offene Löschungen
mercury memory provider off           # nichts mehr an Hindsight senden
```

## Umgebungsvariablen

| Variable | Standard | Bedeutung |
|---|---|---|
| `HINDSIGHT_BASE_URL` | `http://localhost:8888` | Adresse der Hindsight-API (Ihr Server oder die API-URL Ihrer Hindsight Cloud) |
| `HINDSIGHT_API_KEY` | leer | Wird als `Authorization: Bearer <key>` gesendet; nötig für Hindsight Cloud oder einen Server mit Authentifizierung |
| `HINDSIGHT_BANK_TEMPLATE` | `mercury-{userId}` | Bank-ID pro Mercury-Nutzer; muss `{userId}` enthalten. Andere Zeichen als Buchstaben, Ziffern, `.`, `_` und `-` in der Nutzer-ID werden zu `_` |
| `HINDSIGHT_BUDGET` | `mid` | Recall-Budget: `low`, `mid` oder `high` (mehr Budget = gründlichere, langsamere Suche) |

Der Schlüssel wird nur aus der Umgebung gelesen. Er landet nie in `config.yaml`, in Logs oder in
Fehlermeldungen.

## Hindsight betreiben

Am schnellsten geht es selbst gehostet mit dem Docker-Image samt eingebettetem PostgreSQL. Hindsight
braucht ein eigenes LLM mit strukturierter Ausgabe; `HINDSIGHT_API_LLM_PROVIDER` wählt es aus
(standardmäßig `openai`, außerdem unter anderem `openrouter`, `groq`, `ollama` und `anthropic`):

```
docker run -it --pull always --name hindsight --shm-size=1g -p 8888:8888 -p 9999:9999 \
  -e HINDSIGHT_API_LLM_API_KEY=$OPENAI_API_KEY \
  -v $HOME/.hindsight-docker:/home/hindsight/.pg0 \
  images.hindsight.ai/hindsight:latest
```

Die API lauscht auf Port 8888, die Weboberfläche auf 9999. Ein Server auf localhost oder im LAN wird vom
Egress-Schutz blockiert, bis Sie ihn erlauben:

```yaml
memory:
  external:
    provider: hindsight
    allowPrivateNetworks: true
    timeoutMs: 30000      # ein Schreibvorgang wartet auf Hindsights Faktenextraktion (ein LLM-Aufruf)
```

**Portkonflikt:** Der selbst gehostete Mem0-Server nutzt ebenfalls Port 8888. Um beide zu betreiben,
veröffentlichen Sie Hindsight auf einem anderen Port, zum Beispiel mit `-p 8889:8888`, und setzen
`HINDSIGHT_BASE_URL=http://localhost:8889`.

**Hindsight Cloud** bietet dieselbe API: setzen Sie `HINDSIGHT_BASE_URL` auf die API-URL Ihrer Cloud und
`HINDSIGHT_API_KEY` auf einen Cloud-Schlüssel, und erwägen Sie `memory.external.allowedHosts` mit diesem
Host.

### Getestetes Setup: Hindsight mit OpenRouter

Dieses Setup hat den Live-Test vom 2026-12-19 bestanden (Merken, Recall, Vergessen per ID und per Text,
Rundensynchronisation, Prefetch und `hindsight_reflect`). Es braucht Docker und einen OpenRouter-Schlüssel.

1. Legen Sie die Server-Einstellungen in eine private Datei, zum Beispiel `hindsight.env` (`chmod 600`):

   ```
   HINDSIGHT_API_LLM_PROVIDER=openrouter
   HINDSIGHT_API_LLM_MODEL=openai/gpt-4o-mini
   HINDSIGHT_API_LLM_API_KEY=<Ihr OpenRouter-Schlüssel>
   ```

2. Starten Sie den Container, nur von diesem Rechner aus erreichbar (Host-Port 8889 vermeidet den Konflikt
   mit Mem0):

   ```
   docker run -d --name hindsight --shm-size=1g -p 127.0.0.1:8889:8888 \
     --env-file hindsight.env -v $HOME/.hindsight-docker:/home/hindsight/.pg0 \
     images.hindsight.ai/hindsight:latest
   curl http://127.0.0.1:8889/health     # {"status":"healthy","database":"connected",...}
   ```

3. Auf Mercury-Seite: `HINDSIGHT_BASE_URL=http://127.0.0.1:8889` in `~/.mercury/.env` und in `config.yaml`:

   ```yaml
   memory:
     external:
       allowPrivateNetworks: true
       timeoutMs: 60000
   ```

4. `mercury plugins install memory-hindsight`, `mercury memory provider use hindsight`, Mercury neu
   starten, dann `mercury memory provider status` (erwartet: `"hindsight" ACTIVE` und `Health: OK`).

Im Test dauerte ein Merken etwa 5 s (Hindsights Extraktion etwa 3,7 s). Der Recall lieferte Hindsights
umformulierte Fassung ("User's favourite city for conferences is Lisbon.") neben dem lokalen Fakt, und
ein Vergessen entfernte das Dokument (danach antwortete Hindsight mit 404).

## Was Mercury sendet

- **Schreiben:** `POST /v1/default/banks/{bank}/memories` mit einem Eintrag: der Fakt als `content`,
  `context` (`mercury <kind>`), `document_id: mercury-fact-<Fakt-ID>`, Metadaten als Zeichenketten
  `{ source: "mercury", kind, mercury_fact }` und `async: false`. Der Aufruf kehrt erst zurück, wenn
  Hindsight die Fakten extrahiert hat, was einen LLM-Aufruf kostet; erhöhen Sie daher
  `memory.external.timeoutMs` (die Vorgabe von 5000 ms ist oft zu knapp). Eine Wiederholung ist
  unbedenklich: dieselbe `document_id` ersetzt die frühere Kopie.
- **Recall:** `POST /v1/default/banks/{bank}/memories/recall` mit `query` und `budget`. Jeder Treffer
  meldet seine `document_id` als ID, daher erkennt Mercury Hindsights Fassung eines Ihrer Fakten auch dann
  als Kopie des lokalen Fakts, wenn Hindsight ihn umformuliert hat. Eine Bank, die es noch nicht gibt
  (404), ist einfach leer: nur Schreibvorgänge legen eine Bank an.
- **Gesprächsrunden:** nur mit `memory.external.syncTurns: true` (standardmäßig aus). Jede Sitzung ist ein
  Dokument (`mercury-session-<Sitzungs-ID>`), das Runde für Runde wächst (`update_mode: append`, mit
  `async: true` in die Warteschlange gestellt); Hindsight extrahiert nur aus dem neuen Teil.
- **Zustand:** `GET /health` (prüft auch Hindsights Datenbank).

Standardmäßig speichert Hindsight die Fakten, die sein LLM extrahiert, nicht Ihren Text im Wortlaut. Für
wörtliche Speicherung starten Sie den Server mit `HINDSIGHT_API_RETAIN_EXTRACTION_MODE=verbatim`.

## Das Werkzeug hindsight_reflect

Das Plugin fügt das Agenten-Werkzeug `hindsight_reflect` hinzu (Toolset `memory`, Risiko moderat). Es
schickt eine Frage für den aktuellen Nutzer an `POST /v1/default/banks/{bank}/reflect` und gibt Hindsights
Antwort zurück oder meldet, dass Hindsight mangels Informationen keine Antwort gibt. Die Frage wird wie
jeder andere Provider-Aufruf bereinigt, und das Werkzeug verweigert die Arbeit, solange Hindsight nicht
der aktive Provider ist.

Reflect lässt auf dem Hindsight-Server ein LLM laufen, deshalb startet das Werkzeug **GELB**: jeder Aufruf
fragt nach Freigabe. Ein Admin kann das wie bei jedem Werkzeug ändern:

```
mercury tools state hindsight_reflect            # yellow (Standard)
mercury tools state hindsight_reflect green      # ohne Nachfrage ausführen
```

Wo niemand freigeben kann, wird ein GELBER Aufruf abgelehnt: in `mercury chat` auf der Kommandozeile
protokollierte der Live-Test `tool.denied` "no approver; gate rejected", und keine Anfrage erreichte
Hindsight. Nutzen Sie die Web-Oberfläche (sie zeigt die Freigabe-Abfrage) oder stellen Sie das Werkzeug
auf grün, wenn Sie ihm vertrauen. Auf grün beantwortete der Live-Test "what do you know about my family"
in etwa 6 s korrekt aus der Bank.

## Vergessen und seine Grenzen

Hindsight kennt keinen Aufruf, der eine einzelne Erinnerungseinheit löscht. Es löscht **Dokumente** (mit
allen daraus extrahierten Erinnerungseinheiten) und kann Erinnerungseinheiten **invalidieren**, also
archivieren und aus dem Recall heraushalten. Das Plugin nutzt beides:

- **Einen Fakt vergessen** (`mercury memory forget <id>`): Mercury löscht das Dokument des Fakts
  (`DELETE .../documents/mercury-fact-<id>`) und damit alle Erinnerungseinheiten, die Hindsight daraus
  extrahiert hat. Ein Dokument oder eine Bank, die es nicht mehr gibt (404), gilt als gelöscht. Ist
  Hindsight nicht erreichbar, bleibt die Löschung offen und wird beim Start und bei
  `mercury memory provider use hindsight` wiederholt.
- **Per Text vergessen:** Mercury ruft den Text per Recall ab und prüft jeden Treffer. Treffer aus
  Mercurys eigenen Fakt-Dokumenten werden mit ihrem Dokument gelöscht. Andere Treffer (synchronisierte
  Gesprächsrunden, Erinnerungen anderer Clients) werden **invalidiert**, nicht gelöscht: Hindsight
  behält sie archiviert, dort lassen sie sich wiederherstellen. Beobachtungen (Zusammenfassungen, die
  Hindsight aus mehreren Fakten bildet) lassen sich nicht invalidieren; Hindsight baut sie aus den
  verbleibenden Fakten neu auf. Das erreicht nur, was der Recall liefert.
- **Synchronisierte Gesprächsrunden** gehören zu einem Sitzungsdokument. Mercury löscht nie eine ganze
  Sitzung wegen eines passenden Fakts, sondern invalidiert nur die passenden Erinnerungseinheiten.
- Das Plugin nutzt nie die Aufrufe, die eine ganze Bank leeren oder löschen.

## Fehlerbehebung

- `ssrf_blocked ... (self-hosted provider? set memory.external.allowPrivateNetworks: true)`: siehe oben.
- `timed out after 5000 ms` beim Schreiben: `memory.external.timeoutMs` erhöhen; die Faktenextraktion
  kostet einen LLM-Aufruf.
- `HTTP 401`: falscher oder fehlender `HINDSIGHT_API_KEY`.
- `failed: ... (ECONNREFUSED)`: unter `HINDSIGHT_BASE_URL` lauscht nichts; Port prüfen (8888, oder 8889,
  wenn Sie ihn wegen Mem0 verlegt haben).
- Zustand `ok: false` mit `HTTP 503`: Hindsight läuft, erreicht aber seine Datenbank nicht.
- `hindsight_reflect` wird mit "no approver" abgelehnt: das Werkzeug ist GELB, und niemand konnte es
  freigeben (siehe oben).
- `forget "<Text>"` zeigt `{"removed": 0}`: die Zahl zählt nur lokale Fakten; passende Hindsight-Einheiten
  werden trotzdem invalidiert oder gelöscht (siehe Hindsight-Log).

API-Referenz: https://hindsight.ai/oss/openapi.json und https://hindsight.ai/oss/llms.txt.
