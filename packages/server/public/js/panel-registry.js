/**
 * Pure, DOM-free panel registry (Phase 5). Maps each route name to the module that exports its
 * render function, so the hash router can lazy-load a panel's module via dynamic import() only when
 * the route is first visited. Also owns the ADMIN_ONLY set. No document/import() here — just data +
 * resolution logic — so it is unit-testable directly.
 */

/** name → { module: relative path, export: render-fn name }. */
export const PANEL_MODULES = {
  chat: { module: './chat.js', export: 'renderChat' },
  sessions: { module: './panels-work.js', export: 'renderSessions' },
  runs: { module: './panels-work.js', export: 'renderRuns' },
  workflows: { module: './panels-work.js', export: 'renderWorkflows' },
  memory: { module: './panels-work.js', export: 'renderMemory' },
  skills: { module: './panels-work.js', export: 'renderSkills' },
  tools: { module: './panels-work.js', export: 'renderTools' },
  scheduler: { module: './panels-admin-core.js', export: 'renderScheduler' },
  integrations: { module: './panels-admin-core.js', export: 'renderIntegrations' },
  models: { module: './panels-admin-core.js', export: 'renderModels' },
  llm: { module: './panels-admin-core.js', export: 'renderLLM' },
  users: { module: './panels-admin-core.js', export: 'renderUsers' },
  debug: { module: './panels-admin-core.js', export: 'renderDebug' },
  reflections: { module: './panels-admin-core.js', export: 'renderReflections' },
  help: { module: './panels-admin-core.js', export: 'renderHelp' },
  account: { module: './panels-admin-core.js', export: 'renderAccount' },
  verification: { module: './panels-admin-advanced.js', export: 'renderVerification' },
  reliability: { module: './panels-admin-advanced.js', export: 'renderReliability' },
  learning: { module: './panels-admin-advanced.js', export: 'renderLearning' },
  distill: { module: './panels-admin-advanced.js', export: 'renderDistill' },
  replay: { module: './panels-admin-advanced.js', export: 'renderReplay' },
  proactive: { module: './panels-admin-advanced.js', export: 'renderProactive' },
  evals: { module: './panels-admin-advanced.js', export: 'renderEvals' },
  bundles: { module: './panels-admin-advanced.js', export: 'renderBundles' },
  teams: { module: './panels-admin-advanced.js', export: 'renderTeams' },
  selfextend: { module: './panels-admin-advanced.js', export: 'renderSelfExtend' },
  governance: { module: './panels-admin-advanced.js', export: 'renderGovernance' },
  settings: { module: './panels-settings.js', export: 'renderSettings' },
};

/** Routes visible only to admins (nav filtering + deep-link guard). */
export const ADMIN_ONLY = new Set([
  'users', 'governance', 'verification', 'reliability', 'learning', 'distill', 'replay', 'proactive',
  'evals', 'bundles', 'teams', 'selfextend', 'llm',
]);

/** All registered route names. */
export const PANEL_NAMES = Object.keys(PANEL_MODULES);

/** Resolve a route to its module spec, falling back to chat for unknown routes. */
export function panelSpec(name) {
  return PANEL_MODULES[name] ?? PANEL_MODULES.chat;
}

/** Whether a route is admin-only. */
export function isAdminOnly(name) {
  return ADMIN_ONLY.has(name);
}

/** Whether the given user (isAdmin flag) may access the route. */
export function canAccess(name, isAdmin) {
  return isAdmin || !ADMIN_ONLY.has(name);
}
