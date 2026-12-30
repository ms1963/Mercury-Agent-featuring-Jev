/**
 * File tools (toolset "files"). All paths go through the path jail; every write is
 * snapshotted first so `/rollback` can undo agent edits.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { createContext, Script } from 'node:vm';
import { defineTool, MercuryError, type AnyTool, type FsBridge, type ToolContext } from '@mercury/core';
import { runArgv } from '../terminal/backends.js';
import { bool, num, params, resolvePath, snapshot, str } from '../util.js';
import {
  assertAllowed,
  toWorkspaceRelative,
  recordRead,
  recordWrite,
  handOver,
  globSource,
  isIgnored,
  readIgnore,
  type IgnoreFile,
  assertReadBeforeWrite,
  limitOutput,
  DEFAULT_OUTPUT_CAP,
  ok,
  partial,
  errorResult,
  ownErrorResult,
  stripLineNumberPrefixes,
  findMatches,
  diagnoseMiss,
  unifiedDiffSnippet,
  previewChange,
} from '../coding/index.js';

/** Human message for an error thrown by the path jail or the deny-list policy. */
function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Front-end mediated filesystem for this run (ACP client fs), if one is injected; else undefined. */
function fsBridgeOf(ctx: ToolContext): FsBridge | undefined {
  const b = ctx.services.extra?.fsBridge;
  return b && typeof b === 'object' ? (b as FsBridge) : undefined;
}

/** Read a text file through the front-end fs bridge when present, else from local disk. */
async function readText(ctx: ToolContext, abs: string): Promise<string> {
  const bridge = fsBridgeOf(ctx);
  if (bridge?.readText) return bridge.readText(abs);
  return readFileSync(abs, 'utf8');
}

/** Write a text file through the front-end fs bridge when present, else to local disk. */
async function writeText(ctx: ToolContext, abs: string, content: string): Promise<void> {
  const bridge = fsBridgeOf(ctx);
  if (bridge?.writeText) return void (await bridge.writeText(abs, content));
  writeFileSync(abs, content);
}

/**
 * Resolve a tool path through the realpath path jail (confinement) and the coding deny-list
 * (secret/credential stores; git internals on writes). Returns the absolute path and a
 * workspace-relative path for compact output. Throws on violation (callers return an ERROR result).
 */
function confine(ctx: ToolContext, path: string | undefined, write = false): { abs: string; rel: string } {
  const abs = resolvePath(ctx, path);
  assertAllowed(abs, { write });
  return { abs, rel: toWorkspaceRelative(ctx.workdir, abs) };
}

/**
 * Extension → MIME for files handed to the user as downloads. Mirrors the store's EXT_MIME but
 * adds the archive types `offer_download` produces/serves (.zip for whole directories). Unknown
 * extensions are left to the AttachmentStore's own magic-byte sniffer (pass undefined).
 */
const DOWNLOAD_MIME: Record<string, string> = {
  '.zip': 'application/zip', '.gz': 'application/gzip', '.tgz': 'application/gzip', '.tar': 'application/x-tar',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json',
  '.csv': 'text/csv', '.html': 'text/html', '.htm': 'text/html', '.xml': 'application/xml', '.yaml': 'text/yaml', '.yml': 'text/yaml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function mimeFor(name: string): string | undefined {
  return DOWNLOAD_MIME[extname(name).toLowerCase()];
}

const IGNORED = new Set(['node_modules', '.git', 'dist', '.venv', '__pycache__']);

/** Files a search or a list looks at before it says that it stopped. */
const MAX_FILES = 50_000;

export interface WalkOptions {
  /** Leave out what `.gitignore` files list (default true). */
  ignore?: boolean;
  /** Set when the limit was reached before the end. */
  full?: boolean;
}

/**
 * Recursively walk a directory, yielding file paths in alphabetical order. Heavy folders and what the
 * `.gitignore` files list are left out. A link to a folder is not followed, a link to a file only when it
 * stays below `dir`: a command could otherwise open the whole machine with one link.
 */
export function* walk(dir: string, maxFiles = MAX_FILES, options: WalkOptions = {}): Generator<string> {
  let count = 0;
  const useIgnore = options.ignore !== false;
  const stack = [{ dir, ignore: useIgnore ? ignoredAbove(dir) : [] }];
  while (stack.length) {
    const at = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(at.dir, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1));
    } catch {
      continue;
    }
    const own = useIgnore ? readIgnore(at.dir) : undefined;
    const ignore = own ? [...at.ignore, own] : at.ignore;
    const folders: typeof stack = [];
    for (const e of entries) {
      if (IGNORED.has(e.name)) continue;
      const full = join(at.dir, e.name);
      if (ignore.length && isIgnored(ignore, full, e.isDirectory())) continue;
      if (e.isDirectory()) folders.push({ dir: full, ignore });
      else if (e.isFile() || (e.isSymbolicLink() && linksToFileBelow(dir, full))) {
        if (count++ >= maxFiles) {
          options.full = true;
          return;
        }
        yield full;
      }
    }
    stack.push(...folders.reverse());
  }
}

/** The `.gitignore` files between the root of the git repository and `dir`, unless they leave out `dir` itself. */
function ignoredAbove(dir: string): IgnoreFile[] {
  const files: IgnoreFile[] = [];
  for (let d = dir; !existsSync(join(d, '.git')); ) {
    const parent = dirname(d);
    if (parent === d) return []; // no repository around it
    d = parent;
    const f = readIgnore(d);
    if (f) files.unshift(f);
  }
  return isIgnored(files, dir, true) ? [] : files;
}

function linksToFileBelow(root: string, link: string): boolean {
  try {
    const target = realpathSync(link);
    return target.startsWith(realpathSync(root) + sep) && statSync(target).isFile();
  } catch {
    return false;
  }
}

/** Convert a glob (`**`, `*`, `?`, `[a-z]`, `{a,b}`) to a RegExp. A pattern that cannot be read matches literally. */
export function globToRegExp(glob: string): RegExp {
  const g = glob.replace(/^\.?\//, '');
  return new RegExp(`^${globSource(g, true) ?? g.replace(/[.+^${}()|[\]\\*?]/g, '\\$&')}$`);
}

/** Does a file match a glob: with its path below `root`, its path in the workspace, or its name alone? */
function globFilter(ctx: ToolContext, root: string, glob: string): (file: string) => boolean {
  const re = globToRegExp(glob);
  return (f) => re.test(toWorkspaceRelative(root, f)) || re.test(toWorkspaceRelative(ctx.workdir, f)) || re.test(basename(f));
}

export function isProtected(abs: string): boolean {
  try {
    assertAllowed(abs);
    return false;
  } catch {
    return true;
  }
}

const LEFT_OUT = 'node_modules, dist, .venv and what .gitignore lists were left out; include_ignored=true looks there too';

export const readFile = defineTool<{ path: string; offset?: number; limit?: number }>({
  name: 'read_file',
  description: 'Read a text file. Optionally pass offset (1-based line) and limit (number of lines). A long file comes in parts: the answer names the offset of the next one.',
  toolset: 'files',
  risk: 'safe',
  maxOutputChars: DEFAULT_OUTPUT_CAP + 2_000,
  untrustedOutput: true,
  parameters: params({ path: str('File path'), offset: num('First line (1-based)'), limit: num('Max lines') }, ['path']),
  async execute(a, ctx) {
    let loc;
    try {
      loc = confine(ctx, a.path);
    } catch (e) {
      return ownErrorResult(errMsg(e));
    }
    let raw: string;
    try {
      raw = await readText(ctx, loc.abs);
    } catch (e) {
      // On the local disk the text comes from Node ("ENOENT: no such file…"), with a bridge from the front-end.
      const own = !fsBridgeOf(ctx)?.readText;
      return (own ? ownErrorResult : errorResult)(`cannot read ${loc.rel}: ${errMsg(e)}`);
    }
    // Record the read so a later edit/overwrite in this session passes the read-before-write guard.
    recordRead(ctx, loc.abs);
    const lines = raw.split('\n');
    const total = lines.length;
    const start = Math.max(0, (a.offset ?? 1) - 1);
    if (start >= total) return ownErrorResult(`${loc.rel} has ${total} lines; offset ${start + 1} is behind its end`);
    const wanted = lines.slice(start, a.limit && a.limit > 0 ? start + a.limit : undefined);
    // Whole lines from the start of the range, never a gap in the middle: the model has to know what it read.
    const shown: string[] = [];
    let size = 0;
    for (const [i, l] of wanted.entries()) {
      const line = `${String(start + i + 1).padStart(5)}| ${l}`;
      if (shown.length && size + line.length > DEFAULT_OUTPUT_CAP) break;
      shown.push(line);
      size += line.length + 1;
    }
    const end = start + shown.length;
    const header = `${loc.rel} (lines ${start + 1}-${end} of ${total})`;
    const body = limitOutput(shown.join('\n')); // shortens a single line that is too long on its own
    if (shown.length < wanted.length) return partial(`${header}, more follows: continue with offset=${end + 1}`, body);
    return size > DEFAULT_OUTPUT_CAP + 1 ? partial(`output truncated for ${header}`, body) : ok(header, body);
  },
});

export const writeFile = defineTool<{ path: string; content: string; append?: boolean }>({
  name: 'write_file',
  description:
    'Create or overwrite a text file (or append with append=true). Creates parent folders. ' +
    'To hand the finished file to the user as a real, clickable download link, call offer_download with its path afterwards.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params({ path: str('File path'), content: str('Full file content'), append: bool('Append instead of overwrite') }, ['path', 'content']),
  async preview(a, ctx) {
    const { abs, rel } = confine(ctx, a.path, true);
    const before = existsSync(abs) ? await readText(ctx, abs) : undefined;
    if (before !== undefined && !a.append) assertReadBeforeWrite(ctx, abs);
    return [previewChange(rel, before, a.append && before !== undefined ? before + a.content : a.content)];
  },
  async execute(a, ctx) {
    let loc;
    try {
      loc = confine(ctx, a.path, true);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    const exists = existsSync(loc.abs);
    // Overwriting an existing file (not append) requires a prior read this session with matching
    // content — guards against clobbering external/formatter changes. New files are exempt.
    if (exists && !a.append) {
      try {
        assertReadBeforeWrite(ctx, loc.abs);
      } catch (e) {
        return errorResult(`${errMsg(e)} (${loc.rel})`);
      }
    }
    snapshot(ctx, loc.abs, `write_file ${a.path}`);
    mkdirSync(dirname(loc.abs), { recursive: true });
    const content = a.append && exists ? (await readText(ctx, loc.abs)) + a.content : a.content;
    await writeText(ctx, loc.abs, content);
    recordWrite(ctx, loc.abs);
    const verb = a.append && exists ? 'appended to' : exists ? 'overwrote' : 'created';
    return ok(`${verb} ${loc.rel} (${content.length} chars)`);
  },
});

/** The text of a file with one fragment replaced, or why that is not possible. */
function replaceIn(text: string, a: { old_text: string; new_text: string; replace_all?: boolean }, rel: string): { text: string; count: number; diff: string } | { error: string } {
  // Undo accidental "<n>| " / "<n>\t" line-number prefixes the model may have copied from read_file.
  let oldText = a.old_text;
  if (!text.includes(oldText)) {
    const stripped = stripLineNumberPrefixes(oldText);
    if (stripped !== oldText && text.includes(stripped)) oldText = stripped;
  }
  const newText = stripLineNumberPrefixes(a.new_text);

  const matches = findMatches(text, oldText);
  if (matches.length === 0) return { error: `old_text not found in ${rel}. ${diagnoseMiss(text, oldText)}` };
  if (matches.length > 1 && !a.replace_all) {
    const lines = matches.map((m) => m.line).join(', ');
    return { error: `old_text matches ${matches.length} times (lines ${lines}) in ${rel}. Add surrounding context to make it unique, or set replace_all=true to replace every occurrence.` };
  }
  const first = matches[0]!;
  const result = a.replace_all ? text.split(oldText).join(newText) : text.slice(0, first.index) + newText + text.slice(first.index + oldText.length);
  return { text: result, count: a.replace_all ? matches.length : 1, diff: unifiedDiffSnippet(text, first.index, oldText, newText) };
}

export const editFile = defineTool<{ path: string; old_text: string; new_text: string; replace_all?: boolean }>({
  name: 'edit_file',
  description: 'Replace an exact text fragment in a file (patch). old_text must match exactly once unless replace_all=true.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params(
    { path: str('File path'), old_text: str('Exact text to replace'), new_text: str('Replacement text'), replace_all: bool('Replace every occurrence') },
    ['path', 'old_text', 'new_text'],
  ),
  async preview(a, ctx) {
    const { abs, rel } = confine(ctx, a.path, true);
    if (!existsSync(abs)) throw new Error(`file not found: ${rel}`);
    assertReadBeforeWrite(ctx, abs);
    const text = await readText(ctx, abs);
    const r = replaceIn(text, a, rel);
    if ('error' in r) throw new Error(r.error);
    return [previewChange(rel, text, r.text)];
  },
  async execute(a, ctx) {
    let loc;
    try {
      loc = confine(ctx, a.path, true);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    if (!existsSync(loc.abs)) return errorResult(`file not found: ${loc.rel} — create it with write_file, or check the path`);
    // Require a prior read this session with unchanged content before editing.
    try {
      assertReadBeforeWrite(ctx, loc.abs);
    } catch (e) {
      return errorResult(`${errMsg(e)} (${loc.rel})`);
    }
    const text = await readText(ctx, loc.abs);
    const r = replaceIn(text, a, loc.rel);
    if ('error' in r) return errorResult(r.error);
    snapshot(ctx, loc.abs, `edit_file ${a.path}`);
    await writeText(ctx, loc.abs, r.text);
    recordWrite(ctx, loc.abs);
    return ok(`replaced ${r.count} occurrence(s) in ${loc.rel}`, r.diff);
  },
});

export const listDir = defineTool<{ path?: string; recursive?: boolean; include_ignored?: boolean }>({
  name: 'list_dir',
  description: 'List files and folders in a directory (recursive=true lists all files below it, without node_modules, .git and what .gitignore lists).',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ path: str('Directory (default: workdir)'), recursive: bool('List recursively'), include_ignored: bool('With recursive: also files that .gitignore lists') }),
  async execute(a, ctx) {
    const { abs } = confine(ctx, a.path);
    if (!a.recursive) {
      return limitOutput(
        readdirSync(abs, { withFileTypes: true })
          .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
          .sort()
          .join('\n'),
        18_000,
      ) || '(empty)';
    }
    const o: WalkOptions = { ignore: !a.include_ignored };
    const files = [...walk(abs, 2000, o)].map((f) => relative(abs, f));
    if (o.full) files.push('... [more than 2000 files: list a folder below, or use find_files]');
    return limitOutput(files.join('\n'), 18_000) || '(empty)';
  },
});

/** One file must not hold up the search: a pattern can need exponential time. */
const PATTERN_MS = 2_000;
const SEARCH_MS = 30_000;

const SEARCH = new Script(`(() => {
  const lines = text.split('\\n');
  const hits = [];
  for (let i = 0; i < lines.length && hits.length < max; i++) if (re.test(lines[i])) hits.push([i + 1, lines[i].slice(0, 300)]);
  return hits;
})()`);

export const searchFiles = defineTool<{ pattern: string; path?: string; glob?: string; ignore_case?: boolean; max_results?: number; include_ignored?: boolean }>({
  name: 'search_files',
  description:
    'Search file contents with a JavaScript regular expression (like grep). Returns path:line: text. Leaves out node_modules, dist and what ' +
    '.gitignore lists.',
  toolset: 'files',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params(
    {
      pattern: str('Regular expression'),
      path: str('Directory or file (default: the whole workspace)'),
      glob: str('Only files matching this glob, e.g. **/*.{ts,tsx} or *.py'),
      ignore_case: bool('Case-insensitive'),
      max_results: num('Max matches (default 100)'),
      include_ignored: bool('Also search files that .gitignore lists'),
    },
    ['pattern'],
  ),
  timeoutMs: SEARCH_MS + PATTERN_MS + 15_000,
  async execute(a, ctx) {
    let root: string;
    let re: RegExp;
    try {
      root = confine(ctx, a.path).abs;
      re = new RegExp(a.pattern, a.ignore_case ? 'i' : '');
    } catch (e) {
      return ownErrorResult(errMsg(e));
    }
    if (!existsSync(root)) return ownErrorResult(`no such file or folder: ${a.path}`);
    const matches = a.glob ? globFilter(ctx, root, a.glob) : undefined;
    const max = Math.max(1, a.max_results ?? 100);
    const o: WalkOptions = { ignore: !a.include_ignored };
    const out: string[] = [];
    const notes: string[] = [];
    let hidden = 0;
    const sandbox = createContext({ re, max, text: '' }) as { text: string; max: number };
    const started = Date.now();
    let rested = started;
    for (const f of statSync(root).isDirectory() ? walk(root, MAX_FILES, o) : [root]) {
      if (matches && !matches(f)) continue;
      if (Date.now() - rested > 25) {
        await new Promise((r) => setImmediate(r)); // other chats of the server go on
        rested = Date.now();
        if (ctx.signal?.aborted) break;
        if (rested - started > SEARCH_MS) {
          notes.push(`stopped after ${SEARCH_MS / 1000} seconds: name a folder in path, or a glob`);
          break;
        }
      }
      if (isProtected(f)) {
        hidden++;
        continue;
      }
      let raw: Buffer;
      try {
        if (statSync(f).size > 2_000_000) continue;
        raw = readFileSync(f);
      } catch {
        continue; // gone, or not readable
      }
      if (raw.subarray(0, 8000).includes(0)) continue; // binary
      const rel = toWorkspaceRelative(ctx.workdir, f);
      sandbox.text = raw.toString('utf8');
      sandbox.max = max + 1 - out.length;
      try {
        for (const [line, text] of SEARCH.runInContext(sandbox as object, { timeout: PATTERN_MS }) as Array<[number, string]>) out.push(`${rel}:${line}: ${text}`);
      } catch (e) {
        if ((e as { code?: string }).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw e;
        notes.push(`stopped at ${rel}: the pattern takes too long there. Write it without nested repetition`);
        break;
      }
      if (out.length > max) {
        out.length = max;
        notes.push(`more than ${max} matches: narrow the pattern, name a folder or a glob, or raise max_results`);
        break;
      }
    }
    if (o.full) notes.push(`only the first ${MAX_FILES} files were searched: name a folder in path`);
    if (hidden) notes.push(`${hidden} protected file(s) with secrets (.env, keys) were not searched`);
    if (!out.length) return [`No matches.${o.ignore ? ` (${LEFT_OUT})` : ''}`, ...notes].join('\n');
    return [limitOutput(out.join('\n'), 18_000), ...notes.map((n) => `[${n}]`)].join('\n');
  },
});

export const findFiles = defineTool<{ glob: string; path?: string; include_ignored?: boolean }>({
  name: 'find_files',
  description: 'Find files by glob pattern, e.g. "**/*.md", "src/*.{ts,tsx}" or a file name. Leaves out node_modules, dist and what .gitignore lists.',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ glob: str('Glob pattern'), path: str('Base directory'), include_ignored: bool('Also find files that .gitignore lists') }, ['glob']),
  async execute(a, ctx) {
    const { abs } = confine(ctx, a.path);
    const matches = globFilter(ctx, abs, a.glob);
    const o: WalkOptions = { ignore: !a.include_ignored };
    const hits: string[] = [];
    for (const f of walk(abs, MAX_FILES, o)) if (matches(f)) hits.push(toWorkspaceRelative(ctx.workdir, f));
    if (!hits.length) return `No files found.${o.ignore ? ` (${LEFT_OUT})` : ''}`;
    const notes = [
      ...(hits.length > 500 ? [`[${hits.length - 500} more files: use a narrower pattern]`] : []),
      ...(o.full ? [`[only the first ${MAX_FILES} files were looked at: name a folder in path]`] : []),
    ];
    return [limitOutput(hits.slice(0, 500).join('\n'), 18_000), ...notes].join('\n');
  },
});

export const fileInfo = defineTool<{ path: string }>({
  name: 'file_info',
  description: 'Get size, type and modification time of a file or folder.',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ path: str('Path') }, ['path']),
  async execute(a, ctx) {
    const st = statSync(confine(ctx, a.path).abs);
    return JSON.stringify({ type: st.isDirectory() ? 'directory' : 'file', size: st.size, modified: st.mtime.toISOString(), mode: (st.mode & 0o777).toString(8) });
  },
});

export const deleteFile = defineTool<{ path: string }>({
  name: 'delete_file',
  description: 'Delete a file (snapshotted, so it can be restored with /rollback). Folders are not deleted.',
  toolset: 'files',
  risk: 'dangerous',
  sensitive: true,
  needsApproval: (a) => `delete ${a.path}`,
  parameters: params({ path: str('File path') }, ['path']),
  async preview(a, ctx) {
    const { abs, rel } = confine(ctx, a.path, true);
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`no such file: ${rel}`);
    return [previewChange(rel, readFileSync(abs, 'utf8'), undefined)];
  },
  async execute(a, ctx) {
    const { abs } = confine(ctx, a.path, true);
    if (statSync(abs).isDirectory()) return { content: 'Refusing to delete a directory.', isError: true };
    snapshot(ctx, abs, `delete_file ${a.path}`);
    rmSync(abs);
    return `Deleted ${a.path}`;
  },
});

export const moveFile = defineTool<{ from: string; to: string }>({
  name: 'move_file',
  description: 'Move or rename a file.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params({ from: str('Source path'), to: str('Destination path') }, ['from', 'to']),
  async preview(a, ctx) {
    const from = confine(ctx, a.from, true);
    if (!existsSync(from.abs)) throw new Error(`no such file: ${from.rel}`);
    return [{ path: `${from.rel} → ${confine(ctx, a.to, true).rel}`, lines: [] }];
  },
  async execute(a, ctx) {
    // Under a new name a protected file could be read, so both names count.
    const from = confine(ctx, a.from, true).abs;
    const to = confine(ctx, a.to, true).abs;
    snapshot(ctx, from, `move_file ${a.from}`);
    snapshot(ctx, to, `move_file ${a.to}`);
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
    handOver(ctx.folder, to);
    return `Moved ${a.from} → ${a.to}`;
  },
});

export const makeDir = defineTool<{ path: string }>({
  name: 'make_dir',
  description: 'Create a directory (including parents).',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ path: str('Directory path') }, ['path']),
  async execute(a, ctx) {
    const { abs } = confine(ctx, a.path, true);
    mkdirSync(abs, { recursive: true });
    handOver(ctx.folder, abs);
    return `Created ${a.path}`;
  },
});

/** Folders that are installed or produced anew from the rest; a download goes without them. */
const NOT_PACKED = new Set(['node_modules', '.venv', '__pycache__']);

/** What goes into the archive of a folder, as paths below its parent: folders, files, and links as links. */
function packList(dir: string): { names: string[]; left: string[] } {
  const parent = dirname(dir);
  const names: string[] = [];
  const left = new Set<string>();
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    names.push(relative(parent, d));
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (e.name.includes('\n')) continue; // zip reads one name per line
      if (NOT_PACKED.has(e.name)) left.add(e.name);
      else if (isProtected(full)) left.add(relative(dir, full));
      else if (e.isDirectory()) stack.push(full);
      else if (e.isFile() || e.isSymbolicLink()) names.push(relative(parent, full));
    }
  }
  return { names, left: [...left].sort() };
}

/**
 * Zip a whole directory (recursively) via the host `zip` binary into a temp .zip and return its
 * bytes. The archive stores paths relative to `dir` (its own basename as the top-level folder) so
 * it unpacks cleanly. Mirrors the host-`zip` approach already used by spreadsheet_generate.
 */
async function zipDirectory(dir: string): Promise<{ buf: Buffer; left: string[] }> {
  const probe = await runArgv(['sh', '-c', 'command -v zip'], { cwd: tmpdir(), timeoutMs: 5_000 });
  if (probe.exitCode !== 0 || !probe.stdout.trim()) throw new Error('the host `zip` binary is required to download a whole directory; install zip');
  const { names, left } = packList(dir);
  const tmp = mkdtempSync(join(tmpdir(), 'mercury-zip-'));
  const out = join(tmp, `${basename(dir)}.zip`);
  try {
    // `-@` names from stdin, `-y` links as links, `-X` no extra fields, `-q` quiet. Run from the parent so `name/...` is stored.
    const r = await runArgv(['zip', '-X', '-q', '-y', out, '-@'], { cwd: dirname(dir), timeoutMs: 120_000, stdin: names.map((n) => `${n}\n`).join('') });
    if (r.exitCode !== 0 || !existsSync(out)) throw new Error((r.stderr || r.stdout).trim() || 'zip failed');
    return { buf: readFileSync(out), left };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export const offerDownload = defineTool<{ path: string; name?: string }>({
  name: 'offer_download',
  description:
    'Hand a file (or a whole directory) to the user as a REAL, clickable download link. Pass the path of a file ' +
    'you created inside the working directory; a directory is packaged into a .zip automatically. This is the ONLY ' +
    'correct way to give the user a downloadable file — never write a Markdown link to a made-up path such as ' +
    'sandbox:/..., file://... or a bare server path.',
  toolset: 'files',
  risk: 'safe',
  timeoutMs: 180_000,
  parameters: params({ path: str('Path of the file or directory to offer (inside the working dir)'), name: str('Download filename (default: the file/dir name; directories get a .zip suffix)') }, ['path']),
  async execute(a, ctx) {
    let p: string;
    try {
      p = confine(ctx, a.path).abs;
    } catch (e) {
      return ownErrorResult(errMsg(e));
    }
    let st;
    try {
      st = statSync(p);
    } catch {
      return { content: `Path not found: ${a.path}. Create the file first (e.g. with write_file), then offer it.`, isError: true };
    }
    let buf: Buffer;
    let name: string;
    let left: string[] = [];
    try {
      if (st.isDirectory()) {
        ({ buf, left } = await zipDirectory(p));
        name = a.name?.trim() || `${basename(p) || 'download'}.zip`;
        if (!/\.zip$/i.test(name)) name += '.zip';
      } else {
        buf = readFileSync(p);
        name = a.name?.trim() || basename(p) || 'download';
      }
    } catch (err) {
      return { content: `Could not package the download: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
    try {
      const att = await ctx.services.attachments.save(ctx.principal.userId, name, buf, mimeFor(name));
      const without = left.length ? ` Not in it: ${left.slice(0, 20).join(', ')}${left.length > 20 ? ' and others' : ''}.` : '';
      return { content: `File ${name} is ready to download (attachment ${att.id}, ${buf.length} bytes).${without}`, attachments: [att] };
    } catch (err) {
      if (err instanceof MercuryError && err.code === 'attachment_kind') {
        return { content: `This file type cannot be offered for download because its attachment kind is not in attachments.allowedKinds. Add the kind to allowedKinds in the config, or convert the file to an allowed type.`, isError: true };
      }
      if (err instanceof MercuryError && err.code === 'attachment_too_large') {
        return { content: `This file is too large to offer for download (limit is attachments.maxBytes). ${err.message}`, isError: true };
      }
      return { content: `Could not register the download: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  },
});

export const fileTools: AnyTool[] = [readFile, writeFile, editFile, listDir, searchFiles, findFiles, fileInfo, deleteFile, moveFile, makeDir, offerDownload];
