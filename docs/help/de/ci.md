# Mercury auf einem Build-Server

`mercury code --ci "<Aufgabe>"` erledigt eine Aufgabe ohne einen Menschen, für GitHub Actions, GitLab oder ein Skript. Es fragt nie: Ein
Schritt, der Ihre Antwort bräuchte, wird abgelehnt, und Mercury macht ohne ihn weiter. Es arbeitet wie im Modus Auto; mit `--plan` liest es nur.

## Exit-Codes

| Code | Bedeutung |
|---|---|
| 0 | Fertig. Geänderter Code hat seine Prüfungen bestanden, oder es wurde nichts geändert. |
| 1 | Ein Fehler, zum Beispiel ein fehlender Schlüssel oder eine falsche Option. |
| 2 | Eine Prüfung schlug fehl, oder geänderter Code wurde nicht geprüft. `--allow-unchecked` lässt das Zweite gelten. |
| 3 | Eine Grenze wurde erreicht. Die Antwort sagt, was fehlt. |
| 130, 143 | Von außen beendet. |

## Optionen

- Die Aufgabe: Wörter, `--task-file <Datei>`, `--stdin` oder mehreres zusammen, zum Beispiel `git diff | mercury code --ci --plan --stdin "Prüfe diese Änderung"`.
- Grenzen: `--max-steps`, `--max-minutes`, `--max-tokens`, `--max-cost` (Dollar, nur bei Modellen mit bekanntem Preis). Subagenten zählen mit.
- `--json` schreibt ein JSON-Objekt je Zeile: `start`, `text`, `step`, `step.end`, `refused` und am Ende `result` mit Antwort, Dateien, Prüfungen und Exit-Code.
- Ohne `--json` steht nur die Antwort in der Standardausgabe, die Schritte stehen in der Fehlerausgabe.
- `--model`, `--folder` und `--session` gelten wie sonst.

## Beispiel für GitHub Actions

```yaml
name: Mercury
on: workflow_dispatch
jobs:
  fix:
    runs-on: ubuntu-latest
    permissions: { contents: write, pull-requests: write }
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: 22 }
      - run: npm ci
      - run: npm install -g mercury-agent-featuring-jev
      - run: mercury code --ci --max-minutes 20 "The tests fail. Find out why and repair it." > report.md
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          MERCURY_MODEL: anthropic/claude-sonnet-4-5
          MERCURY__tools__terminal__backend: local
          MERCURY__tools__executeCode__backend: host
```

Eine Build-Maschine wird nach dem Lauf weggeworfen, deshalb laufen Befehle mit den letzten beiden Zeilen direkt auf ihr. Auf dem eigenen Rechner lassen Sie sie weg.
