# Code-Modus

Eine Unterhaltung über einen Projektordner kann im Code-Modus arbeiten. Mercury erhält dann Anweisungen für das
Programmieren, nur die dafür nötigen Werkzeuge und Regeln darüber, was es ohne Rückfrage tun darf.

## Die Modi

| Modus | Was geschieht |
|---|---|
| Planen | Mercury liest das Projekt, führt seine Prüfungen aus und antwortet mit einem Plan. Es ändert nichts. |
| Fragen | Lesen und Prüfungen laufen direkt. Jede Änderung und jeden anderen Befehl sehen Sie vorher und entscheiden. |
| Auto | Mercury arbeitet selbstständig. Es fragt bei riskanten Befehlen und bevor etwas den Ordner verlässt, zum Beispiel `git push`, ein Pull Request oder `npm publish`. |
| Chat | Eine normale Unterhaltung mit allen Werkzeugen und den allgemeinen Regeln. |

Neue Unterhaltungen beginnen in der Weboberfläche und im Editor mit Fragen. Die Regeln Ihrer Installation gelten in
jedem Modus weiter: Ein gesperrtes Werkzeug bleibt gesperrt, und eines, das immer eine Freigabe braucht, braucht sie auch hier.

## Einen Modus wählen

- **Weboberfläche**: Wählen Sie einen Projektordner. Die Schaltfläche daneben zeigt den Modus und ändert ihn, auch während Mercury arbeitet.
- **In jedem Chat**: `/code plan`, `/code ask`, `/code auto`, `/code off`. `/code` allein zeigt den aktuellen Modus.
- **Kommandozeile**: `mercury code` beginnt im aktuellen Ordner und fragt nach. `mercury code --plan`, `mercury code --auto`, `mercury code --folder <ordner>`. Mit einer Nachricht erledigt `mercury code "repariere den Test" --auto` eine Aufgabe und endet.
- **Editor**: Ein über ACP verbundener Editor, zum Beispiel Zed, zeigt die Modi in seinem eigenen Menü. So verbinden Sie ihn: `mercury help acp`.

## Wenn Mercury fragt

Eine Frage zu einer Datei zeigt die Zeilen, die sich ändern würden. Sie können diese eine Änderung erlauben, alle
Dateiänderungen erlauben oder ablehnen. Eine Frage zu einem Befehl zeigt den Befehl; "npm test immer erlauben" gilt für jeden Befehl, der
so beginnt. Riskante Befehle und solche mit einem Pfad außerhalb des Ordners werden immer nur wörtlich erlaubt. Was
Sie erlauben, gilt für diese Unterhaltung in diesem Ordner und endet, wenn Sie einen anderen Ordner oder Chat wählen.

In Telegram und anderen Messengern antworten Sie mit `approve 7f3a` oder `approve 7f3a always`. Kann niemand
antworten, etwa bei einem geplanten Lauf, wird der Aufruf abgelehnt.

## Prüfungen nach einer Änderung

Mercury merkt sich, welche Dateien es geändert hat und welche Prüfungen danach liefen. Will es mit ungeprüften
Änderungen aufhören, wird es aufgefordert, zuerst die Prüfungen auszuführen. Unter der Antwort sehen Sie das Ergebnis:
geprüft und bestanden, fehlgeschlagen oder nicht geprüft.

"Aktivität" über der Antwort nennt die Schritte in Worten, mit der Datei oder dem Befehl. Ein Klick auf einen Schritt zeigt sein Ergebnis.

## Änderungen zurücknehmen

`/rollback` nimmt Änderungen an Dateien zurück, auch solche durch einen Befehl wie `sed -i` oder einen Formatierer. Nicht abgedeckt
sind die git-Historie, von git ignorierte Dateien, `node_modules` und Build-Ergebnisse, Dateien mit Geheimnissen,
im Hintergrund weiterlaufende Programme sowie Ordner mit mehr als 10.000 Dateien oder 200 MB.

## Einstellungen

Unter `tools.codeMode`: `default` (`ask`, `plan`, `auto` oder `off`), `extraTools` (zusätzliche Werkzeuge oder ganze
Werkzeuggruppen, zum Beispiel `[browser]`), `finishCheck` (`false` schaltet die Erinnerung ab), `approvalTimeoutMs`
(wie lange eine Frage wartet, Vorgabe 15 Minuten) und `shellUndo` (`enabled`, `maxFiles`, `maxMb`). Den Ordner selbst
erklärt `mercury help project-folders`.
