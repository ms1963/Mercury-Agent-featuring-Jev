# Modelle, Router & Budgets

Modell-IDs haben die Form `provider/model` (z. B. `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4`,
`ollama/llama3.1`, `mock/echo`). Provider werden aktiv, sobald ihr API-Schlüssel gesetzt ist.

- **Router**: wählt pro Aufgabe ein Modell anhand der Schwierigkeit (Jev-Urteil oder Heuristiken) und der Stufen in `router`.
- **Budgets**: tägliche/monatliche Kosten- und Token-Grenzen pro Benutzer oder global (`budgets.manage`). Bei Budgetüberschreitung → Ausweichmodell oder Ablehnung.
- **Jev** (`typesafe/jev-1.13` via OpenRouter): das Entscheidungsmodell, das für Routing, Injection-Prüfungen, Freigaben, Gateway-Triage und Reflexion verwendet wird. Aktiv, sobald Mercury einen OpenRouter-Schlüssel hat (`decision.provider: auto`): entweder `OPENROUTER_API_KEY` oder den Schlüssel eines im LLM-Panel eingetragenen OpenRouter-Providers (neu in v5.20.0, ohne Neustart); andernfalls greift Mercury auf das konfigurierte LLM zurück und schließlich auf einen Mock-Richter.

## Modelle in der Weboberfläche hinzufügen, bearbeiten und löschen

Admins verwalten Modelle im Bereich **LLM**. "Modell hinzufügen" legt ein Modell und seinen Provider an
(Provider-ID, Typ, Modell-ID, Basis-URL, Anzeigename, Umgebungsvariable für den API-Schlüssel oder ein
Schlüssel im Klartext). Seit v5.17.0 haben alle dort oder in `config.yaml` unter `llm.models` /
`llm.providers` eingetragenen Modelle und Provider die Schaltflächen **Bearbeiten** und **Löschen**:

- **Bearbeiten** ändert die Modell-ID (beim Umbenennen bleibt das Modell aktiv, Standard- und
  Fallback-Einträge werden angepasst), den Anzeigenamen, das Kontextfenster, Tools/Vision und die
  Provider-Einstellungen. Provider-Einstellungen (Typ, Basis-URL, API-Schlüssel) gelten für alle Modelle
  dieses Providers.
- Der API-Schlüssel wird nie angezeigt. Ein leeres Feld behält ihn; das Kontrollkästchen entfernt ihn.
- **Das aktive Modell kann nicht gelöscht werden.** Ebenso wenig das konfigurierte Standardmodell oder
  ein Modell in der Fallback- oder Routing-Kette; wechseln oder entfernen Sie es dort zuerst. Ein Provider,
  der noch verwendet wird, kann nicht gelöscht werden.
- Eingebaute Modelle und Modelle aus einem Umgebungsschlüssel sind schreibgeschützt.

## Siehe auch

- **`mercury help fallback`** — automatische Anbieter-/Modell-Fallback-Kette (`llm.fallback`): beim
  Ausfall des primären Modells der Reihe nach das nächste Modell probieren.
- **`mercury help route`** — kriterienbasierte Modellauswahl (`llm.routing`): pro Anfrage ein Modell
  anhand von Tags wählen (general, code, reasoning, fast, cheap, vision, local, private).
