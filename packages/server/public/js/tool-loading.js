/**
 * Card "How tools are loaded" of the Tools panel (v6.10.0): all descriptions with every step, or only those of
 * everyday work while the model looks up the others. Shows what that means in tokens on this installation.
 */
import { api, h, safe, t, toast } from './core.js';
import { isAdmin } from './panels-common.js';
import { fill } from './llm-tools.js';

const CHOICES = [
  { id: 'all', sign: '📚', name: 'All tools', hint: 'The description of every tool goes to the model with every step.' },
  { id: 'auto', sign: '🧭', name: 'Automatic', hint: 'On demand when that saves much and the model can work with it. Otherwise all tools.' },
  { id: 'on-demand', sign: '🔎', name: 'On demand', hint: 'Only the tools of everyday work are loaded. The model looks up the others when it needs them.' },
];
const number = (n) => n.toLocaleString(document.documentElement.lang || undefined);

/** What the setting means for the model that answers now. */
function stateOf(r) {
  const vars = { model: r.model ?? '', n: number(r.leftOut), from: number(r.autoFrom) };
  const say = (key, text, tone = '') => ({ text: fill(t(`tools.loading.${key}`, text), vars), tone });
  if (r.loading === 'on-demand' && r.suits === false) return say('nowRisky', '{model} often does not look for a tool it needs. Choose Automatic, then it gets all of them.', 'warn');
  if (!r.model) return r.loading === 'all' ? null : say('nowRouter', 'The router picks a model for every message. Each one that can work like this gets its tools on demand.');
  if (r.active) return say('nowActive', '{model} gets its tools on demand.', 'ok');
  if (r.loading === 'all') return null;
  if (r.suits === false) return say('nowSmall', '{model} gets all tools, because it does better with all of them in front of it.');
  return say('nowFew', '{model} gets all tools: the others have only {n} tokens together, and looking them up would cost more.');
}

/**
 * @param r       the answer of /api/tools/loading
 * @param tools   the tools of /api/tools, for the names the list offers
 * @param reload  draws the panel again
 */
export function loadingCard(r, tools, reload) {
  const admin = isAdmin();
  const change = (body) => safe(async () => {
    await api('/api/tools/loading', { body });
    toast(t('common.saved'), { variant: 'success' });
    await reload();
  });
  const own = r.alwaysLoaded;
  const keep = (name) => change({ alwaysLoaded: [...own, name] })();

  const size = ({ id }) => {
    if (id === 'auto') return h('span.load-size', {}, fill(t('tools.loading.from', 'from {n} tokens that can be left out'), { n: number(r.autoFrom) }));
    const s = id === 'all' ? r.all : r.onDemand;
    const share = r.all.tokens ? Math.min(100, Math.max(2, Math.round((100 * s.tokens) / r.all.tokens))) : 0;
    return h('span.load-size', {},
      h('b', {}, number(s.tokens)), ' ', fill(t('tools.loading.size', 'tokens with every step, {n} tools'), { n: number(s.tools) }),
      h('span.load-meter', { 'aria-hidden': 'true' }, h('span', { style: `width:${share}%` })));
  };
  const tile = (c) => {
    const active = r.loading === c.id;
    return h(`button.load-tile${active ? '.active' : ''}`, { type: 'button', role: 'radio', 'aria-checked': String(active), disabled: !admin || undefined, onclick: active ? undefined : change({ loading: c.id }) },
      h('span.load-top', {}, h('span.folder-tile', { 'aria-hidden': 'true' }, c.sign), h('b.load-name', {}, t(`tools.loading.${c.id}`, c.name)), active ? h('span.folder-tick', { 'aria-hidden': 'true' }, '✓') : null),
      h('span.load-hint', {}, t(`tools.loading.${c.id}Hint`, c.hint)),
      size(c));
  };

  const state = stateOf(r);
  const title = t('tools.loading.title', 'How tools are loaded');
  const card = h('div.card.load-card', {},
    h('h3', {}, title),
    h('p.small.muted.load-intro', {}, t('tools.loading.intro', 'The model needs a description of each tool it may use, and every description costs tokens with every step. That adds up, most of all with large MCP servers.')),
    h('div.load-tiles', { role: 'radiogroup', 'aria-label': title }, ...CHOICES.map(tile)),
    state ? h(`p.load-now${state.tone ? `.${state.tone}` : ''}`, {}, state.tone === 'warn' ? '⚠ ' : null, state.text) : null);

  // The own list only matters while some tools are left out.
  if (r.loading === 'all' && !own.length) return card;
  const names = [...new Set([...tools.map((x) => x.toolset), ...tools.map((x) => x.name)])].filter((n) => !own.includes(n) && !r.core.includes(n));
  const input = h('input', { placeholder: t('tools.loading.keepWhat', 'Tool or category'), 'aria-label': t('tools.loading.keepWhat', 'Tool or category'), list: 'load-names', autocomplete: 'off', spellcheck: false });
  const add = () => input.value.trim() && keep(input.value.trim());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  const often = (r.often ?? []).filter((x) => !own.includes(x.name));
  card.append(h('div.load-keep', {},
    h('div', {}, h('b', {}, t('tools.loading.keep', 'Always loaded')), ' ',
      h('span.small.muted', {}, t('tools.loading.keepHint', 'Add the tools you need often, then the model does not have to look them up.'))),
    h('div.load-chips', {},
      ...own.map((n) => h('span.chip.load-own', {}, h('code', {}, n), admin ? h('button', { type: 'button', title: t('common.remove', 'Remove'), 'aria-label': `${t('common.remove', 'Remove')}: ${n}`, onclick: change({ alwaysLoaded: own.filter((x) => x !== n) }) }, '×') : null)),
      h('details.load-core', {}, h('summary', {}, fill(t('tools.loading.core', 'and {n} tools of everyday work'), { n: r.core.length })), h('div.small.muted', {}, r.core.join(', ')))),
    admin ? h('div.row', {}, input, h('button', { type: 'button', onclick: add }, t('tools.loading.keepAdd', 'Add')), h('datalist', { id: 'load-names' }, ...names.map((n) => h('option', { value: n })))) : null,
    admin && often.length ? h('div.load-chips.small', {}, h('span.muted', {}, t('tools.loading.often', 'Often used here:')),
      ...often.map((x) => h('button.load-add', { type: 'button', title: fill(t('tools.loading.calls', '{n} calls in the last 30 days'), { n: number(x.calls) }), onclick: () => keep(x.name) }, `+ ${x.name}`))) : null));
  return card;
}
