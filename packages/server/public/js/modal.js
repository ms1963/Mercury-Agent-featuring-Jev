/**
 * Dependency-free modal/dialog helper (Phase 3). One focus-trapped overlay built with h(),
 * closable via Esc / backdrop / Cancel, that returns a Promise. Replaces every native
 * window.prompt()/confirm() call in the SPA. The pure logic (schema→form, value coercion, result
 * resolution) lives in modal-helpers.js so it stays unit-testable; this module is the DOM wiring.
 *
 * Accessibility: the dialog gets role="dialog" + aria-modal="true", focus moves into it on open and
 * is restored to the previously-focused element on close, Tab is trapped inside, and Esc closes.
 */
import { h, t } from './core.js';
import {
  buildToolArgs,
  confirmResult,
  dangerConfirmMatches,
  promptResult,
  schemaToFields,
} from './modal-helpers.js';

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input:not([disabled]), select, [tabindex]:not([tabindex="-1"])';

function focusableIn(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/**
 * Open a modal. `build(done)` returns the dialog body (Node or array); call `done(value)` to close
 * and resolve the promise. Esc / backdrop / unmount resolve with `cancelValue` (default undefined).
 * `wide` is for longer forms: two columns where there is room, and Save always in view.
 */
export function modal(build, { title, cancelValue, danger = false, wide = false } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(value);
    };
    const dialog = h(`div.modal${danger ? '.danger' : ''}${wide ? '.modal-wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' });
    if (title) dialog.setAttribute('aria-label', title);
    const body = build(done);
    dialog.append(
      ...(title ? [h('h3.modal-title', {}, title)] : []),
      ...(Array.isArray(body) ? body : [body]),
    );
    const overlay = h('div.modal-backdrop', {
      onmousedown: (e) => { if (e.target === overlay) done(cancelValue); },
    }, dialog);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(cancelValue); return; }
      if (e.key !== 'Tab') return;
      const f = focusableIn(dialog);
      if (!f.length) { e.preventDefault(); dialog.focus(); return; }
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    const f = focusableIn(dialog);
    (f[0] || dialog).focus();
  });
}

/** Footer action row: Cancel + a primary (or danger) confirm button. */
function actions(done, { okLabel, okValue, cancelLabel, cancelValue, danger, okDisabled = false } = {}) {
  const ok = h(`button.${danger ? 'danger' : 'primary'}`, {
    onclick: () => done(typeof okValue === 'function' ? okValue() : okValue),
    disabled: okDisabled || undefined,
  }, okLabel ?? t('common.ok', 'OK'));
  return { ok, row: h('div.modal-actions', {},
    h('button.ghost', { onclick: () => done(cancelValue) }, cancelLabel ?? t('common.cancel', 'Cancel')),
    ok) };
}

/** In-app replacement for window.confirm → Promise<boolean>. */
export function confirmDialog(message, { title, okLabel, danger = false } = {}) {
  return modal((done) => {
    const { row } = actions(done, {
      okLabel: okLabel ?? (danger ? t('common.delete') : t('common.ok', 'OK')),
      okValue: () => confirmResult('ok'),
      cancelValue: false,
      danger,
    });
    return [h('p.modal-body', {}, message), row];
  }, { title: title ?? t('modal.confirmTitle', 'Please confirm'), cancelValue: false, danger });
}

/** In-app replacement for window.prompt → Promise<string|null>. */
export function promptDialog(message, { title, defaultValue = '', okLabel, placeholder, multiline = false } = {}) {
  return modal((done) => {
    const input = multiline
      ? h('textarea.modal-input', { rows: 6, placeholder: placeholder ?? '' }, defaultValue)
      : h('input.modal-input', { value: defaultValue, placeholder: placeholder ?? '' });
    if (!multiline) input.value = defaultValue;
    input.onkeydown = (e) => { if (e.key === 'Enter' && !multiline) { e.preventDefault(); done(promptResult('ok', input.value)); } };
    const { row } = actions(done, {
      okLabel,
      okValue: () => promptResult('ok', input.value),
      cancelValue: null,
    });
    return [message ? h('p.modal-body', {}, message) : null, h('label.modal-field', {}, input), row];
  }, { title: title ?? t('modal.promptTitle', 'Input'), cancelValue: null });
}

/**
 * High-risk destructive confirm: the user must type an exact phrase (e.g. the item's name) before
 * the danger button enables. → Promise<boolean>.
 */
export function dangerConfirm(message, { title, expected, confirmLabel, okLabel } = {}) {
  return modal((done) => {
    const input = h('input.modal-input', { placeholder: expected ?? '', autocomplete: 'off' });
    const { ok, row } = actions(done, {
      okLabel: okLabel ?? t('common.delete'),
      okValue: () => confirmResult('ok'),
      cancelValue: false,
      danger: true,
      okDisabled: Boolean(expected),
    });
    if (expected) input.oninput = () => { ok.disabled = !dangerConfirmMatches(expected, input.value); };
    return [
      h('p.modal-body', {}, message),
      confirmLabel ? h('p.modal-hint', {}, confirmLabel) : null,
      expected ? h('label.modal-field', {}, input) : null,
      row,
    ];
  }, { title: title ?? t('modal.dangerTitle', 'Confirm deletion'), cancelValue: false, danger: true });
}

/**
 * Schema-driven run-tool form. `schema` is the tool's parameter JSON-schema; when it cannot drive a
 * typed form we fall back to a raw-JSON textarea. Resolves with the assembled args object, or null
 * when cancelled. Validation errors are shown inline (the dialog stays open).
 */
export function runToolForm(name, schema, { title } = {}) {
  const fields = schemaToFields(schema);
  return modal((done) => {
    const err = h('p.error.modal-error');
    let collect;
    let bodyNodes;
    if (!fields) {
      // No usable schema → raw JSON textarea (preserves the old hand-typed-JSON escape hatch).
      const ta = h('textarea.modal-input', { rows: 8, placeholder: '{}' }, '{}');
      ta.value = '{}';
      collect = () => JSON.parse(ta.value || '{}');
      bodyNodes = [h('p.modal-hint', {}, t('tools.noSchemaHint', 'This tool has no parameter schema — enter arguments as JSON.')), h('label.modal-field', {}, ta)];
    } else if (fields.length === 0) {
      collect = () => ({});
      bodyNodes = [h('p.modal-hint', {}, t('tools.noArgs', 'This tool takes no arguments.'))];
    } else {
      const inputs = {};
      const rows = fields.map((f) => {
        let input;
        if (f.kind === 'boolean') input = h('input', { type: 'checkbox', checked: f.default === true });
        else if (f.kind === 'enum') input = h('select', {}, f.enum.map((v) => h('option', { value: v, selected: String(f.default) === v || undefined }, v)));
        else if (f.kind === 'json') input = h('textarea.modal-input', { rows: 3, placeholder: '{}' }, f.default !== undefined ? JSON.stringify(f.default) : '');
        else input = h('input', { type: f.kind === 'number' || f.kind === 'integer' ? 'number' : 'text', value: f.default !== undefined ? String(f.default) : '' });
        inputs[f.name] = input;
        return h('label.modal-field', {},
          h('span.modal-label', {}, `${f.name}${f.required ? ' *' : ''}`),
          f.description ? h('span.modal-hint.small', {}, f.description) : null,
          input);
      });
      collect = () => {
        const values = {};
        for (const f of fields) values[f.name] = f.kind === 'boolean' ? inputs[f.name].checked : inputs[f.name].value;
        return buildToolArgs(fields, values);
      };
      bodyNodes = rows;
    }
    const submit = () => {
      try {
        err.textContent = '';
        done(collect());
      } catch (e) {
        err.textContent = e.message;
      }
    };
    const row = h('div.modal-actions', {},
      h('button.ghost', { onclick: () => done(null) }, t('common.cancel', 'Cancel')),
      h('button.primary', { onclick: submit }, t('common.run')));
    return [...bodyNodes, err, row];
  }, { title: title ?? `${name} — ${t('tools.args')}`, cancelValue: null });
}
