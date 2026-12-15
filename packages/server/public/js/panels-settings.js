/** Unified Settings panel: consolidates theme, locale, voice toggles and chat model defaults —
 *  previously scattered across the sidebar foot and chat header — into one place. All controls
 *  read/write the SAME shared store (settings.js) and reuse the existing locale handler, so there
 *  is no duplicated state. */
import { api, h, loadLocale, safe, state, t, toast , apiCached} from './core.js';
import { applyTheme, settings } from './settings.js';
import { isAdmin } from './panels-common.js';
import { fetchUpdateStatus, formatUpdateMessage } from './update-check.js';
import { fetchVersionStatus, fetchUpdateProgress, triggerUpdate, isUpdateAvailable, formatVersionLine, updateButtonLabel, formatProgressMessage } from './self-update.js';

const card = (title, ...children) => h('div.card', {}, title ? h('h3', {}, title) : null, ...children);
const fieldRow = (label, control) => h('label.settings-row', {}, h('span', {}, label), control);

// Build a typed input for one adapter/integration config value. Returns the element plus a getter
// and a `redacted` flag. Secret values come back masked ('[REDACTED]' / '…[REDACTED:name]…') — those
// render disabled (they live in ~/.mercury/.env) and are never sent back so the mask can't overwrite them.
function settingInput(val) {
  const redacted = val === '[REDACTED]' || (typeof val === 'string' && val.includes('[REDACTED:'));
  if (redacted) {
    const el = h('input', { type: 'text', value: String(val), disabled: true, title: t('settings.secretHint', 'Secret — set in ~/.mercury/.env') });
    return { el, get: () => val, redacted: true };
  }
  if (typeof val === 'boolean') { const el = h('input', { type: 'checkbox', checked: val }); return { el, get: () => el.checked, redacted: false }; }
  if (typeof val === 'number') { const el = h('input', { type: 'number', value: String(val) }); return { el, get: () => Number(el.value), redacted: false }; }
  if (val && typeof val === 'object') { const el = h('textarea', { rows: 3, value: JSON.stringify(val, null, 2) }); return { el, get: () => JSON.parse(el.value), redacted: false, json: true }; }
  const el = h('input', { type: 'text', value: val == null ? '' : String(val) });
  return { el, get: () => el.value, redacted: false };
}

// One editable card per configured adapter/integration. Only non-redacted, changed-able fields are
// sent; the server writes them to config.yaml AND mutates the live config (POST /api/adapters/settings).
function adapterEditor(scope, item) {
  const controls = Object.entries(item.config || {}).map(([k, v]) => ({ k, c: settingInput(v) }));
  const save = safe(async () => {
    const payload = {};
    for (const { k, c } of controls) {
      if (c.redacted) continue;
      try { payload[k] = c.get(); }
      catch { toast(t('settings.badJson', 'Invalid JSON in field "{k}"').replace('{k}', k)); return; }
    }
    await api('/api/adapters/settings', { body: { scope, name: item.name, settings: payload } });
    toast(t('common.saved', 'Saved'));
  });
  return card(item.name,
    item.description ? h('p.small.muted', {}, item.description) : null,
    (item.requiredEnv && item.requiredEnv.length) ? h('p.small.muted', {}, t('settings.requiredEnv', 'Secrets (set in ~/.mercury/.env): ') + item.requiredEnv.join(', ')) : null,
    controls.length ? h('div', {}, controls.map(({ k, c }) => fieldRow(k, c.el))) : h('p.small.muted', {}, t('settings.noOptions', 'No configurable options.')),
    h('button.primary', { onclick: save }, t('common.save', 'Save')));
}

export async function renderSettings(view) {
  // Appearance — theme reuses applyTheme (same key/handler as the sidebar foot toggle).
  const theme = h('select', {},
    h('option', { value: 'light', selected: settings.theme === 'light' }, t('settings.themeLight')),
    h('option', { value: 'dark', selected: settings.theme === 'dark' }, t('settings.themeDark')));
  theme.onchange = () => { applyTheme(theme.value); toast(t('settings.saved')); };

  // Language — drive the existing sidebar-foot <select> so its handler (loadLocale + rebuild nav)
  // runs unchanged; fall back to a direct reload if the foot control isn't present.
  const { locales } = await apiCached('/api/i18n').catch(() => ({ locales: [state.locale] }));
  const locale = h('select', {}, locales.map((l) => h('option', { value: l, selected: l === state.locale }, l.toUpperCase())));
  locale.onchange = safe(async () => {
    const foot = document.getElementById('locale');
    if (foot) { foot.value = locale.value; foot.dispatchEvent(new Event('change')); }
    else { await loadLocale(locale.value); location.reload(); }
  });

  // Voice — shared toggles (same keys the chat panel reads/writes via settings.js).
  const autospeak = h('input', { type: 'checkbox', checked: settings.autospeak });
  autospeak.onchange = () => { settings.autospeak = autospeak.checked; toast(t('settings.saved')); };
  const autosend = h('input', { type: 'checkbox', checked: settings.autosend });
  autosend.onchange = () => { settings.autosend = autosend.checked; toast(t('settings.saved')); };

  // Chat defaults — model/pattern/personality preselected in the chat composer on next open.
  const models = await apiCached('/api/models').catch(() => ({ providers: [], patterns: [], personalities: [], profiles: [] }));
  const modelOpts = [...new Set([models.defaultModel, ...(models.profiles || []).map((p) => p.id ?? p.name ?? p), ...(models.providers || []).map((p) => `${p}/`)]
    .filter((x) => typeof x === 'string' && !x.endsWith('/')))];
  const defSelect = (items, key) => {
    const sel = h('select', {}, h('option', { value: '' }, t('settings.default')),
      items.map((v) => h('option', { value: v.name ?? v }, v.title ?? v.name ?? v)));
    sel.value = settings[key] || '';
    sel.onchange = () => { settings[key] = sel.value; toast(t('settings.saved')); };
    return sel;
  };
  const model = defSelect(modelOpts, 'model');
  const pattern = defSelect(models.patterns || [], 'pattern');
  const personality = defSelect(models.personalities || [], 'personality');

  // Updates — check whether the running version is the latest released version (§2af). The button
  // asks the authenticated /api/version/latest route and renders a human message; when an update is
  // available it also links to the release page.
  const updateResult = h('p.small.muted', {}, '');
  const updateLink = h('div', {});
  const checkUpdate = h('button.primary', {}, t('settings.checkUpdate', 'Check for updates'));
  checkUpdate.onclick = safe(async () => {
    updateResult.textContent = t('settings.updateChecking', 'Checking…');
    updateLink.replaceChildren();
    const status = await fetchUpdateStatus(api);
    updateResult.textContent = formatUpdateMessage(status, t);
    if (status && status.upToDate === false && status.url) {
      updateLink.append(h('a', { href: status.url, target: '_blank', rel: 'noopener' }, status.url));
    }
  });
  // Self-update (§2bg) — admins only. Shows the running vs latest version and an "Update to vX.Y.Z"
  // button that is ENABLED only when the running version is behind GitHub. Clicking it POSTs
  // /api/update and polls /api/update/progress; the service restarts and comes back on the new version.
  let selfUpdateBlock = null;
  if (isAdmin()) {
    const versionLine = h('p.small.muted', {}, t('update.checking', 'Checking for updates…'));
    const progressLine = h('p.small.muted', {}, '');
    const updateBtn = h('button.primary', { disabled: true }, t('update.button', 'Update'));
    let polling = false;
    const renderStatus = (status) => {
      versionLine.textContent = formatVersionLine(status, t);
      updateBtn.textContent = updateButtonLabel(status, t);
      updateBtn.disabled = !isUpdateAvailable(status) || polling;
    };
    const poll = async () => {
      // Poll progress until the update reports done/error; tolerate the brief restart gap (errors are
      // swallowed by fetchUpdateProgress, so the loop simply keeps trying).
      for (let i = 0; i < 300 && polling; i++) {
        const p = await fetchUpdateProgress(api);
        progressLine.textContent = formatProgressMessage(p, t);
        if (p && p.done) {
          polling = false;
          if (p.phase === 'done') toast(t('update.doneToast', 'Update complete — Mercury is running the new version.'));
          // Refresh the version line after completion.
          renderStatus(await fetchVersionStatus(api));
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      polling = false;
    };
    updateBtn.onclick = safe(async () => {
      if (!confirm(t('update.confirm', 'Update Mercury to the latest version now? The service will restart.'))) return;
      polling = true;
      updateBtn.disabled = true;
      progressLine.textContent = t('update.phaseQueued', 'Update queued…');
      const r = await triggerUpdate(api);
      if (!r || !r.started) {
        polling = false;
        progressLine.textContent = (r && r.error) ? r.error : t('update.failed', 'Could not start the update.');
        updateBtn.disabled = false;
        return;
      }
      poll();
    });
    // Load the status when the panel opens.
    fetchVersionStatus(api).then(renderStatus).catch(() => { versionLine.textContent = t('update.unavailable', 'Version status unavailable.'); });
    selfUpdateBlock = h('div', {},
      h('hr'),
      h('p.small.muted', {}, t('update.selfIntro', 'Update Mercury to the latest GitHub release. The button is enabled only when a newer version is available; the service restarts and keeps running on the new version.')),
      versionLine,
      updateBtn,
      progressLine,
      h('p.small.muted', {}, t('update.macNote', 'On a Mac started without a service manager, the new version is downloaded and built, but you may need to restart Mercury manually to run it.')));
  }

  const updatesCard = card(t('settings.updates', 'Updates'),
    h('p.small.muted', {}, t('settings.updateIntro', 'Check whether the latest released version of Mercury is running.')),
    checkUpdate,
    updateResult,
    updateLink,
    selfUpdateBlock);

  view.append(
    h('h2', {}, t('settings.title')),
    h('div.grid2', {},
      card(t('settings.appearance'),
        fieldRow(t('settings.theme'), theme),
        fieldRow(t('settings.language'), locale)),
      card(t('settings.voice'),
        fieldRow(t('settings.readAloud'), autospeak),
        fieldRow(t('settings.autoSend'), autosend))),
    h('div.grid2', {},
      card(t('settings.defaults'),
        fieldRow(t('settings.model'), model),
        fieldRow(t('settings.pattern'), pattern),
        fieldRow(t('settings.personality'), personality)),
      updatesCard));

  // Adapters & Integrations (admins) — every gateway adapter and MCP integration's configurable
  // options, editable here and persisted to config.yaml. Previously these were only visible read-only
  // elsewhere. Secrets stay masked and in ~/.mercury/.env. Only shown to admins (config.manage).
  if (isAdmin()) {
    const ad = await api('/api/adapters/settings').catch(() => null);
    if (ad) {
      const blocks = [h('h2', {}, t('settings.adaptersTitle', 'Adapters & Integrations')),
        h('p.small.muted', {}, t('settings.adaptersIntro', 'Edit per-adapter and per-integration options. Secrets stay in ~/.mercury/.env. Restart Mercury to reconnect an adapter with new settings.'))];
      if ((ad.gateway || []).length) {
        blocks.push(h('h3', {}, t('settings.gatewayAdapters', 'Gateway adapters')));
        blocks.push(h('div.grid2', {}, ad.gateway.map((it) => adapterEditor('gateway', it))));
      }
      if ((ad.mcp || []).length) {
        blocks.push(h('h3', {}, t('settings.integrations', 'Integrations (MCP)')));
        blocks.push(h('div.grid2', {}, ad.mcp.map((it) => adapterEditor('mcp', it))));
      }
      if (!(ad.gateway || []).length && !(ad.mcp || []).length) {
        blocks.push(h('p.muted', {}, t('settings.noAdapters', 'No adapters or integrations are configured yet. Enable one from the Integrations panel first.')));
      }
      view.append(...blocks);
    }
  }
}
