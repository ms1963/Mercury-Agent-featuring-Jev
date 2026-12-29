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

// ---- inline icons -----------------------------------------------------------
/** One line drawing: 24x24 grid, drawn with the text colour, invisible to screen readers. */
const line = (body) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const p = (d) => line(`<path d="${d}"/>`);

const THUMB = 'M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7 11l4-7.4a1.9 1.9 0 0 1 3.4 1.6L13.5 9H18a2 2 0 0 1 2 2.4l-1.3 7A2 2 0 0 1 16.7 20H7';
const SLIDERS = '<path d="M4 7.5h9M18 7.5h2M4 16.5h2M11 16.5h9"/><circle cx="15.5" cy="7.5" r="2.3"/><circle cx="8.5" cy="16.5" r="2.3"/>';

/** The icon set of the interface (instead of emoji, which look different on every device). */
export const ICONS = {
  // Chat and general actions
  menu: p('M4 6.5h16M4 12h16M4 17.5h16'),
  theme: p('M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.8 6.8 0 0 0 9.7 9.7z'),
  send: p('M12 19V5M5.5 11.5 12 5l6.5 6.5'),
  stop: line('<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>'),
  plus: p('M12 5v14M5 12h14'),
  close: p('M6 6l12 12M18 6 6 18'),
  check: p('M5 12.8l4.4 4.4L19 7.4'),
  copy: line('<rect x="9" y="9" width="11.5" height="11.5" rx="2.2"/><path d="M5.5 15H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h8.5A1.5 1.5 0 0 1 15 5v.5"/>'),
  regenerate: p('M20 4.5V10h-5.5M19.6 10A8 8 0 1 0 20 14'),
  edit: p('M4 20l1.1-4.4L15.8 4.9a1.6 1.6 0 0 1 2.3 0l1 1a1.6 1.6 0 0 1 0 2.3L8.4 18.9zM13.8 7l3.2 3.2'),
  trash: p('M4 7h16M9 7V4.5h6V7M6.2 7l.9 12.5h9.8L17.8 7M10 11v5M14 11v5'),
  attach: p('M20 11.6l-8.3 8.2a5 5 0 0 1-7.1-7L13 4.5a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.2a1.7 1.7 0 0 1-2.4-2.3l7.6-7.5'),
  mic: line('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>'),
  speaker: p('M11 5 6.5 9H3.5v6h3l4.5 4zM15 9.2a4 4 0 0 1 0 5.6M17.8 6.4a8 8 0 0 1 0 11.2'),
  mute: p('M11 5 6.5 9H3.5v6h3l4.5 4zM16 9.6l4.8 4.8M20.8 9.6 16 14.4'),
  autosend: p('M4 12h11.5M11 7.2l4.8 4.8-4.8 4.8M20 5v14'),
  good: p(THUMB),
  bad: line(`<path transform="rotate(180 12 12)" d="${THUMB}"/>`),
  sliders: line(SLIDERS),
  spark: p('M12 3.5l2 6.5 6.5 2-6.5 2-2 6.5-2-6.5L3.5 12l6.5-2z'),
  download: p('M12 4v11M7 10.5l5 5 5-5M4.5 19.5h15'),
  shield: p('M12 3l7.5 2.8v5.7c0 4.8-3.2 7.9-7.5 9.5-4.3-1.6-7.5-4.7-7.5-9.5V5.8z'),
  chevron: p('M9.5 6l6 6-6 6'),
  logout: p('M10 4.5H5.5v15H10M15 8l4 4-4 4M19 12H9.5'),
  history: p('M4 4.5V10h5.5M4.4 10a8.2 8.2 0 1 1-.2 3.6M12 8v4.3l3 1.8'),
  // Panels in the menu
  chat: p('M20 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3v3.6L11.6 17H20a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1z'),
  sessions: p('M8.5 6H20M8.5 12H20M8.5 18H20M4 6h.01M4 12h.01M4 18h.01'),
  memory: p('M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'),
  skills: p('M13 2.8 4.5 13.6H11l-1 7.6 8.5-10.8H12z'),
  tools: p('M20.4 7.2a5.3 5.3 0 0 1-7 6.6l-6.5 6.4a2.2 2.2 0 0 1-3.1-3.1l6.4-6.5a5.3 5.3 0 0 1 6.6-7L13.6 6.8l.4 3.2 3.2.4z'),
  workflows: line('<rect x="3" y="3.5" width="7" height="6" rx="1.5"/><rect x="14" y="14.5" width="7" height="6" rx="1.5"/><path d="M6.5 9.5v5a3 3 0 0 0 3 3H14"/>'),
  selfextend: line('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8.2v7.6M8.2 12h7.6"/>'),
  bundles: p('M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10'),
  teams: line('<circle cx="9" cy="8.2" r="3.4"/><path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0M16 5a3.4 3.4 0 0 1 0 6.4M17.8 14.2a6.2 6.2 0 0 1 3.4 5.3"/>'),
  runs: line('<circle cx="12" cy="12" r="8.7"/><path d="M10.2 8.6v6.8l5.4-3.4z"/>'),
  scheduler: line('<rect x="4" y="5" width="16" height="15.5" rx="2"/><path d="M4 10h16M8 3v4M16 3v4M12 13v3l2 1"/>'),
  integrations: p('M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4'),
  models: p('M4.2 17.5a9 9 0 1 1 15.6 0M12 14l4-5M12 14h.01'),
  llm: line('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5"/>'),
  proactive: p('M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 1.8H4.2zM10 21h4'),
  reflections: p('M9 17.8h6M10 21h4M8.4 14.6a6 6 0 1 1 7.2 0c-.5.5-.7 1.2-.7 3.2H9.1c0-2-.2-2.7-.7-3.2z'),
  evals: p('M4 6.2l1.4 1.4L8 5M4 12.2l1.4 1.4L8 11M4 18.2l1.4 1.4L8 17M12 6h8M12 12h8M12 18h8'),
  learning: p('M2 9.2 12 4.5l10 4.7-10 4.7zM6.2 11.3v4.6c2 2.3 9.6 2.3 11.6 0v-4.6M22 9.2v5'),
  distill: p('M9 3h6M10 3v6.2l-5.3 9A1.7 1.7 0 0 0 6.2 21h11.6a1.7 1.7 0 0 0 1.5-2.8L14 9.2V3M7.3 15h9.4'),
  replay: p('M4 4.5V10h5.5M4.4 10a8.2 8.2 0 1 1-.2 3.6M10.5 9v6l4.5-3z'),
  verification: p('M12 3l7.5 2.8v5.7c0 4.8-3.2 7.9-7.5 9.5-4.3-1.6-7.5-4.7-7.5-9.5V5.8zM8.8 12l2.2 2.2 4.2-4.3'),
  reliability: p('M3 12h4l3-7.5 4 15 3-7.5h4'),
  users: line('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>'),
  governance: p('M12 3.5v17M7.5 20.5h9M5 7h14M5 7l-2.8 7a2.9 2.9 0 0 0 5.6 0zM19 7l-2.8 7a2.9 2.9 0 0 0 5.6 0z'),
  debug: line('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  settings: line(SLIDERS),
  account: line('<circle cx="8" cy="15.5" r="4"/><path d="M11 12.5 20 3.5M16 7.5l3 3"/>'),
  help: line('<circle cx="12" cy="12" r="8.7"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.7M12 16.4h.01"/>'),
};

/** Return the inline SVG markup for a named icon, or '' when unknown. */
export function icon(name) {
  return Object.hasOwn(ICONS, name) ? ICONS[name] : '';
}
