/**
 * The documentation covers what the program can do, and names nothing that does not exist.
 *
 * docs/reference is written from the code (scripts/gen-reference.mjs) and must be up to date; the program that
 * writes it reports every setting, address, table and event without an explanation. COMMANDS.md is written by
 * hand and compared with the commands and options in the code. All other documents may only name commands,
 * options, settings, files and headings that exist.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTION_SCOPES, ADMIN_ACTIONS } from '@mercury/core';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const tracked = execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8' }).split('\n').filter((p) => p && existsSync(join(root, p)));
/** The history may name what is gone; skills and templates are texts for a model or a new project. */
const documents = tracked.filter((p) => !/^(tests|skills|templates|packages)\/|CHANGELOG|LICENSES/.test(p));

const CLI = execFileSync('git', ['ls-files', 'packages/cli/src'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).map(read).join('\n');
const commands = new Set([...read('packages/cli/src/bin.ts').matchAll(/^ {6}case '([\w-]+)':/gm)].map((m) => m[1]!));
for (const word of ['new', 'version', 'help']) commands.add(word);
const options = new Set([...CLI.matchAll(/(?:flags\.|flags\['|flag\(a, '|above\(a, ')([a-z][a-zA-Z-]*)/g)].map((m) => m[1]!));
for (const m of read('packages/cli/src/args.ts').match(/new Set\(\[(.*?)\]\)/s)![1]!.matchAll(/'([\w-]+)'/g)) options.add(m[1]!);
// The first setup reads its answers through one helper; its options are in the usage text.
for (const m of read('packages/cli/src/bin.ts').matchAll(/--([a-z][a-z-]+)/g)) options.add(m[1]!);
options.add('config').add('version');
const reference = read('docs/reference/COMMANDS.md');

/** Heading → the anchor GitHub gives it. */
const slug = (h: string) => h.trim().toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const withoutCode = (text: string) => text.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, '');
export function anchors(text: string): Set<string> {
  const seen = new Map<string, number>();
  const all = new Set<string>();
  for (const m of withoutCode(text).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const s = slug(m[1]!);
    const n = seen.get(s) ?? 0;
    seen.set(s, n + 1);
    all.add(n ? `${s}-${n}` : s);
  }
  for (const m of text.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) all.add(m[1]!);
  return all;
}

describe('docs/reference', () => {
  it('is what the code says, and leaves nothing without an explanation', async () => {
    const { reference: build } = (await import(pathToFileURL(join(root, 'scripts/gen-reference.mjs')).href)) as { reference(): Promise<{ files: Record<string, string> | Map<string, string>; problems: string[] }> };
    const { files, problems } = await build();
    expect(problems, 'add the missing explanations in scripts/docs/').toEqual([]);
    const entries = files instanceof Map ? [...files] : Object.entries(files);
    expect(entries.length).toBeGreaterThan(5);
    const old = entries.filter(([name, text]) => { const p = name.includes('/') ? name : `docs/reference/${name}`; return !existsSync(join(root, p)) || read(p) !== text; }).map(([name]) => name);
    expect(old, 'run: node scripts/gen-reference.mjs').toEqual([]);
  }, 60_000);

  it('has the diagrams that scripts/gen-diagrams.mjs draws, and every one stands in a document', async () => {
    const { diagrams } = (await import(pathToFileURL(join(root, 'scripts/gen-diagrams.mjs')).href)) as { diagrams(): Record<string, string> };
    const files = Object.entries(diagrams());
    expect(files.length).toBeGreaterThan(9);
    expect(files.filter(([path, text]) => !existsSync(join(root, path)) || read(path) !== text).map(([path]) => path), 'run: node scripts/gen-diagrams.mjs').toEqual([]);
    const all = documents.map(read).join('\n');
    expect(files.filter(([path]) => !all.includes(path.replace('docs/', ''))).map(([path]) => path)).toEqual([]);
  });

  it('keeps no document or picture that nothing leads to', () => {
    const files = execFileSync('git', ['ls-files', 'docs', 'examples', 'packages/*.md', 'plugins/*.md', 'scripts/*.md'], { cwd: root, encoding: 'utf8' }).split('\n').filter((p) => p && existsSync(join(root, p)));
    const all = [...documents, 'mercury.example.yaml'].map((p) => ({ p, text: read(p) }));
    // The cheat sheets are written as HTML and read as PDF; the program itself reads the help topics, a second test compares both languages.
    const source = (p: string) => /_Cheatsheet\.html$/.test(p) || p.startsWith('docs/help/');
    const named = (p: string) => { const name = p.endsWith('/README.md') ? p.split('/').slice(-2).join('/') : p.split('/').pop()!; return all.some((d) => d.p !== p && d.text.includes(name)); };
    expect(files.length).toBeGreaterThan(40);
    expect(files.filter((p) => !source(p) && !named(p)), 'link it from a document, or delete it').toEqual([]);
  });

  it('COMMANDS.md names every command of the program', () => {
    expect(commands.size).toBeGreaterThan(50);
    const aliases = new Set(['tz', 'receipts', 'route', 'chat']);
    expect([...commands].filter((c) => !aliases.has(c) && !new RegExp(`\`mercury ${c}\\b`).test(reference))).toEqual([]);
  });

  it('COMMANDS.md names every option', () => {
    // --help prints the usage of a command, --yes is another word for --force, --folders for --folder, -v is explained in the text.
    const known = new Set(['help', 'yes', 'folders', 'v', 'h', 'mode', 'no-services', 'stream', 'watch']);
    expect([...options].filter((o) => !known.has(o) && !new RegExp(`--${o}(?![\\w-])`).test(reference))).toEqual([]);
  });

  it('COMMANDS.md names every command of a conversation', () => {
    const names = [...read('packages/core/src/agent/commands.ts').matchAll(/^\s+add\('([\w-]+)'/gm)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(25);
    expect(names.filter((n) => !new RegExp(`\`/${n}\\b`).test(reference))).toEqual([]);
  });
});

describe('the documents name only what exists', () => {
  const settings = [...read('docs/reference/CONFIGURATION.md').matchAll(/^\| `([\w.<>[\]*-]+)` \|/gm)].map((m) => m[1]!);
  const sections = new Set(settings.map((s) => s.split('.')[0]!));
  const patterns = settings.map((s) => s.split('.').map((p) => (/^<.*>$/.test(p) ? '*' : p.replace(/\[\]$/, ''))));
  const events = new Set([...read('scripts/docs/events.txt').matchAll(/^([a-z][\w.]+)/gm)].map((m) => m[1]!));
  /** Rights and entries of the audit log are written the same way. */
  const words = new Set<string>([...Object.keys(ACTION_SCOPES), ...ADMIN_ACTIONS]);
  for (const m of execFileSync('git', ['grep', '-hoE', "'[a-z]+(\\.[a-z_]+)+'", '--', ':(glob)packages/*/src/**/*.ts'], { cwd: root, encoding: 'utf8' }).matchAll(/'(.+)'/g)) words.add(m[1]!);
  /** The setting itself, a group of settings, or something inside a value that is free. */
  const isSetting = (name: string) => {
    const parts = name.replace(/\[\w*\]/g, '').split('.');
    return patterns.some((p) => parts.every((part, i) => i >= p.length || p[i] === '*' || part === '*' || p[i] === part || /^<.*>$/.test(part)));
  };

  it('knows the settings', () => {
    expect(settings.length).toBeGreaterThan(400);
    expect(isSetting('server.port')).toBe(true);
    expect(isSetting('server')).toBe(true);
    expect(isSetting('server.nothing')).toBe(false);
  });

  it.each(documents)('%s', (p) => {
    const text = read(p);
    const wrong: string[] = [];
    // Commands and their options, in code only: a sentence may say "Mercury starts".
    const code = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!).concat([...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].flatMap((m) => m[1]!.split('\n')));
    for (const line of code) {
      const m = /^\s*(?:\$ |> )?(?:MERCURY\w+=\S+ )*mercury ([a-z][\w-]*)(.*)$/.exec(line);
      if (!m || /^(Mercury|agent)$/.test(m[1]!)) continue;
      if (!commands.has(m[1]!)) wrong.push(`command: mercury ${m[1]}`);
      const own = m[2]!.split(/\s(?:#|\||&&|;)\s/)[0]!.split(' -- ')[0]!.replace(/"[^"]*"|'[^']*'/g, '');
      for (const o of own.matchAll(/(?:^|[\s[(|])--([a-z][\w-]*)/g)) if (!options.has(o[1]!)) wrong.push(`option: mercury ${m[1]} --${o[1]}`);
    }
    for (const m of withoutCode(text).matchAll(/`([a-z][a-zA-Z]+(?:\.[a-zA-Z<>*_-]+)+)`/g)) {
      if (sections.has(m[1]!.split('.')[0]!) && !isSetting(m[1]!) && !NOT_SETTINGS.test(m[1]!) && !events.has(m[1]!) && !words.has(m[1]!)) wrong.push(`setting: ${m[1]}`);
    }
    for (const m of withoutCode(text).replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)) {
      const target = decodeURI(m[1] ?? m[2]!);
      if (/^[a-z]+:/i.test(target)) continue;
      const [file = '', hash] = target.split('#');
      const path = file ? normalize(join(dirname(p), file)) : p;
      if (!existsSync(join(root, path))) wrong.push(`link: ${target}`);
      else if (hash && statSync(join(root, path)).isFile() && path.endsWith('.md') && !anchors(read(path)).has(hash)) wrong.push(`heading: ${target}`);
    }
    expect([...new Set(wrong)].join('\n')).toBe('');
  });
});

/** Files whose first word is also the name of a section of the configuration. */
const NOT_SETTINGS = /\.(ts|js|mjs|json|ya?ml|md|db|py|css|txt)$/;
