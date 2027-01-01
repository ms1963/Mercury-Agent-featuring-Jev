# Mercury erweitern

Mercury ist auf Erweiterbarkeit ausgelegt. Scaffolder erzeugen für jeden Erweiterungstyp ein
lauffähiges Grundgerüst, sodass du Funktionen hinzufügst, ohne den Kern anzufassen.

## Scaffolder

- **Polyglott-Tool** — `mercury new tool <Name> --lang python|js|go|cpp|java`. Ein Tool stellt eine
  typisierte Funktion (JSON-Schema-Parameter) bereit, die der Agent aufrufen kann; ausführbar über
  Web → **Tools**.
- **Skill** — `mercury new skill <Name>`. Ein Skill ist eine AgentSkills.io-`SKILL.md` (Frontmatter +
  Markdown-Anleitung), die dem Agenten ein Vorgehen beibringt. Siehe `mercury help skills`.
- **Workflow** — `mercury new workflow <Name>`. Eine Spezifikation zur Koordination mehrerer Agenten
  (sequenziell, parallel, Router, …). Siehe `mercury help workflows`.
- **Plattform-Adapter** — `mercury new adapter <Name>`. Eine TypeScript-Klasse, die `BaseAdapter`
  erweitert und eine neue Chat-Plattform an das Gateway anbindet. Siehe `mercury help gateway`.
- **Plugin** — `mercury new plugin <Name>`. Ein Paket, das Tools, Hooks, LLM-Anbieter,
  Workflow-Vorlagen und Befehle gemeinsam registrieren kann.

## Erweiterungen verwalten

- `mercury plugins list | install <Paket> | remove <Name> | update <Name>` verwaltet installierte
  Plugins.
- `mercury skills install <Ordner|git-URL>` installiert Skill-Pakete (vor der Installation auf
  AgentSkills.io-Konformität geprüft — nicht konforme Pakete werden mit einer klaren Fehlermeldung
  abgelehnt).
- Hooks erlauben Logik an Lebenszyklus-Punkten (`mercury help hooks`); das Self-Extension-Subsystem
  kann bei Bedarf Tools synthetisieren (`mercury help selfextend`, standardmäßig aus).

## Ab wann eine Erweiterung zählt

Neue, geänderte und gelöschte Tools und Skills zählen nach zwei bis drei Sekunden, MCP-Server ebenso. Ein neues
Add-in, ein Plugin und ein Adapter brauchen einen Neustart. Ein Tool, dessen `requires` ein nicht installiertes
Programm nennt, wird ausgelassen; `mercury tools` und `mercury doctor` nennen es.

Die vollständige Anleitung, die zehn Wege zu einem neuen Tool, Schnittstellen und Beispiele findest du in
`docs/DEVELOPER_GUIDE.md` im Repository.
