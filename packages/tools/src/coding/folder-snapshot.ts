/**
 * What a shell command changed in a folder (v6.6.0), so that it can be taken back like the changes of the
 * file tools.
 *
 * Before a command the folder is looked through and every file that is new or different since the last time is
 * copied. After it the folder is looked through again: what differs, appeared or went away is a change of the
 * command. A folder is copied in full only once per process; later commands cost one look at each file.
 *
 * Left out: .git (git has its own ways to go back), node_modules, build output, what .gitignore lists, links,
 * and files with secrets, of which there should be no second copy. A folder above the limits is not covered.
 */
import { constants, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { copyFile, lstat, readFile, rm } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { withFile, type FileChange } from '@mercury/core';

export interface SnapshotLimits {
  maxFiles: number;
  maxMb: number;
}

/** Lists the files of a folder, at most so many. Given by the caller to keep one set of rules for what is left out. */
export type ListFiles = (dir: string, max: number) => Iterable<string>;

interface Known {
  size: number;
  stamp: string;
  mode: number;
  /** Copy of the content. */
  copy: string;
}

interface Store {
  dir: string;
  files: Map<string, Known>;
  /** Copies nobody needs any more, with the time since when. Another run may still be reading them. */
  old: Array<{ path: string; at: number }>;
  used: number;
  /** One look at a time. */
  queue: Promise<unknown>;
}

/** Folders whose copies are kept. The one not used for the longest time goes first. */
const MAX_FOLDERS = 5;
const KEEP_OLD_MS = 30 * 60_000;
const AT_ONCE = 32;

const stores = new Map<string, Store>();
let home: string | undefined;
let count = 0;

/** A directory of this process below the data directory. What ended processes left behind is removed. */
function processHome(dataDir: string): string {
  if (home?.startsWith(dataDir) && existsSync(home)) return home;
  const all = join(dataDir, 'folder-snapshots');
  mkdirSync(all, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(all)) {
    const pid = Number(name.split('-')[0]);
    if (pid !== process.pid && !alive(pid)) rmSync(join(all, name), { recursive: true, force: true });
  }
  home = join(all, `${process.pid}-${randomBytes(4).toString('hex')}`);
  mkdirSync(home, { mode: 0o700 });
  const mine = home;
  process.once('exit', () => rmSync(mine, { recursive: true, force: true }));
  return home;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function storeOf(dataDir: string, folder: string): Store {
  const base = processHome(dataDir);
  let s = stores.get(folder);
  if (s && !existsSync(s.dir)) s = undefined;
  if (!s) {
    s = { dir: join(base, createHash('sha256').update(folder).digest('hex').slice(0, 16)), files: new Map(), old: [], used: 0, queue: Promise.resolve() };
    mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    stores.set(folder, s);
    for (const [key, other] of [...stores].sort((a, b) => a[1].used - b[1].used).slice(0, Math.max(0, stores.size - MAX_FOLDERS))) {
      if (other === s) continue;
      stores.delete(key);
      rmSync(other.dir, { recursive: true, force: true });
    }
  }
  s.used = ++count;
  return s;
}

/** Work on many files, some at a time. */
export async function eachOf<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  }));
}

/** The folder is gone. */
export function dropSnapshots(folder: string): void {
  const s = stores.get(folder);
  if (!s) return;
  stores.delete(folder);
  rmSync(s.dir, { recursive: true, force: true });
}

interface Seen {
  size: number;
  stamp: string;
  mode: number;
}

/** Size and times of all files; undefined when the folder is above the limits. */
async function look(folder: string, list: ListFiles, limits: SnapshotLimits): Promise<Map<string, Seen> | undefined> {
  const paths: string[] = [];
  for (const p of list(folder, limits.maxFiles + 1)) paths.push(p);
  if (paths.length > limits.maxFiles) return undefined;
  const out = new Map<string, Seen>();
  let bytes = 0;
  await eachOf(paths, async (p) => {
    const st = await lstat(p, { bigint: true }).catch(() => undefined);
    if (!st?.isFile()) return;
    bytes += Number(st.size);
    out.set(p, { size: Number(st.size), stamp: `${st.mtimeNs} ${st.ctimeNs} ${st.ino}`, mode: Number(st.mode) & 0o777 });
  });
  return bytes > limits.maxMb * 1024 * 1024 ? undefined : out;
}

async function sameContent(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([withFile(a, (at) => readFile(at)), readFile(b)]).catch(() => [undefined, undefined]);
  return !!x && !!y && x.equals(y);
}

/** Copies what is new, and gives the state of the folder: every file with the copy of its content. */
async function record(s: Store, folder: string, list: ListFiles, limits: SnapshotLimits): Promise<Map<string, Known> | undefined> {
  const now = await look(folder, list, limits);
  if (!now) return undefined;
  const drop = (k: Known): void => void s.old.push({ path: k.copy, at: Date.now() });
  for (const [path, known] of s.files) {
    if (now.has(path)) continue;
    s.files.delete(path);
    drop(known);
  }
  await eachOf([...now], async ([path, seen]) => {
    const known = s.files.get(path);
    if (known?.stamp === seen.stamp && known.size === seen.size) return;
    const copy = join(s.dir, String(++count));
    try {
      await withFile(path, (at) => copyFile(at, copy, constants.COPYFILE_FICLONE));
    } catch {
      return; // gone in the meantime, or not readable: it can not be restored
    }
    if (known) drop(known);
    s.files.set(path, { ...seen, copy });
  });
  const limit = Date.now() - KEEP_OLD_MS;
  const gone = s.old.filter((o) => o.at < limit);
  s.old = s.old.filter((o) => o.at >= limit);
  await eachOf(gone, (o) => rm(o.path, { force: true }));
  return new Map(s.files);
}

/**
 * Remember the folder as it is now. The result tells later what has changed since; undefined when the folder
 * is above the limits. The copies it names stay for at least half an hour.
 */
export async function watchFolder(dataDir: string, folder: string, list: ListFiles, limits: SnapshotLimits): Promise<(() => Promise<FileChange[]>) | undefined> {
  const s = storeOf(dataDir, folder);
  const turn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = s.queue.then(work, work);
    s.queue = mine.catch(() => undefined);
    return mine;
  };
  const before = await turn(() => record(s, folder, list, limits));
  if (!before) return undefined;
  return () =>
    turn(async () => {
      // A command that unpacks something large must not end the comparison: what was there is still looked at.
      const after = await look(folder, list, { maxFiles: limits.maxFiles * 5, maxMb: Infinity });
      if (!after) return [];
      const changes: FileChange[] = [];
      for (const path of after.keys()) if (!before.has(path)) changes.push({ path });
      await eachOf([...before], async ([path, known]) => {
        const seen = after.get(path);
        if (seen && seen.stamp === known.stamp && seen.size === known.size) return;
        if (seen && seen.size === known.size && (await sameContent(path, known.copy))) return;
        changes.push({ path, before: known.copy, mode: known.mode });
      });
      return changes.sort((a, b) => (a.path < b.path ? -1 : 1));
    });
}
