/**
 * The Telegram card in Integrations (v5.21.0): enter the bot token, check it, switch the bot on and link
 * your own Telegram account, all without a terminal or a restart. Admin only. The token goes to the
 * server and never comes back; the page only learns where a token is stored.
 */
import { api, h, safe, t, toast } from './core.js';
import { confirmDialog } from './modal.js';
import { card } from './panels-common.js';
import { fill, latencyText, testClass } from './llm-tools.js';

/** Why a check failed or the bot is not connected, and what to do about it. */
export const telegramIssue = (code) => ({
  format: t('telegram.issueFormat'),
  unauthorized: t('telegram.issueUnauthorized'),
  webhook: t('telegram.issueWebhook'),
  conflict: t('telegram.issueConflict'),
  network: t('telegram.issueNetwork'),
  api: t('telegram.issueApi'),
})[code] || t('telegram.issueApi');

/** One sentence for the result of a check: the bot found, how fast, and what needs attention. */
export const telegramSummary = (r) => {
  const issues = (r.issues || []).map((i) => telegramIssue(i.code)).join(' ');
  const bot = r.bot ? fill(t('telegram.found'), { bot: r.bot.username ? `@${r.bot.username}` : r.bot.name || r.bot.id }) : '';
  if (r.status === 'ok') return `${bot} · ${latencyText(r.latencyMs || 0)}`;
  return [r.status === 'warning' ? bot : t('telegram.notWorking'), issues].filter(Boolean).join(r.status === 'warning' ? '. ' : ' ');
};

/** What the card says at the top: [badge colour, short label, explanation]. Red is only for a real problem. */
export const telegramState = (s) => {
  if (!s.configured) return ['', t('telegram.stateNone'), s.token === 'env' ? t('telegram.tokenFromEnv') : ''];
  if (!s.enabled) return ['', t('telegram.stateOff'), ''];
  if (s.status?.connected) return ['.on', t('telegram.stateOn'), ''];
  return ['.off', t('telegram.stateOffline'), s.status?.code ? telegramIssue(s.status.code) : s.status?.error || t('telegram.stateWaiting')];
};

const botLink = (account) => (account ? h('a', { href: `https://t.me/${account.replace(/^@/, '')}`, target: '_blank', rel: 'noopener noreferrer' }, account) : null);

const REFRESH_MS = 4000;

export function telegramCard(first, reload) {
  let s = first;
  const head = h('div', { 'aria-live': 'polite' });
  const result = h('div.small.llm-test-result', { role: 'status' });
  const token = h('input.grow', { type: 'password', autocomplete: 'new-password', spellcheck: false, id: 'telegram-token', placeholder: s.token === 'none' ? '123456789:AA...' : t('telegram.tokenKeep') });

  const showResult = (r) => {
    test.className = `llm-test ${testClass(r?.status)}`;
    test.textContent = t('llm.test');
    test.disabled = false;
    if (!r) { result.replaceChildren(); return; }
    const detail = (r.issues || []).map((i) => i.detail).filter(Boolean).join('\n');
    result.replaceChildren(h('div', {}, telegramSummary(r)),
      ...(detail ? [h('details', {}, h('summary', {}, t('llm.testDetails')), h('div.llm-test-detail', {}, detail))] : []));
  };
  const body = (extra = {}) => ({ ...(token.value.trim() ? { token: token.value.trim() } : {}), ...extra });
  const missing = () => {
    if (token.value.trim() || s.token !== 'none') return false;
    toast(t('telegram.tokenMissing'), true);
    token.focus();
    return true;
  };

  const test = h('button.llm-test.test-none', { type: 'button', onclick: async () => {
    if (missing()) return;
    test.disabled = true;
    test.className = 'llm-test test-busy';
    test.textContent = t('llm.testing');
    result.replaceChildren();
    try {
      showResult(await api('/api/gateway/telegram/test', { body: body() }));
    } catch (e) {
      showResult({ status: 'error', issues: [{ code: 'api', detail: e.message || String(e) }] });
    }
  } }, t('llm.test'));

  const save = async (extra) => {
    if (missing()) return;
    saveBtn.disabled = true;
    try {
      const r = await api('/api/gateway/telegram', { body: body(extra) });
      if (r.needs === 'removeWebhook') {
        const yes = await confirmDialog(t('telegram.webhookAsk'), { title: t('telegram.webhookTitle'), okLabel: t('telegram.webhookOk') });
        if (yes) return void (await save({ removeWebhook: true }));
        return showResult(r.test);
      }
      if (!r.ok) return showResult(r.test);
      toast(r.started ? t('telegram.savedOn') : `${t('telegram.savedNotStarted')} ${r.error || ''}`.trim(), { variant: r.started ? 'success' : 'error' });
      await reload();
    } finally {
      saveBtn.disabled = false;
    }
  };
  const saveBtn = h('button.primary', { type: 'submit' }, t(s.configured && s.enabled ? 'telegram.saveNew' : 'telegram.saveOn'));

  const form = h('form', { onsubmit: (e) => { e.preventDefault(); safe(save)(); } },
    h('label', { htmlFor: 'telegram-token' }, t('telegram.token')),
    h('div.row', {}, token, saveBtn),
    h('p.small.muted', {}, t('telegram.tokenNote')));

  const steps = h('ol.setup-steps', {},
    h('li', {}, t('telegram.step1'), ' ', botLink('@BotFather')),
    h('li', {}, t('telegram.step2')),
    h('li', {}, t('telegram.step3')));

  const act = (fn) => safe(async () => { await fn(); await reload(); });
  const answer = (p, reject) => safe(async () => {
    await api(`/api/gateway/pair/${encodeURIComponent(p.code)}`, { body: reject ? { reject: true } : {} });
    if (!reject) toast(t('telegram.linkedNow'));
    await reload();
  });

  /** Linking the user's own Telegram account: the code appears here as soon as the bot got a message. */
  const linking = () => {
    if (!s.enabled || !s.status?.connected) return null;
    const names = s.linked.map((i) => i.displayName ?? i.display_name ?? i.externalId ?? i.external_id).join(', ');
    return h('div', {},
      s.linked.length ? h('p', {}, fill(t('telegram.linkedAs'), { name: names })) : h('p.hint', {}, t('telegram.linkHow'), ' ', botLink(s.status.account)),
      ...s.pending.map((p) => h('div.row.telegram-pending', {},
        h('span.grow', {}, fill(t('telegram.pending'), { name: p.displayName || p.externalId }), ' ', h('code', {}, p.code)),
        h('button.primary', { type: 'button', onclick: answer(p, false) }, t('telegram.linkMe')),
        h('button', { type: 'button', onclick: answer(p, true) }, t('telegram.reject')))));
  };

  let shown = '';
  const draw = () => {
    const now = JSON.stringify([s.configured, s.enabled, s.token, s.status?.connected, s.status?.error, s.status?.code, s.status?.account, s.pending, s.linked]);
    if (now === shown) return;
    shown = now;
    const [colour, label, why] = telegramState(s);
    head.replaceChildren(...[
      h('p', {}, h(`span.badge${colour}`, {}, label), ' ', s.enabled && s.status?.connected ? botLink(s.status.account) : null),
      why ? h('p.small', {}, why) : null,
      why && s.status?.error && why !== s.status.error ? h('details.small', {}, h('summary', {}, t('llm.testDetails')), h('div.llm-test-detail', {}, s.status.error)) : null,
      linking(),
    ].filter(Boolean));
  };
  draw();

  const buttons = s.configured ? h('div.row.telegram-buttons', {},
    s.enabled
      ? h('button', { type: 'button', onclick: act(() => api(`/api/gateway/adapters/${encodeURIComponent(s.name)}/disable`, { body: {} })) }, t('telegram.switchOff'))
      : s.token === 'none' ? null : h('button', { type: 'button', onclick: safe(() => save()) }, t('telegram.switchOn')),
    h('button.danger', { type: 'button', onclick: safe(async () => {
      if (!(await confirmDialog(t('telegram.removeAsk'), { title: t('telegram.title'), okLabel: t('telegram.remove'), danger: true }))) return;
      await api('/api/gateway/telegram', { method: 'DELETE' });
      await reload();
    }) }, t('telegram.remove'))) : null;

  const also = s.alsoStarts?.length ? h('p.small', {}, fill(t('telegram.alsoStarts'), { names: s.alsoStarts.join(', ') })) : null;
  const setup = s.configured && s.token !== 'none'
    ? h('details', {}, h('summary', {}, t('telegram.change')), steps, form)
    : h('div', {}, steps, form);
  const box = card(t('telegram.title'), h('p.small.muted', {}, t('telegram.intro')), head, setup, also,
    h('div.llm-test-cell.telegram-test', {}, test, result), buttons);

  // A pairing code or a connection problem shows up without reloading the page; what is typed stays.
  const follow = () => setTimeout(async () => {
    if (!box.isConnected) return;
    if (!document.hidden) {
      const next = await api('/api/gateway/telegram').catch(() => null);
      if (!box.isConnected) return;
      if (next) { s = next; draw(); }
    }
    follow();
  }, REFRESH_MS);
  if (s.configured && s.enabled) follow();
  return box;
}
