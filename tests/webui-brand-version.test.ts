/**
 * Web UI §2ae — the app name is always shown accompanied by the running version ("Mercury 3.6.0"),
 * fetched from the public /health endpoint and rendered via a translate()-safe sibling element.
 *
 * As with the other web-UI tests, the browser SPA is dependency-free vanilla JS with no jsdom
 * dev-dep. The version-wiring logic was extracted into a pure, DOM-free module (brand-version.js)
 * whose functions take any `root` with `querySelectorAll` and an injectable `fetch`, so the behaviour
 * (fetch → read version → populate every [data-app-version] sibling → combined "Mercury <version>")
 * is exercised directly here against a tiny fake-DOM stub. The DOM-bound wiring in app.js (which
 * imports core.js and touches document/localStorage at load) is covered by source-level guards.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { applyBrandVersion, fetchVersion, setBrandVersion } from '../packages/server/public/js/brand-version.js';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '..', 'packages', 'server', 'public');
const publicJs = join(pub, 'js');
const read = (f: string) => readFileSync(join(publicJs, f), 'utf8');
const html = readFileSync(join(pub, 'index.html'), 'utf8');

/** Minimal fake element: textContent + an attribute bag used for `[data-app-version]` matching. */
interface FakeEl {
  attrs: Record<string, string>;
  textContent: string;
}
/** Minimal fake root exposing just `querySelectorAll('[data-app-version]')`, as used by the module. */
function fakeRoot(nodes: FakeEl[]) {
  return {
    querySelectorAll: (sel: string) => {
      if (sel !== '[data-app-version]') throw new Error(`unexpected selector ${sel}`);
      return nodes.filter((n) => 'data-app-version' in n.attrs);
    },
  };
}
/** A fetch stub returning one /health-shaped JSON response. */
function okFetch(version: unknown) {
  return async (url: string) => {
    expect(url).toBe('/health');
    return { ok: true, json: async () => ({ ok: true, version, uptimeSec: 1 }) };
  };
}

describe('fetchVersion (§2ae)', () => {
  it('returns the version string from a healthy /health response', async () => {
    expect(await fetchVersion(okFetch('3.6.0'))).toBe('3.6.0');
  });

  it('returns "" (never throws) on a non-OK status', async () => {
    expect(await fetchVersion(async () => ({ ok: false, json: async () => ({}) }))).toBe('');
  });

  it('returns "" (never throws) when fetch rejects', async () => {
    expect(await fetchVersion(async () => { throw new Error('offline'); })).toBe('');
  });

  it('treats a missing or "unknown" version as blank', async () => {
    expect(await fetchVersion(okFetch(undefined))).toBe('');
    expect(await fetchVersion(okFetch('unknown'))).toBe('');
  });
});

describe('setBrandVersion (§2ae)', () => {
  it('populates every [data-app-version] element and leaves others untouched', () => {
    const vspan = { attrs: { 'data-app-version': '' }, textContent: '' };
    const name = { attrs: { 'data-i18n': 'app.name' }, textContent: 'Mercury' };
    setBrandVersion(fakeRoot([name, vspan]), '3.6.0');
    expect(vspan.textContent).toBe('3.6.0');
    expect(name.textContent).toBe('Mercury'); // app.name span is never touched by this module
  });

  it('clears to "" for a blank version so the brand reads just "Mercury"', () => {
    const vspan = { attrs: { 'data-app-version': '' }, textContent: '9.9.9' };
    setBrandVersion(fakeRoot([vspan]), '');
    expect(vspan.textContent).toBe('');
  });
});

describe('applyBrandVersion end-to-end (§2ae)', () => {
  it('after boot the brand reads exactly "Mercury 3.6.0" (name span + spaced version sibling)', async () => {
    // translate() has already set the app.name span to "Mercury"; the HTML puts a single literal
    // space between the two spans. Simulate that rendered concatenation here.
    const name = { attrs: { 'data-i18n': 'app.name' }, textContent: 'Mercury' };
    const vspan = { attrs: { 'data-app-version': '' }, textContent: '' };
    const applied = await applyBrandVersion(fakeRoot([name, vspan]), okFetch('3.6.0'));
    expect(applied).toBe('3.6.0');
    const rendered = `${name.textContent} ${vspan.textContent}`;
    expect(rendered).toBe('Mercury 3.6.0');
  });

  it('leaves the brand as "Mercury" (version blank) when /health is unavailable', async () => {
    const name = { attrs: { 'data-i18n': 'app.name' }, textContent: 'Mercury' };
    const vspan = { attrs: { 'data-app-version': '' }, textContent: '' };
    const applied = await applyBrandVersion(fakeRoot([name, vspan]), async () => { throw new Error('down'); });
    expect(applied).toBe('');
    expect(vspan.textContent).toBe('');
  });
});

describe('source guards: index.html brand markup (§2ae)', () => {
  it('has a version sibling span in all THREE brand spots, each adjacent to app.name with one space', () => {
    const occurrences = html.match(
      /<span data-i18n="app\.name">Mercury<\/span> <span class="app-version muted" data-app-version><\/span>/g,
    );
    expect(occurrences?.length).toBe(3);
  });

  it('never puts data-i18n on the version span (so translate() cannot clobber it)', () => {
    expect(html).not.toMatch(/data-app-version[^>]*data-i18n/);
    expect(html).not.toMatch(/data-i18n[^>]*data-app-version/);
  });
});

describe('source guards: app.js wiring (§2ae)', () => {
  const app = read('app.js');
  it('imports applyBrandVersion from brand-version.js', () => {
    expect(app).toMatch(/import\s*\{\s*applyBrandVersion\s*\}\s*from\s*'\.\/brand-version\.js'/);
  });
  it('calls applyBrandVersion(document) AFTER translate(document) in init()', () => {
    const translateAt = app.indexOf('translate(document)');
    const applyAt = app.indexOf('applyBrandVersion(document)');
    expect(translateAt).toBeGreaterThanOrEqual(0);
    expect(applyAt).toBeGreaterThan(translateAt);
  });
});

describe('source guards: brand-version.js (§2ae)', () => {
  const mod = read('brand-version.js');
  it('reads the public /health endpoint (not an /api path)', () => {
    expect(mod).toMatch(/fetchFn\('\/health'/);
    expect(mod).not.toMatch(/'\/api\/health'/);
  });
});

/**
 * §2ae JS cache-busting: the CDN caches the UI's JS for hours with no version query, so after a
 * release a normal reload kept running stale panels. index.html (never CDN-cached) loads app.js with
 * a ?v=<appVersion> query, and app.js carries that same version onto every dynamic panel import —
 * one single source of truth — so a plain reload after a release fetches fresh code.
 */
describe('cache-bust: index.html app.js script tag (§2ae)', () => {
  it('loads /js/app.js with a ?v= version query (so a fresh index.html busts app.js)', () => {
    const m = html.match(/<script type="module" src="\/js\/app\.js\?v=([^"]+)"><\/script>/);
    expect(m).not.toBeNull();
    expect(m?.[1]).toBeTruthy();
  });

  // Regression guard (§2al): the ?v= query MUST equal the shipped package version. It drifted to a
  // stale 3.6.0 through the 3.7.0 and 4.0.0 releases, so returning browsers ran the cached old bundle
  // and never showed the new version on the console. Pinning it to package.json keeps every release
  // self-busting.
  it('pins the app.js ?v= query to the current package version', () => {
    const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')) as { version: string };
    const m = html.match(/<script type="module" src="\/js\/app\.js\?v=([^"]+)"><\/script>/);
    expect(m?.[1]).toBe(pkg.version);
  });
});

describe('cache-bust: app.js versions its dynamic panel imports (§2ae)', () => {
  const app = read('app.js');
  it('reads its own version from import.meta.url', () => {
    expect(app).toMatch(/new URL\(import\.meta\.url\)\.searchParams\.get\('v'\)/);
  });
  it('appends the version query to the dynamic import specifier', () => {
    // The dynamic import must go through the version-qualifying helper, not import the bare path.
    expect(app).toMatch(/import\(versionedPath\(path\)\)/);
    expect(app).not.toMatch(/moduleCache\.set\(path,\s*import\(path\)\)/);
  });

  // Exercise the path-building rule directly (mirrors versionedPath in app.js, which cannot be
  // imported here because app.js touches document/localStorage at module load).
  const versionedPath = (path: string, version: string | null): string => {
    if (!version) return path;
    return path + (path.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(version);
  };
  it('adds ?v= to a plain panel path', () => {
    expect(versionedPath('./panels-work.js', '3.6.0')).toBe('./panels-work.js?v=3.6.0');
  });
  it('uses & when the path already has a query', () => {
    expect(versionedPath('./panels-work.js?x=1', '3.6.0')).toBe('./panels-work.js?x=1&v=3.6.0');
  });
  it('leaves the path unqualified when no version is known', () => {
    expect(versionedPath('./panels-work.js', null)).toBe('./panels-work.js');
  });
});
