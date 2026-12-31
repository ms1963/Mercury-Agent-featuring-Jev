# Getting started

Install, set up an admin and talk to Mercury in under five minutes.

## Install

On a Mac, and on Linux with Homebrew:

```
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent
```

On Windows with winget:

```
winget install --id ms1963.MercuryAgent
```

or, as long as winget answers "No package found", with Scoop:

```
scoop bucket add mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
scoop install mercury/mercury-agent
```

For Debian, Ubuntu, Fedora, Red Hat and openSUSE the commands are on the install page:
https://ms1963.github.io/Mercury-Agent-featuring-Jev/

With Node.js 22.5 or newer, on every system:

```
npm install -g mercury-agent-jev
```

Or from the source code, which also needs Git:

```
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
npm install && npm run build
npm link            # optional: puts `mercury` on your PATH
```

How to update each of them is in `/help updates`.

## First run
```
mercury setup                 # interactive: admin user + LLM provider
mercury chat "hello"          # one-shot
mercury chat                  # interactive REPL
mercury serve --port 3000     # web UI + REST API + gateway + MCP endpoint
```
Mercury needs a language model before it can answer: a service with a key, or a program such as Ollama on your own
computer. `mercury setup` asks for it. All ways are in the installation guide, `docs/INSTALL_GUIDE.md`.

You can also set one with environment variables (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENROUTER_API_KEY`, `OLLAMA_HOST`) or `mercury config set llm.defaultModel openai/gpt-4o-mini`.
Data lives in `~/.mercury` (override with `MERCURY_HOME`).
