/** Admin panels (core set): scheduler, integrations, models/router/budgets, users,
 * observability/debug, reflections, help, account. Split from panels-admin.js in Phase 5. */
import { api, badge, h, json, markdown, safe, setToken, state, t, table, toast, when , apiCached} from './core.js';
import { confirmDialog, dangerConfirm } from './modal.js';
import { card, field, isAdmin, panel } from './panels-common.js';

export const renderScheduler = (view) => panel(view, t('scheduler.title'), async (reload) => {
  const r = await api('/api/schedules');
  const whenIn = field(t('scheduler.when'), { className: 'grow' });
  const task = field(t('scheduler.task'), { className: 'grow' });
  const history = h('div');
  const editor = h('div');
  const act = (s, a) => safe(async () => (await api(`/api/schedules/${s.id}/${a}`, { body: {} }), reload()));
  const showHistory = async (s) =>
    history.replaceChildren(card(`${t('scheduler.history')}: ${s.name}`, json((await api(`/api/schedules/${s.id}/history`)).runs)));
  // Inline editor: change name, schedule (when) and task of an existing schedule.
  const showEditor = (s) => {
    const nameIn = field(t('common.name'), { value: s.name, className: 'grow' });
    const whenEdit = field(t('scheduler.when'), { value: s.nl || s.spec, className: 'grow' });
    // Multi-line editor for the task description, pre-filled with the current task, so longer
    // instructions are comfortable to read and edit (not a cramped single-line field).
    const taskEdit = h('textarea', { className: 'grow', rows: '5', placeholder: t('scheduler.task'), style: 'width:100%;resize:vertical;min-height:6em' }, s.task || '');
    taskEdit.value = s.task || '';
    const save = safe(async () => {
      await api(`/api/schedules/${s.id}`, { method: 'PATCH', body: { name: nameIn.value, when: whenEdit.value, task: taskEdit.value } });
      editor.replaceChildren();
      toast(t('common.saved'));
      await reload();
    });
    editor.replaceChildren(card(`${t('common.edit', 'Edit')}: ${s.name}`,
      h('div.row', {}, nameIn, whenEdit),
      h('div', { style: 'margin-top:.5em' }, h('label.small.muted', {}, t('scheduler.task')), taskEdit),
      h('div.row', { style: 'margin-top:.5em' }, h('button.primary', { onclick: save }, t('common.save', 'Save')),
        h('button', { onclick: safe(() => editor.replaceChildren()) }, t('common.cancel', 'Cancel')))));
  };
  // Run now returns immediately (the run executes in the background), so give the user
  // explicit feedback: a toast plus the schedule's history, which shows the "running" entry.
  const runNow = (s) => safe(async () => {
    await api(`/api/schedules/${s.id}/run`, { body: {} });
    toast(t('scheduler.runStarted', 'Run started — see History'));
    await showHistory(s);
    await reload();
  });
  return [
    card(null, table(r.schedules, [
      [t('common.name'), (s) => s.name], ['When', (s) => s.nl || s.spec], [t('scheduler.task'), (s) => h('span.small', {}, s.task)],
      [t('common.status'), (s) => badge(s.status === 'active', s.status, s.status)], [t('scheduler.next'), (s) => when(s.nextRun)],
      [t('common.actions'), (s) => h('span', {},
        s.status === 'active' ? h('button', { onclick: act(s, 'pause') }, t('common.pause')) : h('button', { onclick: act(s, 'resume') }, t('common.resume')),
        h('button', { onclick: runNow(s) }, t('scheduler.runNow')),
        h('button', { onclick: safe(() => showEditor(s)) }, t('common.edit', 'Edit')),
        h('button', { onclick: safe(() => showHistory(s)) }, t('scheduler.history')),
        h('button.danger', { onclick: safe(async () => { if (await confirmDialog(t('common.confirmDelete'), { danger: true })) (await api(`/api/schedules/${s.id}`, { method: 'DELETE' }), reload()); }) }, '×'))],
    ])),
    card(t('common.create'), h('div.row', {}, whenIn, task, h('button.primary', { onclick: safe(async () => (await api('/api/schedules', { body: { when: whenIn.value, task: task.value, delivery: { platform: 'web' } } }), reload())) }, t('common.create')))),
    editor,
    history,
  ];
});

export const renderIntegrations = (view) => panel(view, t('integrations.title'), async (reload) => {
  const r = await api('/api/gateway');
  const ints = await api('/api/integrations').catch(() => ({ presets: [] }));
  const code = field('ABC123');
  const provBadge = (p) => h(`span.badge.${p === 'official' ? 'on' : p === 'community' ? 'off' : ''}`, {}, p);
  const toggleInt = (name, enable) => safe(async () => {
    await api(`/api/integrations/${encodeURIComponent(name)}/${enable ? 'enable' : 'disable'}`, { body: {} });
    toast(enable ? t('integrations.enabled', 'Enabled — set any missing env vars in ~/.mercury/.env, then restart') : t('integrations.disabled', 'Disabled'));
    reload();
  });
  // Enable/disable a configured gateway adapter (telegram, discord, …). Persists
  // gateway.adapters.<name>.enabled and starts/stops the adapter live (server-side).
  const toggleAdapter = (name, enable) => safe(async () => {
    const res = await api(`/api/gateway/adapters/${encodeURIComponent(name)}/${enable ? 'enable' : 'disable'}`, { body: {} });
    toast(enable ? (res && res.started ? t('integrations.adapterEnabled', 'Adapter enabled') : t('integrations.adapterEnabledNoStart', 'Enabled in config; set its token/env, then restart')) : t('integrations.adapterDisabled', 'Adapter disabled'));
    reload();
  });
  return [
    card(t('integrations.mcp', 'MCP integrations'),
      h('p.small.muted', {}, t('integrations.mcpIntro', 'Optional connectors (Slack, Notion, Postgres, Playwright, …). All OFF by default. Toggling writes the preset into your config; secrets are NOT entered here — set the listed env vars in ~/.mercury/.env, then restart to connect.')),
      table((ints.presets || []).filter((p) => p.requiredEnv !== undefined && ['google-calendar','caldav','slack','playwright','puppeteer','brave-search','tavily','redis','postgres','discord','teams','notion','confluence','obsidian'].includes(p.name)), [
        [t('common.name'), (p) => h('span', {}, h('b', {}, p.name), h('div.small.muted', {}, p.description))],
        ['Package', (p) => h('code.small', {}, p.pkg)],
        ['Source', (p) => provBadge(p.provenance)],
        [t('common.status'), (p) => badge(p.enabled, p.connected ? 'connected' : 'enabled', 'off')],
        ['Env vars', (p) => h('span.small', {}, p.requiredEnv.join(', ') || '(none)', p.enabled && p.missingEnv && p.missingEnv.length ? h('div.small', { style: 'color:#c0392b' }, '⚠ missing: ' + p.missingEnv.join(', ')) : null)],
        ['', (p) => isAdmin() ? (p.enabled
          ? h('button.danger', { onclick: toggleInt(p.name, false) }, t('common.disable', 'Disable'))
          : h('button.primary', { onclick: toggleInt(p.name, true) }, t('common.enable', 'Enable'))) : null],
      ])),
    card(t('integrations.adapters'), r.enabled ? null : h('p.muted', {}, 'gateway.enabled = false — set it in config to start adapters.'),
      table(r.adapters, [[t('common.name'), (a) => a.name], ['Type', (a) => a.type],
        [t('common.status'), (a) => badge(a.status.connected, 'connected', a.enabled === false ? 'disabled' : 'offline')],
        ['Detail', (a) => h('span.small', {}, a.status.error || a.status.detail || '')], ['Last activity', (a) => when(a.status.lastActivity)],
        ['', (a) => isAdmin() ? (a.enabled === false
          ? h('button.primary', { onclick: toggleAdapter(a.name, true) }, t('common.enable', 'Enable'))
          : h('button.danger', { onclick: toggleAdapter(a.name, false) }, t('common.disable', 'Disable'))) : null]]),
      h('p.small.muted', {}, 'Webhook URL pattern: ', h('code', {}, `${location.origin}/webhooks/<adapter>`))),
    card(t('integrations.pairCode'), h('div.row', {}, code, h('button.primary', { onclick: safe(async () => (await api(`/api/gateway/pair/${code.value.trim()}`, { body: {} }), toast(t('common.saved')), reload())) }, t('integrations.pairCode')))),
    card(t('integrations.identities'), table(r.identities, [['Platform', (i) => i.platform], ['External id', (i) => i.externalId ?? i.external_id], ['Name', (i) => i.displayName ?? i.display_name]])),
    isAdmin() ? card(t('integrations.pairing'), table(r.pairing, [['Code', (p) => h('code', {}, p.code)], ['Platform', (p) => p.platform], ['User', (p) => p.displayName || p.externalId], ['Created', (p) => when(p.createdAt)],
      ['', (p) => h('span', {}, h('button.primary', { onclick: safe(async () => (await api(`/api/gateway/pair/${p.code}`, { body: {} }), reload())) }, 'Link to me'), h('button.danger', { onclick: safe(async () => (await api(`/api/gateway/pair/${p.code}`, { body: { reject: true } }), reload())) }, '×'))]])) : null,
    isAdmin() ? card(t('integrations.review'), table(r.review, [['Platform', (x) => x.item?.platform], ['Message', (x) => h('span.small', {}, x.item?.text)], ['Jev', (x) => h('span.small', {}, JSON.stringify(x.decision?.answers ?? x.decision ?? '').slice(0, 200))],
      ['', (x) => h('span', {}, ...['respond', 'dismiss'].map((action) => h('button', { onclick: safe(async () => (await api(`/api/gateway/review/${x.id}`, { body: { action } }), reload())) }, t(`integrations.${action}`))))]])) : null,
  ];
});

const laneBadge = (lane) => h(`span.badge.${lane === 'local' ? 'on' : lane === 'frontier' ? 'off' : ''}`, {}, lane || 'default');

export const renderModels = (view) => panel(view, t('models.title'), async (reload) => {
  const [m, b, d, tasks] = await Promise.all([apiCached('/api/models'), api('/api/budgets'), api('/api/decisions'), api('/api/tasks').catch(() => null)]);
  const task = field(t('models.route'), { className: 'grow' });
  const routeOut = h('div');
  const budget = { user: field('user id or *', { value: '*' }), model: field('model or *', { value: '*' }), period: h('select', {}, h('option', {}, 'daily'), h('option', {}, 'monthly')), maxCost: field('max cost $', { type: 'number', step: '0.01' }), maxTokens: field('max tokens', { type: 'number' }) };
  const state = field('state (text)', { className: 'grow' });
  const tryOut = h('div');
  // Economics: per-task hard budgets + running cost-vs-value estimate.
  const econCard = () => {
    if (!tasks) return null;
    const cv = (t2) => t2.costVsValue || {};
    const econ = tasks.economics || {};
    const perTask = tasks.config || {};
    return card(t('models.economics', 'Economics — per-task budgets & cost-vs-value'),
      h('p.small.muted', {}, `${t('models.lanes', 'Lanes')}: ${econ.enabled ? 'enabled' : 'disabled'} · local ≤ difficulty ${econ.localLaneMaxDifficulty ?? ''} · quality margin ${econ.qualityMargin ?? 0} · per-task: ${perTask.enabled ? `on-exceed ${perTask.onExceed}` : 'off'}${perTask.maxCost ? ` · max $${perTask.maxCost}` : ''}`),
      table(tasks.tasks, [
        [t('models.task', 'Task/Run'), (x) => h('code', {}, x.taskId)],
        [t('common.status'), (x) => badge(x.state === 'active' || x.state === 'completed', x.state, x.state)],
        [t('models.cost', 'Cost $'), (x) => Number(cv(x).costSoFar ?? x.cost ?? 0).toFixed(4)],
        [t('models.projected', 'Projected $'), (x) => (cv(x).projectedCost ?? '') !== '' ? Number(cv(x).projectedCost).toFixed(4) : ''],
        [t('models.value', 'Value $'), (x) => cv(x).valueEstimate ?? ''],
        [t('models.valueRatio', 'Value/Cost'), (x) => (cv(x).valueRatio ?? '') !== '' ? String(cv(x).valueRatio) : ''],
        [t('models.budgetUsed', 'Budget used'), (x) => (cv(x).budgetUsedFraction ?? '') !== '' ? `${Math.round(cv(x).budgetUsedFraction * 100)}%` : ''],
        [t('models.overBudget', 'Over budget'), (x) => badge(!cv(x).overBudget, 'ok', 'over')],
      ]));
  };
  return [
    card(t('models.default'), h('p', {}, h('code', {}, m.defaultModel), ` · ${t('models.providers')}: ${m.providers.join(', ')}`),
      table(m.profiles, [['Model', (p) => h('code', {}, p.id)], ['Quality', (p) => p.quality], [t('models.lane', 'Lane'), (p) => laneBadge(p.lane)], ['Tags', (p) => p.tags.join(', ')], ['Context', (p) => p.contextWindow], ['$ in/out per 1M', (p) => `${p.costPer1MInput} / ${p.costPer1MOutput}`], [t('common.status'), (p) => badge(p.enabled)]])),
    econCard(),
    card(t('models.route'), h('div.row', {}, task, h('button.primary', { onclick: safe(async () => routeOut.replaceChildren(json(await api('/api/models/route', { body: { task: task.value } })))) }, t('common.run'))), routeOut),
    card(t('models.budgets'), table(b.rules, [['User', (r) => r.user], ['Model', (r) => r.model], ['Period', (r) => r.period], ['Max $', (r) => r.maxCost ?? ''], ['Max tokens', (r) => r.maxTokens ?? ''],
      ['', (r) => (String(r.id).startsWith('config_') ? h('span.small.muted', {}, 'config') : h('button.danger', { onclick: safe(async () => (await api(`/api/budgets/${r.id}`, { method: 'DELETE' }), reload())) }, '×'))]]),
      isAdmin() ? h('div.row', {}, ...Object.values(budget), h('button.primary', { onclick: safe(async () => (await api('/api/budgets', { body: { user: budget.user.value, model: budget.model.value, period: budget.period.value, maxCost: budget.maxCost.value ? Number(budget.maxCost.value) : undefined, maxTokens: budget.maxTokens.value ? Number(budget.maxTokens.value) : undefined } }), reload())) }, t('common.create'))) : null),
    card(t('models.usage'), table(b.report, [['Day', (r) => r.day], ['Model', (r) => r.model], ['Calls', (r) => r.calls], ['Tokens', (r) => r.tokens], ['Cost $', (r) => Number(r.cost).toFixed(4)]]), h('details', {}, h('summary', {}, 'Insights'), json(b.insights))),
    card(`${t('models.decisions')} — chain: ${d.chain.join(' → ')}`, h('p.small.muted', {}, `${t('models.calibration')}: n=${d.calibration?.n ?? 0} · Brier ${d.calibration?.brier != null ? Number(d.calibration.brier).toFixed(3) : '—'}`), h('details', {}, h('summary.small', {}, t('models.calibrationBins', 'Calibration bins')), json(d.calibration)),
      table(d.recent.slice(0, 30), [['Time', (x) => when(x.created_at)], ['Purpose', (x) => x.purpose], ['Provider', (x) => x.provider], ['Confidence', (x) => (x.confidence ?? '') !== '' ? Number(x.confidence).toFixed(2) : ''], ['Answer', (x) => h('span.small', {}, (x.answer && typeof x.answer === 'object' ? JSON.stringify(x.answer) : String(x.answer ?? '')).slice(0, 160))]])),
    card(t('models.tryDecision'), h('div.row', {}, state, h('button.primary', { onclick: safe(async () => tryOut.replaceChildren(json(await api('/api/decisions/try', { body: { state: state.value, questions: { sentiment: { type: 'choice', instructions: 'What is the sentiment of the text?', criteria: { positive: 'clearly positive', neutral: 'neither', negative: 'clearly negative' } }, urgent: { type: 'noul', instructions: 'Does this need an urgent response?' } } } })))) }, t('common.run'))), tryOut),
  ];
});

/**
 * LLM switcher (v5.3.0): inspect the active provider/model and switch it on the fly. The switch is
 * LIVE but NOT persisted — it changes `llm.defaultModel` in the running process only, so a restart
 * reverts to config.yaml. Admins (config.manage) can switch; everyone with access can view.
 */
export const renderLLM = (view) => panel(view, t('llm.title', 'LLM provider & model'), async (reload) => {
  const d = await api('/api/llm/active');
  const cfg = await api('/api/llm/models');
  // Build the picker options: 'auto' (let the router decide) + every known profile id.
  const ids = ['auto', ...d.profiles.map((p) => p.id)];
  const labelFor = (id) => {
    const mm = cfg.models.find((x) => x.id === id);
    return mm && mm.displayName && mm.displayName !== id ? `${mm.displayName} (${id})` : id;
  };
  const sel = h('select', { className: 'grow' }, ...ids.map((id) => h('option', { value: id, selected: id === d.active }, id === 'auto' ? t('llm.auto', 'auto (router decides)') : labelFor(id))));
  const persistBox = h('input', { type: 'checkbox' });
  const apply = safe(async () => {
    const model = sel.value;
    const r = await api('/api/llm/active', { body: { model, persist: persistBox.checked } });
    toast(`${t('llm.switched', 'Active model')}: ${r.active}${r.persisted ? ` ${t('llm.persisted', '(saved to config)')}` : ` ${t('llm.liveOnly', '(live only — not persisted)')}`}`);
    await reload();
  });

  // --- Add-model form (admin): provider + model id + base URL + display name + API key env ---
  const fProvider = field(t('llm.provider', 'Provider id'), { className: 'grow' });
  const fType = h('select', {}, ...['openai-compatible', 'openai', 'openrouter', 'anthropic', 'ollama', 'lmstudio', 'chatllm'].map((ty) => h('option', { value: ty }, ty)));
  const fModel = field(t('llm.modelId', 'Model id (e.g. gpt-4o-mini)'), { className: 'grow' });
  const fBase = field(t('llm.baseUrl', 'Base URL / endpoint (optional)'), { className: 'grow' });
  const fName = field(t('llm.displayName', 'Display name (optional)'), { className: 'grow' });
  const fKeyEnv = field(t('llm.apiKeyEnv', 'API key env var (optional, e.g. OPENAI_API_KEY)'), { className: 'grow' });
  const addModel = safe(async () => {
    const body = { provider: fProvider.value.trim(), type: fType.value, model: fModel.value.trim(), baseUrl: fBase.value.trim() || undefined, displayName: fName.value.trim() || undefined, apiKeyEnv: fKeyEnv.value.trim() || undefined };
    if (!body.provider || !body.model) { toast(t('llm.addMissing', 'Provider and model id are required')); return; }
    const r = await api('/api/llm/models', { body });
    toast(`${t('llm.added', 'Model added')}: ${r.id}`);
    await reload();
  });

  const modelCols = [
    [t('llm.displayName', 'Name'), (r) => r.displayName || r.id],
    [t('llm.modelId', 'Model id'), (r) => h('code', {}, r.id)],
    [t('llm.provider', 'Provider'), (r) => r.provider],
    [t('llm.context', 'Context'), (r) => String(r.contextWindow)],
    [t('llm.tools', 'Tools'), (r) => (r.tools ? '✓' : '')],
    [t('llm.vision', 'Vision'), (r) => (r.vision ? '✓' : '')],
  ];

  return [
    card(t('llm.active', 'Active model'),
      h('p', {}, h('code', {}, d.active),
        d.default ? h('span.small.muted', {}, ` · ${t('llm.configured', 'configured default')}: ${d.default.provider}/${d.default.model}`) : null),
      h('p.small.muted', {}, t('llm.liveHint', 'Switching here takes effect immediately for new requests; tick "save" to also write it to config.yaml so it survives a restart.')),
      isAdmin()
        ? h('div', {}, h('div.row', {}, sel, h('button.primary', { onclick: apply }, t('llm.switch', 'Switch model'))),
            h('label.small.muted', { style: 'display:flex;gap:.4rem;align-items:center;margin-top:.4rem' }, persistBox, t('llm.persist', 'Save to config (persist across restarts)')))
        : h('p.small.muted', {}, t('llm.adminOnly', 'Admin only.'))),
    card(t('llm.models', 'Configured models'),
      cfg.models.length
        ? table(cfg.models, modelCols)
        : h('p.small.muted', {}, t('llm.noModels', 'No model profiles configured yet.'))),
    isAdmin()
      ? card(t('llm.addModel', 'Add a model'),
          h('p.small.muted', {}, t('llm.addHint', 'Register a new model. Prefer an API key env var so no secret is written to config.yaml; a raw key, if used, is stored with the config file locked to owner-only.')),
          h('div', { style: 'display:flex;flex-direction:column;gap:.4rem' }, h('div.row', {}, fProvider, fType), h('div.row', {}, fModel), h('div.row', {}, fBase), h('div.row', {}, fName), h('div.row', {}, fKeyEnv),
            h('div.row', {}, h('button.primary', { onclick: addModel }, t('llm.add', 'Add model')))))
      : null,
    card(t('llm.fallbacks', 'Fallback chain'),
      d.fallbacks.length
        ? h('ol.small', {}, ...d.fallbacks.map((id) => h('li', {}, h('code', {}, id))))
        : h('p.small.muted', {}, t('llm.noFallbacks', 'No fallback chain configured. Add one in config.yaml (llm.fallbacks) or with `mercury fallback add`.'))),
    card(t('llm.providers', 'Configured providers'),
      cfg.providers.length ? h('p', {}, ...cfg.providers.map((p) => h('code', { style: 'margin-right:.5rem', title: p.baseUrl || p.type }, p.id))) : h('p.small.muted', {}, t('llm.noProviders', 'No providers configured.'))),
  ];
});

export const renderUsers = (view) => panel(view, t('users.title'), async (reload) => {
  const r = await api('/api/users');
  const u = field(t('auth.username'));
  const p = field(t('auth.password'), { type: 'password' });
  const role = h('select', {}, h('option', {}, 'user'), h('option', {}, 'admin'));
  const patch = (id, body) => safe(async () => (await api(`/api/users/${id}`, { method: 'PATCH', body }), reload()));
  return [
    card(null, table(r.users, [[t('auth.username'), (x) => x.username], [t('users.role'), (x) => x.role], [t('common.status'), (x) => badge(!x.disabled, 'active', t('users.disabled'))], ['Created', (x) => when(x.createdAt)],
      ['', (x) => h('span', {}, h('button', { onclick: patch(x.id, { role: x.role === 'admin' ? 'user' : 'admin' }) }, x.role === 'admin' ? '→ user' : '→ admin'), h('button', { onclick: patch(x.id, { disabled: !x.disabled }) }, x.disabled ? t('common.enable') : t('common.disable')),
        h('button.danger', { onclick: safe(async () => { if (await dangerConfirm(t('users.deleteUser', 'Permanently delete this user?'), { expected: x.username, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') })) (await api(`/api/users/${x.id}`, { method: 'DELETE' }), reload()); }) }, '×'))]])),
    card(t('users.add'), h('div.row', {}, u, p, role, h('button.primary', { onclick: safe(async () => (await api('/api/users', { body: { username: u.value, password: p.value, role: role.value } }), reload())) }, t('common.create')))),
  ];
});

let liveSource;
export async function renderDebug(view) {
  const live = h('div.events');
  liveSource?.close();
  liveSource = new EventSource(`/api/events?token=${encodeURIComponent(state.token)}`);
  liveSource.addEventListener('event', (msg) => {
    const e = JSON.parse(msg.data);
    live.prepend(h('div', {}, `${new Date(e.ts).toLocaleTimeString()} `, h('code', {}, e.type), ` ${e.runId ?? ''} ${JSON.stringify(e.data).slice(0, 180)}`));
    while (live.childElementCount > 300) live.lastChild.remove();
  });
  view.append(card(t('runs.live'), live));
  await panel(view, t('debug.title'), async (reload) => {
    const d = await api('/api/debug').catch(() => null);
    const metrics = await api('/metrics').catch((e) => e.message);
    const audit = isAdmin() ? await api('/api/audit').catch(() => null) : null;
    const bp = d?.breakpoints ?? {};
    const setBp = (patch) => safe(async () => (await api('/api/debug/breakpoints', { body: patch }), reload()));
    const resume = (id, action) => safe(async () => (await api(`/api/debug/resume/${id}`, { body: { action } }), reload()));
    return [
      d ? card(t('debug.breakpoints'), h('div.row', {}, ...['llm', 'tool'].map((k) => h('button', { onclick: setBp({ [k]: !bp[k] }) }, `${k}: `, badge(bp[k])))), json(bp)) : null,
      d ? card(t('debug.paused'), table(d.paused, [['Step', (s) => s.id], ['Run', (s) => s.runId], ['Kind', (s) => s.kind], ['Payload', (s) => h('span.small', {}, JSON.stringify(s.payload).slice(0, 300))],
        ['', (s) => h('span', {}, h('button.primary', { onclick: resume(s.id, 'continue') }, t('debug.continue')), h('button.danger', { onclick: resume(s.id, 'abort') }, t('debug.abort')))]])) : null,
      audit ? card(`${t('debug.audit')} — integrity: ${audit.integrity.ok ? 'OK' : `broken at ${audit.integrity.brokenAt}`}`, table(audit.entries.slice(0, 50), [['Time', (a) => when(a.ts)], ['Actor', (a) => a.actor], ['Action', (a) => a.action], ['Target', (a) => a.target]])) : null,
      card(t('debug.metrics'), h('details', {}, h('summary', {}, '/metrics'), json(metrics))),
    ];
  });
}
export const stopDebug = () => liveSource?.close();

export const renderReflections = (view) => panel(view, t('reflections.title'), async () => {
  const r = await api('/api/reflections');
  return card(null, table(r.reflections, [['Time', (x) => when(x.created_at)], ['Run', (x) => x.run_id], [t('reflections.score'), (x) => (x.score ?? '') !== '' ? Number(x.score).toFixed(2) : ''], ['Verdict', (x) => x.verdict],
    [t('reflections.lessons'), (x) => h('ul.small', {}, (x.lessons || []).map((l) => h('li', {}, typeof l === 'string' ? l : JSON.stringify(l))))], ['Skill', (x) => x.skill]]));
});

export async function renderHelp(view) {
  // Two-pane layout with INDEPENDENT scrolling: the (long, alphabetical) topics list and the
  // selected topic's content each scroll on their own (.help-topics / .help-content in styles.css).
  // Without this, picking a topic near the bottom of the list rendered its content at the top of the
  // row — scrolled out of view — so it looked like "no detail shown". On open we also reset the
  // content pane to the top and scroll it into view so the detail is always visible immediately.
  const content = h('div.card.help-content');
  let links = [];
  const open = safe(async (name) => {
    const r = await api(`/api/help?topic=${encodeURIComponent(name)}&locale=${state.locale}`);
    content.innerHTML = markdown(r.content);
    content.scrollTop = 0;
    links.forEach((a) => a.classList.toggle('active', a.dataset.topic === name));
    content.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  const r = await api('/api/help');
  links = r.topics.map((x) => h('a', { href: '#', 'data-topic': x.name, onclick: (e) => (e.preventDefault(), open(x.name)) }, x.title));
  const topics = card(t('help.topics'), h('ul', {}, r.topics.map((x, i) => h('li', {}, links[i], h('div.small.muted', {}, x.summary)))));
  topics.classList.add('help-topics');
  view.append(h('h2', {}, t('help.title')), h('div.help-layout', {}, topics, content));
  open('getting-started');
}

export const renderAccount = (view) => panel(view, t('account.title'), async (reload) => {
  const [me, tk] = await Promise.all([api('/api/auth/me'), api('/api/tokens')]);
  const name = field(t('common.name'));
  const scopes = h('div.row', {}, tk.scopes.map((s) => h('label.small', {}, h('input', { type: 'checkbox', value: s, checked: s === 'chat' }), ` ${s}`)));
  const shown = h('div');
  const cur = field(t('auth.currentPassword', 'Current password'), { type: 'password', autocomplete: 'current-password' });
  const pw = field(t('auth.newPassword', 'New password'), { type: 'password', autocomplete: 'new-password' });
  const changePw = safe(async () => {
    if (!pw.value) return;
    const r = await api('/api/auth/me', { method: 'PATCH', body: { password: pw.value, currentPassword: cur.value } });
    if (r && r.token) setToken(r.token);
    cur.value = ''; pw.value = '';
    toast(t('common.saved'));
  });
  return [
    card(me.user.username, h('p', {}, `${t('users.role')}: ${me.user.role}`), h('div.row', {}, cur, pw, h('button', { onclick: changePw }, t('common.save')))),
    card(t('account.tokens'), table(tk.tokens, [[t('common.name'), (x) => x.name], [t('account.scopes'), (x) => (x.scopes || []).join(', ')], ['Created', (x) => when(x.createdAt)], ['Expires', (x) => when(x.expiresAt)], [t('common.status'), (x) => badge(!x.revoked, 'active', 'revoked')],
      ['', (x) => h('button.danger', { onclick: safe(async () => (await api(`/api/tokens/${x.id}`, { method: 'DELETE' }), reload())) }, '×')]]),
      h('h4', {}, t('account.newToken')), h('div.row', {}, name, h('button.primary', { onclick: safe(async () => {
        const r = await api('/api/tokens', { body: { name: name.value, scopes: [...scopes.querySelectorAll('input:checked')].map((c) => c.value) } });
        shown.replaceChildren(h('p', {}, t('account.tokenShown')), json(r.token));
      }) }, t('common.create'))), scopes, shown),
  ];
});



/**
 * Verification: evidence-based completion. Shows recent verification results (passed checks,
 * per-check breakdown, confidence vs threshold) and open escalations flagged for human review.
 * Includes a form to run an ad-hoc verification (test/schema/critic/assertion checks) via POST
 * /api/verify. Reads need audit.read; resolving escalations needs config.manage (admin).
 */
