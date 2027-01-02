/** Panels: sessions, runs (agent/subagent viewer), workflows, memory, skills, tools & MCP. */
import { api, badge, h, json, mcpBadge, safe, stream, t, table, toast, when } from './core.js';
import { confirmDialog, promptDialog, dangerConfirm, runToolForm, modal } from './modal.js';
import { openSession } from './chat.js';
import { isAdmin } from './panels-common.js';
import { filePicker } from './file-picker.js';
import { loadingCard } from './tool-loading.js';

const field = (placeholder, attrs = {}) => h('input', { placeholder, ...attrs });
const refreshBtn = (fn) => h('button', { onclick: safe(fn) }, t('common.refresh'));

/**
 * Traffic-light indicator for a run's status (Runs table + run detail). Per the UI spec:
 * red + blinking = running, green = completed, yellow = error/blocked, grey = stopped/unknown.
 * Reuses the agent-status strip colours and the `tl-blink` keyframes from styles.css.
 */
const RUN_LIGHT = {
  running: 'red', 'in-progress': 'red', in_progress: 'red', active: 'red', streaming: 'red',
  completed: 'green', done: 'green', ok: 'green', success: 'green',
  error: 'yellow', failed: 'yellow', failure: 'yellow', blocked: 'yellow',
  stopped: 'grey', cancelled: 'grey', canceled: 'grey',
};
function runLight(status) {
  const s = String(status ?? '').toLowerCase();
  const color = RUN_LIGHT[s] || 'grey';
  const cls = `span.run-light.${color}${color === 'red' ? '.pulsing' : ''}`;
  return h(cls, { title: status ?? '' }, h('span.rl-dot'), h('span.rl-label', {}, status ?? '—'));
}

/**
 * Soft-undo delete: there is no session-restore endpoint, so we hold the (committed) DELETE for a
 * few seconds behind an Undo toast. Clicking Undo cancels before anything is sent to the server.
 */
function softDeleteSession(id, reload) {
  let cancelled = false;
  const timer = setTimeout(safe(async () => { if (cancelled) return; await api(`/api/sessions/${id}`, { method: 'DELETE' }); reload(); }), 5000);
  toast(t('sessions.deleted', 'Session deleted'), { variant: 'success', undo: () => { cancelled = true; clearTimeout(timer); }, duration: 5000 });
}

export async function renderSessions(view, go) {
  const q = field(t('common.search'));
  const list = h('div');
  // "Delete all" (v5.22.0): asks first with the real number of sessions, and sends nothing unless the
  // user approves. Cancel, Esc and a click beside the dialog all count as "no".
  const deleteAll = async () => {
    const { total, own } = await api('/api/sessions');
    if (!total) return load();
    const others = total - own;
    const question = (others > 0 ? t('sessions.deleteAllAskUsers') : t('sessions.deleteAllAsk')).replace('{n}', String(total)).replace('{o}', String(others));
    const approved = await confirmDialog([h('strong', {}, question), h('br'), h('br'), t('sessions.deleteAllNote')], { title: t('sessions.deleteAllTitle'), okLabel: t('sessions.deleteAll'), danger: true });
    if (approved !== true) return undefined;
    const r = await api('/api/sessions?confirm=all', { method: 'DELETE' });
    openSession(undefined); // the chat must not reopen a session that no longer exists
    q.value = '';
    await load();
    toast(t('sessions.deletedAll').replace('{n}', String(r.deleted)), { variant: 'success' });
    return undefined;
  };
  const deleteAllBtn = h('button.danger', { onclick: safe(deleteAll) }, t('sessions.deleteAll'));
  const load = async () => {
    const r = await api(`/api/sessions${q.value ? `?q=${encodeURIComponent(q.value)}` : ''}`);
    if (typeof r.total === 'number') deleteAllBtn.disabled = r.total === 0;
    const rows = r.sessions ?? r.hits.map((x) => ({ id: x.sessionId, title: `${x.title} — ${x.snippet}`, updated_at: x.createdAt }));
    // Sessions with a live background agent still generating (§2bb) get a processing spinner badge.
    const running = new Set(Array.isArray(r.running) ? r.running : []);
    list.replaceChildren(table(rows, [
      [t('common.name'), (s) => running.has(s.id)
        ? h('span', {}, s.title || s.id, h('span.session-spinner', { title: t('sessions.processing') }))
        : (s.title || s.id)],
      ['Platform', (s) => s.platform],
      ['Updated', (s) => when(s.updated_at)],
      [t('common.actions'), (s) => h('span', {},
        h('button', { onclick: () => (openSession(s.id), go('chat')) }, t('sessions.continue')),
        h('button', { onclick: safe(async () => { const title = await promptDialog(t('sessions.rename'), { defaultValue: s.title || '' }); if (title !== null) (await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { title } }), load()); }) }, t('sessions.rename')),
        h('button.danger', { onclick: safe(async () => { if (await confirmDialog(t('common.confirmDelete'), { danger: true })) softDeleteSession(s.id, load); }) }, t('common.delete')))],
    ]));
  };
  q.onkeydown = (e) => e.key === 'Enter' && safe(load)();
  view.append(h('h2', {}, t('sessions.title')), h('div.row', {}, q, refreshBtn(load), deleteAllBtn), h('div.card', {}, list));
  await load();
  await renderWorkspaceCard(view);
}

/**
 * Per-user workspace card (v5.3.0): shows the user's private workspace path and the files in it
 * (uploaded attachments + agent-produced documents). Appended to the sessions/work view.
 */
async function renderWorkspaceCard(view) {
  const ws = await api('/api/workspace').catch(() => null);
  if (!ws) return;
  const body = h('div');
  body.append(
    h('p.small.muted', {}, t('workspace.intro', 'Your private workspace — uploaded files and documents the agent produces for you are kept here.')),
    h('p', {}, h('code', {}, ws.dir)),
    ws.files.length
      ? table(ws.files, [
        [t('common.name', 'Name'), (f) => h('code', {}, f.name)],
        [t('workspace.folder', 'Folder'), (f) => f.subdir],
        [t('workspace.size', 'Size'), (f) => `${f.size}`],
        [t('workspace.modified', 'Modified'), (f) => when(f.modified)],
      ])
      : h('p.small.muted', {}, t('workspace.empty', 'No files yet. Uploaded attachments and generated documents will appear here.')),
  );
  view.append(h('h2', {}, t('workspace.title', 'Workspace')), h('div.card', {}, body));
}

export async function renderRuns(view) {
  // Separate detail box below the table: clicking a run (or a child subagent) renders the run's
  // status, input/task, FINAL result and the full intermediate event flow here, and scrolls to it.
  const detail = h('div.run-detail');
  const showRun = async (id) => {
    const r = await api(`/api/runs/${id}/events`);
    const run = r.run || {};
    const meta = [
      run.kind ? h('span.badge', {}, run.kind) : null,
      run.model ? h('span.small.muted', {}, run.model) : null,
      run.workflow ? h('span.small.muted', {}, `${t('runs.workflow')}: ${run.workflow}`) : null,
      run.started_at ? h('span.small.muted', {}, `${when(run.started_at)}${run.ended_at ? ` → ${when(run.ended_at)}` : ''}`) : null,
    ].filter(Boolean);
    detail.replaceChildren(h('div.card.run-detail-card', {},
      h('div.row.run-detail-head', {},
        h('h3', {}, `${t('runs.events')} — ${id}`),
        run.status ? runLight(run.status) : null,
        h('button.ghost.run-detail-close', { onclick: () => detail.replaceChildren() }, t('common.close'))),
      meta.length ? h('div.row.run-detail-meta', {}, meta) : null,
      run.input ? h('details.run-io', {}, h('summary', {}, t('runs.input')), json(run.input)) : null,
      run.output ? h('div.run-result', {}, h('h4', {}, t('runs.result')), json(run.output)) : null,
      r.children.length ? h('p.run-children', {}, `${t('runs.children')}: `, r.children.map((c) => h('a', { href: '#', onclick: (e) => (e.preventDefault(), safe(showRun)(c.id)) }, `${c.id} (${c.kind}, ${c.status}) `))) : null,
      h('h4', {}, t('runs.flow')),
      table(r.events, [['Time', (e) => new Date(e.ts).toLocaleTimeString()], ['Type', (e) => h('code', {}, e.type)], ['Data', (e) => h('div.small', {}, JSON.stringify(e.data).slice(0, 300))]])));
    detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const r = await api('/api/runs');
  view.append(h('h2', {}, t('runs.title')), h('div.card', {}, table(r.runs, [
    [t('common.status'), (x) => runLight(x.status)],
    ['Run', (x) => h('a', { href: '#', onclick: (e) => (e.preventDefault(), safe(showRun)(x.id)) }, x.id)],
    ['Kind', (x) => x.kind], ['Parent', (x) => x.parent_run_id],
    ['Model', (x) => x.model], ['Started', (x) => when(x.started_at)],
  ])), detail);
}

/**
 * Create-workflow form (§2ad). The Templates card is now leverageable: each template row and a
 * general "New workflow" button open this modal, prefilled with a coordination `type`. On submit it
 * POSTs a WorkflowSpec to the existing `POST /api/workflows` and, on success, reloads the panel so
 * the new workflow shows in the workflows table (where it can be Run). Dependency-free; built with
 * the shared `modal()` helper. Agents are entered as one-per-line `name` or `name: role` (a single
 * default agent "agent" is prefilled so a minimal valid workflow saves in one click). `name` is
 * validated client-side against the server's /^[\w-]{1,64}$/ shape before POSTing; server-side
 * validation (and the admin-only overwrite 403) is surfaced via the toast error path.
 */
const NAME_RE = /^[\w-]{1,64}$/;
function parseAgents(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(':');
      if (i === -1) return { name: l };
      const name = l.slice(0, i).trim();
      const role = l.slice(i + 1).trim();
      return role ? { name, role } : { name };
    })
    .filter((a) => a.name);
}
function openWorkflowForm(types, defaultType, reload, existing) {
  return modal((done) => {
    const err = h('p.error.modal-error');
    const name = h('input.modal-input', { placeholder: 'my-workflow', autocomplete: 'off' });
    const desc = h('input.modal-input', { placeholder: t('common.description') });
    const typeSel = h('select.modal-input', {}, (types || []).map((ty) => h('option', { value: ty.type, selected: ty.type === defaultType || undefined }, ty.type)));
    const agents = h('textarea.modal-input', { rows: 4 }, 'agent');
    agents.value = 'agent';
    if (existing) {
      name.value = existing.name; name.readOnly = true;
      desc.value = existing.description || '';
      agents.value = (existing.agents || []).map((a) => (a.role ? `${a.name}: ${a.role}` : a.name)).join('\n') || 'agent';
    }
    const submit = safe(async () => {
      err.textContent = '';
      const nm = name.value.trim();
      if (!NAME_RE.test(nm)) { err.textContent = t('workflows.nameHint'); return; }
      const spec = { name: nm, description: desc.value.trim() || undefined, type: typeSel.value, agents: parseAgents(agents.value) };
      try {
        if (existing) {
          await api(`/api/workflows/${encodeURIComponent(nm)}`, { method: 'PUT', body: { ...existing, ...spec, source: undefined } });
          toast(t('common.saved'), { variant: 'success' });
        } else {
          await api('/api/workflows', { body: spec });
          toast(t('workflows.created'), { variant: 'success' });
        }
        done(true);
        reload();
      } catch (e) {
        err.textContent = e.message || String(e);
      }
    });
    const row = h('div.modal-actions', {},
      h('button.ghost', { onclick: () => done(null) }, t('common.cancel', 'Cancel')),
      h('button.primary', { onclick: submit }, existing ? t('common.save') : t('common.create')));
    return [
      h('p.modal-body', {}, existing ? t('workflows.editIntro') : t('workflows.createIntro')),
      h('label.modal-field', {}, h('span.modal-label', {}, `${t('common.name')} *`), h('span.modal-hint.small', {}, t('workflows.nameHint')), name),
      h('label.modal-field', {}, h('span.modal-label', {}, t('common.description')), desc),
      h('label.modal-field', {}, h('span.modal-label', {}, t('workflows.type', 'Type')), typeSel),
      h('label.modal-field', {}, h('span.modal-label', {}, t('workflows.agents')), h('span.modal-hint.small', {}, t('workflows.agentsHint')), agents),
      err,
      row,
    ];
  }, { title: existing ? `${t('common.edit', 'Edit')}: ${existing.name}` : t('workflows.createTitle'), cancelValue: null });
}

export async function renderWorkflows(view) {
  view.replaceChildren();
  const reload = () => safe(() => renderWorkflows(view))();
  const r = await api('/api/workflows');
  const out = h('div.events');
  const result = h('div');
  // Recent workflow runs: a live run's output only lives in `result` above until the panel is left.
  // This card lists persisted workflow runs (kind==='workflow') so their status and step-by-step
  // results stay reviewable afterwards — click a run to load its recorded events.
  const past = await api('/api/runs').catch(() => ({ runs: [] }));
  const workflowRuns = (past.runs || []).filter((x) => x.kind === 'workflow');
  const pastDetail = h('div');
  const showWorkflowRun = (id) => safe(async () => {
    pastDetail.replaceChildren(h('p.muted', {}, t('chat.thinking')));
    const ev = await api(`/api/runs/${id}/events`);
    const wr = ev.run || {};
    pastDetail.replaceChildren(h('div.card.run-detail-card', {},
      h('div.row.run-detail-head', {},
        h('h3', {}, `${t('runs.events')} — ${id}`),
        wr.status ? runLight(wr.status) : null,
        h('button.ghost.run-detail-close', { onclick: () => pastDetail.replaceChildren() }, t('common.close'))),
      wr.output ? h('div.run-result', {}, h('h4', {}, t('runs.result')), json(wr.output)) : null,
      h('h4', {}, t('runs.flow')),
      table(ev.events, [
        ['Time', (e) => new Date(e.ts).toLocaleTimeString()],
        ['Type', (e) => h('code', {}, e.type)],
        [t('common.output'), (e) => h('div.small', {}, JSON.stringify(e.data).slice(0, 300))],
      ])));
    pastDetail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const pastCard = h('div.card', {}, h('h3', {}, t('workflows.recentRuns', 'Recent workflow runs')),
    h('p.small.muted', {}, t('workflows.recentRunsIntro', 'Previously executed workflow runs. Open one to review its status and step results.')),
    table(workflowRuns, [
      ['Workflow', (x) => h('span.small', {}, x.workflow || x.title || '—')],
      [t('common.status'), (x) => runLight(x.status)],
      ['Started', (x) => when(x.started_at)],
      [t('common.actions'), (x) => h('button', { onclick: showWorkflowRun(x.id) }, t('common.view', 'View'))],
    ]), pastDetail);
  const run = (name) => safe(async () => {
    const input = await promptDialog(t('common.input'), { title: `${t('workflows.runWorkflow')}: ${name}`, multiline: true });
    if (input === null) return;
    out.replaceChildren();
    result.replaceChildren(h('p.muted', {}, t('chat.thinking')));
    await stream(`/api/workflows/${encodeURIComponent(name)}/run`, { input }, (type, d) => {
      if (type === 'event') out.append(h('div', {}, `${new Date(d.ts).toLocaleTimeString()} ${d.type} ${JSON.stringify(d.data).slice(0, 160)}`));
      if (type === 'done') result.replaceChildren(h('h3', {}, t('common.output')), json(d.output), h('h3', {}, t('workflows.steps')), table(d.steps, [['Agent', (s) => s.agent], [t('common.status'), (s) => s.status], [t('common.output'), (s) => h('div.small', {}, String(s.output).slice(0, 400))]]));
      if (type === 'error') result.replaceChildren(h('p.error', {}, d.error));
      out.scrollTop = out.scrollHeight;
    });
  });
  // Create a workflow from a template (or from scratch, defaulting to `single`). Both entry points
  // reuse openWorkflowForm; on success it reloads this panel so the new workflow appears below.
  const useTemplate = (type) => safe(async () => { await openWorkflowForm(r.templates, type, reload); });
  const newWorkflow = safe(async () => { await openWorkflowForm(r.templates, 'single', reload); });
  view.append(
    h('h2', {}, t('workflows.title')),
    h('div.card', {},
      h('div.row', {}, h('button.primary', { onclick: newWorkflow }, t('workflows.newWorkflow'))),
      table(r.workflows, [[t('common.name'), (w) => h('span', {}, w.name, ' ', w.source === 'bundled' ? h('span.badge', { title: t('workflows.builtinHint', 'Built-in workflows are read-only.') }, t('skills.builtin', 'built-in')) : null)], ['Type', (w) => w.type], [t('common.description'), (w) => w.description], [t('common.actions'), (w) => h('span', {},
        h('button.primary', { onclick: run(w.name) }, t('common.run')),
        w.source === 'bundled' ? null : h('button', { onclick: safe(async () => { await openWorkflowForm(r.templates, w.type, reload, w); }) }, t('common.edit', 'Edit')),
        w.source === 'bundled' ? null : h('button.danger', { onclick: safe(async () => {
          if (!(await dangerConfirm(t('workflows.confirmDelete', 'Delete this workflow? This cannot be undone.'), { expected: w.name, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') }))) return;
          await api(`/api/workflows/${encodeURIComponent(w.name)}`, { method: 'DELETE' });
          toast(t('workflows.deleted', 'Workflow deleted'), { variant: 'success' });
          reload();
        }) }, t('common.delete')))]])),
    h('div.card', {}, h('h3', {}, t('workflows.templates')), table(r.templates, [['Type', (x) => x.type], [t('common.description'), (x) => x.description], [t('common.actions'), (x) => h('button', { onclick: useTemplate(x.type) }, t('workflows.useTemplate'))]])),
    h('div.card', {}, h('h3', {}, t('runs.live')), out), result,
    pastCard);
}

export async function renderMemory(view) {
  const q = field(t('common.search'));
  const body = h('div');
  const load = async () => {
    const r = await api(`/api/memory${q.value ? `?q=${encodeURIComponent(q.value)}` : ''}`);
    const editor = (which, label) => {
      const ta = h('textarea', { rows: 8, value: r.curated[which] ?? '' });
      return h('div.card', {}, h('h3', {}, label), ta, h('button.primary', { onclick: safe(async () => (await api(`/api/memory/curated/${which}`, { method: 'PUT', body: { content: ta.value } }), toast(t('common.saved')))) }, t('common.save')));
    };
    const add = field(t('memory.add'), { className: 'grow' });
    body.replaceChildren(
      h('div.card', {}, h('h3', {}, t('memory.facts')),
        h('div.row', {}, add, h('button.primary', { onclick: safe(async () => add.value && (await api('/api/memory', { body: { content: add.value } }), load())) }, t('memory.add'))),
        table(r.facts, [['Fact', (f) => f.content ?? f.text], ['Kind', (f) => f.kind], ['Score', (f) => (f.score !== undefined ? Number(f.score).toFixed(2) : '')], ['', (f) => h('button.danger', { onclick: safe(async () => (await api(`/api/memory/${f.id}`, { method: 'DELETE' }), load())) }, '×')]])),
      h('div.grid2', {}, editor('memory', t('memory.agentNotes')), editor('user', t('memory.userNotes'))),
      knowledgeCard(),
      auditCard(),
      providerCard(r.providerStatus),
      h('div.card', {}, h('h3', {}, t('memory.profile')), json(r.profile)));
  };
  // ---- external memory provider (v5.18.0): selection, errors, links, health ----
  const fill = (s, vars) => Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), s);
  const providerCard = (st) => {
    const state = st ? st.state : 'off';
    const out = h('div');
    const caps = (p) => Object.entries(p.capabilities || {}).filter(([, v]) => v).map(([k]) => k).join(', ') || '-';
    const checkHealth = safe(async () => {
      const res = await api('/api/memory/provider');
      const hl = res.health;
      out.replaceChildren(h('p.small', {}, !hl ? fill(t(`memory.provider.${res.state}`), { name: res.configured, reason: res.blockedReason || '' })
        : !hl.checked ? t('memory.provider.healthUnchecked')
          : hl.ok ? fill(t('memory.provider.healthOk'), { ms: hl.latencyMs ?? 0 }) : fill(t('memory.provider.healthFailed'), { detail: hl.detail || '-' })));
    });
    return h('div.card', {}, h('h3', {}, t('memory.provider.title', 'External memory provider')),
      h('p', {}, badge(state === 'active', state, state), ' ', fill(t(`memory.provider.${state}`), { name: st?.configured ?? '', reason: st?.blockedReason ?? '' })),
      st && st.providers.length
        ? table(st.providers, [[t('common.name'), (p) => h('span', {}, p.name, p.active ? ' *' : '')], [t('memory.provider.capabilities'), caps],
          [t('memory.provider.errors'), (p) => String(p.errors)], [t('memory.provider.dropped'), (p) => String(p.dropped)],
          [t('memory.provider.links'), (p) => String(p.links)], [t('memory.provider.pendingDeletes'), (p) => String(p.pendingDeletes)],
          [t('memory.provider.lastError'), (p) => (p.lastError ? h('span.small', { title: p.lastErrorAt || '' }, `${p.lastOp}: ${p.lastError}`) : '')]])
        : h('p.small.muted', {}, t('memory.provider.noneRegistered')),
      h('p.small.muted', {}, t('memory.provider.hint')),
      state === 'active' ? h('button', { onclick: checkHealth }, t('memory.provider.checkHealth')) : null,
      out);
  };
  // ---- knowledge/RAG (v1.4.0) ----
  const knowledgeCard = () => {
    const kq = field(t('memory.searchKnowledge', 'search knowledge'), { className: 'grow' });
    const kc = h('textarea', { rows: 4, placeholder: t('memory.knowledge', 'knowledge content to ingest') });
    const kt = field(t('common.name'));
    const kf = filePicker();
    const out = h('div');
    const ingestFile = safe(async () => {
      const file = kf.file;
      if (!file) return toast(t('common.noFile', 'No file chosen'), true);
      const qs = new URLSearchParams({ ingest: 'file', name: file.name });
      if (kt.value) qs.set('title', kt.value);
      const blob = new Blob([await file.arrayBuffer()], { type: file.type || 'application/octet-stream' });
      const r = await api(`/api/memory/knowledge?${qs.toString()}`, { body: blob });
      toast(t('memory.ingested', 'Ingested {n} chunk(s)').replace('{n}', String(r.chunks)));
      kf.clear();
    });
    return h('div.card', {}, h('h3', {}, t('memory.knowledge', 'Knowledge')),
      h('div.row', {}, kt, h('button.primary', { onclick: safe(async () => kc.value && (await api('/api/memory/knowledge', { body: { title: kt.value || undefined, content: kc.value } }), toast(t('common.saved')), kc.value = '')) }, t('memory.addKnowledge', 'Add'))),
      kc,
      h('div.row', {}, kf.el, h('button.primary', { onclick: ingestFile }, t('memory.ingestFile', 'Ingest file'))),
      h('div.row', {}, kq, h('button', { onclick: safe(async () => {
        const res = await api(`/api/memory/knowledge?q=${encodeURIComponent(kq.value)}`);
        out.replaceChildren(table(res.chunks || [], [[t('memory.provenance', 'Source'), (c) => h('code.small', {}, `${c.title || c.sourceId}#${c.chunkIndex}`)], ['Score', (c) => (c.score !== undefined ? Number(c.score).toFixed(2) : '')], ['Text', (c) => h('span.small', {}, String(c.content).slice(0, 160))]]));
      }) }, t('common.search'))),
      out);
  };
  // ---- audit ledger (v1.4.0) ----
  const auditCard = () => {
    const out = h('div');
    return h('div.card', {}, h('h3', {}, t('memory.audit', 'Audit log')),
      h('button', { onclick: safe(async () => {
        const res = await api('/api/memory/audit?limit=50');
        out.replaceChildren(table(res.entries || [], [['Time', (e) => when(e.createdAt)], ['Action', (e) => e.action], ['Decision', (e) => badge(e.decision === 'allow', e.decision, e.decision)], ['NS', (e) => e.namespace], ['Reason', (e) => h('span.small', {}, e.reason)]]));
      }) }, t('common.refresh', 'Load')),
      out);
  };
  q.onkeydown = (e) => e.key === 'Enter' && safe(load)();
  view.append(h('h2', {}, t('memory.title')), h('div.row', {}, q, refreshBtn(load)), body);
  await load();
}

export async function renderSkills(view) {
  const list = h('div');
  const detail = h('div');
  const load = async () => {
    const r = await api('/api/skills');
    list.replaceChildren(table(r.skills, [
      [t('common.name'), (s) => h('span', {}, h('a', { href: '#', onclick: (e) => (e.preventDefault(), safe(open)(s.name)) }, s.name),
        s.proactive ? h('span.badge.on', { style: 'margin-left:.4em', title: t('skills.proactiveHint', 'Run proactively by the companion. Manage toggles in the Proactive panel.') }, t('skills.proactive', 'Proactive')) : null)],
      [t('common.description'), (s) => s.description], ['Source', (s) => s.source], ['Uses', (s) => s.stats?.uses ?? ''],
      // Delete is offered only for user-created skills; built-in (bundled/external) skills are
      // read-only and the server also refuses to delete them.
      [t('common.actions'), (s) => s.source === 'user'
        ? h('span', {},
          h('button', { onclick: () => safe(open)(s.name) }, t('common.edit', 'Edit')),
          h('button.danger', { onclick: safe(async () => {
            if (await dangerConfirm(t('skills.confirmDelete', 'Delete this skill? This cannot be undone.'), { expected: s.name, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') })) {
              await api(`/api/skills/${encodeURIComponent(s.name)}`, { method: 'DELETE' });
              toast(t('skills.deleted', 'Skill deleted'), { variant: 'success' });
              detail.replaceChildren();
              load();
            }
          }) }, t('common.delete')))
        : h('span.badge', { title: t('skills.builtinHint', 'Built-in skills are read-only. Create a new skill to customise one.') }, t('skills.builtin', 'built-in'))],
    ]));
  };
  // Edit form (v5.12.0): user skills get description/tags/body editing; built-ins open read-only.
  const open = async (name) => {
    const [r, all] = await Promise.all([api(`/api/skills/${encodeURIComponent(name)}`), api('/api/skills')]);
    const meta = (all.skills || []).find((x) => x.name === name) || {};
    const ro = meta.source !== 'user';
    const ta = h('textarea', { rows: 16, value: r.body ?? '', readOnly: ro || undefined });
    const dIn = h('input.grow', { value: meta.description ?? '', readOnly: ro || undefined, placeholder: t('common.description') });
    const tIn = h('input.grow', { value: (meta.tags || []).join(', '), readOnly: ro || undefined, placeholder: t('skills.tags', 'tags (comma-separated)') });
    const save = safe(async () => {
      await api(`/api/skills/${encodeURIComponent(name)}`, { method: 'PUT', body: { body: ta.value, description: dIn.value, tags: tIn.value } });
      toast(t('common.saved'), { variant: 'success' });
      load();
    });
    detail.replaceChildren(h('div.card', {},
      h('h3', {}, name, ' ', ro ? h('span.badge', {}, t('skills.builtin', 'built-in')) : h('span.badge.on', {}, t('skills.yours', 'user'))),
      ro ? h('p.small.muted', {}, t('skills.builtinHint', 'Built-in skills are read-only. Create a new skill to customise one.')) : null,
      h('label.modal-field', {}, h('span.modal-label', {}, t('common.description')), dIn),
      h('label.modal-field', {}, h('span.modal-label', {}, t('skills.tags', 'tags (comma-separated)')), tIn),
      h('label.modal-field', {}, h('span.modal-label', {}, t('skills.body')), ta),
      h('p.small.muted', {}, (r.files || []).join(', ')),
      ro ? null : h('button.primary', { onclick: save }, t('common.save'))));
    detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const src = field(t('skills.install'), { className: 'grow' });
  const name = field(t('common.name'));
  const desc = field(t('common.description'), { className: 'grow' });
  const body = h('textarea', { rows: 5, placeholder: t('skills.body') });
  view.append(h('h2', {}, t('skills.title')), h('div.card', {}, list),
    h('div.card', {}, h('div.row', {}, src, h('button', { onclick: safe(async () => (toast(JSON.stringify((await api('/api/skills', { body: { source: src.value } })).installed)), load())) }, t('common.create')))),
    h('div.card', {}, h('h3', {}, t('skills.new')), h('div.row', {}, name, desc), body, h('button.primary', { onclick: safe(async () => (await api('/api/skills', { body: { name: name.value, description: desc.value, body: body.value } }), load())) }, t('common.create'))),
    detail);
  await load();
}

/**
 * Risk chip for a tool. `dangerous` tools (shell/exec/file-write class) get a distinct, high-contrast
 * treatment so a destructive capability is unmistakable at a glance; `moderate`/`safe` are calmer.
 */
const riskChip = (risk) => {
  const r = String(risk || '').toLowerCase();
  if (!r) return null;
  const label = r === 'dangerous' ? t('tools.riskDangerous', 'dangerous')
    : r === 'moderate' ? t('tools.riskModerate', 'moderate')
      : t('tools.riskSafe', 'safe');
  return h(`span.risk-chip.risk-${r}`, { title: `${t('tools.risk', 'Risk')}: ${label}` },
    r === 'dangerous' ? h('span.risk-ic', { 'aria-hidden': 'true' }, '!') : null, label);
};

export async function renderTools(view) {
  const body = h('div.tools-panel');
  const load = async () => {
    // Preserve which categories the user has expanded (and the scroll position) across the full
    // re-render below. Without this, marking a tool red/yellow/green inside an open category would
    // collapse every <details> and snap the view back to the top-level categories list.
    const openCats = new Set([...body.querySelectorAll('details.tool-cat[open]')].map((d) => d.dataset.cat));
    const prevScroll = (document.scrollingElement || document.documentElement).scrollTop;
    // Not from the cache: tool folders and MCP servers come and go without the browser.
    const [r, mcp, loading] = await Promise.all([api('/api/tools'), api('/api/mcp'), api('/api/tools/loading')]);
    const toggle = (payload) => safe(async () => (await api('/api/tools/toggle', { body: payload }), load()));
    const admin = isAdmin();
    // Set one tool's traffic-light approval state (green/yellow/red), then reload the panel.
    const setState = (tool, st) => safe(async () => (await api('/api/tools/state', { body: { tool, state: st } }), load()));
    // Set every tool in a category to one traffic-light state in one go.
    const setCatState = (tools, st) => safe(async () => {
      await Promise.all(tools.map((x) => api('/api/tools/state', { body: { tool: x.name, state: st } })));
      load();
    });
    const runTool = (tool) => safe(async () => {
      const args = await runToolForm(tool.name, tool.parameters);
      if (args === null) return;
      const res = await api(`/api/tools/${tool.name}/run`, { body: args });
      toast(res.content.slice(0, 600), { variant: res.ok === false ? 'error' : 'success' });
    });
    const transport = h('select', {}, ['stdio', 'http', 'sse'].map((v) => h('option', { value: v }, v)));
    const mName = field(t('common.name'));
    const target = field(`${t('tools.command')} / ${t('tools.url')}`, { className: 'grow' });
    const trustSel = h('select.cred-trust', {}, ['untrusted', 'trusted'].map((v) => h('option', { value: v }, t(`tools.trust_${v}`, v))));
    // Credential / extra-info rows. For stdio these become config.env (e.g. CALDAV_USERNAME),
    // for http/sse they become config.headers (e.g. Authorization). Values are masked and may be a
    // `${SECRET:key}` reference, which is passed straight to the backend (resolved + masked there) so
    // plaintext is never persisted. The repeater is transport-agnostic; connect() routes it to the
    // right field. No backend/API change — the POST body shape is identical to before.
    const credRows = h('div.cred-rows');
    const makeRow = (k = '', v = '') => {
      const key = h('input.cred-key', { placeholder: t('tools.credKey', 'KEY'), value: k, autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
      const val = h('input.cred-val', { type: 'password', placeholder: t('tools.credValuePlaceholder', 'value or ${SECRET:key}'), value: v, autocomplete: 'off', spellcheck: false });
      const reveal = h('button.cred-eye.ghost', { type: 'button', 'aria-label': t('tools.credShow', 'Show value') }, t('tools.credShow', 'show'));
      reveal.onclick = () => {
        const nowText = val.type !== 'text';
        val.type = nowText ? 'text' : 'password';
        reveal.textContent = nowText ? t('tools.credHide', 'hide') : t('tools.credShow', 'show');
        reveal.setAttribute('aria-label', nowText ? t('tools.credHide', 'Hide value') : t('tools.credShow', 'Show value'));
      };
      const row = h('div.cred-row', {}, key, h('span.cred-val-wrap', {}, val, reveal),
        h('button.cred-del.ghost', { type: 'button', 'aria-label': t('common.delete', 'Remove'), onclick: () => row.remove() }, '×'));
      return row;
    };
    const addRow = h('button.cred-add.ghost', { type: 'button', onclick: () => credRows.append(makeRow()) }, t('tools.credAdd', '+ Add'));
    const credLabel = h('span.cred-label');
    const credHint = h('p.cred-hint.small');
    const applyTransport = () => {
      const http = transport.value !== 'stdio';
      target.placeholder = http ? t('tools.url', 'URL') : `${t('tools.command', 'Command')} (${t('tools.argsInline', 'with args')})`;
      credLabel.textContent = http ? t('tools.headers', 'Headers') : t('tools.envVars', 'Environment variables');
      credHint.textContent = http
        ? t('tools.headersHint', 'Request headers sent to the server (e.g. Authorization). Use ${SECRET:key} to reference a stored secret instead of pasting a token.')
        : t('tools.envHint', 'Environment variables passed to the command (e.g. API_TOKEN). Use ${SECRET:key} to reference a stored secret instead of pasting plaintext.');
    };
    transport.onchange = applyTransport;
    applyTransport();
    const connect = safe(async () => {
      const http = transport.value !== 'stdio';
      const [cmd, ...args] = target.value.trim().split(/\s+/).filter(Boolean);
      const pairs = {};
      for (const row of credRows.querySelectorAll('.cred-row')) {
        const k = row.querySelector('.cred-key').value.trim();
        if (!k) continue;
        pairs[k] = row.querySelector('.cred-val').value;
      }
      const config = {
        transport: transport.value,
        command: http ? undefined : cmd,
        args: http ? [] : args,
        url: http ? target.value.trim() : undefined,
        env: http ? {} : pairs,
        headers: http ? pairs : {},
        include: [], exclude: [],
        trust: trustSel.value,
        allowSampling: false,
      };
      await api('/api/mcp', { body: { name: mName.value, config } });
      load();
    });
    // Group tools by their category/toolset so each category is an expandable <details> whose summary
    // carries the category on/off toggle, and each tool inside has its OWN toggle + run button.
    // Per-tool override markers: [tool-on] = enabled despite its category being off; [tool-off] =
    // disabled despite its category being on (both mirror the CLI `tools list`).
    const byCat = new Map();
    for (const x of r.tools) byCat.set(x.toolset, [...(byCat.get(x.toolset) ?? []), x]);
    const setEnabled = new Map(r.toolsets.map((s) => [s.name, s.enabled]));
    // Per-tool traffic-light approval control (v5.6.1): three segments the admin picks between —
    //   green  = agent may always call it without approval,
    //   yellow = every call is routed to a human for approval,
    //   red    = the tool can never be called.
    // Non-admins see the current state read-only. The chosen segment is highlighted (.is-active).
    const LIGHT_SEGS = [
      ['green', t('tools.stateGreen', 'Green'), t('tools.stateGreenHint', 'Always allowed — the agent may call this tool without asking.')],
      ['yellow', t('tools.stateYellow', 'Yellow'), t('tools.stateYellowHint', 'Needs approval — every call waits for a human to approve it.')],
      ['red', t('tools.stateRed', 'Red'), t('tools.stateRedHint', 'Blocked — this tool can never be called.')],
    ];
    const lightControl = (x) => h('div.tool-light', { role: 'group', 'aria-label': t('tools.approvalState', 'Approval state') },
      ...LIGHT_SEGS.map(([st, label, hint]) => h(`button.tl-seg.tl-${st}${x.state === st ? '.is-active' : ''}`, {
        type: 'button', title: hint, 'aria-pressed': String(x.state === st),
        disabled: !admin || undefined,
        onclick: admin ? setState(x.name, st) : undefined,
      }, label)));
    const toolRow = (x) => {
      const mark = x.via === 'tool-on' ? h('span.badge.on', { title: 'enabled despite its category being off' }, 'tool-on')
        : x.via === 'tool-off' ? h('span.badge.off', { title: 'disabled despite its category being on' }, 'tool-off') : null;
      // An effective red with no explicit admin override is a built-in default (exec tools, delete_file).
      const defaultRed = x.state === 'red' && !x.stateExplicit;
      const stateFlag = defaultRed ? h('span.badge.off', { title: t('tools.defaultRedHint', 'Blocked by default — set it green or yellow to allow it.') }, t('tools.defaultRed', 'default red'))
        : x.stateExplicit ? h('span.badge.on', { title: t('tools.overrideHint', 'An admin set this tool\u2019s approval state.') }, t('tools.override', 'override')) : null;
      const danger = String(x.risk || '').toLowerCase() === 'dangerous';
      return h(`div.tool-item.state-${x.state}.${x.enabled ? 'is-on' : 'is-off'}${danger ? '.is-danger' : ''}`, {},
        h('span.tool-dot', { title: `${t('tools.approvalState', 'Approval state')}: ${x.state}` }),
        h('div.tool-info', {},
          h('div.tool-headline', {},
            h('code.tool-name', {}, x.name), mark, stateFlag, riskChip(x.risk)),
          x.description ? h('div.tool-desc', {}, x.description) : null,
          x.name === 'generate_image' ? h('div.tool-note.small', {}, t('tools.generateImageHint', 'Create a new image from a text prompt with OpenAI gpt-image-1. Needs an OpenAI API key stored as the secret openai_api_key.')) : null),
        h('div.tool-actions', {},
          lightControl(x),
          h(`button.tool-toggle.${x.enabled ? 'ghost' : 'primary'}`, { onclick: toggle({ tool: x.name, enabled: !x.enabled }) }, x.enabled ? t('common.disable') : t('common.enable')),
          h('button.tool-run', { onclick: runTool(x) }, t('common.run'))));
    };
    const cats = [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const catSections = cats.map(([cat, tools]) => {
      const on = setEnabled.get(cat) !== false;
      const onCount = tools.filter((x) => x.enabled).length;
      const pct = tools.length ? Math.round((onCount / tools.length) * 100) : 0;
      const hasDanger = tools.some((x) => String(x.risk || '').toLowerCase() === 'dangerous');
      return h(`details.tool-cat.${on ? 'cat-on' : 'cat-off'}`, { 'data-cat': cat, open: openCats.has(cat) || undefined },
        h('summary.cat-summary', {},
          h('span.cat-main', {},
            h('span.cat-light', { 'aria-hidden': 'true' }),
            h('span.cat-name', {}, cat),
            hasDanger ? h('span.cat-flag', { title: t('tools.catHasDanger', 'contains dangerous tools') }, '⚠') : null),
          h('span.cat-side', {},
            h('span.cat-count', { title: `${onCount}/${tools.length} ${t('tools.onLabel', 'on')}` },
              h('span.cat-count-n', {}, String(onCount)), h('span.cat-count-d', {}, `/${tools.length}`)),
            h('span.cat-meter', { 'aria-hidden': 'true' }, h('span.cat-meter-fill', { style: `width:${pct}%` })),
            h(`button.cat-toggle.${on ? 'ghost' : 'primary'}`, { onclick: (e) => { e.preventDefault(); toggle({ toolset: cat, enabled: !on })(); } }, on ? t('common.disable') : t('common.enable')))),
        h('div.cat-body', {},
          admin ? h('div.cat-setall', {},
            h('span.cat-setall-label.small', {}, t('tools.setAll', 'Set all in this category:')),
            ...LIGHT_SEGS.map(([st, label, hint]) => h(`button.tl-seg.tl-${st}`, { type: 'button', title: hint, onclick: setCatState(tools, st) }, label))) : null,
          ...tools.sort((a, b) => a.name.localeCompare(b.name)).map(toolRow)));
    });
    const totalOn = r.tools.filter((x) => x.enabled).length;
    const mcpOn = (mcp.servers || []).filter((s) => s.connected).length;
    const stat = (value, label) => h('div.tool-stat', {}, h('span.tool-stat-n', {}, String(value)), h('span.tool-stat-l', {}, label));
    const head = h('div.card.tools-head', {},
      h('div.tools-head-top', {},
        h('span.tools-head-icon', { 'aria-hidden': 'true' }, h('span.thi-glyph', {}, 'M')),
        h('div.tools-head-text', {},
          h('h3', {}, t('tools.toolsets')),
          h('p.tools-head-sub', {}, t('tools.perToolHint', 'Expand a category to enable or disable individual tools. A tool can be on even when its category is off, and vice-versa.')))),
      h('div.tools-stats', {},
        stat(totalOn, t('tools.statEnabled', 'Enabled')),
        stat(r.tools.length, t('tools.statTotal', 'Tools')),
        stat(cats.length, t('tools.statCategories', 'Categories')),
        stat(mcpOn, t('tools.statServers', 'MCP'))));
    // Traffic-light legend: explains what each per-tool state means (the control on every tool row).
    const legendItem = (st, label, desc) => h(`div.tools-legend-item.tl-legend-${st}`, {},
      h('span.tools-legend-dot', { 'aria-hidden': 'true' }),
      h('span.tools-legend-text', {}, h('b', {}, label), ' — ', desc));
    const legend = h('div.card.tools-legend', {},
      h('span.tools-legend-title.small', {}, t('tools.legendTitle', 'Approval traffic-light')),
      legendItem('green', t('tools.stateGreen', 'Green'), t('tools.stateGreenHint', 'Always allowed — the agent may call this tool without asking.')),
      legendItem('yellow', t('tools.stateYellow', 'Yellow'), t('tools.stateYellowHint', 'Needs approval — every call waits for a human to approve it.')),
      legendItem('red', t('tools.stateRed', 'Red'), t('tools.stateRedHint', 'Blocked — this tool can never be called.')),
      admin ? null : h('span.tools-legend-ro.small.muted', {}, t('tools.legendReadOnly', 'Read-only — only an admin can change tool states.')));
    const leftOut = r.unavailable ?? [];
    const catsCard = h('div.card.tools-cats', {}, ...catSections,
      leftOut.length ? h('div.tools-left-out.small', {}, h('b', {}, t('tools.leftOut', 'Left out because a program is not installed on this computer')),
        h('div.tools-left-out-list', {}, ...leftOut.map((u) => h('span', {}, h('code', {}, u.name), ` ${t('tools.needs', 'needs')} `, h('code.is-missing', {}, u.missing.join(', ')))))) : null);
    const mcpCard = h('div.card.mcp-card', {},
      h('h3', {}, t('tools.mcpServers')),
      mcp.serverEndpoint ? h('p.mcp-endpoint.small', {}, h('span.muted', {}, 'Mercury MCP endpoint: '), h('code', {}, location.origin + mcp.serverEndpoint)) : null,
      h('div.table-wrap', {}, table(mcp.servers, [[t('common.name'), (s) => s.name], [t('common.status'), mcpBadge], ['Tools', (s) => (s.error ? h(`span.small.${s.missing?.length ? 'muted' : 'error'}`, {}, s.error) : h('span.small', {}, s.connected ? String(s.tools.length) : '—'))], ['', (s) => h('span', {}, admin && s.config ? h('button', { title: t('tools.editServerHint', 'Edit this server (JSON config; masked values are kept)'), onclick: safe(async () => { const txt = await promptDialog(t('tools.editServer', 'Edit MCP server config (JSON)'), { title: s.name, multiline: true, defaultValue: JSON.stringify(s.config, null, 2) }); if (txt === null) return; let cfg; try { cfg = JSON.parse(txt); } catch { toast(t('tools.badJson', 'Invalid JSON'), { variant: 'error' }); return; } await api(`/api/mcp/${encodeURIComponent(s.name)}`, { method: 'PUT', body: { config: cfg } }); toast(t('common.saved'), { variant: 'success' }); load(); }) }, t('common.edit', 'Edit')) : null, h('button.danger', { onclick: safe(async () => { if (await dangerConfirm(t('tools.deleteServer', 'Disconnect and remove this MCP server?'), { expected: s.name, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') })) (await api(`/api/mcp/${encodeURIComponent(s.name)}`, { method: 'DELETE' }), load()); }) }, '×'))]])),
      h('div.mcp-connect', {},
        h('div.mcp-connect-top', {},
          h('label.mcp-field', {}, h('span.mcp-field-label.small', {}, t('common.name')), mName),
          h('label.mcp-field', {}, h('span.mcp-field-label.small', {}, t('tools.transport', 'Transport')), transport),
          h('label.mcp-field.mcp-field-grow', {}, h('span.mcp-field-label.small', {}, `${t('tools.command', 'Command')} / ${t('tools.url', 'URL')}`), target)),
        h('div.cred-section', {},
          h('div.cred-head', {}, credLabel, addRow),
          credHint,
          credRows),
        h('div.mcp-connect-foot', {},
          h('label.mcp-field', {}, h('span.mcp-field-label.small', {}, t('tools.trust', 'Trust')), trustSel),
          h('button.primary.mcp-connect-btn', { onclick: connect }, t('tools.connect')))));
    // Installed plugins (v5.12.0, admin): uninstall live — the plugin's tools are unregistered at once.
    let pluginsCard = null;
    if (admin) {
      const pl = await api('/api/plugins').catch(() => ({ plugins: [] }));
      pluginsCard = h('div.card', {}, h('h3', {}, t('tools.plugins', 'Plugins')),
        h('p.small.muted', {}, t('tools.pluginsIntro', 'Locally installed plugins. Uninstalling removes the plugin folder and unregisters its tools immediately.')),
        table(pl.plugins || [], [
          [t('common.name'), (x) => h('code', {}, x.name)],
          ['Version', (x) => x.version ?? ''],
          [t('common.status'), (x) => badge(!!x.loaded, t('common.loaded', 'loaded'), x.error ? 'error' : 'off')],
          ['', (x) => h('button.danger', { onclick: safe(async () => {
            if (!(await dangerConfirm(t('tools.confirmUninstall', 'Uninstall this plugin and remove its tools?'), { expected: x.name, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') }))) return;
            await api(`/api/plugins/${encodeURIComponent(x.name)}`, { method: 'DELETE' });
            toast(t('tools.pluginRemoved', 'Plugin uninstalled'), { variant: 'success' });
            load();
          }) }, t('common.delete'))],
        ]));
    }
    body.replaceChildren(head, loadingCard(loading, r.tools, load), legend, catsCard, mcpCard, ...(pluginsCard ? [pluginsCard] : []));
    // Restore scroll so marking a tool deep in a long list doesn't jump the view to the top.
    if (prevScroll) (document.scrollingElement || document.documentElement).scrollTop = prevScroll;
  };
  view.append(h('h2', {}, t('nav.tools')), body);
  await load();
}
