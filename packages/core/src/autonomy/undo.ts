/**
 * Undo store (v5.16.0, Earned Autonomy): pre-images of workspace files that a run's tools write, edit,
 * move or delete, kept under `<dataDir>/undo/<runId>/` so the run can be reverted later.
 *
 * Before a file-writing tool runs, the original bytes (or "absent") of every target path inside the
 * run's workspace are stored; after it ran, the sha256 of the post-image is recorded. A restore applies
 * the pre-images in reverse order. A file whose current content no longer matches the recorded
 * post-image was changed by someone else since: it is reported as a conflict and skipped unless
 * `force` is set. Restores are idempotent (entries already restored are not applied again).
 *
 * Only files of the workspace are covered. What a shell command changed in a project folder is found by
 * comparing the folder before and after it (addChanges, v6.6.0); everything else a command does, HTTP
 * calls, messages, memory, schedules, skills and MCP tools are not reversible and are marked as such in
 * the receipt.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { contentNow, modeOf, putBack, readSafely, realFolderOf } from '../security/safe-file.js';
import type { FileChange } from '../tools/types.js';

/** Tools whose file effects can be captured, and the argument(s) naming their target paths. */
export const REVERSIBLE_FILE_TOOLS: Record<string, string[]> = {
  write_file: ['path'],
  edit_file: ['path'],
  delete_file: ['path'],
  move_file: ['from', 'to'],
  multi_edit: ['path'],
  notebook_edit: ['path'],
  document_write: ['path'],
  apply_patch: [],
};

/** Files larger than this are not captured (the action is then marked not reversible). */
export const MAX_UNDO_BYTES = 25 * 1024 * 1024;

export interface UndoEntry {
  /** Action sequence number within the run (matches the receipt action). */
  action: number;
  tool: string;
  /** Absolute path of the file. */
  path: string;
  /** Path relative to the workspace, for display. */
  rel: string;
  /** 'file' when the original existed (bytes stored in `blob`), 'absent' when it did not. */
  pre: 'file' | 'absent';
  preSha?: string;
  blob?: string;
  /** sha256 of the file after the tool ran, or 'absent'. Undefined until finalized. */
  postSha?: string;
  restored?: boolean;
  /** The folder of the file with all links resolved, as it was before the change. */
  folder?: string;
  /** The rights of the original. */
  mode?: number;
}

export interface UndoManifest {
  runId: string;
  createdAt: string;
  entries: UndoEntry[];
}

export interface RestoreResult {
  restored: string[];
  conflicts: string[];
  alreadyRestored: number;
}

/** Handle returned by capture() and passed to finalize() once the tool has run. */
export interface UndoCapture {
  runId: string;
  action: number;
  /** True when every target path was captured (inside the workspace, a regular file, within the size cap). */
  reversible: boolean;
  /** Why the action is not reversible (when `reversible` is false). */
  reason?: string;
}

const sha = (buf: Buffer | string): string => createHash('sha256').update(buf).digest('hex');
/** Entries of older versions do not name the folder. */
const folderOf = (e: UndoEntry): string => e.folder ?? realFolderOf(e.path);
const stateOf = (e: UndoEntry): string => {
  const now = contentNow(e.path, folderOf(e));
  return now ? sha(now) : 'absent';
};
const SAFE_RUN = /^[\w-]{1,80}$/;
const real = (p: string): string => {
  try {
    return realpathSync(resolve(p));
  } catch {
    return resolve(p);
  }
};

export class UndoStore {
  readonly root: string;
  constructor(dataDir: string) {
    this.root = join(dataDir, 'undo');
  }

  private dir(runId: string): string {
    if (!SAFE_RUN.test(runId)) throw new Error(`invalid run id: ${runId}`);
    return join(this.root, runId);
  }

  manifest(runId: string): UndoManifest | undefined {
    try {
      const file = join(this.dir(runId), 'manifest.json');
      return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as UndoManifest) : undefined;
    } catch {
      return undefined;
    }
  }

  private save(m: UndoManifest): void {
    const d = this.dir(m.runId);
    mkdirSync(d, { recursive: true, mode: 0o700 });
    writeFileSync(join(d, 'manifest.json'), JSON.stringify(m, null, 1), { mode: 0o600 });
  }

  /**
   * Target paths of a file-writing call (absolute, jail-resolved by `resolvePath`). Returns undefined
   * when the tool is not a known file-writing tool. apply_patch paths are parsed from the patch headers.
   */
  static targets(tool: string, args: Record<string, unknown>): string[] | undefined {
    const keys = REVERSIBLE_FILE_TOOLS[tool];
    if (!keys) return undefined;
    if (tool === 'apply_patch') {
      const text = typeof args.patch === 'string' ? args.patch : '';
      const out: string[] = [];
      for (const line of text.split(/\r?\n/)) {
        const m = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line) ?? /^\*\*\* Move to: (.+)$/.exec(line);
        if (m) out.push(m[1]!.trim());
        if (line.startsWith('*** Move File: ')) {
          const [from, ...to] = line.slice(15).split(' -> ');
          if (from && to.length) out.push(from.trim(), to.join(' -> ').trim());
        }
      }
      return out;
    }
    return keys.map((k) => args[k]).filter((v): v is string => typeof v === 'string' && v.length > 0);
  }

  /**
   * Store the pre-images of `paths` (already resolved to absolute paths) for action `action` of `runId`.
   * Paths outside `workspace`, directories and oversized files make the action not reversible.
   */
  capture(runId: string, action: number, tool: string, paths: string[], workspace: string | string[]): UndoCapture {
    if (!SAFE_RUN.test(runId)) return { runId, action, reversible: false, reason: 'no run id' };
    if (!paths.length) return { runId, action, reversible: false, reason: 'no target path' };
    const roots = (Array.isArray(workspace) ? workspace : [workspace]).map(real);
    const m = this.manifest(runId) ?? { runId, createdAt: new Date().toISOString(), entries: [] };
    const fresh: UndoEntry[] = [];
    for (const p of [...new Set(paths)]) {
      const abs = resolve(p);
      const ws = roots.find((r) => {
        const rr = relative(r, abs);
        return rr !== '' && !rr.startsWith('..') && !isAbsolute(rr);
      });
      if (!ws) return { runId, action, reversible: false, reason: `outside the workspace: ${p}` };
      const rel = relative(ws, abs);
      if (!existsSync(abs)) {
        fresh.push({ action, tool, path: abs, rel, pre: 'absent', folder: realFolderOf(abs) });
        continue;
      }
      const st = statSync(abs);
      if (!st.isFile()) return { runId, action, reversible: false, reason: `not a regular file: ${rel}` };
      if (st.size > MAX_UNDO_BYTES) return { runId, action, reversible: false, reason: `file too large to capture: ${rel}` };
      const folder = realFolderOf(abs);
      const file = join(folder, basename(abs));
      const bytes = readSafely(file);
      const blob = `${action}-${fresh.length}.pre`;
      mkdirSync(this.dir(runId), { recursive: true, mode: 0o700 });
      writeFileSync(join(this.dir(runId), blob), bytes, { mode: 0o600 });
      fresh.push({ action, tool, path: abs, rel, pre: 'file', preSha: sha(bytes), blob, folder, mode: modeOf(file) });
    }
    m.entries.push(...fresh);
    this.save(m);
    return { runId, action, reversible: true };
  }

  /** Record the post-image hash of every path captured for `cap`. Drops the entries when the tool failed
   *  without touching the files (post-image equals pre-image), so a restore does not count them. */
  finalize(cap: UndoCapture): void {
    if (!cap.reversible) return;
    const m = this.manifest(cap.runId);
    if (!m) return;
    for (const e of m.entries) {
      if (e.action !== cap.action || e.postSha !== undefined) continue;
      e.postSha = stateOf(e);
    }
    m.entries = m.entries.filter((e) => !(e.action === cap.action && (e.pre === 'absent' ? e.postSha === 'absent' : e.postSha === e.preSha)));
    this.save(m);
  }

  /** Record files that a command has already changed. `root` is the folder they lie in. */
  addChanges(runId: string, action: number, tool: string, changes: FileChange[], root: string): void {
    if (!changes.length) return;
    const m = this.manifest(runId) ?? { runId, createdAt: new Date().toISOString(), entries: [] };
    mkdirSync(this.dir(runId), { recursive: true, mode: 0o700 });
    changes.forEach((c, i) => {
      const entry: UndoEntry = { action, tool, path: c.path, rel: relative(root, c.path), pre: c.before ? 'file' : 'absent', folder: dirname(c.path), mode: c.mode };
      entry.postSha = stateOf(entry);
      if (c.before) {
        entry.blob = `${action}-s${i}.pre`;
        copyFileSync(c.before, join(this.dir(runId), entry.blob));
        entry.preSha = sha(readFileSync(c.before));
      }
      m.entries.push(entry);
    });
    this.save(m);
  }

  /** Whether the run captured any file change that has not been restored yet. */
  hasChanges(runId: string): boolean {
    return !!this.manifest(runId)?.entries.some((e) => !e.restored);
  }

  /** Apply the pre-images in reverse order. A changed file (post-image mismatch) is a conflict unless `force`. */
  restore(runId: string, force = false): RestoreResult {
    const out: RestoreResult = { restored: [], conflicts: [], alreadyRestored: 0 };
    const m = this.manifest(runId);
    if (!m) return out;
    for (const e of [...m.entries].reverse()) {
      if (e.restored) {
        out.alreadyRestored++;
        continue;
      }
      const changed = e.postSha !== undefined && stateOf(e) !== e.postSha && !force;
      if (changed || !putBack(e.path, folderOf(e), e.pre === 'file' ? { copy: join(this.dir(runId), e.blob!), mode: e.mode } : undefined)) {
        out.conflicts.push(e.rel);
        continue;
      }
      e.restored = true;
      out.restored.push(e.rel);
    }
    this.save(m);
    return out;
  }

  /** Delete undo data of runs older than `days`. Returns the number of run directories removed. */
  prune(days: number): number {
    if (!existsSync(this.root)) return 0;
    const cutoff = Date.now() - days * 86_400_000;
    let n = 0;
    for (const name of readdirSync(this.root)) {
      const d = join(this.root, name);
      try {
        if (statSync(d).mtimeMs < cutoff) {
          rmSync(d, { recursive: true, force: true });
          n++;
        }
      } catch {
        /* ignore entries that vanished */
      }
    }
    return n;
  }
}
