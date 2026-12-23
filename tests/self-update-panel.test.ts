/**
 * v5.21.0: the "Updates" block in Settings, from the version lookup to the button.
 *   - an npm install asks the npm registry, a git checkout the GitHub releases;
 *   - "Check for updates" asks again instead of answering from the cache, and one failed lookup does not
 *     forget the version that was already known;
 *   - progress records left behind by a script that was stopped with the server are settled;
 *   - a second update cannot start while one is running;
 *   - the panel resumes a running update and uses the in-page dialog.
 * The update script itself runs for real in self-update.test.ts and self-update-npm.test.ts.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import {
  __clearStatusCache, fetchLatestNpmVersion, getVersionStatus, idleProgress, isUpdateRunning, settleProgress, updateStatusPath, updateTriggerPath,
  type UpdateProgress,
} from '../packages/server/src/self-update.js';
// @ts-expect-error: plain browser JavaScript without type declarations
import * as ui from '../packages/server/public/js/self-update.js';
// @ts-expect-error: plain browser JavaScript without type declarations
import { fetchUpdateStatus, formatUpdateMessage } from '../packages/server/public/js/update-check.js';
import { makeMercury } from './helpers.js';

const root = join(import.meta.dirname, '..');
const t = (_k: string, fallback: string) => fallback;
const npmAnswer = (version: unknown, status = 200) =>
  vi.fn(async () => ({ ok: status === 200, status, json: async () => ({ version }) })) as unknown as typeof fetch;
const calls = (f: typeof fetch) => (f as unknown as { mock: { calls: unknown[][] } }).mock.calls;

beforeEach(() => __clearStatusCache());
afterEach(() => vi.unstubAllGlobals());

describe('which version is the newest', () => {
  it('npm installs ask the npm registry for the dist-tag "latest"', async () => {
    const f = npmAnswer('5.21.0');
    expect(await getVersionStatus('5.20.1', { source: 'npm', fetchFn: f })).toMatchObject({ latest: '5.21.0', updateAvailable: true });
    expect(calls(f)[0]![0]).toBe('https://registry.npmjs.org/mercury-agent-jev/latest');
  });
  it('a registry problem is a readable line, never an exception', async () => {
    expect((await fetchLatestNpmVersion({ fetchFn: npmAnswer(undefined, 503) })).error).toBe('the npm registry returned 503');
    expect((await fetchLatestNpmVersion({ fetchFn: npmAnswer(undefined) })).error).toBe('the npm registry returned no version');
    const down = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }) as unknown as typeof fetch;
    expect((await fetchLatestNpmVersion({ fetchFn: down })).error).toBe('registry.npmjs.org could not be reached (ENOTFOUND)');
    const slow = (async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }) as unknown as typeof fetch;
    expect((await fetchLatestNpmVersion({ fetchFn: slow })).error).toBe('registry.npmjs.org did not answer within 15 seconds');
  });
  it('the two sources have separate caches', async () => {
    await getVersionStatus('5.20.1', { source: 'npm', fetchFn: npmAnswer('5.20.1') });
    const github = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v5.21.0' }) })) as unknown as typeof fetch;
    expect((await getVersionStatus('5.20.1', { fetchFn: github })).latest).toBe('5.21.0');
  });
  it('refresh asks again although the cache is still valid (but not twice within ten seconds)', async () => {
    let clock = 1_000_000;
    const now = () => clock;
    await getVersionStatus('5.20.1', { source: 'npm', fetchFn: npmAnswer('5.20.1'), now });
    clock += 60_000;
    const newer = npmAnswer('5.21.0');
    expect((await getVersionStatus('5.20.1', { source: 'npm', fetchFn: newer, now })).updateAvailable).toBe(false);
    expect((await getVersionStatus('5.20.1', { source: 'npm', fetchFn: newer, now, refresh: true })).updateAvailable).toBe(true);
    clock += 5_000;
    await getVersionStatus('5.20.1', { source: 'npm', fetchFn: newer, now, refresh: true });
    expect(calls(newer)).toHaveLength(1);
  });
  it('one failed lookup keeps the version that is already known and says what went wrong', async () => {
    let clock = 1_000_000;
    const now = () => clock;
    await getVersionStatus('5.20.1', { source: 'npm', fetchFn: npmAnswer('5.21.0'), now });
    clock += 60_000;
    const r = await getVersionStatus('5.20.1', { source: 'npm', fetchFn: npmAnswer(undefined, 503), now, refresh: true });
    expect(r).toMatchObject({ latest: '5.21.0', updateAvailable: true, error: 'the npm registry returned 503' });
  });
  it('GitHub: 403 without a token is explained as the hourly limit', async () => {
    const limited = (async () => ({ ok: false, status: 403, json: async () => ({}) })) as unknown as typeof fetch;
    expect((await getVersionStatus('5.20.1', { fetchFn: limited })).error).toContain('hourly limit');
  });
});

describe('progress records the script could not finish', () => {
  const rec = (over: Partial<UpdateProgress> = {}): UpdateProgress => ({ phase: 'building', tag: 'v5.21.0', startedAt: 0, updatedAt: 1000, ok: true, done: false, ...over });
  it('an update counts as running until nobody has written for 20 minutes', () => {
    expect(isUpdateRunning(rec(), 1000 + 19 * 60_000)).toBe(true);
    expect(isUpdateRunning(rec(), 1000 + 21 * 60_000)).toBe(false);
    expect(isUpdateRunning(rec({ done: true }), 1000)).toBe(false);
    expect(isUpdateRunning(idleProgress(), 1000)).toBe(false);
  });
  it('"restarting" while the requested version already answers is a finished update', () => {
    expect(settleProgress(rec({ phase: 'restarting' }), '5.21.0', 2000)).toMatchObject({ phase: 'done', done: true, ok: true, restarted: true });
    expect(settleProgress(rec({ phase: 'restarting' }), '5.20.1', 2000)).toMatchObject({ phase: 'restarting', done: false });
  });
  it('an abandoned record is reported as failed, a fresh or finished one is left alone', () => {
    expect(settleProgress(rec(), '5.20.1', 1000 + 21 * 60_000)).toMatchObject({ phase: 'error', done: true, ok: false, message: expect.stringContaining('You can start it again') });
    expect(settleProgress(rec(), '5.20.1', 2000)).toEqual(rec());
    const done = rec({ phase: 'done', done: true });
    expect(settleProgress(done, '5.20.1', 1e12)).toBe(done);
  });
});

describe('routes', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  let admin = '';
  let user = '';
  let home = '';
  const saved: Record<string, string | undefined> = {};
  const get = (url: string, bearer = admin) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${bearer}` } });
  const press = (bearer = admin) => app.inject({ method: 'POST', url: '/api/update', headers: { authorization: `Bearer ${bearer}` }, payload: {} });
  const record = (p: Partial<UpdateProgress>) =>
    writeFileSync(updateStatusPath(ctx.m.config.dataDir), JSON.stringify({ phase: 'building', tag: 'v99.0.0', startedAt: 0, updatedAt: Date.now(), ok: true, done: false, ...p }));
  const release = (tag: string) => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tag_name: tag }) }));
    vi.stubGlobal('fetch', f);
    return f;
  };
  beforeAll(async () => {
    // pathunit: the button only writes a trigger file, so no test here can start a real update.
    for (const k of ['MERCURY_HOME', 'MERCURY_SELF_UPDATE_MODE']) saved[k] = process.env[k];
    home = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'mercury-home-'));
    process.env.MERCURY_HOME = home;
    process.env.MERCURY_SELF_UPDATE_MODE = 'pathunit';
    ctx = await makeMercury({ server: { rateLimit: { max: 100_000 } } });
    app = await createServer(ctx.m);
    const secret = ['Panel', 'Pass', '123!'].join('-');
    const register = async (username: string) => (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: secret } })).json().token as string;
    admin = await register('root');
    user = await register('eve');
  });
  afterAll(async () => {
    await app.close();
    await ctx.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(home, { recursive: true, force: true });
  });

  // First on purpose: a failed lookup is not cached, a successful one is.
  it('a lookup that fails reaches the panel with its reason', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    const r = (await get('/api/version/latest')).json();
    expect(r).toMatchObject({ latest: null, upToDate: null, error: 'api.github.com could not be reached (offline)' });
    expect(formatUpdateMessage(r, t)).toContain('(api.github.com could not be reached (offline))');
  });
  it('both version routes agree, and ?refresh=1 asks again', async () => {
    release('v0.0.1');
    expect((await get('/api/version/latest')).json()).toMatchObject({ latest: '0.0.1', upToDate: true });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
    try {
      release('v99.0.0');
      expect((await get('/api/update/status')).json()).toMatchObject({ latest: '0.0.1', updateAvailable: false });
      expect((await get('/api/version/latest?refresh=1')).json()).toMatchObject({ latest: '99.0.0', upToDate: false });
      expect((await get('/api/update/status')).json()).toMatchObject({ latest: '99.0.0', updateAvailable: true });
    } finally {
      vi.useRealTimers();
    }
  });
  it('the button starts one update; a second press while it runs answers 409', async () => {
    release('v99.0.0');
    const first = await press();
    expect(first.json()).toMatchObject({ started: true });
    expect(readFileSync(updateTriggerPath(ctx.m.config.dataDir), 'utf8')).toContain('99.0.0');
    const second = await press();
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toContain('already running');
    record({ updatedAt: Date.now() - 30 * 60_000 });
    expect((await get('/api/update/progress')).json()).toMatchObject({ phase: 'error', done: true });
    expect((await press()).json()).toMatchObject({ started: true });
  });
  it('users can see the version but neither progress nor the button', async () => {
    release('v99.0.0');
    expect((await get('/api/update/status', user)).statusCode).toBe(200);
    expect((await get('/api/update/progress', user)).statusCode).toBe(403);
    expect((await press(user)).statusCode).toBe(403);
  });
});

describe('panel', () => {
  it('the button never claims "latest version" while the newest version is unknown', () => {
    expect(ui.updateButtonLabel({ current: '5.20.1', latest: null }, t)).toBe('Newest version not known');
    expect(ui.updateButtonLabel({ current: '5.20.1', latest: '5.20.1', updateAvailable: false }, t)).toBe('You are on the latest version.');
    expect(ui.updateButtonLabel({ current: '5.20.1', latest: '5.21.0', updateAvailable: true }, t)).toBe('Update to v5.21.0');
  });
  it('a running update is resumed; an idle, finished or unreachable one is not', () => {
    expect(ui.isUpdateInProgress({ phase: 'building', done: false })).toBe(true);
    for (const p of [{ phase: 'idle', done: false }, { phase: 'done', done: true }, { phase: 'unreachable', done: false }, null]) expect(ui.isUpdateInProgress(p)).toBe(false);
  });
  it('after a reload the target version is success even when it already runs', async () => {
    const r = await ui.waitForVersionChange(async () => ({ version: '5.21.0' }), '5.21.0', { timeoutMs: 0, target: '5.21.0' });
    expect(r).toEqual({ changed: true, version: '5.21.0' });
  });
  it('"Check for updates" asks for a fresh answer', async () => {
    const asked: string[] = [];
    const apiFn = async (p: string) => { asked.push(p); return {}; };
    await fetchUpdateStatus(apiFn);
    await fetchUpdateStatus(apiFn, { refresh: true });
    expect(asked).toEqual(['/api/version/latest', '/api/version/latest?refresh=1']);
  });
  it('source: in-page dialog instead of confirm(), and progress severities are strings', () => {
    const src = readFileSync(join(root, 'packages/server/public/js/panels-settings.js'), 'utf8');
    const code = src.replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/[^\w.]confirm\(/);
    expect(code).not.toMatch(/showProgress\([^;]*\{ variant:/);
    expect(code).toContain('isUpdateInProgress(p)');
  });
});
