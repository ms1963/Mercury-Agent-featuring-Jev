/**
 * Self-update client helpers (§2bg).
 *
 * The Settings panel's "Updates" area shows the running vs latest version and, for admins, an
 * "Update to vX.Y.Z" button that triggers the server-side self-update and polls its progress. As with
 * update-check.js, the PURE, DOM-free logic lives here so it can be unit-tested under the plain Node
 * test env: nothing here touches document/window, and every server call goes through an injected
 * `apiFn`. The DOM-bound wiring lives in panels-settings.js and is covered by source-level guards.
 *
 * §2bj: a finished update is classified by `progressSeverity` — "success" only when the script
 * actually restarted Mercury, "warning" when the new version is built but still has to be started by
 * hand (`restarted: false`, the message carries the exact step), "error" otherwise. While Mercury is
 * restarting the progress endpoint is unreachable; that is reported as phase "unreachable" (not as
 * "idle/done", which used to end the polling early), and `waitForVersionChange` then polls /health
 * until the new version answers so the panel can reload.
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
  unreachable: ['update.phaseUnreachable', 'Mercury is restarting — waiting for it to come back…'],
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

/**
 * Ask the server for update progress. Never throws. A failed request (the server is down while it
 * restarts, or the proxy answers 502) is reported as `{ phase: 'unreachable', done: false }` so a
 * polling loop keeps waiting instead of stopping early.
 */
export async function fetchUpdateProgress(apiFn) {
  try {
    const p = await apiFn('/api/update/progress');
    return p && typeof p === 'object' ? p : { phase: 'idle', tag: null, done: true, ok: true };
  } catch {
    return { phase: 'unreachable', tag: null, done: false, ok: true, unreachable: true };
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

/**
 * Pure: the package manager that has to do the update, or null when the button can do it (§2cn). winget,
 * Scoop, apt, dnf and zypper need administrator rights or a stopped Mercury, so the panel shows their
 * command. Homebrew is run by the button (`inPlace`).
 */
export function updateByPackageManager(status) {
  const pm = status && status.packageManager;
  return pm && pm.inPlace === false && pm.label && pm.command ? { label: String(pm.label), command: String(pm.command) } : null;
}

/** Pure: the version summary line, e.g. "Current: 5.8.0 · Latest: 5.9.0". */
export function formatVersionLine(status, t) {
  const s = status || {};
  const cur = s.current || '—';
  const latest = s.latest || (s.latest === null ? t('update.unknown', 'unknown') : '—');
  const sub = (str, vars) => String(str).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  return sub(t('update.versions', 'Current: {current} · Latest: {latest}'), { current: cur, latest });
}

/** Pure: the button label. "Update to vX.Y.Z" when behind, the up-to-date hint when current, and a
 *  neutral "no information" while the newest version is not known (never claim "latest" then). */
export function updateButtonLabel(status, t) {
  const s = status || {};
  const sub = (str, vars) => String(str).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  if (isUpdateAvailable(s)) return sub(t('update.button', 'Update to v{latest}'), { latest: s.latest });
  if (!s.latest) return t('update.buttonUnknown', 'Newest version not known');
  return t('update.upToDate', 'You are on the latest version.');
}

/** Pure: is an update running on the server right now (the panel then picks up its progress)? */
export function isUpdateInProgress(progress) {
  const p = progress || {};
  return p.done === false && p.phase !== 'idle' && p.phase !== 'unreachable';
}

/** Pure: did a finished update build the new version but NOT restart Mercury (manual step needed)? */
export function needsManualRestart(progress) {
  const p = progress || {};
  return p.done === true && p.phase === 'done' && p.restarted === false;
}

/**
 * Pure: how to present a progress record — "error" (failed: the script's message says why),
 * "warning" (installed but not restarted, or a restart that failed), "success" (done and restarted)
 * or "info" (still running / waiting).
 */
export function progressSeverity(progress) {
  const p = progress || {};
  if (p.phase === 'error') return 'error';
  if (p.phase === 'done') {
    if (needsManualRestart(p) || p.ok === false) return 'warning';
    return 'success';
  }
  return 'info';
}

/** Pure: map a progress record to a human message using `t(key, fallback)`. */
export function formatProgressMessage(progress, t) {
  const p = progress || {};
  const phase = PHASE_KEYS[p.phase] ? p.phase : 'idle';
  if (phase === 'done' && (needsManualRestart(p) || p.ok === false)) {
    const head = t('update.restartNeeded', 'The new version is installed but not running yet — Mercury must be restarted.');
    return p.message ? `${head} ${p.message}` : head;
  }
  const base = t(PHASE_KEYS[phase][0], PHASE_KEYS[phase][1]);
  if (p.message && (phase === 'done' || phase === 'error')) return `${base} ${p.message}`;
  return base;
}

/**
 * Poll `fetchHealth()` (resolves to the /health JSON) until it reports a version different from
 * `fromVersion`, or `opts.target` (the version being installed). Failed requests (Mercury still down)
 * are tolerated. Never throws. Resolves to `{ changed, version }` — `version` is the last version seen
 * (null if Mercury never answered).
 */
export async function waitForVersionChange(fetchHealth, fromVersion, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 120000;
  const intervalMs = opts.intervalMs ?? 2000;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const deadline = now() + timeoutMs;
  let version = null;
  for (;;) {
    try {
      const h = await fetchHealth();
      if (h && typeof h.version === 'string' && h.version) {
        version = h.version;
        if (version !== fromVersion || (opts.target && version === opts.target)) return { changed: true, version };
      }
    } catch {
      /* still restarting — keep waiting */
    }
    if (now() >= deadline) return { changed: false, version };
    await sleep(intervalMs);
  }
}
