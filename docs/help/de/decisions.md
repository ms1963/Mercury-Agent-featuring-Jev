# Entscheidungen (Jev)

Die Entscheidungsschicht von Mercury beantwortet während eines Laufs kleine, strukturierte Fragen:
Ist diese Eingabe eine Prompt-Injection, soll dieser sensible Aufruf geprüft werden, welches Modell
passt zur Aufgabe, soll ein fehlgeschlagener Schritt wiederholt werden. `decision.provider` legt fest,
wer antwortet:

- `auto` (Standard): Jev, wenn Mercury einen OpenRouter-Schlüssel hat. Fällt Jev aus, antwortet Ihr LLM.
- `jev`: nur Jev. Fällt Jev aus, antwortet niemand sonst.
- `llm`: nur Ihr LLM.

Als Ausfall zählen eine Zeitüberschreitung und ein Fehler, aber auch eine Antwort, die die Frage
ablehnt, fehlt oder nicht zur Frage passt.

## Wird Jev wirklich benutzt?

- `mercury decisions status` (Admin), `GET /api/decisions/status` oder **Einstellungen →
  Entscheidungsschicht (Jev)** zeigen:
  - den aktiven Anbieter und die Kette;
  - ob die Variable für den Jev-API-Schlüssel gesetzt ist (der Wert wird nie angezeigt) und das
    Jev-Modell;
  - wann Jev zuletzt geantwortet hat;
  - die Entscheidungen der letzten 24 h nach Anbieter;
  - die letzten Fallbacks.
- `mercury decisions check` / `POST /api/decisions/check` treffen **eine echte Jev-Entscheidung und
  eine echte Chat-Antwort** und melden für jede: ok oder fehlgeschlagen, Latenz und Anbieter/Modell.
- Jeder Fallback weg von Jev schreibt eine Warnung ins Log (höchstens alle 30 s) und wird auf dem
  Event-Bus als `decision.fallback` veröffentlicht.

## Wo Jev eingesetzt wird

- Guardrails: verdächtige oder nicht vertrauenswürdige Nachrichten und **nicht vertrauenswürdige
  Tool-Ausgaben** (Web, MCP, ...) werden auf Prompt-Injection geprüft. Siehe den nächsten Abschnitt.
- Freigaben: die intelligente Prüfung für sensible Tools, die nicht GRÜN markiert sind (siehe
  `/help tools`).
- Router: Jev wählt das Modell nur bei `router.enabled: true`, `router.useDecisions: true` und
  mindestens zwei echten (Nicht-Mock-)Kandidatenmodellen.
- Reflexion: `shouldRetry` entscheidet, ob ein fehlgeschlagener Schritt wiederholt wird
  (Ereignis `reflexion.retry`).

## So werden nicht vertrauenswürdige Inhalte geprüft

- Der ganze Text wird geprüft. Langer Text wird in Stücke von 6.000 Zeichen geteilt, die sich um 1.000
  Zeichen überlappen. Bis zu vier Stücke werden gleichzeitig geprüft, und der höchste Wert zählt. Eine
  Tool-Ausgabe von 20.000 Zeichen braucht vier Entscheidungsaufrufe.
- `security.injection.toolOutput` legt fest, was geschieht, wenn der Wert
  `decision.thresholds.injection` (0,7) erreicht oder kein Anbieter eine brauchbare Antwort gab:
  - `block` (Standard): Das Modell bekommt den Inhalt nicht, und die Antwort nennt den Grund.
  - `warn`: Das Modell bekommt den Inhalt mit einer Warnung.
  - `off`: Die Entscheidungsschicht prüft Tool-Ausgaben nicht.
- Auch Fehlertexte werden geprüft, zum Beispiel eine 404-Seite oder die Fehlermeldung eines MCP-Servers.
  Wird ein Fehlertext zurückgehalten, erfährt das Modell trotzdem, dass der Aufruf fehlgeschlagen ist, und
  falls bekannt den HTTP-Status, den Exit-Code oder den Fehlercode. Texte, die Mercury selbst geschrieben
  hat, etwa "No such file", werden nicht geprüft.
- Eine nicht vertrauenswürdige Nachricht, zum Beispiel von einer Chat-Plattform, wird nicht verarbeitet,
  wenn sie nicht geprüft werden konnte.
- Die Werte gelten für den Rest des Laufs. Eine fehlgeschlagene Prüfung wird beim nächsten Mal wiederholt.

**Ein harmloser Inhalt wird zurückgehalten?** Steht in der Meldung, dass er nicht geprüft werden konnte
("could not be checked"), hat die Entscheidungsschicht ein Problem. `mercury decisions check` zeigt es.
Bei `decision.provider: jev` stellen Sie auf `auto` um, damit Ihr LLM einspringt, wenn Jev nicht
erreichbar ist.

Siehe auch: `docs/INSTALL_GUIDE.md`, `/help models`, `/help security`.
