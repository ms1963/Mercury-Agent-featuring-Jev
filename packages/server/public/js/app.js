/** Mercury web UI entry: auth screen, navigation, hash router, theme and language switching. */
import { api, apiCached, h, loadLocale, safe, setToken, state, t, translate } from './core.js';
import { ADMIN_ONLY, PANEL_NAMES, panelSpec } from './panel-registry.js';
import { applyTheme } from './settings.js';
import { ADMIN_GROUP, buildNavModel, isGroupCollapsed, setGroupCollapsed } from './nav-groups.js';
import { focusTarget, normalizeDensity, skeletonSpec, visibleArea } from './ui-helpers.js';
import { applyBrandVersion } from './brand-version.js';

const $ = (id) => document.getElementById(id);

function go(name) {
  location.hash = name;
}

// Every script has the same tag in its address, so that an update never mixes old and new files: a content
// network may keep scripts for hours. index.html names this file as `/js/app.js?v=<tag>`, panels are
// loaded below with the same query, and the server passes it on to every plain `import ... from './x.js'`
// (packages/server/src/static-files.ts).
const APP_VERSION = new URL(import.meta.url).searchParams.get('v');
/** Append the app version query to a panel import specifier, preserving any existing query. Returns
 *  the path unchanged when no version is known (e.g. app.js loaded without a ?v=). */
function versionedPath(path, version = APP_VERSION) {
  if (!version) return path;
  return path + (path.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(version);
}

const moduleCache = new Map();
function loadPanelModule(path) {
  if (!moduleCache.has(path)) moduleCache.set(path, import(versionedPath(path)));
  return moduleCache.get(path);
}
let adminCoreMod = null; // set once a core-admin panel (incl. debug) has been lazy-loaded

async function route() {
  const name = location.hash.slice(1) || 'chat';
  if (name !== 'debug') adminCoreMod?.stopDebug?.();
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.panel === name));
  // Auto-expand the group containing the active route so a deep link is never hidden in a collapsed section.
  const active = document.querySelector(`#nav a[data-panel="${name}"]`);
  const grp = active?.closest('.nav-group');
  if (grp?.classList.contains('collapsed')) {
    grp.classList.remove('collapsed');
    setGroupCollapsed(grp.dataset.group, false, localStorage);
  }
  closeDrawer();
  const view = $('view');
  // Show a skeleton while the panel module is fetched/parsed on first navigation.
  view.replaceChildren(h('div.skeleton', {}, skeletonSpec(4).map((s) => h('div.skeleton-line', { style: `width:${s.width}` }))));
  const spec = panelSpec(name);
  const mod = await loadPanelModule(spec.module);
  if (spec.module === './panels-admin-core.js') adminCoreMod = mod;
  const render = mod[spec.export] ?? (await loadPanelModule('./chat.js')).renderChat;
  view.replaceChildren();
  await safe(render)(view, go);
  // a11y: move focus to the new panel heading (or the main container) so screen readers announce it.
  const heading = view.querySelector('h2');
  if (focusTarget(!!heading) === 'heading') { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
  else view.focus({ preventScroll: true });
}

/** One entry of the menu. */
const navLink = (p) => h('a', { href: `#${p}`, 'data-panel': p }, t(`nav.${p}`));

/** Build one collapsible section (header + links). Divider/label for the Admin privilege boundary. */
function navSection(group) {
  const collapsed = isGroupCollapsed(group.id, localStorage);
  const links = group.panels.map(navLink);
  const caret = h('span.caret', { 'aria-hidden': 'true' }, '▸');
  const head = h('button.nav-group-head', { type: 'button' }, caret, h('span', {}, t(`nav.groups.${group.id}`)));
  const items = h('div.nav-group-items', {}, links);
  const section = h(`div.nav-group${collapsed ? '.collapsed' : ''}`, { 'data-group': group.id }, head, items);
  head.onclick = () => {
    const next = !section.classList.contains('collapsed');
    section.classList.toggle('collapsed', next);
    setGroupCollapsed(group.id, next, localStorage);
  };
  return section;
}

function buildNav() {
  const model = buildNavModel(PANEL_NAMES, { isAdmin: state.user?.role === 'admin', adminOnly: ADMIN_ONLY });
  const nodes = [];
  for (const group of model.groups) {
    if (group.id === ADMIN_GROUP) nodes.push(h('div.nav-divider', { role: 'separator' })); // the group head below carries the name
    nodes.push(navSection(group));
  }
  if (model.foot.length) {
    nodes.push(h('div.nav-foot', {}, model.foot.map(navLink)));
  }
  $('nav').replaceChildren(...nodes);
}

// ---- mobile slide-over drawer ----------------------------------------------
function openDrawer() {
  $('shell')?.querySelector('.sidebar')?.classList.add('open');
  $('backdrop')?.classList.remove('hidden');
}
function closeDrawer() {
  $('shell')?.querySelector('.sidebar')?.classList.remove('open');
  $('backdrop')?.classList.add('hidden');
}

async function showShell() {
  const me = await api('/api/auth/me');
  state.user = me.user;
  $('auth').classList.add('hidden');
  $('shell').classList.remove('hidden');
  $('whoami').textContent = `${me.user.username} (${me.user.role})`;
  buildNav();
  await route();
}

async function showAuth() {
  const status = await api('/api/auth/status');
  let mode = status.users === 0 ? 'register' : 'login';
  const form = $('auth-form');
  const apply = () => {
    $('auth-submit').textContent = t(mode === 'login' ? 'auth.login' : 'auth.register');
    $('auth-switch').textContent = t(mode === 'login' ? 'auth.switchToRegister' : 'auth.switchToLogin');
    $('auth-switch').classList.toggle('hidden', !status.allowRegistration);
    $('auth-hint').classList.toggle('hidden', status.users !== 0);
  };
  $('auth-switch').onclick = (e) => (e.preventDefault(), (mode = mode === 'login' ? 'register' : 'login'), apply());
  form.onsubmit = async (e) => {
    e.preventDefault();
    $('auth-error').textContent = '';
    try {
      const r = await api(`/api/auth/${mode}`, { body: { username: form.username.value, password: form.password.value } });
      setToken(r.token);
      await showShell();
    } catch (err) {
      $('auth-error').textContent = `${t('auth.failed')}: ${err.message}`;
    }
  };
  $('auth').classList.remove('hidden');
  apply();
}

function setTheme(theme) {
  applyTheme(theme);
}

function applyDensity(d) { document.documentElement.dataset.density = normalizeDensity(d); }

/** Keep the whole interface inside the visible part of the window while a keyboard is open. */
function followVisibleArea() {
  const fit = () => {
    const area = visibleArea(window.visualViewport, window.innerHeight);
    const css = document.documentElement.style;
    for (const [name, value] of [['--app-top', area?.top], ['--app-height', area?.height]]) {
      if (value === undefined) css.removeProperty(name);
      else css.setProperty(name, `${value}px`);
    }
  };
  for (const event of ['resize', 'scroll']) window.visualViewport?.addEventListener(event, fit);
}

async function init() {
  followVisibleArea();
  applyDensity(localStorage.getItem('mercury.density'));
  setTheme(localStorage.getItem('mercury.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  $('theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  $('menu')?.addEventListener('click', openDrawer);
  $('backdrop')?.addEventListener('click', closeDrawer);
  const { locales } = await apiCached('/api/i18n');
  const sel = $('locale');
  sel.replaceChildren(...locales.map((l) => h('option', { value: l, selected: l === state.locale }, l.toUpperCase())));
  sel.onchange = async () => {
    await loadLocale(sel.value);
    if (state.user) (buildNav(), route());
  };
  await loadLocale(locales.includes(state.locale) ? state.locale : 'en');
  translate(document);
  // Show the running version beside the app name (e.g. "Mercury 3.6.0"). Public /health, so it works
  // pre-auth too. Must run AFTER translate() (which sets the app.name span) — the version lives in a
  // separate [data-app-version] sibling translate() never touches. Never throws → boot is safe.
  await applyBrandVersion(document);
  $('logout').onclick = () => (setToken(''), location.reload());
  window.addEventListener('hashchange', route);
  if (state.token) {
    try {
      return await showShell();
    } catch {
      setToken('');
    }
  }
  await showAuth();
}

init();
