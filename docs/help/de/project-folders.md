# Projektordner

Eine Unterhaltung kann in einem Ordner arbeiten. Dateiwerkzeuge, Befehle, Prüfungen und git sehen dann dieselben
Dateien. So kann Mercury ein Programm lesen, ändern, bauen, seine Tests ausführen und das Ergebnis committen.

## In der Weboberfläche

Wählen Sie **Projekt** neben dem Nachrichtenfeld. Legen Sie einen leeren Ordner an, oder geben Sie die
https-Adresse eines git-Repositorys an, um es zu kopieren. Die Unterhaltung merkt sich ihren Ordner. In jedem Chat
listet `/folder` Ihre Ordner auf, `/folder <name>` wechselt, `/folder new <name>` oder `/folder new <adresse>` legt
einen an, `/folder none` verlässt ihn.

Die Schaltfläche neben dem Ordner sagt, was Mercury ohne Rückfrage tun darf: Planen, Fragen oder Auto.
`mercury help code-mode` erklärt es.

Die Ordner liegen in Ihrem eigenen Arbeitsbereich auf dem Server. Befehle, Prüfungen und git laufen in einem
Container, der nur den gewählten Ordner und angehängte Dateien sieht. Er enthält git, Node.js, Python und einen
C-Compiler. Dort installierte Pakete bleiben für diesen Ordner erhalten. Ein privates Repository kann ein Admin von
GitHub kopieren, wenn der Server ein Token hat (`GH_TOKEN`). Bitten Sie um einen Download, um den ganzen Ordner als
Zip-Datei zu erhalten.

**Commits.** `/folder author Ann Lee <ann@example.org>` legt fest, wen Ihre Commits nennen; ohne das nennen sie Mercury Agent.

**Push.** Ein Admin kann „push das“ sagen: Mercury fragt nach und sendet den Branch mit dem Token des Servers (`GH_TOKEN`) an GitHub.
Das Token gelangt nie in den Ordner oder seinen Container, und die Arbeit anderer wird nie überschrieben.

## Auf der Kommandozeile und im Editor

`mercury code` arbeitet am Projekt im aktuellen Ordner und fragt vor Änderungen. Auch `mercury chat` arbeitet innerhalb
eines Softwareprojekts im aktuellen Ordner; `--folder <ordner>` nennt einen anderen,
`--no-folder` keinen. Ein über ACP verbundener Editor nutzt den Ordner, den er geöffnet hat. Befehle laufen in einem
Linux-Container auf diesem Ordner, in dem `.git` nur gelesen werden kann; Prüfungen und git laufen auf Ihrem Rechner.
Auf einem Mac oder unter Windows installiert `npm install` im Container daher Linux-Programme. Mit
`tools.terminal.backend: local` laufen Befehle direkt auf Ihrem Rechner.

## Erste Nutzung und Einstellungen

Der erste Befehl baut das Image des Containers einmalig. Das braucht Docker, Zugriff auf Docker Hub und die
Debian-Paketserver sowie etwa 900 MB. Die Einstellungen stehen unter `tools.projectFolders`: `image` (ein eigenes Image
statt `auto`), `memory`, `cpus`, `maxIterations` (Schritte pro Nachricht, Vorgabe 100) und `model`, das Modell
für Unterhaltungen mit einem Ordner. Andere Chats behalten ihres, und ein Modell, das Sie selbst wählen, gilt immer:
siehe "Das Modell wählen" in `mercury help code-mode`.
