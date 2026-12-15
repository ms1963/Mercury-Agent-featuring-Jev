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
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  __clearStatusCache,
  fetchLatestTag,
  getVersionStatus,
  idleProgress,
  readGithubToken,
  readUpdateProgress,
  resolveUpdateMode,
  startUpdate,
  updateStatusPath,
  updateTriggerPath,
  writeUpdateProgress,
  type UpdateProgress,
} from '../packages/server/src/self-update.js';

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
    expect(r.error).toBe('offline');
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
    expect(r.error).toBe('down');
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
    const prog = startUpdate({ dataDir, repoDir, tag: '5.9.0', mode: 'spawn', writeFileFn: write, spawnFn, now: () => 100 });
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
    const prog = startUpdate({ dataDir, repoDir, tag: '5.9.0', mode: 'spawn', writeFileFn: write, spawnFn });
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
    expect(src).toMatch(/import\s*\{[^}]*fetchVersionStatus[^}]*\}\s*from\s*'\.\/self-update\.js'/);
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
