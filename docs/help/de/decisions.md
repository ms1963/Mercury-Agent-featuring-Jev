# Entscheidungen (Jev)

Die Entscheidungsschicht von Mercury beantwortet während eines Laufs kleine, strukturierte Fragen:
Ist diese Eingabe eine Prompt-Injection, soll dieser sensible Aufruf geprüft werden, welches Modell
passt zur Aufgabe, soll ein fehlgeschlagener Schritt wiederholt werden. Die Anbieterkette legt
`decision.provider` fest (`jev`, `llm` oder `mock`). Fällt ein Anbieter aus, antwortet der nächste in der
Kette (der Mock-Anbieter ist immer der letzte).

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

- Guardrails: `classifyInjection` auf Benutzereingaben und seit v5.12.0 auch auf **nicht
  vertrauenswürdige Tool-Ausgaben** (Web, MCP, ...). `security.injection.toolOutput`: `block`
  (Standard) | `warn` | `off`. Ergebnisse werden zwischengespeichert.
- Freigaben: die intelligente Prüfung für sensible Tools, die nicht GRÜN markiert sind (siehe
  `/help tools`).
- Router: Jev wählt das Modell nur bei `router.enabled: true`, `router.useDecisions: true` und
  mindestens zwei echten (Nicht-Mock-)Kandidatenmodellen.
- Reflexion: `shouldRetry` entscheidet, ob ein fehlgeschlagener Schritt wiederholt wird
  (Ereignis `reflexion.retry`).

Siehe auch: `docs/PROVIDERS.md`, `/help models`, `/help security`.
