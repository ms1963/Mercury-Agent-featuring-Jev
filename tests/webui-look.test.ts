/** The web interface after its redesign: what was invisible or lost before must stay visible. */
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { staticFile, versionImports } from '../packages/server/src/static-files.js';
// @ts-expect-error browser module without types
import { markdown } from '../packages/server/public/js/markdown.js';
// @ts-expect-error browser module without types
import { icon } from '../packages/server/public/js/ui-helpers.js';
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
      return staticFile(file).etag;
    });
    expect(tags[0]).not.toBe(tags[1]);
  });

  it('adds the version to each kind of import and leaves other text alone', () => {
    const src = "import { a } from './a.js';\nimport {\n  b,\n} from './b.js';\nexport { c } from './c.js';\nconst s = 'from x';\n";
    const out = versionImports(src, '9.9.9');
    for (const f of ['a', 'b', 'c']) expect(out).toContain(`from './${f}.js?v=9.9.9'`);
    expect(out).toContain("const s = 'from x';");
  });

  it('has no version left in the source of a static import', () => {
    for (const f of readdirSync(join(pub, 'js'))) expect(readFileSync(join(pub, 'js', f), 'utf8'), f).not.toMatch(/from '\.\/[^']*\?v=/);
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

describe('icons', () => {
  it('has a picture for every panel in the menu', () => {
    const registry = readFileSync(join(pub, 'js', 'nav-groups.js'), 'utf8');
    const panels = [...registry.matchAll(/panels: \[([^\]]*)\]/g)].flatMap((m) => [...m[1]!.matchAll(/'([a-z]+)'/g)].map((x) => x[1]!));
    expect(panels.length).toBeGreaterThan(15);
    for (const p of panels) expect(icon(p), p).toContain('<svg');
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
