/**
 * A working copy of the project for one subagent (v6.8.0).
 *
 * Several subagents that change files in one folder get in each other's way: one runs the tests while another
 * is in the middle of a change, and the later write wins. So each gets a copy, with the changes that are not
 * committed yet, with the history and with the installed packages. What it changed is merged into the project
 * when it ends. Where both sides changed the same lines nothing is written, and the difference is reported.
 *
 * It is a copy and no `git worktree`: a worktree shares branches, stash and settings with the repository of the
 * user, and in a container, which sees nothing but its folder, git would not work in it.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, link, lstat, mkdir, readdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { makeFolders, previewChange, readSafely, removeSafely, writeSafely, type RunFolder, type ToolContext } from '@mercury/core';
import { confine, errMsg, readText, writeText } from '../builtin/file-access.js';
import { walk } from '../builtin/walk.js';
import { runInPlace } from '../terminal/place.js';
import { snapshot } from '../util.js';
import { dropSnapshots, eachOf } from './folder-snapshot.js';

export interface OwnCopy {
  folder: RunFolder;
  workdir: string;
  /** The project it was made from. */
  of: RunFolder;
  /** State at the start, as a tree of git. */
  base: string;
  /** Size and time of the files of the project when they were copied. */
  stamps: Map<string, string>;
}

export interface TakenOver {
  /** Files of the project that are different now: sign and path. */
  files: string[];
  /** Absolute paths of the same files. */
  paths: string[];
  /** What was not written, with the reason and the change. */
  left: string[];
}

const GIT_MS = 120_000;
/** Copies that a stopped Mercury left behind. */
const OLD_MS = 24 * 3_600_000;
/** Lines of a change that is reported instead of written. */
const LEFT_LINES = 120;

const copiesDir = (dataDir: string): string => join(dataDir, 'copies');
const stampOf = (s: { size: number; mtimeMs: number }): string => `${s.size}:${s.mtimeMs}`;

async function git(ctx: ToolContext, args: string[], o: { index?: string; input?: string } = {}): Promise<string> {
  const r = await runInPlace(ctx, ['git', '-c', 'core.quotePath=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: ctx.folder!.dir,
    timeoutMs: GIT_MS,
    stdin: o.input,
    maxOutput: 20_000_000,
    ...(o.index ? { secrets: { GIT_INDEX_FILE: o.index } } : {}),
  });
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().slice(-400) || `git ended with ${r.exitCode}`);
  return r.stdout;
}

const isDir = (p: string): boolean => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Content that nobody changes in place does not need the room twice. */
async function linkOrCopy(from: string, to: string): Promise<void> {
  try {
    await link(from, to);
  } catch {
    await copyFile(from, to);
  }
}

/** A folder with all that is in it. `how` says what happens with a file; a promise gives its new text, or nothing for a link. */
async function copyTree(from: string, to: string, how: (path: string) => 'link' | 'copy' | 'skip' | Promise<string | undefined>): Promise<void> {
  await mkdir(to, { recursive: true });
  await eachOf(await readdir(from, { withFileTypes: true }), async (e) => {
    const [a, b] = [join(from, e.name), join(to, e.name)];
    if (e.isDirectory()) return copyTree(a, b, how);
    if (e.isSymbolicLink()) return symlink(await readlink(a), b);
    if (!e.isFile()) return;
    const h = how(a);
    if (h === 'skip') return;
    const text = typeof h === 'string' ? undefined : await h;
    if (h === 'copy') await copyFile(a, b);
    else if (text === undefined) await linkOrCopy(a, b);
    else await writeFile(b, text, { mode: (await lstat(a)).mode });
  });
}

/** Installed packages: no part of the repository, but without them no check runs. */
async function copyPackages(from: string, to: string, files: string[]): Promise<void> {
  const homes = new Set(['.', ...files.filter((f) => basename(f) === 'package.json').map((f) => dirname(f))]);
  for (const dir of homes) if (isDir(join(from, dir, 'node_modules'))) await copyTree(join(from, dir, 'node_modules'), join(to, dir, 'node_modules'), () => 'link');
  for (const venv of ['.venv', 'venv']) {
    if (!existsSync(join(from, venv, 'pyvenv.cfg'))) continue;
    // Programs in it name their Python by its full path, and a project installed from its folder is found by it.
    const own = /[\\/](?:bin|Scripts)[\\/][^\\/]+$|\.pth$|[\\/]__editable__[^\\/]*\.py$/;
    await copyTree(join(from, venv), join(to, venv), (path) =>
      own.test(path)
        ? readFile(path).then((data) => (data.length < 1_000_000 && !data.includes(0) && data.includes(from) ? data.toString('utf8').replaceAll(from, to) : undefined))
        : 'link',
    );
  }
}

/** Why there can be no copy, or the copy. */
export async function makeOwnCopy(ctx: ToolContext): Promise<OwnCopy | string> {
  const of = ctx.folder!;
  const { dataDir, tools } = ctx.services.config;
  const { maxFiles, maxMb } = tools.codeMode.ownCopies;
  const all = copiesDir(dataDir);
  mkdirSync(all, { recursive: true, mode: 0o700 });
  for (const n of readdirSync(all)) if (Date.now() - statSync(join(all, n)).mtimeMs > OLD_MS) rmSync(join(all, n), { recursive: true, force: true });

  // The folder keeps its name: some projects take theirs from it.
  const dir = join(all, randomBytes(6).toString('hex'), basename(of.dir));
  const copy: OwnCopy = { folder: { ...of, dir, copyOf: of.dir }, workdir: join(dir, relative(of.dir, ctx.workdir)), of, base: '', stamps: new Map() };
  try {
    const repository = isDir(join(of.dir, '.git'));
    const files = repository
      ? [...new Set((await git(ctx, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0').filter(Boolean))]
      : [...walk(of.dir, maxFiles + 1)].map((f) => relative(of.dir, f).split(sep).join('/'));
    if (files.length > maxFiles) return `the project has more than ${maxFiles} files`;
    let bytes = 0;
    const there: Array<{ rel: string; dir: boolean; link: boolean }> = [];
    await eachOf(files, async (rel) => {
      const s = await lstat(join(of.dir, rel)).catch(() => undefined);
      if (!s) return; // deleted, but not committed yet
      bytes += s.size;
      copy.stamps.set(rel, stampOf(s));
      there.push({ rel, dir: s.isDirectory(), link: s.isSymbolicLink() });
    });
    if (bytes > maxMb * 1_000_000) return `the project is larger than ${maxMb} MB`;
    mkdirSync(dir, { recursive: true });
    for (const d of new Set(there.map((f) => dirname(f.rel)))) mkdirSync(join(dir, d), { recursive: true });
    await eachOf(there, async ({ rel, dir: folder, link }) => {
      const [a, b] = [join(of.dir, rel), join(dir, rel)];
      if (folder) await copyTree(a, b, () => 'copy'); // a repository in the repository
      else if (link) await symlink(await readlink(a), b);
      else await copyFile(a, b);
    });
    const at = inCopy(ctx, copy);
    if (repository) await copyTree(join(of.dir, '.git'), join(dir, '.git'), (path) => (path.endsWith('.lock') ? 'skip' : /[\\/]objects[\\/]/.test(path) ? 'link' : 'copy'));
    else {
      await git(at, ['init', '-q']);
      await git(at, ['add', '-A']);
      await git(at, ['-c', 'user.name=Mercury', '-c', 'user.email=mercury@localhost', '-c', 'commit.gpgSign=false', 'commit', '-q', '--allow-empty', '-m', 'State at the start']);
    }
    // Before the packages are there: a project without a .gitignore would have them among its files.
    copy.base = await treeOf(at);
    await copyPackages(of.dir, dir, there.map((f) => f.rel));
    return copy;
  } catch (e) {
    removeOwnCopy(ctx, copy);
    return errMsg(e);
  }
}

/** The run as it is seen from the copy. */
const inCopy = (ctx: ToolContext, copy: OwnCopy): ToolContext => ({ ...ctx, folder: copy.folder, workdir: copy.workdir });

/** All files as a tree of git, whatever the subagent committed. Its own list of prepared files stays as it is. */
async function treeOf(at: ToolContext): Promise<string> {
  const index = join('.git', 'mercury-index');
  await git(at, ['add', '-A', '--', '.', ':(exclude,glob)**/node_modules/**', ':(exclude).venv', ':(exclude)venv'], { index });
  return (await git(at, ['write-tree'], { index })).trim();
}

/** Bring the changes of the copy into the project. */
export async function takeOver(ctx: ToolContext, copy: OwnCopy): Promise<TakenOver> {
  const at = inCopy(ctx, copy);
  const out: TakenOver = { files: [], paths: [], left: [] };
  const parts = (await git(at, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', copy.base, await treeOf(at)])).split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [sign, rel] = [parts[i]!, parts[i + 1]!];
    try {
      const done = await takeFile(ctx, at, copy, sign, rel);
      if (!done) continue;
      if (typeof done === 'string') out.left.push(done);
      else {
        out.files.push(`${sign === 'T' ? 'M' : sign} ${rel}${done.merged ? ' (merged with a change made here meanwhile)' : ''}`);
        out.paths.push(done.path);
      }
    } catch (e) {
      out.left.push(`${rel}: ${errMsg(e)}`);
    }
  }
  return out;
}

/** One file: nothing when it is the same here already, a text when it is left. */
async function takeFile(ctx: ToolContext, at: ToolContext, copy: OwnCopy, sign: string, rel: string): Promise<{ path: string; merged?: boolean } | string | undefined> {
  const { abs } = confine(ctx, rel, true);
  const theirs = join(copy.folder.dir, rel);
  const here = existsSync(abs) ? statSync(abs) : undefined;
  if (here && !here.isFile()) return `${rel}: here it is not a file`;
  /** As it was when the copy was made. */
  const same = here ? copy.stamps.get(rel) === stampOf(here) : !copy.stamps.has(rel);
  const label = `delegate_task ${rel}`;

  if (sign === 'D') {
    if (!here) return undefined;
    if (!same) return `${rel}: the subagent deleted it, but it was changed here meanwhile`;
    snapshot(ctx, abs, label);
    removeSafely(abs);
    return { path: abs };
  }
  const s = lstatSync(theirs);
  if (!s.isFile()) return `${rel}: a link, which is not taken over`;
  const data = readSafely(theirs);
  if (here && readSafely(abs).equals(data)) return undefined;
  const binary = data.subarray(0, 8000).includes(0);
  let text = binary ? '' : data.toString('utf8');
  let merged = false;
  if (!same) {
    const why = !here ? 'it was deleted here meanwhile' : sign === 'A' ? 'a file with this name was made here meanwhile' : binary ? 'it was changed here meanwhile' : '';
    const before = sign === 'A' || binary ? '' : await git(at, ['cat-file', '--filters', `${copy.base}:${rel}`]);
    const both = why ? undefined : await merge(at, await readText(ctx, abs), before, text);
    if (both === undefined) {
      const { lines } = previewChange(rel, before, text);
      const change = binary ? '' : `\n${lines.slice(0, LEFT_LINES).map((l) => (l[0] === '@' ? '...' : l)).join('\n')}${lines.length > LEFT_LINES ? `\n... ${lines.length - LEFT_LINES} more lines` : ''}`;
      return `${rel}: ${why || 'the same lines were changed here meanwhile'}. The change of the subagent:${change}`;
    }
    text = both;
    merged = true;
  }
  snapshot(ctx, abs, label);
  if (binary) {
    makeFolders(dirname(abs));
    writeSafely(abs, data);
  } else await writeText(ctx, abs, text);
  if (!here || (here.mode ^ s.mode) & 0o111) chmodSync(abs, s.mode & 0o777);
  return { path: abs, merged };
}

/** Both changes of a text together, or undefined when they are about the same lines. */
async function merge(at: ToolContext, ours: string, base: string, theirs: string): Promise<string | undefined> {
  const dir = join(at.folder!.dir, '.git', 'mercury-merge');
  mkdirSync(dir, { recursive: true });
  const names = { ours, base, theirs };
  for (const [n, text] of Object.entries(names)) writeFileSync(join(dir, n), text);
  const r = await runInPlace(at, ['git', 'merge-file', '-p', ...Object.keys(names).map((n) => `.git/mercury-merge/${n}`)], { cwd: at.folder!.dir, timeoutMs: GIT_MS, maxOutput: 20_000_000 });
  if (r.exitCode === 0) return r.stdout;
  if (r.exitCode === null || r.exitCode > 127) throw new Error(r.stderr.trim().slice(-300) || 'git merge-file did not work');
  return undefined;
}

export function removeOwnCopy(ctx: ToolContext, copy: OwnCopy): void {
  rmSync(dirname(copy.folder.dir), { recursive: true, force: true, maxRetries: 3 });
  dropSnapshots(copy.folder.dir);
}
