/**
 * Pure, DOM-free helpers behind the Phase 4 polish & accessibility layer: run/scheduler status→badge
 * variant mapping, a skeleton-loader spec builder, the focus-on-route-change target resolver, the
 * density-toggle value model, and a tiny inline-SVG icon set. No imports from core.js and no
 * document/localStorage access, so the logic is unit-testable directly under the plain Node test env.
 * The DOM-bound wiring (app.js, panels, styles.css) is covered by source-level guards in the tests.
 */

// ---- status semantics -------------------------------------------------------
/** Badge variants that extend the Phase-1 on/off pair for Runs & Scheduler. */
export const STATUS_VARIANTS = ['on', 'off', 'running', 'queued', 'failed'];

/**
 * Normalise an arbitrary run/schedule status string to one of STATUS_VARIANTS. Unknown/empty →
 * 'off' (neutral). Case-insensitive; a handful of common synonyms are folded together.
 */
export function statusVariant(status) {
  const s = String(status ?? '').trim().toLowerCase();
  if (!s) return 'off';
  if (['running', 'active', 'in_progress', 'in-progress', 'started'].includes(s)) return 'running';
  if (['queued', 'pending', 'waiting', 'scheduled'].includes(s)) return 'queued';
  if (['failed', 'error', 'errored', 'cancelled', 'canceled', 'aborted'].includes(s)) return 'failed';
  if (['done', 'ok', 'success', 'succeeded', 'completed', 'complete', 'enabled', 'on'].includes(s)) return 'on';
  if (['off', 'disabled', 'paused', 'stopped', 'idle'].includes(s)) return 'off';
  return 'off';
}

/** CSS class list for a status badge. */
export function statusBadgeClass(status) {
  return `badge ${statusVariant(status)}`;
}

// ---- skeleton loaders -------------------------------------------------------
/**
 * Build a spec for a skeleton placeholder: `lines` bars (optionally of varied widths). Returns a
 * plain descriptor the DOM builder turns into elements; kept pure so width logic is testable.
 */
export function skeletonSpec(lines = 3) {
  const n = Math.max(1, Math.min(12, Math.floor(Number(lines) || 1)));
  // Vary the widths a little so the placeholder reads as content, not a solid block.
  const widths = ['100%', '92%', '80%', '70%', '85%'];
  return Array.from({ length: n }, (_, i) => ({ width: widths[i % widths.length] }));
}

// ---- focus management -------------------------------------------------------
/**
 * Resolve where to move focus after a route change. When the freshly-rendered panel exposes a
 * heading we focus that (screen readers announce the new section); otherwise we focus the main
 * container. Pure: takes a boolean and returns the logical target.
 */
export function focusTarget(hasHeading) {
  return hasHeading ? 'heading' : 'container';
}

// ---- density toggle ---------------------------------------------------------
/** The two density modes for table-heavy admin panels. */
export const DENSITY_VALUES = ['comfortable', 'compact'];

/** Normalise a stored/selected density value; anything unknown → 'comfortable'. */
export function normalizeDensity(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return DENSITY_VALUES.includes(s) ? s : 'comfortable';
}

/** Toggle between the two density modes. */
export function nextDensity(v) {
  return normalizeDensity(v) === 'comfortable' ? 'compact' : 'comfortable';
}

// ---- visible part of the page ------------------------------------------------
/**
 * Where the page can be seen while an on-screen keyboard or its bar covers the bottom. iPadOS then does not
 * make the page smaller but moves it up, and the title bar of the chat leaves the screen. Returns
 * { top, height } in pixels, or null when the whole window is visible or the page is zoomed.
 */
export function visibleArea(viewport, windowHeight) {
  if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return null;
  const top = Math.max(0, Math.round(viewport.pageTop));
  const height = Math.round(viewport.height);
  return top > 0 || windowHeight - height > 1 ? { top, height } : null;
}

// ---- inline icons -----------------------------------------------------------
/** A tiny inline-SVG icon set (stroke-based, currentColor) to replace a few emoji. */
export const ICONS = {
  menu: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>',
  theme: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>',
};

/** Return the inline SVG markup for a named icon, or '' when unknown. */
export function icon(name) {
  return ICONS[name] ?? '';
}
