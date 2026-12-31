/**
 * Filesystem checkpoints (Hermes `/rollback`). Before a tool modifies a file, the
 * previous content is snapshotted. A checkpoint groups all snapshots of one run/turn;
 * `rollback(id)` restores every file of that checkpoint and later ones (newest first).
 *
 * The first copy of a file in a conversation is its state before Mercury touched it. Compared with the file as
 * it is now, that gives the changed files of the conversation (v6.8.0, `changes`).
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { newId, nowIso } from '../types/common.js';
import type { ChangePreview, FileChange, RootRun } from '../tools/types.js';
import { previewChange } from './compare.js';

export interface CheckpointEntry {
  path: string;
  /** False when the file did not exist before (rollback deletes it). */
  existed: boolean;
  blob?: string;
  /** When the copy was made. Subagents write at the same time, so the checkpoints alone do not give the order. */
  at?: string;
  /** The folder of the file with all links resolved. When it leads elsewhere later, nothing is written or read there. */
  folder?: string;
}

export interface Checkpoint {
  id: string;
  label: string;
  sessionId?: string;
  /** The run a person started, when a subagent of it made the changes. */
  rootRunId?: string;
  createdAt: string;
  entries: CheckpointEntry[];
}

/** One file that is not as it was before the conversation, or before one of its runs. */
export interface ChangedFile extends ChangePreview {
  /** Absolute path; `path` is the name to show. */
  file: string;
  kind: 'added' | 'changed' | 'deleted';
}

/** The changed files in numbers, as they stand under an answer. */
export interface ChangeCount {
  files: number;
  added: number;
  removed: number;
}

/** Above this size a file is listed without its lines. */
const MAX_COMPARED_BYTES = 1024 * 1024;

export const countChanges = (files: ChangedFile[]): ChangeCount => ({
  files: files.length,
  added: files.reduce((n, f) => n + f.added, 0),
  removed: files.reduce((n, f) => n + f.removed, 0),
});

/** `3 files changed (+40 -8)` */
export function changesLine(c: ChangeCount): string {
  return `${c.files} ${c.files === 1 ? 'file' : 'files'} changed (+${c.added} -${c.removed})`;
}

/** The resolved folder a path lies in; for a new file the nearest one that exists. */
function folderOf(path: string): string {
  let dir = dirname(path);
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return realpathSync(dir) + dirname(path).slice(dir.length);
}

/** The content of a file now. A link is not followed: a command may have put it there. */
function contentNow(entry: CheckpointEntry): Buffer | undefined {
  if (entry.folder !== undefined && existsSync(dirname(entry.path)) && folderOf(entry.path) !== entry.folder) return undefined;
  const now = lstatSync(entry.path, { throwIfNoEntry: false });
  return now?.isFile() ? readFileSync(entry.path) : undefined;
}

/** A copy together with the checkpoint it is in and the run it belongs to. */
type Kept = CheckpointEntry & { checkpoint: string; run: string; at: string };

let copies = 0;
/** Now, and with a number behind it: several copies can be made in the same millisecond. */
const moment = (): string => `${nowIso()}#${String(++copies).padStart(9, '0')}`;

const idOf = (runId: string): string => `cp_${runId.replace(/[^\w-]/g, '')}`;

export class CheckpointManager {
  private dir: string;

  constructor(dataDir: string, private maxCheckpoints = 100) {
    this.dir = join(dataDir, 'checkpoints');
    mkdirSync(this.dir, { recursive: true });
  }

  private metaFile(id: string): string {
    return join(this.dir, id, 'checkpoint.json');
  }

  /** Get or create the open checkpoint for a run (one per agent turn). */
  open(runId: string, label: string, sessionId?: string, root?: RootRun): Checkpoint {
    const id = idOf(runId);
    if (existsSync(this.metaFile(id))) return this.get(id)!;
    const cp: Checkpoint = { id, label, sessionId: root?.sessionId ?? sessionId, ...(root && root.runId !== runId ? { rootRunId: root.runId } : {}), createdAt: nowIso(), entries: [] };
    mkdirSync(join(this.dir, id), { recursive: true });
    this.save(cp);
    this.prune();
    return cp;
  }

  /** Snapshot a file before it is modified (only the first time per checkpoint). */
  snapshot(runId: string, path: string, label = 'agent edit', sessionId?: string, root?: RootRun): void {
    this.keep(runId, [{ path, before: existsSync(path) ? path : undefined }], label, sessionId, root);
  }

  /** Add files with the content they had before. Used for what a command has already changed. */
  keep(runId: string, files: FileChange[], label: string, sessionId?: string, root?: RootRun): void {
    const cp = this.open(runId, label, sessionId, root);
    const known = new Set(cp.entries.map((e) => e.path));
    const fresh = files.filter((f) => !known.has(f.path));
    if (!fresh.length) return;
    for (const { path, before } of fresh) {
      const entry: CheckpointEntry = { path, existed: before !== undefined, at: moment(), folder: folderOf(path) };
      if (before !== undefined) {
        entry.blob = newId('blob');
        copyFileSync(before, join(this.dir, cp.id, entry.blob));
      }
      cp.entries.push(entry);
    }
    this.save(cp);
  }

  list(sessionId?: string): Checkpoint[] {
    return readdirSync(this.dir)
      .map((id) => this.get(id))
      .filter((c): c is Checkpoint => !!c && c.entries.length > 0 && (!sessionId || c.sessionId === sessionId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): Checkpoint | undefined {
    const f = this.metaFile(id);
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Checkpoint) : undefined;
  }

  /** Restore files to their state before checkpoint `id` (also undoing newer checkpoints). */
  rollback(id?: string, sessionId?: string): { restored: string[]; checkpoints: string[] } {
    const all = this.list(sessionId);
    const target = id ? all.find((c) => c.id === id) : all[0];
    if (!target) return { restored: [], checkpoints: [] };
    const toUndo = all.filter((c) => c.createdAt >= target.createdAt);
    const restored: string[] = [];
    for (const cp of toUndo) {
      for (const e of [...cp.entries].reverse()) if (this.putBack(cp.id, e)) restored.push(e.path);
      rmSync(join(this.dir, cp.id), { recursive: true, force: true });
    }
    return { restored: [...new Set(restored)], checkpoints: toUndo.map((c) => c.id) };
  }

  /**
   * Non-destructively restore the files captured by checkpoint `id` to their pre-checkpoint state
   * WITHOUT deleting the checkpoint and WITHOUT touching any other (newer) checkpoint. A file that did
   * not exist before the checkpoint is deleted again; a file that existed is rewritten from its blob.
   * Pass `paths` to restore only a subset (absolute paths; others are skipped). Unlike {@link rollback}
   * this is itself undoable — the caller is expected to snapshot the current state first.
   */
  restore(id: string, paths?: string[]): { restored: string[]; missing: string[] } {
    const cp = this.get(id);
    if (!cp) return { restored: [], missing: paths ?? [] };
    const want = paths ? new Set(paths) : undefined;
    const restored: string[] = [];
    for (const e of [...cp.entries].reverse()) {
      if (want && !want.has(e.path)) continue;
      if (this.putBack(cp.id, e)) restored.push(e.path);
    }
    const missing = want ? [...want].filter((p) => !restored.includes(p)) : [];
    return { restored: [...new Set(restored)], missing };
  }

  /**
   * The files of a conversation that differ from their state before Mercury first changed them; with `runId`
   * only what that run and its subagents changed. `within`: only files in this folder, named relative to it.
   */
  changes(sessionId: string, o: { runId?: string; within?: string } = {}): ChangedFile[] {
    if (o.within !== undefined && !existsSync(o.within)) return []; // the folder was deleted, not its files changed
    const all = this.entriesOf(sessionId);
    const out: ChangedFile[] = [];
    for (const [path, entries] of all) {
      const name = o.within === undefined ? path : relative(o.within, path).split(sep).join('/');
      if (o.within !== undefined && (name.startsWith('..') || isAbsolute(name))) continue;
      const from = o.runId ? entries.findIndex((e) => e.run === idOf(o.runId!)) : 0;
      if (from < 0) continue;
      const first = entries[from]!;
      // What a later run found is what this one left behind.
      const next = o.runId ? entries.slice(from).find((e) => e.run !== first.run) : undefined;
      const before = first.existed ? this.blobOf(first) : undefined;
      const after = next ? (next.existed ? this.blobOf(next) : undefined) : contentNow(first);
      if ((!before && !after) || (before && after && before.equals(after))) continue;
      const large = (before?.length ?? 0) > MAX_COMPARED_BYTES || (after?.length ?? 0) > MAX_COMPARED_BYTES;
      const diff = large ? { path: name, lines: [], added: 0, removed: 0 } : previewChange(name, before?.toString('utf8'), after?.toString('utf8'));
      out.push({ ...diff, file: path, kind: !before ? 'added' : !after ? 'deleted' : 'changed' });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The changes of a conversation, or of one of its runs, in numbers; undefined without any. */
  changeCount(sessionId: string, o: { runId?: string; within?: string } = {}): ChangeCount | undefined {
    const files = this.changes(sessionId, o);
    return files.length ? countChanges(files) : undefined;
  }

  /**
   * Put one file of a conversation back to its state before Mercury first changed it. The present state is kept
   * as a checkpoint of its own, so `/rollback` brings it back. Returns false when there is nothing to undo.
   */
  undoFile(sessionId: string, path: string): boolean {
    const first = this.entriesOf(sessionId).get(path)?.[0];
    if (!first) return false;
    this.snapshot(newId('undo'), path, 'before you undid the changes of a file', sessionId);
    return this.putBack(first.checkpoint, first);
  }

  /** All copies of the files of a conversation, the oldest of each file first. */
  private entriesOf(sessionId: string): Map<string, Kept[]> {
    const kept = this.list(sessionId).flatMap((cp) => cp.entries.map((e): Kept => ({ ...e, checkpoint: cp.id, run: cp.rootRunId ? idOf(cp.rootRunId) : cp.id, at: e.at ?? cp.createdAt })));
    kept.sort((a, b) => a.at.localeCompare(b.at));
    const out = new Map<string, Kept[]>();
    for (const e of kept) out.set(e.path, [...(out.get(e.path) ?? []), e]);
    return out;
  }

  private blobOf(e: Kept): Buffer | undefined {
    const file = e.blob ? join(this.dir, e.checkpoint, e.blob) : '';
    return file && existsSync(file) ? readFileSync(file) : undefined;
  }

  /**
   * Write one file as it was. The folder of the file must still be the same place: a command could have put a
   * link there since, and the content would land somewhere else on this machine.
   */
  private putBack(checkpoint: string, e: CheckpointEntry): boolean {
    if (e.folder !== undefined && folderOf(e.path) !== e.folder) return false;
    const now = lstatSync(e.path, { throwIfNoEntry: false });
    if (now?.isDirectory()) return false;
    if (now && (!e.existed || !now.isFile())) rmSync(e.path);
    if (e.existed && e.blob) {
      mkdirSync(dirname(e.path), { recursive: true });
      writeFileSync(e.path, readFileSync(join(this.dir, checkpoint, e.blob)));
    }
    return true;
  }

  private save(cp: Checkpoint): void {
    writeFileSync(this.metaFile(cp.id), JSON.stringify(cp, null, 2));
  }

  private prune(): void {
    const all = readdirSync(this.dir).map((id) => this.get(id)).filter((c): c is Checkpoint => !!c).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const old of all.slice(this.maxCheckpoints)) rmSync(join(this.dir, old.id), { recursive: true, force: true });
  }
}
