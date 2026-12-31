# Slash-Befehle

Befehle funktionieren in der CLI-REPL, im Web-Chat und auf jeder Chat-Plattform, mit den unten
genannten Ausnahmen für Chat-Apps (Telegram, Discord, Slack, ...).

| Befehl | Wirkung |
|---|---|
| /new, /reset | Eine neue Sitzung starten |
| /model [provider/model] | Modell dieser Sitzung anzeigen oder wechseln |
| /pattern [name] | Denkmuster (react, plan-execute, reflexion, …) |
| /personality [name] | Persona wechseln |
| /retry | Die letzte Benutzernachricht erneut ausführen |
| /undo | Den letzten Austausch entfernen (Web-Chat und CLI) |
| /stop | Den laufenden Agenten abbrechen |
| /compress | Die Sitzung zusammenfassen, um Kontext zu sparen |
| /folder [name], /folder new ..., /folder author ..., /folder none | Projektordner auflisten, wählen, anlegen oder verlassen |
| /usage | Token- und Kostennutzung |
| /insights | Nutzungseinblicke über 30 Tage |
| /skills | Skills auflisten |
| /rollback [n] | Einen Datei-Checkpoint wiederherstellen |
| /approve, /deny [id] | Ausstehende Tool-Freigaben auflösen |
| /memory, /feedback, /debug, /tools, /sessions | Zustand untersuchen |
| /help [topic] | Diese Hilfe |

## Belege und Rückgängig in Chat-Apps

In einer Chat-App endet eine Antwort, deren Lauf Werkzeuge benutzt hat, mit einer Belegzeile. Zwei
Befehle beziehen sich darauf:

| Befehl | Wirkung |
|---|---|
| /receipt <id> | Den Beleg eines Laufs anzeigen (Beleg-ID oder Lauf-ID) |
| /undo <id> [force] | Die Dateiänderungen dieses Laufs im Arbeitsbereich rückgängig machen; `force` stellt auch Dateien wieder her, die danach erneut geändert wurden |

In einer Chat-App braucht `/undo` immer eine ID; ein `/undo` ohne ID antwortet nur mit der
Benutzung. Sie sehen und widerrufen nur Ihre eigenen Läufe; Admins alle. Siehe `/help autonomy`.
