/**
 * What a shell command does, as far as its text tells (v6.6.0, code mode).
 *
 *   readShell        splits a command line into its simple commands, with quotes and redirections understood
 *   isReadOnly       only commands that are known to change nothing, with options that keep it that way
 *   actsOutside      sends something away: push, publish, upload, remote login, cloud tools
 *   namesOutside     names a path outside the folder
 *   commandKey       what "do not ask again" covers, for example every `npm test`
 *
 * Everything here errs to one side: what is not understood is not read-only. It is a convenience for the
 * person who is asked, not a fence. The fence is the container.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { assessCommand } from './commands.js';

export interface ShellPart {
  /** Program and arguments, quotes removed. */
  words: string[];
  /** Files the output goes to (`> file`). /dev/null and other channels do not count. */
  writes: string[];
  /** Contains a variable, so the text is not the whole truth. */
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
      endWord();
    } else {
      if (c === '$') dollar(i);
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
const plain = (args: string[]): string[] => args.filter((a) => !a.startsWith('-'));
const onlyVersion: Rule = (args) => args.length === 1 && /^(-v|-V|--version|version)$/.test(args[0]!);
const sub = (names: string[]): Rule => (args) => names.includes(args[0] ?? '');

/** Subcommands of git that only read, each with what would make it write or start a program. */
const GIT: Record<string, Rule> = {
  status: any,
  log: without(/^--output/),
  diff: without(/^--(output|ext-diff)/),
  show: without(/^--(output|ext-diff)/),
  blame: any,
  annotate: any,
  'ls-files': any,
  'ls-tree': any,
  'rev-parse': any,
  'rev-list': any,
  describe: any,
  shortlog: without(/^--output/),
  'cat-file': any,
  'merge-base': any,
  'name-rev': any,
  'check-ignore': any,
  'count-objects': any,
  grep: without(/^(-O|--open-files-in-pager)/),
  reflog: (a) => !['expire', 'delete', 'drop'].includes(a[0] ?? ''),
  branch: (a) => a.every((x) => /^(-a|-r|-v|-vv|-l|--all|--remotes|--list|--show-current|--merged|--no-merged|--sort=.*|--format=.*)$/.test(x)),
  tag: (a) => a.length === 0 || (/^(-l|--list|-n\d*)$/.test(a[0]!) && without(/^(-d|-f|-a|-s|-m|--delete)/)(a)),
  remote: (a) => a.length === 0 || a[0] === '-v' || a[0] === 'get-url',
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
const awk: Rule = (args) => !args.some((a) => /[>|]|system|getline|close\(|^-[fvilE]|^--/.test(a) && !/^-F/.test(a));

const READ_ONLY: Record<string, Rule> = {
  ...Object.fromEntries(
    ['ls', 'cat', 'head', 'tail', 'wc', 'pwd', 'echo', 'printf', 'stat', 'du', 'df', 'which', 'type', 'cut', 'tr', 'nl', 'column', 'diff', 'cmp', 'comm', 'basename', 'dirname', 'realpath', 'readlink',
      'true', 'false', 'test', '[', 'cd', 'grep', 'egrep', 'fgrep', 'jq', 'uname', 'whoami', 'id', 'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'strings', 'od', 'hexdump', 'fold', 'paste', 'join', 'rev', 'tac', 'sleep'].map((n) => [n, any]),
  ),
  file: without(/^(-C|--compile)/),
  tree: without(/^(-o|--output)/),
  date: without(/^(-s|--set|\d{8,}$)/),
  sort: without(/^(-[a-zA-Z]*o|--output|--compress-program|-T|--temporary)/),
  uniq: (a) => plain(a).length <= 1, // the second file is written
  xxd: (a) => plain(a).length <= 1 && without(/^-r/)(a),
  yq: without(/^(-i|--inplace|-[a-zA-Z]*i)/),
  find: without(/^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/),
  rg: without(/^--(pre|hostname-bin)/),
  fd: without(/^(-x|-X|--exec)/),
  fdfind: without(/^(-x|-X|--exec)/),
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

const readsOnly = (p: ShellPart): boolean => {
  const name = p.words[0];
  return !!name && !p.writes.length && !p.expands && Object.hasOwn(READ_ONLY, name) && READ_ONLY[name]!(p.words.slice(1));
};

/** Whether the command surely changes nothing. Files with credentials do not count as something one just reads. */
export function isReadOnly(command: string): boolean {
  const line = readShell(command);
  return !line.opaque && line.parts.length > 0 && line.parts.every(readsOnly) && assessCommand(command).level !== 'dangerous';
}

// ---------------------------------------------------------------------------------------------------
// commands that reach beyond the folder
// ---------------------------------------------------------------------------------------------------

const WRAPPERS = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec', 'xargs', 'nice', 'timeout', 'stdbuf', 'then', 'do', 'else', '!', '{']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'eval']);
const REMOTE = new Set(['ssh', 'scp', 'sftp', 'ftp', 'telnet', 'nc', 'ncat', 'netcat', 'rsync', 'mail', 'sendmail', 'aws', 'gcloud', 'az', 'kubectl', 'helm', 'terraform', 'ansible', 'vercel', 'netlify', 'flyctl', 'fly', 'heroku', 'firebase', 'wrangler', 'serverless']);
const PUBLISH = new Set(['publish', 'unpublish', 'deprecate', 'dist-tag', 'yank', 'login', 'adduser', 'owner', 'token']);
const SENDS = /^(-d|-F|-T|--data.*|--form.*|--upload-file.*|--json|--post-data.*|--post-file.*|--body-.*|--method.*)$/;

/** Every program a command starts, with its arguments, also inside `$(...)`, `sh -c "..."` and behind `env`. */
function programs(command: string, depth = 0): string[][] {
  const out: string[][] = [];
  const pieces = [command];
  for (const m of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) pieces.push(m[1] ?? m[2] ?? '');
  for (const piece of pieces) {
    for (const p of readShell(piece).parts) {
      let words = p.words;
      while (words.length && (WRAPPERS.has(words[0]!) || /^\w+=/.test(words[0]!) || (words !== p.words && /^(-|\d+[smh]?$)/.test(words[0]!)))) words = words.slice(1);
      if (!words.length) continue;
      out.push(words);
      if (depth < 3 && SHELLS.has(words[0]!)) {
        const text = words[0] === 'eval' ? words.slice(1).join(' ') : words[words.findIndex((w) => /^-[a-z]*c$/.test(w)) + 1];
        if (text && text !== words[0]) out.push(...programs(text, depth + 1));
      }
    }
  }
  return out;
}

/** Why a command reaches beyond the project folder, or undefined. */
export function actsOutside(command: string): string | undefined {
  for (const [path, ...args] of programs(command)) {
    const name = path!.split('/').pop()!;
    const named = args.filter((a) => !a.startsWith('-'));
    if (REMOTE.has(name)) return `${name} works on other machines`;
    if (name === 'git') {
      const verb = args.filter((a, i) => !a.startsWith('-') && !/^-[cC]$/.test(args[i - 1] ?? ''))[0];
      if (verb === 'push' || verb === 'send-email' || verb === 'request-pull') return `git ${verb} sends the work to a server`;
    }
    if (['npm', 'pnpm', 'yarn', 'cargo', 'gem', 'poetry', 'uv', 'bun', 'twine'].includes(name) && (PUBLISH.has(named[0] ?? '') || (name === 'yarn' && named[0] === 'npm' && PUBLISH.has(named[1] ?? '')) || (name === 'twine' && named[0] === 'upload') || (name === 'gem' && named[0] === 'push')))
      return `${name} ${named[0]} publishes or uses an account`;
    if (['docker', 'podman'].includes(name) && ['push', 'login'].includes(named[0] ?? '')) return `${name} ${named[0]} uses a registry`;
    if (['gh', 'glab', 'hub'].includes(name) && !['--version', 'help'].includes(args[0] ?? '') && !['view', 'list', 'status', 'diff', 'checks'].includes(named[1] ?? '')) return `${name} acts on the server of the repository`;
    if (['curl', 'wget', 'http', 'https'].includes(name)) {
      const method = args[args.findIndex((a) => a === '-X' || a === '--request') + 1];
      const direct = args.find((a) => /^(-X|--request=)\w/.test(a))?.replace(/^(-X|--request=)/, '');
      if (args.some((a) => SENDS.test(a) || /^-[dFT]\S/.test(a)) || (args.some((a) => a === '-X' || a === '--request') && !/^(GET|HEAD)$/i.test(method ?? '')) || (direct && !/^(GET|HEAD)$/i.test(direct)) || name.startsWith('http')) return `${name} sends data to a server`;
    }
  }
  return undefined;
}

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** The first path of the command that lies outside `dir`, or undefined. Only what exists counts, unless it is written. */
export function namesOutside(command: string, dir: string, cwd = dir): string | undefined {
  const line = readShell(command);
  for (const p of line.parts) {
    for (const w of [...p.words, ...p.writes]) {
      const path = w.includes('=') && !w.startsWith('/') ? w.slice(w.indexOf('=') + 1) : w;
      if (/^~|\$\{?HOME\b/.test(path)) return path;
      if (!path.startsWith('/') && !/(^|\/)\.\.(\/|$)/.test(path)) continue;
      const abs = resolve(cwd, path);
      if (inside(dir, abs) || /^\/(dev\/(null|stdin|stdout|stderr|tty)|tmp(\/|$))/.test(abs)) continue;
      if (p.writes.includes(w) || existsSync(abs)) return path;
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
    return !p.expands && targets.length > 0 && targets.every((t) => isPlainPath(t) && !/^(\.\/)*(\.|\*|\.\*|\.git)?\/?$/.test(t) && !/(^|\/)\.git(\/|$)/.test(t));
  });
}

const isPlainPath = (p: string): boolean => !!p && !p.startsWith('/') && !p.startsWith('~') && !p.split('/').includes('..');

// ---------------------------------------------------------------------------------------------------
// "do not ask again"
// ---------------------------------------------------------------------------------------------------

/** Programs whose first argument says what they do. */
const WITH_VERB = new Set(['git', 'npm', 'yarn', 'pnpm', 'npx', 'bunx', 'cargo', 'go', 'docker', 'mvn', 'mvnw', 'gradle', 'gradlew', 'dotnet', 'pip', 'pip3', 'uv', 'poetry', 'make', 'swift', 'bundle', 'composer', 'gh', 'glab', 'brew', 'apt', 'apt-get']);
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
