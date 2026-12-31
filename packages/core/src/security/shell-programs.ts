/**
 * Which programs a shell command starts, and what they are known to do (v6.8.1, before a part of shell-words.ts).
 *
 *   programs       every program with its arguments, also inside `sh -c "..."`, `$(...)`, `find -exec`, behind
 *                  `sudo`, `env` or `timeout`, and started through `npx`, `pnpm dlx`, `uv run` or `python -m`
 *   actsOutside    sends something away: push, publish, deploy, upload, remote login, cloud tools
 *   losesWork      destroys what /rollback cannot bring back: the history of git and work on a server
 *   riskOf         all reasons to ask about a command even when everything else runs by itself
 *
 * Judged is the place of a word, not the word: `git commit -m "Handle shutdown"` turns nothing off.
 */
import { aboutSecrets, assessCommand } from './commands.js';
import { deletesOnlyInside, isGitName, readShell, readsOnly } from './shell-words.js';

export interface Program {
  /** Without its folder and, for a package started with npx, without its scope and version. */
  name: string;
  args: string[];
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const INTERPRETERS = /^(python[\d.]*|node|deno|bun|tsx|ts-node|ruby|perl|php|pwsh|powershell)$/;

// ---------------------------------------------------------------------------------------------------
// from the text to the programs
// ---------------------------------------------------------------------------------------------------

/** Programs that start another one, each with its options that take the next word. */
const WRAPPERS: Record<string, RegExp | undefined> = {
  sudo: /^(-[ugpChrtT]|--(user|group|prompt|chdir|host|role|type))$/,
  doas: /^-[uC]$/,
  env: /^(-[uC]|--(unset|chdir))$/,
  time: /^-[fo]$/,
  exec: /^-a$/,
  xargs: /^(-[IdEnPLsa]|--(max-args|max-procs|replace|delimiter|arg-file))$/,
  nice: /^(-n|--adjustment)$/,
  ionice: /^-[cn]$/,
  timeout: /^(-[sk]|--(signal|kill-after))$/,
  stdbuf: /^-[ioe]$/,
  watch: /^(-n|--interval)$/,
  ...Object.fromEntries(['nohup', 'command', 'builtin', 'setsid', 'cross-env', 'unbuffer', 'if', 'elif', 'while', 'until', 'then', 'do', 'else', '!', '{'].map((n) => [n, undefined])),
};

/** The words from the program on that really runs, without `env`, `A=1`, `timeout 60` and the like. */
export function unwrap(words: string[]): string[] {
  let w = words;
  for (;;) {
    while (/^\w+=/.test(w[0] ?? '')) w = w.slice(1);
    const name = w[0]?.split('/').pop() ?? '';
    if (!Object.hasOwn(WRAPPERS, name)) return w;
    const values = WRAPPERS[name];
    let i = 1;
    for (; i < w.length; i++) {
      if (/^\w+=/.test(w[i]!)) continue;
      if (w[i] === '--') {
        i++;
        break;
      }
      if (!w[i]!.startsWith('-')) break;
      if (values?.test(w[i]!)) i++;
    }
    if (name === 'timeout') i++;
    w = w.slice(i);
  }
}

/** Options that take the next word, so that it is not mistaken for the subcommand. */
const VALUES: Record<string, RegExp> = {
  git: /^(-[cC]|--(git-dir|work-tree|namespace|config-env))$/,
  npm: /^(-[wC]|--(workspace|prefix|registry|tag|otp|access|userconfig|cache|loglevel))$/,
  pnpm: /^(-[FC]|--(filter|dir|registry|tag|otp|access|reporter|loglevel))$/,
  yarn: /^--(cwd|registry|tag|otp|access|mutex|cache-folder)$/,
  bun: /^--(cwd|filter|registry|tag|config)$/,
  cargo: /^(-[CZ]|--(manifest-path|config|color|target-dir))$/,
  docker: /^(-[cHflp]|--(context|host|config|log-level|file|project-name|profile|env-file|project-directory|tag|platform|progress))$/,
  podman: /^(-[cHflp]|--(context|host|config|log-level|file|project-name|profile|env-file|project-directory|tag|platform|progress))$/,
  make: /^(-[CfIoW]|--(directory|file|makefile))$/,
  mvn: /^(-[fsTPplo]|-pl|-gs|--(file|settings|threads|projects|activate-profiles))$/,
  gradle: /^(-[pbcIgx]|--(project-dir|build-file|settings-file|init-script|gradle-user-home|exclude-task|console))$/,
  uv: /^(-p|--(python|project|directory|with|index|index-url|extra|group))$/,
};

/** `mvnw` and `gradlew` are Maven and Gradle. */
const tool = (name: string): string => (name === 'mvnw' ? 'mvn' : name === 'gradlew' ? 'gradle' : name);

/** The arguments of a program that are no options and no values of options, up to `--`. */
export function named(p: Program): string[] {
  const values = VALUES[tool(p.name)];
  const out: string[] = [];
  for (let i = 0; i < p.args.length; i++) {
    const a = p.args[i]!;
    if (a === '--') break;
    if (!a.startsWith('-')) out.push(a);
    else if (values?.test(a)) i++;
  }
  return out;
}

/** What `npx <package>` starts, where the name of the package is not the one of the program. */
const PACKAGES: Record<string, string> = {
  '@changesets/cli': 'changeset',
  '@vscode/vsce': 'vsce',
  '@railway/cli': 'railway',
  'aws-cdk': 'cdk',
  'eas-cli': 'eas',
  'firebase-tools': 'firebase',
  'netlify-cli': 'netlify',
};
const programOf = (word: string): string => {
  const plain = word.replace(/(.)@[^/@]*$/, '$1');
  return PACKAGES[plain] ?? plain.split('/').pop()!;
};

/** The program another one starts by name: `npx vercel`, `pnpm dlx x`, `uv run pytest`, `python -m twine`. */
function started(p: Program): string[] | undefined {
  const { name, args } = p;
  const from = (start: number): string[] | undefined => {
    for (let i = start; i < args.length; i++) {
      if (args[i] === '--') return args.slice(i + 1);
      if (!args[i]!.startsWith('-')) return args.slice(i);
      if (/^(-p|--package|--with|--from|--python)$/.test(args[i]!)) i++;
    }
    return undefined;
  };
  if (/^(npx|bunx|pnpx|uvx)$/.test(name)) return from(0);
  if (/^python[\d.]*$/.test(name)) return args[0] === '-m' ? args.slice(1) : undefined;
  const verb = named(p)[0];
  if (!verb) return undefined;
  const after = args.indexOf(verb) + 1;
  if ((/^(npm|pnpm|yarn|bun|bundle|mise)$/.test(name) && /^(exec|x|dlx)$/.test(verb)) || (/^(uv|poetry|pdm|hatch|pipx|pipenv|rye)$/.test(name) && verb === 'run')) return from(after);
  if (name === 'uv' && verb === 'tool' && args[after] === 'run') return from(after + 1);
  // yarn and pnpm start a program of the project without a word in between.
  return /^(yarn|pnpm)$/.test(name) && HOSTING.has(verb) ? args.slice(after - 1) : undefined;
}

/**
 * The command without the text of its here-documents, unless a shell or an interpreter reads them: a README
 * that is written with `cat > README.md <<EOF` can mention any command.
 */
export function withoutDocuments(command: string): string {
  if (!command.includes('<<')) return command;
  const lines = command.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    out.push(line);
    const m = /(?<!<)<<(?!<)-?[ \t]*(['"]?)([\w.-]+)\1/.exec(line);
    if (!m) continue;
    const end = lines.findIndex((l, k) => k > i && l.trim() === m[2]);
    const text = lines.slice(i + 1, end < 0 ? undefined : end);
    const reads = readShell(line.replace(m[0], ' ')).parts.some((p) => {
      const name = unwrap(p.words)[0]?.split('/').pop() ?? '';
      return SHELLS.has(name) || INTERPRETERS.test(name) || name === 'ssh';
    });
    if (reads) out.push(...text);
    else if (!m[1]) for (const s of text.join('\n').matchAll(/\$\([^()]*\)|`[^`]*`/g)) out.push(`: ${s[0]}`);
    i = end < 0 ? lines.length : end;
  }
  return out.join('\n');
}

/** Every program a command starts. */
export function programs(command: string, depth = 0): Program[] {
  const out: Program[] = [];
  const inner = (text: string | undefined): void => {
    if (text && depth < 3) out.push(...programs(text, depth + 1));
  };
  const add = (words: string[], byPackage = false): void => {
    const [path, ...args] = unwrap(words);
    for (const w of words.slice(0, words.length - (path ? args.length + 1 : 0))) if (/^(.*\/)?(sudo|doas)$/.test(w)) out.push({ name: w.split('/').pop()!, args: [] });
    if (!path) return;
    const p: Program = { name: byPackage ? programOf(path) : path.split('/').pop()!, args };
    out.push(p);
    if (SHELLS.has(p.name)) {
      const at = args.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (at >= 0) inner(args[at + 1]);
    } else if (p.name === 'eval') inner(args.join(' '));
    else if (p.name === 'npx' && /^(-c|--call)$/.test(args[0] ?? '')) inner(args[1]);
    else if (p.name === 'git' && args.includes('foreach')) inner(args.slice(args.indexOf('foreach') + 1).filter((a) => !a.startsWith('--')).join(' '));
    else if (/^(find|fd|fdfind)$/.test(p.name)) {
      const at = args.findIndex((a) => /^(-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(a));
      if (at >= 0) add(args.slice(at + 1));
    } else {
      const next = started(p);
      if (next?.length) add(next, true);
    }
  };
  const text = withoutDocuments(command);
  for (const p of readShell(text).parts) add(p.words);
  for (const m of text.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) for (const p of readShell(m[1] ?? m[2] ?? '').parts) add(p.words);
  return out;
}

// ---------------------------------------------------------------------------------------------------
// commands that send something away
// ---------------------------------------------------------------------------------------------------

const REMOTE = new Set(['ssh', 'scp', 'sftp', 'ftp', 'lftp', 'telnet', 'nc', 'ncat', 'netcat', 'rsync', 'rclone', 'mail', 'sendmail']);

/** Tools of clouds and hosting services. They work there, apart from a few subcommands. */
const HOSTING = new Set([
  'aws', 'gcloud', 'gsutil', 'az', 'kubectl', 'helm', 'terraform', 'tofu', 'pulumi', 'cdk', 'sam', 'sst', 'serverless', 'sls', 'ansible', 'ansible-playbook', 'vercel', 'netlify', 'wrangler', 'firebase', 'flyctl', 'fly', 'heroku', 'railway', 'surge',
  'gh-pages', 'eas', 'doctl', 'hcloud', 's3cmd', 'skopeo', 'goreleaser', 'semantic-release', 'release-it', 'fastlane',
]);
const AT_HOME = new Set(['dev', 'build', 'serve', 'start', 'check', 'test', 'lint', 'fmt', 'validate', 'version', 'help', 'synth', 'template', 'package', 'types', 'typegen', 'init', 'local', 'emulators:start', 'emulators:exec']);

const PUBLISH = new Set(['publish', 'unpublish', 'deprecate', 'dist-tag', 'yank', 'login', 'adduser', 'owner', 'token']);

/** Package managers and publishing tools, with the subcommands that reach a registry. */
const REGISTRY: Record<string, Set<string>> = {
  ...Object.fromEntries(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'poetry', 'uv', 'hatch', 'flit', 'pdm', 'vsce', 'ovsx', 'jsr', 'deno', 'lerna', 'changeset', 'elm', 'sbt'].map((n) => [n, PUBLISH])),
  gem: new Set([...PUBLISH, 'push']),
  twine: new Set(['upload']),
  nuget: new Set(['push', 'delete']),
  conan: new Set(['upload']),
  luarocks: new Set(['upload']),
  cabal: new Set(['upload']),
  stack: new Set(['upload']),
  mix: new Set(['hex.publish']),
};

/** Two words that reach a registry together. */
const PAIRS = /^(yarn npm (publish|login)|dotnet nuget (push|delete)|(dart|flutter) pub publish|pod (trunk|repo) push|swift package-registry publish|(docker|podman) (push|login|(image|compose|manifest) push))( |$)/;

/** Names of scripts and targets that say where the result goes, unless another part of the name takes it back. */
const SENDING = /^(deploy|release|publish|ship|upload|push)$/i;
const NOT_SENDING = /^(dry|dryrun|check|test|tests|local|preview|notes|build|plan|lint)$/i;

export function namedAsSending(name: string): boolean {
  const parts = name.split(/[:\-_./]+/).filter(Boolean);
  return parts.length > 0 && (SENDING.test(parts[0]!) || SENDING.test(parts.at(-1)!)) && !parts.some((p) => NOT_SENDING.test(p));
}

/** Whether curl sends something, with its short options taken apart: `-sXPOST`, `-fsSLd @file`. */
function curlSends(args: string[]): boolean {
  let method: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (/^--(data|form|json|upload-file)/.test(a)) return true;
    if (/^--request(=|$)/.test(a)) method = a.includes('=') ? a.slice(10) : args[++i];
    else if (/^-[a-zA-Z#]/.test(a)) {
      for (let k = 1; k < a.length; k++) {
        const c = a[k]!;
        if ('dFT'.includes(c)) return true;
        if (!'AbcCDeEhHKmoPQrtuUwxXyYz'.includes(c)) continue;
        const value = a.slice(k + 1) || args[++i];
        if (c === 'X') method = value;
        break;
      }
    }
  }
  return !!method && !/^(GET|HEAD|OPTIONS)$/i.test(method);
}

/** The script or target a program is told to run, as far as its name can be known. */
function scriptOf(name: string, words: string[]): string | undefined {
  const plain = (path: string): string => path.split('/').pop()!.replace(/\.\w+$/, '');
  if (/^(npm|pnpm|yarn|bun)$/.test(name)) return /^(run|run-script)$/.test(words[0] ?? '') ? words[1] : name === 'npm' ? undefined : words[0];
  if (/^(make|gmake|just|task|rake|invoke|nx|turbo)$/.test(name)) return words.find(namedAsSending);
  if (SHELLS.has(name) || INTERPRETERS.test(name) || /^(source|\.)$/.test(name)) return words[0] && /[./]/.test(words[0]) ? plain(words[0]) : undefined;
  return /\.(sh|bash|py|js|mjs|cjs|ts|rb|ps1)$/.test(name) ? plain(name) : undefined;
}

function outside(p: Program): string | undefined {
  const { args } = p;
  const name = tool(p.name);
  const all = named(p);
  const words = name === 'yarn' && all[0] === 'workspace' ? all.slice(2) : all;
  if (REMOTE.has(name)) return `${name} works on other machines`;
  if (name === 'git') {
    const two = words.slice(0, 2).join(' ');
    const verb = /^(lfs push|subtree push|svn dcommit)$/.test(two) ? two : /^(push|send-email|request-pull)$/.test(words[0] ?? '') ? words[0] : undefined;
    return verb && `git ${verb} sends the work to a server`;
  }
  if (/^(gh|glab|hub)$/.test(name)) return !['--version', 'help'].includes(args[0] ?? '') && !['view', 'list', 'status', 'diff', 'checks'].includes(words[1] ?? '') ? `${name} acts on the server of the repository` : undefined;
  if (name === 'curl' ? curlSends(args) : /^https?$/.test(name) || (name === 'wget' && args.some((a) => /^--(post-|body-|method)/.test(a)))) return `${name} sends data to a server`;
  if (args.some((a) => /^--(dry-run|dryrun|dry|snapshot|help|version)$/.test(a))) return undefined;
  if (HOSTING.has(name)) return AT_HOME.has(words[0] ?? '') ? undefined : `${name} works on a server or in a cloud`;
  if (PAIRS.test(`${name} ${words.slice(0, 2).join(' ')} `) || (/^(docker|podman)$/.test(name) && args.includes('--push'))) return `${name} ${words[0]} sends something to a registry`;
  if (Object.hasOwn(REGISTRY, name) && REGISTRY[name]!.has(words[0] ?? '')) return `${name} ${words[0]} publishes or uses an account`;
  if (name === 'mvn' && words.some((w) => /^(deploy|site-deploy|release:perform|[\w.:-]+:deploy(-file)?)$/.test(w))) return 'mvn deploy sends the result to a server';
  if (name === 'gradle' && words.some((w) => /(^|:)(publish(?!\w*Local$)|upload|deploy|release)\w*$/i.test(w))) return 'this Gradle task sends the result to a server';
  // What a script does is written somewhere else. Its name often says it.
  const script = scriptOf(name, words);
  return script && namedAsSending(script) ? `"${script}" sounds like something that sends the work away` : undefined;
}

/** Why a command reaches beyond the project folder, or undefined. */
export function actsOutside(command: string): string | undefined {
  for (const p of programs(command)) {
    const why = outside(p);
    if (why) return why;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------
// commands that destroy what cannot be brought back
// ---------------------------------------------------------------------------------------------------

/** One of these short options, also in a group such as `-fdx`, or one of these long ones. */
const has = (args: string[], short: string, ...long: string[]): boolean => args.some((a) => (/^-[a-zA-Z]+$/.test(a) && [...short].some((c) => a.includes(c))) || long.some((l) => a === l || a.startsWith(`${l}=`)));

const pushed = (p: Program): string[] | undefined => (p.name === 'git' && named(p)[0] === 'push' ? p.args.slice(p.args.indexOf('push') + 1) : undefined);

/** `git push` that replaces the history on the server. */
export function overwritingPush(p: Program): boolean {
  const rest = pushed(p);
  return !!rest && (has(rest, 'f', '--force', '--force-with-lease', '--mirror') || rest.some((w) => /^\+./.test(w)));
}

/** `git push` that deletes a branch or tag on the server. */
function deletingPush(p: Program): boolean {
  const rest = pushed(p);
  return !!rest && (has(rest, 'd', '--delete', '--prune') || rest.some((w) => /^:./.test(w)));
}

function gitLoses(p: Program): string | undefined {
  const [verb, second] = named(p);
  const rest = p.args.slice(p.args.indexOf(verb ?? '') + 1);
  if (overwritingPush(p) || deletingPush(p)) return 'overwrites or deletes work on the server';
  if (verb === 'reset' && has(rest, '', '--hard', '--merge')) return 'git reset --hard throws away work';
  if (verb === 'clean' && has(rest, 'f', '--force')) return 'git clean deletes files git does not know';
  if (verb === 'branch' && (has(rest, 'DMC') || has(rest, 'f', '--force'))) return 'the commits of a branch can get lost';
  if (verb === 'stash' && /^(drop|clear)$/.test(second ?? '')) return 'what was stashed gets lost';
  if (verb === 'reflog' && /^(expire|delete|drop)$/.test(second ?? '')) return 'old states of the history get lost';
  if (verb === 'gc' && has(rest, '', '--prune')) return 'old states of the history get lost';
  if (verb === 'filter-branch' || verb === 'filter-repo') return 'rewrites the whole history';
  if (verb === 'update-ref' && has(rest, 'd', '--stdin')) return 'removes a branch or tag';
  if (verb === 'worktree' && second === 'remove' && has(rest, 'f', '--force')) return 'work in the other folder gets lost';
  return undefined;
}

/** What a command destroys that taking back files does not restore, or undefined. */
export function losesWork(command: string): string | undefined {
  for (const p of programs(command)) {
    const { name, args } = p;
    const git = name === 'git' ? gitLoses(p) : undefined;
    if (git) return git;
    if (/^(rm|mv|unlink|shred|truncate|rmdir)$/.test(name) && named(p).some(isGitName)) return 'this destroys the history of git';
    if (name === 'find' && args.some((a, i) => a === '-delete' || (/^-(exec|execdir)$/.test(a) && /^(rm|unlink|shred|truncate)$/.test(args[i + 1] ?? '')))) {
      const chosen = args.filter((_a, i) => /^-(i?name|i?path|i?wholename)$/.test(args[i - 1] ?? '') && !/^(!|-not)$/.test(args[i - 2] ?? ''));
      if (chosen.some(isGitName) || (!chosen.length && !args.some((a) => /^-(i?regex|empty|newer|mtime|mmin)$/.test(a)))) return 'this deletes everything it finds';
    }
  }
  return undefined;
}

/** Reasons of assessCommand that speak of a program. They count when that program really is started. */
const BY_NAME: Record<string, RegExp> = {
  'system power': /^(shutdown|reboot|halt|poweroff|init)$/,
  'privilege escalation': /^(sudo|su|doas)$/,
  'disk format/overwrite': /^(mkfs(\.\w+)?|fdisk|parted|wipefs|dd)$/,
  'kill all processes': /^(kill|killall|pkill)$/,
};

/** Whether a reason of assessCommand that speaks of a program is true for this command. */
export const startsProgram = (reason: keyof typeof BY_NAME & string, command: string): boolean => programs(command).some((p) => BY_NAME[reason]!.test(p.name));

/** Without what git gets as the text of a commit or a tag. */
const withoutMessages = (words: string[]): string[] => (words[0] === 'git' ? words.filter((_w, i) => !/^(-[a-zA-Z]*m|--message)$/.test(words[i - 1] ?? '') && !/^--message=/.test(words[i]!)) : words);

/** Why a command is asked about in every mode of a conversation about code, or undefined. */
export function riskOf(command: string): string | undefined {
  const text = withoutDocuments(command);
  const line = readShell(text);
  // What only reads can do nothing of this, whatever words it looks for. What it reads is another matter.
  const doing = line.opaque ? text : line.parts.filter((p) => !readsOnly(p)).map((p) => [...withoutMessages(p.words), ...p.writes.map((w) => `> ${w}`)].join(' ')).join(' ; ');
  const found = new Set(assessCommand(text).reasons.filter((r) => /^(pipe remote script|fork bomb)/.test(r) || (aboutSecrets(r) && line.parts.some((p) => readsOnly(p) && assessCommand(p.words.slice(1).join(' ')).reasons.includes(r)))));
  const { level, reasons } = assessCommand(doing);
  if (level === 'dangerous') {
    for (const r of reasons) {
      // The last two are judged more closely by losesWork and deletesOnlyInside.
      if (BY_NAME[r] ? startsProgram(r, command) : r !== 'git destructive' && r !== 'rm -rf') found.add(r);
    }
  }
  if (programs(command).some((p) => p.name === 'rm' && has(p.args, 'rR', '--recursive')) && !deletesOnlyInside(text)) found.add('deletes whole folders');
  const lost = losesWork(command);
  if (lost) found.add(lost);
  return found.size ? [...found].join(', ') : undefined;
}
