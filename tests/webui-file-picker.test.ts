/**
 * v5.21.2: file fields carry a label in the language chosen in Mercury. The text of a native file input
 * follows the device language, so no panel shows one; they use file-picker.js instead.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicJs = join(root, 'packages', 'server', 'public', 'js');
const locale = (l: string) => JSON.parse(readFileSync(join(root, 'locales', `${l}.json`), 'utf8'));

/** The few DOM features the picker uses. */
class FakeEl {
  children: Array<FakeEl | string> = [];
  handlers: Record<string, () => void> = {};
  className = ''; textContent = ''; type = ''; value = ''; hidden = false; clicks = 0;
  files: Array<{ name: string }> = [];
  constructor(public tag: string) {}
  addEventListener(name: string, fn: () => void) { this.handlers[name] = fn; }
  setAttribute() { /* attributes are not looked at */ }
  append(c: FakeEl | string) { this.children.push(c); }
  click() { this.clicks++; }
}
type Picker = { el: FakeEl; file: { name: string } | null; clear(): void };

const saved: Record<string, unknown> = {};
const g = globalThis as unknown as Record<string, unknown>;
let mod: { filePicker(o?: { onFile?: (f: { name: string }) => void }): Picker };
let core: { state: { catalog: unknown } };
beforeAll(async () => {
  const stubs: Record<string, unknown> = {
    document: { createElement: (tag: string) => new FakeEl(tag) },
    Node: FakeEl,
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  };
  for (const [k, v] of Object.entries(stubs)) { saved[k] = g[k]; g[k] = v; }
  core = await import('../packages/server/public/js/core.js') as never;
  mod = await import('../packages/server/public/js/file-picker.js') as never;
});
afterAll(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete g[k]; else g[k] = v; } });

const parts = (p: Picker) => p.el.children as [FakeEl, FakeEl, FakeEl];

describe('file picker', () => {
  it('labels come from the locale files, not from the browser', () => {
    for (const [l, choose, none] of [['en', 'Choose file', 'No file chosen'], ['de', 'Datei auswählen', 'Keine Datei ausgewählt']] as const) {
      core.state.catalog = locale(l);
      const [button, name, input] = parts(mod.filePicker());
      expect(button.children).toEqual([choose]);
      expect(name.textContent).toBe(none);
      expect(input).toMatchObject({ type: 'file', hidden: true });
    }
  });

  it('opens the hidden input, shows the chosen name and reports the same file again', () => {
    const seen: string[] = [];
    const p = mod.filePicker({ onFile: (f) => seen.push(f.name) });
    const [button, name, input] = parts(p);
    for (let i = 1; i <= 2; i++) {
      input.value = 'C:\\fakepath\\pack.mercury.json';
      button.handlers.click();
      expect(input.value).toBe(''); // emptied first, so choosing the same file is a change again
      expect(input.clicks).toBe(i);
      input.files = [{ name: 'pack.mercury.json' }];
      input.handlers.change();
    }
    expect(seen).toEqual(['pack.mercury.json', 'pack.mercury.json']);
    expect(name.textContent).toBe('pack.mercury.json');
    expect(p.file?.name).toBe('pack.mercury.json');
    p.clear();
    expect(p.file).toBeNull();
    expect(name.textContent).not.toContain('pack');
  });

  it('keeps the current file when the dialog is cancelled', () => {
    const p = mod.filePicker();
    const [button, name, input] = parts(p);
    input.files = [{ name: 'a.json' }];
    input.handlers.change();
    button.handlers.click();
    input.files = [];
    input.handlers.change();
    expect(p.file?.name).toBe('a.json');
    expect(name.textContent).toBe('a.json');
  });
});

describe('no panel shows a native file input', () => {
  it('every file input in the web UI is hidden', () => {
    for (const f of readdirSync(publicJs).filter((n) => n.endsWith('.js'))) {
      for (const line of readFileSync(join(publicJs, f), 'utf8').split('\n')) {
        if (/type: 'file'/.test(line)) expect(line, `${f}: ${line.trim()}`).toContain('hidden: true');
      }
    }
  });

  it('the bundle picker does not filter by type, so the iPad file picker cannot grey a bundle out', () => {
    const src = readFileSync(join(publicJs, 'panels-admin-advanced.js'), 'utf8');
    expect(src).toContain("from './file-picker.js?v=");
    expect(src).not.toMatch(/accept:/);
    expect(readFileSync(join(publicJs, 'file-picker.js'), 'utf8')).not.toMatch(/accept:/);
  });
});
