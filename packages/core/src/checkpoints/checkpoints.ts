/**
 * Filesystem checkpoints (Hermes `/rollback`). Before a tool modifies a file, the
 * previous content is snapshotted. A checkpoint groups all snapshots of one run/turn;
 * `rollback(id)` restores every file of that checkpoint and later ones (newest first).
 *
 * The first copy of a file in a conversation is its state before Mercury touched it. Compared with the file as
 * it is now, that gives the changed files of the conversation (v6.8.0, `changes`).
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { newId, nowIso } from '../types/common.js';
import type { ChangePreview, FileChange, RootRun } from '../tools/types.js';
import { contentNow, modeOf, putBack, readSafely, realFolderOf } from '../security/safe-file.js';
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
  /** The rights of the file, so that a script can still be started after it was put back. */
  mode?: number;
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

/** Checkpoints of older versions do not name the folder. */
const folderOf = (e: CheckpointEntry): string => e.folder ?? realFolderOf(e.path);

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
    const folder = realFolderOf(path);
    const file = join(folder, basename(path));
    const there = lstatSync(file, { throwIfNoEntry: false })?.isFile(); // a link in its place is not the file
    this.add(runId, [{ path, folder, mode: modeOf(file), ...(there ? { save: (to) => writeFileSync(to, readSafely(file)) } : {}) }], label, sessionId, root);
  }

  /** Add files with the content they had before. Used for what a command has already changed. */
  keep(runId: string, files: FileChange[], label: string, sessionId?: string, root?: RootRun): void {
    // The folder as it was: the command itself may have put a link in its place.
    this.add(runId, files.map(({ path, before, mode }) => ({ path, folder: dirname(path), mode, ...(before === undefined ? {} : { save: (to: string) => copyFileSync(before, to) }) })), label, sessionId, root);
  }

  private add(runId: string, files: Array<{ path: string; folder: string; mode?: number; save?: (to: string) => void }>, label: string, sessionId?: string, root?: RootRun): void {
    const cp = this.open(runId, label, sessionId, root);
    const known = new Set(cp.entries.map((e) => e.path));
    const fresh = files.filter((f) => !known.has(f.path));
    if (!fresh.length) return;
    for (const { path, folder, mode, save } of fresh) {
      const entry: CheckpointEntry = { path, existed: save !== undefined, at: moment(), folder, ...(mode === undefined ? {} : { mode }) };
      if (save) {
        entry.blob = newId('blob');
        save(join(this.dir, cp.id, entry.blob));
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

  /**
   * Restore files to their state before checkpoint `id` (also undoing newer checkpoints). `left`: files that could
   * not be put back, because their folder is another one now. Their copies stay for another try.
   */
  rollback(id?: string, sessionId?: string): { restored: string[]; left: string[]; checkpoints: string[] } {
    const all = this.list(sessionId);
    const target = id ? all.find((c) => c.id === id) : all[0];
    if (!target) return { restored: [], left: [], checkpoints: [] };
    const toUndo = all.filter((c) => c.createdAt >= target.createdAt);
    const restored: string[] = [];
    const left: string[] = [];
    for (const cp of toUndo) {
      const entries = cp.entries.filter((e) => !this.putBack(cp.id, e));
      restored.push(...cp.entries.filter((e) => !entries.includes(e)).map((e) => e.path));
      left.push(...entries.map((e) => e.path));
      if (entries.length) this.save({ ...cp, entries });
      else rmSync(join(this.dir, cp.id), { recursive: true, force: true });
    }
    return { restored: [...new Set(restored)], left: [...new Set(left)], checkpoints: toUndo.map((c) => c.id) };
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
      const after = next ? (next.existed ? this.blobOf(next) : undefined) : contentNow(first.path, folderOf(first));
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
    if (!first || realFolderOf(path) !== folderOf(first)) return false; // elsewhere now: no copy of what is there either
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

  private putBack(checkpoint: string, e: CheckpointEntry): boolean {
    if (e.existed && !e.blob) return false;
    return putBack(e.path, folderOf(e), e.existed && e.blob ? { copy: join(this.dir, checkpoint, e.blob), mode: e.mode } : undefined);
  }

  private save(cp: Checkpoint): void {
    writeFileSync(this.metaFile(cp.id), JSON.stringify(cp, null, 2));
  }

  private prune(): void {
    const all = readdirSync(this.dir).map((id) => this.get(id)).filter((c): c is Checkpoint => !!c).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const old of all.slice(this.maxCheckpoints)) rmSync(join(this.dir, old.id), { recursive: true, force: true });
  }
}
