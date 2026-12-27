# Skills destillieren

Beim Destillieren („Distilling") macht Mercury aus eigenen erfolgreichen Läufen wiederverwendbare
**Skills**. Nach einem Lauf, der zwei oder mehr Tools verwendet hat und gut lief, schreibt das Modell auf,
wie es ging: wann das Verfahren passt und wann nicht, was aus der Anfrage zu nehmen ist (mit Beispiel), die
Schritte mit Argumenten und Begründung, was zu vermeiden ist und wie man das Ergebnis prüft. Mercury vergleicht
den Text mit den Aufrufen des Laufs. Tools oder Argumente, die nicht vorkamen, werden abgelehnt, und Werte, die
nur zu dieser Anfrage gehören, werden zu Eingaben wie `{path}`.

Freigegebene Skills werden danach mit neuen Aufgaben abgeglichen und dem Modell als „Proven skill" gegeben, sodass
ein einmal erfolgreicher Weg wiederverwendet statt neu gefunden wird. Das Destillieren kostet einen
Modellaufruf je geeignetem Lauf.

Destillieren ist **standardmäßig an** (`skills.distill.enabled: true`), aber ein destillierter Skill wird
erst verwendet, wenn du ihn freigegeben hast. Neue Skills warten als **ausstehend** („pending"); ohne deine
Zustimmung erreicht nichts Destilliertes den Planer. Du kannst das Destillieren jederzeit ausschalten.

## Destillieren ein- oder ausschalten

Wähle eine der Möglichkeiten — alle setzen denselben Schalter `skills.distill.enabled`:

- **Konfigurationsdatei** — in `~/.mercury/config.yaml` ergänzen (Schlüssel siehe unten) und neu
  starten:

  ```yaml
  skills:
    distill:
      enabled: false          # true = an (die Voreinstellung)
  ```

- **CLI** — `mercury skills distill off` oder `mercury skills distill on` (speichert die
  Konfigurationsdatei; ein laufendes `mercury serve` übernimmt sie nach einem Neustart). Prüfen mit
  `mercury skills distill status`.

- **Web-UI** — das Panel **Distilled Skills** (Admin) öffnen und auf **Disable** oder **Enable** klicken.
  Das speichert die Konfiguration und stoppt oder startet den Destillierer sofort — ohne Neustart.

Solange das Destillieren an ist, **benutze Mercury einfach normal**. Der Destillierer arbeitet im Hintergrund des
laufenden Servers (`mercury serve`), wenn ein Lauf endet: Ein geeigneter, erfolgreicher Lauf (mindestens
`minToolCalls` Tool-Aufrufe) erzeugt einen Skill oder erhöht dessen Version. Läufe aus `mercury chat` im
Terminal prüft der Server später. Alte Skills, die nur Tool-Namen auflisten, werden nach und nach aus ihren
Läufen neu geschrieben oder ausgemustert. Ein 👍 (positives Feedback) für einen Lauf markiert ihn ebenfalls
zum Destillieren.

Neue Skills sind zunächst **ausstehend** („pending“) und werden erst nach Freigabe abgeglichen (im
Panel Distilled Skills oder automatisch bei `autoApprove: true`).

## Konfigurationsschlüssel

```yaml
skills:
  distill:
    enabled: true             # Hauptschalter (false schaltet das Destillieren aus)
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

## Destillierte Skills bearbeiten und löschen

Admins können einen destillierten Skill umbenennen oder seinen Auslöser ändern
(`PATCH /api/distilled-skills/:id`, Web UI **Bearbeiten**,
`mercury skills distilled edit <id> --name n --trigger t`) und ihn löschen
(`DELETE /api/distilled-skills/:id`, `mercury skills distilled delete <id>`). Beides wird
protokolliert.
