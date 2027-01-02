#!/usr/bin/env node
/** `mercury` command-line entry point. */
import { createInterface } from 'node:readline/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createLogger, setConfigValue, SYSTEM_PRINCIPAL } from '@mercury/core';
import { createMercury, probeDocker, type Mercury } from '@mercury/runtime';
import { startServer } from '@mercury/server';
import { serveStdio } from '@mercury/mcp';
import { serveAcpStdio, serveLspStdio } from '@mercury/core';
import { flag, parseArgs, type Args } from './args.js';
import { ciInTerminal } from './ci.js';
import { answerInTerminal, chatFolder, chatOnce, codeOptions, repl } from './repl.js';
import { languageServersCmd } from './language-servers.js';
import * as cmd from './commands.js';

const HELP = `Mercury — agentic AI platform

Usage: mercury <command> [options]

  chat [message]            Interactive chat (or one-shot when a message is given). Inside a software project it
                            works in the current folder; --folder <dir> names another one, --no-folder none
                            --model <id> --session <id> --pattern <name> --user <name>
  code [message]            Work on the software project in the current folder, or in --folder <dir>
                            --plan   reads and checks, changes nothing, answers with a plan
                            --ask    shows every change and command first and asks (default)
                            --auto   works on its own, asks only for risky commands and before
                                     anything leaves the folder. Same options as chat
                            --ci     one task without a person, for build servers: never asks, and the exit
                                     code tells the result (0 done, 1 error, 2 checks failed or missing,
                                     3 a limit was reached). Works like --auto unless --plan is given
                                     --json (one line per step) --task-file <file> --stdin
                                     --max-steps N --max-minutes N --max-tokens N --max-cost USD
                                     --allow-unchecked   (help: ci)
  language-servers [list|install <language>...]
                            What lets the agent look up definitions, uses and errors in your code: which are
                            here, and install typescript, python, go or rust   (--json)
  serve [--port 3000]       Start the HTTP API + web UI (+ scheduler, gateway, MCP endpoint)
  setup                     First-run wizard (admin user, LLM provider, execution isolated|host)
                            non-interactive: --username --password --provider --model --execution
  model [provider/model]    Show or set the default model
                            --code [provider/model|auto]   your own model for all work on code, in the cloud or
                            on this computer, e.g. --code ollama/qwen3-coder:30b
  fallback [list|add|remove|clear]   Automatic provider/model fallback chain (tried in order when a
                            model is unavailable: model-not-found, bad/missing key, connection refused,
                            rate-limit/overload). add <provider> <model> [--base-url u]; remove/clear --force
  route [list|add|remove|clear]      Criteria-based model selection. add <provider> <model> [criteria...]
                            (criteria from profile tags: general/code/reasoning/fast/cheap/vision/local/private;
                            empty or 'default' = catch-all); remove/clear --force   (--json everywhere)
  budget [list|add|remove|usage]    Per-user / per-model token & cost budgets (daily/monthly caps).
                            add --user <id|*> --model <glob|*> --period daily|monthly [--max-tokens N]
                            [--max-cost USD]; remove <id> --force; usage [--user id] [--days N]  (--json)
  tools [list|toolsets|enable|disable <name>]
                            loading [all|auto|on-demand] = send all tool descriptions with every step, or let
                            the model look them up; keep|unkeep <tool|toolset> = your own always-loaded tools
  skills [list|view <name>|install <src>|edit <name>|remove <name>|distilled [list|edit|delete]|distill [status|on|off]]
                            distill on = enable self-distilling skills (learns reusable skills from winning runs)
  learn [stats [bucket]|hints <task>|playbooks]   What the agent learned from its runs (routing, hints, playbooks)
  schedule [list|add|edit|pause|resume|delete|run]   e.g. schedule add --when "every day at 9am" Summarise news
  workflow [list|run <name> <input>|edit <name> --description d|delete <name>]
  wiki [init|status|ingest <path|->|query "<q>"|lint [--delta] [--no-llm]] [--user <name>]
  addin [list|scaffold <name>]   Manage declarative add-ins (tools/personalities/permissions)
  bundle [list|export <name>|inspect <file>|install <file>]
                            Export/install a signed, versioned agent bundle ("Mercury pack")
  memory [remember <text>|recall <query>|forget <id>|ns|knowledge add|knowledge search|audit]
                            Governed long-term memory & knowledge layer
  memory provider [list|status|use <name>|off]   Select / check the one external memory provider
                            (memory.external.provider, 'none' by default; --json everywhere)
  team [list|create <name>|show <id>|delete <id>|run <id> <task>|runs]
                            Multi-agent orchestration (teams)
  moa "<prompt>"            Mixture-of-Agents: fan a prompt out to several proposer model slots and
                            aggregate (--strategy synthesize|vote --proposers a,b --aggregator x
                            --show-proposals --json)
  perms [list|show <personality>]   Inspect per-agent/personality permission profiles
  config [path|get <key>|set <key> <value>]
  timezone [show|set <zone>|clear]   Override the scheduler time zone (default: host computer's zone)
  voice [status|install|remove|presets|show|use <stt|tts> <preset>]
                            Speaking and listening. 'install' downloads Mercury's own voice, which
                            works without any provider; 'use' swaps the STT/TTS stack in one step (auto,
                            local, openai, speaches, whisper, openedai, kokoro, piper, edge-tts)
  gateway [status|start|pending|pair <CODE>]
  mcp [status|serve|presets|enable <preset> [--name n] [--connect]|disable <server>|edit <server> --set k=v|remove <server>]
                            MCP connections & optional integrations. 'presets' lists all curated
                            connectors (Slack, Notion, Postgres, Playwright, …) with provenance,
                            required env vars and on/off state; all are DISABLED by default.
                            'enable <preset>' turns one on, 'disable <server>' turns it off; a running
                            Mercury follows within a few seconds. '--connect' also tests the connection,
                            'status' starts every server that is on and shows its tools or its error.
  acp [serve|info|methods]  Expose Mercury over the Agent Client Protocol (ACP) for editors/IDEs.
                            'serve' runs the stdio JSON-RPC server (launched by an ACP client);
                            'info'/'methods' show the protocol surface. Complements 'mcp serve'.
  lsp [serve|info|methods]  Expose Mercury over the Language Server Protocol (LSP) for editors/IDEs.
                            'serve' runs the stdio JSON-RPC server (Content-Length framed, launched by
                            an LSP client); 'info'/'methods' show the protocol surface.
  user [list|add|passwd|role|delete]
  token [list|create <name> --scopes chat,mcp|revoke <id>]
  audit [list|verify] [--actor id] [--action token] [--since ISO] [--limit n] [--json]
  receipt <runId>|list|verify <runId>   Signed run receipts (what the agent did, approvals, cost, audit anchor)
                            list [--limit n] [--offset n] [--user name]; verify checks hash, signature,
                            audit entry and chain   (--json everywhere)
  undo <runId> [--force]    Revert a run's workspace file changes (files changed since are skipped unless --force)
  autonomy [list [--all]|mode <off|track|enforce>|pin <tool> <level>|reset <tool>]
                            Earned Autonomy: per-tool levels 0-3 earned by clean calls (default mode track)
  security [audit] [--npm] [--mcp] [--plugins] [--lockfile <path>] [--json]
                            Supply-chain CVE audit (OSV.dev) of npm deps, MCP servers & plugins
  backup [--out f] [--include-secrets]  Back up the full Mercury home (~/.mercury) to a .mbak archive
  backup inspect <file>     Verify a backup archive (digest, hashes, signature) without restoring
  import <file> [--force]   Restore a .mbak archive into the Mercury home (alias: restore)
  sessions [list|rename|export|delete|prune]   Manage persisted chat sessions
                            list [--limit n] [--search t]; rename <id> <title>; export <id> [--format md] [--out f];
                            delete <id> --force; prune [--older-than 30d] [--keep n] [--empty] [--force]  (--json everywhere)
  plugins [list|bundled|install|update|remove]   Manage plugins (list loaded; install/update/remove from path or git)
                            bundled lists first-party plugins shipped in plugins/<name>/ (install them by name);
                            install <name|path|git-url> [--name n] [--force] [--build]; update <name>|--all;
                            remove <name> --force   (--json everywhere)
  profile [list|create|use|show|current|remove]   Fully isolated instances (each its own MERCURY_HOME)
                            create <name> [--home p] [--desc t] [--use]; use <name> (prints export line);
                            show [name]; current; remove <name> --force [--purge]   (--json everywhere)
  project [list|create|use|show|current|remove]   Named workspaces scoping config + memory per project
                            create <name> [--dir p] [--folder p1,p2] [--desc t] [--use]; use <name>;
                            show [name]; current; remove <name> --force [--purge]   (--json everywhere)
  secrets [backends|list|get|resolve]   External secret stores (${'$'}{SECRET:...} references)
                            get <ref> [--reveal]; list; backends; resolve [--config p]   (--json everywhere)
  import-agent [~/.hermes]  Import memories, profile and skills from Hermes Agent
  new <tool|skill|workflow|adapter|plugin> <name> [--lang python|js|go|cpp|java]
  replay <runId>            Print the recorded event trace of a run
  reliability [slo|record <runId>|recordings|replay <recId>|chaos]
                            Per-agent SLOs, record/replay regression, chaos status
  proactive [rules|events|digest|emit <source> <kind>|flush|poll|daemon|briefing]
                            Event triggers, interrupt-vs-defer priority, digest queue; daemon runs one companion cycle
  user-profile [show|reflect]   Show your user profile (expectations/preferences/learned) or learn facts from recent sessions
  insights [--by day|model|agent|session] [--since <dur|ISO>] [--until <dur|ISO>] [--top n] [--limit n] [--json]
                            Usage analytics aggregated from the recorded token/cost ledger
  memory-graph [--since <dur|ISO>] [--until <dur|ISO>] [--limit n] [--top n] [--dot] [--json]
                            Graph view over stored memory (facts, skills, runs, sessions, knowledge)
  journey [--since <dur|ISO>] [--until <dur|ISO>] [--limit n] [--kind k1,k2] [--json]
                            Chronological timeline of memory/skill/run/learn events
  hooks <list|events|add|remove|run> [...]
                            Shell-script lifecycle hooks (approval-gated). See: mercury hooks
  selfextend <status|enable|disable|list|gaps|reflect|build|dismiss|hosts|synthesize|approve|deny|edit|delete> [...]
                            Self-extending tools (dynamic tool synthesis). DISABLED by default. See: mercury selfextend
  decisions <status|check> [--json]
                            Decision layer (Jev): status = chain, key present, last Jev call, 24 h counts,
                            fallbacks; check = ONE real Jev decision + ONE real chat completion
  eval [--tag <tag>] [--json]   Run the built-in self-evaluation suite (offline) with token/cost accounting
  completion <bash|zsh|fish>    Print a shell-completion script for mercury (source/save it)
  logs [--limit n] [--since <dur|ISO>] [--until <dur|ISO>] [--json]
                            View recent activity from the recorded runs (read-only)
  prompt-size [--json]      Estimate the size (chars + approx tokens) of the assembled system prompt
  migrate [status|up] [--json]   Report or apply database migrations (reuses the existing runner)
  console                   Operator REPL (chat + a banner: version, user, data dir, db path, config)
  doctor                    Check the environment
  update [latest|next|<x.y.z>] [--check] [--dry-run]
                            Update Mercury the way it was installed: git checkout = git pull + npm install
                            + build; npm package = npm install -g mercury-agent-jev@<version> (same prefix);
                            Homebrew = brew upgrade; winget, Scoop, apt, dnf, zypper: shows their command;
                            --check only reports installed vs available
  help [topic]              Show help (topics: mercury help)
`;

async function boot(a: Args, services = false): Promise<Mercury> {
  return createMercury({ configFile: flag(a, 'config'), startServices: services, logger: createLogger((process.env.MERCURY_LOG_LEVEL as never) ?? 'warn') });
}

async function setup(m: Mercury, a: Args): Promise<void> {
  const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  const ask = async (q: string, def = '') => flag(a, q.split(' ')[0]!.toLowerCase()) ?? (rl ? (await rl.question(`${q}${def ? ` [${def}]` : ''}: `)) || def : def);
  try {
    if (m.users.count() === 0 || flag(a, 'username')) {
      const username = await ask('Username', 'admin');
      const password = await ask('Password (min 8 chars)');
      if (!password) throw new Error('a password is required (--password)');
      const existing = m.users.findByUsername(username);
      if (existing) m.users.setPassword(existing.id, password);
      else m.users.register(username, password, { role: 'admin' });
      console.log(`✔ admin user "${username}" ready`);
    }
    const provider = await ask('Provider (chatllm|openrouter|ollama|lmstudio|openai|anthropic|openai-compatible)', 'openrouter');
    const defaults: Record<string, string> = { chatllm: 'chatllm/route-llm', openai: 'openai/gpt-4o-mini', anthropic: 'anthropic/claude-3-5-haiku-latest', openrouter: 'openrouter/openai/gpt-4o-mini', ollama: 'ollama/llama3.1', lmstudio: 'lmstudio/local-model', 'openai-compatible': 'openai-compatible/local-model' };
    const model = await ask('Model', defaults[provider] ?? 'openrouter/openai/gpt-4o-mini');
    // Local / self-hosted providers need an explicit provider entry (base URL default is applied);
    // for openai-compatible the user must also set the base URL.
    if (provider === 'ollama' || provider === 'lmstudio') setConfigValue(`llm.providers.${provider}`, { type: provider, enabled: true }, m.configFile);
    if (provider === 'openai-compatible') {
      const baseUrl = await ask('Base URL (e.g. http://localhost:8000/v1)', 'http://localhost:8000/v1');
      setConfigValue('llm.providers.openai-compatible', { type: 'openai-compatible', baseUrl, enabled: true }, m.configFile);
    }
    const file = setConfigValue('llm.defaultModel', model, m.configFile);
    console.log(`✔ default model ${model} saved to ${file}`);
    await setupExecution(m, ask, !!rl);
    if (['openai', 'anthropic', 'openrouter', 'chatllm'].includes(provider)) console.log(`  Put your API key in ~/.mercury/.env, e.g. ${provider.toUpperCase().replace('-', '_')}_API_KEY=...${provider === 'chatllm' ? '  (your Abacus.AI ChatLLM / RouteLLM key; ABACUS_API_KEY also works)' : ''}`);
    if (['ollama', 'lmstudio', 'openai-compatible'].includes(provider)) console.log(`  Make sure your local server is running and reachable.`);
    console.log('Next: `mercury chat` or `mercury serve` and open http://localhost:3000');
  } finally {
    rl?.close();
  }
}

/**
 * v5.14.0 (GAPS §2bp): where model-requested shell commands and execute_code scripts run. The choice is
 * always written explicitly. `isolated` (recommended, the default) = backend auto for both: a Docker
 * container when a daemon is reachable, refused otherwise. `host` = tools.terminal.backend local +
 * tools.executeCode.backend host. Re-running setup keeps the current choice unless told otherwise.
 */
async function setupExecution(m: Mercury, ask: (q: string, def?: string) => Promise<string>, interactive: boolean): Promise<void> {
  const t = m.config.tools;
  const current = t.terminal.backend === 'local' && t.executeCode.backend === 'host' ? 'host' : 'isolated';
  if (interactive) {
    console.log(
      '\nExecution: where shell commands and execute_code scripts requested by the model run.\n' +
        '  isolated (recommended): a throwaway Docker container (only your workspace mounted, non-root, no capabilities);\n' +
        '            Mercury refuses these tool calls while Docker is not running.\n' +
        '  host:     directly on this machine with your user rights (the pre-5.14 behaviour).',
    );
  }
  const choice = (await ask('Execution (isolated|host)', current)).trim().toLowerCase();
  if (choice !== 'isolated' && choice !== 'host') throw new Error(`--execution must be isolated or host (got "${choice}")`);
  setConfigValue('tools.terminal.backend', choice === 'host' ? 'local' : 'auto', m.configFile);
  const file = setConfigValue('tools.executeCode.backend', choice === 'host' ? 'host' : 'auto', m.configFile);
  if (choice === 'host') {
    console.log(`✔ execution: host (tools.terminal.backend local, tools.executeCode.backend host) saved to ${file}`);
    console.log('  ⚠ Shell commands and scripts run on this machine with your user rights. `mercury setup --execution isolated` switches back.');
    return;
  }
  console.log(`✔ execution: isolated (tools.terminal.backend auto, tools.executeCode.backend auto) saved to ${file}`);
  const probe = await probeDocker({ fresh: true });
  if (probe.reachable) console.log(`  Docker ${probe.version} is reachable: shell commands and scripts run in containers.`);
  else console.log(`  ⚠ Docker is not reachable (${probe.error}). Shell commands and execute_code are refused until it is: start Docker Desktop (macOS/Windows) or \`sudo systemctl start docker\` (Linux), or re-run with --execution host.`);
}

/** Resolve the CLI package version from its package.json (never hardcode). */
function pkgVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

async function main(argv: string[]): Promise<void> {
  const a = parseArgs(argv);
  const command = a._[0] ?? (a.flags.help ? 'help' : 'chat');
  if (command === 'new') return cmd.newCmd(a);
  // `mercury --version` (no subcommand) is what npx/npm users type first; it used to fall into chat.
  if (command === 'version' || a.flags.v || (!a._[0] && a.flags.version)) return console.log(`mercury ${pkgVersion()}`);

  const serve = command === 'serve' || (command === 'mcp' && a._[1] === 'serve') || (command === 'acp' && a._[1] === 'serve') || (command === 'lsp' && a._[1] === 'serve');
  const m = await boot(a, serve);
  try {
    switch (command) {
      case 'code':
      case 'chat': {
        if (a.flags.ci && command !== 'code') throw new Error('--ci belongs to mercury code');
        const principal = flag(a, 'user') ? m.principalFor(flag(a, 'user')) : await m.localPrincipal();
        const about = { model: flag(a, 'model'), sessionId: flag(a, 'session'), pattern: flag(a, 'pattern') };
        if (a.flags.ci) {
          process.exitCode = await ciInTerminal(m, principal, a, about);
          return;
        }
        const opts = { ...about, ...(command === 'code' ? codeOptions(m, a.flags) : { folder: chatFolder(m, a.flags) }) };
        const message = a._.slice(1).join(' ');
        if (message && command === 'code') answerInTerminal(m);
        if (message) {
          const r = await chatOnce(m, principal, message, opts);
          if (r.run && ['error', 'blocked'].includes(r.run.status)) process.exitCode = 1; // for scripts
        }
        else await repl(m, principal, opts);
        await m.agent.idle();
        return;
      }
      case 'serve': {
        const port = Number(flag(a, 'port') ?? m.config.server.port);
        await startServer(m, { port, host: flag(a, 'host') });
        console.log(`Mercury listening on http://${flag(a, 'host') ?? m.config.server.host}:${port}  (MCP: ${m.config.mcp.server.path}, metrics: /metrics)`);
        if (m.users.count() === 0) console.log('No users yet — the first account registered in the web UI becomes admin.');
        await new Promise<void>((resolve) => {
          process.once('SIGINT', resolve);
          process.once('SIGTERM', resolve);
        });
        return;
      }
      case 'language-servers':
        return await languageServersCmd(m, a);
      case 'setup':
        return await setup(m, a);
      case 'model':
        if (a.flags.code) {
          const principal = flag(a, 'user') ? m.principalFor(flag(a, 'user')) : await m.localPrincipal();
          const r = await m.commands.handle({ principal, platform: 'cli', input: `/model code ${typeof a.flags.code === 'string' ? a.flags.code : ''}`.trim() });
          return console.log(r.output);
        }
        if (a._[1]) return console.log(`default model saved to ${setConfigValue('llm.defaultModel', a._[1], m.configFile)}`);
        console.log(`default: ${m.config.llm.defaultModel}\n${m.providers.profilesList().map((p) => `  ${p.id}`).join('\n')}`);
        return;
      case 'fallback':
        return await cmd.fallbackCmd(m, a);
      case 'route':
        return await cmd.routeCmd(m, a);
      case 'budget':
        return await cmd.budgetCmd(m, a);
      case 'tools':
        return await cmd.toolsCmd(m, a);
      case 'skills':
        return await cmd.skillsCmd(m, a);
      case 'learn':
        return await cmd.learnCmd(m, a);
      case 'schedule':
        return await cmd.scheduleCmd(m, a);
      case 'wiki':
        return await cmd.wikiCmd(m, a);
      case 'addin':
        return await cmd.addinCmd(m, a);
      case 'bundle':
        return await cmd.bundleCmd(m, a);
      case 'memory':
        return await cmd.memoryCmd(m, a);
      case 'team':
        return await cmd.teamCmd(m, a);
      case 'moa':
        return await cmd.moaCmd(m, a);
      case 'perms':
        return await cmd.permsCmd(m, a);
      case 'config':
        return await cmd.configCmd(m, a);
      case 'timezone':
      case 'tz':
        return await cmd.timezoneCmd(m, a);
      case 'voice':
        return await cmd.voiceCmd(m, a);
      case 'gateway':
        return await cmd.gatewayCmd(m, a);
      case 'user':
        return await cmd.userCmd(m, a);
      case 'token':
        return await cmd.tokenCmd(m, a);
      case 'audit':
        return await cmd.auditCmd(m, a);
      case 'receipt':
      case 'receipts':
        return await cmd.receiptCmd(m, a);
      case 'undo':
        return await cmd.undoCmd(m, a);
      case 'autonomy':
        return await cmd.autonomyCmd(m, a);
      case 'security':
        return await cmd.securityCmd(m, a);
      case 'backup':
        return await cmd.backupCmd(m, a);
      case 'import':
      case 'restore':
        return await cmd.restoreCmd(m, a);
      case 'sessions':
        return await cmd.sessionsCmd(m, a);
      case 'plugins':
        return await cmd.pluginsCmd(m, a);
      case 'profile':
        return await cmd.profileCmd(m, a);
      case 'project':
        return await cmd.projectCmd(m, a);
      case 'secrets':
        return await cmd.secretsCmd(m, a);
      case 'import-agent':
        return await cmd.importAgent(m, a);
      case 'doctor':
        return await cmd.doctor(m);
      case 'update':
        return await cmd.updateCmd(m, a);
      case 'workflow': {
        // v5.12.0: delete / edit a user workflow (bundled workflows are read-only).
        if (a._[1] === 'delete' || a._[1] === 'remove') {
          const res = m.workflows.remove(a._[2] ?? '');
          m.audit.record('cli', 'workflow.delete', res.name, { reverted: res.reverted });
          return console.log(`deleted workflow ${res.name}${res.reverted ? ' (reverted to the bundled version)' : ''}`);
        }
        if (a._[1] === 'edit') {
          const name = a._[2] ?? '';
          const spec = m.workflows.get(name);
          if (!spec) throw new Error(`workflow "${name}" not found`);
          if (m.workflows.sourceOf(name) === 'bundled') throw new Error(`"${name}" is a built-in workflow and read-only`);
          const description = typeof a.flags.description === 'string' ? a.flags.description : undefined;
          if (description === undefined) throw new Error('mercury workflow edit <name> --description <text>');
          m.workflows.save({ ...spec, description });
          m.audit.record('cli', 'workflow.update', name, { fields: ['description'] });
          return console.log(`updated workflow ${name}`);
        }
        if (a._[1] !== 'run') return console.log(m.workflows.list().map((w) => `${w.name.padEnd(24)} ${w.type.padEnd(18)} ${(m.workflows.sourceOf(w.name) ?? '').padEnd(9)} ${w.description ?? ''}`).join('\n'));
        const principal = await m.localPrincipal();
        const r = await m.workflows.run(a._[2] ?? '', a._.slice(3).join(' '), { principal, platform: 'cli' });
        return console.log(r.output);
      }
      case 'mcp':
        if (a._[1] === 'serve') {
          const principal = flag(a, 'user') ? m.principalFor(flag(a, 'user')) : { ...SYSTEM_PRINCIPAL, userId: (await m.localPrincipal()).userId };
          await serveStdio(m.mcpBackend(), principal);
          await new Promise(() => undefined);
        }
        return await cmd.mcpCmd(m, a);
      case 'acp':
        if (a._[1] === 'serve') {
          const principal = flag(a, 'user') ? m.principalFor(flag(a, 'user')) : await m.localPrincipal();
          await serveAcpStdio(m.acpAgent(principal));
          return;
        }
        return await cmd.acpCmd(m, a);
      case 'lsp':
        if (a._[1] === 'serve') {
          const principal = flag(a, 'user') ? m.principalFor(flag(a, 'user')) : await m.localPrincipal();
          await serveLspStdio(m.lspAgent(principal), undefined, { version: pkgVersion() });
          return;
        }
        return await cmd.lspCmd(m, a);
      case 'replay':
        for (const e of m.recorder.replay(a._[1] ?? '')) console.log(`${e.ts} ${e.type.padEnd(16)} ${JSON.stringify(e.data).slice(0, 160)}`);
        return;
      case 'reliability': {
        const sub = a._[1];
        if (sub === 'slo') return console.log(JSON.stringify(m.slo.compute(flag(a, 'days') ? Number(flag(a, 'days')) : undefined), null, 2));
        if (sub === 'record') {
          const rec = m.runRecorder.record(a._[2] ?? '', flag(a, 'name'));
          return console.log(rec ? `recorded ${rec.id} (${rec.toolCalls.length} tool calls)` : 'run not found');
        }
        if (sub === 'recordings') return console.log(m.runRecorder.list().map((r) => `${r.id.padEnd(20)} ${(r.name ?? '').padEnd(26)} tools=${r.toolCalls.length}  ${r.createdAt}`).join('\n') || 'no recordings');
        if (sub === 'replay') {
          const d = await m.replay.replay(a._[2] ?? '');
          return console.log(`${d.match ? 'MATCH' : 'REGRESSION'} — ${d.summary}`);
        }
        if (sub === 'chaos') return console.log(JSON.stringify(m.chaos.status(), null, 2));
        return console.log('usage: mercury reliability <slo [--days N] | record <runId> [--name N] | recordings | replay <recordingId> | chaos>');
      }
      case 'proactive': {
        const sub = a._[1];
        if (sub === 'rules') return console.log(m.proactive.rules().map((r) => `${r.id.padEnd(18)} ${r.source}/${r.kind} → ${r.route || 'auto'} p=${r.priority}  ${r.description}`).join('\n') || 'no rules');
        if (sub === 'events') return console.log(m.proactive.events().map((e) => `${e.createdAt} ${e.decision.padEnd(9)} ${e.priority.toFixed(2)} ${e.source}/${e.kind}  ${e.title ?? ''}`).join('\n') || 'no events');
        if (sub === 'digest') return console.log(m.proactive.deferred().map((e) => `${e.createdAt} ${e.priority.toFixed(2)} ${e.source}/${e.kind}  ${e.title ?? ''}`).join('\n') || 'digest queue empty');
        if (sub === 'emit') {
          const ev = await m.proactive.ingest({ source: a._[2] ?? 'cli', kind: a._[3] ?? 'event', title: flag(a, 'title'), body: flag(a, 'body') });
          return console.log(`${ev.decision} (p=${ev.priority.toFixed(2)}) → ${ev.id}`);
        }
        if (sub === 'flush') return console.log((await m.proactive.flushDigest()).summary);
        if (sub === 'poll') return console.log(`polled ${(await m.proactive.poll()).polled} event(s)`);
        if (sub === 'daemon') {
          // A manual run ignores the per-subject rerun gap; content dedup still applies (v5.19.0).
          const r = await m.daemon.runOnce({ force: true });
          console.log(`companion daemon: ran ${r.ran}, delivered ${r.events.length}, repeats not sent ${r.repeats}, skipped ${r.skipped.length}, errors ${r.errors.length}`);
          for (const s of r.skipped) console.log(`  skip ${s.skill}: ${s.reason}`);
          for (const e of r.errors) console.log(`  error ${e.skill}: ${e.error}`);
          return;
        }
        if (sub === 'briefing') {
          const b = await m.daemon.generateBriefing();
          return console.log(b.body);
        }
        return console.log('usage: mercury proactive <rules | events | digest | emit <source> <kind> [--title T] [--body B] | flush | poll | daemon | briefing>');
      }
      case 'user-profile': {
        const sub = a._[1];
        if (!sub || sub === 'show') {
          const p = m.profile.read();
          console.log(`Profile: ${m.profile.filePath}`);
          console.log(`\nExpectations (${p.expectations.length}):`);
          console.log(p.expectations.map((e) => `  - ${e}`).join('\n') || '  (none)');
          const keys = Object.keys(p.preferences);
          console.log(`\nPreferences (${keys.length}):`);
          console.log(keys.map((k) => `  - ${k}: ${JSON.stringify((p.preferences as Record<string, unknown>)[k])}`).join('\n') || '  (none)');
          console.log(`\nLearned facts (${p.learned.length}):`);
          console.log(p.learned.map((l) => `  - [${l.category}] ${l.value} (${l.confidence.toFixed(2)}, ${l.provenance})`).join('\n') || '  (none yet — run `mercury user-profile reflect`)');
          return;
        }
        if (sub === 'reflect') {
          const principal = await m.localPrincipal();
          const r = await m.reflectProfile(principal.userId);
          return console.log(`reflected over ${r.observations} observation(s): ${r.added} new, ${r.reinforced} reinforced`);
        }
        return console.log('usage: mercury user-profile <show | reflect>');
      }
      case 'insights':
        return cmd.insightsCmd(m, a);
      case 'memory-graph':
        return cmd.memoryGraphCmd(m, a);
      case 'journey':
        return cmd.journeyCmd(m, a);
      case 'hooks':
        return await cmd.hooksCmd(m, a);
      case 'selfextend':
        return await cmd.selfextendCmd(m, a);
      case 'decisions':
        return await cmd.decisionsCmd(m, a);
      case 'eval':
        return await cmd.evalCmd(m, a);
      case 'completion':
        return cmd.completionCmd(m, a);
      case 'logs':
        return cmd.logsCmd(m, a);
      case 'prompt-size':
        return cmd.promptSizeCmd(m, a);
      case 'migrate':
        return cmd.migrateCmd(m, a);
      case 'console':
        return await cmd.consoleCmd(m, a);
      case 'help':
        if (a._[1]) return console.log(m.help.get(a._[1]) ?? `No help topic "${a._[1]}". Topics:\n${m.help.index()}`);
        return console.log(`${HELP}\nHelp topics:\n${m.help.index()}`);
      default:
        console.error(`Unknown command "${command}".\n\n${HELP}`);
        process.exitCode = 2;
    }
  } finally {
    await m.shutdown();
  }
}

main(process.argv.slice(2)).then(
  () => process.exit(process.exitCode ?? 0),
  (err: unknown) => {
    console.error(`Error: ${(err as Error).message}`);
    process.exit(1);
  },
);
