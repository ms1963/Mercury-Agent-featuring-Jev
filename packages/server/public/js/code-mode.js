/**
 * Code mode of a conversation with a project folder (v6.6.0): the button next to the folder that says what
 * Mercury may do without asking, the change a question is about, and the result of the checks under an answer.
 */
import { api, h, safe, t } from './core.js';

/** The choices, from the most careful to the freest; `null` is the normal chat. */
const MODES = [
  { mode: 'plan', sign: '📝', name: 'Plan', hint: 'Reads the project and answers with a plan. Changes nothing.' },
  { mode: 'ask', sign: '✋', name: 'Ask', hint: 'Shows you every change and command first. You decide.' },
  { mode: 'auto', sign: '⚡', name: 'Auto', hint: 'Works on its own. Asks only for risky commands and before anything leaves the folder.' },
  { mode: null, sign: '💬', name: 'Chat', hint: 'A normal conversation with all tools and the general rules.' },
];
const keyOf = (m) => m.mode ?? 'chat';
const nameOf = (m) => t(`code.${keyOf(m)}`, m.name);

/**
 * @param sessionId  the conversation on screen, or undefined before its first message
 * @param popover    { toggle, close } of the chat panel
 */
export function createModePicker({ sessionId, popover }) {
  let current = null;
  /** What a new conversation in a folder starts with (`tools.codeMode.default`). */
  let initial = 'ask';

  const sign = h('span.mode-ico', { 'aria-hidden': 'true' });
  const label = h('span.mode-name');
  const button = h('button.mode-button.hidden', { type: 'button', 'aria-haspopup': 'dialog' }, sign, label);
  const list = h('div.switcher-list');
  const pop = h('div.popover.switcher.folder-popover.mode-popover.hidden', { role: 'dialog', 'data-align': 'start', 'aria-label': t('code.title', 'How Mercury works here') },
    h('div.popover-head', {}, h('strong', {}, t('code.title', 'How Mercury works here')),
      h('div.small.muted', {}, t('code.what', 'You can change this at any time, also while Mercury is working.'))),
    list);

  const show = (mode, inFolder = true) => {
    current = (inFolder && mode) || null;
    const m = MODES.find((x) => x.mode === current) ?? MODES.at(-1);
    sign.textContent = m.sign;
    label.textContent = nameOf(m);
    button.dataset.mode = keyOf(m);
    button.title = `${t('code.title', 'How Mercury works here')}: ${nameOf(m)}. ${t(`code.${keyOf(m)}Hint`, m.hint)}`;
    button.setAttribute('aria-label', button.title);
    button.classList.toggle('hidden', !inFolder);
    if (!inFolder) popover.close(pop);
  };

  const choose = async (mode) => {
    const before = current;
    const id = sessionId();
    show(mode);
    try {
      if (id) await api(`/api/sessions/${id}`, { method: 'PATCH', body: { code: mode } });
    } catch (e) {
      show(before);
      throw e;
    }
  };

  const row = (m) => {
    const active = m.mode === current;
    const open = h('button.ghost.switch-open', { type: 'button', 'aria-pressed': String(active), onclick: safe(async () => { await choose(m.mode); popover.close(pop); }) },
      h('span.folder-tile', { 'aria-hidden': 'true' }, m.sign),
      h('span.folder-text', {},
        h('span.switch-title', {}, nameOf(m)),
        h('span.small.muted.folder-detail', {}, t(`code.${keyOf(m)}Hint`, m.hint))),
      active ? h('span.folder-tick', { 'aria-hidden': 'true' }, '✓') : null);
    open.classList.toggle('active', active);
    return h('div.switch-row', {}, open);
  };

  button.onclick = () => {
    list.replaceChildren(...MODES.map(row));
    popover.toggle(pop, button);
  };
  show(null, false);

  return {
    button,
    popover: pop,
    get current() { return current; },
    show,
    /** The mode that goes along with another folder: the one there is, or that of a new conversation. */
    forFolder: (before, name) => (name ? (before ? current : initial) : null),
    setInitial: (mode) => { initial = MODES.some((m) => m.mode === mode) ? mode : null; },
  };
}

const LINE_CLASS = { '+': '.add', '-': '.del', '@': '.gap' };

/** Added and removed lines in numbers. */
export const changeCount = (p) => h('span.diff-count', {}, h('span.add', {}, `+${p.added ?? 0}`), ' ', h('span.del', {}, `-${p.removed ?? 0}`));

/** The lines of a changed file, or nothing when there is no text to compare. */
export function changeLines(p) {
  if (!p.lines.length) return null;
  const lines = p.lines.map((l) => (l[0] === '@'
    ? h('span.diff-line.gap', {}, `... ${l.slice(1).trim()}`)
    : h(`span.diff-line${LINE_CLASS[l[0]] ?? ''}`, {}, h('span.diff-sign', { 'aria-hidden': 'true' }, l[0] === ' ' ? '' : l[0]), l.slice(1) || ' ')));
  return [
    h('div.diff-lines', { tabindex: '0', role: 'group', 'aria-label': p.path }, ...lines),
    p.more ? h('div.diff-more', {}, t('code.moreLines', '{n} more lines').replace('{n}', p.more)) : null,
  ];
}

/** One changed file with its lines, as `tools.preview` describes them. */
const changeView = (p) => h('div.diff', {}, h('div.diff-head', {}, h('span.diff-path', {}, p.path), changeCount(p)), changeLines(p));

/** The files a call would change; nothing when the question is about something else. */
export const changesView = (d) => (d.preview?.length ? h('div.diffs', {}, ...d.preview.map(changeView)) : null);

/** The text of the button "allow this and do not ask again", or undefined when that is not offered. */
export function rememberText(remember) {
  if (!remember) return undefined;
  if (remember.kind === 'edit') return t('code.allowEdits', 'Allow all file changes');
  if (remember.kind === 'exact') return t('code.allowExact', 'Always allow this command');
  return t('code.allowWhat', 'Always allow {what}').replace('{what}', remember.what ?? '');
}

const kindName = (kind) => t(`code.kind.${kind}`, kind);

/** What the checks said about the changes of a run: sign, tone and text, or undefined without changes of code. */
export function checkText(check) {
  if (!check) return undefined;
  const names = (status) => check.checks.filter((c) => !status || c.status === status).map((c) => kindName(c.kind)).join(', ');
  switch (check.state) {
    case 'passed': return { sign: '✔', tone: 'ok', text: t('code.checkPassed', 'Checked: {what} passed').replace('{what}', names('passed')) };
    case 'failed': return { sign: '✖', tone: 'bad', text: t('code.checkFailed', 'Check failed: {what}').replace('{what}', names('failed')) };
    case 'ran': return { sign: '⚠', tone: 'warn', text: t('code.checkRan', 'Checks ran, but the result is not certain: {what}').replace('{what}', names()) };
    default: return { sign: '⚠', tone: 'warn', text: t('code.checkNone', 'Changed files without a check: {n}').replace('{n}', check.files) };
  }
}

export function checkNote(check) {
  const c = checkText(check);
  return c ? h(`p.small.check-note.${c.tone}`, { role: 'note' }, h('span', { 'aria-hidden': 'true' }, c.sign), ' ', c.text) : null;
}
