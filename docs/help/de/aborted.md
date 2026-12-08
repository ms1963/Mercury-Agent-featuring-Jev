# Abgebrochene Läufe

Ein Lauf stoppt aus mehreren Gründen, bevor er fertig ist — in allen Fällen bleibt die Sitzung
erhalten, sodass du nachsehen kannst, was passiert ist, und fortsetzen kannst.

## Was einen Lauf abbricht

- **Du stoppst ihn** — `/stop` im Chat, Schließen des Streams/Tabs oder `Strg-C` in der CLI.
- **Ein Budget ist erreicht** — eine tägliche/monatliche Token-/Kostengrenze pro Benutzer oder
  Modell (siehe `mercury help models`). Der Lauf endet mit einer Budgetmeldung statt mit einem
  Ergebnis.
- **Eine Schutzregel oder Freigabe wird abgelehnt** — ein blockierter Tool-Aufruf, eine abgelehnte
  Freigabe oder eine fehlgeschlagene Injection-Prüfung stoppt den Lauf an dieser Stelle.
- **Ein Debugger-Haltepunkt-Abbruch** — Anhalten eines Laufs im Observability-Panel und Wahl von
  *Abort*.
- **Ein nicht behebbarer Fehler** — der Anbieter/das Modell ist nicht verfügbar und es ist kein
  Fallback konfiguriert.

## Nach einem Abbruch

- Teilweise Ausgaben und die vollständige Ereignis-Spur bleiben in der Sitzung (Web → **Runs** zeigt
  den Status und wo er gestoppt ist).
- `/retry` (Chat) oder erneutes Senden der Aufgabe führt sie von vorn aus; der vorherige Kontext
  bleibt erhalten.
- Ein durch ein Budget gestoppter Lauf lässt sich fortsetzen, sobald das Budgetfenster zurückgesetzt
  oder die Grenze erhöht wird.

Die Statusanzeige des Laufs ist **grau** (gestoppt/abgebrochen) oder **gelb** (Fehler/blockiert) in
der Runs-Tabelle, sodass abgebrochene Läufe leicht von abgeschlossenen (grün) zu unterscheiden sind.
