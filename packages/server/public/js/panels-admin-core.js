/** Admin panels (core set): scheduler, integrations, models/router/budgets, users,
 * observability/debug, reflections, help, account. Split from panels-admin.js in Phase 5. */
import { api, badge, h, json, markdown, mcpBadge, safe, setToken, state, t, table, toast, when, word, apiCached} from './core.js';
import { confirmDialog, dangerConfirm, modal } from './modal.js';
import { card, field, isAdmin, panel } from './panels-common.js';
import { fill, forgetTests, priceText, qualityText, routePreview, testButton } from './llm-tools.js';
import { telegramCard } from './telegram-setup.js';

export const renderScheduler = (view) => panel(view, t('scheduler.title'), async (reload) => {
  const r = await api('/api/schedules');
  const whenIn = field(t('scheduler.when'), { className: 'grow' });
  const task = field(t('scheduler.task'), { className: 'grow' });
  // Times count in the scheduler's time zone; a task can have its own. Typing shows the known names.
  const zones = h('datalist', { id: 'time-zones' }, ...(Intl.supportedValuesOf?.('timeZone') ?? []).map((z) => h('option', { value: z })));
  const zoneField = (value = '') => field(fill(t('scheduler.zone', 'Zone: {zone}'), { zone: r.timezone }), { value, list: 'time-zones', autocomplete: 'off', 'aria-label': t('scheduler.zoneName', 'Time zone') });
  const zoneIn = zoneField();
  const history = h('div');
  const editor = h('div');
  const act = (s, a) => safe(async () => (await api(`/api/schedules/${s.id}/${a}`, { body: {} }), reload()));
  const showHistory = async (s) =>
    history.replaceChildren(card(`${t('scheduler.history')}: ${s.name}`, json((await api(`/api/schedules/${s.id}/history`)).runs)));
  // Inline editor: change name, schedule (when) and task of an existing schedule.
  const showEditor = (s) => {
    const nameIn = field(t('common.name'), { value: s.name, className: 'grow' });
    const before = s.nl || s.spec;
    const whenEdit = field(t('scheduler.when'), { value: before, className: 'grow' });
    const zoneEdit = zoneField(s.timezone);
    // Multi-line editor for the task description, pre-filled with the current task, so longer
    // instructions are comfortable to read and edit (not a cramped single-line field).
    const taskEdit = h('textarea', { className: 'grow', rows: '5', placeholder: t('scheduler.task'), style: 'width:100%;resize:vertical;min-height:6em' }, s.task || '');
    taskEdit.value = s.task || '';
    const save = safe(async () => {
      await api(`/api/schedules/${s.id}`, { method: 'PATCH', body: {
        name: nameIn.value, task: taskEdit.value, timezone: zoneEdit.value.trim(),
        // "tomorrow at 8" means another day when it is read again, so only a changed time is sent.
        ...(whenEdit.value === before ? {} : { when: whenEdit.value }),
      } });
      editor.replaceChildren();
      toast(t('common.saved'));
      await reload();
    });
    editor.replaceChildren(card(`${t('common.edit', 'Edit')}: ${s.name}`,
      h('div.row', {}, nameIn, whenEdit, zoneEdit),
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
      [t('common.name'), (s) => s.name], ['When', (s) => h('span', {}, s.nl || s.spec, s.timezone ? h('div.small.muted', {}, s.timezone) : null)], [t('scheduler.task'), (s) => h('span.small', {}, s.task)],
      [t('common.status'), (s) => badge(s.status === 'active', s.status, s.status)], [t('scheduler.next'), (s) => when(s.nextRun)],
      [t('common.actions'), (s) => h('span', {},
        s.status === 'active' ? h('button', { onclick: act(s, 'pause') }, t('common.pause')) : h('button', { onclick: act(s, 'resume') }, t('common.resume')),
        h('button', { onclick: runNow(s) }, t('scheduler.runNow')),
        h('button', { onclick: safe(() => showEditor(s)) }, t('common.edit', 'Edit')),
        h('button', { onclick: safe(() => showHistory(s)) }, t('scheduler.history')),
        h('button.danger', { onclick: safe(async () => { if (await confirmDialog(t('common.confirmDelete'), { danger: true })) (await api(`/api/schedules/${s.id}`, { method: 'DELETE' }), reload()); }) }, '×'))],
    ])),
    card(t('common.create'), h('div.row', {}, whenIn, zoneIn, task, h('button.primary', { onclick: safe(async () => (await api('/api/schedules', { body: { when: whenIn.value, task: task.value, timezone: zoneIn.value.trim(), delivery: { platform: 'web' } } }), reload())) }, t('common.create')))),
    editor,
    history,
    zones,
  ];
});

export const renderIntegrations = (view) => panel(view, t('integrations.title'), async (reload) => {
  const r = await api('/api/gateway');
  const ints = await api('/api/integrations').catch(() => ({ presets: [] }));
  const telegram = isAdmin() ? await api('/api/gateway/telegram').catch(() => null) : null;
  const code = field('ABC123');
  const toggleInt = (name, enable) => safe(async () => {
    const res = await api(`/api/integrations/${encodeURIComponent(name)}/${enable ? 'enable' : 'disable'}`, { body: {} });
    toast(!enable ? t('integrations.disabled', 'Switched off')
      : res.connected ? fill(t('integrations.nowConnected', 'Connected. New tools: {n}'), { n: res.tools })
        : res.connecting ? t('integrations.stillStarting', 'Switched on. The server is still starting.')
          : res.missingEnv?.length ? fill(t('integrations.waitsFor', 'Switched on. Mercury connects as soon as {env} is set in ~/.mercury/.env.'), { env: res.missingEnv.join(', ') })
            : fill(t('integrations.notStarted', 'Switched on, but the server could not be started: {error}'), { error: res.error ?? '' }),
    { variant: enable && res.error && !res.missingEnv?.length ? 'error' : 'success' });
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
    telegram ? telegramCard(telegram, reload) : null,
    card(t('integrations.mcp', 'MCP integrations'),
      h('p.small.muted', {}, t('integrations.mcpIntro', 'Optional connectors (Slack, Notion, Postgres, Playwright, …). All OFF by default. Toggling writes the preset into your config; secrets are NOT entered here — set the listed env vars in ~/.mercury/.env, then restart to connect.')),
      // Colour stands for the state only: what is switched off or made by others is not an alarm.
      h('div.int-table', {}, table(ints.presets.filter((p) => p.requiredEnv !== undefined && ['google-calendar','caldav','slack','playwright','puppeteer','brave-search','tavily','redis','postgres','discord','teams','notion','confluence','obsidian'].includes(p.name)), [
        [t('common.name'), (p) => h('div', {}, h('b', {}, p.name), h('div.small.muted', {}, p.description), h('code.small', {}, p.pkg),
          p.enabled && p.error && !p.missingEnv.length ? h('div.small.error', {}, p.error) : null)],
        [t('common.status'), (p) => mcpBadge(p)],
        ['Env vars', (p) => (!p.requiredEnv.length ? h('span.muted', {}, '—') : h('div.int-env', {}, p.requiredEnv.map((name) => {
          const gone = p.enabled && p.missingEnv.includes(name);
          return h('div', {}, h(`code.small${gone ? '.is-missing' : ''}`, {}, name), gone ? h('span.small.muted', {}, ` ${t('integrations.notSet', 'not set yet')}`) : null);
        })))],
        ['Source', (p) => h('span.small.muted', {}, word('states', p.provenance))],
        ['', (p) => isAdmin() ? (p.enabled
          ? h('button.danger', { onclick: toggleInt(p.name, false) }, t('common.disable', 'Disable'))
          : h('button.primary', { onclick: toggleInt(p.name, true) }, t('common.enable', 'Enable'))) : null],
      ]))),
    card(t('integrations.adapters'), r.enabled ? null : h('p.muted', {}, t('integrations.gatewayOff')),
      table(r.adapters, [[t('common.name'), (a) => a.name], ['Type', (a) => a.type],
        [t('common.status'), (a) => badge(a.status.connected, 'connected', a.enabled === false ? 'disabled' : 'offline')],
        ['Detail', (a) => h('span.small', {}, a.status.error || a.status.detail || '')], ['Last activity', (a) => when(a.status.lastActivity)],
        ['', (a) => isAdmin() ? (a.enabled === false
          ? h('button.primary', { onclick: toggleAdapter(a.name, true) }, t('common.enable', 'Enable'))
          : h('button.danger', { onclick: toggleAdapter(a.name, false) }, t('common.disable', 'Disable'))) : null]]),
      h('p.small.muted', {}, `${t('integrations.webhookPattern')}: `, h('code', {}, `${location.origin}/webhooks/<adapter>`))),
    card(t('integrations.pairCode'), h('div.row', {}, code, h('button.primary', { onclick: safe(async () => (await api(`/api/gateway/pair/${code.value.trim()}`, { body: {} }), toast(t('common.saved')), reload())) }, t('integrations.pairCode')))),
    card(t('integrations.identities'), table(r.identities, [['Platform', (i) => i.platform], ['External id', (i) => i.externalId ?? i.external_id], ['Name', (i) => i.displayName ?? i.display_name]])),
    isAdmin() ? card(t('integrations.pairing'), table(r.pairing, [['Code', (p) => h('code', {}, p.code)], ['Platform', (p) => p.platform], ['User', (p) => p.displayName || p.externalId], ['Created', (p) => when(p.createdAt)],
      ['', (p) => h('span', {}, h('button.primary', { onclick: safe(async () => (await api(`/api/gateway/pair/${p.code}`, { body: {} }), reload())) }, t('integrations.linkToMe')), h('button.danger', { onclick: safe(async () => (await api(`/api/gateway/pair/${p.code}`, { body: { reject: true } }), reload())) }, '×'))]])) : null,
    isAdmin() ? card(t('integrations.review'), table(r.review, [['Platform', (x) => x.item?.platform], ['Message', (x) => h('span.small', {}, x.item?.text)], ['Jev', (x) => h('span.small', {}, JSON.stringify(x.decision?.answers ?? x.decision ?? '').slice(0, 200))],
      ['', (x) => h('span', {}, ...['respond', 'dismiss'].map((action) => h('button', { onclick: safe(async () => (await api(`/api/gateway/review/${x.id}`, { body: { action } }), reload())) }, t(`integrations.${action}`))))]])) : null,
  ];
});

const laneBadge = (lane) => h(`span.badge.${lane === 'local' ? 'on' : lane === 'frontier' ? 'off' : ''}`, {}, lane || 'default');

export const renderModels = (view) => panel(view, t('models.title'), async (reload) => {
  const [m, b, d, tasks] = await Promise.all([apiCached('/api/models'), api('/api/budgets'), api('/api/decisions'), api('/api/tasks').catch(() => null)]);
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
      table(m.profiles, [['Model', (p) => h('code', {}, p.id)], [t('llm.quality', 'Quality'), (p) => p.quality], [t('models.lane', 'Lane'), (p) => laneBadge(p.lane)], ['Tags', (p) => p.tags.join(', ')], ['Context', (p) => p.contextWindow], ['$ in/out per 1M', (p) => `${p.costPer1MInput} / ${p.costPer1MOutput}`], [t('common.status'), (p) => badge(p.enabled)]])),
    econCard(),
    card(t('models.route'), h('p.small.muted', {}, t('llm.routeHint', 'Type a request to see which model auto would choose and why. No chat model is called.')), routePreview()),
    card(t('models.budgets'), table(b.rules, [['User', (r) => r.user], ['Model', (r) => r.model], ['Period', (r) => r.period], ['Max $', (r) => r.maxCost ?? ''], ['Max tokens', (r) => r.maxTokens ?? ''],
      ['', (r) => (String(r.id).startsWith('config_') ? h('span.small.muted', {}, 'config') : h('button.danger', { onclick: safe(async () => (await api(`/api/budgets/${r.id}`, { method: 'DELETE' }), reload())) }, '×'))]]),
      isAdmin() ? h('div.row', {}, ...Object.values(budget), h('button.primary', { onclick: safe(async () => (await api('/api/budgets', { body: { user: budget.user.value, model: budget.model.value, period: budget.period.value, maxCost: budget.maxCost.value ? Number(budget.maxCost.value) : undefined, maxTokens: budget.maxTokens.value ? Number(budget.maxTokens.value) : undefined } }), reload())) }, t('common.create'))) : null),
    card(t('models.usage'), table(b.report, [['Day', (r) => r.day], ['Model', (r) => r.model], ['Calls', (r) => r.calls], ['Tokens', (r) => r.tokens], ['Cost $', (r) => Number(r.cost).toFixed(4)]]), h('details', {}, h('summary', {}, 'Insights'), json(b.insights))),
    card(`${t('models.decisions')} — chain: ${d.chain.join(' → ')}`, h('p.small.muted', {}, `${t('models.calibration')}: n=${d.calibration?.n ?? 0} · Brier ${d.calibration?.brier != null ? Number(d.calibration.brier).toFixed(3) : '—'}`), h('details', {}, h('summary.small', {}, t('models.calibrationBins', 'Calibration bins')), json(d.calibration)),
      table(d.recent.slice(0, 30), [['Time', (x) => when(x.created_at)], ['Purpose', (x) => x.purpose], ['Provider', (x) => x.provider], ['Confidence', (x) => (x.confidence ?? '') !== '' ? Number(x.confidence).toFixed(2) : ''], ['Answer', (x) => h('span.small', {}, (x.answer && typeof x.answer === 'object' ? JSON.stringify(x.answer) : String(x.answer ?? '')).slice(0, 160))]])),
    card(t('models.tryDecision'), h('div.row', {}, state, h('button.primary', { onclick: safe(async () => tryOut.replaceChildren(json(await api('/api/decisions/try', { body: { state: state.value, questions: { sentiment: { type: 'choice', instructions: 'What is the sentiment of the text?', criteria: { positive: 'clearly positive', neutral: 'neither', negative: 'clearly negative' } }, urgent: { type: 'noul', instructions: 'Does this need an urgent response?' } } } })))) }, t('common.run'))), tryOut),
  ];
});

// ---- LLM panel helpers (v5.17.0, GAPS §2bt: edit/delete user-entered models and providers) ------
/** Provider types offered by the add and edit forms. */
const LLM_TYPES = ['openai-compatible', 'openai', 'openrouter', 'anthropic', 'ollama', 'lmstudio', 'chatllm'];
/** Well-known providers with the settings they need, so only the model name and the key are left to type. */
const KNOWN_PROVIDERS = [
  { id: 'openrouter', label: 'OpenRouter', type: 'openrouter', apiKeyEnv: 'OPENROUTER_API_KEY', example: 'openai/gpt-4o-mini' },
  { id: 'openai', label: 'OpenAI', type: 'openai', apiKeyEnv: 'OPENAI_API_KEY', example: 'gpt-4o-mini' },
  { id: 'anthropic', label: 'Anthropic', type: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', example: 'claude-sonnet-4-5' },
  { id: 'chatllm', label: 'Abacus.AI (RouteLLM)', type: 'chatllm', apiKeyEnv: 'CHATLLM_API_KEY', example: 'route-llm' },
  { id: 'gemini', label: 'Google Gemini', type: 'openai-compatible', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKeyEnv: 'GEMINI_API_KEY', example: 'gemini-2.0-flash' },
  { id: 'mistral', label: 'Mistral', type: 'openai-compatible', baseUrl: 'https://api.mistral.ai/v1', apiKeyEnv: 'MISTRAL_API_KEY', example: 'mistral-large-latest' },
  { id: 'groq', label: 'Groq', type: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', apiKeyEnv: 'GROQ_API_KEY', example: 'llama-3.3-70b-versatile' },
  { id: 'deepseek', label: 'DeepSeek', type: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', apiKeyEnv: 'DEEPSEEK_API_KEY', example: 'deepseek-chat' },
  { id: 'ollama', label: 'Ollama', type: 'ollama', baseUrl: 'http://localhost:11434/v1', example: 'llama3.2' },
  { id: 'lmstudio', label: 'LM Studio', type: 'lmstudio', baseUrl: 'http://localhost:1234/v1', example: 'qwen2.5-7b-instruct' },
];
const modalField = (label, hint, input) => h('label.modal-field', {}, h('span.modal-label', {}, label), hint ? h('span.modal-hint.small', {}, hint) : null, input);
const checkField = (box, label) => h('label.small.check-field', {}, box, label);
/** Fields that belong together: beside each other where there is room, below each other on a phone. */
const fieldGrid = (...fields) => h('div.modal-grid', {}, ...fields);
const fieldGroup = (title, ...nodes) => h('section.modal-group', {}, h('h4', {}, title), ...nodes);
const modalInput = (value, attrs = {}) => {
  const el = h('input.modal-input', { autocomplete: 'off', ...attrs });
  el.value = value ?? '';
  return el;
};
const typeSelect = (value) => h('select.modal-input', {},
  ...[...LLM_TYPES, ...(value && !LLM_TYPES.includes(value) ? [value] : [])].map((ty) => h('option', { value: ty, selected: ty === value || undefined }, ty)));
/** Short label of a model reference kind (why a model is in use). */
const refLabel = (kind) => ({
  active: t('llm.activeBadge', 'active'),
  default: t('llm.defaultBadge', 'default'),
  fallback: t('llm.fallbackBadge', 'fallback'),
  routing: t('llm.routingBadge', 'routing'),
})[kind] || kind;
/** Why a model cannot be deleted ('' when it can): the active model first, then other references. */
const modelDeleteBlock = (r) => {
  if (r.active) return t('llm.cannotDeleteActive', 'The active model cannot be deleted. Switch to another model first.');
  if (r.inUse && r.inUse.length) return fill(t('llm.cannotDeleteInUse', 'Cannot be deleted while it is in use as: {reasons}'), { reasons: r.inUse.map(refLabel).join(', ') });
  return '';
};
const providerDeleteBlock = (p) => {
  const users = [...new Set([...(p.models || []), ...(p.inUseBy || [])])];
  return users.length ? fill(t('llm.providerInUse', 'Cannot be deleted while it is used by: {users}'), { users: users.join(', ') }) : '';
};

/**
 * The provider part of the edit forms. `p` is a provider row from GET /api/llm/models, or undefined
 * for a provider that does not exist yet. values() returns only the fields that changed (all of them
 * for a new provider), so an unchanged provider is not re-created. The raw API key is write-only:
 * the field starts empty, blank keeps the stored key, the checkbox removes it.
 */
function providerFields(p, { withEnabled = false, preset } = {}) {
  const from = p ?? preset;
  const type = typeSelect(from?.type || 'openai-compatible');
  const baseUrl = modalInput(from?.baseUrl, { placeholder: 'https://api.example.com/v1' });
  const keyEnv = modalInput(from?.apiKeyEnv, { placeholder: 'OPENAI_API_KEY' });
  const apiKey = modalInput('', { type: 'password', autocomplete: 'new-password', placeholder: p?.hasApiKey ? t('llm.apiKeyKeep', 'leave blank to keep the stored key') : t('llm.apiKeyOptional', 'optional, prefer an env var') });
  const clearKey = h('input', { type: 'checkbox' });
  const enabled = h('input', { type: 'checkbox', checked: p ? p.enabled !== false : true });
  const nodes = [
    fieldGrid(
      modalField(t('llm.type', 'Type'), null, type),
      modalField(t('llm.apiKeyEnv', 'API key env var (optional)'), null, keyEnv)),
    modalField(t('llm.baseUrl', 'Base URL / endpoint (optional)'), null, baseUrl),
    modalField(t('llm.apiKey', 'API key (optional)'), t('llm.apiKeyHint', 'Write-only: a stored key is never shown. Prefer an env var so no secret is written to config.yaml.'), apiKey),
    p?.hasApiKey ? checkField(clearKey, t('llm.clearApiKey', 'Remove the stored API key')) : null,
    withEnabled ? checkField(enabled, t('llm.providerEnabled', 'Provider enabled')) : null,
  ].filter(Boolean); // replaceChildren() would render a null as the text "null"
  const values = () => {
    const out = {};
    const put = (k, v, was) => { if (!p || v !== (was ?? '')) out[k] = v; };
    put('type', type.value, p?.type);
    put('baseUrl', baseUrl.value.trim(), p?.baseUrl);
    put('apiKeyEnv', keyEnv.value.trim(), p?.apiKeyEnv);
    if (apiKey.value.trim()) out.apiKey = apiKey.value.trim();
    else if (clearKey.checked) out.clearApiKey = true;
    if (withEnabled && (!p || enabled.checked !== (p.enabled !== false))) out.enabled = enabled.checked;
    return out;
  };
  return { nodes, values };
}

const modalActions = (done, submit) => h('div.modal-actions', {},
  h('button.ghost', { onclick: () => done(null) }, t('common.cancel', 'Cancel')),
  h('button.primary', { onclick: submit }, t('common.save', 'Save')));

/**
 * Provider choice of the model form: the providers that are already set up, the well-known ones (their
 * address is filled in) and "Other" with a free id. value() is the provider id.
 */
function providerPicker(current, providers, onchange) {
  const known = KNOWN_PROVIDERS.filter((k) => !providers.some((p) => p.id === k.id));
  const listed = [...providers.map((p) => p.id), ...known.map((k) => k.id)];
  const start = current ?? listed[0];
  const opt = (value, label) => h('option', { value, selected: value === start || undefined }, label);
  const select = h('select.modal-input', {},
    providers.length ? h('optgroup', { label: t('llm.provReady', 'Already set up') }, ...providers.map((p) => opt(p.id, p.id))) : null,
    known.length ? h('optgroup', { label: t('llm.provKnown', 'Well-known providers') }, ...known.map((k) => opt(k.id, k.label))) : null,
    h('option', { value: '', selected: !listed.includes(start) || undefined }, t('llm.provOther', 'Other provider …')));
  const other = modalInput(listed.includes(start) ? '' : start, { placeholder: 'acme' });
  const otherField = modalField(t('llm.provider', 'Provider id'), t('llm.provOtherHint', 'A short name of your choice, for example acme.'), other);
  const sync = () => { otherField.hidden = select.value !== ''; };
  select.onchange = () => { sync(); onchange(); if (select.value === '') other.focus(); };
  other.onchange = onchange;
  sync();
  return {
    nodes: [
      modalField(t('llm.providerName', 'Provider'), null, select),
      otherField,
    ],
    value: () => (select.value || other.value.trim()),
    isOther: () => select.value === '',
  };
}

/**
 * Add a model (`r` is null) or edit a user-entered one: provider, model name, display name, context
 * window, output limit, tools/vision, what the router should know about it, and the settings of its provider (shared
 * by every model of that provider). Changing the provider re-renders the provider section for the new id
 * (editable, read-only, already set up or "will be created").
 */
function openModelForm(r, providers, reload) {
  return modal((done) => {
    const err = h('p.error.modal-error', { role: 'alert' });
    const nameIn = modalInput(r?.model);
    const dispIn = modalInput(r?.displayName && r.displayName !== r.id ? r.displayName : '', { placeholder: r?.id ?? '' });
    const ctxIn = modalInput(r?.contextWindow != null ? String(r.contextWindow) : '', { type: 'number', min: '1', step: '1' });
    const outIn = modalInput(r?.maxOutputTokens != null ? String(r.maxOutputTokens) : '', { type: 'number', min: '1', step: '1', placeholder: t('llm.maxOutputAuto', 'automatic') });
    const toolsBox = h('input', { type: 'checkbox', checked: r ? !!r.tools : true });
    const visionBox = h('input', { type: 'checkbox', checked: !!r?.vision });
    const enabledBox = h('input', { type: 'checkbox', checked: r ? r.enabled !== false : true });
    const number = (v, attrs) => modalInput(v == null ? '' : String(v), { type: 'number', min: '0', step: 'any', ...attrs });
    const qualityIn = number(r && !r.qualityEstimated ? r.rated : '', { max: '1', placeholder: r ? `≈ ${Number(r.quality).toFixed(2)}` : '' });
    const inPrice = number(r?.costPer1MInput || '', {});
    const outPrice = number(r?.costPer1MOutput || '', {});
    const dispField = modalField(t('llm.displayName', 'Display name (optional)'), null, dispIn);
    const provBox = h('section.modal-group.llm-provider-section');
    let prov = null; // the editable provider fields, or null when there is nothing to edit here
    const renderProvider = () => {
      const pid = picker.value();
      const p = providers.find((x) => x.id === pid);
      const preset = KNOWN_PROVIDERS.find((x) => x.id === pid);
      nameIn.placeholder = preset?.example ?? 'gpt-4o-mini';
      dispField.classList.toggle('modal-full', !picker.isOther()); // three fields: the last one fills its row
      prov = null;
      if (p && !p.userDefined) {
        provBox.replaceChildren(h('p.modal-hint', {}, r
          ? fill(t('llm.providerReadOnly', 'Provider "{provider}" is built-in or comes from the environment; its settings are read-only.'), { provider: pid })
          : fill(t('llm.providerReady', 'Provider "{provider}" is already set up. Its address and key are used for this model too.'), { provider: pid })));
        return;
      }
      if (p && !r) {
        provBox.replaceChildren(h('p.modal-hint', {}, fill(t('llm.providerReady', 'Provider "{provider}" is already set up. Its address and key are used for this model too.'), { provider: pid })));
        return;
      }
      prov = providerFields(p, { preset });
      provBox.replaceChildren(
        h('h4', {}, `${t('llm.providerSection', 'Provider settings')}: ${pid || '?'}`),
        h('p.modal-hint', {}, p
          ? fill(t('llm.providerShared', 'These settings belong to provider "{provider}" and are shared by every model of that provider ({models}).'), { provider: pid, models: (p.models || []).join(', ') || r.id })
          : fill(t('llm.providerNew', 'Provider "{provider}" does not exist yet and will be created with these settings.'), { provider: pid || '?' })),
        ...prov.nodes);
    };
    const picker = providerPicker(r?.provider, providers, () => renderProvider());
    renderProvider();
    const submit = safe(async () => {
      err.textContent = '';
      const body = {
        provider: picker.value(), model: nameIn.value.trim(), displayName: dispIn.value.trim(), modelEnabled: enabledBox.checked,
        quality: qualityIn.value.trim(), costPer1MInput: inPrice.value.trim(), costPer1MOutput: outPrice.value.trim(),
        ...(ctxIn.value.trim() ? { contextWindow: Number(ctxIn.value) } : {}),
        ...(outIn.value.trim() !== String(r?.maxOutputTokens ?? '') ? { maxOutputTokens: outIn.value.trim() } : {}),
        // When adding, untouched capabilities are left out: the server derives them from the model name.
        ...(r || capsTouched ? { tools: toolsBox.checked, vision: visionBox.checked } : {}),
        ...(prov ? prov.values() : {}),
      };
      if (!body.provider || !body.model) { err.textContent = t('llm.addMissing', 'Provider and model id are required'); showError(); return; }
      if (ctxIn.value.trim() && outIn.value.trim() && Number(outIn.value) >= Number(ctxIn.value)) { err.textContent = t('llm.maxOutputTooHigh', 'The maximum output tokens must be smaller than the context window: the question and the answer share it.'); showError(); return; }
      try {
        if (r) {
          const res = await api(`/api/llm/models/${encodeURIComponent(r.id)}`, { method: 'PUT', body });
          forgetTests(r.id);
          if (prov && Object.keys(prov.values()).length) forgetTests(`${body.provider}/`);
          toast(res.renamed ? `${t('llm.renamed', 'Renamed')}: ${res.previousId} → ${res.id}` : `${t('llm.updated', 'Saved')}: ${res.id}`, { variant: 'success' });
        } else {
          const res = await api('/api/llm/models', { body });
          forgetTests(res.id);
          toast(`${t('llm.added', 'Model added')}: ${res.id}`, { variant: 'success' });
        }
        done(true);
        await reload();
      } catch (e) {
        err.textContent = e.message || String(e);
        showError();
      }
    });
    const showError = () => err.scrollIntoView({ block: 'nearest' });
    let capsTouched = false;
    toolsBox.onchange = visionBox.onchange = () => { capsTouched = true; };
    return [
      h('p.modal-body', {}, !r ? t('llm.addHint', 'The model can be used right after saving. Press "Test connection" in the list to check it.')
        : r.active ? t('llm.editActiveHint', 'This is the active model. Changes apply immediately; a rename keeps it active.') : t('llm.editHint', 'Changes apply immediately and are saved to config.yaml.')),
      fieldGrid(
        ...picker.nodes,
        modalField(t('llm.modelName', 'Model name'), t('llm.modelNameHint', 'Exactly as the provider spells it.'), nameIn),
        dispField),
      ...(r ? [] : [provBox]),
      h('details.llm-more', { open: Boolean(r) }, h('summary', {}, t('llm.moreSettings', 'More settings (optional)')),
        fieldGroup(t('llm.groupSize', 'Size'),
          fieldGrid(
            modalField(t('llm.contextWindow', 'Context window (tokens)'), r ? t('llm.contextHintEdit', 'Question, history and answer together.') : t('llm.contextHint', 'Empty = taken from the model name.'), ctxIn),
            modalField(t('llm.maxOutput', 'Maximum output tokens'), t('llm.maxOutputHint', 'How long one answer may get. Empty = as long as the provider allows.'), outIn))),
        fieldGroup(t('llm.groupAbilities', 'Abilities'),
          h('div.check-row', {},
            checkField(toolsBox, t('llm.toolsLong', 'Can use tools')),
            checkField(visionBox, t('llm.visionLong', 'Can read images')),
            checkField(enabledBox, t('llm.modelEnabled', 'Model enabled (auto may choose it)')))),
        fieldGroup(t('llm.groupAuto', 'Quality and prices (for auto)'),
          h('div.modal-grid.modal-grid-3', {},
            modalField(t('llm.quality', 'Quality'), t('llm.qualityHint', '0 (weak) to 1 (best). Empty = estimated.'), qualityIn),
            modalField(t('llm.priceIn', 'Input price'), t('llm.priceHint', '$ per 1M tokens. Empty = unknown.'), inPrice),
            modalField(t('llm.priceOut', 'Output price'), t('llm.priceHint', '$ per 1M tokens. Empty = unknown.'), outPrice)))),
      ...(r ? [provBox] : []),
      err,
      modalActions(done, submit),
    ];
  }, { title: r ? `${t('llm.editModel', 'Edit model')}: ${r.id}` : t('llm.addModel', 'Add a model'), cancelValue: null, wide: true });
}

/** Edit a user-entered provider: type, base URL, API key env var, raw key (write-only), enabled. */
function openProviderForm(p, reload) {
  return modal((done) => {
    const err = h('p.error.modal-error');
    const f = providerFields(p, { withEnabled: true });
    const submit = safe(async () => {
      err.textContent = '';
      const body = f.values();
      if (!Object.keys(body).length) { done(null); return; }
      try {
        await api(`/api/llm/providers/${encodeURIComponent(p.id)}`, { method: 'PUT', body });
        forgetTests(`${p.id}/`);
        toast(`${t('llm.updated', 'Saved')}: ${p.id}`, { variant: 'success' });
        done(true);
        await reload();
      } catch (e) {
        err.textContent = e.message || String(e);
      }
    });
    return [
      h('p.modal-body', {}, fill(t('llm.providerShared', 'These settings belong to provider "{provider}" and are shared by every model of that provider ({models}).'), { provider: p.id, models: (p.models || []).join(', ') || t('llm.keyNone', 'none') })),
      ...f.nodes,
      err,
      modalActions(done, submit),
    ];
  }, { title: `${t('llm.editProvider', 'Edit provider')}: ${p.id}`, cancelValue: null, wide: true });
}

/**
 * LLM panel. v5.20.0: activate and test every model in the list, router preview. v5.3.0: inspect the active provider/model and switch it on the fly (live; "save" also
 * writes llm.defaultModel to config.yaml). v5.5.0: add a model. v5.17.0 (GAPS §2bt): edit or delete
 * the models and providers a user entered (llm.models / llm.providers); built-in and env-derived
 * entries stay read-only, and the active model (or one in the default/fallback/routing chain) cannot
 * be deleted. Admins (config.manage) can change things; everyone with access can view.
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
  const persistBox = h('input', { type: 'checkbox', checked: true });
  const apply = safe(async () => {
    const model = sel.value;
    const r = await api('/api/llm/active', { body: { model, persist: persistBox.checked } });
    toast(`${t('llm.switched', 'Active model')}: ${r.active}${r.persisted ? ` ${t('llm.persisted', '(saved to config)')}` : ` ${t('llm.liveOnly', '(until the next restart)')}`}`);
    await reload();
  });

  // --- Activate (v5.20.0): one click in the list; saved, so it also holds after a restart ---
  const activate = (model) => safe(async () => {
    const r = await api('/api/llm/active', { body: { model, persist: true } });
    toast(`${t('llm.switched', 'Active model')}: ${r.active}${r.persisted ? ` ${t('llm.persisted', '(saved to config)')}` : ` ${t('llm.liveOnly', '(until the next restart)')}`}`, { variant: 'success' });
    await reload();
  });
  const activateButton = (r) => {
    if (r.active) return h('button', { disabled: true }, t('llm.isActive', 'Active'));
    const off = r.enabled === false ? t('llm.activateDisabled', 'This model is disabled. Enable it under Edit first.') : '';
    return h('span', { title: off || null }, h('button', { onclick: activate(r.id), disabled: Boolean(off), 'aria-label': `${t('llm.activate', 'Activate')}: ${r.id}` }, t('llm.activate', 'Activate')));
  };

  // --- Edit / delete (admin, user-entered entries only; v5.17.0) ---
  const builtinTag = () => h('span.badge', { title: t('llm.builtinHint', 'Built-in and environment-derived entries are read-only. Only entries added here or in config.yaml (llm.models / llm.providers) can be changed.') }, t('llm.builtin', 'built-in'));
  const deleteModel = (r) => safe(async () => {
    if (!(await dangerConfirm(t('llm.deleteModelConfirm', 'Delete this model? It is removed from config.yaml and from the running server.'), { expected: r.id, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') }))) return;
    await api(`/api/llm/models/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
    forgetTests(r.id);
    toast(`${t('llm.deleted', 'Deleted')}: ${r.id}`, { variant: 'success' });
    await reload();
  });
  const deleteProvider = (p) => safe(async () => {
    if (!(await dangerConfirm(t('llm.deleteProviderConfirm', 'Delete this provider? It is removed from config.yaml and from the running server.'), { expected: p.id, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') }))) return;
    await api(`/api/llm/providers/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    forgetTests(`${p.id}/`);
    toast(`${t('llm.deleted', 'Deleted')}: ${p.id}`, { variant: 'success' });
    await reload();
  });
  // A disabled Delete keeps its reason as a tooltip (on the wrapper too, since disabled buttons
  // do not receive hover events in every browser).
  const deleteButton = (onclick, block) => h('span.llm-delete', { title: block || null },
    h('button.danger', { onclick, disabled: Boolean(block), title: block || null, 'aria-label': block || t('common.delete') }, t('common.delete')));
  // A model that is only set as active/default/fallback/route has no entry yet; one click adds it, and
  // then it can be edited like any other (v5.20.1).
  const addToListButton = (r) => h('button', {
    title: t('llm.addToListHint', 'This model is in use but has no entry of its own. Add it to edit its name, quality and prices.'),
    onclick: safe(async () => {
      await api('/api/llm/models', { body: { provider: r.provider, model: r.model } });
      toast(`${t('llm.added', 'Model added')}: ${r.id}`, { variant: 'success' });
      await reload();
    }),
  }, t('llm.addToList', 'Add to list'));
  const modelActions = (r) => h('span.llm-actions', {}, activateButton(r),
    ...(r.editable
      ? [h('button', { onclick: safe(() => openModelForm(r, cfg.providers, reload)) }, t('common.edit', 'Edit')),
          deleteButton(deleteModel(r), modelDeleteBlock(r))]
      : r.listed === false ? [addToListButton(r)] : [builtinTag()]));
  const providerActions = (p) => (p.userDefined
    ? h('span.llm-actions', {},
        h('button', { onclick: safe(() => openProviderForm(p, reload)) }, t('common.edit', 'Edit')),
        deleteButton(deleteProvider(p), providerDeleteBlock(p)))
    : builtinTag());
  const usage = (r) => h('span', {},
    ...(r.inUse || []).map((k) => h(`span.badge${k === 'active' ? '.on' : ''}`, { style: 'margin-right:.25rem' }, refLabel(k))),
    r.enabled === false ? h('span.badge.off', {}, t('common.disabled', 'disabled')) : null,
    r.ready === false ? h('span.badge.off', {}, t('llm.routeNoKey', 'no API key')) : null);
  const sourceLabel = (p) => ({ config: t('llm.sourceConfig', 'user-entered'), environment: t('llm.sourceEnvironment', 'environment'), 'built-in': t('llm.sourceBuiltin', 'built-in') })[p.source] || p.source || '';
  const keyCell = (p) => (p.apiKeyEnv ? h('code', {}, p.apiKeyEnv) : p.hasApiKey ? h('span.badge', {}, t('llm.keyStored', 'stored key')) : h('span.muted', {}, t('llm.keyNone', 'none')));

  // Size, capabilities, quality and price as small labels under the name: this keeps the table narrow
  // enough for the test and action buttons, however many models there are.
  const modelFacts = (r) => h('div.llm-facts', {}, ...[
    [fill(t('llm.contextShort', '{n} tokens'), { n: Number(r.contextWindow).toLocaleString(state.locale) }), t('llm.contextWindow', 'Context window (tokens)')],
    r.maxOutputTokens ? [fill(t('llm.maxOutputShort', 'output up to {n}'), { n: Number(r.maxOutputTokens).toLocaleString(state.locale) }), t('llm.maxOutput', 'Maximum output tokens')] : null,
    r.temperature != null ? [fill(t('llm.temperatureShort', 'temperature {n}'), { n: r.temperature }), t('llm.temperatureHint', 'Set for this model in config.yaml (params).')] : null,
    r.tools ? [t('llm.tools', 'Tools'), t('llm.toolsLong', 'Can use tools')] : null,
    r.vision ? [t('llm.vision', 'Vision'), t('llm.visionLong', 'Can read images')] : null,
    [`${t('llm.quality', 'Quality')} ${qualityText(r)}`],
    [`${t('llm.priceShort', 'Price')} ${priceText(r)}`],
  ].filter(Boolean).map(([text, title]) => h('span.llm-fact', { title: title ?? null }, text)));
  const modelCols = [
    [t('llm.model', 'Model'), (r) => h('div', {},
      r.displayName && r.displayName !== r.id ? h('div.llm-name', {}, r.displayName) : null,
      h('code.llm-id', {}, r.id),
      modelFacts(r))],
    [t('llm.usage', 'In use'), usage],
    ...(isAdmin() ? [[t('llm.connection', 'Connection'), (r) => testButton(r.id)]] : []),
    ...(isAdmin() ? [[t('common.actions', 'Actions'), modelActions]] : []),
  ];
  // A search field once the list gets long. It hides rows instead of drawing them again, so a running
  // connection test keeps its place.
  const modelTable = h('div.llm-table.llm-models', {}, table(cfg.models, modelCols));
  const rows = [...modelTable.querySelectorAll('tbody tr')];
  const search = field(t('llm.search', 'Search models'), { type: 'search', className: 'grow' });
  search.setAttribute('aria-label', t('llm.search', 'Search models'));
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    cfg.models.forEach((r, i) => { if (rows[i]) rows[i].hidden = !!q && !`${r.id} ${r.displayName ?? ''}`.toLowerCase().includes(q); });
  });
  // Id + type and status + source share a column each, so the actions fit without a horizontal scroll.
  const providerCols = [
    [t('llm.provider', 'Provider id'), (p) => h('div', {}, h('code', {}, p.id), h('div.small.muted', { title: t('llm.type', 'Type') }, p.type))],
    [t('llm.baseUrlShort', 'Base URL'), (p) => (p.baseUrl ? h('code.small.llm-url', {}, p.baseUrl) : '')],
    [t('llm.apiKeyCol', 'API key'), keyCell],
    [t('common.status', 'Status'), (p) => h('div', {},
      badge(p.enabled !== false, t('common.enabled', 'enabled'), t('common.disabled', 'disabled')),
      h('div.small.muted', { title: t('llm.source', 'Source') }, sourceLabel(p)))],
    [t('llm.usedBy', 'Used by'), (p) => h('span.small', {}, [...new Set([...(p.models || []), ...(p.inUseBy || [])])].join(', '))],
    ...(isAdmin() ? [[t('common.actions', 'Actions'), providerActions]] : []),
  ];

  return [
    card(t('llm.active', 'Active model'),
      h('p', {}, h('code', {}, d.active),
        d.default ? h('span.small.muted', {}, ` · ${t('llm.configured', 'configured default')}: ${d.default.provider}/${d.default.model}`) : null),
      h('p.small.muted', {}, t('llm.liveHint', 'The active model answers every new request. A change applies at once; with the box ticked it also holds after a restart.')),
      isAdmin()
        ? h('div', {}, h('div.row', {}, sel, h('button.primary', { onclick: apply }, t('llm.switch', 'Switch model'))),
            h('label.small.muted', { style: 'display:flex;gap:.4rem;align-items:center;margin-top:.4rem' }, persistBox, t('llm.persist', 'Save to config (persist across restarts)')))
        : h('p.small.muted', {}, t('llm.adminOnly', 'Admin only.'))),
    card(t('llm.models', 'Configured models'),
      isAdmin() ? h('p.small.muted', {}, t('llm.manageHint', 'Add as many models as you like. "Activate" makes a model answer all requests. "Test connection" turns green when the model answers, yellow when it answers with problems and red when it does not.')) : null,
      isAdmin() ? h('div.row.llm-toolbar', {},
        h('button.primary', { onclick: safe(() => openModelForm(null, cfg.providers, reload)) }, t('llm.addModel', 'Add a model')),
        cfg.models.length > 10 ? search : null) : null,
      cfg.models.length
        ? modelTable
        : h('p.small.muted', {}, t('llm.noModels', 'No model profiles configured yet.'))),
    card(t('llm.router', 'Router (auto)'),
      h('p', {}, d.active === 'auto'
        ? h('span.badge.on', {}, t('llm.routerOn', 'auto is active'))
        : h('span.badge', {}, t('llm.routerOff', 'auto is not active')),
        d.active === 'auto' ? null : h('span.small.muted', {}, ` ${fill(t('llm.routerFixed', 'Every request goes to {model}.'), { model: d.active })}`)),
      h('p.small.muted', {}, t('llm.routerHint', 'With auto, Mercury estimates how hard each request is and takes the cheapest enabled model that is good enough. Easy requests can go to a local model. If the chosen model fails, the next one takes over.')),
      isAdmin() && d.active !== 'auto' ? h('div.row', {}, h('button', { onclick: activate('auto') }, t('llm.routerUse', 'Use auto'))) : null,
      h('p.small', {}, t('llm.routeHint', 'Type a request to see which model auto would choose and why. No chat model is called.')),
      routePreview()),
    card(t('llm.fallbacks', 'Fallback chain'),
      d.fallbacks.length
        ? h('ol.small', {}, ...d.fallbacks.map((id) => h('li', {}, h('code', {}, id))))
        : h('p.small.muted', {}, t('llm.noFallbacks', 'No fallback chain configured. Add one in config.yaml (llm.fallbacks) or with `mercury fallback add`.'))),
    card(t('llm.providers', 'Configured providers'),
      cfg.providers.length
        ? [isAdmin() ? h('p.small.muted', {}, t('llm.providerCardHint', 'Provider settings (type, base URL, API key) are shared by every model of that provider. A provider cannot be deleted while a model still uses it.')) : null, h('div.llm-table', {}, table(cfg.providers, providerCols))]
        : h('p.small.muted', {}, t('llm.noProviders', 'No providers configured.'))),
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
      audit ? card(`${t('debug.audit')} — ${audit.integrity.ok ? t('debug.integrityOk') : `${t('debug.integrityBroken')} ${audit.integrity.brokenAt}`}`, table(audit.entries.slice(0, 50), [['Time', (a) => when(a.ts)], ['Actor', (a) => a.actor], ['Action', (a) => a.action], ['Target', (a) => a.target]])) : null,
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
