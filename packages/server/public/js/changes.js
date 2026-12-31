/**
 * What a conversation changed in its project folder (v6.8.0): a line under the answer that changed files, and
 * the dialog behind it with every file, its lines, and a button that takes the changes of one file back.
 */
import { api, h, safe, t, toast } from './core.js';
import { changeCount, changeLines } from './code-mode.js';
import { modal } from './modal.js';

const KIND = {
  added: { sign: '+', name: 'new' },
  changed: { sign: '✎', name: 'changed' },
  deleted: { sign: '✗', name: 'deleted' },
};
/** Files whose lines are shown at once; with more of them every file opens by a click. */
const OPEN_AT_ONCE = 3;

const filesText = (n) => (n === 1 ? t('changes.one', '1 file changed') : t('changes.many', '{n} files changed').replace('{n}', n));

/** The line under an answer: how many files it changed. A click shows them. */
export function changesNote(changes, open) {
  if (!changes?.files) return null;
  return h('button.changes-note', { type: 'button', title: t('changes.show', 'Show what was changed'), onclick: safe(open) },
    h('span.changes-ico', { 'aria-hidden': 'true' }, '✎'), ' ', filesText(changes.files), ' ', changeCount(changes));
}

function fileView(f, open, undo) {
  const kind = KIND[f.kind] ?? KIND.changed;
  const slash = f.path.lastIndexOf('/') + 1;
  const lines = changeLines(f);
  const undoButton = undo && h('button.ghost.changes-undo', { type: 'button', title: t('changes.undoHint', 'Put this file back to what it was before this conversation'), 'aria-label': `${t('changes.undo', 'Undo')}: ${f.path}`, onclick: safe(async (e) => { e.preventDefault(); await undo(f); }) }, t('changes.undo', 'Undo'));
  return h('details.diff.changes-file', open ? { open: true } : {},
    h('summary.diff-head', {},
      h(`span.changes-kind.${f.kind}`, { role: 'img', title: t(`changes.${kind.name}`, kind.name), 'aria-label': t(`changes.${kind.name}`, kind.name) }, kind.sign),
      h('span.diff-path', {}, slash ? h('span.muted', {}, f.path.slice(0, slash)) : null, f.path.slice(slash)),
      changeCount(f), undoButton || null),
    lines ?? h('div.diff-more', {}, t('changes.noLines', 'No text to compare (a picture, an archive or a very large file).')));
}

/**
 * Show the changed files. With `runId` the dialog starts with what one answer changed and can switch to the
 * whole conversation; taking changes back belongs to the whole conversation.
 */
export function openChanges({ sessionId, runId }) {
  return modal((done) => {
    const body = h('div.changes-body', { 'aria-live': 'polite' }, h('span.session-spinner', {}));
    const tabs = h('div.changes-tabs', { role: 'group', 'aria-label': t('changes.title', 'Changed files') });
    let scope = runId ? 'run' : 'all';

    const undo = async (f) => {
      await api(`/api/sessions/${sessionId}/changes/undo`, { body: { path: f.path } });
      toast(t('changes.undone', '{file} is as it was before this conversation.').replace('{file}', f.path));
      await load();
    };
    const load = async () => {
      const r = await api(`/api/sessions/${sessionId}/changes${scope === 'run' ? `?run=${encodeURIComponent(runId)}` : ''}`);
      const total = r.total ?? r.files.length;
      const rest = total - r.files.length;
      body.replaceChildren(
        r.files.length
          ? h('p.changes-sum', {}, h('strong', {}, filesText(total)), ' ', changeCount(r))
          : h('p.muted.changes-none', {}, t('changes.none', 'Nothing in the folder is different from before.')),
        ...r.files.map((f) => fileView(f, r.files.length <= OPEN_AT_ONCE, scope === 'all' ? undo : undefined)),
        ...(rest > 0 ? [h('p.small.muted', {}, t('changes.more', '{n} more files').replace('{n}', rest))] : []));
    };
    const paint = () => {
      const tab = (key, text) => h('button.ghost.changes-tab', { type: 'button', 'aria-pressed': String(scope === key), onclick: safe(async () => { scope = key; paint(); await load(); }) }, text);
      if (runId) tabs.replaceChildren(tab('run', t('changes.thisAnswer', 'This answer')), tab('all', t('changes.whole', 'Whole conversation')));
    };
    paint();
    load().catch((e) => body.replaceChildren(h('p.error', { role: 'alert' }, e.message)));
    return [
      ...(runId ? [tabs] : []),
      body,
      h('div.modal-actions', {}, h('button.primary', { type: 'button', onclick: () => done() }, t('common.close', 'Close'))),
    ];
  }, { title: t('changes.title', 'Changed files'), wide: true });
}
