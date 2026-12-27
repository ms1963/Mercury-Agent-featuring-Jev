# Lernen aus Läufen

Mercury kann aus seinen eigenen abgeschlossenen Läufen lernen. Das Lern-Subsystem ist
**standardmäßig an** (`learning.enabled: true`; mit `false` schalten Sie es aus) und jeder Teil greift bei zu wenig Daten elegant
auf Fallbacks zurück.

Es leistet vier Dinge:

- **Erfahrungshinweise** — zu Beginn eines Laufs sucht es nach einem ähnlichen früheren
  *erfolgreichen* Lauf und fügt einen kurzen Hinweis in den Kontext des Agenten ein. Gibt es keinen
  ähnlichen Lauf, gibt es keinen Hinweis (nichts wird erzwungen).
- **Automatisch abgestimmtes Routing** — es zeichnet Erfolgsquoten pro (Schwierigkeitsklasse,
  Modell) auf und führt sie an den Modell-Router zurück. Der Router bevorzugt ein gelerntes Modell
  erst, wenn genügend Stichproben (`routing.minSamples`) über `routing.minSuccessRate` vorliegen;
  andernfalls greift er auf die Ökonomie zurück. Eine durch Lernen angepasste Entscheidung wird mit
  `adjustedByLearning` gekennzeichnet.
- **Fehler-Playbooks** — wiederkehrende Fehlersignaturen und die später erfolgreiche Behebung werden
  gespeichert, sodass bekannte Fehler vermieden werden können.
- **Werkzeugfehler** — fehlgeschlagene Aufrufe werden je Werkzeug und Ursache gezählt, zusammen mit dem, was
  half. Die vier häufigsten kommen in den Prompt, zum Beispiel „`write_file` scheiterte, weil die Datei nicht
  gelesen war: zuerst `read_file` aufrufen".

Ein schlecht bewerteter Lauf zählt nicht als Erfolg. Das Lernen selbst braucht keinen Modellaufruf.

## CLI

- `mercury learn stats [bucket]` — beobachtete Routing-Erfolgsquoten (mit `--json`).
- `mercury learn hints <task...>` — Vorschau des Hinweises, der für eine Aufgabe eingefügt würde.
- `mercury learn playbooks` — aufgezeichnete Fehler-Playbooks und ihre Behebungen.

## Konfiguration

```yaml
learning:
  enabled: true             # Hauptschalter
  hints:    { enabled: true, maxExamples: 1, minSimilarity: 0.15, lookback: 50 }
  routing:  { enabled: true, minSamples: 5, minSuccessRate: 0.5 }
  playbooks:{ enabled: true, minOccurrences: 2, minSimilarity: 0.2 }
```

Das Web-UI-Panel **Lernen** (Admin) zeigt den aktuellen Status, die wiederkehrenden Werkzeugfehler, die Tabelle
des automatisch abgestimmten Routings und die Fehler-Playbooks.
