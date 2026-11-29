/**
 * Web UI Phase 1 — Navigation grouping, collapse persistence, shared settings store, and the
 * presence of the mobile-drawer wiring + unified Settings panel registration.
 *
 * The browser SPA (packages/server/public/js) is dependency-free vanilla JS. The grouping and
 * settings logic was deliberately extracted into pure, DOM-free modules (nav-groups.js,
 * settings.js) so it can be imported and unit-tested directly here. DOM-bound wiring (app.js,
 * panels-settings.js) imports core.js, which touches localStorage/document at module load and
 * cannot run under the plain Node test env (no jsdom dev-dep), so those are covered by
 * source-level regression guards instead.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  ADMIN_GROUP,
  DEFAULT_COLLAPSED,
  FOOT_PANELS,
  NAV_GROUPS,
  buildNavModel,
  groupOfPanel,
  isGroupCollapsed,
  navCollapseKey,
  setGroupCollapsed,
} from '../packages/server/public/js/nav-groups.js';
import { SETTINGS_KEYS, createSettings } from '../packages/server/public/js/settings.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicJs = join(here, '..', 'packages', 'server', 'public', 'js');

/** The full flat PANELS map registered in app.js (kept in sync with app.js). */
const ALL_PANELS = [
  'chat', 'sessions', 'runs', 'workflows', 'memory', 'skills', 'tools', 'scheduler', 'integrations',
  'models', 'verification', 'reliability', 'learning', 'distill', 'replay', 'proactive', 'evals',
  'bundles', 'teams', 'selfextend', 'governance', 'users', 'debug', 'reflections', 'help', 'account', 'settings',
];
const ADMIN_ONLY = new Set(['users', 'governance', 'verification', 'reliability', 'learning', 'distill', 'replay', 'proactive', 'evals', 'bundles', 'teams', 'selfextend']);

/** Minimal Storage stub backed by a Map (localStorage is absent in the Node test env). */
function mockStorage(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    _map: m,
  };
}

describe('nav grouping model', () => {
  it('produces the five expected groups in order for an admin', () => {
    const { groups } = buildNavModel(ALL_PANELS, { isAdmin: true, adminOnly: ADMIN_ONLY });
    expect(groups.map((g) => g.id)).toEqual(['workspace', 'build', 'operate', 'insights', 'admin']);
  });

  it('places panels into the right groups (admin view)', () => {
    const { groups } = buildNavModel(ALL_PANELS, { isAdmin: true, adminOnly: ADMIN_ONLY });
    const byId = Object.fromEntries(groups.map((g) => [g.id, g.panels]));
    expect(byId.workspace).toEqual(['chat', 'sessions', 'memory']);
    expect(byId.build).toEqual(['skills', 'tools', 'workflows', 'selfextend', 'bundles', 'teams']);
    expect(byId.operate).toEqual(['runs', 'scheduler', 'integrations', 'models', 'proactive', 'reflections']);
    expect(byId.insights).toEqual(['evals', 'learning', 'distill', 'replay', 'verification', 'reliability']);
    expect(byId.admin).toEqual(['users', 'governance', 'debug']);
  });

  it('pins account/help/settings to the foot, never into a group', () => {
    const { groups, foot } = buildNavModel(ALL_PANELS, { isAdmin: true, adminOnly: ADMIN_ONLY });
    expect(foot).toEqual(['settings', 'account', 'help']);
    for (const g of groups) for (const p of g.panels) expect(FOOT_PANELS).not.toContain(p);
  });

  it('respects ADMIN_ONLY filtering for a non-admin', () => {
    const { groups } = buildNavModel(ALL_PANELS, { isAdmin: false, adminOnly: ADMIN_ONLY });
    const flat = groups.flatMap((g) => g.panels);
    for (const p of ADMIN_ONLY) expect(flat).not.toContain(p);
    // Admin group has only admin-only panels except 'debug' (debug stays admin-only via ADMIN_ONLY? no) ...
    // users+governance are admin-only, debug is not — so a non-admin keeps an Admin group with just debug.
    const admin = groups.find((g) => g.id === 'admin');
    expect(admin?.panels).toEqual(['debug']);
    // Workspace/build stay fully visible for everyone.
    expect(groups.find((g) => g.id === 'workspace')?.panels).toEqual(['chat', 'sessions', 'memory']);
  });

  it('omits empty groups and drops unavailable panels', () => {
    const { groups } = buildNavModel(['chat', 'sessions'], { isAdmin: true, adminOnly: ADMIN_ONLY });
    expect(groups.map((g) => g.id)).toEqual(['workspace']);
    expect(groups[0].panels).toEqual(['chat', 'sessions']);
  });

  it('routes an unmapped panel into the operate group so new panels stay reachable', () => {
    const { groups } = buildNavModel([...ALL_PANELS, 'brandnew'], { isAdmin: true, adminOnly: ADMIN_ONLY });
    expect(groups.find((g) => g.id === 'operate')?.panels).toContain('brandnew');
  });

  it('groupOfPanel locates a panel within the model', () => {
    const model = buildNavModel(ALL_PANELS, { isAdmin: true, adminOnly: ADMIN_ONLY });
    expect(groupOfPanel(model, 'evals')).toBe('insights');
    expect(groupOfPanel(model, 'chat')).toBe('workspace');
    expect(groupOfPanel(model, 'settings')).toBeUndefined(); // foot, not grouped
  });

  it('exposes a stable admin boundary + default-collapsed heavy groups', () => {
    expect(ADMIN_GROUP).toBe('admin');
    expect(DEFAULT_COLLAPSED).toEqual(['insights', 'admin']);
    expect(NAV_GROUPS.map((g) => g.id)).toEqual(['workspace', 'build', 'operate', 'insights', 'admin']);
  });
});

describe('nav collapse persistence', () => {
  it('defaults heavy groups to collapsed and others to open', () => {
    const s = mockStorage();
    expect(isGroupCollapsed('insights', s)).toBe(true);
    expect(isGroupCollapsed('admin', s)).toBe(true);
    expect(isGroupCollapsed('workspace', s)).toBe(false);
    expect(isGroupCollapsed('build', s)).toBe(false);
  });

  it('persists and reads back an explicit state (overriding the default)', () => {
    const s = mockStorage();
    setGroupCollapsed('insights', false, s);
    expect(s.getItem(navCollapseKey('insights'))).toBe('0');
    expect(isGroupCollapsed('insights', s)).toBe(false);
    setGroupCollapsed('workspace', true, s);
    expect(isGroupCollapsed('workspace', s)).toBe(true);
  });

  it('uses the mercury.nav.<group> key convention', () => {
    expect(navCollapseKey('operate')).toBe('mercury.nav.operate');
  });
});

describe('shared settings store', () => {
  it('reads and writes voice toggles as 1/0 under the shared keys', () => {
    const s = mockStorage();
    const settings = createSettings(s);
    expect(settings.autospeak).toBe(false);
    settings.autospeak = true;
    expect(s.getItem(SETTINGS_KEYS.autospeak)).toBe('1');
    expect(settings.autospeak).toBe(true);
    settings.autosend = true;
    expect(s.getItem(SETTINGS_KEYS.autosend)).toBe('1');
  });

  it('shares state across instances over the same storage (chat ↔ settings panel)', () => {
    const s = mockStorage();
    const fromChat = createSettings(s);
    const fromPanel = createSettings(s);
    fromPanel.autospeak = true;
    expect(fromChat.autospeak).toBe(true); // chat panel sees the Settings-panel change
    fromChat.model = 'openai/gpt-4o-mini';
    expect(fromPanel.model).toBe('openai/gpt-4o-mini');
  });

  it('stores chat defaults as strings and clears on empty', () => {
    const s = mockStorage();
    const settings = createSettings(s);
    expect(settings.model).toBe('');
    settings.model = 'anthropic/claude';
    expect(s.getItem(SETTINGS_KEYS.model)).toBe('anthropic/claude');
    settings.model = '';
    expect(s.getItem(SETTINGS_KEYS.model)).toBeNull(); // removed, not stored as empty
  });

  it('keeps legacy localStorage keys so existing preferences survive the refactor', () => {
    expect(SETTINGS_KEYS.theme).toBe('mercury.theme');
    expect(SETTINGS_KEYS.locale).toBe('mercury.locale');
    expect(SETTINGS_KEYS.autospeak).toBe('mercury.voice.autospeak');
    expect(SETTINGS_KEYS.autosend).toBe('mercury.voice.autosend');
  });
});

describe('app wiring (source-level guards for DOM-bound code)', () => {
  const appJs = readFileSync(join(publicJs, 'app.js'), 'utf8');
  const chatJs = readFileSync(join(publicJs, 'chat.js'), 'utf8');
  const indexHtml = readFileSync(join(publicJs, '..', 'index.html'), 'utf8');

  it('registers the unified Settings panel via the lazy-load panel registry', () => {
    // Phase 5: panels are resolved through panel-registry.js and lazy-loaded via dynamic import();
    // app.js no longer statically imports the panel modules.
    const registry = readFileSync(join(publicJs, 'panel-registry.js'), 'utf8');
    expect(registry).toMatch(/settings:\s*\{\s*module:\s*'\.\/panels-settings\.js',\s*export:\s*'renderSettings'/);
    expect(appJs).toContain("from './panel-registry.js'");
  });

  it('renders grouped nav sections instead of a flat list', () => {
    expect(appJs).toContain('buildNavModel');
    expect(appJs).toContain('navSection');
    expect(appJs).toContain('nav-divider');
  });

  it('wires the mobile drawer (hamburger + backdrop)', () => {
    expect(appJs).toMatch(/openDrawer/);
    expect(appJs).toMatch(/closeDrawer/);
    expect(appJs).toContain("$('menu')");
    expect(appJs).toContain("$('backdrop')");
    expect(indexHtml).toContain('id="menu"');
    expect(indexHtml).toContain('id="backdrop"');
    expect(indexHtml).toContain('class="topbar"');
  });

  it('chat panel shares the settings store (no duplicated voice/model state)', () => {
    expect(chatJs).toContain("from './settings.js'");
    expect(chatJs).toContain('const voicePrefs = settings');
  });
});
