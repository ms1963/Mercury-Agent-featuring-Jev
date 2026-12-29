/** The look of the web interface: real texts and icons, never their names, and nothing invisible or cut off. */
import { mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROFILE_FIELDS } from '../packages/core/src/proactive/derive.js';
import { buildTag, staticFile, versionImports } from '../packages/server/src/static-files.js';
// @ts-expect-error browser module without types
import { markdown } from '../packages/server/public/js/markdown.js';
// @ts-expect-error browser module without types
import { visibleArea } from '../packages/server/public/js/ui-helpers.js';
// @ts-expect-error browser module without types
import { wrapCodeBlocks } from '../packages/server/public/js/chat-helpers.js';

const pub = join(__dirname, '..', 'packages', 'server', 'public');
const css = readFileSync(join(pub, 'styles.css'), 'utf8');

describe('an update reaches the browser', () => {
  it('gives two files with the same size and time different tags', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-static-'));
    const old = new Date('1985-10-26T08:15:00Z'); // the time npm gives every packaged file
    const tags = ['6.0.0', '6.1.0'].map((v, i) => {
      const file = join(dir, `${i}.html`);
      writeFileSync(file, `<p>${v}</p>`);
      utimesSync(file, old, old);
      return staticFile(file, dir).etag;
    });
    expect(tags[0]).not.toBe(tags[1]);
  });

  it('adds the version to each kind of import and leaves other text alone', () => {
    const src = "import { a } from './a.js';\nimport {\n  b,\n} from './b.js';\nexport { c } from './c.js';\nconst s = 'from x';\n";
    const out = versionImports(src, '9.9.9');
    for (const f of ['a', 'b', 'c']) expect(out).toContain(`from './${f}.js?v=9.9.9'`);
    expect(out).toContain("const s = 'from x';");
  });

  /** A small copy of the interface: two panels that share core.js. */
  const site = (release: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-static-'));
    writeFileSync(join(dir, 'index.html'), `<link href="/styles.css?v=v${release}" /><script type="module" src="/app.js?v=${release}"></script>`);
    writeFileSync(join(dir, 'app.js'), "import { state } from './core.js';\n");
    writeFileSync(join(dir, 'chat.js'), "import { state } from './core.js';\n");
    writeFileSync(join(dir, 'core.js'), 'export const state = {};\n');
    return dir;
  };
  const sent = (dir: string, name: string, asked?: unknown) => staticFile(join(dir, name), dir, asked).body.toString();

  // The panels showed "emptyTitle" and "emptySub" after an update: app.js and chat.js had each loaded a core.js
  // of their own, because the server wrote its own release into the scripts, not the tag of the request.
  it('gives all scripts of a page the same copy of core.js, whatever release the running process has', () => {
    const dir = site('9.9.9');
    for (const asked of ['6.0.0', '9.9.9', buildTag(dir)]) {
      for (const name of ['app.js', 'chat.js']) expect(sent(dir, name, asked)).toContain(`'./core.js?v=${asked}'`);
    }
  });

  it('names the files in index.html anew as soon as one of them has other content', () => {
    const dir = site('9.9.9');
    const tag = buildTag(dir);
    expect(tag).toMatch(/^[\d.]+-[0-9a-f]{8}$/);
    expect(sent(dir, 'index.html')).toBe(`<link href="/styles.css?v=${tag}" /><script type="module" src="/app.js?v=${tag}"></script>`);
    const core = join(dir, 'core.js');
    const { atime, mtime } = statSync(core);
    writeFileSync(core, 'export const state = [];\n'); // same size, same time: that is how npm replaces a file
    utimesSync(core, atime, mtime);
    expect(buildTag(dir)).not.toBe(tag);
    expect(sent(dir, 'index.html')).toContain(`/app.js?v=${buildTag(dir)}"`);
  });

  it('never writes anything but a plain tag from the address into a script', () => {
    const dir = site('9.9.9');
    for (const bad of ["1';alert(1);'", '1 2', '', 'a'.repeat(65), ['1', '2'], undefined]) {
      expect(sent(dir, 'app.js', bad)).toContain(`'./core.js?v=${buildTag(dir)}'`);
    }
  });

  it('has no version left in the source of a static import', () => {
    for (const f of readdirSync(join(pub, 'js'))) expect(readFileSync(join(pub, 'js', f), 'utf8'), f).not.toMatch(/from '\.\/[^']*\?v=/);
  });
});

describe('an open keyboard', () => {
  const view = (o = {}) => ({ scale: 1, pageTop: 0, height: 895, ...o });
  it('says which part of the window is visible, so that the title bar stays on the screen', () => {
    expect(visibleArea(view({ pageTop: 69, height: 826 }), 895)).toEqual({ top: 69, height: 826 }); // an iPad with a keyboard
    expect(visibleArea(view({ height: 826 }), 895)).toEqual({ top: 0, height: 826 });
  });
  it('changes nothing without a keyboard, with zoom or in an old browser', () => {
    expect(visibleArea(view(), 895)).toBeNull();
    expect(visibleArea(view({ scale: 2, pageTop: 100, height: 447 }), 895)).toBeNull();
    expect(visibleArea(undefined, 895)).toBeNull();
  });
  it('is used by the shell in the wide and in the narrow layout', () => {
    expect(css.match(/^\s*\.shell \{[^}]*\}/gm)?.filter((r) => /height:/.test(r))).toEqual([expect.stringMatching(/height: var\(--app-height, 100dvh\); position: relative; top: var\(--app-top, 0\)/)]);
  });
});

describe('copy buttons', () => {
  it('writes the word on the copy button of a code block and never hides it', () => {
    const html = wrapCodeBlocks(markdown('```python\nprint(1)\n```'), 'Copy code') as string;
    expect(html).toContain('copy-code-label');
    expect(html).toContain('python');
    for (const rule of css.match(/[^{}]*\.(?:copy-code|copy-chat-label|copy-chat-btn)[^{}]*\{[^}]*\}/g) ?? []) expect(rule).not.toMatch(/opacity:\s*0|display:\s*none/);
  });
});

describe('texts and icons', () => {
  const js = (name: string) => readFileSync(join(pub, 'js', name), 'utf8');
  const catalog = (lang: string) => JSON.parse(readFileSync(join(__dirname, '..', 'locales', `${lang}.json`), 'utf8')) as Record<string, unknown>;
  const text = (cat: unknown, key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], cat);

  it('has a real text for every name used in the interface, so that the name itself is never shown', () => {
    const used = new Map<string, string>();
    for (const f of readdirSync(join(pub, 'js'))) for (const m of js(f).matchAll(/\bt\('([\w.-]+)'\)/g)) used.set(m[1]!, f); // a second argument is a text already
    for (const m of readFileSync(join(pub, 'index.html'), 'utf8').matchAll(/data-i18n(?:-\w+)?="([\w.-]+)"/g)) used.set(m[1]!, 'index.html');
    expect(used.size).toBeGreaterThan(300);
    for (const lang of ['en', 'de']) {
      const cat = catalog(lang);
      for (const [key, file] of used) expect(typeof text(cat, key), `${lang} ${key} (${file})`).toBe('string');
      for (const field of PROFILE_FIELDS) expect(text(cat, `proactive.fields.${field}`), field).toMatch(/^[A-ZÄÖÜ]/);
      for (const key of [1, 2, 3, 4].map((n) => `chat.example${n}`)) expect(text(cat, key), `${lang} ${key}`).toMatch(/\w+ \w+ \w+/);
    }
  });

  it('shows the signs of the chat, not words, on its icon buttons', () => {
    const chat = js('chat.js');
    for (const sign of ['🗂', '🔇', '🔊', '🖐', '✦', '⚙', '📎', '🎤', '⧉', '↻', '✎', '👍', '👎']) expect(chat, sign).toContain(sign);
    expect(css).toMatch(/\.msg::before \{\s*content: '✦'/);
    expect(css).toMatch(/\.msg\.user::before \{ content: '🧑'/);
    expect(chat).toContain("placeholder: t('chat.placeholder')");
  });
});

describe('the same look on every system', () => {
  const faces = [...css.matchAll(/@font-face \{ font-family: '([^']+)'; src: url\('\/(fonts\/[\w-]+\.woff2)'\)[^}]*unicode-range: ([^;]+);/g)];
  const covered = (family: string, char: string) => faces.some(([, name, , range]) => name === family && range!.split(', ').some((r) => {
    const [from, to = from] = r.slice(2).split('-');
    return char.codePointAt(0)! >= parseInt(from!, 16) && char.codePointAt(0)! <= parseInt(to!, 16);
  }));

  it('brings its fonts along and names their licences', () => {
    expect(faces.map((f) => f[1])).toEqual(['Mercury Text', 'Mercury Text', 'Mercury Signs', 'Mercury Emoji']);
    for (const [, , file] of faces) expect(readFileSync(join(pub, file!)).subarray(0, 4).toString(), file).toBe('wOF2');
    const licences = readFileSync(join(pub, 'fonts', 'LICENSES.txt'), 'utf8');
    for (const [, , file] of faces) expect(licences).toContain(file!.slice('fonts/'.length));
  });

  it('has a picture of its own for every sign in the interface, so that no system draws another one or none', () => {
    const files = [...readdirSync(join(pub, 'js')).map((f) => join(pub, 'js', f)), join(pub, 'index.html'), join(pub, 'styles.css'), ...['en', 'de'].map((l) => join(__dirname, '..', 'locales', `${l}.json`))];
    const signs = new Set(files.flatMap((f) => readFileSync(f, 'utf8').match(/[\u2190-\u21ff\u2300-\u23ff\u25a0-\u27bf\u2900-\u2bff]|\p{Extended_Pictographic}/gu) ?? []));
    expect(signs.size).toBeGreaterThan(30);
    for (const sign of signs) if (!/[©®™]/.test(sign)) expect(covered('Mercury Signs', sign) || covered('Mercury Emoji', sign) || covered('Mercury Text', sign), `${sign} U+${sign.codePointAt(0)!.toString(16)}`).toBe(true);
  });

  it('draws selection boxes itself and stops an iPhone from enlarging the page', () => {
    expect(css).toMatch(/^select \{[^}]*appearance: none/m);
    expect(css).toContain('@media (hover: none) and (max-width: 760px) { input, select, textarea { font-size: 16px; } }');
  });
});

describe('markdown in answers', () => {
  it('shows emphasis, numbered lists, quotes and headings', () => {
    expect(markdown('West is the _only_ region')).toContain('<em>only</em>');
    expect(markdown('snake_case_name stays')).not.toContain('<em>');
    expect(markdown('1. one\n2. two')).toMatch(/<ol[^>]*>.*<li>one/s);
    expect(markdown('> said')).toContain('<blockquote>');
    expect(markdown('## Title')).toContain('md-h');
  });

  it('turns a file reference into a download link and nothing else into one', () => {
    expect(markdown('[report](attachment:att_abc123)')).toContain('href="/api/attachments/att_abc123"');
    expect(markdown('[x](javascript:alert(1))')).not.toContain('href="javascript');
  });

  it('stays fast on hostile text', () => {
    const start = Date.now();
    for (const s of ['[a'.repeat(20000), '![a](b'.repeat(20000), '_a '.repeat(20000), '- '.repeat(20000)]) markdown(s);
    expect(Date.now() - start).toBeLessThan(4000);
  });
});
