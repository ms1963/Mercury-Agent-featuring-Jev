/** Mercury web UI entry: auth screen, navigation, hash router, theme and language switching. */
import { api, h, loadLocale, safe, setToken, state, t, translate } from './core.js';
import { renderChat } from './chat.js';
import { renderMemory, renderRuns, renderSessions, renderSkills, renderTools, renderWorkflows } from './panels-work.js';
import { renderAccount, renderBundles, renderDebug, renderDistill, renderEvals, renderGovernance, renderHelp, renderIntegrations, renderLearning, renderModels, renderProactive, renderReflections, renderReliability, renderReplay, renderScheduler, renderSelfExtend, renderTeams, renderUsers, renderVerification, stopDebug } from './panels-admin.js';
import { renderSettings } from './panels-settings.js';
import { applyTheme } from './settings.js';
import { ADMIN_GROUP, buildNavModel, isGroupCollapsed, setGroupCollapsed } from './nav-groups.js';
import { focusTarget, normalizeDensity } from './ui-helpers.js';

const PANELS = {
  chat: renderChat, sessions: renderSessions, runs: renderRuns, workflows: renderWorkflows, memory: renderMemory, skills: renderSkills,
  tools: renderTools, scheduler: renderScheduler, integrations: renderIntegrations, models: renderModels,
  verification: renderVerification, reliability: renderReliability, learning: renderLearning, distill: renderDistill, replay: renderReplay, proactive: renderProactive,
  evals: renderEvals, bundles: renderBundles, teams: renderTeams, selfextend: renderSelfExtend,
  governance: renderGovernance, users: renderUsers, debug: renderDebug, reflections: renderReflections, help: renderHelp, account: renderAccount, settings: renderSettings,
};
const ADMIN_ONLY = new Set(['users', 'governance', 'verification', 'reliability', 'learning', 'distill', 'replay', 'proactive', 'evals', 'bundles', 'teams', 'selfextend']);
const $ = (id) => document.getElementById(id);

function go(name) {
  location.hash = name;
}

async function route() {
  const name = location.hash.slice(1) || 'chat';
  const render = PANELS[name] ?? renderChat;
  if (name !== 'debug') stopDebug();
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
  view.replaceChildren();
  await safe(render)(view, go);
  // a11y: move focus to the new panel heading (or the main container) so screen readers announce it.
  const heading = view.querySelector('h2');
  if (focusTarget(!!heading) === 'heading') { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
  else view.focus({ preventScroll: true });
}

/** Build one collapsible section (header + links). Divider/label for the Admin privilege boundary. */
function navSection(group) {
  const collapsed = isGroupCollapsed(group.id, localStorage);
  const links = group.panels.map((p) => h('a', { href: `#${p}`, 'data-panel': p }, t(`nav.${p}`)));
  const caret = h('span.caret', {}, '▸');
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
  const model = buildNavModel(Object.keys(PANELS), { isAdmin: state.user?.role === 'admin', adminOnly: ADMIN_ONLY });
  const nodes = [];
  for (const group of model.groups) {
    if (group.id === ADMIN_GROUP) nodes.push(h('div.nav-divider', {}, t(`nav.groups.${ADMIN_GROUP}`)));
    nodes.push(navSection(group));
  }
  if (model.foot.length) {
    nodes.push(h('div.nav-foot', {}, model.foot.map((p) => h('a', { href: `#${p}`, 'data-panel': p }, t(`nav.${p}`)))));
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

async function init() {
  applyDensity(localStorage.getItem('mercury.density'));
  setTheme(localStorage.getItem('mercury.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  $('theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  $('menu')?.addEventListener('click', openDrawer);
  $('backdrop')?.addEventListener('click', closeDrawer);
  const { locales } = await api('/api/i18n');
  const sel = $('locale');
  sel.replaceChildren(...locales.map((l) => h('option', { value: l, selected: l === state.locale }, l.toUpperCase())));
  sel.onchange = async () => {
    await loadLocale(sel.value);
    if (state.user) (buildNav(), route());
  };
  await loadLocale(locales.includes(state.locale) ? state.locale : 'en');
  translate(document);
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
