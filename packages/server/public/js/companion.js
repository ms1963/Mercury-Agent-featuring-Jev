/**
 * Companion — the companion side panel (v5.0.0, renamed from "Duet" in v5.3.0). A second agent
 * working in parallel with the user: the proactive daemon surfaces its suggestions/digests here,
 * alongside the main conversation. Each suggestion can be accepted (kept, marked handled), dismissed
 * (hidden), or sent into the main chat composer. DOM-light and self-contained so chat.js just mounts
 * `{ el, refresh }`.
 *
 * Talks to /api/companion/* (the v5.3.0 routes; the legacy /api/duet/* aliases still work).
 * Styling lives in styles.css (.companion-aside/.companion-card/...) and uses the Mercury brand palette.
 */
import { api, h, ico, safe, t, toast, when } from './core.js';
import { linkBareUrls, markdown } from './markdown.js';

const COLLAPSE_KEY = 'mercury.companion.collapsed';
export const isCompanionCollapsed = () => localStorage.getItem(COLLAPSE_KEY) === '1';
export const setCompanionCollapsed = (v) => localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0');

/** Short, content-free provenance line from the redacted profile summary (never shows raw text). */
function profileLine(summary) {
  if (!summary) return null;
  const parts = [];
  if (summary.preferences > 0) parts.push(`${summary.preferences} ${t('companion.prefs', 'preferences')}`);
  if (summary.learned > 0) parts.push(`${summary.learned} ${t('companion.learned', 'things learned')}`);
  if (!parts.length) return null;
  return h('span.companion-profile', { title: t('companion.profileHint', 'Suggestions are tailored from your profile.') }, parts.join(' · '));
}

/** Reader-friendly name for an event kind such as `news.interest`. */
function kindLabel(kind) {
  const group = String(kind || '').split('.')[0];
  const names = {
    briefing: t('companion.kind.briefing', 'Briefing'),
    news: t('companion.kind.news', 'News'),
    team: t('companion.kind.team', 'Team'),
    calendar: t('companion.kind.calendar', 'Calendar'),
    movie: t('companion.kind.movie', 'Movies'),
    product: t('companion.kind.product', 'Products'),
    stock: t('companion.kind.stock', 'Stocks'),
    trip: t('companion.kind.trip', 'Trips'),
    email: t('companion.kind.email', 'Mail'),
  };
  return names[group] || (group ? group.charAt(0).toUpperCase() + group.slice(1) : t('companion.title', 'Companion'));
}

/** "3:45 PM" today, "Yesterday, 3:45 PM", else the day; the full time is in the tooltip. */
export function shortWhen(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  if (ago === 0) return time;
  if (ago === 1) return `${t('companion.yesterday', 'Yesterday')}, ${time}`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** Give the numbered entries of a briefing a number badge instead of a plain "1." */
function markPriorities(content) {
  for (const p of content.querySelectorAll('p')) {
    const first = p.firstChild;
    const m = first?.nodeType === Node.TEXT_NODE && /^\s*(\d+)\.\s*$/.exec(first.data);
    if (!m) continue;
    first.replaceWith(h('span.companion-num', {}, m[1]));
    p.classList.add('companion-prio');
  }
}

/** Card text as formatted, escaped HTML; long texts start folded with a button to open them. */
function cardBody(text, foldLong) {
  const content = h('div.companion-card-body.small');
  content.innerHTML = markdown(linkBareUrls(text)); // markdown() escapes every piece of source text
  if (!foldLong) markPriorities(content);
  if (!foldLong || text.length < 700) return [content];
  content.classList.add('folded');
  const more = h('button.ghost.companion-more', { 'aria-expanded': 'false' }, t('companion.more', 'Show all'));
  more.onclick = () => {
    const folded = content.classList.toggle('folded');
    more.setAttribute('aria-expanded', String(!folded));
    more.textContent = folded ? t('companion.more', 'Show all') : t('companion.less', 'Show less');
  };
  return [content, more];
}

function suggestionCard(ev, { onSendToChat, reload }) {
  const accept = h('button.ghost.companion-act', { title: t('companion.acceptHint', 'Keep this card') }, t('companion.accept', 'Keep'));
  const dismiss = h('button.ghost.companion-act', { title: t('companion.dismissHint', 'Remove this card') }, t('companion.dismiss', 'Dismiss'));
  const toChat = h('button.ghost.companion-act.companion-send', { title: t('companion.sendHint', 'Put this text into the message box') }, t('companion.send', 'Send to chat'));
  accept.onclick = safe(async () => { await api(`/api/companion/${ev.id}/accept`, { body: {} }); toast(t('companion.accepted', 'Kept')); reload(); });
  dismiss.onclick = safe(async () => { await api(`/api/companion/${ev.id}/dismiss`, { body: {} }); reload(); });
  toChat.onclick = safe(async () => {
    const r = await api(`/api/companion/${ev.id}/send`, { body: {} });
    onSendToChat?.(r.text || r.body || ev.body || ev.title || '');
    toast(t('companion.sent', 'Added to composer'));
    reload();
  });
  const cls = ev.noResult ? '.no-result' : String(ev.kind || '').startsWith('briefing') ? '.briefing' : '';
  return h(`div.companion-card${cls}`, { 'data-kind': String(ev.kind || '').split('.')[0] },
    h('div.companion-card-head', {},
      h('span.companion-kind.small', {}, ev.noResult ? t('companion.noResult', 'No result') : kindLabel(ev.kind || ev.source)),
      ev.createdAt ? h('span.companion-when.small.muted', { title: when(ev.createdAt) }, shortWhen(ev.createdAt)) : null),
    ev.title ? h('div.companion-card-title', {}, ev.title) : null,
    ...(ev.body ? cardBody(ev.body, cls !== '.briefing') : []),
    h('div.companion-card-actions', {}, toChat, accept, dismiss));
}

/** Look-ups that brought nothing, folded into one line so they do not push the updates down. */
function quietGroup(events, handlers) {
  const n = events.length;
  const label = n === 1 ? t('companion.quietOne', 'look-up without a result') : t('companion.quietMany', 'look-ups without a result');
  return h('details.companion-quiet', {}, h('summary', {}, `${n} ${label}`),
    h('div.companion-list', {}, events.map((ev) => suggestionCard(ev, handlers))));
}

/**
 * Build the Companion aside element.
 * @param {{ onSendToChat?: (text:string)=>void }} opts
 * @returns {{ el: HTMLElement, closeBtn: HTMLButtonElement, refresh: () => Promise<void> }}
 */
export function buildCompanionAside({ onSendToChat } = {}) {
  const list = h('div.companion-list');
  const statusLine = h('div.companion-status.small.muted');
  const body = h('div.companion-body', {}, statusLine, list);

  const reload = safe(async () => {
    let data;
    try {
      data = await api('/api/companion');
    } catch {
      statusLine.textContent = t('companion.unavailable', 'Companion unavailable');
      list.replaceChildren();
      return;
    }
    const prof = profileLine(data.profileSummary);
    const items = Array.isArray(data.suggestions) ? data.suggestions : [];
    statusLine.replaceChildren(
      h(`span.companion-duty${data.enabled ? '.on' : ''}`, {}, data.enabled ? t('companion.active', 'On duty') : t('companion.idle', 'Switched off')),
      ...(prof ? [prof] : []),
    );
    const children = [];
    if (!items.length) {
      children.push(h('div.companion-empty.small.muted', {},
        data.enabled ? t('companion.none', 'All clear - nothing needs your attention right now.') : t('companion.offHint', 'Turn on the companion in Proactive and I will work ahead of you.')));
    } else {
      const handlers = { onSendToChat, reload };
      const quiet = items.filter((ev) => ev.noResult);
      children.push(...items.filter((ev) => !ev.noResult).map((ev) => suggestionCard(ev, handlers)));
      if (quiet.length) children.push(quietGroup(quiet, handlers));
    }
    list.replaceChildren(...children);
  });

  const refreshBtn = h('button.ghost.companion-head-btn', { title: t('common.refresh'), 'aria-label': t('common.refresh') }, ico('regenerate'));
  refreshBtn.onclick = reload;
  // Only seen where the panel lies over the chat (narrow screens); chat.js closes it.
  const closeBtn = h('button.ghost.companion-head-btn.companion-close', { title: t('common.close', 'Close'), 'aria-label': t('common.close', 'Close') }, ico('close'));
  const el = h('aside.companion-aside', {},
    h('div.companion-head', {},
      h('span.companion-mark', { 'aria-hidden': 'true' }, ico('spark')),
      h('div.grow', {},
        h('div.companion-title', {}, t('companion.title', 'Companion')),
        h('div.companion-tagline.small', {}, t('companion.tagline', 'Your proactive chief of staff'))),
      refreshBtn, closeBtn),
    body);
  return { el, closeBtn, refresh: reload };
}
