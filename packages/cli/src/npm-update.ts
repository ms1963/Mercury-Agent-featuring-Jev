/**
 * v5.13.2 (GAPS §2bo) — `mercury update` for every way Mercury can be installed.
 *
 * Mercury reaches a machine in one of four ways, and each one updates differently:
 *
 *   - git checkout (install.sh, `npm link`, the VM, the macOS LaunchAgent setup):
 *       git pull --ff-only, npm install, npm run build (unchanged behaviour);
 *   - the npm package `mercury-agent-jev` (`npm install -g mercury-agent-jev`, or a project-local
 *     install): `npm install [-g --prefix <prefix>] mercury-agent-jev@<version>` into the SAME place
 *     the running copy lives in, so the binary you run is the one that gets replaced;
 *   - the npx cache (`npx mercury-agent-jev`): nothing to update in place. npx keeps one cached copy
 *     per version, so the answer is `npx mercury-agent-jev@latest`;
 *   - a package manager (§2cn: Homebrew, apt, dnf, zypper, winget, Scoop): Homebrew is run for the user,
 *     the others are named with their exact command, because they need administrator rights or cannot
 *     replace a program that is running.
 *
 * Every decision is a pure function, and the orchestration (`runUpdate`) takes its I/O (fs, child
 * processes, logging) as injected dependencies, so the tests run without git, npm or a network.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { detectPackageChannel, HOMEBREW_FORMULA, PACKAGE_NAME, type PackageChannel } from '@mercury/core';

/** The name Mercury is published under on the npm registry (see scripts/npm-stage.mjs). */
export const NPM_PACKAGE = 'mercury-agent-jev';

export type InstallKind = 'git' | 'npm-global' | 'npm-local' | 'npx' | 'package' | 'unknown';

export interface InstallInfo {
  kind: InstallKind;
  /** The install root: the directory holding locales/, package.json, docs/help/ ... */
  root: string;
  /** Version recorded in the install root's package.json, when readable. */
  version?: string;
  /** npm-global only: the npm prefix the copy lives under. */
  prefix?: string;
  /** npm-local only: the project directory whose node_modules holds the copy. */
  projectDir?: string;
  /** package only: the package manager that installed the copy. */
  channel?: PackageChannel;
}

/** The two file operations detection needs (injectable for tests). */
export interface FsLike {
  exists(path: string): boolean;
  read(path: string): string;
}

const realFs: FsLike = { exists: existsSync, read: (p) => readFileSync(p, 'utf8') };

function readPkg(root: string, fs: FsLike): { name?: string; version?: string } | undefined {
  try {
    return JSON.parse(fs.read(join(root, 'package.json'))) as { name?: string; version?: string };
  } catch {
    return undefined;
  }
}

/**
 * Work out how the Mercury rooted at `root` was installed.
 *
 * Layouts recognised for the npm package:
 *   <prefix>/lib/node_modules/mercury-agent-jev     global, Unix (Homebrew, nvm, /usr/local, ...)
 *   <prefix>/node_modules/mercury-agent-jev         global, Windows (no lib/ level, no package.json)
 *   <project>/node_modules/mercury-agent-jev        local (the parent holds a package.json)
 *   .../_npx/<hash>/node_modules/mercury-agent-jev  the npx cache
 * A copy that a package manager installed is recognised by detectPackageChannel (install-channel.ts).
 */
export function detectInstall(root: string, fs: FsLike = realFs): InstallInfo {
  const pkg = readPkg(root, fs);
  if (fs.exists(join(root, '.git'))) return { kind: 'git', root, version: pkg?.version };
  if (pkg?.name !== NPM_PACKAGE) return { kind: 'unknown', root, version: pkg?.version };
  const version = pkg.version;
  const channel = detectPackageChannel(root, fs);
  if (channel) return { kind: 'package', root, version, channel };
  if (/[\\/]_npx[\\/]/.test(root)) return { kind: 'npx', root, version };
  const nodeModules = dirname(root);
  if (basename(nodeModules) !== 'node_modules') return { kind: 'unknown', root, version };
  const above = dirname(nodeModules);
  if (fs.exists(join(above, 'package.json'))) return { kind: 'npm-local', root, version, projectDir: above };
  if (basename(above) === 'lib') return { kind: 'npm-global', root, version, prefix: dirname(above) };
  return { kind: 'npm-global', root, version, prefix: above };
}

const SEMVER = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** True for a full semantic version (`5.13.2`, `v5.13.2`, `5.14.0-rc.1`). */
export function isSemver(v: string): boolean {
  return SEMVER.test(v.trim());
}

function parseVersion(v: string): { nums: number[]; pre: string[] } {
  const noBuild = v.trim().replace(/^v/, '').split('+')[0] ?? '';
  const dash = noBuild.indexOf('-');
  const core = dash < 0 ? noBuild : noBuild.slice(0, dash);
  const pre = dash < 0 ? '' : noBuild.slice(dash + 1);
  const nums = core.split('.').map((n) => Number.parseInt(n, 10) || 0);
  while (nums.length < 3) nums.push(0);
  return { nums, pre: pre ? pre.split('.') : [] };
}

/**
 * Semantic-version ordering including pre-releases (`5.14.0-rc.1` < `5.14.0`), per semver.org §11.
 * Negative when a < b, 0 when equal, positive when a > b. Build metadata is ignored.
 */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (!x.pre.length || !y.pre.length) return (x.pre.length ? -1 : 0) + (y.pre.length ? 1 : 0);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) {
      const d = Number(p) - Number(q);
      if (d !== 0) return d;
    } else if (pn !== qn) {
      return pn ? -1 : 1;
    } else if (p !== q) {
      return p < q ? -1 : 1;
    }
  }
  return 0;
}

export interface RegistryInfo {
  distTags: Record<string, string>;
  versions: string[];
}

/**
 * Parse `npm view mercury-agent-jev dist-tags versions --json`. npm prints `versions` as a bare string
 * (not an array) while only one version is published; both shapes are accepted.
 */
export function parseRegistryView(json: string): RegistryInfo {
  const raw = JSON.parse(json) as { 'dist-tags'?: Record<string, string>; versions?: string | string[] };
  const versions = raw.versions === undefined ? [] : Array.isArray(raw.versions) ? raw.versions : [raw.versions];
  return { distTags: raw['dist-tags'] ?? {}, versions };
}

/**
 * Turn the user's `mercury update [spec]` argument into a concrete version on the registry.
 * No spec means the `latest` channel; a semantic version must actually be published; anything else is
 * read as a channel (dist-tag) such as `next`.
 */
export function resolveTarget(spec: string | undefined, reg: RegistryInfo): { target: string; explicit: boolean; channel?: string } {
  if (spec && isSemver(spec)) {
    const v = spec.trim().replace(/^v/, '');
    if (!reg.versions.includes(v)) {
      const recent = reg.versions.filter((x) => isSemver(x) && !x.startsWith('0.0.0')).slice(-5).join(', ') || 'none';
      throw new Error(`${NPM_PACKAGE}@${v} is not on the npm registry (recent versions: ${recent})`);
    }
    return { target: v, explicit: true };
  }
  const channel = (spec ?? 'latest').trim() || 'latest';
  const target = reg.distTags[channel];
  if (!target) {
    const known = Object.keys(reg.distTags).join(', ') || 'none';
    throw new Error(`there is no "${channel}" channel for ${NPM_PACKAGE} on the npm registry (channels: ${known})`);
  }
  return { target, explicit: false, channel };
}

export type UpdatePlan = 'install' | 'upgrade' | 'current' | 'ahead' | 'downgrade';

/**
 * What to do given the installed and the target version. A lower target is only acted on when the user
 * named that exact version (`mercury update 5.13.1` pins/downgrades on purpose); a lower *channel*
 * (you run `next`, `latest` is older) is reported as "ahead" and left alone.
 */
export function planUpdate(current: string | undefined, target: string, explicit: boolean): UpdatePlan {
  if (!current) return 'install';
  const cmp = compareVersions(target, current);
  if (cmp === 0) return 'current';
  if (cmp > 0) return 'upgrade';
  return explicit ? 'downgrade' : 'ahead';
}

/** The npm command that replaces the running copy in place (same prefix / same project). */
export function npmInstallCommand(info: InstallInfo, target: string): { args: string[]; cwd?: string } {
  const spec = `${NPM_PACKAGE}@${target}`;
  if (info.kind === 'npm-global') return { args: ['install', '-g', '--prefix', info.prefix ?? '', spec] };
  if (info.kind === 'npm-local') return { args: ['install', spec], cwd: info.projectDir };
  throw new Error(`npmInstallCommand: not an npm install (${info.kind})`);
}

/**
 * v5.14.0: how to spawn `cmd args` on this platform. On Windows `npm` is a batch file (`npm.cmd`), which
 * `execFileSync('npm', ...)` cannot find (ENOENT) and Node >= 18.20.2 refuses to spawn without a shell
 * (EINVAL, CVE-2024-27980). So on win32 npm runs as `npm.cmd` through the shell, with every argument that
 * is not a plain word quoted (a prefix such as `C:\Users\John Smith\AppData\Roaming\npm` has a space).
 */
export function platformCommand(cmd: string, args: string[], platform: string = process.platform): { file: string; args: string[]; shell: boolean } {
  if (platform !== 'win32' || cmd !== 'npm') return { file: cmd, args, shell: false };
  const quote = (a: string) => (/^[\w@.,/:\\=+-]+$/.test(a) ? a : `"${a.replace(/(\\*)("|$)/g, (_, slashes: string, end: string) => slashes + slashes + (end && '\\"'))}"`);
  return { file: 'npm.cmd', args: args.map(quote), shell: true };
}

export interface UpdateDeps {
  fs?: FsLike;
  /** Run a command with inherited stdio; must throw on a non-zero exit. */
  run(cmd: string, args: string[], opts: { cwd?: string }): void;
  /** Run a command and return its stdout; must throw on a non-zero exit. */
  capture(cmd: string, args: string[], opts: { cwd?: string }): string;
  log(line: string): void;
}

export interface UpdateOptions {
  /** `latest` (default), a channel such as `next`, or an exact version such as `5.13.2`. */
  spec?: string;
  /** Report only: what is installed, what is available, the command that would run. */
  check?: boolean;
  /** Print the commands without running them. */
  dryRun?: boolean;
}

export type UpdateAction = 'updated' | 'current' | 'ahead' | 'check' | 'dry-run' | 'mismatch' | 'manual';

export interface UpdateResult {
  kind: InstallKind;
  action: UpdateAction;
  from?: string;
  to?: string;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';

/** `mercury update`: detect the install kind, then update it the way that kind needs. */
export function runUpdate(root: string, opts: UpdateOptions, deps: UpdateDeps): UpdateResult {
  const fs = deps.fs ?? realFs;
  const info = detectInstall(root, fs);
  switch (info.kind) {
    case 'git':
      return gitUpdate(info, opts, deps);
    case 'npm-global':
    case 'npm-local':
      return npmUpdate(info, opts, deps, fs);
    case 'package':
      return packageUpdate(info, info.channel!, opts, deps, fs);
    case 'npx':
      throw new Error(
        `Mercury is running from the npx cache (${root}). npx keeps one cached copy per version, so there is ` +
          `nothing to update in place. Run the newest version with \`npx ${NPM_PACKAGE}@latest <command>\`, ` +
          `or install it permanently with \`npm install -g ${NPM_PACKAGE}@latest\`.`,
      );
    default:
      throw new Error(
        `${root} is neither a git checkout nor an installed ${NPM_PACKAGE} package, so \`mercury update\` cannot ` +
          `update it. Install the npm package (\`npm install -g ${NPM_PACKAGE}@latest\`), use install.sh for a git ` +
          `checkout, or pull a newer image when you run Mercury in Docker.`,
      );
  }
}

/**
 * A copy installed by a package manager. Homebrew works without administrator rights and next to a running
 * Mercury, so it is run here. For the others the exact command is printed and nothing is changed.
 */
function packageUpdate(info: InstallInfo, channel: PackageChannel, opts: UpdateOptions, deps: UpdateDeps, fs: FsLike): UpdateResult {
  const from = info.version;
  if (opts.spec) {
    throw new Error(
      `Mercury was installed with ${channel.label}, which always offers the newest release, so \`mercury update ${opts.spec}\` ` +
        `cannot choose a version. To stay on a certain version use the npm package: npm install -g ${NPM_PACKAGE}@${opts.spec}`,
    );
  }
  deps.log(`Mercury ${from ?? '(unknown version)'} (installed with ${channel.label})`);
  if (channel.channel !== 'homebrew') {
    const address = /^https:/.test(channel.update);
    deps.log(address ? 'Download the newest version from:' : `${channel.label} does the update. Run:`);
    deps.log(`  ${channel.update}`);
    deps.log(info.root.includes('\\') ? 'Stop Mercury first: Windows cannot replace a program that is running.' : 'Then restart a running `mercury serve` to load the new version.');
    return { kind: 'package', action: opts.check ? 'check' : 'manual', from };
  }

  const linked = join(channel.prefix ?? '', 'bin', 'brew');
  const brew = fs.exists(linked) ? linked : 'brew';
  const offered = (): string | undefined => {
    const out = JSON.parse(deps.capture(brew, ['info', '--json=v2', HOMEBREW_FORMULA], {})) as { formulae?: Array<{ versions?: { stable?: string } }> };
    return out.formulae?.[0]?.versions?.stable;
  };
  const steps = [['update'], ['upgrade', HOMEBREW_FORMULA]];
  if (opts.dryRun) {
    for (const args of steps) deps.log(`$ brew ${args.join(' ')}`);
    return { kind: 'package', action: 'dry-run', from };
  }
  let to: string | undefined;
  try {
    deps.log('$ brew update');
    if (opts.check) deps.capture(brew, ['update', '--quiet'], {});
    else deps.run(brew, ['update'], {});
    to = offered();
  } catch (e) {
    throw new Error(`Homebrew could not look for a new version: ${msg(e)}`);
  }
  if (!to || (from && compareVersions(to, from) <= 0)) {
    deps.log('Up to date.');
    return { kind: 'package', action: opts.check ? 'check' : 'current', from, to: to ?? from };
  }
  if (opts.check) {
    deps.log(`Update available: ${from ?? '?'} -> ${to}. Run: mercury update`);
    return { kind: 'package', action: 'check', from, to };
  }
  deps.log(`$ brew upgrade ${HOMEBREW_FORMULA}`);
  try {
    deps.run(brew, ['upgrade', HOMEBREW_FORMULA], {});
  } catch (e) {
    throw new Error(`brew upgrade failed (${msg(e)}). Run it by hand to see the reason: ${channel.update}`);
  }
  const now = readPkg(join(channel.prefix ?? '', 'opt', PACKAGE_NAME, 'libexec', 'lib', 'node_modules', NPM_PACKAGE), fs)?.version;
  if (now !== to) {
    deps.log(`brew finished, but the installed version is ${now ?? 'not readable'} instead of ${to}. Run: ${channel.update}`);
    return { kind: 'package', action: 'mismatch', from, to: now };
  }
  deps.log(`Updated Mercury ${from ?? '?'} -> ${to}. Your data directory is not touched. Restart Mercury to load the new version (as a service: brew services restart ${PACKAGE_NAME}).`);
  return { kind: 'package', action: 'updated', from, to };
}

const GIT_STEPS: ReadonlyArray<readonly [string, string[]]> = [
  ['git', ['pull', '--ff-only']],
  ['npm', ['install']],
  ['npm', ['run', 'build']],
];

/** The branch origin publishes (`origin/HEAD`), `main` when the clone does not record it. */
function defaultBranch(root: string, deps: UpdateDeps): string {
  try {
    return deps.capture('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: root }).trim().replace(/^origin\//, '') || 'main';
  } catch {
    return 'main';
  }
}

/** Is the checkout on a tag or commit instead of a branch? There `git pull` has nothing to follow. */
function isDetached(root: string, deps: UpdateDeps): boolean {
  try {
    return deps.capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root }).trim() === 'HEAD';
  } catch {
    return false;
  }
}

function gitUpdate(info: InstallInfo, opts: UpdateOptions, deps: UpdateDeps): UpdateResult {
  if (opts.spec) {
    throw new Error(
      `\`mercury update ${opts.spec}\` selects an npm release; ${info.root} is a git checkout, which follows its ` +
        `branch. To switch to a tagged release use Settings -> Updates, or ` +
        `\`git fetch --tags && git checkout -f v<version> && npm install && npm run build\`.`,
    );
  }
  const from = info.version;
  const branch = isDetached(info.root, deps) ? defaultBranch(info.root, deps) : undefined;
  if (opts.check) {
    deps.log(`git checkout at ${info.root} (v${from ?? '?'})`);
    try {
      deps.capture('git', ['fetch', '--quiet'], { cwd: info.root });
      const behind = Number.parseInt(deps.capture('git', ['rev-list', '--count', branch ? `HEAD..origin/${branch}` : 'HEAD..@{u}'], { cwd: info.root }).trim(), 10) || 0;
      deps.log(behind ? `${behind} new commit(s) upstream. Run: mercury update` : 'Up to date with the upstream branch.');
    } catch (e) {
      deps.log(`Could not compare with the upstream branch: ${msg(e)}`);
    }
    return { kind: 'git', action: 'check', from };
  }
  // An update from Settings before v5.21.0 left the checkout on the release tag, outside any branch.
  if (branch) deps.log(`This checkout is on a release tag, not on a branch. Going back to ${branch} first.`);
  const steps = branch ? [['git', ['checkout', branch]] as const, ...GIT_STEPS] : GIT_STEPS;
  for (const [cmd, args] of steps) {
    deps.log(`$ ${cmd} ${args.join(' ')}`);
    if (!opts.dryRun) deps.run(cmd, [...args], { cwd: info.root });
  }
  if (opts.dryRun) return { kind: 'git', action: 'dry-run', from };
  deps.log('Updated. Config migrations run automatically on next start.');
  return { kind: 'git', action: 'updated', from };
}

function npmUpdate(info: InstallInfo, opts: UpdateOptions, deps: UpdateDeps, fs: FsLike): UpdateResult {
  let reg: RegistryInfo;
  try {
    reg = parseRegistryView(deps.capture('npm', ['view', NPM_PACKAGE, 'dist-tags', 'versions', '--json'], {}));
  } catch (e) {
    throw new Error(`could not read ${NPM_PACKAGE} from the npm registry (\`npm view\` failed): ${msg(e)}`);
  }
  const { target, explicit, channel } = resolveTarget(opts.spec, reg);
  const from = info.version;
  const plan = planUpdate(from, target, explicit);
  const where = info.kind === 'npm-global' ? `global install, prefix ${info.prefix}` : `local install in ${info.projectDir}`;
  deps.log(`${NPM_PACKAGE} ${from ?? '(unknown version)'} (${where})`);
  deps.log(`registry: ${channel ? `${channel} = ${target}` : `version ${target} is published`}`);
  const { args, cwd } = npmInstallCommand(info, target);
  const again = `mercury update${opts.spec ? ` ${opts.spec}` : ''}`;

  if (plan === 'current') {
    deps.log('Up to date.');
    return { kind: info.kind, action: opts.check ? 'check' : 'current', from, to: target };
  }
  if (plan === 'ahead') {
    deps.log(`You run ${from}, newer than ${channel ?? 'latest'} (${target}); nothing to do. Name a version to pin one: mercury update <x.y.z>`);
    return { kind: info.kind, action: opts.check ? 'check' : 'ahead', from, to: target };
  }
  if (opts.check) {
    deps.log(plan === 'downgrade' ? `\`${again}\` would downgrade ${from} -> ${target}.` : `Update available: ${from ?? '?'} -> ${target}. Run: ${again}`);
    return { kind: info.kind, action: 'check', from, to: target };
  }

  deps.log(`$ npm ${args.join(' ')}${cwd ? `   (in ${cwd})` : ''}`);
  if (opts.dryRun) return { kind: info.kind, action: 'dry-run', from, to: target };
  try {
    deps.run('npm', args, { cwd });
  } catch (e) {
    throw new Error(
      `npm install failed (${msg(e)}). If the npm prefix is not writable by your user, run the same command with ` +
        `sudo (\`sudo npm ${args.join(' ')}\`) or move npm to a user-owned prefix (\`npm config set prefix ~/.npm-global\`).`,
    );
  }
  const now = readPkg(info.root, fs)?.version;
  if (now !== target) {
    deps.log(`npm finished, but ${info.root} still holds ${now ?? 'no readable version'} instead of ${target}. Check \`npm ls -g ${NPM_PACKAGE}\` and which \`mercury\` is first on your PATH.`);
    return { kind: info.kind, action: 'mismatch', from, to: now };
  }
  deps.log(
    `Updated ${NPM_PACKAGE} ${from ?? '?'} -> ${target}. Your data directory is not touched; config migrations run ` +
      'automatically on next start. Restart a running `mercury serve` to load the new version.',
  );
  return { kind: info.kind, action: 'updated', from, to: target };
}
