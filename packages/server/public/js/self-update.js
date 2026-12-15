/**
 * Self-update client helpers (§2bg).
 *
 * The Settings panel's "Updates" area shows the running vs latest version and, for admins, an
 * "Update to vX.Y.Z" button that triggers the server-side self-update and polls its progress. As with
 * update-check.js, the PURE, DOM-free logic lives here so it can be unit-tested under the plain Node
 * test env: nothing here touches document/window, and every server call goes through an injected
 * `apiFn`. The DOM-bound wiring lives in panels-settings.js and is covered by source-level guards.
 */

const PHASE_KEYS = {
  idle: ['update.phaseIdle', 'No update in progress.'],
  queued: ['update.phaseQueued', 'Update queued…'],
  fetching: ['update.phaseFetching', 'Fetching the latest release…'],
  checkout: ['update.phaseCheckout', 'Switching to the new version…'],
  installing: ['update.phaseInstalling', 'Installing dependencies…'],
  building: ['update.phaseBuilding', 'Building…'],
  restarting: ['update.phaseRestarting', 'Restarting Mercury…'],
  done: ['update.phaseDone', 'Update complete.'],
  error: ['update.phaseError', 'Update failed.'],
};

/** Ask the server for version status. Never throws: returns a safe default on any failure. */
export async function fetchVersionStatus(apiFn) {
  try {
    const s = await apiFn('/api/update/status');
    return s && typeof s === 'object' ? s : { current: '', latest: null, updateAvailable: false, lastChecked: 0 };
  } catch {
    return { current: '', latest: null, updateAvailable: false, lastChecked: 0 };
  }
}

/** Ask the server for update progress. Never throws: returns a safe idle default on any failure. */
export async function fetchUpdateProgress(apiFn) {
  try {
    const p = await apiFn('/api/update/progress');
    return p && typeof p === 'object' ? p : { phase: 'idle', tag: null, done: true, ok: true };
  } catch {
    return { phase: 'idle', tag: null, done: true, ok: true };
  }
}

/** Trigger the update (POST /api/update). Never throws: returns `{ started, error? }`. */
export async function triggerUpdate(apiFn) {
  try {
    const r = await apiFn('/api/update', { body: {} });
    return r && typeof r === 'object' ? r : { started: false };
  } catch (err) {
    return { started: false, error: err && err.message ? String(err.message) : 'request failed' };
  }
}

/** Pure: is an update available for this status object? */
export function isUpdateAvailable(status) {
  return !!(status && status.updateAvailable === true && status.latest);
}

/** Pure: the version summary line, e.g. "Current: 5.8.0 · Latest: 5.9.0". */
export function formatVersionLine(status, t) {
  const s = status || {};
  const cur = s.current || '—';
  const latest = s.latest || (s.latest === null ? t('update.unknown', 'unknown') : '—');
  const sub = (str, vars) => String(str).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  return sub(t('update.versions', 'Current: {current} · Latest: {latest}'), { current: cur, latest });
}

/** Pure: the button label. "Update to vX.Y.Z" when behind, else the up-to-date hint. */
export function updateButtonLabel(status, t) {
  const s = status || {};
  const sub = (str, vars) => String(str).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  if (isUpdateAvailable(s)) return sub(t('update.button', 'Update to v{latest}'), { latest: s.latest });
  return t('update.upToDate', 'You are on the latest version.');
}

/** Pure: map a progress record to a human message using `t(key, fallback)`. */
export function formatProgressMessage(progress, t) {
  const p = progress || {};
  const phase = PHASE_KEYS[p.phase] ? p.phase : 'idle';
  const base = t(PHASE_KEYS[phase][0], PHASE_KEYS[phase][1]);
  if (p.message && (phase === 'done' || phase === 'error')) return `${base} ${p.message}`;
  return base;
}
