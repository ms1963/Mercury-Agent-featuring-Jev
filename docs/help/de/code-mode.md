# Code-Modus

Eine Unterhaltung über einen Projektordner kann im Code-Modus arbeiten. Mercury erhält dann Anweisungen für das
Programmieren, nur die dafür nötigen Werkzeuge und Regeln darüber, was es ohne Rückfrage tun darf.

## Die Modi

| Modus | Was geschieht |
|---|---|
| Planen | Mercury liest das Projekt, führt seine Prüfungen aus und antwortet mit einem Plan. Es ändert selbst nichts; die Prüfungen sind Skripte des Projekts und dürfen schreiben. |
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

## Das Modell wählen

Sie bestimmen, welches Modell die Arbeit macht. Was Sie für eine Unterhaltung oder eine Nachricht wählen, gilt immer.
Ohne Wahl nimmt Mercury das für Projektordner eingestellte Modell (`tools.projectFolders.model`), sonst sein Standardmodell.

- **Weboberfläche**: Der Name des Modells steht über der Unterhaltung. Ein Klick darauf öffnet die Liste.
- **In jedem Chat**: `/model` zeigt das benutzte Modell und die Liste, `/model <anbieter/modell>` wechselt, `/model auto` kehrt zum üblichen zurück.
- **Kommandozeile**: `mercury code --model <anbieter/modell>`. In einer laufenden Unterhaltung wechselt `/model`.
- **Editor**: Das Menü neben dem Modus, in Zed unter dem Eingabefeld.

Mit `auto` wählt der Router für jede Nachricht ein Modell. In einem Projektordner tritt das dafür eingestellte Modell an
seine Stelle, weil die Arbeit an einem Programm besser gelingt, wenn ein Modell sie ganz macht.

**Welches?** Drei Modelle haben 28 Reparaturen aus Mercurys eigener Geschichte gemacht, je ein Versuch, über Abacus (Dezember 2026):

| Modell | Gelöst | Mittlere Zeit | Kosten im Vergleich |
|---|---|---|---|
| `claude-sonnet-5-6` | 28 von 28 | 101 s | 1 |
| `gpt-6.2-sol` | 28 von 28 | 76 s | nicht gemessen |
| `route-llm` (wählt selbst) | 22 von 28 | 84 s | je nach Wahl |

`gpt-6.2-sol` wurde mit Version 6.8.1 neu gemessen: 91 % der Eingabe kamen aus dem Prompt-Cache statt 16 %. Was Abacus für solche
Eingaben berechnet, steht nicht in den Antworten; vorher kostete das Modell etwa dreimal so viel wie `claude-sonnet-5-6`.

Ein großes Modell mit gutem Prompt-Cache lohnt sich hier. Die Zahlen gelten für diese Art Arbeit, nicht für jedes Projekt.

## Wenn Mercury fragt

Eine Frage zu einer Datei zeigt die Zeilen, die sich ändern würden. Sie können diese eine Änderung erlauben, alle
Dateiänderungen erlauben oder ablehnen. Eine Frage zu einem Befehl zeigt den Befehl; "npm test immer erlauben" gilt für jeden Befehl, der
so beginnt, "git push immer erlauben" aber nicht für `--force` oder `--delete`. Riskante Befehle und solche mit einem Pfad außerhalb des Ordners werden immer nur wörtlich erlaubt. Was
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
sind die git-Historie, von git ignorierte Dateien, `node_modules` und Build-Ergebnisse, Dateien mit Geheimnissen, Links, geänderte Rechte allein,
im Hintergrund weiterlaufende Programme sowie Ordner mit mehr als 10.000 Dateien oder 200 MB.

## Sehen, was sich geändert hat

Unter einer Antwort steht, wie viele Dateien sie geändert hat. Ein Klick zeigt die Zeilen, Datei für Datei, und "Zurücknehmen"
macht eine Datei rückgängig. Im Terminal, im Editor und in Chat-Programmen listet `/changes` sie auf, `/changes <Datei>` zeigt
die Zeilen, `/changes undo <Datei>` nimmt eine Datei zurück.

## Ihr eigenes Modell für Code

`/model code <Anbieter/Modell>` legt das Modell für Ihre gesamte Arbeit an Code fest, `/model code auto` geht zurück zu dem
dieses Mercury. Im Terminal macht das `mercury model --code`, in der Weboberfläche die Lauf-Einstellungen (Zahnrad). Jeder
Benutzer hat ein eigenes. Ein Modell, das Sie für ein einzelnes Gespräch wählen, geht vor.

**Ein Modell auf dem eigenen Rechner:** Starten Sie Ollama mit genug Platz für Text, `OLLAMA_CONTEXT_LENGTH=32768 ollama serve`,
holen Sie ein Modell, das Werkzeuge benutzen kann, `ollama pull qwen3-coder:30b`, schalten Sie den Anbieter ein mit
`mercury setup --provider ollama --model ollama/qwen3-coder:30b` und wählen Sie es: `mercury model --code ollama/qwen3-coder:30b`. LM Studio und
andere Server mit OpenAI-kompatibler Adresse gehen genauso. Kleine Modelle machen mehr Fehler; unter 20 Milliarden Parametern sagt
Mercury das bei der Wahl.

## Sprachserver

Mit einem Sprachserver findet Mercury Definitionen und Verwendungen genau, benennt über Dateien hinweg um und sieht Fehler
gleich nach einer Änderung. `mercury language-servers` zeigt, welche da sind. `mercury language-servers install typescript python
go rust` installiert diese vier; Java (jdtls) und C/C++ (clangd) werden benutzt, wenn sie installiert sind. Abschalten mit
`tools.codeMode.languageServers.enabled false`.

## Mehrere Subagenten zugleich

Gibt Mercury zwei oder mehr Subagenten Aufgaben, die etwas ändern, arbeitet jeder in einer eigenen Kopie des Projekts,
auch mit dem, was noch nicht committet ist. Danach werden die Änderungen zusammengeführt. Haben zwei dieselben Zeilen geändert, wird nichts
überschrieben: Mercury bekommt beide Fassungen und entscheidet. Einstellungen: `tools.codeMode.ownCopies` (`enabled`, `maxFiles`, `maxMb`).

## Einstellungen

Unter `tools.codeMode`: `default` (`ask`, `plan`, `auto` oder `off`), `extraTools` (zusätzliche Werkzeuge oder ganze
Werkzeuggruppen, zum Beispiel `[browser]`), `finishCheck` (`false` schaltet die Erinnerung ab), `approvalTimeoutMs`
(wie lange eine Frage wartet, Vorgabe 15 Minuten) und `shellUndo` (`enabled`, `maxFiles`, `maxMb`). Den Ordner selbst
erklärt `mercury help project-folders`.
