/** Admin panels (advanced set): verification, reliability, learning, distill, self-extend,
 * proactive, governance, replay, evals, bundles, teams. Split from panels-admin.js in Phase 5. */
import { api, badge, h, json, markdown, safe, setToken, state, t, table, toast, when } from './core.js';
import { confirmDialog, dangerConfirm, promptDialog } from './modal.js';
import { card, field, isAdmin, panel } from './panels-common.js';
import { filePicker } from './file-picker.js';

export const renderVerification = (view) => panel(view, t('verification.title', 'Verification'), async (reload) => {
  const [v, esc] = await Promise.all([api('/api/verifications').catch(() => null), api('/api/escalations?status=open').catch(() => ({ escalations: [] }))]);
  const confBadge = (x) => h(`span.badge.${x.passed ? 'on' : 'off'}`, {}, `${Number(x.confidence).toFixed(2)} / ${x.threshold}`);

  const resultsCard = v ? card(t('verification.results', 'Verification results'),
    h('p.small.muted', {}, `${t('verification.intro', 'A task is done only on evidence (passed checks), not because the model claimed done.')} ${v.enabled ? '' : '(disabled)'} · threshold ${v.config?.confidenceThreshold ?? ''} · escalate ${v.config?.escalate ? 'on' : 'off'}`),
    table(v.verifications, [
      [t('verification.task', 'Task'), (x) => h('span.small', {}, x.taskId || x.runId || x.id)],
      [t('verification.goal', 'Goal'), (x) => h('span.small', {}, x.goal || '')],
      [t('common.status'), (x) => badge(x.passed, t('verification.done', 'done'), t('verification.notDone', 'not done'))],
      [t('verification.confidence', 'Confidence'), confBadge],
      [t('verification.checks', 'Checks'), (x) => h('details', {}, h('summary', {}, `${(x.checks || []).filter((c) => c.passed).length}/${(x.checks || []).length}`),
        h('ul.small', {}, (x.checks || []).map((c) => h('li', {}, `${c.passed ? '✓' : '✗'} ${c.type}${c.required ? '*' : ''} (${Number(c.score).toFixed(2)}) — ${c.detail}`))))],
      [t('verification.escalated', 'Escalated'), (x) => x.escalated ? h('span.badge.off', {}, '⚠') : ''],
      ['Time', (x) => when(x.createdAt)],
    ])) : null;

  const escCard = card(t('verification.escalations', 'Escalations (human review)'),
    h('p.small.muted', {}, t('verification.escIntro', 'Low-confidence results flagged for a human instead of being marked done.')),
    table(esc.escalations, [
      [t('verification.task', 'Task'), (x) => h('span.small', {}, x.taskId || x.runId || x.id)],
      [t('verification.reason', 'Reason'), (x) => h('span.small', {}, x.reason)],
      [t('verification.confidence', 'Confidence'), (x) => (x.confidence ?? '') !== '' ? Number(x.confidence).toFixed(2) : ''],
      ['Time', (x) => when(x.createdAt)],
      ['', (x) => isAdmin() ? h('button', { onclick: safe(async () => (await api(`/api/escalations/${x.id}/resolve`, { body: {} }), toast(t('common.saved')), reload())) }, t('verification.resolve', 'Resolve')) : null],
    ]));

  // ad-hoc verification runner
  const goal = field(t('verification.goal', 'goal'), { className: 'grow' });
  const output = field(t('verification.output', 'output text (for critic)'), { className: 'grow' });
  const checksIn = field(t('verification.checksJson', 'checks JSON e.g. [{"type":"assertion","checker":"file_exists","params":{"path":"/etc/hostname"},"required":true}]'), { className: 'grow' });
  const runOut = h('div');
  const runCard = card(t('verification.run', 'Run a verification'),
    h('div.row', {}, goal, output), h('div.row', {}, checksIn, h('button.primary', { onclick: safe(async () => {
      let checks = [];
      try { checks = checksIn.value ? JSON.parse(checksIn.value) : []; } catch { return toast(t('verification.badJson', 'checks must be valid JSON'), true); }
      const r = await api('/api/verify', { body: { goal: goal.value || undefined, output: output.value || undefined, checks } });
      runOut.replaceChildren(h('p', {}, t('verification.result', 'Result') + ': ', confBadge(r), ` — ${r.summary}`), json(r));
      await reload();
    }) }, t('common.run'))), runOut);

  return [resultsCard, escCard, runCard];
});

/**
 * Reliability engineering: per-agent SLOs (success rate, intervention/escalation rate, cost per
 * task), recorded runs that can be replayed as regression tests, and chaos fault-injection status.
 */
export const renderReliability = (view) => panel(view, t('reliability.title', 'Reliability'), async (reload) => {
  const [slo, rec, chaos] = await Promise.all([
    api('/api/slo').catch(() => null),
    api('/api/recordings').catch(() => ({ recordings: [] })),
    api('/api/chaos').catch(() => null),
  ]);
  const replayOut = h('div');

  const sloCard = slo ? card(t('reliability.slo', 'SLOs per agent'),
    h('p.small.muted', {}, `${t('reliability.sloIntro', 'Service-level objectives computed from run history.')} · window ${slo.windowDays}d · targets: success ≥ ${slo.targets.targetSuccessRate}, intervention ≤ ${slo.targets.maxInterventionRate}, cost/task ≤ $${slo.targets.maxCostPerTask}`),
    table(slo.agents, [
      [t('reliability.agent', 'Agent'), (x) => h('code', {}, x.agent)],
      [t('reliability.runs', 'Runs'), (x) => x.runs],
      [t('reliability.successRate', 'Success rate'), (x) => badge(x.meetsSuccess, `${Math.round(x.successRate * 100)}%`, `${Math.round(x.successRate * 100)}%`)],
      [t('reliability.interventionRate', 'Intervention'), (x) => badge(x.meetsIntervention, `${Math.round(x.interventionRate * 100)}%`, `${Math.round(x.interventionRate * 100)}%`)],
      [t('reliability.costPerTask', 'Cost/task $'), (x) => badge(x.meetsCost, Number(x.costPerTask).toFixed(4), Number(x.costPerTask).toFixed(4))],
      [t('reliability.escalations', 'Escalations'), (x) => x.escalations],
    ])) : null;

  // Chaos is editable live (admins): toggle the master switch and tune failure/timeout probabilities.
  // Each control persists via POST /api/chaos (writes the config file AND mutates the live config the
  // ChaosController reads) — mirroring the §2z/§2aa live-config pattern. OFF (safe) by default.
  const chaosToggle = (enable) => safe(async () => { await api('/api/chaos', { body: { enabled: enable } }); toast(enable ? t('reliability.chaosEnabled', 'Chaos ON — injecting failures') : t('reliability.chaosDisabled', 'Chaos off (safe)')); await reload(); });
  const failProb = chaos ? field(t('reliability.failProb', 'fail prob'), { type: 'number', min: '0', max: '1', step: '0.05', value: String(chaos.failureProbability), style: 'width:5em' }) : null;
  const timeoutProb = chaos ? field(t('reliability.timeoutProb', 'timeout prob'), { type: 'number', min: '0', max: '1', step: '0.05', value: String(chaos.timeoutProbability), style: 'width:5em' }) : null;
  const latency = chaos ? field(t('reliability.latencyMs', 'latency ms'), { type: 'number', min: '0', step: '100', value: String(chaos.latencyMs), style: 'width:6em' }) : null;
  const saveChaos = safe(async () => { await api('/api/chaos', { body: { failureProbability: Number(failProb.value), timeoutProbability: Number(timeoutProb.value), latencyMs: Number(latency.value) } }); toast(t('common.saved', 'Saved')); await reload(); });
  const chaosCard = chaos ? card(t('reliability.chaos', 'Chaos testing'),
    h('p.small.muted', {}, t('reliability.chaosIntro', 'Deliberately injects tool failures/timeouts to verify the agent recovers (retries, fallbacks). OFF by default.')),
    h('p', {}, t('common.status') + ': ', badge(!chaos.enabled, t('reliability.chaosOff', 'off (safe)'), t('reliability.chaosOn', 'ON — injecting failures')),
      chaos.enabled ? h('span.small', {}, ` · fail ${Math.round(chaos.failureProbability * 100)}% · timeout ${Math.round(chaos.timeoutProbability * 100)}% · injected ${chaos.injections}`) : null),
    isAdmin() ? h('div.row', { style: 'flex-wrap:wrap;align-items:center' },
      chaos.enabled
        ? h('button.danger', { onclick: chaosToggle(false) }, t('reliability.chaosDisable', 'Disable chaos'))
        : h('button.primary', { onclick: chaosToggle(true) }, t('reliability.chaosEnable', 'Enable chaos')),
      h('label.small', {}, t('reliability.failProb', 'fail prob') + ': ', failProb),
      h('label.small', {}, t('reliability.timeoutProb', 'timeout prob') + ': ', timeoutProb),
      h('label.small', {}, t('reliability.latencyMs', 'latency ms') + ': ', latency),
      h('button', { onclick: saveChaos }, t('common.save', 'Save'))) : null) : null;

  const recCard = card(t('reliability.recordings', 'Recorded runs (replay as regression)'),
    h('p.small.muted', {}, t('reliability.recIntro', 'Replay a recorded run and diff the outcome — a regression test for model/prompt/skill changes.')),
    table(rec.recordings, [
      [t('common.name'), (x) => h('span.small', {}, x.name || x.id)],
      [t('verification.input', 'Input'), (x) => h('span.small', {}, (x.input || '').slice(0, 80))],
      [t('reliability.toolCalls', 'Tools'), (x) => (x.toolCalls || []).length],
      ['Time', (x) => when(x.createdAt)],
      ['', (x) => h('button', { onclick: safe(async () => {
        replayOut.replaceChildren(h('p.muted', {}, t('reliability.replaying', 'Replaying…')));
        const r = await api(`/api/recordings/${x.id}/replay`, { body: {} });
        replayOut.replaceChildren(h('p', {}, t('reliability.diff', 'Diff') + ': ', badge(r.match, t('reliability.match', 'match'), t('reliability.regression', 'regression')), ` — ${r.summary}`), json(r));
      }) }, t('reliability.replay', 'Replay'))],
    ]), replayOut);

  return [sloCard, chaosCard, recCard];
});

/**
 * Learning from runs: experience hints distilled from past successful runs, auto-tuned routing
 * stats fed back to the router per (difficulty bucket, model), and failure playbooks. Read-only
 * — the learning service tunes itself from run history. OFF by default (config.learning.enabled).
 */
export const renderLearning = (view) => panel(view, t('learning.title', 'Learning'), async (reload) => {
  const data = await api('/api/learning').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, t('learning.unavailable', 'learning subsystem unavailable')));

  // Live on/off toggle for the learning subsystem (persists learning.enabled + start/stop live).
  const toggle = (enable) => safe(async () => {
    await api('/api/learning/toggle', { body: { enabled: enable } });
    toast(t('learning.toggled', 'Setting saved'));
    reload();
  });
  const statusCard = card(t('learning.status', 'Status'),
    h('p.small.muted', {}, t('learning.intro', 'Mercury learns from completed runs: it injects hints from similar past successes, tunes model routing per difficulty bucket from observed success rates, and records failure playbooks. Everything is off by default and falls back gracefully when there is not enough data.')),
    h('p', {}, t('common.status') + ': ', badge(data.enabled, t('learning.on', 'learning ON'), t('learning.off', 'off (safe)')),
      h('span.small', {}, ` · hints ${data.config.hints ? 'on' : 'off'} · routing ${data.config.routing ? 'on' : 'off'} · playbooks ${data.config.playbooks ? 'on' : 'off'}`)),
    isAdmin() ? h('div.row', {}, data.enabled
      ? h('button.danger', { onclick: toggle(false) }, t('learning.disable', 'Disable'))
      : h('button.primary', { onclick: toggle(true) }, t('learning.enable', 'Enable'))) : null);

  const statsCard = card(t('learning.routeStats', 'Auto-tuned routing (per difficulty bucket / model)'),
    h('p.small.muted', {}, t('learning.routeIntro', 'Observed success rates per difficulty bucket and model, fed back to the router. The router prefers a model only once there are enough samples; otherwise it falls back to economics.')),
    table(data.routeStats, [
      [t('learning.bucket', 'Bucket'), (x) => h('code', {}, x.bucket)],
      [t('learning.model', 'Model'), (x) => h('code', {}, x.model)],
      [t('learning.lane', 'Lane'), (x) => h('span.small', {}, x.lane || '—')],
      [t('reliability.runs', 'Runs'), (x) => x.runs],
      [t('reliability.successRate', 'Success rate'), (x) => badge(x.successRate >= 0.5, `${Math.round(x.successRate * 100)}%`, `${Math.round(x.successRate * 100)}%`)],
      [t('learning.avgCost', 'Avg cost $'), (x) => Number(x.avgCost).toFixed(5)],
    ]));

  const playbookCard = card(t('learning.playbooks', 'Failure playbooks'),
    h('p.small.muted', {}, t('learning.playbookIntro', 'Recurring error signatures and the remediation that later worked, so the agent can avoid repeating known failures.')),
    table(data.playbooks, [
      [t('learning.signature', 'Signature'), (x) => h('code.small', {}, x.signature)],
      [t('learning.error', 'Error'), (x) => h('span.small', {}, (x.errorSample || '').slice(0, 70))],
      [t('learning.remediation', 'Remediation'), (x) => h('span.small', {}, (x.remediation || '—').slice(0, 90))],
      [t('learning.occurrences', 'Seen'), (x) => x.occurrences],
      [t('learning.resolved', 'Resolved'), (x) => x.successes],
    ]));

  // What Mercury has learned about the user from session reflection. This runs ALWAYS (independent of
  // the learning toggle above, gated only by the profile switches), so it is the one card that shows
  // real, continuously-produced activity out of the box.
  const learned = Array.isArray(data.learned) ? data.learned : [];
  const catBadge = (c) => h('span.badge', { title: t('learning.learnedCategory', 'Category') }, c || 'other');
  const learnedCard = card(t('learning.learnedTitle', 'What Mercury has learned about you'),
    h('p.small.muted', {}, t('learning.learnedIntro', 'Durable facts Mercury distilled from reflecting on your past sessions (likes, interests, teams, products, preferences). This is appended automatically after your chats — it is independent of the learning toggle above and never includes anything you did not say. Proactive skills and tailored suggestions draw on it.')),
    data.learnedEnabled === false
      ? h('p.small.muted', {}, t('learning.learnedOff', 'Profile learning is turned off, so nothing is being learned from your sessions.'))
      : learned.length
        ? table(learned, [
          [t('learning.learnedCategoryCol', 'Category'), (x) => catBadge(x.category)],
          [t('learning.learnedValue', 'Learned'), (x) => h('span.small', {}, x.value || '')],
          [t('learning.learnedConfidence', 'Confidence'), (x) => badge(Number(x.confidence) >= 0.5, `${Math.round(Number(x.confidence || 0) * 100)}%`, `${Math.round(Number(x.confidence || 0) * 100)}%`)],
          [t('learning.learnedSource', 'Source'), (x) => h('span.small.muted', {}, x.provenance || 'reflection')],
          ['Time', (x) => x.timestamp ? when(x.timestamp) : h('span.small.muted', {}, '—')],
        ])
        : h('p.small.muted', {}, t('learning.learnedEmpty', 'Nothing learned yet. Chat with Mercury a few times — after each exchange it reflects and records durable facts here.')));

  const errorsCard = card(t('learning.toolErrors', 'Recurring tool errors'),
    h('p.small.muted', {}, t('learning.toolErrorsIntro', 'Failed tool calls that keep coming back, and what helped or was used instead. The most frequent ones go into the prompt.')),
    table(data.toolErrors || [], [
      [t('learning.tool', 'Tool'), (x) => h('code', {}, x.tool)],
      [t('learning.error', 'Error'), (x) => h('span.small', {}, x.error)],
      [t('learning.cases', 'Cases'), (x) => x.occurrences],
      [t('learning.helped', 'What helped'), (x) => h('span.small', {}, x.remedy || '—')],
    ]));

  return [statusCard, learnedCard, errorsCard, statsCard, playbookCard];
});

/**
 * Self-distilling skills: reusable parameterized skills the agent distilled from its own winning
 * run traces. Shows each skill's trigger, step sequence, governance status and running stats, with
 * approve/retire actions (admins). A pending skill must be approved before the planner reuses it.
 */
export const renderDistill = (view) => panel(view, t('distill.title', 'Distilled Skills'), async (reload) => {
  const data = await api('/api/distilled-skills').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, t('distill.unavailable', 'distilled-skills subsystem unavailable')));

  // Live on/off toggle for the distiller (persists skills.distill.enabled + start/stop live).
  const toggle = (enable) => safe(async () => {
    await api('/api/distilled-skills/toggle', { body: { enabled: enable } });
    toast(t('distill.toggled', 'Setting saved'));
    reload();
  });
  // Editable auto-approve: persists skills.distill.autoApprove live via the config endpoint.
  const autoApprove = h('input', { type: 'checkbox', checked: !!data.config.autoApprove });
  autoApprove.onchange = safe(async () => {
    await api('/api/distilled-skills/config', { body: { autoApprove: autoApprove.checked } });
    toast(t('common.saved', 'Saved'));
  });
  const statusCard = card(t('distill.status', 'Status'),
    h('p.small.muted', {}, t('distill.intro', 'Mercury distils reusable, parameterized skills from its own successful (or 👍-rated) runs: the proven tool sequence with concrete values generalized into parameters. New skills land in a review queue; once approved, the planner reuses a matching skill to run the proven path. Off by default.')),
    h('p', {}, t('common.status') + ': ', badge(data.enabled, t('distill.on', 'distilling ON'), t('distill.off', 'off (safe)')),
      h('span.small', {}, ` · ${t('distill.autoApprove', 'auto-approve')} ${data.config.autoApprove ? 'on' : 'off'} · ${t('distill.matchMin', 'match ≥')} ${data.config.matchMinSimilarity} · ${t('distill.retireBelow', 'retire < ')} ${Math.round(data.config.retireBelowSuccessRate * 100)}% ${t('distill.overN', 'over')} ${data.config.minRunsBeforeRetire} ${t('distill.uses', 'uses')}`)),
    isAdmin() ? h('div.row', {}, data.enabled
      ? h('button.danger', { onclick: toggle(false) }, t('distill.disable', 'Disable'))
      : h('button.primary', { onclick: toggle(true) }, t('distill.enable', 'Enable')),
      h('label.small', {}, autoApprove, ' ' + t('distill.autoApprove', 'auto-approve'))) : null);

  const statusBadge = (s) => h(`span.badge.${s === 'approved' ? 'on' : s === 'retired' ? 'off' : ''}`, {}, s);
  const listOf = (title, items) => (items && items.length) ? h('div', {}, h('strong', {}, title), h('ul', {}, ...items.map((i) => h('li', {}, i)))) : null;
  const steps = (x) => {
    const chain = h('span.small', {}, (x.steps || []).map((st) => st.tool).join(' → ') || '—');
    const d = x.details;
    if (!d) return chain;
    return h('div', {}, chain, h('details.small', {}, h('summary', {}, t('distill.more', 'Show the procedure')),
      listOf(t('distill.whenToUse', 'When to use it'), [d.whenToUse]),
      listOf(t('distill.inputs', 'Take from the request'), d.inputs.map((i) => `${i.name}: ${i.description}${i.example ? ` (${i.example})` : ''}`)),
      listOf(t('distill.steps', 'Steps'), d.steps.map((s) => `${s.tool} ${JSON.stringify(s.args)}${s.why ? ` - ${s.why}` : ''}`)),
      listOf(t('distill.pitfalls', 'Avoid'), d.pitfalls),
      listOf(t('distill.check', 'Check'), d.check ? [d.check] : []),
      listOf(t('distill.result', 'Result'), d.result ? [d.result] : [])));
  };
  const actions = (x) => !isAdmin() ? null : h('div.row', {},
    x.status !== 'approved' ? h('button.primary', { onclick: safe(async () => (await api(`/api/distilled-skills/${x.id}/approve`, { body: {} }), toast(t('distill.approved', 'Skill approved')), reload())) }, t('distill.approve', 'Approve')) : null,
    x.status !== 'retired' ? h('button', { onclick: safe(async () => (await api(`/api/distilled-skills/${x.id}/retire`, { body: {} }), toast(t('distill.retired', 'Skill retired')), reload())) }, t('distill.retire', 'Retire')) : null,
    // v5.12.0: rename / change trigger, and delete outright.
    h('button', { onclick: safe(async () => {
      const name = await promptDialog(t('distill.editName', 'Skill name (lowercase, digits, -)'), { title: t('common.edit', 'Edit'), defaultValue: x.name });
      if (name === null) return;
      const trigger = await promptDialog(t('distill.editTrigger', 'Trigger (when should this skill be reused?)'), { title: t('common.edit', 'Edit'), defaultValue: x.trigger || '', multiline: true });
      if (trigger === null) return;
      await api(`/api/distilled-skills/${x.id}`, { method: 'PATCH', body: { name, trigger } });
      toast(t('common.saved', 'Saved'), { variant: 'success' });
      reload();
    }) }, t('common.edit', 'Edit')),
    h('button.danger', { onclick: safe(async () => {
      if (!(await dangerConfirm(t('distill.confirmDelete', 'Delete this distilled skill? This cannot be undone.'), { expected: x.name, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') }))) return;
      await api(`/api/distilled-skills/${x.id}`, { method: 'DELETE' });
      toast(t('distill.deleted', 'Distilled skill deleted'), { variant: 'success' });
      reload();
    }) }, t('common.delete', 'Delete')));

  const skillsCard = card(t('distill.skills', 'Distilled skills'),
    data.skills.length ? table(data.skills, [
      [t('distill.name', 'Name'), (x) => h('code', {}, x.name)],
      [t('distill.trigger', 'Trigger'), (x) => h('span.small', {}, x.trigger || '')],
      [t('distill.steps', 'Steps'), steps],
      [t('distill.params', 'Params'), (x) => h('span.small', {}, (x.params || []).map((p) => p.name).join(', ') || '—')],
      [t('distill.version', 'Ver'), (x) => x.version],
      [t('common.status'), (x) => statusBadge(x.status)],
      [t('distill.usesCol', 'Uses'), (x) => x.stats.uses],
      [t('reliability.successRate', 'Success rate'), (x) => badge(x.stats.successRate >= 0.5, `${Math.round(x.stats.successRate * 100)}%`, `${Math.round(x.stats.successRate * 100)}%`)],
      [t('distill.avgCost', 'Avg cost $'), (x) => Number(x.stats.avgCost).toFixed(5)],
      ['', actions],
    ]) : h('p.muted', {}, t('distill.empty', 'No skills distilled yet. Run tasks with distilling enabled, or 👍 a good run.')));

  return [statusCard, skillsCard];
});

/**
 * Self-extending tools (dynamic tool synthesis): master kill-switch + policy, the synthesized-tool
 * review queue (approve/deny) and the tracked capability gaps. DISABLED by default.
 */
export const renderSelfExtend = (view) => panel(view, t('selfextend.title', 'Self-Extending Tools'), async (reload) => {
  const data = await api('/api/selfextend').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, t('selfextend.unavailable', 'self-extending tools subsystem unavailable')));

  const cfg = data.config;
  const toggle = (enable) => safe(async () => {
    await api('/api/selfextend/toggle', { body: { enabled: enable } });
    toast(t('selfextend.toggled', 'Setting saved'));
    reload();
  });
  const grants = `${t('selfextend.capabilities', 'Capabilities')}: fs=${cfg.allowFilesystem} · net=${cfg.allowNetwork} · shell=${cfg.allowShell} · hosts=${(cfg.allowedHosts || []).join(', ') || '-'}`;
  // Editable policy: auto-approve, capability grants and the miss threshold. Each persists live via
  // /api/selfextend/config (writes the config file AND mutates the synthesizer's live policy object).
  // saveCfg reads the current control values when the handler actually fires (lazy), so the body is
  // never baked with the initial state.
  const saveCfg = (getBody) => safe(async () => { await api('/api/selfextend/config', { body: getBody() }); toast(t('common.saved', 'Saved')); });
  const cbAutoApprove = h('input', { type: 'checkbox', checked: !!cfg.autoApprove });
  cbAutoApprove.onchange = saveCfg(() => ({ autoApprove: cbAutoApprove.checked }));
  const cbFs = h('input', { type: 'checkbox', checked: !!cfg.allowFilesystem });
  cbFs.onchange = saveCfg(() => ({ allowFilesystem: cbFs.checked }));
  const cbNet = h('input', { type: 'checkbox', checked: !!cfg.allowNetwork });
  cbNet.onchange = saveCfg(() => ({ allowNetwork: cbNet.checked }));
  const cbShell = h('input', { type: 'checkbox', checked: !!cfg.allowShell });
  cbShell.onchange = saveCfg(() => ({ allowShell: cbShell.checked }));
  const threshold = field(t('selfextend.threshold', 'miss threshold'), { type: 'number', min: '1', value: String(cfg.missThreshold), style: 'width:5em' });
  const saveThreshold = safe(async () => { await api('/api/selfextend/config', { body: { missThreshold: Number(threshold.value) } }); toast(t('common.saved', 'Saved')); });
  const hosts = field(t('selfextend.hosts', 'Hosts for self-built tools'), { type: 'text', value: (cfg.allowedHosts || []).join(', '), placeholder: 'api.example.com', style: 'width:18em;max-width:100%' });
  const saveHosts = safe(async () => { await api('/api/selfextend/config', { body: { allowedHosts: hosts.value.split(/[\s,]+/).filter(Boolean) } }); toast(t('common.saved', 'Saved')); reload(); });
  const statusCard = card(t('selfextend.status', 'Status'),
    h('p.small.muted', {}, t('selfextend.intro', 'When a capability is repeatedly needed but no registered tool provides it, Mercury can DRAFT a new tool.')),
    h('p', {}, t('common.status') + ': ', badge(data.enabled, t('selfextend.on', 'self-extension ON'), t('selfextend.off', 'off (safe)')),
      h('span.small', {}, ` · ${t('selfextend.threshold', 'miss threshold')} ${cfg.missThreshold} · ${t('selfextend.autoApprove', 'auto-approve')} ${cfg.autoApprove ? 'on' : 'off'} · ${grants}`)),
    data.enabled ? null : h('p.small.muted', {}, t('selfextend.disabledNote', 'Self-extending tools are disabled.')),
    isAdmin() ? h('div.row', {}, data.enabled
      ? h('button.danger', { onclick: toggle(false) }, t('selfextend.disable', 'Disable'))
      : h('button.primary', { onclick: toggle(true) }, t('selfextend.enable', 'Enable'))) : null,
    isAdmin() ? h('div.row', { style: 'margin-top:.5em;flex-wrap:wrap;align-items:center' },
      h('label.small', {}, cbAutoApprove, ' ' + t('selfextend.autoApprove', 'auto-approve')),
      h('label.small', {}, cbFs, ' fs'),
      h('label.small', {}, cbNet, ' net'),
      h('label.small', {}, cbShell, ' shell'),
      h('label.small', {}, t('selfextend.threshold', 'miss threshold') + ': ', threshold),
      h('button', { onclick: saveThreshold }, t('common.save', 'Save')),
      h('label.small', {}, t('selfextend.hosts', 'Hosts for self-built tools') + ': ', hosts),
      h('button', { onclick: saveHosts }, t('common.save', 'Save'))) : null);

  const stateBadge = (s) => h(`span.badge.${s === 'approved' ? 'on' : s === 'denied' ? 'off' : ''}`, {}, s);
  const capsOf = (x) => { const c = x.draft.capabilities; return `fs=${c.filesystem} net=${c.network} shell=${c.shell}`; };
  const actions = (x) => !isAdmin() ? null : h('div.row', {},
    x.approval === 'pending' && x.validation.ok ? h('button.primary', { onclick: safe(async () => (await api(`/api/selfextend/${x.id}/approve`, { body: {} }), toast(t('selfextend.approved', 'Tool approved')), reload())) }, t('selfextend.approve', 'Approve')) : null,
    x.approval !== 'denied' ? h('button.danger', { onclick: safe(async () => (await api(`/api/selfextend/${x.id}/deny`, { body: {} }), toast(t('selfextend.denied', 'Tool denied')), reload())) }, t('selfextend.deny', 'Deny')) : null,
    // v5.12.0: edit the tool description, or delete the synthesized tool (record + folder + live tool).
    h('button', { onclick: safe(async () => {
      const description = await promptDialog(t('common.description', 'Description'), { title: `${t('common.edit', 'Edit')}: ${x.draft?.name ?? x.id}`, defaultValue: x.draft?.description || '', multiline: true });
      if (description === null) return;
      await api(`/api/selfextend/${x.id}`, { method: 'PATCH', body: { description } });
      toast(t('common.saved', 'Saved'), { variant: 'success' });
      reload();
    }) }, t('common.edit', 'Edit')),
    h('button.danger', { onclick: safe(async () => {
      if (!(await dangerConfirm(t('selfextend.confirmDelete', 'Delete this synthesized tool? Its code and registration are removed.'), { expected: x.draft?.name ?? x.id, confirmLabel: t('modal.typeToConfirm', 'Type the name to confirm:') }))) return;
      await api(`/api/selfextend/${x.id}`, { method: 'DELETE' });
      toast(t('selfextend.deleted', 'Synthesized tool deleted'), { variant: 'success' });
      reload();
    }) }, t('common.delete', 'Delete')));

  const toolsCard = card(t('selfextend.tools', 'Synthesized tools'),
    data.tools.length ? table(data.tools, [
      [t('selfextend.id', 'ID'), (x) => h('code.small', {}, x.id)],
      [t('selfextend.name', 'Name'), (x) => h('code', {}, x.draft.name)],
      [t('selfextend.runtime', 'Runtime'), (x) => h('span.small', {}, x.draft.runtime)],
      [t('selfextend.state', 'State'), (x) => stateBadge(x.approval)],
      [t('selfextend.validation', 'Validation'), (x) => badge(x.validation.ok, 'valid', x.validation.stage)],
      [t('selfextend.capabilities', 'Capabilities'), (x) => h('span.small', {}, capsOf(x))],
      ['', actions],
    ]) : h('p.muted', {}, t('selfextend.emptyTools', 'No synthesized tools yet.')));

  const gapActions = (g) => !isAdmin() || !data.enabled || ['built', 'solved', 'dismissed', 'building', 'draft'].includes(g.status) ? null : h('div.row', {},
    g.kind !== 'configuration' ? h('button.primary', { onclick: safe(async () => {
      toast(t('selfextend.building', 'Building. This can take a minute or two.'));
      const r = await api(`/api/selfextend/gaps/${g.id}/build`, { body: {} });
      toast(`${t('selfextend.built', 'Tool built')}: ${r.tool || ''}`, { variant: 'success' });
      reload();
    }) }, t('selfextend.build', 'Build the tool')) : null,
    h('button', { onclick: safe(async () => {
      await api(`/api/selfextend/gaps/${g.id}/dismiss`, { body: {} });
      toast(t('selfextend.dismissed', 'Gap dismissed'));
      reload();
    }) }, t('selfextend.dismiss', 'Dismiss')));

  const gapsCard = card(t('selfextend.gaps', 'Capability gaps'),
    isAdmin() && data.enabled ? h('div.row', {}, h('button', { onclick: safe(async () => {
      await api('/api/selfextend/reflect', { body: {} });
      toast(t('selfextend.reflecting', 'Started. The list fills up while Mercury reads the past requests.'));
    }) }, t('selfextend.reflect', 'Look through past requests'))) : null,
    (data.gaps && data.gaps.length) ? table(data.gaps, [
      [t('selfextend.capability', 'What was missing'), (g) => h('div', {}, h('div', {}, g.title),
        (g.advice || g.lastError) ? h('div.small.muted', {}, g.advice || g.lastError) : null)],
      [t('selfextend.count', 'Cases'), (g) => `${g.count}${g.requested ? `, ${t('selfextend.requested', 'asked for')}` : ''}`],
      [t('selfextend.state', 'State'), (g) => h('div', {}, h(`span.badge.${g.status === 'built' || g.status === 'solved' ? 'on' : ''}`, {}, t(`selfextend.st.${g.status}`, g.status)),
        h('div.small.muted', {}, g.toolName || t(`selfextend.kind.${g.kind}`, g.kind)))],
      ['', gapActions],
    ]) : h('p.muted', {}, t('selfextend.emptyGaps', 'No gaps recognised yet.')));

  return [statusCard, toolsCard, gapsCard];
});

/**
 * Proactive (but not annoying): pending/reacted events, the deferred digest queue and the
 * notification rules that map events to actions and interrupt-vs-defer routing.
 */
export const renderProactive = (view) => panel(view, t('proactive.title', 'Proactive'), async (reload) => {
  const data = await api('/api/proactive').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, 'proactive subsystem unavailable'));
  const prioBadge = (x) => h(`span.badge.${x.decision === 'interrupt' ? 'on' : ''}`, {}, `${Number(x.priority).toFixed(2)} ${x.decision}`);

  const emit = { source: field('source e.g. ci'), kind: field('kind e.g. build.failed'), title: field('title', { className: 'grow' }), body: field('body', { className: 'grow' }) };

  // A labelled toggle switch that POSTs the change and reloads. `kind` selects which switch this is:
  // {} = master enabled, { daemon: true } = companion daemon, { skill: 'id' } = a per-skill switch.
  const toggle = (label, checked, kind, enabled = true) => h('label.companion-toggle', {},
    h('input', { type: 'checkbox', checked: !!checked, disabled: !enabled || !isAdmin(), onchange: safe(async (e) => {
      const on = e.target.checked;
      const body = kind.skill ? { skill: kind.skill, skillEnabled: on } : kind.daemon ? { daemon: on } : { enabled: on };
      await api('/api/proactive/toggle', { body });
      toast(t('common.saved'));
      await reload();
    }) }),
    h('span', {}, label));
  // Proactive skills are now ordinary AgentSkills.io SKILL.md entries (they also appear in the
  // Skills panel). The list is data-driven: each has a provenance badge and, where relevant, an
  // "adapter needed" note. The humanised label falls back to the slug when no i18n key exists.
  const srcBadge = (s) => s.derived
    ? h('span.badge', { title: t('proactive.derivedHint', 'Derived by the companion from your preferences') }, t('proactive.derived', 'Companion-derived'))
    : s.source === 'user'
      ? h('span.badge', {}, t('proactive.sourceUser', 'Yours'))
      : h('span.badge', {}, t('proactive.sourceBuiltin', 'Built-in'));
  const skillRow = (s) => h('div.companion-skill', {},
    toggle(t(`proactive.skill.${s.name}`, s.description || s.name), s.enabled, { skill: s.name }, data.enabled && data.daemon?.enabled),
    srcBadge(s),
    s.requiresPlatform ? h('span.small.muted', { style: 'margin-left:.4em' }, `· ${t('proactive.needsAdapter', 'needs adapter')}: ${s.requiresPlatform}`) : null);
  const skillList = Array.isArray(data.skills) ? data.skills : [];

  // "Add a proactive skill" form (admins): name, description, optional trigger profile-field, body.
  const addName = field(t('common.name'));
  const addDesc = field(t('common.description'), { className: 'grow' });
  const addTrigger = h('select', {},
    h('option', { value: '' }, t('proactive.triggerNone', 'Always on (one plan)')),
    ...['favouriteTeams', 'interests', 'movieGenres', 'watchedProducts', 'stocks', 'trips'].map((f) => h('option', { value: f }, f)));
  const addBody = h('textarea', { rows: 5, placeholder: t('proactive.bodyPlaceholder', 'Task for the companion. Use {{value}} to insert each profile item.'), style: 'width:100%;resize:vertical;min-height:5em' });

  return [
    card(t('proactive.companion', 'Proactive companion'),
      h('p.small.muted', {}, t('proactive.companionIntro', 'When ON, the companion agent works in parallel: on a schedule it reads your profile and surfaces team news, calendar, movie, product, mail and interest updates in the Companion panel. Learning from your sessions runs regardless of this toggle.')),
      h('div.companion-toggles', {},
        toggle(t('proactive.enable', 'Proactive enabled'), data.enabled, { }),
        toggle(t('proactive.daemonEnable', 'Companion daemon'), data.daemon?.enabled, { daemon: true }, data.enabled)),
      h('p.small.muted', {}, `${t('proactive.skills', 'Skills')} · ${t('proactive.skillsInPanel', 'All of these also appear in the Skills panel.')}`),
      h('div.companion-skills', {}, ...(skillList.length ? skillList.map(skillRow) : [h('p.small.muted', {}, t('proactive.noSkills', 'No proactive skills yet.'))])),
      isAdmin() ? h('div.row', {},
        h('button.primary', { disabled: !data.enabled, title: data.enabled ? '' : t('proactive.enableFirst', 'Enable Proactive first'), onclick: safe(async () => {
          if (!data.enabled) return toast(t('proactive.enableFirst', 'Enable Proactive first'), true);
          const r = await api('/api/proactive/daemon/run', { body: {} });
          // v5.19.0 DRY delivery: count what was actually delivered; repeats are reported, not resent.
          const delivered = (r.events || []).length;
          const repeats = r.repeats ? ` (${r.repeats} ${t('proactive.repeatsSkipped', 'already delivered, not repeated')})` : '';
          toast(delivered > 0
            ? `${t('proactive.ranNow', 'Companion ran')}: ${delivered}${repeats}`
            : `${t('proactive.nothingNew', 'Companion checked — nothing new right now.')}${repeats}`);
          await reload();
        }) }, t('proactive.runNow', 'Run companion now')),
        h('button', { onclick: safe(async () => {
          const r = await api('/api/proactive/derive', { body: {} });
          const n = (r.created || []).length;
          toast(n > 0 ? `${t('proactive.derivedNow', 'Derived new skills')}: ${n}` : t('proactive.nothingDerived', 'Nothing new to derive from your preferences right now.'));
          await reload();
        }) }, t('proactive.deriveNow', 'Derive skills from my preferences')),
        data.enabled ? null : h('span.small.muted', {}, t('proactive.enableFirst', 'Enable Proactive first'))) : null),
    isAdmin() ? card(t('proactive.addSkill', 'Add a proactive skill'),
      h('p.small.muted', {}, t('proactive.addSkillIntro', 'Create a text-based (AgentSkills.io) proactive skill. It is saved like any skill and also appears in the Skills panel. A trigger field fans it out over that profile list, inserting each item at {{value}}.')),
      h('div.row', {}, addName, addDesc),
      h('div.row', {}, h('label.small.muted', {}, t('proactive.trigger', 'Trigger'), addTrigger)),
      addBody,
      h('button.primary', { onclick: safe(async () => {
        if (!addName.value || !addBody.value) return toast(t('proactive.addSkillNeed', 'Name and task body are required'), true);
        await api('/api/proactive/skills', { body: { name: addName.value, description: addDesc.value, body: addBody.value, profileField: addTrigger.value } });
        toast(t('common.saved'));
        await reload();
      }) }, t('common.create'))) : null,
    card(t('proactive.rules', 'Notification rules'),
      h('p.small.muted', {}, `${t('proactive.intro', 'Events map to actions; high-priority events interrupt immediately, low-priority ones are batched into a digest.')} ${data.enabled ? '' : '(disabled)'} · interrupt ≥ ${data.config?.interruptThreshold ?? ''} · digest ${data.config?.digestCron ?? ''}`),
      table(data.rules, [
        ['Id', (r) => h('code', {}, r.id)],
        [t('proactive.source', 'Source'), (r) => h('code', {}, r.source)],
        [t('proactive.kind', 'Kind'), (r) => h('code', {}, r.kind)],
        [t('proactive.route', 'Route'), (r) => r.route || t('proactive.auto', 'auto')],
        [t('proactive.priority', 'Priority'), (r) => r.priority],
        [t('common.description'), (r) => h('span.small', {}, r.description)],
      ])),
    card(t('proactive.pending', 'Recent events'),
      table(data.events, [
        [t('proactive.source', 'Source'), (x) => h('code', {}, `${x.source}/${x.kind}`)],
        [t('proactive.eventTitle', 'Title'), (x) => h('span.small', {}, x.title || '')],
        [t('proactive.priority', 'Priority'), prioBadge],
        [t('common.status'), (x) => badge(x.status !== 'pending', x.status, x.status)],
        ['Rule', (x) => h('span.small', {}, x.rule || '')],
        ['Time', (x) => when(x.createdAt)],
      ])),
    card(t('proactive.digest', 'Digest queue (deferred)'),
      h('p.small.muted', {}, t('proactive.digestIntro', 'Low-priority updates waiting to be bundled into the next digest instead of interrupting.')),
      table(data.digest, [
        [t('proactive.source', 'Source'), (x) => h('code', {}, `${x.source}/${x.kind}`)],
        [t('proactive.eventTitle', 'Title'), (x) => h('span.small', {}, x.title || '')],
        [t('proactive.priority', 'Priority'), (x) => Number(x.priority).toFixed(2)],
        ['Time', (x) => when(x.createdAt)],
      ]),
      isAdmin() ? h('div.row', {}, h('button.primary', { onclick: safe(async () => (await api('/api/proactive/digest/flush', { body: {} }), toast(t('proactive.flushed', 'Digest flushed')), reload())) }, t('proactive.flush', 'Flush digest now')),
        h('button', { onclick: safe(async () => (await api('/api/proactive/poll', { body: {} }), toast(t('common.saved')), reload())) }, t('proactive.poll', 'Poll sources'))) : null),
    isAdmin() ? card(t('proactive.testEvent', 'Inject a test event'),
      h('div.row', {}, ...Object.values(emit), h('button.primary', { onclick: safe(async () => {
        if (!emit.source.value || !emit.kind.value) return toast('source and kind required', true);
        await api('/api/proactive/events', { body: { source: emit.source.value, kind: emit.kind.value, title: emit.title.value, body: emit.body.value } });
        toast(t('common.saved'));
        await reload();
      }) }, t('common.create')))) : null,
  ];
});

/**
 * Governance & security: time-limited capability grants, policy-as-code, and the replayable
 * audit trail ("why did you do that?"). Reads are available to audit.read holders; issuing and
 * revoking grants require config.manage (admin).
 */
export const renderGovernance = (view) => panel(view, t('governance.title', 'Governance & security'), async (reload) => {
  const [g, pol, appr] = await Promise.all([api('/api/grants').catch(() => null), api('/api/policies').catch(() => null), api('/api/approvals').catch(() => ({ approvals: [] }))]);
  const decisionBadge = (dec) => h(`span.badge.${dec === 'allow' ? 'on' : 'off'}`, {}, dec);

  // ---- pending approvals (human-in-the-loop) ----
  // A risky tool call awaiting a decision registers a pending approval; the owner (or an admin) resolves
  // it here with Approve/Deny. Pending approvals are in-memory and short-lived (they exist only while a
  // run blocks on them), so this queue is usually empty — that is the healthy state, not a bug.
  const riskBadge = (r) => h(`span.badge.${r === 'high' ? 'off' : r === 'medium' ? '' : 'on'}`, {}, r || '—');
  const resolveApproval = (id, approved) => safe(async () => {
    const r = await api(`/api/approvals/${encodeURIComponent(id)}`, { body: { approved } });
    toast(r.ok ? (approved ? t('governance.approved', 'Approved') : t('governance.denied', 'Denied')) : t('governance.approvalGone', 'This request is no longer pending'), { variant: r.ok ? 'success' : 'info' });
    await reload();
  });
  const approvalsCard = card(t('governance.approvals', 'Pending approvals'),
    h('p.small.muted', {}, t('governance.approvalsIntro', 'Risky actions pause for a human decision. Approve or deny the queued requests below — this is the queue the chat refers to when it says it is "waiting for approval".')),
    table(appr.approvals || [], [
      [t('governance.action', 'Action'), (x) => h('span', {}, h('b', {}, x.title || x.tool || x.id), x.detail ? h('div.small.muted', {}, String(x.detail).slice(0, 160)) : null)],
      [t('governance.tool', 'Tool'), (x) => x.tool ? h('code.small', {}, x.tool) : '—'],
      [t('governance.risk', 'Risk'), (x) => riskBadge(x.risk)],
      [t('governance.requestedBy', 'User'), (x) => h('span.small', {}, x.userId || '')],
      ['Time', (x) => when(x.createdAt)],
      ['', (x) => h('span', {},
        h('button.primary', { onclick: resolveApproval(x.id, true) }, t('governance.approve', 'Approve')),
        h('button.danger', { onclick: resolveApproval(x.id, false) }, t('governance.deny', 'Deny')))],
    ]));

  // ---- capability grants ----
  const gi = { capability: field(t('governance.capability', 'capability (e.g. payment.charge)')), taskId: field(t('governance.taskId', 'task/run id')), scope: field(t('governance.scope', 'scope (optional)')), ttlMs: field('ttl ms', { type: 'number' }), maxUses: field('max uses', { type: 'number' }) };
  const grantsCard = g ? card(t('governance.grants', 'Capability grants'),
    h('p.small.muted', {}, `${t('governance.grantsIntro', 'Least-privilege, time-limited grants — no standing keys.')} ${g.enabled ? '' : '(disabled)'} · default TTL ${g.config?.defaultTtlMs ?? ''}ms · max TTL ${g.config?.maxTtlMs ?? ''}ms`),
    table(g.grants, [
      [t('governance.capability', 'Capability'), (x) => h('code', {}, x.capability)],
      [t('governance.taskId', 'Task'), (x) => h('span.small', {}, x.taskId)],
      [t('governance.scope', 'Scope'), (x) => x.scope || '*'],
      ['Uses', (x) => `${x.uses}${x.maxUses != null ? '/' + x.maxUses : ''}`],
      ['Expires', (x) => when(new Date(x.expiresAt).toISOString())],
      [t('common.status'), (x) => badge(x.active, 'active', x.revoked ? 'revoked' : 'expired')],
      ['', (x) => isAdmin() && x.active ? h('button.danger', { onclick: safe(async () => (await api(`/api/grants/${x.id}`, { method: 'DELETE' }), toast(t('common.saved')), reload())) }, '×') : null],
    ]),
    isAdmin() ? h('div.row', {}, ...Object.values(gi), h('button.primary', { onclick: safe(async () => {
      if (!gi.capability.value || !gi.taskId.value) return toast(t('governance.needCapTask', 'capability and task id are required'), true);
      await api('/api/grants', { body: { capability: gi.capability.value, taskId: gi.taskId.value, scope: gi.scope.value || undefined, ttlMs: gi.ttlMs.value ? Number(gi.ttlMs.value) : undefined, maxUses: gi.maxUses.value ? Number(gi.maxUses.value) : undefined } });
      toast(t('governance.granted', 'Grant issued'));
      await reload();
    }) }, t('governance.issue', 'Issue grant'))) : null) : null;

  // ---- policy-as-code ----
  const pt = { tool: field(t('governance.tool', 'tool name'), { className: 'grow' }), args: field(t('governance.args', 'args JSON e.g. {"amount":250}'), { className: 'grow' }), tainted: h('label.small', {}, h('input', { type: 'checkbox' }), ' tainted') };
  const ptOut = h('div');
  const policiesCard = pol ? card(t('governance.policies', 'Policy-as-code'),
    h('p.small.muted', {}, t('governance.policiesIntro', 'Declarative rules evaluated before sensitive actions. Strictest effect wins (deny > approve > allow).') + ` ${pol.enabled ? '' : '(disabled)'}`),
    table(pol.rules, [
      ['Id', (r) => h('code', {}, r.id)],
      [t('common.description'), (r) => h('span.small', {}, r.description)],
      [t('governance.tool', 'Tool'), (r) => h('code', {}, r.tool)],
      [t('governance.effect', 'Effect'), (r) => decisionBadge(r.effect)],
      [t('governance.whenTainted', 'Tainted only'), (r) => r.whenTainted ? '✓' : ''],
    ]),
    h('h4', {}, t('governance.testPolicy', 'Test a policy decision')),
    h('div.row', {}, pt.tool, pt.args, pt.tainted, h('button.primary', { onclick: safe(async () => {
      let args = {};
      try { args = pt.args.value ? JSON.parse(pt.args.value) : {}; } catch { return toast(t('governance.badJson', 'args must be valid JSON'), true); }
      const r = await api('/api/policies/test', { body: { tool: pt.tool.value, args, tainted: pt.tainted.querySelector('input').checked } });
      ptOut.replaceChildren(h('p', {}, t('governance.decision', 'Decision') + ': ', decisionBadge(r.decision), ` — ${r.reason}`), r.rule ? json(r.rule) : null);
    }) }, t('common.run'))), ptOut) : null;

  // ---- replayable audit trail ----
  const runId = field(t('governance.runId', 'run id'), { className: 'grow' });
  const traceOut = h('div');
  const catBadge = (c) => h('span.badge', {}, c);
  const showTrace = safe(async () => {
    const tr = await api(`/api/runs/${encodeURIComponent(runId.value.trim())}/trace`);
    traceOut.replaceChildren(
      h('p.small.muted', {}, tr.summary),
      h('p.small', {}, `${tr.llmCalls} LLM · ${tr.toolCalls} tools · ${tr.decisions} decisions · $${tr.totalCost} · ${tr.totalTokens} tokens${tr.tainted ? ' · ⚠ tainted' : ''}${tr.durationMs != null ? ` · ${tr.durationMs}ms` : ''}`),
      table(tr.steps, [
        ['#', (s) => s.seq],
        ['Time', (s) => new Date(s.ts).toLocaleTimeString()],
        [t('governance.category', 'Category'), (s) => catBadge(s.category)],
        [t('governance.step', 'Step'), (s) => h('span.small', {}, s.summary)],
      ]));
  });
  const traceCard = card(t('governance.trace', 'Replayable audit trail'),
    h('p.small.muted', {}, t('governance.traceIntro', 'Replay an ordered, human-readable trace of a run to answer "why did you do that?".')),
    h('div.row', {}, runId, h('button.primary', { onclick: showTrace }, t('governance.replay', 'Replay'))), traceOut);

  return [approvalsCard, grantsCard, policiesCard, traceCard];
});

/**
 * Deterministic run replay & time-travel debugging: list traced runs, open a run's timeline,
 * scrub across steps to inspect the reconstructed state, edit the input and re-run (fork) from a
 * chosen step — streaming the recomputed downstream as a new linked run.
 */
export const renderReplay = (view) => panel(view, t('replay.title', 'Run Replay'), async (reload) => {
  const sel = state.replaySel || {};
  const data = await api('/api/traces').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, t('replay.unavailable', 'run replay is disabled')));

  const intro = card(t('replay.status', 'Time-travel debugging'),
    h('p.small.muted', {}, t('replay.intro', 'Every run is traced. Open a run to scrub its timeline, inspect the reconstructed state at each step, edit an input, and re-run deterministically from any step — forking a new linked run that reuses the upstream prefix and recomputes everything downstream.')));

  const runsCard = card(t('replay.runs', 'Traced runs'),
    data.traces.length ? table(data.traces, [
      [t('replay.runId', 'Run'), (x) => h('code.small', {}, x.runId.slice(0, 18))],
      [t('replay.input', 'Input'), (x) => h('span.small', {}, (x.input || '').slice(0, 50))],
      [t('replay.steps', 'Steps'), (x) => x.steps],
      [t('replay.parent', 'Forked from'), (x) => x.parentRunId ? h('code.small', {}, `${x.parentRunId.slice(0, 10)}@${x.fromStep}`) : '—'],
      ['', (x) => h('button', { onclick: safe(async () => { state.replaySel = { runId: x.runId, step: x.steps }; await reload(); }) }, t('replay.open', 'Open'))],
    ]) : h('p.muted', {}, t('replay.empty', 'No traced runs yet. Run a task first.')));

  if (!sel.runId) return [intro, runsCard];

  const trace = await api(`/api/runs/${sel.runId}/timetravel`).catch(() => null);
  if (!trace) return [intro, runsCard, card(null, h('p.muted', {}, t('replay.notrace', 'No trace for this run.')))];
  const total = trace.steps.length;
  const step = Math.max(0, Math.min(sel.step ?? total, total));
  const stateAt = await api(`/api/runs/${sel.runId}/state?step=${step}`).catch(() => null);

  const timeline = card(`${t('replay.timeline', 'Timeline')} — ${sel.runId.slice(0, 18)} (${total} ${t('replay.steps', 'steps')})`,
    h('input.replay-range', { type: 'range', min: 0, max: String(total), value: String(step), 'aria-label': t('replay.timeline', 'Timeline'),
      oninput: safe(async (e) => { state.replaySel = { ...sel, step: Number(e.target.value) }; await reload(); }) }),
    h('p.small.muted', {}, `${t('replay.atStep', 'Step')} ${step} / ${total}`),
    h('ol.replay-steps', {}, trace.steps.map((s) => h('li', {},
      h(`button.ghost.replay-step${s.seq === step ? '.active' : ''}`, { type: 'button', 'aria-current': s.seq === step ? 'step' : 'false', onclick: safe(async () => { state.replaySel = { ...sel, step: s.seq }; await reload(); }) },
        h('span.replay-no', {}, s.seq), h('span.replay-kind', { 'data-kind': s.category }, s.category), h('span.replay-text', {}, s.summary))))));
  // After "Open", the timeline/state/fork cards render below the runs table (often below the fold),
  // so the user sees "nothing happens". Scroll the opened timeline into view once it is in the DOM.
  requestAnimationFrame(() => { try { timeline.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* jsdom */ } });

  const stateCard = card(t('replay.state', 'Reconstructed state at step'),
    stateAt ? h('div', {},
      h('p.small', {}, `${t('replay.llm', 'LLM calls')}: ${stateAt.llmCalls} · ${t('replay.tools', 'tool calls')}: ${stateAt.toolCalls} · ${t('replay.cost', 'cost $')}: ${Number(stateAt.cost).toFixed(5)} · ${t('replay.tokens', 'tokens')}: ${stateAt.tokens}${stateAt.tainted ? ' · ⚠ tainted' : ''}`),
      h('pre.replay-state', {}, (stateAt.messages || []).map((msgp) => `${msgp.role}: ${(msgp.content || '').slice(0, 200)}`).join('\n') || '—'))
      : h('p.muted', {}, '—'));

  const forkCard = card(t('replay.fork', 'Re-run from here (fork)'),
    h('p.small.muted', {}, t('replay.forkHelp', 'Reuse everything up to the selected step, edit the instruction, and recompute downstream as a new linked run.')),
    (() => { const inp = field(t('replay.editInput', 'Edited input (blank = reuse original)'), { id: 'replay-edit', value: '' });
      return h('div.row', {}, inp,
        h('button.primary', { onclick: safe(async () => {
          const edits = inp.value.trim() ? { input: inp.value.trim() } : {};
          const res = await api(`/api/runs/${sel.runId}/replay`, { body: { fromStep: step, edits } });
          toast(`${t('replay.forked', 'Forked run')} ${res.run.runId.slice(0, 12)} (${res.run.status})`);
          state.replaySel = { runId: res.run.runId, step: undefined };
          await reload();
        }) }, t('replay.rerun', 'Re-run from step'))); })());

  return [intro, runsCard, timeline, stateCard, forkCard];
});



/**
 * Evaluation-driven self-improvement: closed eval suites promoted from real/👍-rated runs, a scored
 * regression gate (pass-rate, cost-per-task, intervention-rate, output-similarity), and a GOVERNED
 * auto-tuner that proposes config changes, tests each against the suite and keeps only the ones that
 * improve the score without breaking governance or the per-task budget. Accepted tunes are versioned
 * and reversible. Auto-apply is off by default.
 */
export const renderEvals = (view) => panel(view, t('evals.title', 'Evaluations & Auto-tune'), async (reload) => {
  const data = await api('/api/evals').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, t('evals.unavailable', 'evals subsystem unavailable')));
  const sel = state.evalSel || {};
  const pct = (x) => `${Math.round((x || 0) * 100)}%`;

  // Live on/off toggle for the evals subsystem (persists evals.enabled live).
  const toggle = (enable) => safe(async () => {
    await api('/api/evals/toggle', { body: { enabled: enable } });
    toast(t('evals.toggled', 'Setting saved'));
    reload();
  });
  const at = data.config.autotune || {};
  const statusCard = card(t('evals.status', 'Status'),
    h('p.small.muted', {}, t('evals.intro', 'Promote real (or 👍-rated) runs into labeled eval cases, replay a suite for a single blended score (pass-rate, cost-per-task, intervention-rate, output-similarity), and let the governed auto-tuner propose, test and keep only changes that improve the score — never breaking governance or the per-task budget. Accepted tunes are versioned and reversible.')),
    h('p', {}, t('common.status') + ': ', badge(data.enabled, t('evals.on', 'evals ON'), t('evals.off', 'off')),
      h('span.small', {}, ` · ${t('evals.autotune', 'auto-tune')} ${at.enabled ? t('evals.autotuneOn', 'ON') : t('evals.autotuneOff', 'off (safe)')} · ${t('evals.autoApply', 'auto-apply')} ${at.autoApply ? 'on' : 'off'} · ${t('evals.minImprovement', 'min improvement')} ${pct(at.minImprovement)} · ${t('evals.costCeiling', 'cost ceiling $')}${data.config.costCeiling}`)),
    isAdmin() ? h('div.row', {}, data.enabled
      ? h('button.danger', { onclick: toggle(false) }, t('evals.disable', 'Disable'))
      : h('button.primary', { onclick: toggle(true) }, t('evals.enable', 'Enable'))) : null);

  // ---- create suite (admin) ----
  const si = { name: field(t('evals.suiteName', 'suite name'), { className: 'grow' }), agent: field(t('evals.agent', 'agent (default)')), description: field(t('common.description'), { className: 'grow' }) };
  const createCard = isAdmin() ? card(t('evals.newSuite', 'New suite'),
    h('div.row', {}, ...Object.values(si), h('button.primary', { onclick: safe(async () => {
      if (!si.name.value) return toast(t('evals.needName', 'name is required'), true);
      await api('/api/evals/suites', { body: { name: si.name.value, agent: si.agent.value || 'default', description: si.description.value } });
      toast(t('common.saved')); si.name.value = ''; await reload();
    }) }, t('common.create')))) : null;

  const suitesCard = card(t('evals.suites', 'Suites'),
    data.suites.length ? table(data.suites, [
      [t('evals.suiteName', 'Suite'), (x) => h('code', {}, x.name)],
      [t('evals.agent', 'Agent'), (x) => h('span.small', {}, x.agent)],
      [t('common.description'), (x) => h('span.small', {}, (x.description || '').slice(0, 60))],
      ['', (x) => h('button', { onclick: safe(async () => { state.evalSel = { suiteId: x.id }; await reload(); }) }, t('evals.open', 'Open'))],
    ]) : h('p.muted', {}, t('evals.noSuites', 'No suites yet. Create one, then promote runs into it.')));

  if (!sel.suiteId) return [statusCard, createCard, suitesCard];

  // ---- selected suite detail ----
  const detail = await api(`/api/evals/suites/${sel.suiteId}`).catch(() => null);
  if (!detail) return [statusCard, createCard, suitesCard, card(null, h('p.muted', {}, t('evals.suiteGone', 'Suite not found.')))];

  const casesCard = card(`${t('evals.cases', 'Cases')} — ${detail.suite.name}`,
    detail.cases.length ? table(detail.cases, [
      [t('evals.caseName', 'Case'), (x) => h('code.small', {}, x.name)],
      [t('evals.input', 'Input'), (x) => h('span.small', {}, (x.input || '').slice(0, 50))],
      [t('evals.expectTools', 'Expect tools'), (x) => h('span.small', {}, (x.expected?.tools || []).join(', ') || '—')],
      [t('evals.expectContains', 'Contains'), (x) => h('span.small', {}, (x.expected?.contains || []).join(', ') || '—')],
      [t('evals.maxCost', 'Max $'), (x) => x.expected?.maxCost ?? '—'],
      [t('evals.source', 'From run'), (x) => x.sourceRunId ? h('code.small', {}, x.sourceRunId.slice(0, 10)) : '—'],
      ['', (x) => isAdmin() ? h('button.danger', { onclick: safe(async () => (await api(`/api/evals/cases/${x.id}`, { method: 'DELETE' }), toast(t('common.saved')), reload())) }, '×') : null],
    ]) : h('p.muted', {}, t('evals.noCases', 'No cases yet.')));

  const ci = { name: field(t('evals.caseName', 'case name')), input: field(t('evals.input', 'input'), { className: 'grow' }), tools: field(t('evals.expectTools', 'expect tools (comma)')), contains: field(t('evals.expectContains', 'contains (comma)')), output: field(t('evals.refOutput', 'reference output (optional)'), { className: 'grow' }), maxCost: field(t('evals.maxCost', 'max $'), { type: 'number', step: '0.001' }) };
  const addCaseCard = isAdmin() ? card(t('evals.addCase', 'Add a case'),
    h('div.row', {}, ...Object.values(ci), h('button.primary', { onclick: safe(async () => {
      if (!ci.name.value || !ci.input.value) return toast(t('evals.needCase', 'name and input are required'), true);
      const expected = {};
      if (ci.tools.value.trim()) expected.tools = ci.tools.value.split(',').map((s) => s.trim()).filter(Boolean);
      if (ci.contains.value.trim()) expected.contains = ci.contains.value.split(',').map((s) => s.trim()).filter(Boolean);
      if (ci.output.value.trim()) expected.output = ci.output.value.trim();
      if (ci.maxCost.value) expected.maxCost = Number(ci.maxCost.value);
      await api('/api/evals/cases', { body: { suiteId: sel.suiteId, name: ci.name.value, input: ci.input.value, expected } });
      toast(t('common.saved')); ci.name.value = ci.input.value = ''; await reload();
    }) }, t('common.create')))) : null;

  const pi = { runId: field(t('evals.runId', 'run id to promote'), { className: 'grow' }), name: field(t('evals.caseName', 'case name (optional)')) };
  const promoteCard = isAdmin() ? card(t('evals.promote', 'Promote a run → eval case'),
    h('p.small.muted', {}, t('evals.promoteHelp', 'Turn a real run into a labeled, reproducible case: its input plus the tools it fired and its output become the expected outcome.')),
    h('div.row', {}, ...Object.values(pi), h('button.primary', { onclick: safe(async () => {
      if (!pi.runId.value) return toast(t('evals.needRun', 'run id is required'), true);
      await api('/api/evals/promote', { body: { runId: pi.runId.value.trim(), suiteId: sel.suiteId, name: pi.name.value || undefined } });
      toast(t('evals.promoted', 'Run promoted to a case')); pi.runId.value = ''; await reload();
    }) }, t('evals.promoteBtn', 'Promote')))) : null;

  const trendCard = card(t('evals.trend', 'Scorecard trend'),
    detail.trend.length ? table(detail.trend, [
      [t('evals.label', 'Label'), (x) => h('span.small', {}, x.label || '—')],
      [t('evals.score', 'Score'), (x) => badge((x.score ?? 0) >= 0.5, pct(x.score), pct(x.score))],
      [t('evals.passRate', 'Pass'), (x) => pct(x.passRate)],
      [t('evals.costPerTask', '$/task'), (x) => Number(x.costPerTask || 0).toFixed(5)],
      [t('evals.interventionRate', 'Intervene'), (x) => pct(x.interventionRate)],
      [t('evals.similarity', 'Similarity'), (x) => pct(x.similarity)],
      [t('evals.casesCol', 'Cases'), (x) => x.cases],
      ['Time', (x) => when(x.createdAt)],
    ]) : h('p.muted', {}, t('evals.noScores', 'No scores yet. Run the suite.')));

  const tuneOut = h('div');
  const renderEvaluations = (res) => {
    const rows = res.evaluations || [];
    tuneOut.replaceChildren(card(t('evals.proposals', 'Tune proposals'),
      h('p.small', {}, `${t('evals.baseline', 'Baseline score')}: ${pct(res.baseline?.score)} · ${t('evals.applied', 'auto-applied')}: ${(res.applied || []).length}`),
      rows.length ? table(rows, [
        [t('evals.kind', 'Kind'), (x) => h('code.small', {}, x.proposal.kind)],
        [t('common.description'), (x) => h('span.small', {}, x.proposal.summary)],
        [t('evals.candidate', 'Candidate'), (x) => pct(x.candidateScore)],
        [t('evals.improvement', 'Δ'), (x) => h('span.small', {}, `${x.improvement >= 0 ? '+' : ''}${pct(x.improvement)}`)],
        [t('evals.accepted', 'Accepted'), (x) => x.rejectedReason ? h('span.badge.off', {}, x.rejectedReason) : badge(x.accepted, t('evals.keep', 'improves'), t('evals.reject', 'rejected'))],
        ['', (x) => isAdmin() && x.accepted ? h('button.primary', { onclick: safe(async () => (await api(`/api/evals/suites/${sel.suiteId}/apply-tune`, { body: x }), toast(t('evals.tuneApplied', 'Tune applied')), reload())) }, t('evals.apply', 'Apply')) : null],
      ]) : h('p.muted', {}, t('evals.noProposals', 'No proposals generated.'))));
  };
  const actionsCard = isAdmin() ? card(t('evals.actions', 'Run & tune'),
    h('div.row', {},
      h('button.primary', { onclick: safe(async () => { const s = await api(`/api/evals/suites/${sel.suiteId}/run`, { body: {} }); toast(`${t('evals.ran', 'Suite scored')}: ${pct(s.score)}`); await reload(); }) }, t('evals.runSuite', 'Run suite')),
      h('button', { onclick: safe(async () => { const res = await api(`/api/evals/suites/${sel.suiteId}/tune`, { body: {} }); renderEvaluations(res); toast(t('evals.tuned', 'Proposals evaluated')); }) }, t('evals.proposeTune', 'Propose tune')),
      h('button', { onclick: safe(async () => { state.evalSel = {}; await reload(); }) }, t('evals.back', 'Back to suites'))),
    tuneOut) : null;

  const tunes = await api(`/api/evals/tunes?suiteId=${sel.suiteId}`).catch(() => ({ tunes: [] }));
  const tunesCard = card(t('evals.tuneHistory', 'Accepted tunes (versioned, reversible)'),
    tunes.tunes.length ? table(tunes.tunes, [
      ['v', (x) => x.version],
      [t('evals.kind', 'Kind'), (x) => h('code.small', {}, x.kind)],
      [t('common.description'), (x) => h('span.small', {}, x.summary)],
      [t('evals.candidate', 'Score'), (x) => pct(x.candidateScore)],
      [t('common.status'), (x) => badge(!x.reverted, x.status, t('evals.reverted', 'reverted'))],
      ['Time', (x) => when(x.createdAt)],
      ['', (x) => isAdmin() && !x.reverted ? h('button', { onclick: safe(async () => (await api(`/api/evals/tunes/${x.id}/revert`, { body: {} }), toast(t('evals.tuneReverted', 'Tune reverted')), reload())) }, t('evals.revert', 'Revert')) : null],
    ]) : h('p.muted', {}, t('evals.noTunes', 'No tunes accepted yet.')));

  return [statusCard, suitesCard, casesCard, addCaseCard, promoteCard, trendCard, actionsCard, tunesCard];
});

/**
 * Sharable Agent Bundles ("Mercury packs"): export the current config (skills, workflows,
 * personality, policy, MCP presets) as a single versioned, signed artifact; inspect one without
 * installing; and install into this instance in one step. Install verifies the signature (tamper
 * detection), checks version/compatibility, is idempotent, and routes governed sections
 * (policy / MCP presets) through the approval path instead of applying them silently.
 */
export const renderBundles = (view) => {
  // Created once per visit: a reload (after a switch or an install) keeps the chosen file and the last result.
  const paste = h('textarea', { rows: 4, oninput: () => picker.clear(), placeholder: t('bundles.paste', 'choose a file above, or paste the bundle JSON here'), 'aria-label': t('bundles.paste', 'choose a file above, or paste the bundle JSON here') });
  const ioOut = h('div', { role: 'status' });
  const badBundle = (text) => { ioOut.replaceChildren(h('p.error', {}, text)); toast(text, true); return null; };
  const readBundle = () => {
    if (!paste.value.trim()) return badBundle(t('bundles.needBundle', 'choose a bundle file or paste its JSON first'));
    try { return JSON.parse(paste.value); } catch { return badBundle(t('bundles.badJson', 'bundle must be valid JSON')); }
  };
  const inspect = async () => {
    const b = readBundle();
    if (!b) return;
    const r = await api('/api/bundles/inspect', { body: b }).catch((err) => badBundle(err.message));
    if (!r) return;
    ioOut.replaceChildren(card(t('bundles.inspectResult', 'Inspect'),
      h('p.small', {}, `${r.manifest.name} v${r.manifest.version} · ${t('bundles.format', 'format')} ${r.manifest.formatVersion} · ${t('bundles.from', 'from Mercury')} ${r.manifest.mercuryVersion}`),
      h('p', {}, t('bundles.sigValid', 'Signature') + ': ', badge(r.signatureValid, t('bundles.valid', 'valid'), t('bundles.invalid', 'INVALID')), ' · ', t('bundles.compatible', 'Compatible') + ': ', badge(r.compatible, t('bundles.yes', 'yes'), t('bundles.no', 'no'))),
      h('p.small', {}, `${t('bundles.sections', 'sections')}: ${r.sections.join(', ')} · ${t('bundles.governed', 'governed')}: ${r.governed.join(', ') || '—'}`),
      r.issues.length ? h('p.small.muted', {}, t('bundles.issues', 'Issues') + ': ' + r.issues.join('; ')) : null,
      json({ digest: r.digest })));
  };
  const picker = filePicker({ onFile: safe(async (file) => {
    paste.value = '';
    try { paste.value = await file.text(); } catch { return badBundle(t('bundles.unreadable', 'the file could not be read; save it on this device and choose it again')); }
    await inspect();
  }) });

  return panel(view, t('bundles.title', 'Agent Bundles'), async (reload) => {
    const data = await api('/api/bundles').catch(() => null);
    if (!data) return card(null, h('p.muted', {}, t('bundles.unavailable', 'bundles subsystem unavailable')));
    const SECTIONS = ['skills', 'workflows', 'personality', 'policy', 'mcp'];

    // Editable bundle policy (admins): master switch + signature/auto-approve flags. Each persists via
    // POST /api/bundles/config (writes the config file AND mutates the live config) — §2z/§2aa pattern.
    const saveBundleCfg = (getBody) => safe(async () => { await api('/api/bundles/config', { body: getBody() }); toast(t('common.saved', 'Saved')); await reload(); });
    const cbRequireSig = h('input', { type: 'checkbox', checked: !!data.config.requireSignature });
    cbRequireSig.onchange = saveBundleCfg(() => ({ requireSignature: cbRequireSig.checked }));
    const cbAutoPolicy = h('input', { type: 'checkbox', checked: !!data.config.autoApprovePolicy });
    cbAutoPolicy.onchange = saveBundleCfg(() => ({ autoApprovePolicy: cbAutoPolicy.checked }));
    const cbAutoMcp = h('input', { type: 'checkbox', checked: !!data.config.autoApproveMcp });
    cbAutoMcp.onchange = saveBundleCfg(() => ({ autoApproveMcp: cbAutoMcp.checked }));
    const statusCard = card(t('bundles.status', 'Status'),
      h('p.small.muted', {}, t('bundles.intro', 'Package a Mercury configuration — skills, workflows, personality, policy and MCP presets — into one versioned, signed artifact you can share. Installing verifies the signature, checks version/compatibility, is idempotent (same digest = no-op), and routes governed sections (policy, MCP) through approval instead of applying them silently.')),
      h('p', {}, t('common.status') + ': ', badge(data.enabled, t('bundles.on', 'bundles ON'), t('bundles.off', 'off')),
        h('span.small', {}, ` · ${t('bundles.requireSig', 'require signature')} ${data.config.requireSignature ? 'on' : 'off'} · ${t('bundles.autoPolicy', 'auto-approve policy')} ${data.config.autoApprovePolicy ? 'on' : 'off'} · ${t('bundles.autoMcp', 'auto-approve MCP')} ${data.config.autoApproveMcp ? 'on' : 'off'}`)),
      isAdmin() ? h('div.row', { style: 'flex-wrap:wrap;align-items:center' },
        data.enabled
          ? h('button.danger', { onclick: saveBundleCfg(() => ({ enabled: false })) }, t('bundles.disable', 'Disable'))
          : h('button.primary', { onclick: saveBundleCfg(() => ({ enabled: true })) }, t('bundles.enable', 'Enable')),
        h('label.small', {}, cbRequireSig, ' ' + t('bundles.requireSig', 'require signature')),
        h('label.small', {}, cbAutoPolicy, ' ' + t('bundles.autoPolicy', 'auto-approve policy')),
        h('label.small', {}, cbAutoMcp, ' ' + t('bundles.autoMcp', 'auto-approve MCP'))) : null);

    // ---- export ----
    const ei = { name: field(t('bundles.name', 'pack name'), { className: 'grow' }), version: field(t('bundles.version', 'version e.g. 1.0.0')), description: field(t('common.description'), { className: 'grow' }), author: field(t('bundles.author', 'author (optional)')) };
    const secBoxes = SECTIONS.map((s) => { const cb = h('input', { type: 'checkbox', checked: true }); return { s, label: h('label.small', {}, cb, ' ' + s), cb }; });
    const exportOut = h('div');
    const exportCard = isAdmin() ? card(t('bundles.export', 'Export a bundle'),
      h('div.row', {}, ...Object.values(ei)),
      h('div.row', {}, ...secBoxes.map((b) => b.label)),
      h('div.row', {}, h('button.primary', { onclick: safe(async () => {
        if (!ei.name.value) return toast(t('bundles.needName', 'name is required'), true);
        const sections = secBoxes.filter((b) => b.cb.checked).map((b) => b.s);
        const bundle = await api('/api/bundles/export', { body: { name: ei.name.value, version: ei.version.value || undefined, sections, description: ei.description.value || undefined, author: ei.author.value || undefined } });
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = h('a', { href: url, download: `${bundle.manifest.name}-${bundle.manifest.version}.mercury.json` }, `${t('bundles.download', 'Download')} ${bundle.manifest.name}-${bundle.manifest.version}.mercury.json`);
        exportOut.replaceChildren(card(t('bundles.exported', 'Exported & signed'),
          h('p.small', {}, `${t('bundles.sig', 'signature')}: `, h('code.small', {}, bundle.signature.slice(0, 24) + '…')),
          h('p.small', {}, `${t('bundles.sections', 'sections')}: ${bundle.manifest.sections.join(', ')}`), a));
        a.click();
        toast(t('bundles.exportedToast', 'Bundle exported'));
      }) }, t('bundles.exportBtn', 'Export & download'))),
      exportOut) : null;

    // ---- inspect / install ----
    const installCard = card(t('bundles.install', 'Inspect / install a bundle'),
      h('p.small.muted', {}, t('bundles.installHelp', 'Inspect shows the manifest, whether the signature is valid and whether it is compatible — without changing anything. Install applies the ungoverned sections and queues policy/MCP for approval.')),
      picker.el,
      paste,
      h('div.row', {},
        h('button', { onclick: safe(inspect) }, t('bundles.inspectBtn', 'Inspect')),
        isAdmin() ? h('button.primary', { onclick: safe(async () => { const b = readBundle(); if (!b) return; const r = await api('/api/bundles/install', { body: { bundle: b, source: 'web-ui' } });
          ioOut.replaceChildren(card(t('bundles.installResult', 'Install'),
            h('p', {}, t('common.status') + ': ', badge(r.status !== 'rejected', r.status, r.status), r.alreadyInstalled ? ' · ' + t('bundles.idempotent', 'already installed (no-op)') : ''),
            h('p.small', {}, `${t('bundles.applied', 'applied')}: ${r.applied.join(', ') || '—'} · ${t('bundles.pending', 'pending approval')}: ${r.pending.join(', ') || '—'}`),
            r.issues.length ? h('p.small.muted', {}, t('bundles.issues', 'Issues') + ': ' + r.issues.join('; ')) : null));
          toast(`${t('bundles.installResult', 'Install')}: ${r.status}${r.pending.length ? ` · ${t('bundles.pending', 'pending approval')}: ${r.pending.join(', ')}` : ''}`, r.status === 'rejected'); await reload(); }) }, t('bundles.installBtn', 'Install')) : null),
      ioOut);

    const installedCard = card(t('bundles.installed', 'Installed bundles'),
      data.installed.length ? table(data.installed, [
        [t('bundles.name', 'Name'), (x) => h('code', {}, x.name)],
        [t('bundles.version', 'Ver'), (x) => x.version],
        [t('bundles.digest', 'Digest'), (x) => h('code.small', {}, (x.digest || '').slice(0, 12))],
        [t('common.status'), (x) => badge(x.status !== 'rejected', x.status, x.status)],
        [t('bundles.applied', 'Applied'), (x) => h('span.small', {}, (x.applied || []).join(', ') || '—')],
        [t('bundles.pending', 'Pending'), (x) => h('span.small', {}, (x.pending || []).join(', ') || '—')],
        ['Time', (x) => when(x.updatedAt || x.createdAt)],
        ['', (x) => isAdmin() && (x.pending || []).length ? h('button.primary', { onclick: safe(async () => {
          await api(`/api/bundles/${x.id}/approve`, { body: {} });
          toast([t('bundles.approved', 'Approved and applied') + `: ${x.pending.join(', ')}`, x.pending.includes('mcp') ? t('bundles.approvedMcp', 'The MCP servers are connecting; their state is shown under Tools & MCP.') : ''].filter(Boolean).join('. '));
          await reload();
        }) }, t('bundles.approve', 'Approve')) : null],
      ]) : h('p.muted', {}, t('bundles.noneInstalled', 'No bundles installed yet.')));

    return [statusCard, exportCard, installCard, installedCard];
  });
};

export const renderTeams = (view) => panel(view, t('teams.title', 'Teams'), async (reload) => {
  const data = await api('/api/teams').catch(() => null);
  if (!data) return card(null, h('p.muted', {}, t('teams.unavailable', 'teams subsystem unavailable')));
  const teams = data.teams || [];
  const runs = (await api('/api/teams/runs').catch(() => ({ runs: [] }))).runs || [];

  const statusCard = card(t('teams.status', 'Status'),
    h('p.small.muted', {}, t('teams.intro', 'Compose role-specialised agents into governed, budget-aware runs with a coordinator, pipeline or debate strategy.')));

  // ---- create ----
  const ci = {
    name: field(t('teams.name', 'team name'), { className: 'grow' }),
    strategy: h('select', {}, ...['coordinator', 'pipeline', 'debate'].map((s) => h('option', { value: s }, s))),
    members: field(t('teams.members', 'members: role1:goal1; role2:goal2'), { className: 'grow' }),
  };
  const createCard = isAdmin() ? card(t('teams.create', 'Create team'),
    h('div.row', {}, ci.name, ci.strategy),
    h('div.row', {}, ci.members),
    h('div.row', {}, h('button.primary', { onclick: safe(async () => {
      if (!ci.name.value) return toast(t('teams.needName', 'name is required'), true);
      const members = ci.members.value.split(';').map((s) => s.trim()).filter(Boolean).map((spec) => {
        const [role, task] = spec.split(':');
        return { name: (role || 'member').trim(), role: (role || 'member').trim(), task: (task || '').trim() || undefined };
      });
      await api('/api/teams', { body: { name: ci.name.value, strategy: ci.strategy.value, members } });
      toast(t('teams.created', 'Team created'));
      await reload();
    }) }, t('teams.createBtn', 'Create')))) : null;

  // ---- run ----
  const runOut = h('div');
  const ri = { team: field(t('teams.name', 'team name or id')), task: field(t('teams.task', 'task'), { className: 'grow' }), budget: field(t('teams.budget', 'budget (optional)')) };
  const runCard = card(t('teams.run', 'Run a team'),
    h('div.row', {}, ri.team, ri.budget),
    h('div.row', {}, ri.task),
    h('div.row', {}, h('button.primary', { onclick: safe(async () => {
      if (!ri.team.value || !ri.task.value) return toast(t('teams.needRun', 'team and task are required'), true);
      const rec = await api(`/api/teams/${encodeURIComponent(ri.team.value)}/run`, { body: { task: ri.task.value, budget: ri.budget.value ? Number(ri.budget.value) : undefined, approve: true } });
      runOut.replaceChildren(card(t('teams.result', 'Run result'),
        h('p', {}, t('common.status') + ': ', badge(rec.status === 'completed', rec.status, rec.status), ` · cost=${rec.cost}`),
        json(rec.trace),
        h('pre.small', {}, rec.output)));
      await reload();
    }) }, t('teams.runBtn', 'Run'))),
    runOut);

  const teamsCard = card(t('teams.title', 'Teams'),
    teams.length ? table(teams, [
      [t('teams.name', 'Name'), (x) => h('code', {}, x.name)],
      [t('teams.strategy', 'Strategy'), (x) => x.strategy],
      [t('teams.members', 'Members'), (x) => (x.members || []).length],
      ['', (x) => isAdmin() ? h('button', { onclick: safe(async () => (await api(`/api/teams/${encodeURIComponent(x.id)}`, { method: 'DELETE' }), toast(t('teams.deleted', 'Deleted')), reload())) }, t('teams.delete', 'Delete')) : null],
    ]) : h('p.muted', {}, t('teams.none', 'No teams defined yet.')));

  const runsCard = card(t('teams.runs', 'Recent runs'),
    runs.length ? table(runs, [
      [t('teams.name', 'Team'), (x) => x.teamName],
      [t('common.status'), (x) => badge(x.status === 'completed', x.status, x.status)],
      [t('teams.budget', 'Cost'), (x) => x.cost],
      ['Time', (x) => when(x.startedAt)],
    ]) : h('p.muted', {}, t('teams.noRuns', 'No runs yet.')));

  return [statusCard, createCard, runCard, teamsCard, runsCard];
});
