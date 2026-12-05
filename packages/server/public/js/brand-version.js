/**
 * Brand version wiring (§2ae).
 *
 * The app name "Mercury" in the UI (sidebar h1 top-left, the header brand-sm, and the auth-screen
 * brand) is always shown accompanied by the running product version, e.g. "Mercury 3.6.0". The
 * version is read from the public, unauthenticated `GET /health` endpoint so it renders on the auth
 * screen too (pre-login), and it matches the GitHub release tag (package.json version).
 *
 * This module is deliberately DOM-free and dependency-free: `setBrandVersion` takes any root with a
 * `querySelectorAll` and populates every `[data-app-version]` sibling of an `app.name` span, and
 * `fetchVersion` takes an injectable fetch. Keeping the logic pure (no `document`/`window` at module
 * load) lets it be unit-tested under the plain Node test env, like the other web-UI helper modules.
 *
 * IMPORTANT: the version is NOT appended inside the `[data-i18n="app.name"]` span — core.js
 * `translate(root)` overwrites every `[data-i18n]` element's textContent on boot and on locale
 * change, which would clobber it. The version lives in a SEPARATE sibling `[data-app-version]` span
 * (no `data-i18n`), so translate() never touches it.
 */

/** Read the product version from the public `/health` endpoint. Never throws: returns '' on any
 *  failure (network error, non-OK status, missing/`'unknown'` version) so boot is never broken and
 *  the brand simply reads "Mercury". */
export async function fetchVersion(fetchFn = fetch) {
  try {
    const res = await fetchFn('/health', { headers: { accept: 'application/json' } });
    if (!res || !res.ok) return '';
    const body = await res.json();
    const v = body && typeof body.version === 'string' ? body.version.trim() : '';
    return v && v !== 'unknown' ? v : '';
  } catch {
    return '';
  }
}

/** Populate every `[data-app-version]` element under `root` with the version string (bare, e.g.
 *  "3.6.0"). The HTML places a single literal space between the app-name span and the version span,
 *  so the rendered brand reads exactly "Mercury 3.6.0". A blank version leaves the brand as
 *  "Mercury". Returns the text that was set. */
export function setBrandVersion(root, version) {
  const text = version ? String(version) : '';
  root.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = text;
  });
  return text;
}

/** Convenience: fetch the version from `/health` and show it beside every brand name. Never throws;
 *  on failure the brand stays "Mercury". Call AFTER `translate(root)` (so the app.name span already
 *  holds "Mercury"). Returns the version string that was applied (''=unavailable). */
export async function applyBrandVersion(root, fetchFn = fetch) {
  const version = await fetchVersion(fetchFn);
  setBrandVersion(root, version);
  return version;
}
