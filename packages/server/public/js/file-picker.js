/**
 * File picker with a label in the interface language.
 *
 * The text of a plain `<input type="file">` ("Choose File", "Datei auswählen", ...) comes from the
 * browser and follows the device language, so it ignores the language chosen in Mercury. This picker
 * hides that input behind a button of its own and shows the chosen file name beside it.
 */
import { h, t } from './core.js';

/** The text beside the button: the file name, or the "nothing chosen" text. */
export const pickedText = (file, none) => (file && file.name ? file.name : none);

/**
 * `onFile(file)` runs after every choice, also when the same file is chosen again.
 * Returns the element to place, the current file and `clear()`.
 */
export function filePicker({ onFile } = {}) {
  let current = null;
  const name = h('span.small.muted.file-name', { role: 'status' });
  const show = () => { name.textContent = pickedText(current, t('common.noFile', 'No file chosen')); };
  const input = h('input', { type: 'file', hidden: true, onchange: () => {
    const file = input.files?.[0];
    if (!file) return;
    current = file;
    show();
    onFile?.(file);
  } });
  // Emptying the input first makes the browser report a change even for the same file.
  const button = h('button', { type: 'button', onclick: () => { input.value = ''; input.click(); } }, t('common.chooseFile', 'Choose file'));
  show();
  return {
    el: h('div.row.file-picker', {}, button, name, input),
    get file() { return current; },
    clear() { current = null; input.value = ''; show(); },
  };
}
