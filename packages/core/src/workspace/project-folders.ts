/**
 * Project folders: the folder one conversation works in.
 *
 * Until v6.5.0 every web chat worked in the folder the server was started in, while its shell commands
 * ran in a container that only saw the user's workspace: a file written by one tool did not exist for the
 * other. A run now has ONE folder that every tool shares:
 *
 *   project    `<dataDir>/workspace/<user>/projects/<name>/`, chosen per conversation (web, chat platforms).
 *              Commands, checks and git all run in a container that sees only this folder.
 *   local      a folder of the person's own machine (command line, editor). Commands run in the container
 *              on this very folder; git and the checks run on the machine, where its tools are installed.
 *
 * This module only knows the file system: which folders exist, and which names are safe.
 */
import { chownSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { MercuryError, type Principal } from '../types/common.js';
import { ensureUserWorkspace, isLink, userWorkspaceDir } from './workspace.js';

export interface RunFolder {
  kind: 'project' | 'local';
  /** Absolute path, links resolved. */
  dir: string;
  /** Name of a project folder. */
  name?: string;
  /** A folder that keeps what tools install for this project (npm cache, Python packages), project folders only. */
  home?: string;
  /** The folder this is a copy of, made for one subagent (v6.8.0). */
  copyOf?: string;
}

export interface ProjectFolderInfo {
  name: string;
  modified: string;
  /** Checked-out branch, when the folder is a git repository. */
  branch?: string;
  /** Address the repository was copied from, without credentials. */
  remote?: string;
  /** Number of entries at the top level (0 = empty). */
  entries: number;
  /** A repository is being copied into it, or that did not work. Such a folder cannot be used. */
  state?: 'copying' | 'failed';
  error?: string;
}

/** What the front-ends need: the runtime provides it as `services.extra.projectFolders`. */
export interface ProjectFolderService {
  list(principal: Principal): ProjectFolderInfo[];
  /** Create a folder, empty or as a copy of a git repository. The copy goes on in the background. */
  create(principal: Principal, o: { name?: string; url?: string }): Promise<ProjectFolderInfo>;
  remove(principal: Principal, name: string): void;
  /** Who the commits of this person name, "Name <address>"; empty when nobody was given. */
  author(userId: string): string;
  setAuthor(userId: string, author: string): void;
}

/** "Name <address>" in its two parts; undefined when it is something else. */
export function authorParts(text: string): { name: string; email: string } | undefined {
  const m = /^([^<>\n]{1,100}?)\s*<([^\s<>@]+@[^\s<>@]+)>$/.exec(text.trim());
  return m ? { name: m[1]!, email: m[2]! } : undefined;
}

const NAME = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

/** Turn what somebody typed into a folder name; undefined when nothing usable is left. */
export function projectFolderName(input: string): string | undefined {
  const name = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64)
    .replace(/[-._]+$/, '');
  return NAME.test(name) ? name : undefined;
}

/** The folder name a git address suggests: `https://host/me/My-App.git` -> `my-app`. */
export function folderNameOfGitUrl(url: string): string | undefined {
  const path = url.trim().replace(/[?#].*$/, '');
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end--;
  const last = path.slice(0, end).split(/[/:]/).pop() ?? '';
  return projectFolderName(last.replace(/\.git$/i, ''));
}

export function projectFoldersDir(dataDir: string, username: string): string {
  return join(userWorkspaceDir(dataDir, username), 'projects');
}

function homeOf(dataDir: string, username: string, name: string): string {
  return join(userWorkspaceDir(dataDir, username), '.project-home', name);
}

/**
 * True when `dir` is a real folder and no part of the way to it is a link. A command in a container can
 * replace a folder of the workspace by a link to `/`; followed on the server, it would open the machine.
 */
function isPlainDir(dir: string, below: string): boolean {
  try {
    return lstatSync(dir).isDirectory() && realpathSync(dir) === join(realpathSync(below), relative(below, dir));
  } catch {
    return false;
  }
}

/** The project folder with this name, or undefined when the user has none. */
export function projectFolder(dataDir: string, username: string, name: string): RunFolder | undefined {
  if (!NAME.test(name)) return undefined;
  const root = userWorkspaceDir(dataDir, username);
  const dir = join(projectFoldersDir(dataDir, username), name);
  if (!isPlainDir(dir, dirname(root))) return undefined;
  const home = homeOf(dataDir, username, name);
  mkdirOwned(home, root);
  return { kind: 'project', name, dir: realpathSync(dir), ...(isPlainDir(home, dirname(root)) ? { home: realpathSync(home) } : {}) };
}

/** As {@link projectFolder}, with an error that tells what to do. */
export function requireProjectFolder(dataDir: string, username: string, name: string): RunFolder {
  const folder = projectFolder(dataDir, username, name);
  if (!folder && NAME.test(name) && existsSync(unfinished(dataDir, username, name))) {
    throw new MercuryError(`The repository is still being copied into the project folder "${name}". Try again in a moment.`, 'folder_copying', 'project-folders', 409);
  }
  if (!folder) throw new MercuryError(`There is no project folder "${name}". Create it first, or choose another one.`, 'no_project_folder', 'project-folders', 404);
  return folder;
}

/**
 * Make `dir` below the workspace. Commands of a chat without a project folder can write there, so a link in
 * the place of a folder is replaced, not followed. Commands in a container run as nobody when Mercury itself
 * runs as root: the folder has to be theirs.
 */
function mkdirOwned(dir: string, workspace: string): void {
  const parent = dirname(dir);
  if (parent !== workspace) mkdirOwned(parent, workspace);
  if (isLink(dir)) rmSync(dir);
  if (existsSync(dir)) return;
  mkdirSync(dir, { mode: 0o700 });
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    try {
      chownSync(dir, 65534, 65534);
    } catch {
      /* a file system without owners */
    }
  }
}

export function createProjectFolder(dataDir: string, username: string, input: string): RunFolder {
  return finishProjectFolder(dataDir, username, beginProjectFolder(dataDir, username, input).name);
}

/** Where a folder grows until it is complete. No project folder can have such a name. */
function unfinished(dataDir: string, username: string, name: string): string {
  return join(projectFoldersDir(dataDir, username), `.new-${name}`);
}

/** Start a project folder that is filled first: it appears under its name with {@link finishProjectFolder}. */
export function beginProjectFolder(dataDir: string, username: string, input: string): { name: string; dir: string } {
  const name = projectFolderName(input);
  if (!name) throw new MercuryError('A project folder needs a name of letters and digits, for example "my-app".', 'invalid_folder_name', 'project-folders', 400);
  ensureUserWorkspace(dataDir, username);
  const dir = join(projectFoldersDir(dataDir, username), name);
  if (existsSync(dir)) throw new MercuryError(`The project folder "${name}" already exists.`, 'folder_exists', 'project-folders', 409);
  const fresh = unfinished(dataDir, username, name);
  rmSync(fresh, { recursive: true, force: true }); // left over from a copy that a restart cut off
  mkdirOwned(fresh, userWorkspaceDir(dataDir, username));
  return { name, dir: realpathSync(fresh) };
}

export function finishProjectFolder(dataDir: string, username: string, name: string): RunFolder {
  renameSync(unfinished(dataDir, username, name), join(projectFoldersDir(dataDir, username), name));
  return requireProjectFolder(dataDir, username, name);
}

/** Throw away a folder that was begun and not finished. */
export function dropProjectFolder(dataDir: string, username: string, name: string): void {
  rmSync(unfinished(dataDir, username, name), { recursive: true, force: true });
}

/** Delete a project folder with everything in it, and what was installed for it. */
export function deleteProjectFolder(dataDir: string, username: string, name: string): void {
  const folder = requireProjectFolder(dataDir, username, name);
  rmSync(folder.dir, { recursive: true, force: true });
  if (folder.home) rmSync(folder.home, { recursive: true, force: true });
}

export function listProjectFolders(dataDir: string, username: string): ProjectFolderInfo[] {
  const root = projectFoldersDir(dataDir, username);
  if (!existsSync(root)) return [];
  const out: ProjectFolderInfo[] = [];
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    if (!NAME.test(name) || !isPlainDir(dir, dirname(userWorkspaceDir(dataDir, username)))) continue;
    try {
      out.push({ name, modified: statSync(dir).mtime.toISOString(), entries: readdirSync(dir).length, ...gitFacts(dir) });
    } catch {
      /* removed in between */
    }
  }
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

/** Read a small file of `.git` as plain text, unless a link leads somewhere else. */
function gitFile(dir: string, name: string): string {
  const path = join(dir, '.git', name);
  try {
    if (!lstatSync(join(dir, '.git')).isDirectory() || !lstatSync(path).isFile() || statSync(path).size > 100_000) return '';
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/** Branch and origin of a repository, read from its files: git itself could be told to run a program. */
function gitFacts(dir: string): { branch?: string; remote?: string } {
  const head = /^ref: refs\/heads\/(\S+)/.exec(gitFile(dir, 'HEAD'))?.[1];
  if (!head) return {};
  const origin = gitFile(dir, 'config').split(/^\[/m).find((s) => s.startsWith('remote "origin"]'));
  const url = origin && /^\s*url\s*=\s*(\S+)/m.exec(origin)?.[1];
  return { branch: head.slice(0, 200), ...(url ? { remote: withoutCredentials(url).slice(0, 300) } : {}) };
}

/** `https://user:token@host/x` -> `https://host/x`. */
export function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1');
}

const inside = (root: string, target: string): boolean => {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

const MARKERS = [
  '.git', '.mercury', 'AGENTS.md', 'CLAUDE.md', 'package.json', 'deno.json', 'tsconfig.json', 'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt',
  'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'Makefile', 'CMakeLists.txt', 'Gemfile', 'composer.json', 'Package.swift',
];

/** Does this look like a software project: a build or instruction file here, or inside a git repository? */
export function looksLikeProject(dir: string): boolean {
  if (MARKERS.some((m) => existsSync(join(dir, m)))) return true;
  const home = homedir();
  for (let cur = dirname(resolve(dir)); cur !== home && cur !== dirname(cur); cur = dirname(cur)) if (existsSync(join(cur, '.git'))) return true;
  return false;
}

/**
 * The folder of the person's own machine a command-line chat or an editor works in, or undefined when it is
 * too wide to hand to a container (the root, the home folder, or one that holds Mercury's own data) or
 * outside the configured `tools.jail.roots`.
 */
export function localRunFolder(dir: string, dataDir: string, roots: string[] = []): RunFolder | undefined {
  let real: string;
  try {
    real = realpathSync(resolve(dir));
    if (!statSync(real).isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  const holds = (p: string): boolean => {
    try {
      return !!p && inside(real, realpathSync(p));
    } catch {
      return false;
    }
  };
  if (holds(homedir()) || holds(dataDir) || (dataDir && existsSync(dataDir) && inside(realpathSync(dataDir), real))) return undefined;
  if (roots.length && !roots.some((r) => existsSync(r) && inside(realpathSync(r), real))) return undefined;
  return { kind: 'local', dir: real };
}
