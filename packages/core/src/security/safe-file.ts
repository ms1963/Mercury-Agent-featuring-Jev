/**
 * Files in a folder where commands of a container write (v6.8.1).
 *
 * A command cannot reach the rest of the machine, but it can put a link to it into the folder, also in the place
 * of a folder that was checked a moment ago; and a pipe that nobody writes to would stop the server for good.
 * These functions take a path whose folder has no link in it (what the path jail returns). They hold on to that
 * folder, do not follow a link in the place of the file, and work on real files only.
 */
import { chownSync, closeSync, constants, existsSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const { O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC } = constants;
// Not there on Windows, where commands cannot make pipes in a folder either.
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
/** Opens a folder only to name it, also one that may not be listed. Node does not know the flag. */
const O_PATH = 0o10000000;
const OPEN_FILES = `/proc/${process.pid}/fd`;
/** On Linux an open folder has a path of its own that leads to it, whatever happens to its name. */
const HOLDS = process.platform === 'linux' && existsSync(OPEN_FILES);

/** Runs `work` with a path to the file that leads into the folder as it is now, and nowhere else. */
function held<T>(path: string, work: (at: string) => T): T {
  const dir = dirname(path);
  const moved = (): Error => new Error(`${dir} was moved or replaced by a link`);
  if (!HOLDS) {
    if (realpathSync(dir) !== dir) throw moved();
    return work(path);
  }
  const fd = openSync(dir, O_PATH | constants.O_DIRECTORY);
  const at = `${OPEN_FILES}/${fd}`;
  try {
    if (readlinkSync(at) !== dir) throw moved();
    return work(`${at}/${basename(path)}`);
  } catch (e) {
    if (e instanceof Error) e.message = e.message.replaceAll(at, dir === '/' ? '' : dir);
    throw e;
  } finally {
    closeSync(fd);
  }
}

function openFile(path: string, flags: number, mode?: number): number {
  const fd = held(path, (at) => openSync(at, flags | O_NOFOLLOW | O_NONBLOCK, mode));
  if (fstatSync(fd).isFile()) return fd;
  closeSync(fd);
  throw new Error('it is not a file');
}

export function readSafely(path: string): Buffer {
  const fd = openFile(path, O_RDONLY);
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Creates or replaces a file. Its folder has to be there, see {@link makeFolders}. */
export function writeSafely(path: string, content: string | Uint8Array, mode?: number): void {
  const fd = openFile(path, O_WRONLY | O_CREAT | O_TRUNC, mode);
  try {
    writeFileSync(fd, content);
    if (mode !== undefined) fchmodSync(fd, mode);
  } finally {
    closeSync(fd);
  }
}

/** For a function or program that wants a path to read from: it gets one to this very file. */
export async function withFile<T>(path: string, work: (at: string) => Promise<T>): Promise<T> {
  const fd = openFile(path, O_RDONLY);
  try {
    return await work(HOLDS ? `${OPEN_FILES}/${fd}` : path);
  } finally {
    closeSync(fd);
  }
}

/** Removes a file, or a link itself. */
export const removeSafely = (path: string): void => held(path, unlinkSync);

export const moveSafely = (from: string, to: string): void => held(from, (a) => held(to, (b) => renameSync(a, b)));

/** Makes a folder with those above it. When Mercury runs as root, they belong to the owner of the folder around them. */
export function makeFolders(dir: string): void {
  if (existsSync(dir)) return;
  makeFolders(dirname(dir));
  held(dir, (at) => {
    if (existsSync(at)) return;
    mkdirSync(at);
    ownLikeFolder(at);
  });
}

function ownLikeFolder(at: string): void {
  if (process.getuid?.() !== 0) return;
  const { uid, gid } = statSync(dirname(at));
  if (uid !== 0) chownSync(at, uid, gid);
}

/** The folder a path lies in, with all links resolved; for a new file the nearest one that exists, and the rest. */
export function realFolderOf(path: string): string {
  let dir = dirname(path);
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return join(realpathSync(dir), dirname(path).slice(dir.length));
}

/** What a file had before a change: the copy of its content, and the right to execute it. */
export interface Earlier {
  copy: string;
  mode?: number;
}

/** The rights of a file, as they are kept with its copy. */
export const modeOf = (path: string): number | undefined => {
  const s = lstatSync(path, { throwIfNoEntry: false });
  return s?.isFile() && process.platform !== 'win32' ? s.mode & 0o777 : undefined;
};

/**
 * The content of a file now; undefined when there is none, or a link or a pipe in its place. `folder` is the real
 * folder of the file at the time of the change: when its path leads elsewhere now, it is not the same file.
 */
export function contentNow(path: string, folder: string): Buffer | undefined {
  try {
    return realFolderOf(path) === folder ? readSafely(join(folder, basename(path))) : undefined;
  } catch {
    return undefined;
  }
}

/** Puts a file back as it was, or removes it when it was not there. False when its folder is another one now. */
export function putBack(path: string, folder: string, before?: Earlier): boolean {
  if (realFolderOf(path) !== folder) return false;
  const file = join(folder, basename(path));
  const now = lstatSync(file, { throwIfNoEntry: false });
  if (now?.isDirectory()) return false;
  if (now && (!before || !now.isFile())) removeSafely(file);
  if (!before) return true;
  makeFolders(folder);
  writeSafely(file, readFileSync(before.copy), before.mode);
  if (!now) held(file, ownLikeFolder);
  return true;
}
