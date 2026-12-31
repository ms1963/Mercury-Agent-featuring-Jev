#!/usr/bin/env node
/**
 * Writes the generated part of docs/reference from the source and the texts in scripts/docs:
 * CONFIGURATION, HTTP_API, TOOLS, BUILT_IN, ENVIRONMENT, DATA and SOURCE_MAP. The names, types, default
 * values, permissions, columns and fields come from the code, the explanations from scripts/docs/*.txt.
 *
 *   npm run build && node scripts/gen-reference.mjs            write the files
 *   npm run build && node scripts/gen-reference.mjs --check    only compare; exit code 1 when something is out of date
 *
 * What the code has and the texts do not explain is a problem, and so is the opposite. The test
 * tests/docs-complete.test.ts runs the same comparison.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');
const built = (pkg, file = 'index.js') => import(pathToFileURL(join(root, 'packages', pkg, 'dist', file)).href);
const tracked = (...patterns) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...patterns], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(join(root, f)));
const code = (v) => `\`${v}\``;
/** Text of a table cell. */
const cell = (v) => String(v).replace(/\s*\n\s*/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`), ''];
const banner = (source) => `<!-- Written by scripts/gen-reference.mjs from ${source}. Change it there, not here. -->`;
const anchor = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
const contents = (names) => [names.map((n) => `[${n}](#${anchor(n)})`).join(' · '), ''];

/** `## section`, introduction and `key: text` lines of a file in scripts/docs. */
function texts(file) {
  const sections = [];
  for (const line of read(`scripts/docs/${file}`).split('\n')) {
    if (line.startsWith('## ')) sections.push({ name: line.slice(3).trim(), intro: [], entries: [] });
    else if (!line.trim() || line.startsWith('# ')) continue;
    else {
      if (!sections.length) sections.push({ name: '', intro: [], entries: [] });
      const s = sections.at(-1);
      const m = /^([^\s:]+): (.*)$/.exec(line);
      if (m) s.entries.push([m[1], m[2]]);
      else if (s.entries.length) throw new Error(`scripts/docs/${file}: line without a name: ${line}`);
      else s.intro.push(line);
    }
  }
  return sections;
}

/** Compare what the code has with what is explained. */
function compare(what, inCode, explained, problems) {
  const doc = new Set();
  for (const k of explained) {
    if (doc.has(k)) problems.push(`${what}: ${k} is explained twice`);
    doc.add(k);
  }
  const have = new Set(inCode);
  for (const k of have) if (!doc.has(k)) problems.push(`${what}: ${k} is not explained`);
  for (const k of doc) if (!have.has(k)) problems.push(`${what}: ${k} is explained but does not exist`);
}

// ---------------------------------------------------------------- settings

/** Remove the layers around a zod type and keep what they say. */
function unwrap(schema) {
  const info = { nullable: false };
  let x = schema;
  for (;;) {
    const d = x.def;
    if (d.type === 'default' || d.type === 'prefault') {
      if (!('value' in info)) info.value = typeof d.defaultValue === 'function' ? d.defaultValue() : d.defaultValue;
      x = d.innerType;
    } else if (d.type === 'nullable') {
      info.nullable = true;
      x = d.innerType;
    } else if (['optional', 'readonly', 'catch'].includes(d.type)) x = d.innerType;
    else if (d.type === 'pipe') x = d.in.def.type === 'transform' ? d.out : d.in;
    else return { x, info };
  }
}

function typeName(x) {
  const d = x.def;
  switch (d.type) {
    case 'string': return 'text';
    case 'boolean': return '`true`, `false`';
    case 'number': {
      const real = (v, limit) => (v === null || v === undefined || Math.abs(v) === Infinity || Math.abs(v) >= limit ? undefined : v);
      const lo = real(x.minValue, Number.MAX_SAFE_INTEGER);
      const hi = real(x.maxValue, Number.MAX_SAFE_INTEGER);
      const name = x.isInt ? 'whole number' : 'number';
      return lo !== undefined && hi !== undefined ? `${name}, ${lo} to ${hi}` : lo !== undefined ? `${name}, from ${lo}` : hi !== undefined ? `${name}, up to ${hi}` : name;
    }
    case 'enum': return Object.values(d.entries).map(code).join(', ');
    case 'literal': return d.values.map((v) => code(JSON.stringify(v))).join(', ');
    case 'union': return [...new Set(d.options.map((o) => typeName(unwrap(o).x)))].join(' or ');
    case 'array': return `list of ${typeName(unwrap(d.element).x)}`;
    case 'record': return `names with ${typeName(unwrap(d.valueType).x)}`;
    case 'object': return 'entries';
    default: return 'any value';
  }
}

function settingsOf(schema) {
  const out = [];
  const visit = (s, key) => {
    const { x, info } = unwrap(s);
    const inside = (type, prefix) => {
      const i = unwrap(type).x;
      if (i.def.type === 'object') for (const [k, v] of Object.entries(i.shape)) visit(v, `${prefix}.${k}`);
    };
    if (x.def.type === 'object') return Object.entries(x.shape).forEach(([k, v]) => visit(v, key ? `${key}.${k}` : k));
    out.push({ key, type: typeName(x) + (info.nullable ? ' or `null`' : ''), value: info.value });
    if (x.def.type === 'record') inside(x.def.valueType, `${key}.<name>`);
    if (x.def.type === 'array') inside(x.def.element, `${key}[]`);
  };
  visit(schema, '');
  return out;
}

async function configuration(problems) {
  const { ConfigSchema } = await built('core', 'config/schema.js');
  const defaults = ConfigSchema.parse({});
  const settings = new Map(settingsOf(ConfigSchema).map((s) => [s.key, s]));
  const sections = texts('settings.txt');
  compare('setting', settings.keys(), sections.flatMap((s) => s.entries.map(([k]) => k)), problems);
  const valueOf = (s) => (/<name>|\[\]/.test(s.key) ? s.value : s.key.split('.').reduce((o, k) => o?.[k], defaults));
  const shown = (v) => (v === undefined ? '—' : v === '' ? 'empty' : Array.isArray(v) && !v.length ? 'empty list' : typeof v === 'object' && v && !Object.keys(v).length ? 'empty' : code(typeof v === 'string' ? v : JSON.stringify(v)));
  const out = [
    '# Configuration reference', '', banner('packages/core/src/config/schema.ts and scripts/docs/settings.txt'), '',
    `All ${settings.size} settings with their values and defaults. How to work with the configuration (files, order, profiles, secrets) is in the [administration guide](../ADMIN_GUIDE.md#configuration).`, '',
    'A setting is written in `config.yaml` in the levels its name shows: `server.port` is `port` below `server`. `<name>` stands for a name you choose, `[]` for the entries of a list. A default of — means: not set.', '',
    '| You want to | Command |', '|---|---|',
    '| see the value of a setting | `mercury config get server.port` |',
    '| change it | `mercury config set server.port 8080` |',
    '| see the whole configuration that is in use | `mercury config get` |',
    '| find the file | `mercury config path` |',
    '| go back to the default | delete the line in the file |',
    '| check the file | `mercury doctor`; a mistake in the file also stops the start with a message that names the setting |',
    '| set it only for one start | `MERCURY__server__port=8080 mercury serve` |', '',
    'A running server reads the file only when it starts, except for changes made in the web interface or through the [HTTP API](HTTP_API.md): they are in use at once where this is possible, and the interface says where a restart is needed.', '',
    '## Sections', '', ...contents(sections.map((s) => s.name)),
  ];
  for (const s of sections) {
    out.push(`## ${s.name}`, '');
    if (s.intro.length) out.push(...s.intro, '');
    out.push(...table(['Setting', 'Values', 'Default', 'What it does'], s.entries.filter(([k]) => settings.has(k)).map(([k, t]) => [code(k), settings.get(k).type, shown(valueOf(settings.get(k))), t])));
  }
  return out;
}

// ---------------------------------------------------------------- HTTP routes

const parse = (file) => ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
const literal = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined);

function routesOf() {
  const found = [];
  for (const file of tracked('packages/server/src/*.ts', 'packages/server/src/routes/*.ts')) {
    const sf = parse(file);
    const helpers = new Map(); // local functions that check who is asking
    const constants = new Map();
    const checks = (node) => {
      const list = [];
      const visit = (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
          if (n.expression.text === 'auth') list.push(n.arguments[1] ? literal(n.arguments[1]) ?? 'signed in' : 'signed in');
          else if (helpers.has(n.expression.text)) list.push(...helpers.get(n.expression.text));
        }
        ts.forEachChild(n, visit);
      };
      visit(node);
      return [...new Set(list)];
    };
    const collect = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        if (literal(n.initializer)) constants.set(n.name.text, literal(n.initializer));
        if (ts.isArrowFunction(n.initializer) && n.name.text !== 'auth') { const c = checks(n.initializer); if (c.length) helpers.set(n.name.text, c); }
      }
      // `for (const base of ['/api/a', '/api/b'])`: the first name is the current one.
      if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer) && ts.isArrayLiteralExpression(n.expression) && literal(n.expression.elements[0])) constants.set(n.initializer.declarations[0].name.getText(), literal(n.expression.elements[0]));
      if (ts.isFunctionDeclaration(n) && n.name && !/^register/.test(n.name.text)) { const c = checks(n); if (c.length) helpers.set(n.name.text, c); }
      ts.forEachChild(n, collect);
    };
    collect(sf);
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.getText() === 'app' && /^(get|post|put|patch|delete)$/.test(n.expression.name.text)) {
        const a = n.arguments[0];
        const path = literal(a) ?? constants.get(a.getText()) ?? (ts.isTemplateExpression(a) ? a.head.text + a.templateSpans.map((s) => (constants.get(s.expression.getText()) ?? `\${${s.expression.getText()}}`) + s.literal.text).join('') : a.getText().endsWith('mcp.server.path') ? '/mcp' : a.getText());
        found.push({ route: `${n.expression.name.text.toUpperCase()} ${path}`, checks: checks(n.arguments.at(-1)), file });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return found;
}

async function httpApi(problems) {
  const { ACTION_SCOPES, ADMIN_ACTIONS } = await built('core');
  const routes = new Map(routesOf().map((r) => [r.route, r]));
  const sections = [];
  const explained = [];
  let block;
  for (const line of read('scripts/docs/http-api.txt').split('\n')) {
    if (line.startsWith('## ')) sections.push({ name: line.slice(3).trim(), blocks: [], intro: [] });
    else if (line.startsWith('# ')) continue;
    else if (/^(GET|POST|PUT|PATCH|DELETE) \//.test(line)) {
      explained.push(line.trim());
      sections.at(-1).blocks.push((block = { route: line.trim(), text: [] }));
    } else if (!line.trim()) block = undefined;
    else if (block) block.text.push(line);
    else sections.at(-1)?.intro.push(line);
  }
  compare('route', routes.keys(), explained, problems);
  for (const s of sections) for (const b of s.blocks) if (!b.text.length) problems.push(`route: ${b.route} has no explanation`);
  const need = (route) => {
    const c = routes.get(route)?.checks ?? [];
    if (!c.length) return 'none, or as described';
    return c.map((x) => (x === 'signed in' ? x : `${code(x)}${ADMIN_ACTIONS.includes(x) ? ', administrators' : ''}`)).join('; ');
  };
  const out = [
    '# HTTP API', '', banner('packages/server/src/routes and scripts/docs/http-api.txt'), '',
    `All ${routes.size} addresses of the server. Everything the web interface does goes through them, so that you can do it from your own programs, too. How to connect another program step by step is in the [integration guide](../INTEGRATION_GUIDE.md#your-own-programs-over-http).`, '',
    '## Basics', '',
    'Send and receive JSON (`content-type: application/json`). Sign in with a header `Authorization: Bearer <token>`. The token is an API token (`mercury token create <name> --scopes chat --user <user>`, or the panel Account in the web interface) or the answer of `POST /api/auth/login`. Only `GET /api/events` also takes it as `?token=`, because browsers cannot send headers there.', '',
    '```bash', "curl -s http://127.0.0.1:3000/api/chat \\", "  -H 'authorization: Bearer mrc_…' -H 'content-type: application/json' \\", "  -d '{\"message\":\"What time is it in Tokyo?\"}'", '```', '',
    'An error has a status of 400 or more and the body `{"error": "what happened", "code": "…", "help": "topic"}`. `code` and `help` are there when Mercury knows more; `mercury help <topic>` explains it. Errors inside the server only say `internal error; see server logs`. The answer 429 means that more than `server.rateLimit.max` requests came from one address in `server.rateLimit.windowMs`.', '',
    '### Permissions', '',
    'Each address names the permission it needs. People who sign in have all permissions of their role. An API token has only those of its scopes, and never more than its owner.', '',
    ...table(['Permission', 'Scope of the token', 'Who'], Object.entries(ACTION_SCOPES).map(([a, s]) => [code(a), code(s), ADMIN_ACTIONS.includes(a) ? 'administrators' : 'everybody, within the policy of the user'])),
    'The scope `*` contains all scopes, and `agent` contains `chat`. "signed in" means that any valid token is enough.', '',
    '## Contents', '', ...contents(sections.map((s) => s.name)),
  ];
  for (const s of sections) {
    out.push(`## ${s.name}`, '');
    if (s.intro.length) out.push(...s.intro, '');
    for (const b of s.blocks) out.push(`### ${code(b.route)}`, '', `Permission: ${need(b.route)}`, '', ...b.text, '');
  }
  return out;
}

// ---------------------------------------------------------------- tools

const TOOLSET_TITLES = { files: 'Files', terminal: 'Terminal', process: 'Processes', web: 'Web', browser: 'Browser', code: 'Code', git: 'Git', forge: 'Code hosting', docs: 'Documentation of packages', notebook: 'Notebooks', media: 'Media', database: 'Databases', utility: 'Small helpers', data: 'Data', system: 'System', memory: 'Memory', skills: 'Skills', agents: 'Agents and workflows', schedule: 'Schedules', messaging: 'Messages', decisions: 'Decisions', vector: 'Vector search', wiki: 'Wiki', documents: 'Documents', exec: 'Commands' };

const paramType = (p) => (p.enum ? p.enum.map((v) => code(v)).join(', ') : p.type === 'array' ? `list of ${p.items?.type === 'object' ? 'entries' : ({ string: 'texts', number: 'numbers' }[p.items?.type] ?? 'values')}` : p.type === 'object' ? 'entries' : ({ string: 'text', boolean: '`true`, `false`' }[p.type] ?? p.type ?? 'any value'));

async function tools(problems) {
  const { BUILTIN_TOOLS } = await built('tools');
  const sets = new Map();
  for (const t of BUILTIN_TOOLS) (sets.get(t.toolset) ?? sets.set(t.toolset, []).get(t.toolset)).push(t);
  for (const s of sets.keys()) if (!TOOLSET_TITLES[s]) problems.push(`toolset: ${s} has no title in scripts/gen-reference.mjs`);
  const title = (s) => `${TOOLSET_TITLES[s] ?? s} (${s})`;
  const notes = (t) => [`risk ${code(t.risk)}`, t.sensitive && 'needs a grant when `security.grants.enabled` is on', t.hostAccess && 'works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides', t.needsApproval && 'can ask by itself', t.untrustedOutput && 'its result counts as text from outside', t.timeoutMs && `at most ${t.timeoutMs / 1000} s`, t.maxOutputChars && `result up to ${t.maxOutputChars.toLocaleString('en')} characters`].filter(Boolean).join('; ');
  const out = [
    '# Tools', '', banner('packages/tools/src'), '',
    `The ${BUILTIN_TOOLS.length} built-in tools in ${sets.size} toolsets, with their arguments. The model calls them by itself. Tools from MCP servers, plugins and your own tools come on top: [integration guide](../INTEGRATION_GUIDE.md#mcp-servers), [developer guide](../DEVELOPER_GUIDE.md#extend-mercury).`, '',
    'Whether a tool may run at all, and whether it asks first, depends on its light, the rules and the user: [security](../SECURITY.md#what-an-agent-may-do). `mercury tools list` shows the light of every tool, `mercury tools state <tool> red` sets one. A program can call a tool without a model with `POST /api/tools/:name/run` ([HTTP API](HTTP_API.md)).', '',
    'The risk is `safe` (reads or calculates), `moderate` (changes something that can be taken back, or goes to the internet) or `dangerous`.', '',
    '## Toolsets', '', ...table(['Toolset', 'Tools', 'Names'], [...sets].map(([s, list]) => [`[${TOOLSET_TITLES[s] ?? s}](#${anchor(title(s))}) ${code(s)}`, list.length, list.map((t) => code(t.name)).join(', ')])),
  ];
  for (const [s, list] of sets) {
    out.push(`## ${title(s)}`, '');
    for (const t of list) {
      out.push(`### ${code(t.name)}`, '', t.description, '', `${notes(t).replace(/^r/, 'R')}.`, '');
      const required = new Set(t.parameters?.required ?? []);
      const rows = Object.entries(t.parameters?.properties ?? {}).map(([k, p]) => [code(k) + (required.has(k) ? ' (needed)' : ''), paramType(p), p.description ?? '—']);
      out.push(...(rows.length ? table(['Argument', 'Values', 'Meaning'], rows) : ['No arguments.', '']));
    }
  }
  return out;
}

// ---------------------------------------------------------------- what comes with Mercury

async function builtIn() {
  const core = await built('core');
  const { MCP_PRESETS } = await built('mcp');
  const { languageServers } = await built('tools');
  const front = (file) => /^---\n([\s\S]*?)\n---/.exec(read(file))?.[1] ?? '';
  const field = (text, name) => new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(text)?.[1].replace(/^(['"])(.*)\1$/, '$2') ?? '';
  const skills = readdirSync(join(root, 'skills')).sort().map((d) => ({ name: d, text: front(`skills/${d}/SKILL.md`) }));
  const packaged = readdirSync(join(root, 'plugins'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => JSON.parse(read(`plugins/${d.name}/package.json`)));
  const origin = { official: 'official', 'official-archived': 'official, no longer maintained', community: 'community' };
  const voices = (list) => table(['Name', 'What it is', 'Needs the internet'], Object.entries(list).map(([k, v]) => [code(k), v.description, v.reach === 'online' ? 'yes' : 'no']));
  return [
    '# What comes with Mercury', '', banner('the source, skills, personalities, workflows and plugins'), '',
    'Everything Mercury can use without you writing it. The [tools](TOOLS.md) have their own list.', '',
    '## Contents', '', ...contents(['Ways of working', 'Kinds of workflow', 'Workflows', 'Skills', 'Personalities', 'MCP servers', 'Plugins', 'Language servers', 'Speaking', 'Listening', 'Hooks']),
    '## Ways of working', '', 'How an agent goes about a task. With `auto`, Mercury chooses; `/pattern <name>`, the choice in the message box or `agent.pattern` sets one. More: `mercury help patterns`.', '',
    ...table(['Name', 'What it does'], core.BUILTIN_PATTERNS.map((p) => [code(p.name), p.description])),
    '## Kinds of workflow', '', 'The `type` of a workflow file. More: `mercury help workflows`.', '',
    ...table(['Type', 'What it does'], core.BUILTIN_TEMPLATES.map((p) => [code(p.type), p.description])),
    '## Workflows', '', 'Ready workflows. Start one with `mercury workflow run <name> "<task>"` or in the panel Workflows.', '',
    ...table(['Name', 'What it does', 'Type'], readdirSync(join(root, 'workflows')).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => { const t = read(`workflows/${f}`); return [code(field(t, 'name')), field(t, 'description'), code(field(t, 'type'))]; })),
    '## Skills', '', 'Instructions for a kind of task. Mercury picks them by their description; `/<name>` uses one on purpose. The ones for suggestions are used by the [proactive work](../help/proactive.md). More: `mercury help skills`.', '',
    ...table(['Name', 'What it is for', 'For suggestions'], skills.map((s) => [code(s.name), field(s.text, 'description'), /^\s+proactive:\s*true/m.test(s.text) ? 'yes' : 'no'])),
    '## Personalities', '', 'The way Mercury talks. Choose one with `/personality <name>` or `agent.personality`; your own are files in the folder `personalities` of the data folder.', '',
    ...table(['Name', 'What it says'], readdirSync(join(root, 'personalities')).sort().map((f) => [code(f.replace(/\.md$/, '')), (/\n([^#\n].*?[.!])(\s|$)/.exec(read(`personalities/${f}`).replace(/^You are Mercury\.\s*/m, ''))?.[1] ?? '').replace(/^You are Mercury, (.)/, (_, c) => c.toUpperCase())])),
    '## MCP servers', '', '`mercury mcp enable <name>` switches one on after its variables are set. It is not part of Mercury: the first start downloads the package. Step by step: [integration guide](../INTEGRATION_GUIDE.md#mcp-servers).', '',
    ...table(['Name', 'What it does', 'Variables', 'Package', 'Origin'], MCP_PRESETS.map((p) => [code(p.name), p.description, p.requiredEnv.map(code).join(', ') || '—', code(p.pkg), origin[p.provenance]])),
    '## Plugins', '', 'In the package, but not in use until `mercury plugins install <name>`. More: `mercury help memory`.', '',
    ...table(['Name', 'What it does'], packaged.map((p) => [code(p.name.replace(/^@[^/]+\//, '')), p.description])),
    '## Language servers', '', 'Programs that know your code. Mercury uses them when they are installed. More: `mercury help coding`.', '',
    ...table(['Name', 'Language', 'File endings', 'How to get it'], languageServers().map((s) => [code(s.id), s.name, Object.keys(s.files).map((e) => `.${e.replace(/^\./, '')}`).join(' '), s.install.how.replace(/mercury language-servers install \w+/, '`$&`')])),
    '## Speaking', '', 'Choices for `mercury voice use`. More: `mercury help voice`.', '', ...voices(core.TTS_PRESETS),
    '## Listening', '', ...voices(core.STT_PRESETS),
    '## Hooks', '', `Events for [hooks](../DEVELOPER_GUIDE.md#hooks): ${core.HOOK_NAMES.map(code).join(', ')}. ${[...core.GATING_HOOKS].map(code).join(' and ')} can stop what is about to happen.`, '',
  ];
}

// ---------------------------------------------------------------- environment

/** Names of variables that the source and the scripts read. */
function variablesOf() {
  const names = new Set();
  const name = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/;
  const isEnv = (n) => /(^|\.)(env|envMap)$/.test(n.getText().replace(/[?!()]|as NodeJS.ProcessEnv/g, '').trim());
  for (const file of tracked('packages/*/src/**/*.ts', 'packages/*/src/*.ts', 'plugins/*/*.js', 'plugins/*/*.mjs')) {
    const visit = (n) => {
      if (ts.isPropertyAccessExpression(n) && isEnv(n.expression) && /^[A-Z][A-Z0-9_]+$/.test(n.name.text)) names.add(n.name.text);
      if (ts.isElementAccessExpression(n) && isEnv(n.expression) && literal(n.argumentExpression)) names.add(literal(n.argumentExpression));
      if (literal(n)) {
        if (name.test(n.text)) names.add(n.text);
        for (const m of n.text.matchAll(/\$\{([A-Z][A-Z0-9_]+)\}/g)) names.add(m[1]);
      }
      if (ts.isPropertyAssignment(n) && /^MERCURY_/.test(n.name.getText())) names.add(n.name.getText());
      ts.forEachChild(n, visit);
    };
    visit(parse(file));
  }
  for (const file of tracked('install.sh', 'scripts/self-update.sh', 'scripts/mercury-*.sh', 'scripts/mercury-*.ps1')) {
    for (const m of read(file).matchAll(/\$\{((?:MERCURY|OPENROUTER)_[A-Z0-9_]+)(?::?[-+=?])|\$env:((?:MERCURY|OPENROUTER)_[A-Z0-9_]+)/g)) names.add(m[1] ?? m[2]);
  }
  return names;
}

function environment(problems) {
  const sections = texts('environment.txt');
  const explained = sections.flatMap((s) => s.entries.map(([k]) => k));
  const ignore = new Set(read('scripts/docs/environment.txt').split('\n').filter((l) => l.startsWith('# not explained: ')).flatMap((l) => l.slice(17).trim().split(/[\s,]+/)));
  const inCode = [...variablesOf()].filter((n) => !ignore.has(n));
  const base = /const BASE_ENV = \[([\s\S]*?)\];/.exec(read('packages/tools/src/terminal/backends.ts'))[1].match(/'[A-Za-z_]+'/g).map((s) => code(s.slice(1, -1)));
  compare('variable', inCode.filter((n) => explained.includes(n) || !base.includes(code(n))), explained, problems);
  const out = [
    '# Environment variables', '', banner('the source and scripts/docs/environment.txt'), '',
    'Mercury reads variables from its surroundings and from the files `.env` in the current folder and `~/.mercury/.env`, one `NAME=value` per line. A variable that is set already is not changed by the files, and the current folder counts more than `~/.mercury`. Keep `~/.mercury/.env` readable only for yourself (`chmod 600`).', '',
    '## Contents', '', ...contents([...sections.map((s) => s.name), 'What commands of the agent can see']),
  ];
  for (const s of sections) {
    out.push(`## ${s.name}`, '');
    if (s.intro.length) out.push(...s.intro, '');
    out.push(...table(['Variable', 'What it does'], s.entries.map(([k, t]) => [code(k), t])));
  }
  out.push('## What commands of the agent can see', '', `A command the agent runs does not get the variables of Mercury, so that no key can leak. It gets only these, all that begin with \`LC_\`, and the names in \`tools.terminal.envPassthrough\`: ${base.join(', ')}.`, '');
  return out;
}

// ---------------------------------------------------------------- database and events

function tablesOf() {
  const tables = new Map();
  let version = 0;
  const text = read('packages/core/src/db/migrations.ts');
  const parts = [...text.matchAll(/\/\*\s*(\d+):[^*]*\*\/\s*`([\s\S]*?)`/g)];
  const steps = parts.length ? parts.map((m) => [Number(m[1]), m[2]]) : [];
  const first = /MIGRATIONS[^`]*?`([\s\S]*?)`/.exec(text);
  if (first && !steps.some(([n]) => n === 1)) steps.unshift([1, first[1]]);
  for (const [n, sql] of steps) {
    version = Math.max(version, n);
    const clean = sql.replace(/--[^\n]*/g, '');
    for (const m of clean.matchAll(/CREATE (VIRTUAL )?TABLE (?:IF NOT EXISTS )?(\w+)(?: USING fts5)?\s*\(/g)) {
      let depth = 1;
      let i = m.index + m[0].length;
      const start = i;
      while (depth && i < clean.length) { if (clean[i] === '(') depth++; if (clean[i] === ')') depth--; i++; }
      const columns = [];
      let part = '';
      let d = 0;
      for (const c of `${clean.slice(start, i - 1)},`) {
        if (c === '(') d++;
        if (c === ')') d--;
        if (c === ',' && !d) { const w = part.trim(); if (w && !/^(PRIMARY KEY|UNIQUE|FOREIGN KEY|CHECK)\b/i.test(w)) columns.push(w.split(/\s+/)[0]); part = ''; } else part += c;
      }
      tables.set(m[2], { since: n, columns });
    }
    for (const m of clean.matchAll(/ALTER TABLE (\w+) ADD COLUMN (\w+)/g)) tables.get(m[1]).columns.push(m[2]);
  }
  return { tables, version };
}

function eventsOf() {
  const events = new Map();
  const add = (name, keys, file) => {
    const e = events.get(name) ?? events.set(name, { fields: new Set(), files: new Set() }).get(name);
    keys.forEach((k) => e.fields.add(k));
    e.files.add(file);
  };
  const names = (n) => {
    if (literal(n)) return [literal(n)];
    if (ts.isConditionalExpression(n)) return [...names(n.whenTrue), ...names(n.whenFalse)];
    if (ts.isAsExpression(n) || ts.isParenthesizedExpression(n)) return names(n.expression);
    if (ts.isTemplateExpression(n)) return [n.getText()];
    return [];
  };
  /** Field names of an object, including the ones that are only there sometimes. */
  const fields = (n) => {
    if (!n) return [];
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return fields(n.expression);
    if (ts.isConditionalExpression(n)) return [...fields(n.whenTrue), ...fields(n.whenFalse)];
    if (ts.isBinaryExpression(n)) return fields(n.right);
    if (!ts.isObjectLiteralExpression(n)) return [];
    return n.properties.flatMap((p) => (ts.isSpreadAssignment(p) ? fields(p.expression) : [p.name.getText().replace(/^['"]|['"]$/g, '')]));
  };
  /** Fields of the events that a method `emit(type, …)` of the same file sends on. */
  const wrapped = (sf, at) => {
    if (at.parent.expression.getText() !== 'this.emit') return undefined;
    let found;
    const look = (n) => {
      if (ts.isMethodDeclaration(n) && n.name.getText() === 'emit') {
        const inner = (x) => { if (ts.isPropertyAssignment(x) && x.name.getText() === 'data') found ??= fields(x.initializer); else ts.forEachChild(x, inner); };
        inner(n);
      } else ts.forEachChild(n, look);
    };
    look(sf);
    return found;
  };
  for (const file of tracked('packages/*/src/**/*.ts', 'packages/*/src/*.ts')) {
    const sf = parse(file);
    const visit = (n) => {
      if (ts.isCallExpression(n) && /(^|\.)emit$/.test(n.expression.getText().replace(/[?!]/g, '')) && n.arguments[0]) {
        const [a, b] = n.arguments;
        if (ts.isObjectLiteralExpression(a)) {
          const prop = (k) => a.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === k)?.initializer;
          const type = prop('type');
          for (const name of type ? names(type) : []) add(name, fields(prop('data')), file);
        } else if (n.arguments.length === 2) for (const name of names(a)) if (/^[a-z_]+(\.[a-z_]+)*$/.test(name)) add(name, wrapped(sf, a) ?? fields(b), file);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return events;
}

function data(problems) {
  const { tables, version } = tablesOf();
  const about = new Map(texts('tables.txt').flatMap((s) => s.entries));
  compare('table', tables.keys(), about.keys(), problems);
  const events = eventsOf();
  const eventText = new Map(texts('events.txt').flatMap((s) => s.entries));
  compare('event', events.keys(), eventText.keys(), problems);
  return [
    '# Data and events', '', banner('packages/core/src/db/migrations.ts, the source and scripts/docs/tables.txt and events.txt'), '',
    'What Mercury stores and what it reports while it works. Where the files are, how to back them up and how long they are kept is in the [administration guide](../ADMIN_GUIDE.md#data-backup-and-restore).', '',
    '## Contents', '', ...contents(['Database', 'Events']),
    '## Database', '',
    `One SQLite file, \`mercury.db\` in the data folder, in WAL mode (so \`mercury.db-wal\` and \`mercury.db-shm\` belong to it while Mercury runs). It is at version ${version}, which \`PRAGMA user_version\` shows. Mercury brings an older file up to date when it starts; there is no way back to an older version except a backup. Times are UTC in ISO 8601, columns with structures hold JSON as text.`, '',
    'Read it as you like. Change it only with the commands or the HTTP API: they also keep the full-text index, the audit log and the files in step.', '',
    ...table(['Table', 'What it holds', 'Columns'], [...tables].map(([t, v]) => [code(t), about.get(t) ?? '', v.columns.map(code).join(', ')])),
    '## Events', '',
    'Every step of a run is an event `{id, type, ts, runId, sessionId, userId, spanId, parentSpanId, data}`. You see them in the panel Observability, with `mercury replay <run>`, as a stream from `GET /api/events` and, for a plugin, from `ctx.bus`. They are stored in the table `events`, except where the list says otherwise. `data` holds the fields named here; not every field is always there.', '',
    ...table(['Event', 'When', 'Fields in `data`'], [...events].sort(([a], [b]) => a.localeCompare(b)).map(([k, e]) => [code(k), eventText.get(k) ?? '', [...e.fields].map(code).join(', ') || '—'])),
  ];
}

// ---------------------------------------------------------------- source files

/** First sentence of the comment at the top of a source file. */
function headerOf(file) {
  const m = /^(?:#![^\n]*\n)?\s*\/\*\*?([\s\S]*?)\*\//.exec(read(file)) ?? /^(?:#![^\n]*\n)?((?:\s*\/\/[^\n]*\n)+)/.exec(read(file));
  if (!m) return '';
  const lines = m[1].split('\n').map((l) => l.replace(/^\s*(\*|\/\/)\s?/, '').trim());
  while (lines.length && !lines[0]) lines.shift();
  const end = lines.findIndex((l) => !l);
  const text = (end < 0 ? lines : lines.slice(0, end)).join(' ').replace(/\{@link ([^}]+)\}/g, '$1').replace(/\s*\((?:[^()]*\b)?v\d+\.\d+\.\d+[^()]*\)/g, '').replace(/\s*\(Feature:[^)]*\)/g, '').replace(/\s*\((?:Phase|Tier)[^)]*\)/g, '');
  const clean = text.replace(/\s*\((?:see )?(?:docs\/)?GAPS[^)]*\)/g, '').replace(/^v\d+\.\d+\.\d+\s*[—:-]\s*/, '').replace(/\s*\(v\d[^)]*\)/g, '');
  const sentences = clean.match(/.*?[.:!](?=\s+[A-Z`*(-]|\s*$)|.+$/g) ?? [clean];
  let out = '';
  for (const s of sentences) if (!out || out.length < 60) out += s;
  return out.replace(/:$/, '.').replace(/\s+/g, ' ').trim();
}

function sourceMap(problems) {
  const files = tracked('packages/*/src/**/*.ts', 'packages/*/src/*.ts').filter((f, i, all) => all.indexOf(f) === i).sort();
  const groups = new Map();
  for (const f of files) {
    const g = dirname(f);
    (groups.get(g) ?? groups.set(g, []).get(g)).push(f);
    if (!headerOf(f)) problems.push(`source: ${f} has no comment at its top`);
  }
  const lines = files.reduce((n, f) => n + read(f).split('\n').length, 0);
  return [
    '# Source map', '', banner('the comment at the top of each source file'), '',
    `Which file does what: ${files.length} files with about ${Math.round(lines / 1000)},000 lines of TypeScript in ${new Set(files.map((f) => f.split('/')[1])).size} packages. How the parts work together is in the [developer guide](../DEVELOPER_GUIDE.md).`, '',
    ...[...groups].sort(([a], [b]) => a.localeCompare(b)).flatMap(([g, list]) => [`## ${g}`, '', ...table(['File', 'What it does'], list.map((f) => [`[${f.slice(g.length + 1)}](../../${f})`, headerOf(f)]))]),
  ];
}

// ----------------------------------------------------------------

/** All generated files with their text, and what does not fit together. */
export async function reference() {
  const problems = [];
  const parts = { CONFIGURATION: configuration, HTTP_API: httpApi, TOOLS: tools, BUILT_IN: builtIn, ENVIRONMENT: environment, DATA: data, SOURCE_MAP: sourceMap };
  const files = {};
  for (const [name, make] of Object.entries(parts)) files[`docs/reference/${name}.md`] = `${(await make(problems)).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
  for (const [f, text] of Object.entries(files)) if (!existsSync(join(root, f)) || read(f) !== text) problems.push(`${f} is out of date: node scripts/gen-reference.mjs`);
  return { files, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  const { files, problems } = await reference();
  if (!check) {
    mkdirSync(join(root, 'docs/reference'), { recursive: true });
    for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
  }
  const open = check ? problems : problems.filter((p) => !p.endsWith('gen-reference.mjs'));
  open.forEach((p) => console.error(p));
  console.log(open.length ? `${open.length} problems` : `${Object.keys(files).length} files ${check ? 'are up to date' : 'written'}`);
  if (open.length) process.exitCode = 1;
}
