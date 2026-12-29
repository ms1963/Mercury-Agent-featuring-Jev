// v5.13.2 (GAPS §2bo): `mercury update` knows how Mercury was installed (git checkout, npm package
// global or local, npx cache) and updates each the right way; plus the tag-triggered npm publish
// workflow. All I/O is stubbed: no git, npm or network is touched.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  NPM_PACKAGE,
  compareVersions,
  detectInstall,
  isSemver,
  npmInstallCommand,
  parseRegistryView,
  planUpdate,
  platformCommand,
  resolveTarget,
  runUpdate,
  type FsLike,
  type UpdateDeps,
} from '../packages/cli/src/npm-update.js';

const root = join(import.meta.dirname, '..');

/** In-memory file system: a map of path -> content (directories are implied, `.git` is a key). */
function memFs(files: Record<string, string>): FsLike & { files: Record<string, string> } {
  return {
    files,
    exists: (p) => p in files,
    read: (p) => {
      if (!(p in files)) throw new Error(`ENOENT ${p}`);
      return files[p]!;
    },
  };
}
const pkgJson = (name: string, version: string) => JSON.stringify({ name, version });

const GLOBAL = '/opt/homebrew/lib/node_modules/mercury-agent-jev';
const REGISTRY = JSON.stringify({ 'dist-tags': { latest: '5.13.2', next: '5.14.0-rc.1' }, versions: ['0.0.0-stage', '5.13.0', '5.13.1', '5.13.2', '5.14.0-rc.1'] });

/** Stub deps recording every command; `npm install` rewrites the installed package.json like npm would. */
function stubDeps(fs: ReturnType<typeof memFs>, opts: { registry?: string; failInstall?: boolean; noRewrite?: boolean; behind?: string; head?: string; originHead?: string } = {}) {
  const calls: Array<{ kind: 'run' | 'capture'; cmd: string; args: string[]; cwd?: string }> = [];
  const lines: string[] = [];
  const deps: UpdateDeps = {
    fs,
    log: (l) => lines.push(l),
    capture: (cmd, args, o) => {
      calls.push({ kind: 'capture', cmd, args, cwd: o.cwd });
      if (cmd === 'npm' && args[0] === 'view') return opts.registry ?? REGISTRY;
      if (cmd === 'git' && args[0] === 'rev-list') return `${opts.behind ?? '0'}\n`;
      if (cmd === 'git' && args[0] === 'rev-parse') return `${opts.head ?? 'main'}\n`;
      if (cmd === 'git' && args[0] === 'symbolic-ref') {
        if (!opts.originHead) throw new Error('not a symbolic ref');
        return `origin/${opts.originHead}\n`;
      }
      return '';
    },
    run: (cmd, args, o) => {
      calls.push({ kind: 'run', cmd, args, cwd: o.cwd });
      if (opts.failInstall) throw new Error('EACCES: permission denied');
      if (cmd === 'npm' && args[0] === 'install' && !opts.noRewrite) {
        const spec = args[args.length - 1]!;
        const version = spec.slice(spec.lastIndexOf('@') + 1);
        for (const k of Object.keys(fs.files)) if (k.endsWith('/mercury-agent-jev/package.json')) fs.files[k] = pkgJson(NPM_PACKAGE, version);
      }
    },
  };
  return { deps, calls, lines };
}

describe('detectInstall', () => {
  it('a directory with .git is a git checkout, whatever its package name', () => {
    const fs = memFs({ '/home/u/mercury/.git': '', '/home/u/mercury/package.json': pkgJson('mercury-agent', '5.13.1') });
    expect(detectInstall('/home/u/mercury', fs)).toEqual({ kind: 'git', root: '/home/u/mercury', version: '5.13.1' });
  });
  it('Unix global install: <prefix>/lib/node_modules/mercury-agent-jev', () => {
    const fs = memFs({ [`${GLOBAL}/package.json`]: pkgJson(NPM_PACKAGE, '5.13.1') });
    expect(detectInstall(GLOBAL, fs)).toEqual({ kind: 'npm-global', root: GLOBAL, version: '5.13.1', prefix: '/opt/homebrew' });
  });
  it('nvm global install resolves the nvm prefix', () => {
    const r = '/Users/m/.nvm/versions/node/v22.11.0/lib/node_modules/mercury-agent-jev';
    const fs = memFs({ [`${r}/package.json`]: pkgJson(NPM_PACKAGE, '5.13.0') });
    expect(detectInstall(r, fs).prefix).toBe('/Users/m/.nvm/versions/node/v22.11.0');
  });
  it('Windows-style global install (no lib/ level, no package.json above)', () => {
    const r = '/c/Users/m/AppData/Roaming/npm/node_modules/mercury-agent-jev';
    const fs = memFs({ [`${r}/package.json`]: pkgJson(NPM_PACKAGE, '5.13.0') });
    expect(detectInstall(r, fs)).toMatchObject({ kind: 'npm-global', prefix: '/c/Users/m/AppData/Roaming/npm' });
  });
  it('project-local install: the parent of node_modules holds a package.json', () => {
    const r = '/work/app/node_modules/mercury-agent-jev';
    const fs = memFs({ [`${r}/package.json`]: pkgJson(NPM_PACKAGE, '5.13.0'), '/work/app/package.json': '{}' });
    expect(detectInstall(r, fs)).toEqual({ kind: 'npm-local', root: r, version: '5.13.0', projectDir: '/work/app' });
  });
  it('the npx cache is recognised (POSIX and Windows separators)', () => {
    for (const r of ['/Users/m/.npm/_npx/4f1c2a/node_modules/mercury-agent-jev', 'C:\\Users\\m\\AppData\\Local\\npm-cache\\_npx\\4f1c\\node_modules\\mercury-agent-jev']) {
      const fs = memFs({ [join(r, 'package.json')]: pkgJson(NPM_PACKAGE, '5.13.1') });
      expect(detectInstall(r, fs).kind).toBe('npx');
    }
  });
  it('anything else (Docker copy, foreign package, unpacked tarball outside node_modules) is unknown', () => {
    expect(detectInstall('/app', memFs({ '/app/package.json': pkgJson('mercury-agent', '5.13.1') })).kind).toBe('unknown');
    expect(detectInstall('/tmp/pkg', memFs({ '/tmp/pkg/package.json': pkgJson(NPM_PACKAGE, '5.13.1') })).kind).toBe('unknown');
    expect(detectInstall('/nowhere', memFs({})).kind).toBe('unknown');
  });
});

describe('versions', () => {
  it('isSemver accepts full versions only', () => {
    for (const v of ['5.13.2', 'v5.13.2', '5.14.0-rc.1', '1.0.0+build.7']) expect(isSemver(v)).toBe(true);
    for (const v of ['latest', 'next', '5.13', '5', 'v5.x']) expect(isSemver(v)).toBe(false);
  });
  it('compareVersions orders numerically and puts pre-releases before the release (semver §11)', () => {
    expect(compareVersions('5.13.10', '5.13.9')).toBeGreaterThan(0);
    expect(compareVersions('5.9.0', '5.13.0')).toBeLessThan(0);
    expect(compareVersions('v5.13.2', '5.13.2')).toBe(0);
    expect(compareVersions('5.14.0-rc.1', '5.14.0')).toBeLessThan(0);
    expect(compareVersions('5.14.0', '5.14.0-rc.1')).toBeGreaterThan(0);
    expect(compareVersions('5.14.0-rc.2', '5.14.0-rc.10')).toBeLessThan(0);
    expect(compareVersions('5.14.0-alpha', '5.14.0-alpha.1')).toBeLessThan(0);
    expect(compareVersions('5.14.0-1', '5.14.0-alpha')).toBeLessThan(0);
    expect(compareVersions('5.14.0-rc.1', '5.13.2')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0+a', '1.0.0+b')).toBe(0);
  });
  it('parseRegistryView accepts npm printing a single version as a bare string', () => {
    expect(parseRegistryView(JSON.stringify({ 'dist-tags': { latest: '5.13.0' }, versions: '5.13.0' }))).toEqual({ distTags: { latest: '5.13.0' }, versions: ['5.13.0'] });
    expect(parseRegistryView(REGISTRY).versions).toHaveLength(5);
  });
  it('resolveTarget: default latest, named channel, exact version; clear errors otherwise', () => {
    const reg = parseRegistryView(REGISTRY);
    expect(resolveTarget(undefined, reg)).toEqual({ target: '5.13.2', explicit: false, channel: 'latest' });
    expect(resolveTarget('next', reg)).toEqual({ target: '5.14.0-rc.1', explicit: false, channel: 'next' });
    expect(resolveTarget('v5.13.0', reg)).toEqual({ target: '5.13.0', explicit: true });
    expect(() => resolveTarget('9.9.9', reg)).toThrow(/not on the npm registry \(recent versions: 5\.13\.0, 5\.13\.1, 5\.13\.2, 5\.14\.0-rc\.1\)/);
    expect(() => resolveTarget('beta', reg)).toThrow(/no "beta" channel .*channels: latest, next/);
  });
  it('planUpdate: upgrade, current, ahead of a channel, deliberate downgrade, fresh install', () => {
    expect(planUpdate('5.13.1', '5.13.2', false)).toBe('upgrade');
    expect(planUpdate('5.13.2', '5.13.2', false)).toBe('current');
    expect(planUpdate('5.14.0-rc.1', '5.13.2', false)).toBe('ahead');
    expect(planUpdate('5.13.2', '5.13.0', true)).toBe('downgrade');
    expect(planUpdate(undefined, '5.13.2', false)).toBe('install');
  });
  it('npmInstallCommand replaces the copy in place: same prefix (global) or same project (local)', () => {
    expect(npmInstallCommand({ kind: 'npm-global', root: GLOBAL, prefix: '/opt/homebrew' }, '5.13.2')).toEqual({
      args: ['install', '-g', '--prefix', '/opt/homebrew', 'mercury-agent-jev@5.13.2'],
    });
    expect(npmInstallCommand({ kind: 'npm-local', root: '/w/node_modules/mercury-agent-jev', projectDir: '/w' }, '5.13.2')).toEqual({
      args: ['install', 'mercury-agent-jev@5.13.2'],
      cwd: '/w',
    });
    expect(() => npmInstallCommand({ kind: 'git', root: '/r' }, '5.13.2')).toThrow(/not an npm install/);
  });
});

describe('runUpdate: npm installs', () => {
  const globalFs = (v = '5.13.1') => memFs({ [`${GLOBAL}/package.json`]: pkgJson(NPM_PACKAGE, v) });

  it('upgrades a global install to latest with npm install -g --prefix <its prefix>, then confirms the new version', () => {
    const fs = globalFs();
    const { deps, calls, lines } = stubDeps(fs);
    const r = runUpdate(GLOBAL, {}, deps);
    expect(r).toEqual({ kind: 'npm-global', action: 'updated', from: '5.13.1', to: '5.13.2' });
    expect(calls.filter((c) => c.kind === 'run')).toEqual([{ kind: 'run', cmd: 'npm', args: ['install', '-g', '--prefix', '/opt/homebrew', 'mercury-agent-jev@5.13.2'], cwd: undefined }]);
    expect(lines.join('\n')).toMatch(/Updated mercury-agent-jev 5\.13\.1 -> 5\.13\.2\..*Restart a running `mercury serve`/s);
  });
  it('--check reports without installing', () => {
    const { deps, calls, lines } = stubDeps(globalFs());
    expect(runUpdate(GLOBAL, { check: true }, deps).action).toBe('check');
    expect(calls.some((c) => c.kind === 'run')).toBe(false);
    expect(lines).toContain('Update available: 5.13.1 -> 5.13.2. Run: mercury update');
  });
  it('--dry-run prints the exact npm command and runs nothing', () => {
    const { deps, calls, lines } = stubDeps(globalFs());
    expect(runUpdate(GLOBAL, { dryRun: true }, deps).action).toBe('dry-run');
    expect(calls.some((c) => c.kind === 'run')).toBe(false);
    expect(lines).toContain('$ npm install -g --prefix /opt/homebrew mercury-agent-jev@5.13.2');
  });
  it('already current: says so and runs nothing', () => {
    const { deps, calls, lines } = stubDeps(globalFs('5.13.2'));
    expect(runUpdate(GLOBAL, {}, deps).action).toBe('current');
    expect(calls.some((c) => c.kind === 'run')).toBe(false);
    expect(lines).toContain('Up to date.');
  });
  it('a pre-release user is not pulled back to latest; `mercury update next` follows the next channel', () => {
    const a = stubDeps(globalFs('5.14.0-rc.1'));
    expect(runUpdate(GLOBAL, {}, a.deps).action).toBe('ahead');
    expect(a.calls.some((c) => c.kind === 'run')).toBe(false);
    const b = stubDeps(globalFs('5.13.2'));
    expect(runUpdate(GLOBAL, { spec: 'next' }, b.deps)).toMatchObject({ action: 'updated', to: '5.14.0-rc.1' });
  });
  it('an exact version pins (and may downgrade) on purpose', () => {
    const { deps, calls } = stubDeps(globalFs('5.13.2'));
    expect(runUpdate(GLOBAL, { spec: '5.13.0' }, deps)).toMatchObject({ action: 'updated', from: '5.13.2', to: '5.13.0' });
    expect(calls.find((c) => c.kind === 'run')?.args.at(-1)).toBe('mercury-agent-jev@5.13.0');
  });
  it('a local install is updated inside its project directory', () => {
    const r = '/work/app/node_modules/mercury-agent-jev';
    const fs = memFs({ [`${r}/package.json`]: pkgJson(NPM_PACKAGE, '5.13.1'), '/work/app/package.json': '{}' });
    const { deps, calls } = stubDeps(fs);
    expect(runUpdate(r, {}, deps).action).toBe('updated');
    expect(calls.find((c) => c.kind === 'run')).toEqual({ kind: 'run', cmd: 'npm', args: ['install', 'mercury-agent-jev@5.13.2'], cwd: '/work/app' });
  });
  it('a failing npm install explains the sudo / user-prefix way out', () => {
    const { deps } = stubDeps(globalFs(), { failInstall: true });
    expect(() => runUpdate(GLOBAL, {}, deps)).toThrow(/npm install failed \(EACCES.*sudo npm install -g --prefix \/opt\/homebrew mercury-agent-jev@5\.13\.2.*npm config set prefix/);
  });
  it('npm "succeeds" but the running copy did not change: reported as a mismatch, not as updated', () => {
    const { deps, lines } = stubDeps(globalFs(), { noRewrite: true });
    expect(runUpdate(GLOBAL, {}, deps)).toMatchObject({ action: 'mismatch', to: '5.13.1' });
    expect(lines.join('\n')).toMatch(/still holds 5\.13\.1 instead of 5\.13\.2/);
  });
  it('an unreachable registry is a clear error, nothing is installed', () => {
    const { deps, calls } = stubDeps(globalFs());
    deps.capture = () => {
      throw new Error('npm error code ENOTFOUND');
    };
    expect(() => runUpdate(GLOBAL, {}, deps)).toThrow(/could not read mercury-agent-jev from the npm registry .*ENOTFOUND/);
    expect(calls.some((c) => c.kind === 'run')).toBe(false);
  });
});

describe('runUpdate: git checkouts, npx and unknown installs', () => {
  const gitFs = () => memFs({ '/srv/mercury/.git': '', '/srv/mercury/package.json': pkgJson('mercury-agent', '5.13.1') });

  it('git checkout: git pull --ff-only, npm install, npm run build in the checkout (unchanged behaviour)', () => {
    const { deps, calls, lines } = stubDeps(gitFs());
    expect(runUpdate('/srv/mercury', {}, deps)).toEqual({ kind: 'git', action: 'updated', from: '5.13.1' });
    expect(calls.filter((c) => c.kind === 'run').map((c) => [c.cmd, ...c.args, c.cwd])).toEqual([
      ['git', 'pull', '--ff-only', '/srv/mercury'],
      ['npm', 'install', '/srv/mercury'],
      ['npm', 'run', 'build', '/srv/mercury'],
    ]);
    expect(lines.at(-1)).toBe('Updated. Config migrations run automatically on next start.');
  });
  it('git checkout --check fetches and counts upstream commits; --dry-run runs nothing', () => {
    const a = stubDeps(gitFs(), { behind: '3' });
    expect(runUpdate('/srv/mercury', { check: true }, a.deps).action).toBe('check');
    expect(a.lines).toContain('3 new commit(s) upstream. Run: mercury update');
    expect(a.calls.some((c) => c.kind === 'run')).toBe(false);
    const b = stubDeps(gitFs());
    expect(runUpdate('/srv/mercury', { dryRun: true }, b.deps).action).toBe('dry-run');
    expect(b.calls.some((c) => c.kind === 'run')).toBe(false);
  });
  it('git checkout left on a release tag by an older panel update: back to the branch first', () => {
    const { deps, calls, lines } = stubDeps(gitFs(), { head: 'HEAD' });
    expect(runUpdate('/srv/mercury', {}, deps).action).toBe('updated');
    expect(calls.filter((c) => c.kind === 'run').map((c) => [c.cmd, ...c.args].join(' '))).toEqual(['git checkout main', 'git pull --ff-only', 'npm install', 'npm run build']);
    expect(lines[0]).toContain('Going back to main first');
    const check = stubDeps(gitFs(), { head: 'HEAD', originHead: 'trunk', behind: '2' });
    runUpdate('/srv/mercury', { check: true }, check.deps);
    expect(check.calls.some((c) => c.args.join(' ') === 'rev-list --count HEAD..origin/trunk')).toBe(true);
    expect(check.lines).toContain('2 new commit(s) upstream. Run: mercury update');
  });
  it('git checkout refuses a version/channel argument and says how to switch releases', () => {
    const { deps } = stubDeps(gitFs());
    expect(() => runUpdate('/srv/mercury', { spec: '5.13.0' }, deps)).toThrow(/git checkout, which follows its branch.*Settings -> Updates/);
  });
  it('npx cache: explains `npx mercury-agent-jev@latest` instead of touching the cache', () => {
    const r = '/Users/m/.npm/_npx/4f1c2a/node_modules/mercury-agent-jev';
    const { deps, calls } = stubDeps(memFs({ [`${r}/package.json`]: pkgJson(NPM_PACKAGE, '5.13.1') }));
    expect(() => runUpdate(r, {}, deps)).toThrow(/npx cache.*npx mercury-agent-jev@latest/);
    expect(calls).toEqual([]);
  });
  it('unknown install: names the three supported ways instead of the old "reinstall with install.sh" only', () => {
    const { deps } = stubDeps(memFs({ '/app/package.json': pkgJson('mercury-agent', '5.13.1') }));
    expect(() => runUpdate('/app', {}, deps)).toThrow(/neither a git checkout nor an installed mercury-agent-jev package.*npm install -g mercury-agent-jev@latest.*install\.sh.*Docker/);
  });
});

describe('CLI wiring', () => {
  it('`mercury update` passes its args through, and --check / --dry-run are boolean flags', () => {
    const bin = readFileSync(join(root, 'packages/cli/src/bin.ts'), 'utf8');
    expect(bin).toContain('return await cmd.updateCmd(m, a);');
    expect(bin).toMatch(/update \[latest\|next\|<x\.y\.z>\] \[--check\] \[--dry-run\]/);
    const args = readFileSync(join(root, 'packages/cli/src/args.ts'), 'utf8');
    expect(args).toMatch(/'check', 'dry-run'/);
    const cmds = readFileSync(join(root, 'packages/cli/src/commands.ts'), 'utf8');
    expect(cmds).toContain("import { detectInstall, platformCommand, runUpdate } from './npm-update.js';");
    // v5.14.0: both child-process hooks go through platformCommand (npm.cmd + shell on Windows).
    expect(cmds.match(/const p = platformCommand\(cmd, args\);/g)).toHaveLength(2);
    expect(cmds).toContain('shell: p.shell');
    expect(cmds).not.toContain('is not a git checkout; reinstall with install.sh');
  });
});

describe('.github/workflows/npm-publish.yml', () => {
  const text = readFileSync(join(root, '.github/workflows/npm-publish.yml'), 'utf8');
  const wf = parseYaml(text) as { on: Record<string, unknown>; permissions: Record<string, string>; jobs: { publish: { steps: Array<{ name?: string; run?: string; env?: Record<string, string>; 'working-directory'?: string; with?: Record<string, unknown> }> } } };
  const steps = wf.jobs.publish.steps;
  const step = (name: RegExp) => steps.find((s) => s.name && name.test(s.name));

  it('runs on v* tags and on manual dispatch with a tag input', () => {
    expect((wf.on.push as { tags: string[] }).tags).toEqual(['v*']);
    expect(wf.on.workflow_dispatch).toBeTruthy();
    expect(wf.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
  });
  it('refuses a tag that does not match package.json, skips versions already published, routes pre-releases to next', () => {
    const run = step(/Check tag/)!.run!;
    expect(run).toContain('"v$VERSION" != "$RELEASE_TAG"');
    expect(run).toMatch(/\*-\*\) CHANNEL=next/);
    expect(run).toContain('npm view "$PACKAGE@$VERSION" version');
    for (const s of steps.slice(3)) expect(s).toHaveProperty('if', "steps.meta.outputs.published == 'false'");
  });
  it('builds, lints, runs the release checks, stages with scripts/npm-stage.mjs and publishes from .npm-stage with provenance', () => {
    expect(step(/^Install/)!.run).toBe('npm ci');
    expect(step(/^Build/)!.run).toBe('npm run build');
    expect(step(/^Lint/)!.run).toBe('npx eslint .');
    expect(step(/Release checks/)!.run).toContain('tests/npm-update.test.ts');
    expect(step(/Stage/)!.run).toContain("import('./scripts/npm-stage.mjs')");
    const pub = step(/^Publish$/)!;
    expect(pub['working-directory']).toBe('.npm-stage');
    expect(pub.run).toBe('npm publish --access public --provenance --tag "${{ steps.meta.outputs.channel }}"');
    expect(pub.env).toEqual({ NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}' });
    expect(step(/Verify/)!.run).toContain('npm view "$PACKAGE@$VERSION" version');
  });
  it('never contains a literal token', () => {
    expect(text).not.toMatch(/npm_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}/);
  });
});

describe('platformCommand (v5.14.0: npm on Windows)', () => {
  it('leaves every command untouched off Windows', () => {
    for (const platform of ['linux', 'darwin']) {
      expect(platformCommand('npm', ['view', 'mercury-agent-jev', 'version'], platform)).toEqual({ file: 'npm', args: ['view', 'mercury-agent-jev', 'version'], shell: false });
    }
  });
  it('runs npm as npm.cmd through the shell on win32 and quotes arguments with spaces', () => {
    const p = platformCommand('npm', ['install', '-g', '--prefix', 'C:\\Users\\John Smith\\AppData\\Roaming\\npm', 'mercury-agent-jev@5.14.0'], 'win32');
    expect(p.file).toBe('npm.cmd');
    expect(p.shell).toBe(true);
    expect(p.args).toEqual(['install', '-g', '--prefix', '"C:\\Users\\John Smith\\AppData\\Roaming\\npm"', 'mercury-agent-jev@5.14.0']);
  });
  it('git stays a plain executable on win32 (git.exe needs no shell)', () => {
    expect(platformCommand('git', ['pull', '--ff-only'], 'win32')).toEqual({ file: 'git', args: ['pull', '--ff-only'], shell: false });
  });
});

describe('.github/workflows/install-smoke.yml (v5.14.0)', () => {
  const text = readFileSync(join(root, '.github/workflows/install-smoke.yml'), 'utf8');
  type Step = { name?: string; run?: string; uses?: string };
  type Job = { if: string; 'runs-on': string; strategy: { matrix: { os: string[] } }; defaults: { run: { shell: string } }; steps: Step[] };
  const wf = parseYaml(text) as { on: Record<string, unknown>; permissions: Record<string, string>; jobs: { fresh: Job; upgrade: Job; panel: Omit<Job, 'strategy'> & { strategy: { matrix: { include: { os: string; start: string; browser: string }[] } } } } };
  const runs = (j: { steps: Step[] }) => j.steps.map((s) => s.run ?? '').join('\n');

  it('runs on push to main, by hand, and after "Publish to npm" completes', () => {
    expect((wf.on.push as { branches: string[] }).branches).toEqual(['main']);
    expect(wf.on.workflow_dispatch).toBeTruthy();
    expect(wf.on.workflow_run).toEqual({ workflows: ['Publish to npm'], types: ['completed'] });
    expect(wf.permissions).toEqual({ contents: 'read' });
  });
  it('both jobs cover Linux, macOS and Windows with bash', () => {
    for (const j of [wf.jobs.fresh, wf.jobs.upgrade]) {
      expect(j.strategy.matrix.os).toEqual(['ubuntu-latest', 'macos-latest', 'windows-latest']);
      expect(j.defaults.run.shell).toBe('bash');
      expect(j.steps.find((s) => s.uses?.startsWith('actions/setup-node'))).toBeTruthy();
    }
  });
  it('fresh: packs this tree, installs it globally, checks the version, setup, update --check / --dry-run', () => {
    const r = runs(wf.jobs.fresh);
    expect(wf.jobs.fresh.if).toContain("github.event_name == 'push'");
    expect(r).toContain('node scripts/npm-stage.mjs --pack');
    expect(r).toContain('npm install -g "./${{ steps.pack.outputs.tgz }}"');
    expect(r).toContain('test "$GOT" = "mercury ${{ steps.pack.outputs.version }}"');
    expect(r).toContain('mercury setup --username');
    expect(r).toContain('mercury doctor');
    expect(r).toContain('mercury update --check');
    expect(r).toContain('(global install, prefix');
    expect(r).toContain('mercury update --dry-run');
    expect(r).toMatch(/npm install -g --prefix/);
  });
  it('upgrade: installs the old release from npm, runs a real mercury update, expects the latest version', () => {
    const r = runs(wf.jobs.upgrade);
    expect(wf.jobs.upgrade.if).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(r).toContain('npm install -g "$PACKAGE@$FROM"');
    expect(r).toContain('mercury update 2>&1 | tee update.log');
    expect(r).toContain('test "$GOT" = "mercury ${{ steps.reg.outputs.latest }}"');
    expect(r).toContain('mercury update "$FROM"');
  });
  it('panel: a real browser presses the button in Settings, on Linux and on a Mac (by hand and as a LaunchAgent)', () => {
    const j = wf.jobs.panel;
    const r = runs(j);
    expect(j.if).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(j.strategy.matrix.include.map((x) => `${x.os} ${x.start}`)).toEqual(['ubuntu-latest by-hand', 'macos-latest by-hand', 'macos-latest launchagent']);
    expect(r).toContain('npm install -g "$PACKAGE@$FROM"');
    expect(r).toContain('launchctl bootstrap');
    expect(r).toContain('node scripts/panel-update-check.mjs --url "$URL" --from "$FROM"');
    expect(r).toContain('test "$(mercury --version)" = "mercury ${{ steps.reg.outputs.latest }}"');
    expect(r).toContain('MERCURY_HOME=$RUNNER_TEMP/mercury-home');
  });
  it('never contains a literal token', () => {
    expect(text).not.toMatch(/npm_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}/);
  });
  it('job-level env never uses the runner context (GitHub rejects the whole workflow)', () => {
    for (const j of Object.values(wf.jobs) as { env?: Record<string, string> }[]) {
      for (const v of Object.values(j.env ?? {})) expect(String(v)).not.toContain('runner.');
    }
    for (const j of [wf.jobs.fresh, wf.jobs.upgrade]) expect(runs(j)).toContain('MERCURY_HOME=$T/mercury-home');
  });
});
