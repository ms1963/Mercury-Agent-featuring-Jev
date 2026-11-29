/** Unified Settings panel: consolidates theme, locale, voice toggles and chat model defaults —
 *  previously scattered across the sidebar foot and chat header — into one place. All controls
 *  read/write the SAME shared store (settings.js) and reuse the existing locale handler, so there
 *  is no duplicated state. */
import { api, h, loadLocale, safe, state, t, toast , apiCached} from './core.js';
import { applyTheme, settings } from './settings.js';

const card = (title, ...children) => h('div.card', {}, title ? h('h3', {}, title) : null, ...children);
const fieldRow = (label, control) => h('label.settings-row', {}, h('span', {}, label), control);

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

  view.append(
    h('h2', {}, t('settings.title')),
    h('div.grid2', {},
      card(t('settings.appearance'),
        fieldRow(t('settings.theme'), theme),
        fieldRow(t('settings.language'), locale)),
      card(t('settings.voice'),
        fieldRow(t('settings.readAloud'), autospeak),
        fieldRow(t('settings.autoSend'), autosend))),
    card(t('settings.defaults'),
      fieldRow(t('settings.model'), model),
      fieldRow(t('settings.pattern'), pattern),
      fieldRow(t('settings.personality'), personality)));
}
