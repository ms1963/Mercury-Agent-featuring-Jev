/** Shared helpers: REST client, SSE-over-fetch, i18n, DOM building, toasts, tiny Markdown. */

// esc() and markdown() live in the DOM-free markdown.js so they stay unit-testable; re-export here
// so existing `import { markdown, esc } from './core.js'` call sites keep working unchanged.
export { esc, markdown } from './markdown.js';
// Pure, DOM-free interaction helpers (schema→form, value coercion, toast-variant model). Imported
// locally AND re-exported: toast() below calls toastVariant()/toastVariantClass() in this module's
// scope, so a bare `export … from` (which creates no local binding) made those calls throw
// ReferenceError — aborting toast() and the reload()/load() that follows it in action handlers, so
// the view never refreshed after a button press. Import binds them locally; the re-export keeps
// panels' `import { ... } from './core.js'` working. The DOM-bound modal/confirm/prompt live in modal.js.
import { TOAST_VARIANTS, toastVariant, toastVariantClass, schemaToFields, buildToolArgs, needsJsonFallback } from './modal-helpers.js';
export { TOAST_VARIANTS, toastVariant, toastVariantClass, schemaToFields, buildToolArgs, needsJsonFallback };
import { makeCache, cachedGet, CATALOG_TTL } from './cache.js';
export { CATALOG_TTL } from './cache.js';

// Shared client-side cache for catalog-style GETs (models / tools / locales). Any successful
// mutating (non-GET) call under a catalog prefix busts that entry (see api() below) — a clear,
// automatic invalidation story that never caches per-session or mutating data.
export const catalogCache = makeCache();
const CATALOG_PREFIXES = ['/api/models', '/api/tools', '/api/i18n'];
/** Cached catalog GET: returns the fresh cached value or fetches, stores and returns it. */
export async function apiCached(path, ttl = CATALOG_TTL) {
  return cachedGet(catalogCache, path, () => api(path), ttl);
}
/** Explicitly drop one catalog entry (or clear all when no path is given). */
export function invalidateCatalog(path) {
  if (path) catalogCache.invalidate(path);
  else catalogCache.clear();
}

export const state = { token: localStorage.getItem('mercury.token') || '', user: null, catalog: {}, locale: localStorage.getItem('mercury.locale') || 'en' };

export function setToken(token) {
  state.token = token || '';
  if (token) localStorage.setItem('mercury.token', token);
  else localStorage.removeItem('mercury.token');
}

/** JSON API call. `body` may be an object (JSON), a Blob/File (raw upload) or undefined. */
export async function api(path, { method, body, raw = false } = {}) {
  const headers = {};
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  let payload;
  if (body instanceof Blob) {
    payload = body;
    headers['content-type'] = body.type || 'application/octet-stream';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  const res = await fetch(path, { method: method || (body !== undefined ? 'POST' : 'GET'), headers, body: payload });
  if (res.status === 401 && state.token) {
    setToken('');
    location.reload();
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    const e = new Error(err.error || err.message || `HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  const usedMethod = method || (body !== undefined ? 'POST' : 'GET');
  if (usedMethod !== 'GET') for (const p of CATALOG_PREFIXES) if (path.startsWith(p)) catalogCache.invalidate(p);
  if (raw) return res;
  return res.headers.get('content-type')?.includes('json') ? res.json() : res.text();
}

/** POST and read a server-sent-event stream; calls onEvent(type, data) per event. */
export async function stream(path, body, onEvent, signal) {
  const res = await fetch(path, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const type = /^event: (.*)$/m.exec(chunk)?.[1];
      const data = /^data: (.*)$/m.exec(chunk)?.[1];
      if (type && data) onEvent(type, JSON.parse(data));
    }
  }
}

// ---- i18n -----------------------------------------------------------------
export async function loadLocale(locale) {
  state.locale = locale;
  localStorage.setItem('mercury.locale', locale);
  state.catalog = await apiCached(`/api/i18n/${locale}`).catch(() => ({}));
  document.documentElement.lang = locale;
  translate(document);
}
export function t(key, fallback) {
  const v = key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), state.catalog);
  return typeof v === 'string' ? v : fallback ?? key.split('.').pop();
}
/** Column heads and states are short English words in the code; the catalog may hold them in the user's language. */
export const word = (group, text) => (typeof text === 'string' && state.catalog?.[group]?.[text]) || text;
export function translate(root) {
  root.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n, el.textContent)));
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => (el.placeholder = t(el.dataset.i18nPlaceholder)));
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
    if (el.title) el.title = t(el.dataset.i18nAria);
  });
}

// ---- DOM --------------------------------------------------------------------
/** h('button.primary', { onclick }, 'text', child, ...) */
export function h(sel, attrs = {}, ...children) {
  const [tag, ...classes] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/**
 * Show a toast. Back-compat: `toast(msg)` and `toast(msg, true)` (error) still work. The second arg
 * may also be an options object: { variant: 'success'|'error'|'info', undo, undoLabel, duration }.
 * When `undo` is a function an Undo button is shown; clicking it runs `undo()` and dismisses.
 */
export function toast(msg, opts = {}) {
  const o = (opts === true || opts === false) ? { variant: toastVariant(opts) } : (opts || {});
  const variant = toastVariant(o.variant);
  const el = document.getElementById('toast');
  el.style.background = '';
  el.className = toastVariantClass(variant);
  clearTimeout(toast.timer);
  const dismiss = () => el.classList.add('hidden');
  if (typeof o.undo === 'function') {
    const undoBtn = h('button.toast-undo', { onclick: () => { clearTimeout(toast.timer); dismiss(); o.undo(); } }, o.undoLabel ?? t('common.undo', 'Undo'));
    el.replaceChildren(h('span.toast-msg', {}, msg), undoBtn);
  } else {
    el.replaceChildren(h('span.toast-msg', {}, msg));
  }
  el.classList.remove('hidden');
  toast.timer = setTimeout(dismiss, o.duration ?? (typeof o.undo === 'function' ? 6000 : 4000));
}

/** Wrap an async UI action: show errors as toasts. */
export const safe = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (err) {
    toast(err.message, true);
  }
};

/** Generic table: cols = [[header, row => value|Node], ...]. */
export function table(rows, cols) {
  if (!rows?.length) return h('p.muted', {}, t('common.empty'));
  // Wrapped in a scroll container so wide tables scroll horizontally on narrow screens instead of overflowing.
  return h('div.table-wrap', {}, h('table', {}, h('thead', {}, h('tr', {}, cols.map(([c]) => h('th', {}, word('columns', c))))), h('tbody', {}, rows.map((r) => h('tr', {}, cols.map(([, f]) => h('td', {}, f(r) ?? '')))))));
}

export const badge = (on, yes = 'on', no = 'off') => h(`span.badge.${on ? 'on' : 'off'}`, {}, word('states', on ? yes : no));
/** The state of an MCP server: connected, disabled, starting, waiting (a variable is not set) or error. */
export const mcpBadge = (s) => {
  const [look, text] = s.connected ? ['on', 'connected'] : s.enabled === false ? ['muted', 'disabled'] : s.connecting ? ['running', 'starting'] : (s.missing ?? s.missingEnv)?.length ? ['queued', 'waiting'] : s.error ? ['failed', 'error'] : ['off', 'offline'];
  return h(`span.badge.${look}`, {}, word('states', text));
};
export const json = (v) => h('pre', {}, typeof v === 'string' ? v : JSON.stringify(v, null, 2));
/** Date and time in the user's format; no-break spaces keep them on one line in a table. */
export const when = (iso) => (iso ? new Date(iso).toLocaleString().replace(/ /g, '\u00a0') : '');
