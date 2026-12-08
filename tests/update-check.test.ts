/**
 * §2af — server-side update check: pure semver comparison and the GitHub "latest release" lookup
 * with graceful offline handling and a 10-minute success cache. The network call is exercised with a
 * stub `fetchFn`; the cache is exercised with an injectable `now` clock. No real network is touched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __clearUpdateCache, checkForUpdate, compareSemver } from '../packages/server/src/update-check.js';

afterEach(() => __clearUpdateCache());

describe('compareSemver (§2af)', () => {
  it('returns 0 for equal versions', () => {
    expect(compareSemver('3.6.0', '3.6.0')).toBe(0);
    expect(compareSemver('v3.6.0', '3.6.0')).toBe(0);
  });
  it('returns negative when a < b', () => {
    expect(compareSemver('3.6.0', '3.7.0')).toBeLessThan(0);
    expect(compareSemver('3.9.0', '3.10.0')).toBeLessThan(0);
    expect(compareSemver('2.9.9', '3.0.0')).toBeLessThan(0);
  });
  it('returns positive when a > b', () => {
    expect(compareSemver('3.10.0', '3.9.0')).toBeGreaterThan(0);
    expect(compareSemver('v3.7.1', '3.7.0')).toBeGreaterThan(0);
  });
  it('tolerates a leading v on either side', () => {
    expect(compareSemver('v3.6.0', 'v3.6.0')).toBe(0);
    expect(compareSemver('3.6.0', 'v3.6.1')).toBeLessThan(0);
  });
  it('treats missing minor/patch as 0', () => {
    expect(compareSemver('3', '3.0.0')).toBe(0);
    expect(compareSemver('3.6', '3.6.0')).toBe(0);
    expect(compareSemver('3.6', '3.6.1')).toBeLessThan(0);
  });
  it('ignores pre-release / build metadata (compares the numeric core)', () => {
    expect(compareSemver('3.6.0-rc.1', '3.6.0')).toBe(0);
    expect(compareSemver('3.6.0+build.9', '3.6.0')).toBe(0);
  });
});

/** Build a fetch stub that returns a release payload with the given tag, recording the call count. */
function stubFetch(tag: unknown, ok = true) {
  const fn = vi.fn(async () => ({ ok, json: async () => ({ tag_name: tag }) }));
  return fn as unknown as typeof fetch & { mock: { calls: unknown[] } };
}

describe('checkForUpdate (§2af)', () => {
  const REPO = 'ms1963/Mercury-Agent-featuring-Jev';
  const URL = `https://github.com/${REPO}/releases/latest`;

  it('(a) reports an available update for a newer release', async () => {
    const r = await checkForUpdate('3.6.0', { fetchFn: stubFetch('v3.7.0'), repo: REPO });
    expect(r).toEqual({ current: '3.6.0', latest: '3.7.0', upToDate: false, url: URL });
  });

  it('(b) reports up-to-date when running the latest', async () => {
    const r = await checkForUpdate('3.6.0', { fetchFn: stubFetch('v3.6.0'), repo: REPO });
    expect(r.latest).toBe('3.6.0');
    expect(r.upToDate).toBe(true);
  });

  it('reports up-to-date when running AHEAD of the latest release', async () => {
    const r = await checkForUpdate('3.8.0', { fetchFn: stubFetch('v3.6.0'), repo: REPO });
    expect(r.upToDate).toBe(true);
  });

  it('(c) returns null latest/upToDate (no throw) when fetch rejects', async () => {
    const fetchFn = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const r = await checkForUpdate('3.6.0', { fetchFn, repo: REPO });
    expect(r).toEqual({ current: '3.6.0', latest: null, upToDate: null, url: URL });
  });

  it('(d) returns null latest on a non-OK status (e.g. rate limit)', async () => {
    const r = await checkForUpdate('3.6.0', { fetchFn: stubFetch('v9.9.9', false), repo: REPO });
    expect(r.latest).toBeNull();
    expect(r.upToDate).toBeNull();
  });

  it('returns null latest when tag_name is missing', async () => {
    const r = await checkForUpdate('3.6.0', { fetchFn: stubFetch(undefined), repo: REPO });
    expect(r.latest).toBeNull();
  });

  it('(e) caches a successful result for 10 min, then refetches after TTL', async () => {
    const fetchFn = stubFetch('v3.7.0');
    let clock = 1_000_000;
    const now = () => clock;

    const first = await checkForUpdate('3.6.0', { fetchFn, repo: REPO, now });
    expect(first.latest).toBe('3.7.0');
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);

    // Within 10 minutes: served from cache, no second fetch.
    clock += 5 * 60 * 1000;
    const second = await checkForUpdate('3.6.0', { fetchFn, repo: REPO, now });
    expect(second.latest).toBe('3.7.0');
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);

    // After the TTL: a fresh fetch happens.
    clock += 6 * 60 * 1000;
    await checkForUpdate('3.6.0', { fetchFn, repo: REPO, now });
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(2);
  });

  it('never caches a failure (each failed call retries)', async () => {
    const fetchFn = vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch;
    const clock = 2_000_000;
    const now = () => clock;
    await checkForUpdate('3.6.0', { fetchFn, repo: REPO, now });
    await checkForUpdate('3.6.0', { fetchFn, repo: REPO, now });
    expect((fetchFn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(2);
  });
});
