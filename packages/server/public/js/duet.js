/**
 * Duet — the companion side panel (v5.0.0). A second agent working in parallel with the user:
 * the proactive daemon surfaces its suggestions/digests here, alongside the main conversation.
 * Each suggestion can be accepted (kept, marked handled), dismissed (hidden), or sent into the
 * main chat composer. DOM-light and self-contained so chat.js just mounts `{ el, refresh }`.
 *
 * Styling lives in styles.css (.duet-aside/.duet-card/...) and uses the Mercury brand palette.
 */
import { api, h, safe, t, toast, when } from './core.js';

const COLLAPSE_KEY = 'mercury.duet.collapsed';
export const isDuetCollapsed = () => localStorage.getItem(COLLAPSE_KEY) === '1';
export const setDuetCollapsed = (v) => localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0');

/** Short, content-free provenance line from the redacted profile summary (never shows raw text). */
function profileLine(summary) {
  if (!summary) return null;
  const parts = [];
  if (typeof summary.preferences === 'number') parts.push(`${summary.preferences} ${t('duet.prefs', 'prefs')}`);
  if (typeof summary.learned === 'number') parts.push(`${summary.learned} ${t('duet.learned', 'learned')}`);
  if (!parts.length) return null;
  return h('div.duet-profile.small.muted', { title: t('duet.profileHint', 'Suggestions are tailored from your profile.') },
    `🧠 ${t('duet.profile', 'Profile')}: ${parts.join(' · ')}`);
}

function suggestionCard(ev, { onSendToChat, reload }) {
  const accept = h('button.ghost.duet-act', { title: t('duet.accept', 'Keep') }, '✓');
  const dismiss = h('button.ghost.duet-act', { title: t('duet.dismiss', 'Dismiss') }, '×');
  const toChat = h('button.ghost.duet-act.duet-send', { title: t('duet.send', 'Send to chat') }, '➦');
  accept.onclick = safe(async () => { await api(`/api/duet/${ev.id}/accept`, { body: {} }); toast(t('duet.accepted', 'Kept')); reload(); });
  dismiss.onclick = safe(async () => { await api(`/api/duet/${ev.id}/dismiss`, { body: {} }); reload(); });
  toChat.onclick = safe(async () => {
    const r = await api(`/api/duet/${ev.id}/send`, { body: {} });
    onSendToChat?.(r.text || r.body || ev.body || ev.title || '');
    toast(t('duet.sent', 'Added to composer'));
    reload();
  });
  return h('div.duet-card', {},
    h('div.duet-card-head', {},
      h('span.duet-kind.small', {}, ev.kind || ev.source || 'companion'),
      ev.createdAt ? h('span.small.muted', {}, when(ev.createdAt)) : null),
    ev.title ? h('div.duet-card-title', {}, ev.title) : null,
    ev.body ? h('div.duet-card-body.small', {}, ev.body) : null,
    h('div.duet-card-actions', {}, toChat, accept, dismiss));
}

/**
 * Build the Duet aside element.
 * @param {{ onSendToChat?: (text:string)=>void }} opts
 * @returns {{ el: HTMLElement, refresh: () => Promise<void> }}
 */
export function buildDuetAside({ onSendToChat } = {}) {
  const list = h('div.duet-list');
  const statusLine = h('div.duet-status.small.muted');
  const body = h('div.duet-body', {}, statusLine, list);

  const reload = safe(async () => {
    let data;
    try {
      data = await api('/api/duet');
    } catch {
      statusLine.textContent = t('duet.unavailable', 'Companion unavailable');
      list.replaceChildren();
      return;
    }
    const prof = profileLine(data.profileSummary);
    const items = Array.isArray(data.suggestions) ? data.suggestions : [];
    statusLine.replaceChildren(
      h('span', {}, data.enabled ? `🟢 ${t('duet.active', 'Chief of staff on duty')}` : `⚪ ${t('duet.idle', 'Chief of staff off')}`),
    );
    const children = [];
    if (prof) children.push(prof);
    if (!items.length) {
      children.push(h('div.duet-empty.small.muted', {},
        data.enabled ? t('duet.none', 'All clear - nothing needs your attention right now.') : t('duet.offHint', 'Turn on the companion in Proactive and I will work ahead of you.')));
    } else {
      children.push(...items.map((ev) => suggestionCard(ev, { onSendToChat, reload })));
    }
    list.replaceChildren(...children);
  });

  const refreshBtn = h('button.ghost.duet-head-btn', { title: t('common.refresh') }, '⟳');
  refreshBtn.onclick = reload;
  const el = h('aside.duet-aside', {},
    h('div.duet-head', {},
      h('span.duet-title', { title: t('duet.tagline', 'Your proactive chief of staff') }, `✦ ${t('duet.title', 'Duet')}`),
      h('span.duet-tagline.small.muted', {}, t('duet.tagline', 'Your proactive chief of staff')),
      h('span.grow'),
      refreshBtn),
    body);
  return { el, refresh: reload };
}
