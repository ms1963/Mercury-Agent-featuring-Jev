/**
 * LLM panel tools (v5.20.0): the "Test connection" button of a model and the readable router preview.
 * Shared by the LLM panel and the Models panel. The mapping functions at the top are free of DOM access,
 * so they are unit-tested directly.
 */
import { api, h, safe, t } from './core.js';

/** Fill `{name}` placeholders of a translated string. */
export const fill = (s, vars) => Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), s);

// ---- connection test --------------------------------------------------------------------------

/** Button class for a test status: grey (none), green (ok), yellow (warning), red (error). */
export const testClass = (status) => ({ ok: 'test-ok', warning: 'test-warn', error: 'test-fail' })[status] || 'test-none';

/** What went wrong (or was odd) in the user's language; `detail` is the provider's own message. */
export const issueText = (issue) => {
  const known = {
    missing_key: t('llm.testMissingKey', 'No API key is configured for this provider.'),
    bad_key: t('llm.testBadKey', 'The provider rejected the API key.'),
    no_credit: t('llm.testNoCredit', 'The provider account has no credit left.'),
    forbidden: t('llm.testForbidden', 'The API key may not use this model.'),
    not_found: t('llm.testNotFound', 'The provider does not know this model. Check the model name.'),
    rejected: t('llm.testRejected', 'The provider rejected the request.'),
    rate_limited: t('llm.testRateLimited', 'The provider is limiting requests. Try again in a moment.'),
    server_error: t('llm.testServerError', 'The provider reported an internal error.'),
    timeout: t('llm.testTimeout', 'No answer within the time limit.'),
    unreachable: t('llm.testUnreachable', 'The server cannot be reached. Check the base URL and that the server is running.'),
    not_an_api: t('llm.testNotAnApi', 'The address answered, but not like an LLM API. Check the base URL.'),
    unknown_provider: t('llm.testUnknownProvider', 'No provider with this id is configured.'),
    failed: t('llm.testFailed', 'The test failed.'),
    retried: t('llm.testRetried', 'It only answered on the second try.'),
    empty_reply: t('llm.testEmptyReply', 'It answered, but with an empty text.'),
    slow: t('llm.testSlow', 'It answered, but slowly.'),
    tools_rejected: t('llm.testToolsRejected', 'It answers, but rejects tool calls. Edit the model and switch off "Can use tools".'),
    provider_disabled: t('llm.testProviderDisabled', 'It works, but its provider is disabled.'),
    model_disabled: t('llm.testModelDisabled', 'It works, but the model is disabled.'),
  };
  return known[issue.code] || known.failed;
};

/** Latency as "840 ms" or "2.1 s". */
export const latencyText = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

/** The sentence shown beside the button after a test. */
export const testSummary = (r) => {
  const issues = (r.issues || []).map(issueText).join(' ');
  if (r.status === 'ok') return `${t('llm.testOk', 'Connected')} · ${latencyText(r.latencyMs)}`;
  if (r.status === 'warning') return `${t('llm.testWarn', 'Connected, with problems')} · ${latencyText(r.latencyMs)}. ${issues}`;
  return `${t('llm.testError', 'Not available')}. ${issues}`;
};

/** Last result per model id. It outlives a refresh of the panel and is dropped when the model changes. */
const results = new Map();
/** Forget the results of one model, or of every model of a provider ("acme/"). */
export const forgetTests = (idOrPrefix) => {
  for (const id of [...results.keys()]) if (id === idOrPrefix || (idOrPrefix.endsWith('/') && id.startsWith(idOrPrefix))) results.delete(id);
};

/**
 * The test button of one model: grey until pressed, then green, yellow or red. It can be pressed as
 * often as wanted; it is only blocked while its own test runs. The result is also given as text, so it
 * does not depend on seeing colours.
 */
export function testButton(id) {
  const out = h('div.small.llm-test-result', { role: 'status' });
  const label = t('llm.test', 'Test connection');
  const btn = h('button.llm-test.test-none', {}, label);
  btn.setAttribute('aria-label', `${label}: ${id}`);
  const show = (r) => {
    btn.className = `llm-test ${testClass(r?.status)}`;
    btn.textContent = label;
    btn.disabled = false;
    if (!r) { out.replaceChildren(); return; }
    const details = (r.issues || []).map((i) => i.detail).filter(Boolean).join('\n');
    const at = r.testedAt ? new Date(r.testedAt).toLocaleTimeString() : '';
    btn.title = at ? `${t('llm.testedAt', 'Last test')}: ${at}` : '';
    out.replaceChildren(
      h('div', {}, testSummary(r)),
      ...(details ? [h('details', {}, h('summary', {}, t('llm.testDetails', 'Details')), h('div.llm-test-detail', {}, details))] : []));
  };
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.className = 'llm-test test-busy';
    btn.textContent = t('llm.testing', 'Testing …');
    out.replaceChildren();
    let r;
    try {
      r = await api('/api/llm/test', { body: { model: id } });
    } catch (e) {
      r = { status: 'error', issues: [{ code: 'failed', detail: e.message || String(e) }], latencyMs: 0, testedAt: new Date().toISOString() };
    }
    results.set(id, r);
    show(r);
  });
  show(results.get(id));
  return h('div.llm-test-cell', {}, btn, out);
}

// ---- router ("auto") ----------------------------------------------------------------------------

/** Why the router chose the model, in one sentence. */
export const routeReason = (r) => {
  const need = Number(r.qualityNeed ?? 0).toFixed(2);
  const text = {
    default: t('llm.whyDefault', 'It is the configured default model.'),
    rule: t('llm.whyRule', 'A routing rule (router.rules) matches this task.'),
    criteria: t('llm.whyCriteria', 'An entry of the routing table (llm.routing) matches this task.'),
    fallback: t('llm.whyFallback', 'No model fits, so the first one of the fallback chain is used.'),
    'cheapest-sufficient': t('llm.whyCheapest', 'It is the cheapest model that is good enough for this task (needed quality {need}).'),
    'best-available': t('llm.whyBest', 'No model reaches the needed quality {need}, so the best one is used.'),
    score: t('llm.whyScore', 'It has the best overall score for this task.'),
    decision: t('llm.whyDecision', 'The decision layer (Jev) chose it among similar models.'),
    learned: t('llm.whyLearned', 'It did best in your earlier runs of this kind.'),
  }[r.step];
  const learned = r.adjustedByLearning && r.step !== 'learned' ? ` ${t('llm.whyLearned', 'It did best in your earlier runs of this kind.')}` : '';
  return fill(text || r.reason || '', { need }) + learned;
};

/** Quality and price as the router sees them; "≈" marks an estimate. */
export const qualityText = (c) => `${c.qualityEstimated ? '≈ ' : ''}${Number(c.quality).toFixed(2)}`;
export const priceText = (c) => (c.local && !c.price ? t('llm.priceLocal', 'local, free')
  : !c.priceKnown ? t('llm.priceUnknown', 'unknown')
    : c.price === 0 ? t('llm.priceFree', 'free') : `$${Number(c.price).toFixed(2)}`);

const candidateState = (c, chosen) => (c.model === chosen ? h('span.badge.on', {}, t('llm.routeChosen', 'chosen'))
  : c.eligible ? h('span.badge', {}, t('llm.routeAvailable', 'available'))
    : h('span.badge.off', {}, {
        disabled: t('common.disabled', 'disabled'),
        'no-key': t('llm.routeNoKey', 'no API key'),
        'no-provider': t('llm.routeNoProvider', 'provider off'),
      }[c.why] || t('llm.routeNotAllowed', 'not allowed')));

/** The result of POST /api/models/route as a readable block. */
export function routeResult(r) {
  const order = (c) => (c.model === r.model ? 0 : c.eligible ? 1 : 2);
  const rows = [...(r.candidates || [])].sort((a, b) => order(a) - order(b) || b.quality - a.quality);
  const name = rows.find((c) => c.model === r.model)?.displayName;
  const shown = rows.slice(0, 12);
  return h('div.route-result', {},
    h('p', {}, `${t('llm.routePicks', 'auto picks')} `, h('strong', {}, name && name !== r.model ? `${name} ` : ''), h('code', {}, r.model)),
    h('p.small', {}, routeReason(r)),
    r.fallbacks?.length ? h('p.small.muted', {}, `${t('llm.routeFallbacks', 'If it fails')}: ${r.fallbacks.slice(0, 5).join(' → ')}`) : null,
    h('div.table-wrap', {}, h('table.route-table', {},
      h('thead', {}, h('tr', {}, ...[t('llm.model', 'Model'), t('llm.quality', 'Quality'), t('llm.price', 'Price per 1M tokens'), t('common.status', 'Status')].map((c) => h('th', {}, c)))),
      h('tbody', {}, ...shown.map((c) => h('tr', {},
        h('td', {}, h('code', {}, c.model)), h('td', {}, qualityText(c)), h('td', {}, priceText(c)), h('td', {}, candidateState(c, r.model))))))),
    rows.length > shown.length ? h('p.small.muted', {}, fill(t('llm.routeMore', '{n} more models are not shown.'), { n: rows.length - shown.length })) : null,
    h('p.small.muted', {}, t('llm.routeLegend', '≈ means estimated from the model name. Edit a model to enter its real quality and prices.')));
}

/** Input + button + result: which model `auto` would take for a request. No chat model is called. */
export function routePreview() {
  const task = h('input.grow', { placeholder: t('llm.routeTask', 'Type a request, for example: summarise this article') });
  task.setAttribute('aria-label', t('llm.routeTask', 'Type a request, for example: summarise this article'));
  const out = h('div');
  const run = safe(async () => {
    if (!task.value.trim()) { task.focus(); return; }
    out.replaceChildren(routeResult(await api('/api/models/route', { body: { task: task.value } })));
  });
  task.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  return h('div', {}, h('div.row', {}, task, h('button', { onclick: run }, t('llm.routeRun', 'Show the choice'))), out);
}
