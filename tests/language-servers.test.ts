/** v6.8.0 (GAPS §2cv): language servers for work on code: lookup, rename, errors after a change. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deepMerge, localRunFolder, type CodeMode, type ToolContext } from '@mercury/core';
import { directToolContext, installServer, missingServers, serverStates, type Mercury } from '@mercury/runtime';
import { findProgram, languageServers, LanguageServers, searchPath } from '@mercury/tools';
import { editedText, spotsOf } from '../packages/tools/src/builtin/language.js';
import { rootFor } from '../packages/tools/src/lsp/languages.js';
import { makeMercury } from './helpers.js';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), 'helpers', 'toy-language-server.mjs');
const dirs: string[] = [];
const temp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-lsp-')));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('names in a text', () => {
  const where = (text: string, name: string, line?: number) => spotsOf('f', text, name, line).map((s) => `${s.position.line}:${s.position.character}:${s.rank}`);
  it('puts the definition before uses, and uses before comments', () => {
    expect(where('// save it\nsave();\nfunction save() {}\n', 'save')).toEqual(['2:9:0', '1:0:1', '0:3:2']);
    expect(where('x = add(1);\nint add(int a);\n', 'add')).toEqual(['1:4:0', '0:4:1']);
    expect(where('return save(x);\n', 'save')).toEqual(['0:7:1']);
    expect(where('unsaved $save save\n', 'save')).toEqual(['0:14:1']);
  });
  it('finds the method of the class that is named', () => {
    const text = 'class A {\n  save(): void {\n  }\n}\nclass B {\n  save(): void {\n  }\n}\n';
    expect(where(text, 'B.save')[0]).toBe('5:2:0');
    expect(where(text, 'A.save')[0]).toBe('1:2:0');
    expect(where('func (a A) Run() {\n}\nfunc (b B) Run() {\n}\n', 'B.Run')[0]).toBe('2:11:0');
  });
  it('looks only at the line that is named', () => {
    expect(where('save\nsave\n', 'save', 2)).toEqual(['1:0:1']);
    expect(where('save\n', 'save', 9)).toEqual([]);
  });
  it('makes edits from the end, whatever their order', () => {
    const at = (line: number, a: number, b: number, newText: string) => ({ range: { start: { line, character: a }, end: { line, character: b } }, newText });
    expect(editedText('ab ab\nab', [at(0, 0, 2, 'long'), at(1, 0, 2, 'x'), at(0, 3, 5, '')])).toBe('long \nx');
    expect(editedText('a', [at(0, 0, 99, 'b'), at(7, 0, 0, '!')])).toBe('b!');
  });
});

describe('which server', () => {
  it('takes the settings of the user', () => {
    expect(languageServers({ python: { enabled: false } }).map((s) => s.id)).not.toContain('python');
    expect(languageServers({ go: { command: ['my-gopls', '-x'] } }).find((s) => s.id === 'go')!.commands).toEqual([['my-gopls', '-x']]);
    const own = languageServers({ ruby: { command: ['ruby-lsp'], extensions: ['.RB'] }, half: { command: ['x'] } });
    expect(own[0]).toMatchObject({ id: 'ruby', files: { rb: 'rb' } });
    expect(own.some((s) => s.id === 'half')).toBe(false);
  });
  it('starts in the topmost folder of the project that belongs to it', () => {
    const d = temp();
    mkdirSync(join(d, 'svc/inner'), { recursive: true });
    const go = languageServers().find((s) => s.id === 'go')!;
    expect(rootFor(go, join(d, 'svc/inner/a.go'), d)).toBe(d);
    writeFileSync(join(d, 'svc/inner/go.mod'), '');
    expect(rootFor(go, join(d, 'svc/inner/a.go'), d)).toBe(join(d, 'svc/inner'));
    writeFileSync(join(d, 'svc/go.mod'), '');
    expect(rootFor(go, join(d, 'svc/inner/a.go'), d)).toBe(join(d, 'svc'));
  });
  it('is found in the folder of Mercury first, and reported when it is missing', async () => {
    const kit = temp();
    const bin = join(kit, 'language-servers/node_modules/.bin');
    mkdirSync(bin, { recursive: true });
    const other = temp();
    for (const p of [join(bin, 'pylsp'), join(other, 'pylsp')]) writeFileSync(p, '');
    expect(findProgram('pylsp', join(kit, 'language-servers'), other)).toBe(join(bin, 'pylsp'));
    expect(findProgram('nothing', kit, other)).toBeUndefined();
    expect(searchPath(other, '/a')).toMatch(/^\/a(:|$)/);
    expect(serverStates(kit).find((s) => s.server.id === 'python')!.program).toBe(join(bin, 'pylsp'));

    const project = temp();
    const own = { toy: { command: ['no-such-server'], extensions: ['toy'] } };
    for (const n of ['a.toy', 'b.toy', 'c.py']) writeFileSync(join(project, n), '');
    expect(missingServers(project, kit, own).map((s) => s.id)).toEqual(['toy']);
    writeFileSync(join(project, 'b.toy'), '');
    for (let i = 0; i < 12; i++) writeFileSync(join(project, `m${i}.py`), '');
    expect(missingServers(project, kit, own)).toEqual([]); // two files among many are not the language of a project
    await expect(installServer(languageServers().find((s) => s.id === 'java')!, kit)).rejects.toThrow('does not install the language server for Java itself');
  });
});

describe('tools', () => {
  let c: Awaited<ReturnType<typeof makeMercury>>;
  let m: Mercury;
  let dir: string;
  let log: string;
  const start = async (over: Record<string, unknown> = {}, how = '') => {
    if (c) await c.close();
    log = join(temp(), 'log');
    writeFileSync(log, '');
    const servers = { toy: { command: [process.execPath, SERVER, log, how], extensions: ['toy'] } };
    c = await makeMercury(deepMerge({ tools: { codeMode: { languageServers: { servers } } } }, over));
    m = c.m;
    m.users.register('ann', 'a-long-password-1');
  };
  const asked = () => readFileSync(log, 'utf8').trim().split('\n');
  const file = (name: string, text: string) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  };
  const text = (name: string) => readFileSync(join(dir, name), 'utf8');
  const context = (mode: CodeMode | null = 'auto', runId = 'run_1'): ToolContext => {
    const ctx = directToolContext(m, m.principalFor(), 'cli', localRunFolder(dir, c.dir)!);
    return Object.assign(ctx, { runId, sessionId: 's1', ...(mode ? { code: { mode } } : {}) });
  };
  const call = async (name: string, args: object, ctx = context()) => {
    const tool = m.tools.get(name)!;
    const r = await tool.execute(args as never, ctx);
    return typeof r === 'string' ? r : r.content;
  };
  const edit = async (path: string, old_text: string, new_text: string, ctx = context()) => {
    await call('read_file', { path }, ctx);
    return call('edit_file', { path, old_text, new_text }, ctx);
  };
  const pool = () => m.services.extra.languageServers as LanguageServers;

  beforeEach(async () => {
    dir = temp();
    c = undefined as never;
    await start();
    file('a.toy', 'def save\nsave\n# save\n');
    file('sub/b.toy', 'call save\ndef other\n');
  });
  afterEach(() => c.close());

  it('finds definition and uses, also in files that were changed since', async () => {
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save' })).toBe('OK: definition of save\na.toy:1\n    1| def save');
    expect(await call('code_lookup', { operation: 'references', symbol: 'save' })).toBe('OK: save: 4 line(s) in 2 file(s), its definition included\na.toy:1: def save\na.toy:2: save\na.toy:3: # save\nsub/b.toy:1: call save');
    file('sub/b.toy', 'def other\nx\nsave save\n');
    file('c.toy', 'save\n');
    expect(await call('code_lookup', { operation: 'references', symbol: 'save' })).toContain('5 line(s) in 3 file(s)');
    rmSync(join(dir, 'c.toy'));
    expect(await call('code_lookup', { operation: 'references', symbol: 'save', path: 'a.toy', line: 2 })).toContain('4 line(s) in 2 file(s)');
    // No call hierarchy in this server: the uses are the next best answer.
    expect(await call('code_lookup', { operation: 'callers', symbol: 'other' })).toContain('other: 1 line(s)');
    expect(await call('code_lookup', { operation: 'type', symbol: 'other' })).toContain('toy other');
    expect(await call('code_lookup', { operation: 'symbols', path: 'sub/b.toy' })).toContain('1: function other');
    expect(await call('code_lookup', { operation: 'symbols', symbol: 'sav' })).toBe('OK: 1 symbol(s) like "sav"\na.toy:1: function save');
    expect(asked().filter((l) => l.startsWith('start'))).toHaveLength(1);
    expect(pool().list()).toEqual([{ id: 'toy', name: 'toy', root: dir }]);
  });

  it('says what it does not know', async () => {
    file('b.toy', 'def save\n');
    expect(await call('code_lookup', { operation: 'references', symbol: 'save' })).toMatch(/^PARTIAL: 2 things have the name "save"/);
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save' })).toContain('2 definitions of save');
    expect(await call('code_lookup', { operation: 'definition', symbol: 'nowhere' })).toContain('is in no source file of the project');
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save', path: 'none.toy' })).toContain('file not found: none.toy');
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save', path: 'a.toy', line: 9 })).toContain('"save" is not on line 9 of a.toy');
    expect(await call('code_lookup', { operation: 'definition' })).toContain('symbol is missing');
    file('x.txt', 'save\n');
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save', path: 'x.txt' })).toContain('no language server for this kind of file. Use search_files instead.');
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save', path: '../../x.toy' })).toMatch(/^ERROR/);
  });

  it('gives a server nothing of the secrets of Mercury', async () => {
    vi.stubEnv('TOY_SECRET', 'hidden');
    await call('code_lookup', { operation: 'definition', symbol: 'save' });
    expect(asked()[0]).toBe(`start ${dir} secret=`);
    vi.unstubAllEnvs();
  });

  it('renames in all files, and can be taken back', async () => {
    const tool = m.tools.get('code_rename')!;
    const ctx = context('ask');
    const preview = await tool.preview!({ symbol: 'save', new_name: 'keep' } as never, ctx);
    expect(preview!.map((p) => [p.path, p.added, p.removed])).toEqual([['a.toy', 3, 3], ['sub/b.toy', 1, 1]]);
    expect(text('a.toy')).toBe('def save\nsave\n# save\n');
    file('notes.md', 'about save\n');
    expect(await call('code_rename', { symbol: 'save', new_name: 'keep' }, ctx)).toBe(
      'OK: renamed save to keep: 4 line(s) in 2 file(s)\nM a.toy (3 line(s))\nM sub/b.toy (1 line(s))\n\nThe old name is still in (comments, texts, other things with this name):\nnotes.md:1: about save',
    );
    expect(text('a.toy')).toBe('def keep\nkeep\n# keep\n');
    expect(m.checkpoints.changes('s1', { within: dir }).map((f) => f.path)).toEqual(['a.toy', 'sub/b.toy']);
    m.checkpoints.rollback(undefined, 's1');
    expect(text('sub/b.toy')).toBe('call save\ndef other\n');
  });

  it('changes nothing when one part of a rename is not possible', async () => {
    for (const [new_name, why] of [['outside', /\(no files changed\)/], ['refused', /this name is reserved.*\(no files changed\)/], ['two words', /cannot be a name/]] as const) {
      expect(await call('code_rename', { symbol: 'save', new_name })).toMatch(why);
      expect(text('a.toy')).toBe('def save\nsave\n# save\n');
    }
  });

  it('reports the errors a change brings, not the ones that were there', async () => {
    file('old.toy', 'BAD\n');
    expect(await edit('a.toy', '# save', 'BAD')).toContain('[language server]\na.toy has 1 error(s) now:\n  a.toy:3:1 error T1 this is bad');
    // Seen once, an old error is not a new one.
    await call('diagnostics', { paths: ['old.toy'] });
    expect(await edit('old.toy', 'BAD', 'BAD\nfine')).not.toContain('[language server]');
    expect(await edit('old.toy', 'fine', 'BAD')).toContain('old.toy has 1 new error(s) now:');
    const patch = (...files: string[]) => call('apply_patch', { patch: ['*** Begin Patch', ...files, '*** End Patch'].join('\n') });
    expect(await patch('*** Update File: a.toy', '@@', ' save', '-BAD', '+good', '*** Update File: old.toy', '@@', '-BAD', '-BAD', '+good')).toMatch(/a\.toy has no errors any more\.\nold\.toy has no errors any more\./);
    expect(await call('multi_edit', { path: 'a.toy', edits: [{ old_string: 'def save', new_string: 'def store' }, { old_string: 'good', new_string: 'BAD' }] })).toContain('a.toy has 1 new error(s) now');
    expect(await call('write_file', { path: 'new.toy', content: 'BAD\n' })).toContain('new.toy has 1 error(s) now');
    expect(await call('diagnostics', { paths: ['new.toy', 'a.toy'] })).toContain('new.toy:1:1 error T1 this is bad');
  });

  it('is quiet without code mode, when switched off, and when the server does not work', async () => {
    const args = ['a.toy', '# save', 'BAD'] as const;
    expect(await edit(...args, context(null))).not.toContain('language server');
    await start({ tools: { codeMode: { languageServers: { afterEdit: false } } } });
    file('a.toy', '# save\n');
    expect(await edit(...args)).not.toContain('language server');
    expect(await call('code_lookup', { operation: 'symbols', path: 'a.toy' })).toContain('OK');
    await start({ tools: { codeMode: { languageServers: { enabled: false } } } });
    expect(await call('code_lookup', { operation: 'symbols', path: 'a.toy' })).toContain('switched off');
    await start({}, 'broken');
    file('a.toy', '# save\n');
    expect(await edit(...args)).toMatch(/^OK/);
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save' })).toContain('It said: no license found');
  });

  it('starts a server again that ended in the middle', async () => {
    await start({}, 'dies');
    expect(await call('code_lookup', { operation: 'references', symbol: 'save' })).toMatch(/^ERROR.*Use search_files instead\./s);
    expect(pool().list()).toEqual([]);
    expect(await call('code_lookup', { operation: 'definition', symbol: 'save' })).toMatch(/^(OK: definition|ERROR)/);
  });

  it('keeps to the number of servers that may run', async () => {
    await start({ tools: { codeMode: { languageServers: { maxRunning: 1 } } } });
    await call('code_lookup', { operation: 'symbols', path: 'a.toy' });
    const one = dir;
    dir = temp();
    file('a.toy', 'def x\n');
    // Nobody waits for the errors after a change, so nothing in use is pushed aside for them.
    expect(await edit('a.toy', 'def x', 'BAD')).not.toContain('language server');
    expect(pool().list()[0]!.root).toBe(one);
    await call('code_lookup', { operation: 'symbols', path: 'a.toy' });
    expect(pool().list().map((s) => s.root)).toEqual([dir]);
    pool().stop(dir);
    expect(pool().list()).toEqual([]);
  });

  it('starts no server that runs programs of the project, unless it may', async () => {
    const program = join(temp(), 'fake-rust');
    writeFileSync(program, `#!/bin/sh\nexec ${process.execPath} ${SERVER} "$LOGFILE"\n`);
    chmodSync(program, 0o755);
    vi.stubEnv('LOGFILE', log);
    const rust = { tools: { terminal: { envPassthrough: ['LOGFILE'] }, codeMode: { languageServers: { servers: { rust: { command: [program] } } } } } };
    await start(rust);
    vi.stubEnv('LOGFILE', log);
    file('main.rs', 'def main\n');
    const ask = { operation: 'symbols', path: 'main.rs' };
    expect(await call('code_lookup', ask, context('ask'))).toContain('runs programs of the project');
    expect(await call('code_lookup', ask, context('plan'))).toContain('runs programs of the project');
    expect(await call('code_lookup', ask, context('auto'))).toContain('function main');
    await start({ tools: { ...rust.tools, codeMode: { languageServers: { trust: true, servers: { rust: { command: [program] } } } } } });
    vi.stubEnv('LOGFILE', log);
    expect(await call('code_lookup', ask, context('ask'))).toContain('function main');
    vi.unstubAllEnvs();
  });

  it('shows nothing of a file outside through a link', async () => {
    const other = temp();
    writeFileSync(join(other, 'x.toy'), 'def hidden\n');
    symlinkSync(join(other, 'x.toy'), join(dir, 'l.toy'));
    expect(await call('code_lookup', { operation: 'symbols', path: 'l.toy' })).toMatch(/^ERROR/);
    expect(existsSync(join(other, 'x.toy'))).toBe(true);
  });
});
