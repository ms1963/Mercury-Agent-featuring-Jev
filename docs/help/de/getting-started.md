# Erste Schritte

Installieren, einen Administrator einrichten und in weniger als fünf Minuten mit Mercury sprechen.

## Installation

Auf dem Mac und unter Linux mit Homebrew:

```
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent
```

Unter Windows mit winget:

```
winget install --id ms1963.MercuryAgent
```

oder, solange winget „Kein Paket gefunden“ antwortet, mit Scoop:

```
scoop bucket add mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
scoop install mercury/mercury-agent
```

Für Debian, Ubuntu, Fedora, Red Hat und openSUSE stehen die Befehle auf der Installationsseite:
https://ms1963.github.io/Mercury-Agent-featuring-Jev/

Mit Node.js 22.5 oder neuer, auf jedem System:

```
npm install -g mercury-agent-jev
```

Oder aus dem Quellcode, dafür ist auch Git nötig:

```
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
npm install && npm run build
npm link            # optional: legt `mercury` in Ihren PATH
```

Wie Sie jede davon aktualisieren, steht in `/help updates`.

## Erster Start
```
mercury setup                 # interaktiv: Administrator-Benutzer + LLM-Provider
mercury chat "hello"          # einmalig
mercury chat                  # interaktive REPL
mercury serve --port 3000     # Web-UI + REST-API + Gateway + MCP-Endpunkt
```
Ohne API-Schlüssel verwendet Mercury den eingebauten **Mock**-Provider (`mock/echo`), der
Nachrichten zurücksendet und Tools mit `call:<tool> {json}` aufrufen kann — praktisch zum Testen offline.

Legen Sie einen echten Provider über Umgebungsvariablen fest (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENROUTER_API_KEY`, `OLLAMA_HOST`) oder mit `mercury config set llm.defaultModel openai/gpt-4o-mini`.
Daten liegen in `~/.mercury` (überschreibbar mit `MERCURY_HOME`).
