# Observability & Debugging

Jeder Lauf zeichnet eine vollständige Ereignis-Spur auf — LLM-Aufrufe, Tool-Aufrufe,
Routing-Entscheidungen, Schutzregeln, Freigaben und Subagenten — sodass du genau siehst, was
passiert ist, und schrittweise durchgehen kannst.

## Läufe untersuchen

- Web → **Runs**: Läufe mit Statusanzeige durchsehen (grün = abgeschlossen, rot = läuft, gelb =
  Fehler/blockiert, grau = gestoppt). Auf einen Lauf klicken, um Eingabe, Endergebnis, den
  Subagenten-Baum und den gesamten Ereignisfluss zu sehen.
- Web → **Observability/Debug** (Admin): Live-Ereignisse im Stream, aktuell angehaltene Läufe und das
  Audit-Protokoll der Schutzregel-/Freigabe-Entscheidungen.

## Haltepunkte & Einzelschritte

- Haltepunkte setzen, um **vor Tool-Aufrufen oder LLM-Aufrufen anzuhalten** — über `/debug` im Chat
  oder das Observability-Panel. Ein angehaltener Lauf wartet auf **Continue**, **Step** oder
  **Abort**.
- Nützlich, um zu bestätigen, welches Tool ein Lauf gleich aufruft, oder den Prompt vor einem teuren
  Modellaufruf zu prüfen.

## Über CLI / Metriken

- `mercury replay <runId>` gibt die aufgezeichnete Spur eines Laufs aus (`--json` für
  maschinenlesbare Ausgabe).
- `mercury help logs` behandelt Betriebsprotokolle; `/metrics` stellt Prometheus-Metriken bereit
  (Lauf-Zähler, Latenzen, Token-/Kostenzähler) zum Abgreifen.
- `mercury help prompt-size` hilft, überdimensionierte Prompts zu diagnostizieren; `mercury help
  journey` zeigt die Zeitleiste eines Laufs von Anfang bis Ende.

## Tipps

- Beginne bei der Runs-Spur des fehlgeschlagenen Laufs, finde das letzte erfolgreiche Ereignis und
  setze direkt danach einen Haltepunkt, um den fehlschlagenden Schritt zu beobachten.
