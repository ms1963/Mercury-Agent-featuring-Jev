/**
 * A wiki page never loses what it says, whatever a model proposes: tests of the merge, of long sources
 * that are read in parts, and of the page files. The language model is a fake in this file; nothing here
 * needs a network.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WikiFormatError, WikiService, applyEdit, createWikiLlm, mergeAppend, mergeContent, type WikiLlm, type WikiSynthesisInput, type WikiSynthesizedPage } from '@mercury/core';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mercury-wiki-content-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function llmOf(synthesize: (input: WikiSynthesisInput) => WikiSynthesizedPage[] | Promise<WikiSynthesizedPage[]>, over: Partial<WikiLlm> = {}): WikiLlm {
  return { synthesize: async (i) => synthesize(i), answer: async () => 'answer', detectContradictions: async () => [], ...over };
}

/** A page file as a person would write it. */
function putPage(dir: string, file: string, body: string, head = `title: ${file.replace(/\.md$/, '')}`): void {
  mkdirSync(join(dir, 'wiki'), { recursive: true });
  writeFileSync(join(dir, 'wiki', file), `---\n${head}\n---\n\n${body}\n`, 'utf8');
}

/** Lines of `a` that are not in `b` in the same order. */
function lostLines(a: string, b: string): string[] {
  const lines = b.split(/\r?\n/);
  const lost: string[] = [];
  let at = 0;
  for (const l of a.split(/\r?\n/)) {
    if (!l.trim()) continue;
    const i = lines.indexOf(l, at);
    if (i < 0) lost.push(l);
    else at = i + 1;
  }
  return lost;
}

const PAGE = [
  '# Harbour project',
  '',
  'The harbour project renews the quay of Osterby.',
  '',
  '## People',
  '- **Lead:** Mira Tellmann',
  '- Survey: Jonas Aldag',
  '  - deputy: Ruth Kern',
  '',
  '## Budget',
  '| Item | Amount |',
  '| --- | --- |',
  '| Steel | 41,000 EUR |',
  '| Divers | 9,500 EUR |',
  '',
  '## Steps',
  '1. Survey',
  '2. Piling',
  '',
  '## Commands',
  '```sh',
  '# not a heading',
  'dredge --depth 7',
  '```',
].join('\n');

describe('adding text to a page', () => {
  it('puts new entries into the section, the list and the table they belong to', () => {
    const add = ['## People', '- Diving: Ole Brandt', '', '## Budget', '| Item | Amount |', '| --- | --- |', '| Steel | 41,000 EUR |', '| Paint | 1,200 EUR |', '', '## Steps', '1. Inspection'].join('\n');
    const { body, changed } = mergeAppend(PAGE, add, 'Harbour project');
    expect(changed).toBe(true);
    expect(lostLines(PAGE, body)).toEqual([]);
    expect(body).toContain('  - deputy: Ruth Kern\n- Diving: Ole Brandt\n');
    expect(body).toContain('| Divers | 9,500 EUR |\n| Paint | 1,200 EUR |\n');
    expect(body).toContain('2. Piling\n3. Inspection\n');
    expect(body.match(/\| Steel \|/g)).toHaveLength(1);
    expect(body.match(/^## /gm)).toHaveLength(4);
  });

  it('adds nothing that the page already says', () => {
    expect(mergeAppend(PAGE, PAGE, 'Harbour project')).toEqual({ body: PAGE, changed: false });
    expect(mergeAppend(PAGE, '## People\n* Lead: Mira Tellmann.\n', 'Harbour project').changed).toBe(false);
    expect(mergeAppend(PAGE, 'The harbour project renews the quay of Osterby.', 'Harbour project').changed).toBe(false);
  });

  it('creates a missing section below its parent and keeps the other sections where they are', () => {
    const { body } = mergeAppend(PAGE, '## Budget\n### Reserve\nThe reserve is 6,000 EUR.\n\n## Risks\n- Ice in January', 'Harbour project');
    expect(lostLines(PAGE, body)).toEqual([]);
    expect(body.indexOf('### Reserve')).toBeGreaterThan(body.indexOf('| Divers |'));
    expect(body.indexOf('### Reserve')).toBeLessThan(body.indexOf('## Steps'));
    expect(body.trimEnd().endsWith('## Risks\n\n- Ice in January')).toBe(true);
  });

  it('closes a code block that was left open, so new text does not end up inside it', () => {
    const open = '# Notes\n\n```\nraw log';
    const { body } = mergeAppend(open, '## Result\nThe pump works.', 'Notes');
    expect(body.trimEnd()).toBe('# Notes\n\n```\nraw log\n```\n\n## Result\n\nThe pump works.');
  });

  it('leaves the tabs of a code block alone', () => {
    const add = '## Build\n```make\nall:\n\tcc -o pump pump.c\n```';
    const { body } = mergeAppend(PAGE, add, 'Harbour project');
    expect(body).toContain('all:\n\tcc -o pump pump.c\n```');
    expect(mergeAppend(body, add, 'Harbour project').changed).toBe(false);
  });

  it('keeps Windows line ends', () => {
    const { body } = mergeAppend('# A\r\n\r\n- one\r\n', '- two', 'A');
    expect(body).toBe('# A\r\n\r\n- one\r\n- two\r\n');
  });

  it('does not take over the placeholders of a model as text', () => {
    for (const filler of ['...', '…', '[… unchanged …]', '(rest of the page unchanged)', '<!-- existing content -->...', 'The rest of the page remains unchanged.']) {
      const { body } = mergeAppend(PAGE, `${filler}\n\n## Steps\n- Handover`, 'Harbour project');
      expect(body, filler).toContain('Handover');
      if (filler !== '<!-- existing content -->...') expect(body, filler).not.toContain(filler);
    }
    // Ordinary sentences with these words are text.
    expect(mergeAppend(PAGE, 'The price stays the same as before the storm.', 'Harbour project').body).toContain('same as before the storm');
  });

  it('never loses a line, whatever is added (2,000 random pages and additions)', () => {
    let seed = 20261227;
    const rnd = (n: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
    const word = ['anchor', 'quay', 'Müller', 'pump', 'steel', '7,5 t', 'Straße', 'plan', 'ice', '船', 'x|y'];
    const text = (): string => Array.from({ length: 1 + rnd(5) }, () => pick(word)).join(' ');
    const chunk = (): string =>
      pick([
        () => text(),
        () => `${text()}\n${text()}`,
        () => `- ${text()}\n- ${text()}\n  - ${text()}`,
        () => `- ${text()}\n\n  ${text()}\n- ${text()}`,
        () => `1. ${text()}\n2. ${text()}`,
        () => `| a | b |\n|---|---|\n| ${pick(word)} | ${rnd(9)} |\n| ${pick(word)} | ${rnd(9)} |`,
        () => `\`\`\`\n${text()}\n# ${text()}\n\`\`\``,
        () => `~~~\n${text()}`,
        () => `# ${pick(word)}`,
        () => `## ${pick(word)}`,
        () => `### ${pick(word)}`,
        () => '---',
        () => `> ${text()}\n> ${text()}`,
        () => `* * *\n${text()}`,
        () => `\t- ${text()}`,
        () => '...',
      ])();
    const page = (): string => Array.from({ length: 1 + rnd(8) }, chunk).join(pick(['\n', '\n\n']));
    for (let i = 0; i < 2_000; i++) {
      const before = page();
      const more = page();
      const title = pick(word);
      const added = mergeAppend(before, more, title);
      expect(lostLines(before, added.body), `mergeAppend\n${before}\n<<<\n${more}`).toEqual([]);
      expect(mergeAppend(added.body, more, title).changed, `second time\n${before}\n<<<\n${more}`).toBe(false);
    }
  });
});

describe('a complete new version of a page', () => {
  it('is taken over when it still says everything', () => {
    const next = PAGE.replace('- Survey: Jonas Aldag', '- Survey: Jonas Aldag (until May)').replace('| Divers | 9,500 EUR |', '| Divers | 9,500 EUR |\n| Paint | 1,200 EUR |');
    expect(mergeContent(PAGE, next, 'Harbour project').body).toBe(next);
  });

  it('loses nothing when the model left parts out, and still brings its new text', () => {
    const next = ['# Harbour project', '', 'Renewal of the quay.', '', '## People', '- Lead: Mira Tellmann', '- Diving: Ole Brandt', '', '[… unchanged …]'].join('\n');
    const { body } = mergeContent(PAGE, next, 'Harbour project');
    expect(lostLines(PAGE, body)).toEqual([]);
    expect(body).toContain('- Diving: Ole Brandt');
    expect(body).not.toContain('unchanged');
  });

  it('notices a list entry that moved below another person and a number that changed', () => {
    for (const next of [PAGE.replace('  - deputy: Ruth Kern\n', '').replace('- **Lead:** Mira Tellmann', '- **Lead:** Mira Tellmann\n  - deputy: Ruth Kern'), PAGE.replace('41,000', '47,000')]) {
      expect(lostLines(PAGE, mergeContent(PAGE, next, 'Harbour project').body)).toEqual([]);
    }
  });
});

describe('changing a statement', () => {
  const edit = (find: string, replace: string, body = PAGE) => applyEdit(body, find, replace, 'Harbour project');

  it('takes over a new wording that names the former value', () => {
    const r = edit('- **Lead:** Mira Tellmann', '- **Lead:** Tom Reiss (formerly Mira Tellmann)');
    expect(r.outcome).toBe('applied');
    expect(r.body).toContain('- **Lead:** Tom Reiss (formerly Mira Tellmann)\n- Survey');
  });

  it('adds the former value when the model dropped it', () => {
    expect(edit('Mira Tellmann', 'Tom Reiss').body).toContain('- **Lead:** Tom Reiss (formerly: **Lead:** Mira Tellmann)');
    expect(edit('| Steel | 41,000 EUR |', '| Steel | 47,000 EUR |').body).toContain('| Steel | 47,000 EUR (formerly: Steel / 41,000 EUR) |');
  });

  it('does not accept a statement that was turned around', () => {
    const r = edit('Smoking is allowed on deck.', 'Smoking is not allowed on deck.', 'Smoking is allowed on deck.');
    expect(r.body).toBe('Smoking is not allowed on deck. (formerly: Smoking is allowed on deck.)');
  });

  it('keeps the old code block next to the new one', () => {
    const r = edit('dredge --depth 7', 'dredge --depth 9');
    expect(r.body).toContain('dredge --depth 7\n```\n\nNewer version of the block above:\n\n```sh\n# not a heading\ndredge --depth 9\n```');
  });

  it('adds the text when the passage cannot be found, and ignores a change that only deletes', () => {
    expect(edit('This is not on the page', 'The quay opens on 4 May.')).toMatchObject({ outcome: 'added' });
    expect(edit('Mira Tellmann', '')).toEqual({ body: PAGE, changed: false, outcome: 'ignored' });
  });
});

describe('ingesting into an existing wiki', () => {
  it('extends the page, keeps the version before it, and records both sources', async () => {
    const dir = tmp();
    const replies: WikiSynthesizedPage[][] = [
      [{ slug: 'harbour', title: 'Harbour', content: '## People\n- Lead: Mira Tellmann' }],
      [{ slug: 'harbour', title: 'Harbour', append: '## People\n- Diving: Ole Brandt', edits: [{ find: 'Lead: Mira Tellmann', replace: 'Lead: Tom Reiss' }] }],
    ];
    const svc = new WikiService({ dir, llm: llmOf(() => replies.shift()!) });
    await svc.ingest('first', { asText: true, name: 'a.txt' });
    const res = await svc.ingest('second', { asText: true, name: 'b.txt' });
    expect(res).toMatchObject({ created: [], updated: ['harbour'] });
    expect(res.warnings).toBeUndefined();
    const page = (await svc.readPage('harbour'))!;
    expect(page.body.trim()).toBe('## People\n- Lead: Tom Reiss (formerly: Lead: Mira Tellmann)\n- Diving: Ole Brandt');
    expect(page.sources).toEqual(['raw/a.txt', 'raw/b.txt']);
    const kept = readdirSync(join(dir, 'history', 'harbour'));
    expect(kept).toHaveLength(1);
    expect(readFileSync(join(dir, 'history', 'harbour', kept[0]!), 'utf8')).toContain('- Lead: Mira Tellmann');
    // The previous versions are not pages.
    expect((await svc.status()).pages).toBe(1);
  });

  it('says which change was not carried out', async () => {
    const dir = tmp();
    putPage(dir, 'harbour.md', PAGE);
    const svc = new WikiService({ dir, llm: llmOf(() => [{ slug: 'harbour', edits: [{ find: '- Survey: Jonas Aldag', replace: '' }] }]) });
    const res = await svc.ingest('x', { asText: true });
    expect(res.warnings).toEqual([expect.stringContaining('a change to "harbour" was not carried out')]);
    expect((await svc.readPage('harbour'))!.body.trim()).toBe(PAGE);
  });

  it('changes nothing about a page written by hand except what is added', async () => {
    const dir = tmp();
    putPage(dir, 'Über uns.md', '# Über uns\n\nSeit 1998.', 'title: Über uns\nowner: Kai\ntags: [firma]');
    const svc = new WikiService({ dir, llm: llmOf((i) => [{ slug: i.existingPages[0]!.slug, append: 'Sitz ist Osterby.' }]) });
    await svc.ingest('x', { asText: true });
    expect(readdirSync(join(dir, 'wiki'))).toEqual(['Über uns.md']);
    const file = readFileSync(join(dir, 'wiki', 'Über uns.md'), 'utf8');
    expect(file).toContain('owner: Kai');
    expect(file).toContain('tags:');
    expect(file).toContain('# Über uns\n\nSeit 1998.\n\nSitz ist Osterby.');
  });

  it('gives names without Latin letters a page each', async () => {
    const dir = tmp();
    const svc = new WikiService({ dir, llm: llmOf(() => [{ slug: '船舶', title: '船舶', content: '港' }, { slug: '予算', title: '予算', content: '金' }, { slug: 'Übergabe', title: 'Übergabe', content: 'Am 4. Mai.' }]) });
    const res = await svc.ingest('x', { asText: true });
    expect(new Set(res.created).size).toBe(3);
    expect(res.created).toContain('uebergabe');
    expect((await svc.readPages()).map((p) => p.title).sort()).toEqual(['Übergabe', '予算', '船舶'].sort());
  });

  it('keeps every page when several sources arrive at the same time', async () => {
    const dir = tmp();
    const make = (): WikiService => new WikiService({ dir, llm: llmOf((i) => [{ slug: 'shared', title: 'Shared', append: `- fact of ${i.sourceText}` }]) });
    // Two services on one directory behave like two processes.
    const services = [make(), make()];
    const done = await Promise.all(Array.from({ length: 12 }, (_, i) => services[i % 2]!.ingest(`source ${i}`, { asText: true, name: 'note.txt' })));
    expect(new Set(done.map((r) => r.source)).size).toBe(12);
    const page = (await services[0]!.readPage('shared'))!;
    for (let i = 0; i < 12; i++) expect(page.body).toContain(`- fact of source ${i}`);
    expect(page.sources).toHaveLength(12);
    expect(existsSync(join(dir, '.wiki-lock'))).toBe(false);
  });
});

describe('long sources', () => {
  const long = Array.from({ length: 400 }, (_, i) => `Fact ${i}: berth ${i} is ${i * 3} metres long and was last checked by inspector number ${i}.`).join('\n');
  /** Records the facts it is shown, as a model that reads everything would. */
  const reader = (input: WikiSynthesisInput): WikiSynthesizedPage[] => [{ slug: 'berths', title: 'Berths', append: [...input.sourceText.matchAll(/Fact \d+: berth \d+/g)].map((m) => `- ${m[0]}`).join('\n') }];

  it('are read to their end', async () => {
    const seen: number[] = [];
    const svc = new WikiService({
      dir: tmp(),
      llm: llmOf((i) => {
        seen.push(i.part!.index);
        expect(i.sourceText.length).toBeLessThanOrEqual(12_000);
        return reader(i);
      }),
    });
    const res = await svc.ingest(long, { asText: true });
    expect(res.warnings).toBeUndefined();
    expect(seen).toEqual([1, 2, 3]);
    const body = (await svc.readPage('berths'))!.body;
    for (let i = 0; i < 400; i++) expect(body).toContain(`- Fact ${i}: berth ${i}`);
  });

  it('are read in smaller parts when the reply of the model was cut off', async () => {
    const svc = new WikiService({
      dir: tmp(),
      llm: llmOf((i) => {
        if (i.sourceText.length > 5_000) throw new WikiFormatError('the reply of the model was cut off');
        return reader(i);
      }),
    });
    const res = await svc.ingest(long, { asText: true });
    expect(res.warnings).toBeUndefined();
    const body = (await svc.readPage('berths'))!.body;
    for (let i = 0; i < 400; i++) expect(body).toContain(`- Fact ${i}: berth ${i}`);
  });

  it('name the part that could not be read', async () => {
    const svc = new WikiService({
      dir: tmp(),
      llm: llmOf((i) => {
        if (i.sourceText.includes('Fact 200:')) throw new WikiFormatError('unreadable');
        return reader(i);
      }),
    });
    const res = await svc.ingest(long, { asText: true });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings![0]).toMatch(/is not in the wiki \(unreadable\)\. It begins with: Fact 1\d\d/);
    const body = (await svc.readPage('berths'))!.body;
    expect(body).toContain('- Fact 0: berth 0');
    expect(body).toContain('- Fact 399: berth 399');
  });

  it('report an error, and what is already written, when the provider fails on the way', async () => {
    let calls = 0;
    const svc = new WikiService({
      dir: tmp(),
      llm: llmOf((i) => {
        if (++calls === 2) throw new Error('429 rate limit');
        return reader(i);
      }),
    });
    await expect(svc.ingest(long, { asText: true })).rejects.toThrow(/read only in part: 429 rate limit\. Already written: berths/);
    expect((await svc.readPage('berths'))!.body).toContain('- Fact 0: berth 0');
  });

  it('refuses sources without text', async () => {
    const svc = new WikiService({ dir: tmp(), llm: llmOf(reader) });
    await expect(svc.ingest('  \n', { asText: true })).rejects.toThrow('the source is empty');
    await expect(svc.ingest('PK\u0003\u0004\u0000\u0000\u0000', { asText: true })).rejects.toThrow('not a text file');
  });
});

describe('reading the reply of a model', () => {
  const input: WikiSynthesisInput = { sourceRef: 'raw/a.txt', sourceText: 'x', existingPages: [] };
  const reply = (content: string, finishReason?: string) => createWikiLlm(async () => ({ content, finishReason })).synthesize(input);

  it('accepts JSON with or without a fence around it', async () => {
    const json = '{"pages":[{"slug":"a","title":"A","content":"text"}]}';
    for (const c of [json, `\`\`\`json\n${json}\n\`\`\``, `Here it is:\n${json}`]) expect(await reply(c)).toMatchObject([{ slug: 'a', content: 'text' }]);
    expect(await reply('{"pages":[]}')).toEqual([]);
  });

  it('treats a cut-off or unreadable reply as an error, not as "nothing new"', async () => {
    await expect(reply('{"pages":[{"slug":"a","content":"te', 'length')).rejects.toThrow(WikiFormatError);
    await expect(reply('{"pages":[]}', 'max_tokens')).rejects.toThrow('cut off');
    await expect(reply('I have updated the page.')).rejects.toThrow(WikiFormatError);
    await expect(reply('{"pages":[{"title":""}]}')).rejects.toThrow('no usable page');
  });

  it('shows the model the whole page it is about to extend', async () => {
    let shown = '';
    const page = { slug: 'harbour', title: 'Harbour', sources: [], content: `${'Filler line about nothing.\n'.repeat(120)}\nThe last line names Ruth Kern.` };
    await createWikiLlm(async (_s, user) => {
      shown = user;
      return { content: '{"pages":[]}' };
    }).synthesize({ ...input, existingPages: [page] });
    expect(shown).toContain('The last line names Ruth Kern.');
  });
});
