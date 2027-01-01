/**
 * Web UI Phase 5 — Code health. The browser SPA is dependency-free vanilla JS; the pure logic (panel
 * registry + ADMIN_ONLY, and the catalog cache) lives in DOM-free modules (panel-registry.js,
 * cache.js) imported and unit-tested directly. DOM/import()-bound wiring (app.js lazy loader, core.js
 * cache wiring, the panels-admin split) is covered by source-level regression guards.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  ADMIN_ONLY,
  PANEL_MODULES,
  PANEL_NAMES,
  canAccess,
  isAdminOnly,
  panelSpec,
} from '../packages/server/public/js/panel-registry.js';
import { CATALOG_TTL, cachedGet, makeCache } from '../packages/server/public/js/cache.js';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '..', 'packages', 'server', 'public');
const readJs = (f: string) => readFileSync(join(pub, 'js', f), 'utf8');

describe('panel registry (lazy-load resolution)', () => {
  it('maps each route to a module + export', () => {
    for (const name of PANEL_NAMES) {
      const spec = PANEL_MODULES[name as keyof typeof PANEL_MODULES];
      expect(spec.module).toMatch(/^\.\/[\w.-]+\.js$/);
      expect(spec.export).toMatch(/^render[A-Z]/);
    }
  });
  it('resolves admin panels to the split modules, not the old monolith', () => {
    expect(panelSpec('scheduler').module).toBe('./panels-admin-core.js');
    expect(panelSpec('teams').module).toBe('./panels-admin-advanced.js');
    expect(panelSpec('chat').module).toBe('./chat.js');
    expect(panelSpec('tools').module).toBe('./panels-work.js');
  });
  it('falls back to chat for an unknown route', () => {
    expect(panelSpec('does-not-exist').export).toBe('renderChat');
  });
  it('still enforces ADMIN_ONLY after the split', () => {
    expect(isAdminOnly('users')).toBe(true);
    expect(isAdminOnly('chat')).toBe(false);
    expect(canAccess('users', false)).toBe(false);
    expect(canAccess('users', true)).toBe(true);
    expect(canAccess('chat', false)).toBe(true);
    // the full admin set is preserved
    expect([...ADMIN_ONLY].sort()).toEqual(
      ['bundles', 'distill', 'evals', 'governance', 'learning', 'llm', 'proactive', 'reliability', 'replay', 'selfextend', 'teams', 'users', 'verification'].sort(),
    );
  });
});

describe('catalog cache (hit / miss / TTL / invalidation)', () => {
  it('stores and returns values; miss returns undefined', () => {
    const c = makeCache();
    expect(c.get('k')).toBeUndefined();
    c.set('k', 42);
    expect(c.get('k')).toBe(42);
    expect(c.has('k')).toBe(true);
  });
  it('expires entries older than the TTL (injected clock)', () => {
    let now = 1000;
    const c = makeCache(() => now);
    c.set('k', 'v');
    expect(c.get('k', 100)).toBe('v');
    now = 1101;
    expect(c.get('k', 100)).toBeUndefined();
    expect(c.size).toBe(0);
  });
  it('invalidate() drops one entry; clear() drops all', () => {
    const c = makeCache();
    c.set('a', 1);
    c.set('b', 2);
    c.invalidate('a');
    expect(c.get('a')).toBeUndefined();
    expect(c.get('b')).toBe(2);
    c.clear();
    expect(c.size).toBe(0);
  });
  it('cachedGet runs the loader once on miss, then serves from cache', async () => {
    const c = makeCache();
    let calls = 0;
    const loader = async () => { calls += 1; return { v: calls }; };
    const a = await cachedGet(c, 'models', loader, 1000);
    const b = await cachedGet(c, 'models', loader, 1000);
    expect(a).toEqual({ v: 1 });
    expect(b).toEqual({ v: 1 });
    expect(calls).toBe(1);
  });
  it('cachedGet does not cache a rejected loader', async () => {
    const c = makeCache();
    await expect(cachedGet(c, 'x', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(c.size).toBe(0);
  });
  it('exposes a sane default TTL', () => {
    expect(CATALOG_TTL).toBeGreaterThan(0);
  });
});

describe('source guards: split + lazy-load + cache wiring', () => {
  it('panels-admin.js is now a thin back-compat barrel', () => {
    const barrel = readJs('panels-admin.js');
    expect(barrel).toContain("export * from './panels-admin-core.js'");
    expect(barrel).toContain("export * from './panels-admin-advanced.js'");
    expect(barrel.split('\n').length).toBeLessThan(12);
  });
  it('the split feature modules exist', () => {
    expect(existsSync(join(pub, 'js', 'panels-common.js'))).toBe(true);
    expect(existsSync(join(pub, 'js', 'panels-admin-core.js'))).toBe(true);
    expect(existsSync(join(pub, 'js', 'panels-admin-advanced.js'))).toBe(true);
  });
  it('app.js lazy-loads panels via dynamic import() and no longer statically imports them', () => {
    const app = readJs('app.js');
    expect(app).toContain('loadPanelModule');
    // §2ae cache-bust: the dynamic import now goes through versionedPath(path) so the app version
    // query busts the CDN cache; it is still a dynamic import() of a runtime path, not a static import.
    expect(app).toContain('import(versionedPath(path))');
    expect(app).not.toContain("from './panels-admin.js'");
    expect(app).not.toContain("from './panels-work.js'");
  });
  it('core.js owns the shared catalog cache with auto-invalidation on mutations', () => {
    const core = readJs('core.js');
    expect(core).toContain('catalogCache');
    expect(core).toContain('apiCached');
    expect(core).toContain('invalidateCatalog');
    expect(core).toContain('CATALOG_PREFIXES');
  });
  it('catalog GETs route through apiCached', () => {
    expect(readJs('chat.js')).toContain("apiCached('/api/models')");
    // Tool folders and MCP servers change without the browser, so the Tools panel asks every time.
    expect(readJs('panels-work.js')).toContain("api('/api/tools'), api('/api/mcp')");
    expect(readJs('panels-work.js')).not.toContain('apiCached');
  });
});
