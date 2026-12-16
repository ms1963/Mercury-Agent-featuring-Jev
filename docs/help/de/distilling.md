# Skills destillieren

Beim Destillieren („Distilling“) macht Mercury aus eigenen erfolgreichen Läufen wiederverwendbare
**Skills**. Nach einem Lauf, der zwei oder mehr Tools verwendet hat und gut lief, verallgemeinert der
Destillierer die konkrete Tool-Abfolge zu einem parametrisierten Skill (konkrete Argumente werden zu
`{Platzhaltern}`). Freigegebene Skills werden danach mit neuen Aufgaben abgeglichen und dem Planer
als „Proven skill“-Hinweis angeboten, sodass ein einmal erfolgreicher Weg wiederverwendet statt neu
gefunden wird.

Destillieren ist **standardmäßig aus** (`skills.distill.enabled: false`). Es wird nichts destilliert,
abgeglichen oder eingefügt, bevor du es einschaltest.

## So führst du Aufgaben mit aktiviertem Destillieren aus

Wähle eine der Möglichkeiten — alle setzen denselben Schalter `skills.distill.enabled`:

- **Konfigurationsdatei** — in `~/.mercury/config.yaml` ergänzen (Schlüssel siehe unten) und neu
  starten:

  ```yaml
  skills:
    distill:
      enabled: true
  ```

- **CLI** — `mercury skills distill on` (speichert die Konfiguration; wirkt beim nächsten Lauf).
  Prüfen mit `mercury skills distill status`, ausschalten mit `mercury skills distill off`.

- **Web-UI** — das Panel **Distilled Skills** (Admin) öffnen und auf **Enable** klicken. Das
  speichert die Konfiguration und startet den Destillierer sofort — ohne Neustart.

Sobald es aktiviert ist, **führe Aufgaben einfach normal aus** — `mercury chat`, `mercury "<Aufgabe>"`,
der Web-Chat, ein Zeitplan oder ein Workflow. Der Destillierer läuft im Hintergrund, wenn ein Lauf
endet: Ein geeigneter, erfolgreicher Lauf (mindestens `minToolCalls` Tool-Aufrufe) erzeugt einen
Skill oder erhöht dessen Version. Ein 👍 (positives Feedback) für einen Lauf markiert ihn ebenfalls
zum Destillieren.

Neue Skills sind zunächst **ausstehend** („pending“) und werden erst nach Freigabe abgeglichen (im
Panel Distilled Skills oder automatisch bei `autoApprove: true`).

## Konfigurationsschlüssel

```yaml
skills:
  distill:
    enabled: false            # Hauptschalter — den schaltest du ein
    autoApprove: false        # neu destillierte Skills automatisch freigeben (sonst bleiben sie pending)
    minToolCalls: 2           # ein Lauf braucht mindestens so viele Tool-Aufrufe, um infrage zu kommen
    matchMinSimilarity: 0.3   # wie ähnlich eine Aufgabe sein muss, um einen Skill als Hinweis zu nutzen
    dedupMinSimilarity: 0.6   # ähnliche Läufe erhöhen die Version eines Skills statt einen neuen anzulegen
    minRunsBeforeRetire: 5    # Nutzungen, bevor das automatische Ausmustern greifen kann
    retireBelowSuccessRate: 0.5  # einen Skill ausmustern, dessen Erfolgsquote darunter fällt
    maxSkills: 500            # Obergrenze gespeicherter destillierter Skills
```

## CLI

- `mercury skills distill status` — zeigt, ob Destillieren an ist, samt der wichtigsten Schwellen
  (`--json`).
- `mercury skills distill on` — Destillieren aktivieren (in der Konfigurationsdatei gespeichert).
- `mercury skills distill off` — Destillieren deaktivieren.

Das Web-Panel **Distilled Skills** zeigt den Status, erlaubt das Umschalten von Destillieren und
Auto-Freigabe und listet destillierte Skills mit ihren Freigabe-/Ausmusterungs-Steuerungen.

## Destillierte Skills bearbeiten und löschen (v5.12.0)

Admins können einen destillierten Skill umbenennen oder seinen Auslöser ändern
(`PATCH /api/distilled-skills/:id`, Web UI **Bearbeiten**,
`mercury skills distilled edit <id> --name n --trigger t`) und ihn löschen
(`DELETE /api/distilled-skills/:id`, `mercury skills distilled delete <id>`). Beides wird
protokolliert.
