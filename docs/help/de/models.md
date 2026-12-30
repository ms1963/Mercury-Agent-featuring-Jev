# Modelle, Router & Budgets

Modell-IDs haben die Form `provider/model` (z. B. `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4`,
`ollama/llama3.1`, `mock/echo`). Provider werden aktiv, sobald ihr API-Schlüssel gesetzt ist.

- **Router**: wählt pro Aufgabe ein Modell anhand der Schwierigkeit (Jev-Urteil oder Heuristiken) und der Stufen in `router`.
- **Budgets**: tägliche/monatliche Kosten- und Token-Grenzen pro Benutzer oder global (`budgets.manage`). Bei Budgetüberschreitung → Ausweichmodell oder Ablehnung.
- **Jev** (`typesafe/jev-1.16` via OpenRouter): das Entscheidungsmodell, das für Routing, Injection-Prüfungen, Freigaben, Gateway-Triage und Reflexion verwendet wird. Aktiv, sobald Mercury einen OpenRouter-Schlüssel hat (`decision.provider: auto`): entweder `OPENROUTER_API_KEY` oder den Schlüssel eines im LLM-Panel eingetragenen OpenRouter-Providers (ohne Neustart); andernfalls greift Mercury auf das konfigurierte LLM zurück und schließlich auf einen Mock-Richter.

## Modelle in der Weboberfläche hinzufügen, bearbeiten und löschen

Admins verwalten Modelle im Bereich **LLM**. "Modell hinzufügen" legt ein Modell und seinen Provider an
(Provider-ID, Typ, Modell-ID, Basis-URL, Anzeigename, Umgebungsvariable für den API-Schlüssel oder ein
Schlüssel im Klartext). Alle dort oder in `config.yaml` unter `llm.models` /
`llm.providers` eingetragenen Modelle und Provider haben die Schaltflächen **Bearbeiten** und **Löschen**:

- **Bearbeiten** ändert die Modell-ID (beim Umbenennen bleibt das Modell aktiv, Standard- und
  Fallback-Einträge werden angepasst), den Anzeigenamen, das Kontextfenster, die maximalen
  Ausgabe-Token, Tools/Vision, Qualität und Preise sowie die Provider-Einstellungen. Provider-Einstellungen (Typ, Basis-URL, API-Schlüssel) gelten für alle Modelle
  dieses Providers.
- Der API-Schlüssel wird nie angezeigt. Ein leeres Feld behält ihn; das Kontrollkästchen entfernt ihn.
- **Das aktive Modell kann nicht gelöscht werden.** Ebenso wenig das konfigurierte Standardmodell oder
  ein Modell in der Fallback- oder Routing-Kette; wechseln oder entfernen Sie es dort zuerst. Ein Provider,
  der noch verwendet wird, kann nicht gelöscht werden.
- Eingebaute Modelle und Modelle aus einem Umgebungsschlüssel sind schreibgeschützt. Um einem davon eigene
  Einstellungen zu geben, wählen Sie "Modell hinzufügen" und geben denselben Anbieter und Modellnamen ein.

## Kontextfenster, Ausgabegrenze und Temperatur

- **Kontextfenster**: So viele Token dürfen Frage, Verlauf und Antwort zusammen belegen. Mercury fasst ältere
  Nachrichten zusammen, sobald ein Chat drei Viertel davon erreicht (`agent.compression.threshold`); ein zu
  kleiner Wert lässt es also früh vergessen. Ein Wert über der wahren Größe des Modells führt zu Fehlern. Bei
  Ollama wird die wahre Größe in Ollama eingestellt (`OLLAMA_CONTEXT_LENGTH` oder `PARAMETER num_ctx` in
  einem Modelfile).
- **Maximale Ausgabe-Token**: So lang darf eine Antwort werden. Leer bedeutet, dass der Anbieter entscheidet;
  bei Anthropic verlangt Mercury dann das Maximum des Modells. Bei Modellen, die vor der Antwort nachdenken,
  zählt auch das Nachdenken. Der Wert muss kleiner sein als das Kontextfenster.
- Eine Antwort, die an der Grenze endet, sagt das unter ihrem Text. Schreiben Sie "weiter" für den Rest, oder
  erhöhen Sie die Grenze.
- **Temperatur und weitere Einstellungen** gehören in `params` des Modells in `config.yaml`. Sie werden mit
  jeder Anfrage an dieses Modell gesendet:

```yaml
llm:
  models:
    - id: openrouter/openai/gpt-4o-mini
      contextWindow: 128000
      maxOutputTokens: 16000
      params:
        temperature: 0.3      # null = keine senden, für Modelle, die sie ablehnen
        top_p: 0.9            # jedes andere Feld der Provider-API, unverändert
```

Mit den Preisen `costPer1MInput`, `costPer1MOutput` und `costPer1MCached` (US-Dollar für eine Million Tokens) rechnen Budgets und
die Preisangabe unter einer Antwort. Eingabe aus dem Cache ist Text, den der Anbieter noch vom Schritt davor hatte; sie kostet weniger.
Mercury ordnet seine Anfragen so an, dass lange Arbeit an einem Projekt diesen Cache nutzt. Ohne `costPer1MCached` rechnet Mercury
bei Claude mit einem Zehntel des Eingabepreises und bei anderen Modellen mit dem vollen Preis.

`max_tokens` in `params` bedeutet dasselbe wie `maxOutputTokens`; steht beides da, zählt `maxOutputTokens`.
Ohne Temperatur des Modells gilt `agent.temperature`. Felder, die Mercury selbst setzt (etwa `model`,
`messages` oder `stream`), ignoriert es und schreibt eine Warnung ins Protokoll.

## Siehe auch

- **`mercury help fallback`** — automatische Anbieter-/Modell-Fallback-Kette (`llm.fallback`): beim
  Ausfall des primären Modells der Reihe nach das nächste Modell probieren.
- **`mercury help route`** — kriterienbasierte Modellauswahl (`llm.routing`): pro Anfrage ein Modell
  anhand von Tags wählen (general, code, reasoning, fast, cheap, vision, local, private).
