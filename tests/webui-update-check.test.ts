/**
 * Web UI §2af — the Settings "Check for updates" button. As with the other web-UI tests, the browser
 * SPA is dependency-free vanilla JS with no jsdom; the testable logic was extracted into a pure,
 * DOM-free module (update-check.js) whose `fetchUpdateStatus` takes an injected `apiFn` and whose
 * `formatUpdateMessage` is pure, so both are exercised directly here. The DOM-bound wiring in
 * panels-settings.js (which imports core.js and touches document at load) is covered by source-level
 * guards, plus guards that the server route is registered with auth.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { fetchUpdateStatus, formatUpdateMessage } from '../packages/server/public/js/update-check.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const publicJs = join(root, 'packages', 'server', 'public', 'js');
const readJs = (f: string) => readFileSync(join(publicJs, f), 'utf8');

/** A fake `t(key, fallback)` that returns the fallback (so composed strings depend only on the code). */
const t = (_key: string, fallback: string) => fallback;

describe('fetchUpdateStatus (§2af)', () => {
  it('returns the parsed status object from a successful apiFn call', async () => {
    const status = { current: '3.6.0', latest: '3.7.0', upToDate: false, url: 'https://example/releases' };
    const apiFn = async (path: string) => {
      expect(path).toBe('/api/version/latest');
      return status;
    };
    expect(await fetchUpdateStatus(apiFn)).toEqual(status);
  });

  it('returns a safe default (never throws) when apiFn throws', async () => {
    const apiFn = async () => { throw new Error('401'); };
    expect(await fetchUpdateStatus(apiFn)).toEqual({ current: '', latest: null, upToDate: null, url: '' });
  });

  it('returns a safe default when apiFn resolves to a non-object', async () => {
    const apiFn = async () => null as unknown as object;
    expect(await fetchUpdateStatus(apiFn)).toEqual({ current: '', latest: null, upToDate: null, url: '' });
  });
});

describe('formatUpdateMessage (§2af)', () => {
  it('upToDate === true → "running the latest" with {version} = latest', () => {
    const msg = formatUpdateMessage({ current: '3.6.0', latest: '3.6.0', upToDate: true, url: '' }, t);
    expect(msg).toBe("You're running the latest Mercury (3.6.0).");
  });

  it('upToDate === true → falls back to current when latest is absent', () => {
    const msg = formatUpdateMessage({ current: '3.6.0', latest: null, upToDate: true, url: '' }, t);
    expect(msg).toBe("You're running the latest Mercury (3.6.0).");
  });

  it('upToDate === false → "update available" with {latest} and {current}', () => {
    const msg = formatUpdateMessage({ current: '3.6.0', latest: '3.7.0', upToDate: false, url: 'u' }, t);
    expect(msg).toBe("Update available: 3.7.0 — you're running 3.6.0.");
  });

  it('upToDate === null → "couldn\'t check" message', () => {
    const msg = formatUpdateMessage({ current: '3.6.0', latest: null, upToDate: null, url: '' }, t);
    expect(msg).toBe("Couldn't check for updates right now. Please try again later.");
  });
});

describe('source guards: panels-settings.js wiring (§2af)', () => {
  const src = readJs('panels-settings.js');
  it('imports fetchUpdateStatus and formatUpdateMessage from update-check.js', () => {
    expect(src).toMatch(/import\s*\{[^}]*fetchUpdateStatus[^}]*formatUpdateMessage[^}]*\}\s*from\s*'\.\/update-check\.js(?:\?v=[\w.]+)?'/);
  });
  it('references the two helpers and the Check-for-updates button key', () => {
    // The button asks the server for a fresh answer, not for the five-minute cache.
    expect(src).toContain('fetchUpdateStatus(api, { refresh: true })');
    expect(src).toContain('formatUpdateMessage(');
    expect(src).toContain("settings.checkUpdate");
  });
});

describe('source guards: update-check.js (§2af)', () => {
  const mod = readJs('update-check.js');
  it('calls the authenticated /api/version/latest route (not /health)', () => {
    expect(mod).toContain("'/api/version/latest'");
    expect(mod).not.toContain("'/health'");
  });
});

describe('source guards: core.ts route (§2af)', () => {
  const core = readFileSync(join(root, 'packages', 'server', 'src', 'routes', 'core.ts'), 'utf8');
  it("registers GET '/api/version/latest' with auth(req)", () => {
    const idx = core.indexOf("'/api/version/latest'");
    expect(idx).toBeGreaterThanOrEqual(0);
    const block = core.slice(idx, idx + 160);
    expect(block).toMatch(/auth\(req\)/);
  });
});
