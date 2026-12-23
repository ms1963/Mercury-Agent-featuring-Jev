/**
 * Update-check client helpers (§2af).
 *
 * The Settings panel's "Check for updates" button asks the authenticated server route
 * `GET /api/version/latest` whether the running Mercury version is the latest released version, and
 * renders a human message. This module holds the PURE, DOM-free, dependency-free logic so it can be
 * unit-tested under the plain Node test env (like brand-version.js): it imports nothing that touches
 * `document`/`window` at load, and the API call goes through an injected `apiFn`. The DOM-bound
 * wiring lives in panels-settings.js and is covered by source-level guards.
 */

/**
 * Ask the server for the update status. Never throws: returns a safe default
 * `{ current: '', latest: null, upToDate: null, url: '' }` on any failure. `apiFn` is injected (the
 * caller passes the real authenticated `api` helper from core.js); keeping it a parameter means this
 * module stays import-safe without statically importing core.js (which touches document at load).
 * `refresh: true` makes the server ask again instead of answering from its five-minute cache.
 */
export async function fetchUpdateStatus(apiFn, { refresh = false } = {}) {
  try {
    const status = await apiFn(refresh ? '/api/version/latest?refresh=1' : '/api/version/latest');
    return status && typeof status === 'object'
      ? status
      : { current: '', latest: null, upToDate: null, url: '' };
  } catch {
    return { current: '', latest: null, upToDate: null, url: '' };
  }
}

/**
 * Pure: compose the user-facing message from a status object and a translator `t(key, fallback)`.
 * Does its own `{var}` substitution so callers need only the two-arg translator.
 *  - upToDate === true  → settings.updateLatest with {version} = latest || current
 *  - upToDate === false → settings.updateAvailable with {latest} and {current}
 *  - otherwise (null)   → settings.updateUnavailable, followed by the reason when the server gave one
 */
export function formatUpdateMessage(status, t) {
  const s = status || {};
  const sub = (str, vars) =>
    String(str).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  if (s.upToDate === true) {
    return sub(t('settings.updateLatest', "You're running the latest Mercury ({version})."), {
      version: s.latest || s.current || '',
    });
  }
  if (s.upToDate === false) {
    return sub(t('settings.updateAvailable', "Update available: {latest} — you're running {current}."), {
      latest: s.latest || '',
      current: s.current || '',
    });
  }
  const failed = t('settings.updateUnavailable', "Couldn't check for updates right now. Please try again later.");
  return s.error ? `${failed} (${s.error})` : failed;
}
