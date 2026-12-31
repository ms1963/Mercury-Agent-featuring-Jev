/**
 * What a shell command does, as far as its text tells (v6.6.0, code mode).
 *
 *   readShell        splits a command line into its simple commands, with quotes and redirections understood
 *   isReadOnly       only commands that are known to change nothing, with options that keep it that way
 *   secretsFound     a search through a whole folder that would also read files with secrets
 *   namesOutside     names a path outside the folder
 *   commandKey       what "do not ask again" covers, for example every `npm test`
 *
 * Everything here errs to one side: what is not understood is not read-only. It is a convenience for the
 * person who is asked, not a fence. The fence is the container. What programs do is in shell-programs.ts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { aboutSecrets, assessCommand } from './commands.js';
import { isSecretFile } from './path-policy.js';

export interface ShellPart {
  /** Program and arguments, quotes removed. */
  words: string[];
  /** Files the output goes to (`> file`). /dev/null and other channels do not count. */
  writes: string[];
  /** Contains a variable, or `{a,b}` where an option can stand, so the text is not the whole truth. */
  expands: boolean;
}

export interface ShellLine {
  parts: ShellPart[];
  /** Substitution, grouping, here-documents, background jobs: only the text as a whole can be judged. */
  opaque: boolean;
}

export function readShell(command: string): ShellLine {
  const parts: ShellPart[] = [];
  let part: ShellPart = { words: [], writes: [], expands: false };
  let word: string | undefined;
  let opaque = false;
  /** What the next word is: an argument, the target of `>`, or of `<`. */
  let next: 'word' | 'write' | 'read' = 'word';
  const endWord = (): void => {
    if (word === undefined) return;
    if (next === 'write') {
      if (word !== '/dev/null') part.writes.push(word);
    } else if (next === 'word') part.words.push(word);
    next = 'word';
    word = undefined;
  };
  const endPart = (): void => {
    endWord();
    if (part.words.length || part.writes.length) parts.push(part);
    part = { words: [], writes: [], expands: false };
  };
  const dollar = (i: number): void => {
    const c = command[i + 1] ?? '';
    if (c === '(' || c === '{') opaque = true;
    else if (/[A-Za-z_0-9@*#?!$-]/.test(c)) part.expands = true;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    const after = command[i + 1];
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return { parts, opaque: true };
      word = (word ?? '') + command.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      word ??= '';
      for (i++; i < command.length && command[i] !== '"'; i++) {
        if (command[i] === '\\' && i + 1 < command.length) word += command[++i];
        else {
          if (command[i] === '`') opaque = true;
          if (command[i] === '$') dollar(i);
          word += command[i];
        }
      }
      if (i >= command.length) return { parts, opaque: true };
    } else if (c === '\\') {
      i++;
      if (after !== undefined && after !== '\n') word = (word ?? '') + after;
    } else if (c === ' ' || c === '\t' || c === '\r') endWord();
    else if (c === '#' && word === undefined) {
      const end = command.indexOf('\n', i);
      i = end < 0 ? command.length : end - 1;
    } else if (c === '\n' || c === ';') endPart();
    else if (c === '|') {
      if (after === '|' || after === '&') i++;
      endPart();
    } else if (c === '&') {
      if (after === '&') {
        i++;
        endPart();
      } else if (after === '>') {
        endWord();
        i++;
        if (command[i + 1] === '>') i++;
        next = 'write';
      } else {
        opaque = true; // runs in the background
        endPart();
      }
    } else if (c === '>') {
      if (word !== undefined && /^\d$/.test(word)) word = undefined; // the channel, as in 2>
      endWord();
      if (after === '>' || after === '|') i++;
      if (command[i + 1] === '&') {
        const target = /^&(\d|-)/.exec(command.slice(i + 1, i + 3));
        i++;
        if (target) i++;
        else next = 'write';
      } else next = 'write';
    } else if (c === '<') {
      endWord();
      if (after === '<' || after === '(') opaque = true;
      next = 'read';
    } else if (c === '(' || c === ')' || c === '`') {
      opaque = true;
      endPart();
    } else {
      if (c === '$') dollar(i);
      if (c === '$' && after === "'") opaque = true; // $'\x2d' is another way to write a character
      if (c === '{' && (!word || word.startsWith('-')) && /^\{[^\s{}]*(,|\.\.)/.test(command.slice(i, i + 200))) part.expands = true;
      word = (word ?? '') + c;
    }
  }
  if (next !== 'word' && word === undefined) opaque = true; // a redirection without a target
  endPart();
  return { parts, opaque };
}

// ---------------------------------------------------------------------------------------------------
// commands that only read
// ---------------------------------------------------------------------------------------------------

type Rule = (args: string[]) => boolean;
const any: Rule = () => true;
const without = (re: RegExp): Rule => (args) => !args.some((a) => re.test(a));
/** None of these long options, also not shortened as in `--outp=x`, which git and the GNU tools accept. */
const noLong = (...names: string[]): Rule => (args) => !args.some((a) => a.startsWith('--') && a.length > 2 && names.some((n) => n.startsWith(a.slice(2).split('=')[0]!)));
const both = (a: Rule, b: Rule): Rule => (args) => a(args) && b(args);
const plain = (args: string[]): string[] => args.filter((a) => !a.startsWith('-'));
const onlyVersion: Rule = (args) => args.length === 1 && /^(-v|-V|--version|version)$/.test(args[0]!);
const sub = (names: string[]): Rule => (args) => names.includes(args[0] ?? '');

/** Subcommands of git that only read, each with what would make it write or start a program. */
const GIT: Record<string, Rule> = {
  status: any,
  log: noLong('output', 'ext-diff'),
  diff: noLong('output', 'ext-diff'),
  show: noLong('output', 'ext-diff'),
  blame: any,
  annotate: any,
  'ls-files': any,
  'ls-tree': any,
  'rev-parse': any,
  'rev-list': any,
  describe: any,
  shortlog: noLong('output'),
  'cat-file': any,
  'merge-base': any,
  'name-rev': any,
  'check-ignore': any,
  'count-objects': any,
  grep: both(without(/^-[a-zA-Z0-9]*O/), noLong('open-files-in-pager')),
  reflog: (a) => !['expire', 'delete', 'drop'].includes(a[0] ?? ''),
  branch: (a) => a.every((x) => /^(-a|-r|-v|-vv|-l|--all|--remotes|--list|--show-current|--merged|--no-merged|--sort=.*|--format=.*)$/.test(x)),
  tag: (a) => a.length === 0 || (/^(-l|--list|-n\d*)$/.test(a[0]!) && without(/^(-d|-f|-a|-s|-m|--delete)/)(a)),
  remote: (a) => a.length === 0 || (a.length === 1 && /^(-v|--verbose)$/.test(a[0]!)) || a[0] === 'get-url',
  stash: (a) => a[0] === 'list' || a[0] === 'show',
  config: (a) => /^(--get|--get-all|--get-regexp|--list|-l)$/.test(a[0] ?? ''),
  worktree: (a) => a[0] === 'list',
};

const git: Rule = (args) => {
  let i = 0;
  for (; args[i]?.startsWith('-'); i++) {
    if (args[i] === '-C') i++;
    else if (args[i] === '--version') return true;
    else if (args[i] !== '--no-pager' && args[i] !== '-P') return false; // -c can name a program to run
  }
  const name = args[i];
  return !!name && Object.hasOwn(GIT, name) && GIT[name]!(args.slice(i + 1));
};

/** awk and sed are small languages of their own: only the forms everybody uses to look at a file. */
const sed: Rule = (args) => args[0] === '-n' && /^[\d,$+;p ]+$/.test(args[1] ?? '') && !args.slice(2).some((a) => a.startsWith('-'));
const awk: Rule = (args) => !args.some((a) => /[>|@]|system|getline|close\(|^-[fvilE]|^--/.test(a) && !/^-F/.test(a));

const READ_ONLY: Record<string, Rule> = {
  ...Object.fromEntries(
    ['ls', 'cat', 'head', 'tail', 'wc', 'pwd', 'echo', 'stat', 'du', 'df', 'which', 'type', 'cut', 'tr', 'nl', 'column', 'diff', 'cmp', 'comm', 'basename', 'dirname', 'realpath', 'readlink',
      'true', 'false', 'cd', 'grep', 'egrep', 'fgrep', 'jq', 'uname', 'whoami', 'id', 'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'strings', 'od', 'hexdump', 'fold', 'paste', 'join', 'rev', 'tac', 'sleep'].map((n) => [n, any]),
  ),
  // `-v 'a[$(command)]'` runs the command.
  printf: without(/^-v/),
  test: without(/^-v/),
  '[': without(/^-v/),
  file: both(without(/^-[a-zA-Z]*C/), noLong('compile')),
  tree: both(without(/^-[a-zA-Z]*o/), noLong('output')),
  date: both(without(/^(-[a-zA-Z]*s|\d{8,}$)/), noLong('set')),
  sort: both(without(/^-[a-zA-Z]*[oT]/), noLong('output', 'compress-program', 'temporary-directory')),
  uniq: (a) => plain(a).length <= 1, // the second file is written
  xxd: (a) => plain(a).length <= 1 && without(/^-r/)(a),
  yq: both(without(/^-[a-zA-Z]*[is]/), noLong('inplace', 'split-exp', 'split-exp-file')),
  find: without(/^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/),
  rg: without(/^--(pre|hostname-bin)/),
  fd: both(without(/^-[a-zA-Z0-9]*[xX]/), noLong('exec', 'exec-batch')),
  fdfind: both(without(/^-[a-zA-Z0-9]*[xX]/), noLong('exec', 'exec-batch')),
  sed,
  awk,
  git,
  npm: sub(['ls', 'list', 'view', 'info', 'outdated', 'why', 'explain', '--version', '-v']),
  pnpm: sub(['ls', 'list', 'outdated', 'why', '--version', '-v']),
  yarn: sub(['list', 'why', 'info', '--version', '-v']),
  pip: sub(['list', 'show', 'freeze', '--version']),
  pip3: sub(['list', 'show', 'freeze', '--version']),
  cargo: sub(['tree', 'metadata', '--version', '-V']),
  go: (a) => sub(['version', 'env', 'doc'])(a) && without(/^-[wu]$/)(a),
  node: onlyVersion,
  python: onlyVersion,
  python3: onlyVersion,
  java: (a) => a.length === 1 && /^--?version$/.test(a[0]!),
  javac: (a) => a.length === 1 && /^--?version$/.test(a[0]!),
  mvn: onlyVersion,
  gradle: onlyVersion,
  gcc: onlyVersion,
  tsc: onlyVersion,
  ruby: onlyVersion,
  php: onlyVersion,
};

export const readsOnly = (p: ShellPart): boolean => {
  const name = p.words[0];
  return !!name && !p.writes.length && !p.expands && Object.hasOwn(READ_ONLY, name) && READ_ONLY[name]!(p.words.slice(1));
};

/** Whether the command surely changes nothing. Files with credentials do not count as something one just reads. */
export function isReadOnly(command: string): boolean {
  const line = readShell(command);
  if (line.opaque || !line.parts.length || !line.parts.every((p) => readsOnly(p) && !p.words.slice(1).some(namesSecret))) return false;
  // Of the reasons to be careful only those count that speak of what is read: these programs do nothing else.
  return !assessCommand(command).reasons.some(aboutSecrets);
}

const HIDDEN = ['.env', '.env.local', '.npmrc', '.netrc', '.git-credentials', '.ssh', '.aws'];

/** Whether a pattern of the shell can stand for this name. `*` never stands for a leading dot. */
function mayMean(pattern: string, name: string): boolean {
  if (!/[*?[]/.test(pattern)) return pattern === name;
  if (name.startsWith('.') && !pattern.startsWith('.')) return false;
  const re = pattern
    .slice(0, 100)
    .replace(/[.+^${}()|\\]/g, '\\$&')
    .replace(/\*+/g, '.*')
    .replace(/\?/g, '.')
    .replace(/\[!/g, '[^');
  try {
    return new RegExp(`^${re}$`).test(name);
  } catch {
    return true;
  }
}

function namesSecret(word: string): boolean {
  const path = word.includes(':') ? word.slice(word.indexOf(':') + 1) : word; // git show HEAD:.env
  return isSecretFile(path) || (/[*?[]/.test(path) && path.split('/').some((s) => s.startsWith('.') && HIDDEN.some((h) => mayMean(s, h))));
}

/** The history of git: `.git`, a pattern that can mean it, or something inside it. A lock that was left behind is not. */
export function isGitName(path: string): boolean {
  const parts = path.replace(/\/$/, '').split('/');
  return parts.some((s) => mayMean(s, '.git')) && !parts.at(-1)!.endsWith('.lock');
}

/**
 * A search through a whole folder in which files with secrets lie: `grep -r KEY .` prints what is in `.env`. Gives
 * the first such file, or undefined. Only the named folder itself is looked at, not what is below it.
 */
export function secretsFound(command: string, cwd: string): string | undefined {
  let at = cwd;
  for (const { words } of readShell(command).parts) {
    const [name = '', ...args] = words;
    if (name === 'cd' && args[0]) at = resolve(at, args[0]);
    const all = /^[ef]?grep$/.test(name) ? args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || /^--(dereference-)?recursive$/.test(a)) : name === 'rg' && args.some((a) => /^(-[a-zA-Z]*(\.|uu)|--hidden$)/.test(a));
    if (!all || args.some((a) => /^--(include|exclude|glob|iglob|type)\b/.test(a) || /^-[gt]/.test(a))) continue;
    const places = plain(args).filter((a) => existsSync(resolve(at, a)));
    for (const dir of places.length ? places : ['.']) {
      try {
        const found = readdirSync(resolve(at, dir), { withFileTypes: true }).find((e) => e.isFile() && isSecretFile(e.name));
        if (found) return join(dir, found.name);
      } catch {
        /* a file, or not readable */
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------
// paths outside the folder
// ---------------------------------------------------------------------------------------------------

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * The first path of the command that lies outside `dir`, or undefined. What is only read has to exist, so that a
 * text that looks like a path is not mistaken for one; for everything else it is enough that its folder exists.
 */
export function namesOutside(command: string, dir: string, cwd = dir): string | undefined {
  let at = cwd;
  const harmless = (abs: string): boolean => inside(dir, abs) || /^\/(dev\/(null|stdin|stdout|stderr|tty)|tmp(\/|$))/.test(abs);
  const beyond = (word: string, mayBeNew: boolean): boolean => {
    if (/^~|\$\{?(HOME|OLDPWD)\b/.test(word)) return true;
    const path = word.replace(/^\$\{?PWD\}?(?=\/)/, at);
    if (!path.startsWith('/') && !/(^|\/)\.\.(\/|$)/.test(path)) return false;
    const abs = resolve(at, path);
    return !harmless(abs) && (existsSync(abs) || (mayBeNew && dirname(abs) !== '/' && existsSync(dirname(abs))));
  };
  for (const p of readShell(command).parts) {
    const [name = '', ...args] = p.words;
    if (name === 'cd' || name === 'pushd') {
      if (!args[0]) return '~';
      if (args[0] === '-' || beyond(args[0], false)) return args[0];
      at = resolve(at, args[0]);
      continue;
    }
    for (const w of p.writes) if ((w.startsWith('/') && !harmless(resolve(w))) || beyond(w, true)) return w;
    for (const w of p.words) {
      const paths = [w.includes('=') && !w.startsWith('/') ? w.slice(w.indexOf('=') + 1) : w];
      // -v /etc:/x and --mount type=bind,source=/etc,target=/x
      if (/^(docker|podman)$/.test(name)) paths.push(...w.replace(/^-v/, '').split(/[:,=]/));
      const found = paths.find((x) => beyond(x, !readsOnly(p)));
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Deleting folders is a risk assessCommand reports for every `rm -rf`. Inside the folder it is an ordinary
 * step (`rm -rf dist`): plain relative names, without `..`, without the history of git.
 */
export function deletesOnlyInside(command: string): boolean {
  const line = readShell(command);
  if (line.opaque) return false;
  return line.parts.every((p) => {
    const [name, ...args] = p.words;
    if (name === 'cd') return args.length === 1 && isPlainPath(args[0]!);
    if (name !== 'rm') return true;
    const targets = plain(args);
    return !p.expands && targets.length > 0 && targets.every((t) => isPlainPath(t) && !/^(\.\/)*(\.|\*|\.\*)?\/?$/.test(t) && !isGitName(t));
  });
}

const isPlainPath = (p: string): boolean => !!p && !p.startsWith('/') && !p.startsWith('~') && !p.split('/').includes('..');

// ---------------------------------------------------------------------------------------------------
// "do not ask again"
// ---------------------------------------------------------------------------------------------------

/** Programs whose first argument says what they do. */
const WITH_VERB = new Set(['git', 'npm', 'yarn', 'pnpm', 'npx', 'bunx', 'cargo', 'go', 'docker', 'podman', 'mvn', 'mvnw', 'gradle', 'gradlew', 'dotnet', 'pip', 'pip3', 'uv', 'poetry', 'make', 'swift', 'bundle', 'composer', 'gh', 'glab', 'brew', 'apt', 'apt-get']);
/** Programs that do whatever their arguments say: only the very same command is covered. */
const ANYTHING = /^(python[\d.]*|node|deno|bun|ruby|perl|php|r|rscript|lua|osascript|sh|bash|zsh|dash|ksh|eval|source|\.|env|xargs|sudo|doas|su|time|nohup|timeout|nice|exec|command|find|sed|awk|ssh|scp|rsync|curl|wget|rm|dd|chmod|chown|kill|pkill|killall|tee|install|\[)$/i;

/** What stands for this simple command, or undefined when only its full text does. */
function partKey(p: ShellPart): string | undefined {
  const [path, ...args] = p.words;
  if (!path || p.expands || p.writes.length || /^\w+=/.test(path)) return undefined;
  const name = path.split('/').pop()!;
  if (/^python[\d.]*$/.test(name) && args[0] === '-m' && args[1]) return `${path} -m ${args[1]}`;
  if (ANYTHING.test(name)) return undefined;
  if (!WITH_VERB.has(name)) return path;
  const verb = args[0];
  if (!verb) return path;
  if (verb.startsWith('-')) return undefined;
  // `docker run` can do anything with the machine: only the very same command is covered.
  if (/^(docker|podman)$/.test(name) && /^(run|exec)$/.test(verb)) return undefined;
  if ((verb === 'run' || verb === 'exec' || verb === 'x') && ['npm', 'yarn', 'pnpm', 'uv', 'poetry', 'bundle'].includes(name)) return args[1] && !args[1].startsWith('-') ? `${path} ${verb} ${args[1]}` : undefined;
  return `${path} ${verb}`;
}

export interface CommandKey {
  key: string;
  /** What the person reads: the beginning of the command, or nothing when only this very command is meant. */
  prefix?: string;
}

/** The full text stands for a command that has no short form. */
export const exactKey = (command: string): string => {
  const text = command.trim();
  return `=${text.length > 200 ? createHash('sha256').update(text).digest('hex') : text}`;
};

/** What "do not ask again" would remember for this command. */
export function commandKey(command: string): CommandKey {
  const line = readShell(command);
  const rest = line.parts.filter((p) => !readsOnly(p));
  const prefix = !line.opaque && rest.length === 1 ? partKey(rest[0]!) : undefined;
  return prefix ? { key: `cmd:${prefix}`, prefix } : { key: exactKey(command) };
}

/** Whether what was remembered covers the whole command. */
export function commandAllowed(command: string, remembered: ReadonlySet<string>): boolean {
  if (remembered.has(exactKey(command))) return true;
  const line = readShell(command);
  if (line.opaque || !line.parts.length) return false;
  return line.parts.every((p) => {
    const key = partKey(p);
    return readsOnly(p) || (!!key && remembered.has(`cmd:${key}`));
  });
}
