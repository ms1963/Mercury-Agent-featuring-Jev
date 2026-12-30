/** Unified Settings panel: consolidates theme, locale, voice toggles and chat model defaults —
 *  previously scattered across the sidebar foot and chat header — into one place. All controls
 *  read/write the SAME shared store (settings.js) and reuse the existing locale handler, so there
 *  is no duplicated state. */
import { api, apiCached, badge, h, invalidateCatalog, loadLocale, safe, state, t, toast } from './core.js';
import { applyTheme, settings } from './settings.js';
import { copyButton } from './chat.js';
import { isAdmin } from './panels-common.js';
import { confirmDialog } from './modal.js';
import { autonomyIncidentText, autonomyProgressText, pinChoices, trackedTools } from './receipt-format.js';
import { createServerVoice, createSpeaker, createVoicePrefs, isAppleTouch, isLocalVoice, loadVoices, rankVoices, resolveSpeechLang, serverCan, speechRequest, supportsSpeechRecognition, supportsSpeechSynthesis } from './voice.js';
import { fetchUpdateStatus, formatUpdateMessage } from './update-check.js';
import { fetchVersionStatus, fetchUpdateProgress, triggerUpdate, isUpdateAvailable, isUpdateInProgress, formatVersionLine, updateButtonLabel, formatProgressMessage, progressSeverity, updateByPackageManager, waitForVersionChange } from './self-update.js';

const card = (title, ...children) => h('div.card', {}, title ? h('h3', {}, title) : null, ...children);
const fieldRow = (label, control) => h('label.settings-row', {}, h('span', {}, label), control);

const fill = (key, values) => t(key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');

const megabytes = (bytes) => String(Math.round((bytes || 0) / 1e6));

/**
 * Mercury's own voice (v5.21.0): speech without any provider, on the computer Mercury runs on. Shows
 * whether it is there; an admin can download it (with progress) or remove it. `changed` is called when
 * it came or went, so that the choices above follow.
 */
function localVoiceBlock(first, changed) {
  const box = h('div.local-voice', { 'aria-live': 'polite' });
  const admin = isAdmin();
  const button = (label, onclick, cls = '') => h(`button${cls}`, { type: 'button', onclick: safe(onclick) }, label);
  const start = async () => {
    render(await api('/api/voice/local', { method: 'POST', body: {} }));
  };
  const remove = async () => {
    if (!(await confirmDialog(t('voice.localRemoveConfirm'), { title: t('voice.localTitle'), okLabel: t('voice.localRemove'), danger: true }))) return;
    await api('/api/voice/local', { method: 'DELETE' });
    await changed();
  };
  /** Look again every second while a download runs and the panel is open. */
  const follow = () => setTimeout(async () => {
    if (!box.isConnected) return;
    const next = (await api('/api/voice/options').catch(() => null))?.local;
    if (!box.isConnected) return;
    if (next?.installed) { toast(t('voice.localDone')); await changed(); return; }
    if (next) render(next); else follow();
  }, 1000);

  function render(local) {
    const job = local.job;
    const parts = [];
    if (!local.supported) parts.push(h('p.small', {}, fill('voice.localUnsupported', { platform: local.platform })));
    else if (local.installed) {
      parts.push(h('p.small', {}, badge(true, t('voice.localReady')), ' ', fill('voice.localInstalled', { size: megabytes(local.bytes) })));
      if (admin) parts.push(h('div.toolbar', {}, button(t('voice.localRemove'), remove)));
    } else if (job && job.state !== 'failed') {
      parts.push(h('progress', { max: job.total || 1, value: job.done, 'aria-label': t('voice.localTitle') }));
      parts.push(h('p.small', {}, job.state === 'checking' ? t('voice.localChecking') : fill('voice.localProgress', { done: megabytes(job.done), total: megabytes(job.total) })));
      if (admin) parts.push(h('div.toolbar', {}, button(t('common.cancel'), async () => { await api('/api/voice/local', { method: 'DELETE' }); await changed(); })));
      follow();
    } else {
      if (job) parts.push(h('p.small.error', {}, fill('voice.localFailed', { error: job.error || '' })));
      if (admin) parts.push(h('div.toolbar', {}, button(job ? t('voice.localRetry') : fill('voice.localInstall', { size: megabytes(local.bytes) }), start, '.primary')), h('p.small.muted', {}, t('voice.localLicence')));
      else parts.push(h('p.small.muted', {}, t('voice.localAskAdmin')));
    }
    box.replaceChildren(h('h4', {}, t('voice.localTitle')), h('p.small.muted', {}, t('voice.localIntro')), ...parts);
  }
  render(first);
  return box;
}

/** Voice (v5.20.0): who speaks, with which voice and how fast, how the microphone listens, and a preview. */
async function voiceControls() {
  const choice = createVoicePrefs();
  const box = h('div.voice-controls');
  const deviceVoices = supportsSpeechSynthesis(window) ? await loadVoices(window) : [];
  const player = createServerVoice({
    prefs: choice,
    fetchSpeech: async (text) => (await api('/api/voice/speak', { body: speechRequest(text, choice, server), raw: true })).blob(),
  });
  const speaker = createSpeaker({
    serverSpeak: (text) => player.speak(text),
    serverReady: (engine) => serverCan('tts', engine, server),
    localeOf: () => state.locale,
    prefs: choice,
    onServerError: (err) => toast(`${t('voice.serverFailed')} ${err?.message ?? ''}`.trim(), { variant: 'error' }),
  });
  let server = null;

  async function build() {
    invalidateCatalog('/api/voice/options'); // the chat asks again too
    server = await api('/api/voice/options').catch(() => null);
    const local = server?.local;
    const service = (o) => [o?.provider, o?.model].filter(Boolean).join(' · ');
    // A speech service: the one that is set up, as opposed to Mercury's own voice.
    const offers = (kind) => !!server?.[kind]?.ready && server[kind].provider !== 'local';
    const select = (value, options, set) => {
      const el = h('select', {}, options.map(([v, label, disabled]) => h('option', { value: v, disabled: !!disabled }, label)));
      el.value = value;
      el.onchange = () => { set(el.value); refresh(); toast(t('settings.saved')); };
      return el;
    };
    const paths = (kind, browser) => [
      ['auto', t(kind === 'tts' ? 'voice.engineAuto' : 'voice.listenAuto')],
      ['server', offers(kind) ? fill('voice.byService', { service: service(server[kind]) }) : t('voice.byNoService'), !offers(kind)],
      ['local', t(local?.installed ? 'voice.byLocal' : 'voice.byLocalMissing'), !local?.installed],
      browser,
    ];
    const engine = select(choice.engine, paths('tts', ['browser', t('voice.engineBrowser')]), (v) => { choice.engine = v === 'auto' ? '' : v; });
    const serverVoice = select(choice.serverVoice, [
      ['', fill('voice.standard', { voice: server?.tts?.voice ?? '' })],
      ...(server?.tts?.voices ?? []).map((v) => [v.id, v.style ? `${v.id} (${v.style})` : v.id]),
    ], (v) => { choice.serverVoice = v; });
    const called = (v) => fill(v.id.startsWith('F') ? 'voice.localFemale' : 'voice.localMale', { n: v.id.slice(1) });
    const localVoice = select(choice.localVoice, [
      ['', local?.voices?.[0] ? fill('voice.standard', { voice: called(local.voices[0]) }) : t('voice.best')],
      ...(local?.voices ?? []).map((v) => [v.id, called(v)]),
    ], (v) => { choice.localVoice = v; });
    const langs = [...new Set([resolveSpeechLang(state.locale), 'en-US', 'de-DE'])];
    const browserVoice = select(choice.browserVoice, [
      ['', t('voice.best')],
      ...langs.flatMap((lang) => rankVoices(deviceVoices, lang)).map((v) => [v.name, `${v.name} · ${v.lang}`]),
    ], (v) => { choice.browserVoice = v; });
    const rate = select(String(choice.rate), ['0.8', '0.9', '1', '1.1', '1.25', '1.5'].map((r) => [r, `${r}×`]), (v) => { choice.rate = v; });
    const listen = select(choice.listen, paths('stt', ['browser', t('voice.listenBrowser'), !supportsSpeechRecognition(window)]), (v) => { choice.listen = v === 'auto' ? '' : v; });

    let playing = false;
    const preview = h('button.voice-preview', { type: 'button' }, t('voice.preview'));
    const idle = () => { playing = false; preview.textContent = t('voice.preview'); };
    preview.onclick = safe(async () => {
      player.unlock();
      if (playing) { speaker.cancel(); return idle(); }
      playing = true;
      preview.textContent = t('voice.stop');
      await speaker.speak(t('voice.sample'), { lang: resolveSpeechLang(state.locale), onEnd: idle });
    });

    const serverRow = fieldRow(t('voice.voice'), serverVoice);
    const localRow = fieldRow(t('voice.voice'), localVoice);
    const browserRow = fieldRow(t('voice.voice'), browserVoice);
    const note = h('p.small.muted.voice-note');
    const listenNote = h('p.small.muted.voice-listen-note');
    /** The last call to the service failed and Mercury's own voice stepped in: say why. */
    const failed = (kind) => (server?.[kind]?.problem ? ` ${fill('voice.steppedIn', { reason: server[kind].problem })}` : '');
    function refresh() {
      const spoken = choice.engine !== 'browser' && serverCan('tts', choice.engine, server);
      const own = spoken && isLocalVoice(choice.engine, server?.tts);
      serverRow.hidden = !spoken || own;
      localRow.hidden = !own;
      browserRow.hidden = spoken;
      note.textContent = own ? t('voice.noteLocal')
        : spoken ? fill('voice.noteServer', { service: service(server.tts) }) + failed('tts')
        : serverCan('tts', 'auto', server) ? t('voice.noteBrowser') : t('voice.noteNoServer');
      const heard = serverCan('stt', choice.listen, server);
      listenNote.textContent = choice.listen === 'browser' ? t('voice.listenNoteBrowser')
        : !heard ? t('voice.listenNoServer')
        : isLocalVoice(choice.listen, server?.stt) ? t('voice.listenNoteLocal')
        : fill(choice.listen === 'server' ? 'voice.listenNoteServer' : isAppleTouch() ? 'voice.listenNoteTouch' : 'voice.listenNote', { service: service(server.stt) }) + failed('stt');
    }
    refresh();
    box.replaceChildren(...[
      fieldRow(t('voice.engine'), engine), serverRow, localRow, browserRow,
      fieldRow(t('voice.rate'), rate),
      h('div.toolbar', {}, preview), note,
      fieldRow(t('voice.listen'), listen), listenNote,
      local ? localVoiceBlock(local, build) : null,
    ].filter(Boolean));
  }
  await build();
  return [box];
}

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

/**
 * Earned Autonomy card (v5.16.0): the autonomy mode and every tool's level from GET /api/autonomy.
 * Everyone can read it; admins can change the mode (PUT /api/autonomy/mode), pin a tool to a level
 * or reset its track record (PUT /api/autonomy/tools/:tool). By default only tools with a track
 * record or a pin are listed; "Show all tools" lists the rest (they sit at the default level).
 */
async function autonomyCard() {
  const first = await api('/api/autonomy').catch(() => null);
  if (!first) return card(t('autonomy.title'), h('p.small.error', {}, t('autonomy.loadFailed')));
  const admin = isAdmin();
  const body = h('div', { 'aria-live': 'polite' });
  let showAll = false;
  const reload = async () => render(await api('/api/autonomy'));
  const modeLabel = (m) => ({ off: t('autonomy.modeOff'), track: t('autonomy.modeTrack'), enforce: t('autonomy.modeEnforce') })[m] || m;

  const toolActions = (x, maxLevel) => {
    const pin = h('select.small', { 'aria-label': `${t('autonomy.pin')} ${x.tool}` },
      h('option', { value: '' }, t('autonomy.pinTo')),
      pinChoices(maxLevel).map((n) => h('option', { value: String(n), selected: x.pinned === n }, t('autonomy.level').replace('{n}', String(n)))));
    pin.onchange = safe(async () => {
      if (pin.value === '') return;
      await api(`/api/autonomy/tools/${encodeURIComponent(x.tool)}`, { method: 'PUT', body: { level: Number(pin.value) } });
      toast(t('autonomy.pinSaved'));
      await reload();
    });
    const reset = h('button.small', { type: 'button' }, t('autonomy.reset'));
    reset.onclick = safe(async () => {
      if (!(await confirmDialog(t('autonomy.resetConfirm').replace('{tool}', x.tool), { title: t('autonomy.title'), okLabel: t('autonomy.reset'), danger: true }))) return;
      await api(`/api/autonomy/tools/${encodeURIComponent(x.tool)}`, { method: 'PUT', body: { reset: true } });
      toast(t('autonomy.resetDone'));
      await reload();
    });
    return h('span.autonomy-actions', {}, pin, reset);
  };

  function render(a) {
    let modeCtl;
    if (admin) {
      modeCtl = h('select', {}, ['off', 'track', 'enforce'].map((m) => h('option', { value: m, selected: m === a.mode }, modeLabel(m))));
      modeCtl.onchange = safe(async () => {
        const prev = a.mode;
        try {
          await api('/api/autonomy/mode', { method: 'PUT', body: { mode: modeCtl.value } });
        } catch (err) {
          modeCtl.value = prev;
          throw err;
        }
        a.mode = modeCtl.value;
        toast(t('autonomy.modeSaved'));
      });
    } else {
      modeCtl = h('strong', {}, modeLabel(a.mode));
    }
    const tracked = trackedTools(a.tools);
    const list = showAll ? a.tools || [] : tracked;
    const headers = [t('autonomy.colTool'), t('autonomy.colLevel'), t('autonomy.colClean'), t('autonomy.colProgress'), t('autonomy.colIncident'), ...(admin ? [t('autonomy.colActions')] : [])];
    const rows = list.map((x) => h('tr', {},
      h('td', {}, h('code', {}, x.tool)),
      h('td', {}, x.pinned !== undefined && x.pinned !== null ? `${x.effective} (${t('autonomy.pinned')})` : String(x.effective)),
      h('td', {}, String(x.cleanCount)),
      h('td', {}, autonomyProgressText(x, t)),
      h('td', {}, autonomyIncidentText(x, t)),
      ...(admin ? [h('td', {}, toolActions(x, a.maxLevel))] : [])));
    const toggle = (a.tools || []).length > tracked.length
      ? h('button.small', { type: 'button', onclick: () => { showAll = !showAll; render(a); } }, showAll ? t('autonomy.showTracked') : t('autonomy.showAll'))
      : null;
    // Native replaceChildren() would render a null argument as the text "null", so drop the empty slots.
    body.replaceChildren(...[
      h('p.small.muted', {}, t('autonomy.intro')),
      h('label.settings-row', {}, h('span', {}, t('autonomy.mode')), modeCtl),
      h('p.small.muted', {}, t('autonomy.limits').replace('{d}', String(a.defaultLevel)).replace('{m}', String(a.maxLevel)).replace('{n}', String(a.promoteAfter))),
      list.length
        ? h('div.table-wrap', {}, h('table.autonomy-table', {}, h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))), h('tbody', {}, rows)))
        : h('p.small.muted', {}, t('autonomy.noTools')),
      toggle,
      admin ? null : h('p.small.muted', {}, t('autonomy.adminOnly')),
    ].filter(Boolean));
  }

  render(first);
  return h('div.card.autonomy-card', {}, h('h3', {}, t('autonomy.title')), body);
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
  // asks the authenticated /api/version/latest route (fresh, not from the cache), renders a human
  // message with a link to the release page, and refreshes the update button below it.
  const updateResult = h('p.small.muted', {}, '');
  const updateLink = h('div', {});
  let refreshSelfUpdate = async () => {};
  const checkUpdate = h('button.primary', {}, t('settings.checkUpdate', 'Check for updates'));
  checkUpdate.onclick = safe(async () => {
    updateResult.textContent = t('settings.updateChecking', 'Checking…');
    updateLink.replaceChildren();
    const status = await fetchUpdateStatus(api, { refresh: true });
    updateResult.textContent = formatUpdateMessage(status, t);
    if (status && status.upToDate === false && status.url) {
      updateLink.append(h('a', { href: status.url, target: '_blank', rel: 'noopener' }, status.url));
    }
    await refreshSelfUpdate();
  });
  // Self-update (§2bg) — admins only. Shows the running vs latest version and an "Update to vX.Y.Z"
  // button that is ENABLED only when the running version is behind the newest release. Clicking it POSTs
  // /api/update and polls /api/update/progress (riding out the restart gap). §2bj: only a REAL restart
  // counts as success — the panel then polls /health until the new version answers and reloads;
  // "built but not restarted" is a warning with the exact next step; a failure shows the script's reason.
  // An update that is already running (started before a reload, or in another tab) is picked up again.
  let selfUpdateBlock = null;
  if (isAdmin()) {
    const versionLine = h('p.small.muted', {}, t('update.checking', 'Checking for updates…'));
    const originLine = h('p.small.warn', { hidden: true }, '');
    const progressLine = h('p.small.muted', {}, '');
    const updateBtn = h('button.primary', { disabled: true }, t('update.button', 'Update'));
    const selfNotes = [
      h('p.small.muted', {}, t('update.selfIntro', 'Installs the newest release and restarts Mercury. The button is active only when a newer version is available; your data and settings are kept.')),
      h('p.small.muted', {}, t('update.macNote', 'Mercury restarts itself after the update: through launchd or systemd when it runs as a service, otherwise by starting the same command again in the background. If neither is possible, this panel shows the exact restart step.')),
    ];
    // Installed by a package manager that Mercury cannot run itself (§2cn): its command instead of the button.
    const packageBox = h('div.update-command', { hidden: true });
    const showPackageManager = (pm) => {
      packageBox.hidden = !pm;
      updateBtn.hidden = !!pm;
      for (const note of selfNotes) note.hidden = !!pm;
      if (!pm) return;
      const address = /^https:/.test(pm.command);
      packageBox.replaceChildren(
        h('p.small', {}, t(address ? 'update.packageDownload' : 'update.packageManager', address
          ? 'Mercury was installed from the Windows zip. Stop Mercury, download the newest zip and unpack it over the old folder:'
          : 'Mercury was installed with {name}, so {name} does the update. Stop Mercury, run this command in a terminal and start Mercury again:').replaceAll('{name}', pm.label)),
        address
          ? h('a', { href: pm.command, target: '_blank', rel: 'noopener' }, pm.command)
          : h('pre.code-block', {},
            h('span.code-head', {}, h('span.code-lang', {}, pm.label), copyButton(() => pm.command, t('update.copyCommand', 'Copy command'), 'copy-code')),
            // A line may break between two words only, never inside an option such as --only-upgrade.
            h('code', {}, ...pm.command.split(' ').flatMap((word, i) => [i ? ' ' : '', h('span', {}, word)]))),
        h('p.small.muted', {}, t('update.packageKeep', 'Your data and settings are kept.')));
    };
    const SEVERITY_CLASS = { success: 'ok', warning: 'warn', error: 'error', info: 'muted' };
    const showProgress = (text, severity) => {
      progressLine.textContent = text;
      progressLine.className = `small ${SEVERITY_CLASS[severity] || 'muted'}`;
    };
    const fetchHealth = async () => {
      const res = await fetch('/health', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    let polling = false;
    let runningVersion = '';
    const renderStatus = (status) => {
      if (status && status.current) runningVersion = status.current;
      versionLine.textContent = formatVersionLine(status, t) + (status && status.error ? ` (${status.error})` : '');
      updateBtn.textContent = updateButtonLabel(status, t);
      updateBtn.disabled = !isUpdateAvailable(status) || polling;
      originLine.textContent = status && status.originWarning ? `${t('update.originWarning', 'Warning:')} ${status.originWarning}` : '';
      originLine.hidden = !originLine.textContent;
      showPackageManager(updateByPackageManager(status));
    };
    // After a real restart: wait (tolerating downtime) until /health reports a new version, then reload
    // so the browser runs the new UI too.
    const finishAfterRestart = async (fromVersion, target) => {
      showProgress(t('update.restartingWait', 'Mercury is restarting — waiting for the new version to answer…'), 'info');
      const r = await waitForVersionChange(fetchHealth, fromVersion, { timeoutMs: 180000, intervalMs: 2000, target });
      if (r.changed) {
        showProgress(t('update.reloading', 'Mercury {version} is running — reloading the page…').replace('{version}', r.version), 'success');
        toast(t('update.doneToast', 'Update complete — Mercury is running the new version.'), { variant: 'success' });
        setTimeout(() => location.reload(), 1500);
        return;
      }
      showProgress(r.version
        ? t('update.noVersionChange', 'Mercury still reports version {version}. Restart it manually (Ctrl+C in its Terminal and run mercury serve again, or re-run scripts/mercury-setup.sh).').replace('{version}', r.version)
        : t('update.notBack', 'Mercury did not come back. Start it again (mercury serve, or launchctl kickstart -k gui/$(id -u)/com.mercury.agent) and check ~/.mercury/logs/self-update.log and ~/.mercury/logs/mercury-server.log.'), 'warning');
      updateBtn.disabled = false;
    };
    const poll = async (fromVersion) => {
      // Poll progress until the update reports done/error. While Mercury restarts the endpoint is
      // unreachable; fetchUpdateProgress reports that as not-done, so the loop keeps waiting.
      for (let i = 0; i < 450 && polling; i++) {
        const p = await fetchUpdateProgress(api);
        const severity = progressSeverity(p);
        showProgress(formatProgressMessage(p, t), severity);
        if (p && p.done) {
          polling = false;
          if (severity === 'success') return finishAfterRestart(fromVersion, p.tag);
          if (severity === 'error') toast(t('update.failedToast', 'The update failed — see the Updates section in Settings.'), { variant: 'error' });
          else toast(t('update.restartNeededToast', 'Update installed — restart Mercury to run it.'), { variant: 'info' });
          renderStatus(await fetchVersionStatus(api));
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (polling) {
        polling = false;
        showProgress(t('update.timeout', 'No final status after 15 minutes. Check ~/.mercury/update-status.json and ~/.mercury/logs/self-update.log.'), 'warning');
        updateBtn.disabled = false;
      }
    };
    updateBtn.onclick = safe(async () => {
      // In-page dialog: browsers silently suppress native confirm() inside embedded pages.
      const ok = await confirmDialog(t('update.confirm', 'Update Mercury to the latest version now? The service will restart.'), { title: updateBtn.textContent });
      if (!ok) return;
      polling = true;
      updateBtn.disabled = true;
      showProgress(t('update.phaseQueued', 'Update queued…'), 'info');
      const fromVersion = runningVersion || (await fetchHealth().then((x) => x.version).catch(() => ''));
      const r = await triggerUpdate(api);
      if (!r || !r.started) {
        polling = false;
        showProgress(`${t('update.failed', 'Could not start the update.')}${r && r.error ? ` ${r.error}` : ''}`, 'error');
        updateBtn.disabled = false;
        return;
      }
      poll(fromVersion);
    });
    refreshSelfUpdate = async () => { if (!polling) renderStatus(await fetchVersionStatus(api)); };
    // Load the status when the panel opens, then pick up an update that is already running.
    refreshSelfUpdate()
      .then(() => fetchUpdateProgress(api))
      .then((p) => {
        if (polling || !isUpdateInProgress(p)) return;
        polling = true;
        updateBtn.disabled = true;
        poll(runningVersion);
      })
      .catch(() => { versionLine.textContent = t('update.unavailable', 'Version status unavailable.'); });
    selfUpdateBlock = h('div', {},
      h('hr'),
      selfNotes[0],
      versionLine,
      originLine,
      packageBox,
      updateBtn,
      progressLine,
      selfNotes[1]);
  }

  // Decision layer (v5.12.0, admins): is Jev really used? GET /api/decisions/status shows the chain,
  // whether the Jev key env var is set (never its value), the last real Jev call, 24 h counts and
  // fallbacks; "Run live check" POSTs /api/decisions/check = ONE real Jev decision + ONE real completion
  // with the default chat model (no mock). Warns loudly when Jev is not in the chain or fell back.
  let decisionsCard = null;
  if (isAdmin()) {
    const ds = await api('/api/decisions/status').catch(() => null);
    if (ds) {
      const info = (label, value) => h('p.small', {}, h('strong', {}, `${label}: `), value);
      const counts = (r) => Object.entries(r || {}).map(([k, n]) => `${k} ${n}`).join(' · ') || '—';
      const fb = ds.fallbacks || {};
      const failures = (fb.last24h || 0) + (fb.failures24h || 0);
      const warning = !ds.jevInChain
        ? (ds.jev.keyPresent
          ? t('decisions.warnNotInChain', 'Jev is not in the decision chain (decision.provider = {provider}). Decisions are made by: {chain}.')
          : t('decisions.warnNoKey', 'Jev is not in the decision chain because no OpenRouter key was found. Add an OpenRouter model with its key in the LLM panel, or set {env}. Decisions are made by: {chain}.'))
        : failures ? t('decisions.warnFallbacks', 'Jev failed {n} time(s) in the last 24 h — another provider answered or the decision failed.') : '';
      const fill = (s) => s.replace('{provider}', ds.provider).replace('{env}', ds.jev.keyEnv).replace('{chain}', ds.chain.join(' → ') || t('decisions.none', 'none')).replace('{n}', String(failures));
      const checkOut = h('div', { 'aria-live': 'polite' });
      const checkBtn = h('button.primary', {}, t('decisions.check', 'Run live check'));
      checkBtn.onclick = safe(async () => {
        checkBtn.disabled = true;
        checkOut.replaceChildren(h('p.small.muted', {}, t('decisions.checking', 'Checking… one real Jev decision and one real chat completion.')));
        try {
          const r = await api('/api/decisions/check', { body: {} });
          const line = (label, x) => h(`p.small.${x.ok ? 'ok' : 'error'}`, {}, `${x.ok ? '✔' : '✖'} ${label}: ${x.provider} · ${x.model} · ${x.latencyMs ?? '—'} ms${x.ok ? '' : ` · ${x.error || t('decisions.failed', 'failed')}`}`);
          checkOut.replaceChildren(line('Jev', r.jev), line(t('decisions.chatLlm', 'Chat LLM'), r.llm));
        } finally {
          checkBtn.disabled = false;
        }
      });
      decisionsCard = card(t('decisions.title', 'Decision layer (Jev)'),
        warning ? h('p.small.warn', { role: 'alert' }, `⚠ ${fill(warning)}`) : h('p.small.ok', {}, `✔ ${t('decisions.jevActive', 'Jev is in the decision chain.')}`),
        info(t('decisions.chain', 'Chain'), h('code', {}, ds.chain.join(' → ') || t('decisions.none', 'none'))),
        info(t('decisions.jevKey', 'Jev key'), `${ds.jev.keySource === 'provider' ? t('decisions.keyFromProvider', 'from LLM provider "{id}"').replace('{id}', ds.jev.keyFrom) : `${ds.jev.keyEnv} · ${ds.jev.keyPresent ? t('decisions.keyPresent', 'present') : t('decisions.keyMissing', 'missing')}`} · ${ds.jev.model}`),
        info(t('decisions.lastJev', 'Last real Jev call'), ds.lastJev ? `${new Date(ds.lastJev.at).toLocaleString()} · ${ds.lastJev.model ?? '?'} · ${ds.lastJev.purpose}` : t('decisions.never', 'never')),
        info(t('decisions.last24h', 'Last 24 h'), `${ds.last24h.total} · ${counts(ds.last24h.byPurpose)}`),
        info(t('decisions.byProvider', 'By provider'), counts(ds.last24h.byProvider)),
        info(t('decisions.fallbacks', 'Fallbacks'), `${fb.last24h || 0} / ${fb.failures24h || 0} ${t('decisions.fallbacksDetail', '(answered by another provider / failed, 24 h)')}`),
        fb.last ? h('p.small.muted', {}, `${t('decisions.lastFallback', 'Last fallback')}: ${new Date(fb.last.at).toLocaleString()} · ${fb.last.purpose} · ${fb.last.error}`) : null,
        h('p.small.muted', {}, t('decisions.checkIntro', 'The live check spends a few tokens and never uses a mock.')),
        checkBtn,
        checkOut);
    }
  }

  const autonomy = await autonomyCard();

  const updatesCard = card(t('settings.updates', 'Updates'),
    h('p.small.muted', {}, t('settings.updateIntro', 'Check whether the latest released version of Mercury is running.')),
    checkUpdate,
    updateResult,
    updateLink,
    selfUpdateBlock);

  const voiceRows = await voiceControls();
  view.append(
    h('h2', {}, t('settings.title')),
    h('div.grid2', {},
      card(t('settings.appearance'),
        fieldRow(t('settings.theme'), theme),
        fieldRow(t('settings.language'), locale)),
      card(t('settings.voice'),
        fieldRow(t('settings.readAloud'), autospeak),
        fieldRow(t('settings.autoSend'), autosend),
        ...voiceRows)),
    h('div.grid2', {},
      card(t('settings.defaults'),
        fieldRow(t('settings.model'), model),
        fieldRow(t('settings.pattern'), pattern),
        fieldRow(t('settings.personality'), personality)),
      updatesCard),
    ...(decisionsCard ? [h('div.grid2', {}, decisionsCard)] : []),
    autonomy);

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
