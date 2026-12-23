/**
 * §2bg — self-update. Pure, DOM-free / network-free unit tests for the self-update logic:
 *   - `fetchLatestTag` / `getVersionStatus` — the GitHub "latest release" lookup with a tags
 *     fallback (for a repo with tags but no published release), a 5-minute success cache and
 *     graceful offline handling (never throws). The network call is stubbed per-URL.
 *   - `readGithubToken` — env-var precedence and the optional secrets-file fallback.
 *   - progress-file I/O and `startUpdate` — exercised with injected file-writer / spawner so no
 *     real files are written and no real process is launched.
 * Plus source-level guards that the Settings-panel wiring, the client helper and the server routes
 * are present (the DOM-bound code imports core.js and cannot run under the plain Node test env).
 * §2bj adds: the spawn-mode restart hints, the launchd label / repo-dir / origin helpers, the pure
 * client helpers, and scripts/self-update.sh run for real against a throwaway git origin with stubbed
 * npm/launchctl (launchd kickstart, re-exec, preflight, missing tag, downgrade guard, DRYRUN).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import {
  __clearStatusCache,
  DEFAULT_LAUNCHD_LABEL,
  defaultRepoDir,
  fetchLatestTag,
  getVersionStatus,
  idleProgress,
  originWarning,
  readGithubToken,
  readOriginUrl,
  readUpdateProgress,
  resolveLaunchdLabel,
  resolveUpdateMode,
  serverArgvPath,
  startUpdate,
  updateStatusPath,
  updateTriggerPath,
  writeUpdateProgress,
  type UpdateProgress,
} from '../packages/server/src/self-update.js';
// @ts-expect-error: plain browser JavaScript without type declarations
import * as ui from '../packages/server/public/js/self-update.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

afterEach(() => __clearStatusCache());

/**
 * Build a fetch stub that routes by URL: `releases/latest` returns `release`, `tags` returns `tags`.
 * Each entry is `{ ok, status, body }`; a null entry means "not configured" (treated as a throw).
 */
function stubFetch(opts: {
  release?: { ok?: boolean; status?: number; tagName?: unknown } | null;
  tags?: { ok?: boolean; status?: number; names?: unknown } | null;
}) {
  return vi.fn(async (url: string) => {
    const pick = url.includes('/releases/latest') ? opts.release : url.includes('/tags') ? opts.tags : null;
    if (!pick) throw new Error(`unexpected url ${url}`);
    const ok = pick.ok ?? true;
    const status = pick.status ?? (ok ? 200 : 500);
    const json = async () =>
      url.includes('/releases/latest')
        ? { tag_name: (pick as { tagName?: unknown }).tagName }
        : (pick as { names?: unknown }).names;
    return { ok, status, json };
  }) as unknown as typeof fetch;
}

describe('resolveUpdateMode (§2bg)', () => {
  it('is pathunit only when explicitly requested', () => {
    expect(resolveUpdateMode({ MERCURY_SELF_UPDATE_MODE: 'pathunit' } as NodeJS.ProcessEnv)).toBe('pathunit');
    expect(resolveUpdateMode({ MERCURY_SELF_UPDATE_MODE: ' pathunit ' } as NodeJS.ProcessEnv)).toBe('pathunit');
  });
  it('defaults to spawn otherwise', () => {
    expect(resolveUpdateMode({} as NodeJS.ProcessEnv)).toBe('spawn');
    expect(resolveUpdateMode({ MERCURY_SELF_UPDATE_MODE: 'spawn' } as NodeJS.ProcessEnv)).toBe('spawn');
    expect(resolveUpdateMode({ MERCURY_SELF_UPDATE_MODE: 'other' } as NodeJS.ProcessEnv)).toBe('spawn');
  });
});

describe('fetchLatestTag (§2bg)', () => {
  const repo = 'ms1963/Mercury-Agent-featuring-Jev';

  it('uses releases/latest when a published release exists (strips leading v)', async () => {
    const fetchFn = stubFetch({ release: { tagName: 'v5.9.0' } });
    expect(await fetchLatestTag({ fetchFn, repo })).toEqual({ tag: '5.9.0' });
  });

  it('falls back to the tags list (highest semver) when there is no published release (404)', async () => {
    const fetchFn = stubFetch({
      release: { ok: false, status: 404 },
      tags: { names: [{ name: 'v5.8.0' }, { name: 'v5.9.0' }, { name: 'v5.7.1' }] },
    });
    expect(await fetchLatestTag({ fetchFn, repo })).toEqual({ tag: '5.9.0' });
  });

  it('returns an error (no throw) on a non-404 release status', async () => {
    const fetchFn = stubFetch({ release: { ok: false, status: 403 } });
    const r = await fetchLatestTag({ fetchFn, repo });
    expect(r.tag).toBeNull();
    expect(r.error).toContain('403');
  });

  it('returns an error when neither releases nor tags yield anything', async () => {
    const fetchFn = stubFetch({ release: { ok: false, status: 404 }, tags: { names: [] } });
    const r = await fetchLatestTag({ fetchFn, repo });
    expect(r.tag).toBeNull();
    expect(r.error).toMatch(/no releases or tags/);
  });

  it('never throws when fetch rejects', async () => {
    const fetchFn = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const r = await fetchLatestTag({ fetchFn, repo });
    expect(r.tag).toBeNull();
    expect(r.error).toBe('api.github.com could not be reached (offline)');
  });
});

describe('getVersionStatus (§2bg)', () => {
  const repo = 'ms1963/Mercury-Agent-featuring-Jev';

  it('reports an available update for a newer release', async () => {
    const r = await getVersionStatus('5.8.0', { fetchFn: stubFetch({ release: { tagName: 'v5.9.0' } }), repo });
    expect(r).toMatchObject({ current: '5.8.0', latest: '5.9.0', updateAvailable: true });
    expect(r.error).toBeUndefined();
  });

  it('reports up-to-date when running the latest', async () => {
    const r = await getVersionStatus('5.9.0', { fetchFn: stubFetch({ release: { tagName: 'v5.9.0' } }), repo });
    expect(r).toMatchObject({ latest: '5.9.0', updateAvailable: false });
  });

  it('reports up-to-date when running AHEAD of the latest release', async () => {
    const r = await getVersionStatus('5.10.0', { fetchFn: stubFetch({ release: { tagName: 'v5.9.0' } }), repo });
    expect(r.updateAvailable).toBe(false);
  });

  it('never throws on failure — latest null, updateAvailable false, error set', async () => {
    const fetchFn = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
    const r = await getVersionStatus('5.8.0', { fetchFn, repo });
    expect(r).toMatchObject({ current: '5.8.0', latest: null, updateAvailable: false });
    expect(r.error).toBe('api.github.com could not be reached (down)');
  });

  it('caches a successful lookup for 5 min, then refetches after TTL', async () => {
    const fetchFn = stubFetch({ release: { tagName: 'v5.9.0' } });
    let clock = 1_000_000;
    const now = () => clock;
    await getVersionStatus('5.8.0', { fetchFn, repo, now });
    clock += 4 * 60 * 1000;
    await getVersionStatus('5.8.0', { fetchFn, repo, now });
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);
    clock += 2 * 60 * 1000;
    await getVersionStatus('5.8.0', { fetchFn, repo, now });
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(2);
  });

  it('recomputes updateAvailable against the live current even when served from cache', async () => {
    const fetchFn = stubFetch({ release: { tagName: 'v5.9.0' } });
    const now = () => 5_000_000;
    const first = await getVersionStatus('5.8.0', { fetchFn, repo, now });
    expect(first.updateAvailable).toBe(true);
    const second = await getVersionStatus('5.9.0', { fetchFn, repo, now }); // cached latest, newer current
    expect(second.updateAvailable).toBe(false);
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);
  });

  it('does not cache a failure', async () => {
    const fetchFn = vi.fn(async () => { throw new Error('x'); }) as unknown as typeof fetch;
    const now = () => 7_000_000;
    await getVersionStatus('5.8.0', { fetchFn, repo, now });
    await getVersionStatus('5.8.0', { fetchFn, repo, now });
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(2);
  });
});

describe('readGithubToken (§2bg)', () => {
  it('prefers explicit env vars (MERCURY_GITHUB_TOKEN > GITHUB_TOKEN > GH_TOKEN)', () => {
    const read = () => { throw new Error('should not read file'); };
    expect(readGithubToken({ MERCURY_GITHUB_TOKEN: 'a', GITHUB_TOKEN: 'b', GH_TOKEN: 'c' } as NodeJS.ProcessEnv, read)).toBe('a');
    expect(readGithubToken({ GITHUB_TOKEN: 'b', GH_TOKEN: 'c' } as NodeJS.ProcessEnv, read)).toBe('b');
    expect(readGithubToken({ GH_TOKEN: 'c' } as NodeJS.ProcessEnv, read)).toBe('c');
  });

  it('falls back to the secrets file (githubpat shape)', () => {
    const read = () => JSON.stringify({ githubpat: { secrets: { github_token: { value: 'from-file' } } } });
    expect(readGithubToken({ MERCURY_GH_TOKEN_FILE: '/x' } as NodeJS.ProcessEnv, read)).toBe('from-file');
  });

  it('returns undefined when the file is absent / unreadable / malformed', () => {
    const boom = () => { throw new Error('ENOENT'); };
    expect(readGithubToken({ MERCURY_GH_TOKEN_FILE: '/x' } as NodeJS.ProcessEnv, boom)).toBeUndefined();
    const bad = () => 'not json';
    expect(readGithubToken({ MERCURY_GH_TOKEN_FILE: '/x' } as NodeJS.ProcessEnv, bad)).toBeUndefined();
    const empty = () => JSON.stringify({});
    expect(readGithubToken({ MERCURY_GH_TOKEN_FILE: '/x' } as NodeJS.ProcessEnv, empty)).toBeUndefined();
  });
});

describe('progress-file I/O (§2bg)', () => {
  const dataDir = '/tmp/mercury-test-datadir';

  it('path helpers compose under the data dir', () => {
    expect(updateStatusPath(dataDir)).toBe(join(dataDir, 'update-status.json'));
    expect(updateTriggerPath(dataDir)).toBe(join(dataDir, '.update-trigger'));
  });

  it('round-trips a progress record through injected writer/reader', () => {
    const files = new Map<string, string>();
    const write = (p: string, d: string) => { files.set(p, d); };
    const read = (p: string) => { const v = files.get(p); if (v == null) throw new Error('ENOENT'); return v; };
    const prog: UpdateProgress = { phase: 'building', tag: '5.9.0', startedAt: 1, updatedAt: 2, ok: true, done: false, message: 'go' };
    writeUpdateProgress(dataDir, prog, write);
    expect(readUpdateProgress(dataDir, read)).toEqual(prog);
  });

  it('returns an idle record when the file is absent/unreadable', () => {
    const read = () => { throw new Error('ENOENT'); };
    expect(readUpdateProgress(dataDir, read)).toEqual(idleProgress());
  });
});

describe('startUpdate (§2bg)', () => {
  const dataDir = '/tmp/mercury-test-datadir';
  const repoDir = '/tmp/mercury-test-repo';

  it('spawn mode: launches the update script detached and writes queued progress', () => {
    const files = new Map<string, string>();
    const write = (p: string, d: string) => { files.set(p, d); };
    const unref = vi.fn();
    const spawnFn = vi.fn(() => ({ unref })) as unknown as typeof import('node:child_process').spawn;
    const prog = startUpdate({ dataDir, repoDir, tag: '5.9.0', mode: 'spawn', writeFileFn: write, spawnFn, existsFn: () => true, now: () => 100 });
    expect(prog).toMatchObject({ phase: 'queued', tag: '5.9.0', done: false });
    expect(spawnFn).toHaveBeenCalledOnce();
    const [cmd, args, options] = (spawnFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];
    expect(cmd).toBe('bash');
    expect((args as string[])[0]).toBe(join(repoDir, 'scripts', 'self-update.sh'));
    expect(options).toMatchObject({ detached: true });
    expect((options as { env: Record<string, string> }).env.MERCURY_UPDATE_TAG).toBe('5.9.0');
    expect(unref).toHaveBeenCalledOnce();
    // queued progress persisted; no trigger file in spawn mode
    expect(files.has(updateStatusPath(dataDir))).toBe(true);
    expect(files.has(updateTriggerPath(dataDir))).toBe(false);
  });

  it('pathunit mode: writes the trigger file and does NOT spawn', () => {
    const files = new Map<string, string>();
    const write = (p: string, d: string) => { files.set(p, d); };
    const spawnFn = vi.fn() as unknown as typeof import('node:child_process').spawn;
    const prog = startUpdate({ dataDir, repoDir, tag: '5.9.0', mode: 'pathunit', writeFileFn: write, spawnFn, now: () => 200 });
    expect(prog.phase).toBe('queued');
    expect(spawnFn).not.toHaveBeenCalled();
    expect(files.has(updateTriggerPath(dataDir))).toBe(true);
    expect(JSON.parse(files.get(updateTriggerPath(dataDir))!)).toMatchObject({ tag: '5.9.0' });
  });

  it('captures a spawn failure into an error progress record (never throws)', () => {
    const files = new Map<string, string>();
    const write = (p: string, d: string) => { files.set(p, d); };
    const spawnFn = (() => { throw new Error('spawn EACCES'); }) as unknown as typeof import('node:child_process').spawn;
    const prog = startUpdate({ dataDir, repoDir, tag: '5.9.0', mode: 'spawn', writeFileFn: write, spawnFn, existsFn: () => true });
    expect(prog.phase).toBe('error');
    expect(prog.done).toBe(true);
    expect(prog.ok).toBe(false);
    expect(prog.message).toContain('EACCES');
  });
});

describe('source guards: self-update.js client helper (§2bg)', () => {
  const mod = readFileSync(join(root, 'packages', 'server', 'public', 'js', 'self-update.js'), 'utf8');
  it('calls the three self-update routes', () => {
    expect(mod).toContain("'/api/update/status'");
    expect(mod).toContain("'/api/update/progress'");
    expect(mod).toContain("'/api/update'");
  });
  it('exports the pure helpers used by the panel', () => {
    for (const fn of ['fetchVersionStatus', 'fetchUpdateProgress', 'triggerUpdate', 'isUpdateAvailable', 'formatVersionLine', 'updateButtonLabel', 'formatProgressMessage']) {
      expect(mod).toMatch(new RegExp(`export\\s+(?:async\\s+)?function\\s+${fn}\\b`));
    }
  });
});

describe('source guards: panels-settings.js wiring (§2bg)', () => {
  const src = readFileSync(join(root, 'packages', 'server', 'public', 'js', 'panels-settings.js'), 'utf8');
  it('imports the self-update helpers', () => {
    expect(src).toMatch(/import\s*\{[^}]*fetchVersionStatus[^}]*\}\s*from\s*'\.\/self-update\.js(?:\?v=[\w.]+)?'/);
  });
  it('is admin-gated and renders the update button + progress polling', () => {
    expect(src).toContain('isAdmin()');
    expect(src).toContain('triggerUpdate(api)');
    expect(src).toContain('fetchUpdateProgress(api)');
    expect(src).toContain('update.button');
  });
});

describe('source guards: core.ts routes (§2bg)', () => {
  const core = readFileSync(join(root, 'packages', 'server', 'src', 'routes', 'core.ts'), 'utf8');
  it("GET '/api/update/status' is authenticated (any user)", () => {
    const idx = core.indexOf("'/api/update/status'");
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(core.slice(idx, idx + 140)).toMatch(/auth\(req\)/);
  });
  it("GET '/api/update/progress' is admin-gated (config.manage)", () => {
    const idx = core.indexOf("'/api/update/progress'");
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(core.slice(idx, idx + 160)).toMatch(/auth\(req,\s*'config\.manage'\)/);
  });
  it("POST '/api/update' is admin-gated (config.manage) and starts the update", () => {
    const idx = core.indexOf("app.post('/api/update'");
    expect(idx).toBeGreaterThanOrEqual(0);
    const block = core.slice(idx, idx + 700);
    expect(block).toMatch(/auth\(req,\s*'config\.manage'\)/);
    expect(block).toContain('startUpdate(');
  });
});

// ---------------------------------------------------------------------------------------------------
// §2bj — macOS restart, preflight and no-silent-downgrade hardening.
// ---------------------------------------------------------------------------------------------------

describe('startUpdate spawn mode: restart hints for the script (§2bj)', () => {
  const dataDir = '/tmp/mercury-test-datadir';
  const repoDir = '/tmp/mercury-test-repo';
  const processInfo = {
    execPath: '/opt/homebrew/bin/node',
    execArgv: ['--max-old-space-size=4096'],
    argv: ['/opt/homebrew/bin/node', '/Users/me/mercury/packages/cli/dist/bin.js', 'serve', '--port', '3000'],
    pid: 4242,
    cwd: '/Users/me',
  };

  it('passes node bin dir, server PID/cwd, launchd label, argv file and current version', () => {
    const files = new Map<string, string>();
    const write = (p: string, d: string) => { files.set(p, d); };
    const spawnFn = vi.fn(() => ({ unref: vi.fn() })) as unknown as typeof import('node:child_process').spawn;
    startUpdate({
      dataDir, repoDir, tag: '5.11.1', mode: 'spawn', writeFileFn: write, spawnFn, existsFn: () => true,
      env: { PATH: '/usr/bin:/bin', XPC_SERVICE_NAME: '0' } as NodeJS.ProcessEnv, processInfo, currentVersion: '5.11.0',
    });
    const options = (spawnFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][2] as { env: Record<string, string> };
    expect(options.env).toMatchObject({
      MERCURY_UPDATE_TAG: '5.11.1',
      MERCURY_NODE_BIN_DIR: '/opt/homebrew/bin',
      MERCURY_SERVER_PID: '4242',
      MERCURY_SERVER_CWD: '/Users/me',
      MERCURY_LAUNCHD_LABEL: 'com.mercury.agent',
      MERCURY_SERVER_ARGV_FILE: serverArgvPath(dataDir),
      MERCURY_CURRENT_VERSION: '5.11.0',
      PATH: '/usr/bin:/bin',
    });
    // One argv entry per line: node, its flags, then the script + args (argv[0] dropped).
    expect(files.get(serverArgvPath(dataDir))).toBe(
      ['/opt/homebrew/bin/node', '--max-old-space-size=4096', '/Users/me/mercury/packages/cli/dist/bin.js', 'serve', '--port', '3000'].join('\n') + '\n',
    );
  });

  it('fails clearly (no spawn) when the script is not in the checkout', () => {
    const files = new Map<string, string>();
    const spawnFn = vi.fn() as unknown as typeof import('node:child_process').spawn;
    const prog = startUpdate({ dataDir, repoDir, tag: '5.11.1', mode: 'spawn', writeFileFn: (p, d) => { files.set(p, d); }, spawnFn, existsFn: () => false, processInfo });
    expect(spawnFn).not.toHaveBeenCalled();
    expect(prog).toMatchObject({ phase: 'error', done: true, ok: false });
    expect(prog.message).toContain('self-update script not found');
    expect(prog.message).toContain('MERCURY_REPO_DIR');
  });

  it('turns an early script exit into an error instead of leaving the UI on "queued"', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-su-exit-'));
    try {
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = () => {};
      const spawnFn = (() => child) as unknown as typeof import('node:child_process').spawn;
      startUpdate({ dataDir: dir, repoDir, tag: '5.11.1', mode: 'spawn', spawnFn, existsFn: () => true, processInfo, now: () => 777 });
      expect(readUpdateProgress(dir).phase).toBe('queued');
      child.emit('exit', 127);
      const p = readUpdateProgress(dir);
      expect(p).toMatchObject({ phase: 'error', done: true, ok: false });
      expect(p.message).toContain('exited with code 127');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('pathunit mode is unchanged: trigger file only, no restart env, no argv file', () => {
    const files = new Map<string, string>();
    const spawnFn = vi.fn() as unknown as typeof import('node:child_process').spawn;
    startUpdate({ dataDir, repoDir, tag: '5.11.1', mode: 'pathunit', writeFileFn: (p, d) => { files.set(p, d); }, spawnFn, processInfo });
    expect(spawnFn).not.toHaveBeenCalled();
    expect(files.has(serverArgvPath(dataDir))).toBe(false);
    expect(JSON.parse(files.get(updateTriggerPath(dataDir))!)).toMatchObject({ tag: '5.11.1' });
  });
});

describe('resolveLaunchdLabel / defaultRepoDir / origin check (§2bj)', () => {
  it('uses MERCURY_LAUNCHD_LABEL, else a real XPC_SERVICE_NAME, else com.mercury.agent', () => {
    expect(resolveLaunchdLabel({ MERCURY_LAUNCHD_LABEL: 'org.example.mercury' } as NodeJS.ProcessEnv)).toBe('org.example.mercury');
    expect(resolveLaunchdLabel({ XPC_SERVICE_NAME: 'com.mercury.agent' } as NodeJS.ProcessEnv)).toBe('com.mercury.agent');
    expect(resolveLaunchdLabel({ XPC_SERVICE_NAME: 'my.custom.label' } as NodeJS.ProcessEnv)).toBe('my.custom.label');
    // Terminal-started processes inherit "0" or an app id — not kickstartable launchd jobs.
    expect(resolveLaunchdLabel({ XPC_SERVICE_NAME: '0' } as NodeJS.ProcessEnv)).toBe(DEFAULT_LAUNCHD_LABEL);
    expect(resolveLaunchdLabel({ XPC_SERVICE_NAME: 'application.com.apple.Terminal.1234.5678' } as NodeJS.ProcessEnv)).toBe(DEFAULT_LAUNCHD_LABEL);
    expect(resolveLaunchdLabel({ XPC_SERVICE_NAME: 'bad label; rm -rf' } as NodeJS.ProcessEnv)).toBe(DEFAULT_LAUNCHD_LABEL);
    expect(resolveLaunchdLabel({} as NodeJS.ProcessEnv)).toBe(DEFAULT_LAUNCHD_LABEL);
  });

  it('defaultRepoDir resolves the checkout from the built module location, not the cwd', () => {
    const moduleUrl = pathToFileURL(join(root, 'packages', 'server', 'dist', 'self-update.js')).href;
    expect(defaultRepoDir(moduleUrl, '/somewhere/else')).toBe(root);
    expect(defaultRepoDir(moduleUrl, '/somewhere/else', () => false)).toBe('/somewhere/else');
  });

  it('readOriginUrl reads .git/config and strips embedded credentials', () => {
    const cfg = '[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://x/y.git\n[remote "origin"]\n\turl = https://user:secret@github.com/ms1963/mercury_agent.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n';
    expect(readOriginUrl('/r', () => cfg)).toBe('https://github.com/ms1963/mercury_agent.git');
    expect(readOriginUrl('/r', () => { throw new Error('ENOENT'); })).toBeUndefined();
  });

  it('originWarning accepts the release repo and its redirect alias, warns otherwise', () => {
    expect(originWarning('https://github.com/ms1963/Mercury-Agent-featuring-Jev.git')).toBeUndefined();
    expect(originWarning('git@github.com:ms1963/Mercury-Agent-featuring-Jev.git')).toBeUndefined();
    expect(originWarning('https://github.com/ms1963/mercury_agent.git')).toBeUndefined();
    expect(originWarning(undefined)).toBeUndefined();
    expect(originWarning('https://github.com/someone/fork.git')).toContain('Mercury-Agent-featuring-Jev');
  });

  it('readUpdateProgress passes the restarted flag through', () => {
    const read = () => JSON.stringify({ phase: 'done', tag: '5.11.1', startedAt: 1, updatedAt: 2, ok: true, done: true, message: 'm', restarted: false });
    expect(readUpdateProgress('/d', read).restarted).toBe(false);
    const legacy = () => JSON.stringify({ phase: 'done', tag: '5.11.1', ok: true, done: true });
    expect('restarted' in readUpdateProgress('/d', legacy)).toBe(false);
  });
});

describe('self-update.js client helpers (§2bj)', () => {
  const t = (_k: string, fallback: string) => fallback;

  it('fetchUpdateProgress reports an unreachable server as NOT done (polling continues)', async () => {
    const p = await ui.fetchUpdateProgress(async () => { throw new TypeError('Failed to fetch'); });
    expect(p).toMatchObject({ phase: 'unreachable', done: false });
  });

  it('classifies finished updates: success only after a real restart', () => {
    expect(ui.progressSeverity({ phase: 'done', ok: true, done: true, restarted: true })).toBe('success');
    expect(ui.progressSeverity({ phase: 'done', ok: true, done: true, restarted: false })).toBe('warning');
    expect(ui.progressSeverity({ phase: 'done', ok: false, done: true, restarted: false })).toBe('warning');
    expect(ui.progressSeverity({ phase: 'error', ok: false, done: true })).toBe('error');
    expect(ui.progressSeverity({ phase: 'building', ok: true, done: false })).toBe('info');
    expect(ui.needsManualRestart({ phase: 'done', done: true, restarted: false })).toBe(true);
    expect(ui.needsManualRestart({ phase: 'done', done: true, restarted: true })).toBe(false);
  });

  it('formats "built but not restarted" with the restart-needed lead and the exact step', () => {
    const msg = ui.formatProgressMessage({ phase: 'done', ok: true, done: true, restarted: false, message: 'updated to v5.11.1 and built, but ... Restart it: ...' }, t);
    expect(msg).toMatch(/^The new version is installed but not running yet/);
    expect(msg).toContain('Restart it:');
    expect(ui.formatProgressMessage({ phase: 'error', message: 'npm not found on PATH' }, t)).toBe('Update failed. npm not found on PATH');
  });

  it('waitForVersionChange tolerates downtime and resolves when the version changes', async () => {
    let clock = 0;
    const answers: Array<unknown> = [new Error('down'), { version: '5.11.0' }, new Error('down'), { version: '5.11.1' }];
    const fetchHealth = async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; };
    const r = await ui.waitForVersionChange(fetchHealth, '5.11.0', { timeoutMs: 60000, intervalMs: 1000, sleep: async (ms: number) => { clock += ms; }, now: () => clock });
    expect(r).toEqual({ changed: true, version: '5.11.1' });
  });

  it('waitForVersionChange gives up after the timeout with the last version seen', async () => {
    let clock = 0;
    const r = await ui.waitForVersionChange(async () => ({ version: '5.11.0' }), '5.11.0', { timeoutMs: 5000, intervalMs: 1000, sleep: async (ms: number) => { clock += ms; }, now: () => clock });
    expect(r).toEqual({ changed: false, version: '5.11.0' });
  });
});

// ---- scripts/self-update.sh against a real throwaway git origin (Linux stubs; systemd never hit) ----
const SCRIPT = join(root, 'scripts', 'self-update.sh');
const hasGit = spawnSync('git', ['--version']).status === 0;

/** Throwaway fixture: bare origin with tags v5.11.0/v5.11.1, a clone checked out at `at`, a data dir, stubs. */
function makeFixture(at = 'v5.11.0') {
  const base = mkdtempSync(join(tmpdir(), 'mercury-su-'));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }).trim();
  const origin = join(base, 'Mercury-Agent-featuring-Jev.git');
  const work = join(base, 'work');
  const repo = join(base, 'checkout');
  const dataDir = join(base, 'data');
  const stubs = join(base, 'stubs');
  mkdirSync(work);
  mkdirSync(stubs);
  git(base, 'init', '-q', '--bare', origin);
  git(work, 'init', '-q', '-b', 'main');
  for (const v of ['5.11.0', '5.11.1']) {
    writeFileSync(join(work, 'package.json'), JSON.stringify({ name: 'mercury-agent', version: v }, null, 2) + '\n');
    git(work, 'add', 'package.json');
    git(work, 'commit', '-q', '-m', `v${v}`);
    git(work, 'tag', '-a', `v${v}`, '-m', `v${v}`);
  }
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-q', 'origin', 'main', '--tags');
  git(base, 'clone', '-q', origin, repo);
  git(repo, 'checkout', '-q', at);
  // npm stub: records its arguments. launchctl stub: `print` reports $FAKE_LAUNCHD_PID, kickstart is recorded.
  writeFileSync(join(stubs, 'npm'), `#!/bin/sh\necho "$*" >> "${base}/npm.log"\nexit 0\n`, { mode: 0o755 });
  writeFileSync(join(stubs, 'launchctl'),
    `#!/bin/sh\ncase "$1" in\n  print) printf '%s = {\\n\\tstate = running\\n\\tpid = %s\\n}\\n' "$2" "$FAKE_LAUNCHD_PID" ;;\n  kickstart) echo "$*" >> "${base}/launchctl.log" ;;\nesac\nexit 0\n`,
    { mode: 0o755 });
  const head = () => git(repo, 'rev-parse', 'HEAD');
  const tagCommit = (tag: string) => git(repo, 'rev-parse', `${tag}^{commit}`);
  const run = (env: Record<string, string>) => {
    const r = spawnSync('/bin/bash', [SCRIPT], {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        HOME: base,
        PATH: `${stubs}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        MERCURY_REPO_DIR: repo,
        MERCURY_DATA_DIR: dataDir,
        MERCURY_UPDATE_EXTRA_PATH: '',
        MERCURY_RESTART_TIMEOUT: '3',
        MERCURY_RESTART_SETTLE: '1',
        MERCURY_UPDATE_PLATFORM: 'Test',
        ...env,
      },
    });
    const status = JSON.parse(readFileSync(join(dataDir, 'update-status.json'), 'utf8')) as Record<string, unknown>;
    return { code: r.status, status };
  };
  const read = (name: string) => (existsSync(join(base, name)) ? readFileSync(join(base, name), 'utf8') : '');
  return { base, origin, repo, dataDir, stubs, head, tagCommit, run, read, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** A PATH directory with only the tools named (symlinked), e.g. to simulate launchd's missing npm. */
function toolDir(dir: string, tools: string[]): string {
  mkdirSync(dir, { recursive: true });
  for (const tool of tools) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
    if (found) symlinkSync(found, join(dir, tool));
  }
  return dir;
}

describe.skipIf(!hasGit)('scripts/self-update.sh (§2bj)', () => {
  it('passes bash -n', () => {
    expect(spawnSync('/bin/bash', ['-n', SCRIPT]).status).toBe(0);
  });

  it('macOS: restarts via launchctl kickstart -k when the LaunchAgent runs this server', () => {
    const fx = makeFixture();
    try {
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1', MERCURY_UPDATE_PLATFORM: 'Darwin', MERCURY_SERVER_PID: '4242', FAKE_LAUNCHD_PID: '4242' });
      expect(code).toBe(0);
      expect(status).toMatchObject({ phase: 'done', ok: true, done: true, restarted: true, tag: '5.11.1' });
      expect(status.message).toContain('via launchd (com.mercury.agent)');
      expect(fx.read('launchctl.log').trim()).toBe(`kickstart -k gui/${process.getuid!()}/com.mercury.agent`);
      expect(fx.head()).toBe(fx.tagCommit('v5.11.1'));
      expect(fx.read('npm.log')).toContain('install');
      expect(fx.read('npm.log')).toContain('run build');
    } finally {
      fx.cleanup();
    }
  });

  it('macOS: a LaunchAgent running a DIFFERENT pid is not kickstarted (falls through, reports not restarted)', () => {
    const fx = makeFixture();
    try {
      mkdirSync(join(fx.base, 'Library', 'LaunchAgents'), { recursive: true });
      writeFileSync(join(fx.base, 'Library', 'LaunchAgents', 'com.mercury.agent.plist'), '<plist/>');
      const { status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1', MERCURY_UPDATE_PLATFORM: 'Darwin', MERCURY_SERVER_PID: '4242', FAKE_LAUNCHD_PID: '999' });
      expect(fx.read('launchctl.log')).toBe('');
      expect(status).toMatchObject({ phase: 'done', done: true, restarted: false });
      expect(status.message).toContain('Restart it:');
      expect(status.message).toContain(`launchctl kickstart -k gui/${process.getuid!()}/com.mercury.agent`);
    } finally {
      fx.cleanup();
    }
  });

  it('re-exec: stops the old server PID and relaunches the same command line', async () => {
    const fx = makeFixture();
    const marker = join(fx.base, 'marker');
    const cmd = `echo $$ >> ${marker}; exec sleep 300`;
    const old = spawn('/bin/sh', ['-c', cmd], { detached: true, stdio: 'ignore' });
    const oldExit = new Promise<string | null>((r) => old.once('exit', (_code, signal) => r(signal)));
    let newPid = 0;
    try {
      for (let i = 0; i < 50 && !existsSync(marker); i++) await new Promise((r) => setTimeout(r, 50));
      const argvFile = join(fx.base, 'argv');
      writeFileSync(argvFile, ['/bin/sh', '-c', cmd].join('\n') + '\n');
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1', MERCURY_SERVER_PID: String(old.pid), MERCURY_SERVER_CWD: fx.base, MERCURY_SERVER_ARGV_FILE: argvFile });
      expect(code).toBe(0);
      expect(status).toMatchObject({ phase: 'done', ok: true, restarted: true });
      const pids = readFileSync(marker, 'utf8').trim().split('\n').map(Number);
      expect(pids).toHaveLength(2);
      expect(pids[0]).toBe(old.pid);
      newPid = pids[1];
      expect(newPid).not.toBe(old.pid);
      expect(await oldExit).toBe('SIGTERM'); // old server was stopped gracefully (reaped once the loop runs)
      expect(() => process.kill(newPid, 0)).not.toThrow(); // relaunched one is running
      expect(status.message).toContain(`PID ${newPid}`);
      expect(fx.head()).toBe(fx.tagCommit('v5.11.1'));
    } finally {
      for (const pid of [old.pid, newPid]) { try { if (pid) process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
      fx.cleanup();
    }
  });

  it('no restart possible: done but restarted:false with the exact manual step', () => {
    const fx = makeFixture();
    try {
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1' });
      expect(code).toBe(0);
      expect(status).toMatchObject({ phase: 'done', ok: true, done: true, restarted: false });
      expect(status.message).toContain('could not be restarted automatically');
      expect(status.message).toContain("Restart it: stop the running Mercury (Ctrl+C in the Terminal running 'mercury serve')");
    } finally {
      fx.cleanup();
    }
  });

  it('preflight: npm missing (launchd PATH) fails before any fetch/checkout and changes nothing', () => {
    const fx = makeFixture();
    try {
      const before = fx.head();
      const path = toolDir(join(fx.base, 'nonpm'), ['git', 'node', 'date', 'sed', 'tr', 'head', 'mkdir', 'ps', 'sleep', 'id', 'uname']);
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1', PATH: path });
      expect(code).toBe(1);
      expect(status).toMatchObject({ phase: 'error', ok: false, done: true });
      expect(status.message).toContain('npm not found on PATH');
      expect(status.message).toContain('Nothing was changed');
      expect(fx.head()).toBe(before);
      expect(fx.read('npm.log')).toBe('');
    } finally {
      fx.cleanup();
    }
  });

  it('a requested tag missing from origin fails (no fallback, no downgrade) and names the release repo', () => {
    const fx = makeFixture('v5.11.1');
    try {
      const before = fx.head();
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.12.0' });
      expect(code).toBe(1);
      expect(status).toMatchObject({ phase: 'error', ok: false, done: true });
      expect(status.message).toContain('release tag v5.12.0 was not found');
      expect(status.message).toContain(fx.origin);
      expect(status.message).toContain('https://github.com/ms1963/Mercury-Agent-featuring-Jev');
      expect(fx.head()).toBe(before);
      expect(fx.read('npm.log')).toBe('');
    } finally {
      fx.cleanup();
    }
  });

  it('refuses to downgrade below the installed version', () => {
    const fx = makeFixture('v5.11.1');
    try {
      const before = fx.head();
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.0' });
      expect(code).toBe(1);
      expect(status.message).toContain('refusing to downgrade');
      expect(fx.head()).toBe(before);
    } finally {
      fx.cleanup();
    }
  });

  it('DRYRUN walks the phases without git/npm (even with npm missing)', () => {
    const fx = makeFixture();
    try {
      const before = fx.head();
      const path = toolDir(join(fx.base, 'dry'), ['date', 'sed', 'tr', 'head', 'mkdir', 'sleep']);
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1', MERCURY_UPDATE_DRYRUN: '1', PATH: path });
      expect(code).toBe(0);
      expect(status).toMatchObject({ phase: 'done', ok: true, done: true, message: 'dry run complete (no changes applied)' });
      expect(fx.head()).toBe(before);
    } finally {
      fx.cleanup();
    }
  });

  it('v5.21.0: a checkout on its branch is moved forward on that branch, not left on the bare tag', () => {
    const fx = makeFixture();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: fx.repo, encoding: 'utf8' }).trim();
    try {
      git('checkout', '-q', '-B', 'main', 'v5.11.0');
      const { code } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1' });
      expect(code).toBe(0);
      expect(fx.head()).toBe(fx.tagCommit('v5.11.1'));
      expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    } finally {
      fx.cleanup();
    }
  });

  it('v5.21.0: a branch with own commits is left untouched; the release is checked out beside it', () => {
    const fx = makeFixture();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: fx.repo, encoding: 'utf8' }).trim();
    try {
      git('checkout', '-q', '-B', 'mine', 'v5.11.0');
      git('commit', '-q', '--allow-empty', '-m', 'my own change');
      const own = fx.head();
      expect(fx.run({ MERCURY_UPDATE_TAG: '5.11.1' }).code).toBe(0);
      expect(fx.head()).toBe(fx.tagCommit('v5.11.1'));
      expect(git('rev-parse', 'mine')).toBe(own);
    } finally {
      fx.cleanup();
    }
  });

  it('v5.21.0: the recorded node was removed (brew upgrade node): the one on PATH starts the server', () => {
    const fx = makeFixture();
    try {
      const sleeper = spawnSync('/bin/sh', ['-c', 'sleep 30 > /dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim();
      writeFileSync(join(fx.stubs, 'node'), `#!/bin/sh\ncase "$1" in serve-marker) echo started > "${fx.base}/started"; exec sleep 30 ;; esac\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
      const argvFile = join(fx.base, 'argv');
      writeFileSync(argvFile, ['/opt/homebrew/Cellar/node/0.0.0/bin/node', 'serve-marker'].join('\n') + '\n');
      const { status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1', MERCURY_SERVER_PID: sleeper, MERCURY_SERVER_CWD: fx.base, MERCURY_SERVER_ARGV_FILE: argvFile });
      expect(status).toMatchObject({ phase: 'done', restarted: true });
      expect(fx.read('started')).toContain('started');
      spawnSync('kill', [/PID (\d+)/.exec(String(status.message))![1]!, sleeper]);
    } finally {
      fx.cleanup();
    }
  });

  it('rejects a malformed tag', () => {
    const fx = makeFixture();
    try {
      const { code, status } = fx.run({ MERCURY_UPDATE_TAG: '5.11.1;touch x' });
      expect(code).toBe(1);
      expect(status.message).toContain('invalid release tag');
    } finally {
      fx.cleanup();
    }
  });
});
