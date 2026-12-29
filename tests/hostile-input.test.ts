/**
 * v6.2.0 (§2cl): text from outside must not be able to stop the server, and a name or an address from
 * outside must not reach more than it is meant to.
 *  - Every reader of web pages, feeds, model answers and commands takes time in proportion to its input.
 *  - A command check cannot be stalled, and it sees `rm -R`, `--recursive` and `--force` too.
 *  - The help pages need no sign-in and serve help pages only.
 *  - An address in another spelling (`/%61pi/...`) counts against the request limit like `/api/...`.
 *  - Setting names cannot lead to the prototype that all objects share.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  assertSafeGitUrl, assessCommand, attribute, decodeEntities, deepMerge, deriveName, deriveSkillName, dropElements, dropSeenItems, elements,
  extractBodyLinks, extractJson, extractUrls, firstElement, gapKey, guessQuality, hardDeny, HelpSystem, installPlugin, interestTopic,
  isFallbackError, parseIndex, parseSchedule, parseTextReact, ProviderError, sanitizeUsername, setPath, slugify, startTags, stripTags,
  summarizeCode, UndoStore, unwrapCdata,
} from '@mercury/core';
import { cleanVersion, diagnoseMiss, extractLinks, extractMainContent, extractSignatures, htmlToText, parseFeed, parseRepoSlug, parseTscOutput } from '@mercury/tools';
import { parseFeedItems } from '@mercury/gateway';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';
import { isTableRule } from '../packages/core/dist/wiki/markdown.js';

const N = 100_000;
const seen = [{ key: 'k', headlines: ['a headline'], urls: ['a.test/1'], hash: 'x' }] as never;
const message = (text: string) => isFallbackError(new Error(text));

/** Input that a careless pattern searches to its end again and again. Each took seconds to minutes before. */
const HOSTILE: Array<[string, () => unknown]> = [
  ['page of unclosed <svg', () => htmlToText('<svg'.repeat(N))],
  ['page of unclosed <script>', () => htmlToText('<script>'.repeat(N))],
  ['page of "<"', () => htmlToText('<'.repeat(N))],
  ['page of line breaks', () => htmlToText('\n'.repeat(N) + 'x')],
  ['main content of <h1', () => extractMainContent('<h1'.repeat(N))],
  ['main content of <nav>', () => extractMainContent('<nav>'.repeat(N))],
  ['links of "<a "', () => extractLinks('<a '.repeat(N), 'https://a.test')],
  ['links of "<a href=x>"', () => extractLinks('<a href="x">'.repeat(N), 'https://a.test')],
  ['feed of "<item "', () => parseFeed('<item '.repeat(N))],
  ['feed of "<item>"', () => parseFeed('<item>'.repeat(N))],
  ['feed of <![CDATA[', () => parseFeed(`<item><title>${'<![CDATA['.repeat(N)}</title></item>`)],
  ['watched feed of "<entry>"', () => parseFeedItems('<entry>'.repeat(N))],
  ['command of "-ff "', () => assessCommand(`rm ${'-ff '.repeat(5000)}x`)],
  ['mode check of "-ff "', () => hardDeny(`rm ${'-ff '.repeat(5000)}x`)],
  ['patch of move lines', () => UndoStore.targets('apply_patch', { patch: `*** Move File: ${' -> '.repeat(N)}` })],
  ['names of dashes', () => [deriveSkillName('-'.repeat(N), []), slugify('-'.repeat(N)), gapKey('_'.repeat(N)), sanitizeUsername(`a${'-.'.repeat(N)}a`)]],
  ['program of blank lines', () => summarizeCode('\n'.repeat(N))],
  ['program of "exec("', () => summarizeCode(`exec(${' '.repeat(N)}`)],
  ['provider message of "model"', () => message('model'.repeat(N))],
  ['provider message of "missing "', () => message('missing '.repeat(N))],
  ['model name', () => guessQuality('llama'.repeat(N))],
  ['model answer of "Thought:"', () => parseTextReact('Thought:'.repeat(N))],
  ['model answer of ``` ', () => extractJson('```'.repeat(N))],
  ['plugin address of "/"', () => deriveName({ type: 'git', location: `https://a.test/b${'/'.repeat(N)}#` })],
  ['skill address', () => { try { assertSafeGitUrl(`ssh://${'a'.repeat(N)}`); } catch { /* refused */ } }],
  ['web address of dots', () => extractUrls(`https://a.test/${'.'.repeat(N)}x`)],
  ['message of blanks', () => dropSeenItems(`# ${' '.repeat(N)}x\nsources${' '.repeat(N)}x`, seen)],
  ['interest', () => interestTopic(`interested in ${'and '.repeat(N)}`)],
  ['schedule', () => parseSchedule(`every ${'a '.repeat(N)}`)],
  ['index page of "["', () => parseIndex('['.repeat(N))],
  ['index page of "[]("', () => parseIndex('[]('.repeat(N / 10))],
  ['page body of "[["', () => extractBodyLinks('[['.repeat(N))],
  ['link title of quotes', () => extractBodyLinks(`[a](b.md ${'"'.repeat(N)})`)],
  ['table line', () => isTableRule(`|${'-'.repeat(N)}${'|-'.repeat(N)}x`)],
  ['version of digits', () => cleanVersion('1'.repeat(N))],
  ['repository address', () => parseRepoSlug(`github.com${':'.repeat(N)}`)],
  ['compiler output', () => parseTscOutput(`a(1,1): error TS1: ${' '.repeat(N)}\r`)],
  ['edit text of blanks', () => diagnoseMiss(' '.repeat(N), 'x')],
  ['program with one long line', () => extractSignatures('a.ts', `class A {\n  ${'a '.repeat(N)}\n}\n${'/'.repeat(N)}`)],
];

describe('text from outside cannot stop the server', () => {
  it.each(HOSTILE)('%s', (_name, read) => {
    const start = performance.now();
    read();
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe('reading HTML and XML', () => {
  it('finds elements up to their end tag, in any case, with blanks in the end tag', () => {
    const page = '<SCRIPT src=a>1<2</script\t\n bar>x<scripts>y</scripts><script>z</script >';
    expect([...elements(page, ['script'])].map((e) => e.inner)).toEqual(['1<2', 'z']);
    expect(dropElements(page, ['script'], '')).toBe('x<scripts>y</scripts>');
  });

  it('keeps the text behind an element that is never closed', () => {
    expect(htmlToText('<p>before</p><svg><p>after</p>')).toBe('before\n after');
  });

  it('takes the first element, start tags and attributes', () => {
    expect(firstElement('<titles>no</titles><title lang="de">Käse</title>', 'title')).toBe('Käse');
    expect([...startTags('<link href="a"/><links/><LINK href="b">', 'link')].map((t) => attribute(t, 'href'))).toEqual(['a', 'b']);
    expect(attribute("<a data-href='no' href='yes'>", 'href')).toBe('yes');
  });

  it('decodes each character once', () => {
    expect(decodeEntities('&amp;lt;b&amp;gt; &lt;b&gt; &#228; &#xE4; &#x110000; &unknown;')).toBe('&lt;b&gt; <b> ä ä &#x110000; &unknown;');
    expect(htmlToText('<p>&amp;lt;script&amp;gt;</p>')).toBe('&lt;script&gt;');
  });

  it('strips tags and unwraps CDATA', () => {
    expect(stripTags('1 <b>2</b> 3 < 4')).toBe('1 2 3 < 4');
    expect(unwrapCdata('a<![CDATA[b]]>c<![CDATA[d')).toBe('abc<![CDATA[d');
  });

  it('reads RSS and Atom', () => {
    const rss = '<rss><item><title><![CDATA[A & B]]></title><link>https://a.test/1</link><pubDate>Mon</pubDate><description>x &lt;b&gt;y&lt;/b&gt;</description></item></rss>';
    expect(parseFeed(rss)).toEqual([{ title: 'A & B', link: 'https://a.test/1', date: 'Mon', summary: 'x <b>y</b>' }]);
    const atom = '<feed><entry><id>7</id><title>T</title><link rel="alternate" href="https://a.test/2?a=1&amp;b=2"/><updated>Tue</updated></entry></feed>';
    expect(parseFeed(atom)[0]).toMatchObject({ title: 'T', link: 'https://a.test/2?a=1&b=2', date: 'Tue' });
    expect(parseFeedItems(atom)).toEqual([{ id: '7', title: 'T', link: 'https://a.test/2?a=1&b=2', summary: '' }]);
  });
});

describe('rewritten readers still read what they read before', () => {
  it('commands: also -R and long options', () => {
    for (const c of ['rm -rf /', 'rm -r -f ~', 'rm -R /', 'rm --recursive --force /', 'rm -rf --no-preserve-root /', 'rm -rf -- /', 'rm -fr ..']) {
      expect(assessCommand(c).level, c).toBe('dangerous');
      expect(hardDeny(c), c).toBeTruthy();
    }
    for (const c of ['rm -r build', 'rm notes.txt', 'rm -i a/b']) expect(hardDeny(c), c).toBeFalsy();
  });

  it('patch headers', () => {
    expect(UndoStore.targets('apply_patch', { patch: '*** Move File: a b.ts -> c.ts\n*** Add File: d.ts\n*** Move to: e.ts' })).toEqual(['a b.ts', 'c.ts', 'd.ts', 'e.ts']);
  });

  it('model answers', () => {
    expect(parseTextReact('Thought: I add.\nAction: calculator\nAction Input: {"expression":"1+1"}')).toMatchObject({ thought: 'I add.', toolCall: { name: 'calculator', arguments: { expression: '1+1' } } });
    expect(parseTextReact('Thought: done\nFinal Answer: 2')).toEqual({ thought: 'done', finalAnswer: '2' });
    expect(extractJson('Here:\n```json\n{"a":[1]}\n```\nand ``` more')).toEqual({ a: [1] });
    expect(extractJson('see {"a":1} ok')).toEqual({ a: 1 });
  });

  it('provider messages', () => {
    for (const t of ['The model x was not found', 'model gone\nmodel y is deprecated', 'missing api_key header', 'no such model', 'Unauthorized']) expect(message(t), t).toBe(true);
    for (const t of ['not found: the model', 'missing\nkey', 'bad request']) expect(message(t), t).toBe(false);
    expect(isFallbackError(new ProviderError('x', 503, false))).toBe(true);
  });

  it('wiki links and tables', () => {
    expect(extractBodyLinks('[a](x.md "A title") [b](<y z.md>) [c](w.md#part) [[Other Page|name]] [d](https://a.test/q.md)')).toEqual(['x', 'y-z', 'w', 'other-page']);
    expect(parseIndex('- [A \\[1\\]](wiki/a.md)')).toMatchObject([{ title: 'A [1]', file: 'a.md' }]);
    for (const l of ['| --- | :-: |', '---|---', '|-|', ' | :-- | ']) expect(isTableRule(l), l).toBe(true);
    for (const l of ['---', '| a | --- |', '| | --- |', '|', '| --- - |']) expect(isTableRule(l), l).toBe(false);
  });

  it('repository addresses, versions, compiler output', () => {
    for (const u of ['git@github.com:o/r.git', 'https://github.com/o/r', 'ssh://git@github.com/o/r.git/', 'https://github.com/o/r/']) expect(parseRepoSlug(u), u).toEqual({ owner: 'o', repo: 'r' });
    expect(parseRepoSlug('https://gitlab.com/o/r')).toBeUndefined();
    expect(cleanVersion('^1.2.3-beta.1')).toBe('1.2.3-beta.1');
    expect(parseTscOutput('a\\b.ts(3,4): error TS2304:  Cannot find name.')).toMatchObject([{ file: 'a/b.ts', line: 3, col: 4, code: 'TS2304', message: 'Cannot find name.' }]);
  });

  it('news messages: the sources line and headlines', () => {
    const body = '**Old headline here** https://a.test/1\n\n**New headline here** https://a.test/2\n\n**Sources:**\n- https://a.test/1';
    const out = dropSeenItems(body, [{ key: 'k', headlines: ['old headline here'], urls: ['a.test/1'], hash: 'x' }] as never);
    expect(out).toMatchObject({ kept: 1, dropped: 1 });
    expect(out.body).toContain('New headline here');
    expect(out.body).not.toContain('Old headline here');
    expect(extractUrls('see https://www.a.test/x/?utm_source=q). and https://a.test/x')).toEqual(['a.test/x']);
  });

  it('git addresses that would run a command or look like an option are refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-plugins-'));
    const calls: string[][] = [];
    const runner = (_c: string, args: string[]) => { calls.push(args); };
    try {
      for (const src of ['git+ext::sh -c id', 'git+--upload-pack=id']) expect(() => installPlugin(dir, src, { name: 'demo', runner } as never), src).toThrow(/refusing git address/);
      expect(calls).toEqual([]);
      expect(() => installPlugin(dir, 'https://a.test/demo.git', { runner } as never)).toThrow(/does not look like a plugin/);
      expect(calls[0]!.slice(0, 3)).toEqual(['clone', '--', 'https://a.test/demo.git']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('names from outside', () => {
  it('a setting name cannot change the prototype of all objects', () => {
    for (const path of ['__proto__.polluted', 'a.constructor.prototype.polluted', 'a.prototype']) expect(() => setPath({}, path, 1), path).toThrow(/not a setting/);
    const merged = deepMerge({ a: 1 }, JSON.parse('{"__proto__":{"polluted":1},"b":2}') as never);
    expect(merged).toEqual({ a: 1, b: 2 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a help page is only read from the help folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'mercury-help-'));
    try {
      mkdirSync(join(root, 'help', 'de'), { recursive: true });
      mkdirSync(join(root, 'private'));
      writeFileSync(join(root, 'help', 'start.md'), 'English');
      writeFileSync(join(root, 'help', 'de', 'start.md'), 'Deutsch');
      writeFileSync(join(root, 'private', 'notes.md'), 'PRIVATE');
      writeFileSync(join(root, 'private', 'start.md'), 'PRIVATE');
      const help = new HelpSystem([join(root, 'help')]);
      expect(help.get('start', 'de')).toBe('Deutsch');
      expect(help.get('start', 'fr')).toBe('English');
      for (const locale of ['../../private', '../private', '..', '/etc', 'de/../../private', 'de\0']) {
        expect(help.get('notes', locale), locale).toBeUndefined();
        expect(help.get('start', locale), locale).toBe('English');
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('over HTTP', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  const routes: string[] = [];

  beforeAll(async () => {
    ctx = await makeMercury({ server: { rateLimit: { windowMs: 600_000, max: 5 } } });
    app = await createServer(ctx.m);
    await app.ready();
    routes.push(...app.printRoutes({ commonPrefix: false }).split('\n'));
  });
  afterAll(async () => {
    await app.close();
    await ctx.close();
  });
  const get = (url: string, ip: string) => app.inject({ method: 'GET', url, remoteAddress: ip });

  it('serves no file outside the help folder to a visitor without sign-in', async () => {
    const page = await get('/api/help?topic=brainstorm&locale=../../personalities', '10.1.0.1');
    expect(page.json()).toEqual({ topic: 'brainstorm', content: 'Topic not found.' });
  });

  it('counts an address in another spelling against the request limit', async () => {
    expect(routes.length).toBeGreaterThan(50);
    for (const [ip, url] of [['10.1.0.2', '/api/i18n'], ['10.1.0.3', '/%61pi/i18n'], ['10.1.0.4', '/a%70%69/i18n']] as const) {
      const codes: number[] = [];
      for (let i = 0; i < 7; i++) codes.push((await get(url, ip)).statusCode);
      expect(codes, url).toEqual([200, 200, 200, 200, 200, 429, 429]);
    }
  });

  it('never lets answers of the API into a cache, in any spelling', async () => {
    for (const url of ['/api/i18n', '/%61pi/i18n']) expect((await get(url, '10.1.0.5')).headers['cache-control'], url).toBe('no-store');
  });

  it('refuses settings that are no settings', async () => {
    const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'root', password: 'long-enough-passphrase-1' }, remoteAddress: '10.1.0.6' });
    const headers = { authorization: `Bearer ${(reg.json() as { token: string }).token}` };
    const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/adapters/settings', headers, payload: payload as never, remoteAddress: '10.1.0.7' });
    for (const name of ['__proto__', 'constructor']) expect((await post({ scope: 'gateway', name, settings: { polluted: 1 } })).statusCode, name).toBe(404);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object as unknown as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('one hook limits every route of the API', () => {
  it('no route under /api is registered outside of it', () => {
    // The code scan reports each route without a limiter of its own; the limit sits in one onRequest hook,
    // which Fastify runs for every route that is registered after it.
    const src = readFileSync('packages/server/src/http.ts', 'utf8');
    const hook = src.indexOf("app.addHook('onRequest'");
    expect(hook).toBeGreaterThan(0);
    const first = src.search(/app\.(?:get|post|put|patch|delete|route)\(|register\w+Routes\(app/);
    expect(first).toBeGreaterThan(hook);
  });
});
