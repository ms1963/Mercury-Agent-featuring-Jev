/**
 * The project folder of a conversation (v6.5.0): a button under the message box, the list behind it and the
 * form for a new one. A conversation that already exists keeps its folder on the server; for one that has not
 * started yet the choice is remembered here and goes along with the first message.
 */
import { api, h, safe, t, toast, when } from './core.js';
import { confirmDialog, modal } from './modal.js';

const COPY_POLL_MS = 2000;
/** What a conversation in a project folder may start with, instead of the general examples. */
export const FOLDER_PROMPT_KEYS = ['folder.example1', 'folder.example2', 'folder.example3', 'folder.example4'];

/** `https://github.com/me/app.git` -> `github.com/me/app` */
export const shortAddress = (url) => String(url ?? '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');

/** The second line of a folder in the list. */
export function folderDetail(f) {
  if (f.state === 'copying') return `${t('folder.copying', 'Being copied')}: ${shortAddress(f.remote)}`;
  if (f.state === 'failed') return `${t('folder.failed', 'Not copied')}: ${f.error ?? ''}`;
  return shortAddress(f.remote) || (f.entries ? when(f.modified) : t('folder.empty', 'empty'));
}

/** The coloured sign in front of a folder: a parcel for a copied repository. */
const tile = (sign) => h('span.folder-tile', { 'aria-hidden': 'true' }, sign);
const tick = () => h('span.folder-tick', { 'aria-hidden': 'true' }, '✓');

/** Ask for a new folder: a name, a repository to copy, or both. Resolves with the folder, or undefined. */
function newFolderDialog() {
  return modal((done) => {
    const url = h('input.modal-input', { type: 'url', placeholder: 'https://github.com/name/repository', autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
    const name = h('input.modal-input', { placeholder: 'my-app', autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
    const error = h('div.modal-error.error', { role: 'alert' });
    const create = h('button.primary', { type: 'submit' }, t('common.create'));
    const field = (label, input, hint) => h('label.modal-field', {}, h('span.modal-label', {}, label), input, h('span.modal-hint', {}, hint));
    const submit = async (e) => {
      e.preventDefault();
      error.textContent = '';
      if (!url.value.trim() && !name.value.trim()) {
        error.textContent = t('folder.needOne', 'Enter an address or a name.');
        return;
      }
      create.disabled = true;
      try {
        done((await api('/api/folders', { body: { url: url.value.trim() || undefined, name: name.value.trim() || undefined } })).folder);
      } catch (err) {
        error.textContent = err.message;
        create.disabled = false;
      }
    };
    return h('form.folder-form', { onsubmit: submit, noValidate: true },
      field(t('folder.address', 'Git address'), url, t('folder.addressHint', 'The repository is copied into the folder. Leave empty for an empty folder.')),
      field(t('common.name'), name, t('folder.nameHint', 'Optional with an address: the name of the repository is used.')),
      error,
      h('div.modal-actions', {}, h('button.ghost', { type: 'button', onclick: () => done(undefined) }, t('common.cancel')), create));
  }, { title: t('folder.new', 'New project folder') });
}

/**
 * @param sessionId  the conversation on screen, or undefined before its first message
 * @param popover    { toggle, close, position } of the chat panel
 * @param mode       what Mercury may do in the folder (code-mode.js): it goes with the folder
 * @param showChanges  shows what the conversation changed in the folder
 * @param onChange   called after another folder was chosen or shown
 */
export function createFolderPicker({ sessionId, popover, mode, showChanges, onChange }) {
  let current = null;
  let folders = [];
  let timer = null;

  const label = h('span.folder-name');
  const button = h('button.folder-button', { type: 'button', 'aria-haspopup': 'dialog' }, h('span.folder-ico', { 'aria-hidden': 'true' }, '📁'), label);
  const list = h('div.switcher-list');
  const changes = h('button.ghost.folder-changes.hidden', { type: 'button', onclick: safe(async () => { popover.close(pop); await showChanges(); }) },
    h('span', { 'aria-hidden': 'true' }, '✎'), ' ', t('changes.ofThis', 'What this conversation changed'));
  const pop = h('div.popover.switcher.folder-popover.hidden', { role: 'dialog', 'data-align': 'start', 'aria-label': t('folder.title', 'Project folder') },
    h('div.popover-head', {}, h('strong', {}, t('folder.title', 'Project folder')),
      h('div.small.muted', {}, t('folder.what', 'Files, commands, checks and git of this conversation work in one folder.'))),
    list,
    changes,
    h('button.folder-new', { type: 'button', onclick: safe(() => add()) }, `+ ${t('folder.new', 'New project folder')}`));

  const info = () => folders.find((f) => f.name === current);
  const paint = () => {
    label.textContent = current ?? t('folder.short', 'Project');
    button.classList.toggle('chosen', !!current);
    button.classList.toggle('copying', info()?.state === 'copying');
    button.title = current ? `${t('folder.title', 'Project folder')}: ${current}` : t('folder.choose', 'Choose the folder this conversation works in');
    button.setAttribute('aria-label', button.title);
  };
  const show = (name, code) => {
    const changed = (name || null) !== current;
    current = name || null;
    paint();
    mode.show(code, !!current);
    if (changed) onChange?.(current);
  };

  const choose = async (name) => {
    const id = sessionId();
    const before = [current, mode.current];
    const code = mode.forFolder(current, name);
    show(name, code); // at once: a message sent right now must already know it
    try {
      if (id) await api(`/api/sessions/${id}`, { method: 'PATCH', body: { folder: name, code } });
    } catch (e) {
      show(...before);
      throw e;
    }
  };

  const row = (f) => {
    const open = h('button.ghost.switch-open', { type: 'button', disabled: f.state === 'failed', onclick: safe(async () => { await choose(f.name); popover.close(pop); }) },
      tile(f.state === 'failed' ? '⛔' : f.remote ? '📦' : '📁'),
      h('span.folder-text', {},
        h('span.switch-title', {}, f.name, f.state === 'copying' ? h('span.session-spinner', {}) : f.branch ? [' ', h('span.folder-branch', {}, f.branch)] : null),
        h(`span.small.folder-detail.${f.state === 'failed' ? 'error' : 'muted'}`, {}, folderDetail(f))),
      f.name === current ? tick() : null);
    if (f.name === current) open.classList.add('active');
    if (f.state === 'copying') return h('div.switch-row', {}, open);
    const del = h('button.ghost.danger.folder-delete', { type: 'button', title: t('common.delete'), 'aria-label': `${t('common.delete')}: ${f.name}`, onclick: safe(async () => {
      if (f.state !== 'failed' && !(await confirmDialog(t('folder.deleteAsk', 'Delete the project folder "{name}" with everything in it? This cannot be undone.').replace('{name}', f.name), { danger: true }))) return;
      await api(`/api/folders/${encodeURIComponent(f.name)}`, { method: 'DELETE' });
      if (f.name === current) await choose(null);
      await refresh();
    }) }, '🗑');
    return h('div.switch-row', {}, open, del);
  };

  const render = () => {
    const none = h('button.ghost.switch-open', { type: 'button', onclick: safe(async () => { await choose(null); popover.close(pop); }) },
      tile('💬'),
      h('span.folder-text', {},
        h('span.switch-title', {}, t('folder.none', 'No project folder')),
        h('span.small.muted.folder-detail', {}, t('folder.noneHint', 'For everything that is not about a project'))),
      current ? null : tick());
    if (!current) none.classList.add('active');
    list.replaceChildren(h('div.switch-row', {}, none), ...folders.map(row));
    changes.classList.toggle('hidden', !current || !sessionId());
    paint();
  };

  const watch = () => {
    clearTimeout(timer);
    if (!folders.some((f) => f.state === 'copying')) return;
    timer = setTimeout(() => {
      // The panel was left: its button is gone, and nobody needs the answer. A failed request is tried again.
      if (button.isConnected) refresh().catch(watch);
    }, COPY_POLL_MS);
  };

  /** Read the list again; while a repository is being copied, look again and tell when it is there. */
  const refresh = async () => {
    const copying = folders.filter((f) => f.state === 'copying').map((f) => f.name);
    const answer = await api('/api/folders');
    folders = answer.folders ?? [];
    mode.setInitial(answer.codeMode);
    for (const name of copying) {
      const f = folders.find((x) => x.name === name);
      if (f?.state === 'failed') toast(`${name}: ${folderDetail(f)}`, true);
      else if (f && !f.state) toast(t('folder.ready', 'The project folder "{name}" is ready.').replace('{name}', name));
    }
    render();
    watch();
  };

  const add = async () => {
    popover.close(pop);
    const made = await newFolderDialog();
    if (!made) return;
    folders = [...folders, made];
    await choose(made.name);
    await refresh();
  };

  button.onclick = safe(async () => {
    popover.toggle(pop, button);
    if (pop.classList.contains('hidden')) return;
    render();
    await refresh();
    if (!pop.classList.contains('hidden')) popover.position(pop, button); // the list changes the height
  });
  paint();

  return {
    button,
    popover: pop,
    get current() { return current; },
    /** The folder is not complete yet: a message sent now would be refused. */
    get copying() { return info()?.state === 'copying'; },
    show,
    refresh,
  };
}
