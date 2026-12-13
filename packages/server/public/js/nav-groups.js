/**
 * Sidebar navigation grouping — a pure, dependency-free model (no DOM, no storage) so the
 * grouping/ordering/admin-filtering logic can be unit-tested directly. app.js renders this
 * model into collapsible sections; tests import these helpers as-is.
 */

/** Ordered groups mapping the flat PANELS map into labelled sections (i18n key `nav.groups.<id>`). */
export const NAV_GROUPS = [
  { id: 'workspace', panels: ['chat', 'sessions', 'memory'] },
  { id: 'build', panels: ['skills', 'tools', 'workflows', 'selfextend', 'bundles', 'teams'] },
  { id: 'operate', panels: ['runs', 'scheduler', 'integrations', 'models', 'llm', 'proactive', 'reflections'] },
  { id: 'insights', panels: ['evals', 'learning', 'distill', 'replay', 'verification', 'reliability'] },
  { id: 'admin', panels: ['users', 'governance', 'debug'] },
];

/** Panels pinned to the sidebar foot rather than any group. */
export const FOOT_PANELS = ['settings', 'account', 'help'];

/** The visually-separated privilege boundary group (gets a divider + label in the UI). */
export const ADMIN_GROUP = 'admin';

/** Heavy groups collapsed by default until the user expands them (persisted thereafter). */
export const DEFAULT_COLLAPSED = ['insights', 'admin'];

/** localStorage key for a group's open/closed state (mirrors the `mercury.theme` convention). */
export const navCollapseKey = (id) => `mercury.nav.${id}`;

/**
 * Build the grouped navigation model from the available panel keys.
 * - Drops panels not present in `panelKeys` and foot-pinned panels.
 * - Applies ADMIN_ONLY filtering unless `isAdmin`.
 * - Preserves NAV_GROUPS order; omits empty groups.
 * - Any available non-foot panel not placed by the static map lands in `operate` (sensible default),
 *   keeping new panels reachable even before this file is updated.
 * Returns `{ groups: [{id, panels}], foot: [panelKey] }`.
 */
export function buildNavModel(panelKeys, { isAdmin = false, adminOnly = new Set() } = {}) {
  const available = new Set(panelKeys);
  const allowed = (p) => available.has(p) && !FOOT_PANELS.includes(p) && (isAdmin || !adminOnly.has(p));
  const placed = new Set();
  const groups = [];
  for (const g of NAV_GROUPS) {
    const panels = g.panels.filter(allowed);
    panels.forEach((p) => placed.add(p));
    if (panels.length) groups.push({ id: g.id, panels });
  }
  const leftovers = panelKeys.filter((p) => allowed(p) && !placed.has(p));
  if (leftovers.length) {
    const operate = groups.find((g) => g.id === 'operate');
    if (operate) operate.panels.push(...leftovers);
    else groups.push({ id: 'operate', panels: leftovers });
  }
  const foot = FOOT_PANELS.filter((p) => available.has(p) && (isAdmin || !adminOnly.has(p)));
  return { groups, foot };
}

/** Is a group collapsed? Defaults come from DEFAULT_COLLAPSED until the user sets a preference. */
export function isGroupCollapsed(id, storage) {
  const v = storage?.getItem(navCollapseKey(id));
  if (v === null || v === undefined) return DEFAULT_COLLAPSED.includes(id);
  return v === '1';
}

/** Persist a group's collapsed state. */
export function setGroupCollapsed(id, collapsed, storage) {
  storage?.setItem(navCollapseKey(id), collapsed ? '1' : '0');
}

/** Find which group a panel belongs to in the model (used to auto-expand the active route's group). */
export function groupOfPanel(model, panel) {
  return model.groups.find((g) => g.panels.includes(panel))?.id;
}
