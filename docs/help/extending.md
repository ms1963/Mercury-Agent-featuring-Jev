# Extending Mercury

Mercury is built to be extended. Scaffolders generate a working skeleton for each extension type, so
you add capability without touching the core.

## Scaffolders

- **Polyglot tool** — `mercury new tool <name> --lang python|js|go|cpp|java`. A tool exposes a typed
  function (JSON-schema parameters) the agent can call; run it from Web → **Tools**.
- **Skill** — `mercury new skill <name>`. A skill is an AgentSkills.io `SKILL.md` (frontmatter +
  Markdown instructions) that teaches the agent a procedure. See `mercury help skills`.
- **Workflow** — `mercury new workflow <name>`. A multi-agent coordination spec (sequential, parallel,
  router, …). See `mercury help workflows`.
- **Platform adapter** — `mercury new adapter <name>`. A TypeScript class extending `BaseAdapter` that
  connects a new chat platform to the gateway. See `mercury help gateway`.
- **Plugin** — `mercury new plugin <name>`. A package that can register tools, hooks, LLM providers,
  workflow templates and commands together.

## Managing extensions

- `mercury plugins list | install <pkg> | remove <name> | update <name>` manage installed plugins.
- `mercury skills install <folder|git-url>` installs skill packs (validated for AgentSkills.io
  compliance before install — non-compliant packs are rejected with a clear error).
- Hooks let you run logic at lifecycle points (`mercury help hooks`); the self-extension subsystem can
  synthesise tools on demand (`mercury help selfextend`, off by default).

## When an extension counts

New, changed and deleted tools and skills count after two to three seconds, MCP servers too. A new add-in, a
plugin and an adapter need a restart. A tool whose `requires` names a program that is not installed is left out;
`mercury tools` and `mercury doctor` name it.

See `docs/DEVELOPER_GUIDE.md` in the repository for the full guide, the ten ways to add a tool, interfaces and examples.
