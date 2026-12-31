/** Going through the files of a project, without what nobody wants to look at. */
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { assertAllowed, isIgnored, readIgnore, type IgnoreFile } from '../coding/index.js';

const IGNORED = new Set(['node_modules', '.git', 'dist', '.venv', '__pycache__']);

/** Files a search or a list looks at before it says that it stopped. */
export const MAX_FILES = 50_000;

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

export function isProtected(abs: string): boolean {
  try {
    assertAllowed(abs);
    return false;
  } catch {
    return true;
  }
}
