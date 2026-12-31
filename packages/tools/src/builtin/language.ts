/**
 * What the language servers are used for (v6.8.0): `code_lookup` and `code_rename`, the errors of a file right
 * after it was changed, and the `diagnostics` of languages that have no `tsc`.
 */
import { existsSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { defineTool, moveSafely, previewChange, readSafely, type AnyTool, type ChangePreview, type ToolContext } from '@mercury/core';
import { errorResult, limitOutput, ok, ownErrorResult, partial, recordWrite, toWorkspaceRelative } from '../coding/index.js';
import { LanguageServerError, type Position, type Range } from '../lsp/client.js';
import { languageServers, serverFor, type LanguageServer } from '../lsp/languages.js';
import { languageServersOf, type NoServer } from '../lsp/pool.js';
import type { FileEdits, Place, Problem, RunningServer } from '../lsp/server.js';
import { prepareMargin } from '../terminal/place.js';
import { num, params, snapshot, str, strEnum } from '../util.js';
import { confine, errMsg, writeText } from './file-access.js';
import { isProtected, walk } from './walk.js';

const MAX_RESULTS = 100;
const MAX_SOURCE = 1024 * 1024;
/** Files with the name in it that are opened, so that servers find the uses in files no project lists. */
const MAX_MENTIONS = 200;
/** How long a change of a file waits for its errors; longer when the server has just been started. */
const AFTER_EDIT_MS = 4_000;
const FIRST_EDIT_MS = 10_000;

const isServer = (s: RunningServer | NoServer): s is RunningServer => !('none' in s);

// ---------------------------------------------------------------------------------------------------
// finding a name
// ---------------------------------------------------------------------------------------------------

const wordOf = (name: string): RegExp => new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`, 'g');
const DEFINES = /\b(?:function|class|def|fn|func|interface|type|struct|enum|trait|union|const|let|var|val|static|mod|module|namespace|macro_rules!|record|#define|typedef)\b/;
const COMMENT = /^\s*(?:\/\/|#(?!define|include)|\*|\/\*|--)/;

interface Spot {
  file: string;
  position: Position;
  /** 0: the line looks like the definition, 1: a use, 2: a comment. */
  rank: number;
}

/** Words before a name that make the line a use of it, although it looks like `type name(...) {`. */
const USES = /\b(?:return|await|new|throw|else|case|yield|if|while|for|switch|import|from|in|of|typeof|delete|go|defer|print|assert)\b/;

/** Does the line define the name at this place? Only a guess, for the order in which places are looked at. */
function defines(line: string, at: number, name: string): boolean {
  const before = line.slice(0, at);
  if (DEFINES.test(before)) return !/[=(,]/.test(before.replace(/\([^)]*\)/g, ''));
  // Methods and C functions have no word for it: `save(name: string): void {`, `int add(int a);`
  const rest = line.slice(at + name.length).trimEnd();
  if (!/^\s*[(<]/.test(rest) || USES.test(before) || !/^[\w<>[\],*&:?@\s]*$/.test(before)) return false;
  return rest.endsWith('{') || (rest.endsWith(';') && (/\w\s/.test(before) || /\)\s*:/.test(rest)));
}

/** The places of a name in a text, the most promising first. `Class.method` means the method of this class. */
export function spotsOf(file: string, text: string, symbol: string, line?: number): Spot[] {
  const parts = symbol.split(/::|[.#]/).filter(Boolean);
  const name = parts.at(-1) ?? symbol;
  const lines = text.split('\n');
  const outer = parts.length > 1 ? wordOf(parts.at(-2)!) : undefined;
  const has = (l: string): boolean => l.search(outer!) >= 0;
  const from = outer ? lines.findIndex((l) => has(l) && DEFINES.test(l)) : 0;
  let member = false;
  const out: Spot[] = [];
  for (let i = line === undefined ? 0 : line - 1; i < (line === undefined ? lines.length : line); i++) {
    const l = lines[i];
    if (l === undefined) break;
    for (const m of l.matchAll(wordOf(name))) {
      let first = defines(l, m.index, name);
      if (outer) {
        // The first one after the class, or one that names it: `func (u User) Greet()`.
        first &&= has(l.slice(0, m.index)) || (from >= 0 && i > from && !member);
        member ||= first;
      }
      out.push({ file, position: { line: i, character: m.index }, rank: COMMENT.test(l) ? 2 : first ? 0 : 1 });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

function sourceOf(file: string): string | undefined {
  try {
    if (statSync(file).size > MAX_SOURCE || isProtected(file)) return undefined;
    return readSafely(file).toString('utf8');
  } catch {
    return undefined;
  }
}

/** The files of the project a server has to know about: its own and the settings beside them. */
function filesOf(server: LanguageServer, root: string): { source: string[]; all: string[] } {
  const all: string[] = [];
  const source: string[] = [];
  for (const f of walk(root)) {
    if (serverFor([server], f)) source.push(f);
    else if (!server.settingsFiles?.includes(basename(f))) continue;
    all.push(f);
  }
  return { source, all };
}

/** Bring the server up to date and open the files that mention `name`. */
async function prepare(s: RunningServer, file: string, name: string | undefined, ctx: ToolContext): Promise<{ left: number }> {
  const { source, all } = filesOf(s.server, s.root);
  s.sync(all);
  s.open(file);
  let left = 0;
  if (name) {
    let opened = 0;
    for (const f of source) {
      if (f === file) continue;
      if (!sourceOf(f)?.includes(name)) continue;
      if (opened++ < MAX_MENTIONS) s.open(f);
      else left++;
    }
  }
  await s.loaded(undefined, ctx.signal);
  return { left };
}

interface Found {
  server: RunningServer;
  spot: Spot;
  name: string;
  /** Files with the name that were too many to open. */
  left: number;
}

/** The server and the place a call is about, or an answer for the model why there is none. */
async function find(ctx: ToolContext, a: { path?: string; line?: number; symbol?: string }): Promise<Found | { error: string } | { several: Place[]; server: RunningServer }> {
  const symbol = a.symbol?.trim();
  if (!symbol) return { error: 'symbol is missing: the name to look for, e.g. "parseConfig" or "Store.save"' };
  const pool = languageServersOf(ctx);
  const name = symbol.split(/::|[.#]/).filter(Boolean).at(-1) ?? symbol;

  if (a.path) {
    const { abs, rel } = confine(ctx, a.path);
    const text = sourceOf(abs);
    if (text === undefined) return { error: existsSync(abs) ? `${rel} is not a text file that can be read here` : `file not found: ${rel}` };
    const spots = spotsOf(abs, text, symbol, a.line);
    if (!spots.length) return { error: `"${name}" is not ${a.line === undefined ? 'in' : `on line ${a.line} of`} ${rel}` };
    const server = await pool.get(ctx, abs);
    if (!isServer(server)) return { error: `${server.none}. Use search_files instead.` };
    const { left } = await prepare(server, abs, name, ctx);
    return { server, spot: spots[0]!, name, left };
  }

  // Only a name: the places in the project that look like its definition, checked by the server.
  const servers = languageServers(ctx.services.config.tools.codeMode.languageServers.servers);
  const word = wordOf(name);
  const spots: Spot[] = [];
  for (const f of walk(ctx.workdir)) {
    if (!serverFor(servers, f)) continue;
    const text = sourceOf(f);
    if (!text?.includes(name) || !text.match(word)) continue;
    spots.push(...spotsOf(f, text, symbol).slice(0, 3));
    if (spots.length > 2_000) break;
  }
  if (!spots.length) return { error: `"${name}" is in no source file of the project that a language server is known for` };
  spots.sort((x, y) => x.rank - y.rank);
  const best = spots.filter((s) => s.rank === spots[0]!.rank).slice(0, 8);
  const server = await pool.get(ctx, best[0]!.file);
  if (!isServer(server)) return { error: `${server.none}. Use search_files instead.` };
  const { left } = await prepare(server, best[0]!.file, name, ctx);
  let targets = new Map<string, { place: Place; spot: Spot }>();
  for (const spot of best) {
    if (serverFor([server.server], spot.file) === undefined) continue;
    server.open(spot.file);
    const places = await server.places('definition', spot.file, spot.position, ctx.signal);
    // A server without an answer still knows the place itself, when the line looks like a definition.
    for (const p of places.length ? places : spot.rank === 0 ? [{ file: spot.file, range: { start: spot.position, end: spot.position } }] : []) {
      const key = `${p.file}:${p.range.start.line}`;
      if (!targets.has(key)) targets.set(key, { place: p, spot });
    }
  }
  if (!targets.size) return { error: `the language server does not know "${name}". Name the file and the line where it is used` };
  if (targets.size > 1) {
    // In Java and C++ the constructor has the name of its class; asked for by that name, it is the class.
    const all = await server.described([...targets.values()].map((t) => t.place), ctx.signal);
    if (all.some((p) => p.kind !== 'constructor')) targets = new Map([...targets].filter((_, i) => all[i]!.kind !== 'constructor'));
    if (targets.size > 1) return { several: [...targets.values()].map((t) => t.place), server };
  }
  return { server, spot: [...targets.values()][0]!.spot, name, left };
}

// ---------------------------------------------------------------------------------------------------
// showing places
// ---------------------------------------------------------------------------------------------------

/** The lines of a file in the project; nothing from outside, whatever address the server gave. */
class Sources {
  private files = new Map<string, string[] | undefined>();
  constructor(private ctx: ToolContext) {}
  lines(file: string): string[] | undefined {
    if (!this.files.has(file)) {
      let text: string | undefined;
      try {
        text = sourceOf(this.ctx.services.jail.check(file, this.ctx.workdir));
      } catch {
        text = undefined;
      }
      this.files.set(file, text?.split('\n'));
    }
    return this.files.get(file);
  }
  name(file: string): string {
    return this.lines(file) ? toWorkspaceRelative(this.ctx.workdir, file) : `${file} (outside the project)`;
  }
  line(file: string, line: number): string {
    return (this.lines(file)?.[line] ?? '').trim().slice(0, 200);
  }
}

const byPlace = (a: { file: string; range: Range }, b: { file: string; range: Range }): number => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.range.start.line - b.range.start.line);

/** One line for each line of source code: `path:line: text`. */
function listed(places: Array<{ file: string; range: Range }>, src: Sources): { count: number; files: number; text: string } {
  const lines = new Map<string, string>();
  const files = new Set<string>();
  for (const p of [...places].sort(byPlace)) {
    const n = p.range.start.line;
    files.add(p.file);
    lines.set(`${p.file}:${n}`, `${src.name(p.file)}:${n + 1}: ${src.line(p.file, n)}`.trimEnd());
  }
  const all = [...lines.values()];
  const more = all.length > MAX_RESULTS ? [`... and ${all.length - MAX_RESULTS} more`] : [];
  return { count: all.length, files: files.size, text: [...all.slice(0, MAX_RESULTS), ...more].join('\n') };
}

/** The definition with its lines, as far as the server says that it goes. */
function shown(p: Place, src: Sources): string {
  const all = src.lines(p.file);
  if (!all) return `${src.name(p.file)}:${p.range.start.line + 1}`;
  const from = Math.min(p.whole?.start.line ?? p.range.start.line, p.range.start.line);
  const end = Math.min(Math.max(p.whole?.end.line ?? 0, from), all.length - 1);
  const to = Math.min(end, from + 59);
  const lines = all.slice(from, to + 1).map((l, i) => `${String(from + i + 1).padStart(5)}| ${l.slice(0, 300)}`);
  return `${src.name(p.file)}:${p.range.start.line + 1}\n${lines.join('\n')}${to < end ? `\n      ... up to line ${end + 1}` : ''}`;
}

// ---------------------------------------------------------------------------------------------------
// code_lookup
// ---------------------------------------------------------------------------------------------------

const OPERATIONS = ['definition', 'references', 'callers', 'implementations', 'type', 'symbols'] as const;
type Operation = (typeof OPERATIONS)[number];

/** Starting a server can mean loading a whole project. */
const LOOKUP_MS = 180_000;

export const codeLookup = defineTool<{ operation: Operation; symbol?: string; path?: string; line?: number }>({
  name: 'code_lookup',
  description:
    'Ask the language server of the project about a name: "definition" (with its source), "references" (every use), "callers" (which functions call it), "implementations", "type" (signature and documentation), "symbols" (what a file defines, or where in the project something with this name is). ' +
    'It understands the code, so it tells apart things with the same name that search_files mixes up. Name the symbol ("save" or "Store.save"); add path, and line, when several have this name. TypeScript, JavaScript and Python, and Go, Rust, C, C++ and Java where their server is installed.',
  toolset: 'files',
  risk: 'safe',
  untrustedOutput: true,
  maxOutputChars: 24_000,
  parameters: params(
    { operation: strEnum([...OPERATIONS], 'What you want to know'), symbol: str('The name; for "symbols" with a path not needed'), path: str('A file in which the name is'), line: num('The line in this file (1-based)') },
    ['operation'],
  ),
  timeoutFor: (_a, ctx) => LOOKUP_MS + prepareMargin(ctx),
  async execute(a, ctx) {
    try {
      return await lookUp(a, ctx);
    } catch (e) {
      if (e instanceof LanguageServerError) return errorResult(`${e.message}. Use search_files instead.`);
      return ownErrorResult(errMsg(e));
    }
  },
});

async function lookUp(a: { operation: Operation; symbol?: string; path?: string; line?: number }, ctx: ToolContext) {
  const src = new Sources(ctx);
  if (a.operation === 'symbols') return symbols(a, ctx, src);
  const f = await find(ctx, a);
  if ('error' in f) return ownErrorResult(f.error);
  if ('several' in f) {
    if (a.operation !== 'definition') return partial(`${f.several.length} things have the name "${a.symbol}". Say which one with path and line`, listed(f.several, src).text);
    return ok(`${f.several.length} definitions of ${a.symbol}`, limitOutput((await f.server.described(f.several, ctx.signal)).map((p) => shown(p, src)).join('\n\n')));
  }
  const { server, spot, name, left } = f;
  const at = [spot.file, spot.position] as const;
  const note = left ? ` (${left} more files mention the name and were not looked at)` : '';
  switch (a.operation) {
    case 'definition': {
      const places = await server.places('definition', ...at, ctx.signal);
      if (!places.length) return ok(`the language server knows no definition of ${name}`);
      // Of something in a library there is no source here, but its signature.
      if (places.every((p) => !src.lines(p.file))) return ok(`${name} is not defined in the project`, `${shown(places[0]!, src)}\n\n${await server.hover(...at, ctx.signal)}`);
      const text = (await server.described(places.slice(0, 5), ctx.signal)).map((p) => shown(p, src));
      return ok(places.length > 1 ? `${places.length} definitions of ${name}` : `definition of ${name}`, limitOutput(text.join('\n\n')));
    }
    case 'type': {
      const text = await server.hover(...at, ctx.signal);
      const places = await server.places('typeDefinition', ...at, ctx.signal).catch(() => []);
      if (!text && !places.length) return ok(`the language server says nothing about ${name}`);
      return ok(`type of ${name}`, limitOutput([text, ...(places.length ? [`Type defined in:\n${listed(places, src).text}`] : [])].filter(Boolean).join('\n\n'), 6_000));
    }
    case 'callers': {
      const calls = await server.callers(...at, ctx.signal);
      if (calls) {
        const at = calls.flatMap((c) => c.calls.map((r) => ({ file: c.file, range: r, text: `${src.name(c.file)}:${r.start.line + 1}: in ${c.name}: ${src.line(c.file, r.start.line)}` })));
        const lines = [...new Set(at.sort(byPlace).map((l) => l.text))];
        if (!lines.length) return ok(`nothing calls ${name}${note}`);
        return ok(`${name} is called at ${lines.length} place(s)${note}`, [...lines.slice(0, MAX_RESULTS), ...(lines.length > MAX_RESULTS ? [`... and ${lines.length - MAX_RESULTS} more`] : [])].join('\n'));
      }
      break; // not a function, or a server that cannot say: all uses are the next best answer
    }
    case 'implementations': {
      const l = listed(await server.places('implementation', ...at, ctx.signal), src);
      return ok(l.count ? `${l.count} implementation(s) of ${name}${note}` : `no implementation of ${name} found${note}`, l.text);
    }
  }
  const l = listed(await server.places('references', ...at, ctx.signal), src);
  return ok(l.count ? `${name}: ${l.count} line(s) in ${l.files} file(s), its definition included${note}` : `no use of ${name} found${note}`, l.text);
}

async function symbols(a: { symbol?: string; path?: string }, ctx: ToolContext, src: Sources) {
  if (a.path) {
    const { abs, rel } = confine(ctx, a.path);
    const server = await languageServersOf(ctx).get(ctx, abs);
    if (!isServer(server)) return ownErrorResult(`${server.none}. Use repo_map instead.`);
    if (!server.open(abs)) return ownErrorResult(`${rel} cannot be read`);
    await server.loaded(20_000, ctx.signal);
    const want = a.symbol?.toLowerCase();
    // Values inside of functions say little about a file.
    const all = (await server.symbols({ file: abs }, ctx.signal)).filter((s) => (want ? s.name.toLowerCase().includes(want) : s.depth < 3 && (s.depth === 0 || !/^(variable|constant|property|string|number|boolean|array|object)$/.test(s.kind))));
    const lines = all.slice(0, 300).map((s) => `${'  '.repeat(s.depth)}${s.range.start.line + 1}: ${s.kind} ${s.name}`);
    return ok(`${all.length} symbol(s) in ${rel}`, limitOutput(lines.join('\n')));
  }
  if (!a.symbol?.trim()) return ownErrorResult('name a path to list what the file defines, or a symbol to look for in the project');
  const query = a.symbol.trim();
  const servers = languageServers(ctx.services.config.tools.codeMode.languageServers.servers);
  // A server answers for the project of a file that is open: one that mentions the name, or any.
  const first = new Map<string, { file: string; mentions: boolean }>();
  for (const file of walk(ctx.workdir)) {
    const s = serverFor(servers, file);
    if (!s || first.get(s.id)?.mentions) continue;
    const mentions = !!sourceOf(file)?.toLowerCase().includes(query.toLowerCase());
    if (mentions || !first.has(s.id)) first.set(s.id, { file, mentions });
  }
  const lines: string[] = [];
  const notes: string[] = [];
  for (const { file } of first.values()) {
    const server = await languageServersOf(ctx).get(ctx, file);
    if (!isServer(server)) {
      notes.push(server.none);
      continue;
    }
    await prepare(server, file, undefined, ctx);
    for (const s of (await server.symbols({ query }, ctx.signal)).filter((s) => src.lines(s.file)).slice(0, MAX_RESULTS)) lines.push(`${src.name(s.file)}:${s.range.start.line + 1}: ${s.kind} ${s.inside ? `${s.inside}.` : ''}${s.name}`);
  }
  if (!lines.length && notes.length) return ownErrorResult(`${[...new Set(notes)].join('; ')}. Use search_files instead.`);
  return ok(`${lines.length} symbol(s) like "${query}"`, lines.slice(0, MAX_RESULTS).join('\n'));
}

// ---------------------------------------------------------------------------------------------------
// code_rename
// ---------------------------------------------------------------------------------------------------

interface NewText {
  abs: string;
  rel: string;
  before: string;
  after: string;
}

/** The text with the edits of the server in it. They never overlap, so they are made from the end. */
export function editedText(text: string, edits: FileEdits['edits']): string {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const at = (p: Position): number => Math.min((starts[p.line] ?? text.length) + p.character, starts[p.line + 1] ?? text.length, text.length);
  let out = text;
  for (const e of edits.map((e) => ({ from: at(e.range.start), to: at(e.range.end), text: e.newText })).sort((a, b) => b.from - a.from || b.to - a.to)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return out;
}

async function planRename(ctx: ToolContext, a: { symbol: string; new_name: string; path?: string; line?: number }): Promise<{ files: NewText[]; moves: Array<{ from: string; to: string }>; name: string; left: number } | { error: string }> {
  const f = await find(ctx, a);
  if ('error' in f) return f;
  if ('several' in f) return { error: `${f.several.length} things have the name "${a.symbol}". Say which one with path and line:\n${listed(f.several, new Sources(ctx)).text}` };
  const r = await f.server.rename(f.spot.file, f.spot.position, a.new_name.trim(), ctx.signal);
  const byFile = new Map<string, FileEdits['edits']>();
  for (const e of r.files) byFile.set(e.file, [...(byFile.get(e.file) ?? []), ...e.edits]);
  const files: NewText[] = [];
  for (const [file, edits] of byFile) {
    // Through the same door as every other change: nothing outside the folder, no protected file.
    const { abs, rel } = confine(ctx, file, true);
    const before = readSafely(abs).toString('utf8');
    files.push({ abs, rel, before, after: editedText(before, edits) });
  }
  const moves = r.moves.map((m) => ({ from: confine(ctx, m.from, true).abs, to: confine(ctx, m.to, true).abs }));
  for (const m of moves) if (existsSync(m.to)) return { error: `${toWorkspaceRelative(ctx.workdir, m.to)} already exists` };
  if (!files.length && !moves.length) return { error: `the language server finds nothing to rename for "${f.name}"` };
  return { files: files.sort((x, y) => (x.rel < y.rel ? -1 : 1)), moves, name: f.name, left: f.left };
}

export const codeRename = defineTool<{ symbol: string; new_name: string; path?: string; line?: number }>({
  name: 'code_rename',
  description:
    'Rename a function, class, variable, method, type or field everywhere in the project, with the help of the language server: definition and every real use, not other things with the same name. All files change together or none. Better than search and replace. Run the checks afterwards.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params({ symbol: str('The name now, e.g. "save" or "Store.save"'), new_name: str('The new name'), path: str('A file in which the name is, when several things have it'), line: num('The line in this file (1-based)') }, ['symbol', 'new_name']),
  timeoutFor: (_a, ctx) => LOOKUP_MS + prepareMargin(ctx),
  async preview(a, ctx): Promise<ChangePreview[]> {
    const plan = await planRename(ctx, a);
    if ('error' in plan) throw new Error(plan.error);
    return [...plan.files.map((f) => previewChange(f.rel, f.before, f.after)), ...plan.moves.map((m) => previewChange(`${toWorkspaceRelative(ctx.workdir, m.from)} → ${toWorkspaceRelative(ctx.workdir, m.to)}`, '', ''))];
  },
  async execute(a, ctx) {
    if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(a.new_name?.trim() ?? '')) return ownErrorResult(`"${a.new_name}" cannot be a name`);
    let plan;
    try {
      plan = await planRename(ctx, a);
    } catch (e) {
      return errorResult(`${errMsg(e)} (no files changed)`);
    }
    if ('error' in plan) return errorResult(`${plan.error} (no files changed)`);
    for (const f of plan.files) snapshot(ctx, f.abs, `code_rename ${f.rel}`);
    for (const m of plan.moves) for (const p of [m.from, m.to]) snapshot(ctx, p, `code_rename ${toWorkspaceRelative(ctx.workdir, p)}`);
    const errors = watchErrors(ctx, plan.files.map((f) => plan.moves.find((m) => m.from === f.abs)?.to ?? f.abs));
    for (const f of plan.files) {
      await writeText(ctx, f.abs, f.after);
      recordWrite(ctx, f.abs);
    }
    for (const m of plan.moves) moveSafely(m.from, m.to);
    const changed = plan.files.map((f) => ({ ...f, n: previewChange(f.rel, f.before, f.after).added }));
    const lines = [...changed.map((f) => `M ${f.rel} (${f.n} line(s))`), ...plan.moves.map((m) => `R ${toWorkspaceRelative(ctx.workdir, m.from)} -> ${toWorkspaceRelative(ctx.workdir, m.to)}`)];
    // Texts, comments and other languages are not renamed: say where the old name still is.
    const old = stillThere(ctx, plan.name);
    const detail = `renamed ${plan.name} to ${a.new_name.trim()}: ${changed.reduce((n, f) => n + f.n, 0)} line(s) in ${changed.length} file(s)`;
    const body = lines.join('\n') + (old.length ? `\n\nThe old name is still in (comments, texts, other things with this name):\n${old.join('\n')}` : '') + (await errors());
    return plan.left ? partial(`${detail}; ${plan.left} more files mention the name and were not looked at`, body) : ok(detail, body);
  },
});

function stillThere(ctx: ToolContext, name: string): string[] {
  const out: string[] = [];
  for (const f of walk(ctx.workdir)) {
    const text = sourceOf(f);
    if (!text?.includes(name) || text.includes('\0')) continue;
    for (const [i, l] of text.split('\n').entries()) {
      if (!wordOf(name).test(l)) continue;
      if (out.push(`${toWorkspaceRelative(ctx.workdir, f)}:${i + 1}: ${l.trim().slice(0, 160)}`) >= 20) return [...out, '...'];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// errors after a change
// ---------------------------------------------------------------------------------------------------

/** A package that is not installed is no mistake of the change, and the checks report it. */
const NOT_INSTALLED = /^(TS2307|TS7016|TS2792|TS2580|TS2584|TS2688|reportMissingImports|reportMissingModuleSource)$/;

const keyOf = (p: Problem): string => `${p.code}|${p.message}`;

/** What is in `now` and was not in `before`: every problem counts as often as it is there. */
function newOnes(now: Problem[], before: Problem[]): Problem[] {
  const had = new Map<string, number>();
  for (const p of before) had.set(keyOf(p), (had.get(keyOf(p)) ?? 0) + 1);
  return now.filter((p) => {
    const n = had.get(keyOf(p)) ?? 0;
    had.set(keyOf(p), n - 1);
    return n <= 0;
  });
}

const wantsErrors = (ctx: ToolContext): boolean => {
  const { enabled, afterEdit } = ctx.services.config.tools.codeMode.languageServers;
  return !!ctx.code && !!ctx.folder && enabled && afterEdit;
};

/** The model has opened a file: it will probably change it. The server starts meanwhile, and nobody waits. */
export function startReading(ctx: ToolContext, file: string): void {
  if (!wantsErrors(ctx) || ctx.code!.mode === 'plan') return;
  void (async () => {
    const s = await languageServersOf(ctx).get(ctx, file, { unasked: true });
    if (!isServer(s) || s.before.has(file) || !s.open(file)) return;
    await s.loaded(60_000);
    const found = await s.problems(file, 30_000);
    // A change that came in the meantime has reported its errors itself.
    if (found && !s.before.has(file)) s.before.set(file, found);
  })().catch(() => undefined);
}

/**
 * Call before files are changed, and the function that comes back afterwards: it says which errors the change
 * brought, as a part of the answer of the tool. Says nothing when there is no server or no answer in time.
 */
export function watchErrors(ctx: ToolContext, files: string[]): () => Promise<string> {
  if (!files.length || !wantsErrors(ctx)) return async () => '';
  const pool = languageServersOf(ctx);
  const got = files.slice(0, 20).map((file) => ({ file, server: pool.get(ctx, file, { unasked: true }) }));
  const known = new Map<string, Problem[] | undefined>();
  // What was wrong before is read now; a server that has not started yet knows nothing about it.
  const start = Date.now();
  let first = false;
  const old = Promise.all(
    got.map(async (g) => {
      const s = await soon(g.server, 50);
      if (s && isServer(s)) known.set(g.file, s.before.get(g.file));
      else first = true;
    }),
  );
  return async () => {
    try {
      await old;
      const until = start + (first ? FIRST_EDIT_MS : AFTER_EDIT_MS);
      const left = (): number => until - Date.now();
      const out: string[] = [];
      const ready: Array<{ file: string; s: RunningServer }> = [];
      for (const { file, server } of got) {
        const s = await soon(server, left());
        // All changes are told before the first question: they belong together.
        if (!s || !isServer(s)) continue;
        s.refresh();
        if (s.open(file)) ready.push({ file, s });
      }
      for (const { file, s } of ready) {
        if (first) await s.loaded(Math.max(1, left()), ctx.signal);
        const now = await s.problems(file, Math.max(1, left()), ctx.signal);
        if (!now) continue;
        const errors = now.filter((p) => p.severity === 'error');
        const before = known.get(file)?.filter((p) => p.severity === 'error');
        s.before.set(file, now);
        const fresh = before ? newOnes(errors, before) : errors.filter((p) => !NOT_INSTALLED.test(p.code));
        const rel = toWorkspaceRelative(ctx.workdir, file);
        if (fresh.length) out.push(`${rel} has ${fresh.length} ${before ? 'new ' : ''}error(s) now:`, ...lines(fresh, rel));
        else if (before?.length && !errors.length) out.push(`${rel} has no errors any more.`);
      }
      // A changed signature breaks the files that use it, not the one it is in.
      for (const s of new Set(ready.map((r) => r.s))) {
        for (const file of s.openFiles().filter((f) => !files.includes(f) && s.before.has(f)).slice(0, 8)) {
          if (left() < 100) break;
          const now = await s.problems(file, left(), ctx.signal);
          if (!now) continue;
          const fresh = newOnes(now, s.before.get(file)!).filter((p) => p.severity === 'error');
          s.before.set(file, now);
          const rel = toWorkspaceRelative(ctx.workdir, file);
          if (fresh.length) out.push(`${rel} has ${fresh.length} new error(s) because of this:`, ...lines(fresh, rel));
        }
      }
      return out.length ? `\n\n[language server]\n${out.join('\n')}` : '';
    } catch {
      return ''; // the change itself is done; that is what the tool answers about
    }
  };
}

function lines(list: Problem[], rel: string): string[] {
  return [...list.slice(0, 10).map((p) => `  ${line(p, rel)}`), ...(list.length > 10 ? [`  ... and ${list.length - 10} more`] : [])];
}

const line = (p: Problem, rel: string): string => `${rel}:${p.line}:${p.column} ${p.severity} ${p.code ? `${p.code} ` : ''}${p.message}`;

async function soon<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const r = await Promise.race([p, new Promise<undefined>((r) => (timer = setTimeout(r, Math.max(0, ms), undefined)))]);
  clearTimeout(timer);
  return r;
}

// ---------------------------------------------------------------------------------------------------
// diagnostics
// ---------------------------------------------------------------------------------------------------

/** Errors and warnings of files from their language server, for the `diagnostics` tool. */
export async function problemsOf(ctx: ToolContext, files: string[]): Promise<{ lines: Array<Problem & { path: string; text: string }>; looked: number; notes: string[] }> {
  const pool = languageServersOf(ctx);
  const notes = new Set<string>();
  const out: Array<Problem & { path: string; text: string }> = [];
  const synced = new Set<RunningServer>();
  let looked = 0;
  for (const file of files) {
    const s = await pool.get(ctx, file);
    const path = toWorkspaceRelative(ctx.workdir, file);
    if (!isServer(s)) {
      notes.add(`${path}: ${s.none}`);
      continue;
    }
    if (!synced.has(s)) {
      s.sync(filesOf(s.server, s.root).all);
      synced.add(s);
    }
    if (!s.open(file)) {
      notes.add(`${path}: cannot be read`);
      continue;
    }
    await s.loaded(undefined, ctx.signal);
    const found = await s.problems(file, 30_000, ctx.signal);
    if (!found) {
      notes.add(`${path}: no answer from the language server`);
      continue;
    }
    looked++;
    s.before.set(file, found);
    for (const p of found) out.push({ ...p, path, text: line(p, path) });
    if (ctx.signal?.aborted) break;
  }
  return { lines: out, looked, notes: [...notes] };
}

export const languageTools: AnyTool[] = [codeLookup, codeRename];
