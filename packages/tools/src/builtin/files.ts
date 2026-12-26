/**
 * File tools (toolset "files"). All paths go through the path jail; every write is
 * snapshotted first so `/rollback` can undo agent edits.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative } from 'node:path';
import { defineTool, MercuryError, type AnyTool, type FsBridge, type ToolContext } from '@mercury/core';
import { runArgv } from '../terminal/backends.js';
import { bool, num, params, resolvePath, snapshot, str, truncate } from '../util.js';
import {
  assertAllowed,
  toWorkspaceRelative,
  recordRead,
  recordWrite,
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

/** Recursively walk a directory (skipping heavy folders), yielding file paths. */
export function* walk(dir: string, maxFiles = 5000): Generator<string> {
  let count = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries: string[];
    try {
      entries = readdirSync(d);
    } catch {
      continue;
    }
    for (const e of entries) {
      if (IGNORED.has(e)) continue;
      const full = join(d, e);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) stack.push(full);
      else {
        yield full;
        if (++count >= maxFiles) return;
      }
    }
  }
}

/** Convert a simple glob (`**`, `*`, `?`) to a RegExp. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
      if (glob[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const readFile = defineTool<{ path: string; offset?: number; limit?: number }>({
  name: 'read_file',
  description: 'Read a text file. Optionally pass offset (1-based line) and limit (number of lines).',
  toolset: 'files',
  risk: 'safe',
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
    const slice = lines.slice(start, a.limit ? start + a.limit : undefined);
    const body = slice.map((l, i) => `${String(start + i + 1).padStart(5)}| ${l}`).join('\n');
    const header = `${loc.rel} (lines ${start + 1}-${start + slice.length} of ${total})`;
    const limited = limitOutput(body);
    return body.length > DEFAULT_OUTPUT_CAP ? partial(`output truncated for ${header}`, limited) : ok(header, limited);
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
    // Undo accidental "<n>| " / "<n>\t" line-number prefixes the model may have copied from read_file.
    let oldText = a.old_text;
    if (!text.includes(oldText)) {
      const stripped = stripLineNumberPrefixes(oldText);
      if (stripped !== oldText && text.includes(stripped)) oldText = stripped;
    }
    const newText = stripLineNumberPrefixes(a.new_text);

    const matches = findMatches(text, oldText);
    if (matches.length === 0) {
      return errorResult(`old_text not found in ${loc.rel}. ${diagnoseMiss(text, oldText)}`);
    }
    if (matches.length > 1 && !a.replace_all) {
      const lines = matches.map((m) => m.line).join(', ');
      return errorResult(
        `old_text matches ${matches.length} times (lines ${lines}) in ${loc.rel}. Add surrounding context to make it unique, or set replace_all=true to replace every occurrence.`,
      );
    }
    snapshot(ctx, loc.abs, `edit_file ${a.path}`);
    const first = matches[0]!;
    const result = a.replace_all ? text.split(oldText).join(newText) : text.slice(0, first.index) + newText + text.slice(first.index + oldText.length);
    await writeText(ctx, loc.abs, result);
    recordWrite(ctx, loc.abs);
    const n = a.replace_all ? matches.length : 1;
    const diff = unifiedDiffSnippet(text, first.index, oldText, newText);
    return ok(`replaced ${n} occurrence(s) in ${loc.rel}`, diff);
  },
});

export const listDir = defineTool<{ path?: string; recursive?: boolean }>({
  name: 'list_dir',
  description: 'List files and folders in a directory (recursive=true lists all files, skipping node_modules/.git).',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ path: str('Directory (default: workdir)'), recursive: bool('List recursively') }),
  async execute(a, ctx) {
    const p = resolvePath(ctx, a.path);
    if (a.recursive) return truncate([...walk(p, 2000)].map((f) => relative(p, f)).join('\n') || '(empty)');
    return readdirSync(p, { withFileTypes: true })
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort()
      .join('\n') || '(empty)';
  },
});

export const searchFiles = defineTool<{ pattern: string; path?: string; glob?: string; ignore_case?: boolean; max_results?: number }>({
  name: 'search_files',
  description: 'Search file contents with a regular expression (like grep). Returns file:line: text.',
  toolset: 'files',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params(
    { pattern: str('Regular expression'), path: str('Directory'), glob: str('Only files matching this glob, e.g. **/*.ts'), ignore_case: bool('Case-insensitive'), max_results: num('Max matches (default 100)') },
    ['pattern'],
  ),
  async execute(a, ctx) {
    const root = resolvePath(ctx, a.path);
    const re = new RegExp(a.pattern, a.ignore_case ? 'i' : '');
    const g = a.glob ? globToRegExp(a.glob) : undefined;
    const out: string[] = [];
    const max = a.max_results ?? 100;
    for (const f of walk(root)) {
      const rel = relative(root, f);
      if (g && !g.test(rel)) continue;
      if (statSync(f).size > 2_000_000) continue;
      const lines = readFileSync(f, 'utf8').split('\n');
      for (let i = 0; i < lines.length && out.length < max; i++) if (re.test(lines[i]!)) out.push(`${rel}:${i + 1}: ${lines[i]!.slice(0, 300)}`);
      if (out.length >= max) break;
    }
    return out.join('\n') || 'No matches.';
  },
});

export const findFiles = defineTool<{ glob: string; path?: string }>({
  name: 'find_files',
  description: 'Find files by glob pattern, e.g. "**/*.md" or "src/*.ts".',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ glob: str('Glob pattern'), path: str('Base directory') }, ['glob']),
  async execute(a, ctx) {
    const root = resolvePath(ctx, a.path);
    const re = globToRegExp(a.glob);
    const hits = [...walk(root)].map((f) => relative(root, f)).filter((f) => re.test(f) || re.test(f.split('/').pop()!));
    return truncate(hits.slice(0, 500).join('\n')) || 'No files found.';
  },
});

export const fileInfo = defineTool<{ path: string }>({
  name: 'file_info',
  description: 'Get size, type and modification time of a file or folder.',
  toolset: 'files',
  risk: 'safe',
  parameters: params({ path: str('Path') }, ['path']),
  async execute(a, ctx) {
    const st = statSync(resolvePath(ctx, a.path));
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
  async execute(a, ctx) {
    const p = resolvePath(ctx, a.path);
    if (statSync(p).isDirectory()) return { content: 'Refusing to delete a directory.', isError: true };
    snapshot(ctx, p, `delete_file ${a.path}`);
    rmSync(p);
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
  async execute(a, ctx) {
    const from = resolvePath(ctx, a.from);
    const to = resolvePath(ctx, a.to);
    snapshot(ctx, from, `move_file ${a.from}`);
    snapshot(ctx, to, `move_file ${a.to}`);
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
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
    mkdirSync(resolvePath(ctx, a.path), { recursive: true });
    return `Created ${a.path}`;
  },
});

/**
 * Zip a whole directory (recursively) via the host `zip` binary into a temp .zip and return its
 * bytes. The archive stores paths relative to `dir` (its own basename as the top-level folder) so
 * it unpacks cleanly. Mirrors the host-`zip` approach already used by spreadsheet_generate.
 */
async function zipDirectory(dir: string): Promise<Buffer> {
  const probe = await runArgv(['sh', '-c', 'command -v zip'], { cwd: tmpdir(), timeoutMs: 5_000 });
  if (probe.exitCode !== 0 || !probe.stdout.trim()) throw new Error('the host `zip` binary is required to download a whole directory; install zip');
  const parent = dirname(dir);
  const name = basename(dir);
  const tmp = mkdtempSync(join(tmpdir(), 'mercury-zip-'));
  const out = join(tmp, `${name}.zip`);
  try {
    // `-r` recursive, `-X` no extra fields, `-q` quiet. Run from the parent so `name/...` is stored.
    const r = await runArgv(['zip', '-r', '-X', '-q', out, name], { cwd: parent, timeoutMs: 120_000 });
    if (r.exitCode !== 0 || !existsSync(out)) throw new Error((r.stderr || r.stdout).trim() || 'zip failed');
    return readFileSync(out);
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
  parameters: params({ path: str('Path of the file or directory to offer (inside the working dir)'), name: str('Download filename (default: the file/dir name; directories get a .zip suffix)') }, ['path']),
  async execute(a, ctx) {
    const p = resolvePath(ctx, a.path);
    let st;
    try {
      st = statSync(p);
    } catch {
      return { content: `Path not found: ${a.path}. Create the file first (e.g. with write_file), then offer it.`, isError: true };
    }
    let buf: Buffer;
    let name: string;
    try {
      if (st.isDirectory()) {
        buf = await zipDirectory(p);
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
      return { content: `File ${name} is ready to download (attachment ${att.id}, ${buf.length} bytes).`, attachments: [att] };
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
