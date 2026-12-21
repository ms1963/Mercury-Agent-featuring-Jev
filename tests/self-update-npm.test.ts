/**
 * §2bw (v5.19.1) — Web UI self-update for npm installs.
 *
 * Before 5.19.1 the Settings "Update" button failed on every `npm install -g mercury-agent-jev`
 * install (e.g. Homebrew's prefix on a Mac) with "Could not start the update. internal error; see
 * server logs": the package shipped no scripts/self-update.sh, the server fell back to the cwd, did
 * not find the script, and the route answered 500, which the error handler masks. These tests cover:
 *   - `detectServerInstall` for the git checkout, global npm (Unix + Windows layout), local npm, npx;
 *   - `startUpdate` in npm mode: copies the script to the data dir, runs it from there (never inside
 *     the package npm is about to replace) and passes MERCURY_UPDATE_KIND=npm + the prefix/project;
 *   - clear errors for npx, Windows and a missing script;
 *   - the route answers 409 with the real message instead of a masked 500;
 *   - scripts/self-update.sh in npm mode, run for real with a stub npm that "installs" the version.
 */
import { describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  NPM_PACKAGE,
  UPDATE_SCRIPT_COPY,
  detectServerInstall,
  startUpdate,
} from '../packages/server/src/self-update.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(root, 'scripts', 'self-update.sh');

/** A fake file system: `files` maps absolute paths to contents (directories are implied). */
function fakeFs(files: Record<string, string>) {
  return { exists: (p: string) => p in files, read: (p: string) => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; } };
}
const moduleIn = (dir: string) => pathToFileURL(join(dir, 'self-update.js')).href;
const npmPkg = JSON.stringify({ name: NPM_PACKAGE, version: '5.19.0' });

describe('detectServerInstall (§2bw)', () => {
  it('git checkout: the repo three levels above packages/server/dist', () => {
    const fs = fakeFs({ '/Users/me/mercury/.git': '' });
    expect(detectServerInstall(moduleIn('/Users/me/mercury/packages/server/dist'), fs, '/tmp')).toEqual({ kind: 'git', root: '/Users/me/mercury' });
  });

  it('global npm on a Mac (Homebrew): <prefix>/lib/node_modules/mercury-agent-jev, prefix /opt/homebrew', () => {
    const pkg = '/opt/homebrew/lib/node_modules/mercury-agent-jev';
    const fs = fakeFs({ [`${pkg}/package.json`]: npmPkg });
    expect(detectServerInstall(moduleIn(`${pkg}/node_modules/@mercury/server/dist`), fs, '/Users/me')).toEqual({
      kind: 'npm-global',
      root: pkg,
      prefix: '/opt/homebrew',
    });
  });

  it('global npm without a lib/ level (Windows layout): the prefix is the dir above node_modules', () => {
    const pkg = '/npm-global/node_modules/mercury-agent-jev';
    const fs = fakeFs({ [`${pkg}/package.json`]: npmPkg });
    expect(detectServerInstall(moduleIn(`${pkg}/node_modules/@mercury/server/dist`), fs).prefix).toBe('/npm-global');
  });

  it('project-local npm: the parent of node_modules holds a package.json', () => {
    const pkg = '/Users/me/proj/node_modules/mercury-agent-jev';
    const fs = fakeFs({ [`${pkg}/package.json`]: npmPkg, '/Users/me/proj/package.json': '{}' });
    expect(detectServerInstall(moduleIn(`${pkg}/node_modules/@mercury/server/dist`), fs)).toEqual({
      kind: 'npm-local',
      root: pkg,
      projectDir: '/Users/me/proj',
    });
  });

  it('npx cache and unknown layouts', () => {
    const npx = '/Users/me/.npm/_npx/abc123/node_modules/mercury-agent-jev';
    expect(detectServerInstall(moduleIn(`${npx}/node_modules/@mercury/server/dist`), fakeFs({ [`${npx}/package.json`]: npmPkg })).kind).toBe('npx');
    expect(detectServerInstall(moduleIn('/somewhere/a/b/c'), fakeFs({}), '/cwd')).toEqual({ kind: 'unknown', root: '/cwd' });
  });

  it('the real module (this repo) is detected as a git checkout', () => {
    expect(detectServerInstall()).toMatchObject({ kind: 'git', root });
  });
});

describe('startUpdate in npm mode (§2bw)', () => {
  const dataDir = join(tmpdir(), 'mercury-su-npm-unit');
  const pkg = '/opt/homebrew/lib/node_modules/mercury-agent-jev';
  const processInfo = {
    execPath: '/opt/homebrew/bin/node',
    execArgv: [],
    argv: ['/opt/homebrew/bin/node', '/opt/homebrew/bin/mercury', 'serve'],
    pid: 4242,
    cwd: '/Users/me',
  };
  const install = { kind: 'npm-global' as const, root: pkg, prefix: '/opt/homebrew' };

  it('copies the script into the data dir, runs the copy from the data dir and passes the npm env', () => {
    const copies: Array<[string, string]> = [];
    const spawnFn = vi.fn(() => ({ unref: vi.fn() })) as unknown as typeof import('node:child_process').spawn;
    const prog = startUpdate({
      dataDir, repoDir: '/Users/me', tag: '5.19.1', mode: 'spawn', install, platform: 'darwin', processInfo, currentVersion: '5.19.0',
      writeFileFn: () => {}, existsFn: (p) => p === join(pkg, 'scripts', 'self-update.sh'), copyFileFn: (a, b) => { copies.push([a, b]); }, spawnFn,
      env: { PATH: '/usr/bin:/bin', MERCURY_UPDATE_KIND: 'bogus' } as NodeJS.ProcessEnv,
    });
    expect(prog.phase).toBe('queued');
    expect(copies).toEqual([[join(pkg, 'scripts', 'self-update.sh'), join(dataDir, UPDATE_SCRIPT_COPY)]]);
    const call = (spawnFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];
    expect(call[0]).toBe('bash');
    expect(call[1]).toEqual([join(dataDir, UPDATE_SCRIPT_COPY)]);
    const options = call[2] as { cwd: string; env: Record<string, string>; detached: boolean };
    expect(options.cwd).toBe(dataDir);
    expect(options.cwd.startsWith(pkg)).toBe(false);
    expect(options.detached).toBe(true);
    expect(options.env).toMatchObject({
      MERCURY_UPDATE_KIND: 'npm',
      MERCURY_NPM_PACKAGE: 'mercury-agent-jev',
      MERCURY_NPM_PREFIX: '/opt/homebrew',
      MERCURY_REPO_DIR: pkg,
      MERCURY_UPDATE_TAG: '5.19.1',
      MERCURY_CURRENT_VERSION: '5.19.0',
      MERCURY_SERVER_PID: '4242',
      MERCURY_NODE_BIN_DIR: '/opt/homebrew/bin',
    });
    expect(options.env.MERCURY_NPM_PROJECT).toBeUndefined();
  });

  it('a project-local install passes MERCURY_NPM_PROJECT instead of a prefix', () => {
    const spawnFn = vi.fn(() => ({ unref: vi.fn() })) as unknown as typeof import('node:child_process').spawn;
    const local = { kind: 'npm-local' as const, root: '/p/node_modules/mercury-agent-jev', projectDir: '/p' };
    startUpdate({ dataDir, repoDir: '/x', tag: '5.19.1', mode: 'spawn', install: local, platform: 'linux', processInfo, writeFileFn: () => {}, existsFn: () => true, copyFileFn: () => {}, spawnFn, env: {} as NodeJS.ProcessEnv });
    const env = ((spawnFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][2] as { env: Record<string, string> }).env;
    expect(env).toMatchObject({ MERCURY_UPDATE_KIND: 'npm', MERCURY_NPM_PROJECT: '/p' });
    expect(env.MERCURY_NPM_PREFIX).toBeUndefined();
  });

  it('a git checkout still runs the script in place with MERCURY_UPDATE_KIND=git', () => {
    const spawnFn = vi.fn(() => ({ unref: vi.fn() })) as unknown as typeof import('node:child_process').spawn;
    startUpdate({ dataDir, repoDir: '/Users/me/mercury', tag: '5.19.1', mode: 'spawn', install: { kind: 'git', root: '/Users/me/mercury' }, platform: 'darwin', processInfo, writeFileFn: () => {}, existsFn: () => true, spawnFn, env: {} as NodeJS.ProcessEnv });
    const call = (spawnFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];
    expect(call[1]).toEqual(['/Users/me/mercury/scripts/self-update.sh']);
    expect((call[2] as { cwd: string; env: Record<string, string> }).cwd).toBe('/Users/me/mercury');
    expect((call[2] as { env: Record<string, string> }).env.MERCURY_UPDATE_KIND).toBe('git');
  });

  it('npx, Windows and a missing script fail clearly without spawning', () => {
    const spawnFn = vi.fn() as unknown as typeof import('node:child_process').spawn;
    const base = { dataDir, repoDir: '/x', tag: '5.19.1', mode: 'spawn' as const, processInfo, writeFileFn: () => {}, copyFileFn: () => {}, spawnFn };
    const npx = startUpdate({ ...base, install: { kind: 'npx', root: '/n/_npx/1/node_modules/mercury-agent-jev' }, existsFn: () => true, platform: 'darwin' });
    expect(npx).toMatchObject({ phase: 'error', ok: false, done: true });
    expect(npx.message).toContain('npx mercury-agent-jev@latest');
    const win = startUpdate({ ...base, install, existsFn: () => true, platform: 'win32' });
    expect(win.message).toContain('mercury update');
    const missing = startUpdate({ ...base, install, existsFn: () => false, platform: 'darwin' });
    expect(missing.message).toContain('mercury update');
    expect(missing.message).not.toContain('internal error');
    expect(spawnFn).not.toHaveBeenCalled();
  });
});

describe('POST /api/update answers 409 with the real reason, not a masked 500 (§2bw)', () => {
  const core = readFileSync(join(root, 'packages', 'server', 'src', 'routes', 'core.ts'), 'utf8');
  it('passes the detected install and maps a start failure to 409', () => {
    const block = core.slice(core.indexOf("app.post('/api/update'"), core.indexOf("app.post('/api/update'") + 900);
    expect(block).toContain('install: updateInstall()');
    expect(block).toMatch(/progress\.phase === 'error'\) throw new HttpError\(409,/);
    expect(block).not.toMatch(/HttpError\(500/);
  });
  it('an explicit MERCURY_REPO_DIR keeps the git path', () => {
    expect(core).toMatch(/updateInstall = \(\) => \(process\.env\.MERCURY_REPO_DIR \? undefined : detectServerInstall\(\)\)/);
  });
});

// ---- scripts/self-update.sh in npm mode, with a stub npm that writes the "installed" package ----
describe('scripts/self-update.sh npm mode (§2bw)', () => {
  /** prefix/lib/node_modules/mercury-agent-jev at `from`; the stub npm rewrites its version on install. */
  function makeNpmFixture(from = '5.19.0', npmBehaviour: 'ok' | 'eacces' | 'noop' = 'ok') {
    const base = mkdtempSync(join(tmpdir(), 'mercury-su-npm-'));
    const prefix = join(base, 'prefix');
    const pkg = join(prefix, 'lib', 'node_modules', 'mercury-agent-jev');
    const dataDir = join(base, 'data');
    const stubs = join(base, 'stubs');
    mkdirSync(pkg, { recursive: true });
    mkdirSync(stubs);
    mkdirSync(dataDir);
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'mercury-agent-jev', version: from }, null, 2) + '\n');
    const body =
      npmBehaviour === 'eacces'
        ? 'echo "npm error code EACCES" >&2\nexit 243\n'
        : npmBehaviour === 'noop'
          ? 'exit 0\n'
          : // "install -g --prefix P mercury-agent-jev@V ..." -> write P/lib/node_modules/mercury-agent-jev/package.json at V
            'v=""\nfor a in "$@"; do case "$a" in mercury-agent-jev@*) v="${a#mercury-agent-jev@}" ;; esac; done\n' +
            `printf '{\\n  "name": "mercury-agent-jev",\\n  "version": "%s"\\n}\\n' "$v" > "${pkg}/package.json"\nexit 0\n`;
    writeFileSync(join(stubs, 'npm'), `#!/bin/sh\necho "$*" >> "${base}/npm.log"\n${body}`, { mode: 0o755 });
    // The copy the server would run (npm replaces the package dir, so the script never runs from it).
    const copy = join(dataDir, 'self-update.sh');
    writeFileSync(copy, readFileSync(SCRIPT, 'utf8'));
    const run = (env: Record<string, string> = {}) => {
      const r = spawnSync('/bin/bash', [copy], {
        cwd: dataDir,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          HOME: base,
          PATH: `${stubs}:${process.env.PATH ?? '/usr/bin:/bin'}`,
          MERCURY_UPDATE_KIND: 'npm',
          MERCURY_NPM_PREFIX: prefix,
          MERCURY_REPO_DIR: pkg,
          MERCURY_DATA_DIR: dataDir,
          MERCURY_UPDATE_TAG: '5.19.1',
          MERCURY_CURRENT_VERSION: from,
          MERCURY_UPDATE_EXTRA_PATH: '',
          MERCURY_UPDATE_PLATFORM: 'Test',
          ...env,
        },
      });
      const status = JSON.parse(readFileSync(join(dataDir, 'update-status.json'), 'utf8')) as Record<string, unknown>;
      return { code: r.status, status };
    };
    const read = (name: string) => (existsSync(join(base, name)) ? readFileSync(join(base, name), 'utf8') : '');
    const version = () => (JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) as { version: string }).version;
    return { base, prefix, pkg, dataDir, run, read, version, cleanup: () => rmSync(base, { recursive: true, force: true }) };
  }

  it('installs the release with npm into the same prefix (no git needed) and reports done', () => {
    const fx = makeNpmFixture();
    try {
      const { code, status } = fx.run();
      expect(code).toBe(0);
      expect(fx.read('npm.log').trim()).toBe(`install -g --prefix ${fx.prefix} mercury-agent-jev@5.19.1 --no-audit --no-fund`);
      expect(fx.version()).toBe('5.19.1');
      expect(status).toMatchObject({ phase: 'done', done: true, tag: '5.19.1', restarted: false });
      expect(status.message).toContain('updated to v5.19.1 and installed');
      expect(status.message).not.toContain('git');
    } finally {
      fx.cleanup();
    }
  });

  it('re-executes the server after the npm install (Mac started by hand, no LaunchAgent)', () => {
    const fx = makeNpmFixture();
    const sleeper = spawnSync('/bin/sh', ['-c', 'sleep 30 > /dev/null 2>&1 & echo $!'], { encoding: 'utf8' });
    const oldPid = sleeper.stdout.trim();
    try {
      const argv = join(fx.dataDir, '.update-server-argv');
      writeFileSync(argv, ['/bin/sleep', '30'].join('\n') + '\n');
      const { code, status } = fx.run({ MERCURY_SERVER_PID: oldPid, MERCURY_SERVER_ARGV_FILE: argv, MERCURY_SERVER_CWD: fx.base, MERCURY_RESTART_TIMEOUT: '3', MERCURY_RESTART_SETTLE: '1' });
      expect(code).toBe(0);
      expect(status).toMatchObject({ phase: 'done', ok: true, restarted: true });
      expect(String(status.message)).toMatch(/updated to v5\.19\.1 and restarted in the background as PID \d+/);
      const newPid = /PID (\d+)/.exec(String(status.message))![1];
      spawnSync('kill', [newPid]);
    } finally {
      spawnSync('kill', [oldPid]);
      fx.cleanup();
    }
  });

  it('EACCES: fails with the sudo command to run once, version unchanged', () => {
    const fx = makeNpmFixture('5.19.0', 'eacces');
    try {
      const { code, status } = fx.run();
      expect(code).toBe(1);
      expect(status).toMatchObject({ phase: 'error', ok: false, done: true });
      expect(status.message).toContain(`sudo npm install -g --prefix ${fx.prefix} mercury-agent-jev@5.19.1`);
      expect(fx.version()).toBe('5.19.0');
    } finally {
      fx.cleanup();
    }
  });

  it('fails when npm "succeeds" but the installed version did not change', () => {
    const fx = makeNpmFixture('5.19.0', 'noop');
    try {
      const { code, status } = fx.run();
      expect(code).toBe(1);
      expect(status.message).toContain('reports version 5.19.0, not 5.19.1');
    } finally {
      fx.cleanup();
    }
  });

  it('refuses a downgrade and never calls npm', () => {
    const fx = makeNpmFixture('5.20.0');
    try {
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.19.1' });
      expect(code).toBe(1);
      expect(status.message).toContain('refusing to downgrade');
      expect(fx.read('npm.log')).toBe('');
    } finally {
      fx.cleanup();
    }
  });

  /** Stub systemctl (logs its args, `show` prints $FAKE_SYSTEMD_PID) and a sudo that just runs it. */
  function stubSystemd(base: string) {
    const stubs = join(base, 'stubs');
    writeFileSync(join(stubs, 'systemctl'), `#!/bin/sh\necho "$*" >> "${base}/systemctl.log"\ncase " $* " in *" show "*) echo "\${FAKE_SYSTEMD_PID:-0}" ;; esac\nexit 0\n`, { mode: 0o755 });
    writeFileSync(join(stubs, 'sudo'), '#!/bin/sh\n[ "$1" = "-n" ] && shift\nexec "$@"\n', { mode: 0o755 });
  }

  it('Linux: never restarts a systemd unit that does not run this server; re-executes it instead', () => {
    const fx = makeNpmFixture();
    stubSystemd(fx.base);
    const sleeper = spawnSync('/bin/sh', ['-c', 'sleep 30 > /dev/null 2>&1 & echo $!'], { encoding: 'utf8' });
    const oldPid = sleeper.stdout.trim();
    try {
      const argv = join(fx.dataDir, '.update-server-argv');
      writeFileSync(argv, ['/bin/sleep', '30'].join('\n') + '\n');
      const { code, status } = fx.run({
        MERCURY_UPDATE_PLATFORM: 'Linux', MERCURY_SERVICE_NAME: 'mercury-su-test', FAKE_SYSTEMD_PID: '999',
        MERCURY_SERVER_PID: oldPid, MERCURY_SERVER_ARGV_FILE: argv, MERCURY_SERVER_CWD: fx.base, MERCURY_RESTART_TIMEOUT: '3', MERCURY_RESTART_SETTLE: '1',
      });
      expect(code).toBe(0);
      expect(fx.read('systemctl.log')).not.toMatch(/restart/);
      expect(String(status.message)).toMatch(/restarted in the background as PID \d+/);
      spawnSync('kill', [/PID (\d+)/.exec(String(status.message))![1]]);
    } finally {
      spawnSync('kill', [oldPid]);
      fx.cleanup();
    }
  });

  it('Linux: restarts the systemd unit when it is the one running this server', () => {
    const fx = makeNpmFixture();
    stubSystemd(fx.base);
    try {
      const { code, status } = fx.run({ MERCURY_UPDATE_PLATFORM: 'Linux', MERCURY_SERVICE_NAME: 'mercury-su-test', FAKE_SYSTEMD_PID: '4242', MERCURY_SERVER_PID: '4242' });
      expect(code).toBe(0);
      expect(fx.read('systemctl.log')).toContain('restart mercury-su-test');
      expect(status).toMatchObject({ phase: 'done', restarted: true });
      expect(String(status.message)).toContain('restarted via systemd');
    } finally {
      fx.cleanup();
    }
  });
});
