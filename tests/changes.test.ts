/** v6.8.0 (GAPS §2cv): what a conversation changed in a folder, shown and taken back file by file. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CheckpointManager, changesLine, countChanges, localRunFolder, type RunResult } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { changesText } from '../packages/cli/src/repl.js';
import { StandInModel, type Answer } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

const dirs: string[] = [];
const temp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-changes-')));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('changed files from checkpoints', () => {
  let cps: CheckpointManager;
  let dir: string;
  const at = (name: string) => join(dir, name);
  const edit = (run: string, name: string, text: string | undefined, root?: { runId: string; sessionId: string }) => {
    cps.snapshot(run, at(name), 'x', 's', root);
    if (text === undefined) unlinkSync(at(name));
    else writeFileSync(at(name), text);
  };
  beforeEach(() => {
    cps = new CheckpointManager(temp());
    dir = temp();
    writeFileSync(at('a'), '1\n2\n3\n');
  });

  it('compares the first copy with the file as it is now', () => {
    edit('r1', 'a', '1\n2b\n3\n');
    edit('r2', 'a', '1\n2c\n3\n4\n');
    edit('r2', 'b', 'x\n');
    edit('r3', 'c', 'y\n');
    edit('r4', 'c', undefined); // made and deleted again: nothing is different
    const all = cps.changes('s', { within: dir });
    expect(all.map((f) => [f.path, f.kind, f.added, f.removed])).toEqual([['a', 'changed', 2, 1], ['b', 'added', 1, 0]]);
    expect(all[0]!.lines).toEqual([' 1', '-2', '+2c', ' 3', '+4']);
    expect(changesLine(countChanges(all))).toBe('2 files changed (+3 -1)');
    expect(cps.changes('other')).toEqual([]);
    expect(cps.changes('s', { within: join(dir, 'elsewhere') })).toEqual([]);
  });

  it('knows what one run did, its subagents included', () => {
    edit('r1', 'a', '1\n2b\n3\n');
    const root = { runId: 'r2', sessionId: 's' };
    edit('sub1', 'a', '1\n2c\n3\n', root);
    edit('sub2', 'a', '1\n2d\n3\n', root);
    edit('r3', 'a', '1\n2e\n3\n');
    expect(cps.changes('s', { runId: 'r1' })[0]!.lines).toEqual([' 1', '-2', '+2b', ' 3']);
    expect(cps.changes('s', { runId: 'r2' })[0]!.lines).toEqual([' 1', '-2b', '+2d', ' 3']);
    expect(cps.changes('s', { runId: 'r3' })[0]!.lines).toEqual([' 1', '-2d', '+2e', ' 3']);
    expect(cps.changeCount('s', { runId: 'r9' })).toBeUndefined();
  });

  it('puts one file back, and keeps what was there', () => {
    edit('r1', 'a', 'new\n');
    edit('r1', 'b', 'x\n');
    expect(cps.undoFile('s', at('a'))).toBe(true);
    expect(readFileSync(at('a'), 'utf8')).toBe('1\n2\n3\n');
    expect(cps.changes('s').map((f) => f.path)).toEqual([at('b')]);
    expect(cps.undoFile('s', at('b'))).toBe(true);
    expect(existsSync(at('b'))).toBe(false);
    expect(cps.undoFile('s', at('nothing'))).toBe(false);
    cps.rollback(undefined, 's');
    expect(readFileSync(at('b'), 'utf8')).toBe('x\n');
  });

  it('does not write or read through a link that was put in the place of a folder', () => {
    mkdirSync(at('sub'));
    writeFileSync(at('sub/f'), 'mine\n');
    edit('r1', 'sub/f', 'changed\n');
    const other = temp();
    writeFileSync(join(other, 'f'), 'secret\n');
    rmSync(at('sub'), { recursive: true });
    symlinkSync(other, at('sub'));
    expect(JSON.stringify(cps.changes('s'))).not.toContain('secret');
    expect(cps.undoFile('s', at('sub/f'))).toBe(false);
    cps.rollback(undefined, 's');
    expect(readFileSync(join(other, 'f'), 'utf8')).toBe('secret\n');

    edit('r2', 'a', 'z\n');
    unlinkSync(at('a'));
    symlinkSync(join(other, 'f'), at('a'));
    expect(cps.changes('s').find((f) => f.path === at('a'))!.kind).toBe('deleted');
    cps.undoFile('s', at('a'));
    expect(readFileSync(at('a'), 'utf8')).toBe('1\n2\n3\n');
    expect(readFileSync(join(other, 'f'), 'utf8')).toBe('secret\n');
  });

  it('lists pictures and very large files without lines', () => {
    edit('r1', 'p.png', 'a\0b');
    edit('r1', 'big', 'x\n'.repeat(700_000));
    expect(cps.changes('s').map((f) => [f.lines.length, f.added])).toEqual([[0, 0], [0, 0]]);
  });
});

describe('changed files of a conversation', () => {
  const model = new StandInModel();
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let m: Mercury;
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(async () => {
    model.reset();
    ctx = await makeMercury(model.config());
    ({ m } = ctx);
    m.users.register('ann', 'a-long-password-1');
  });
  afterEach(() => ctx.close());
  const steps = () => model.bodies.filter((b) => b.tools?.length);
  const say = (...answers: Answer[]) => {
    const from = steps().length;
    model.next = (b) => (b.tools?.length ? answers[Math.min(steps().length - from, answers.length) - 1]! : 'title');
  };
  const write = (path: string, content: string) => [{ name: 'write_file', args: { path, content } }];

  it('command line: under the answer, /changes, and what the next answer is told', async () => {
    const dir = temp();
    writeFileSync(join(dir, 'a.txt'), 'old\n');
    const base = { principal: m.principalFor(), platform: 'cli', folder: localRunFolder(dir)! };
    say([{ name: 'read_file', args: { path: 'a.txt' } }], write('a.txt', 'new\n'), 'done');
    const first = (await m.commands.handle({ ...base, input: 'go', codeMode: 'auto' })) as { sessionId: string; run: RunResult };
    expect(first.run.changes).toEqual({ files: 1, added: 1, removed: 1 });
    const { sessionId } = first;
    const cmd = async (input: string) => (await m.commands.handle({ ...base, sessionId, input })).output;
    expect(await cmd('/changes')).toMatch(/^1 file changed \(\+1 -1\)\n {2}M a\.txt {2}\+1 -1\n/);
    expect(await cmd('/changes a.txt')).toBe('M a.txt  +1 -1\n-old\n+new');
    expect(await cmd('/changes b.txt')).toContain('is not among the changed files');
    expect(await cmd('/changes undo a.txt')).toContain('As before this conversation:\n  a.txt');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('old\n');
    expect(await cmd('/changes')).toBe('This conversation changed no files here.');

    say('ok');
    const second = await m.agent.run({ ...base, sessionId, input: 'next' });
    expect(second.changes).toBeUndefined();
    expect(steps().at(-1)!.messages[0]!.content).toContain('## Taken back by the user');
    await m.agent.run({ ...base, sessionId, input: 'again' });
    expect(steps().at(-1)!.messages[0]!.content).not.toContain('## Taken back by the user');
    expect(changesText('M a\n+x')).toBe('M a\n+x'); // colours only in a terminal
  });

  it('subagents: their changes belong to the conversation', async () => {
    const dir = temp();
    let sub = 0;
    model.next = (b) => {
      if (!b.tools?.length) return 'title';
      const isSub = b.messages[0]!.content.includes('You are a subagent');
      if (isSub) return ++sub === 1 ? write('s.txt', 'by the subagent\n') : 'sub done';
      return b.messages.some((x) => x.role === 'tool') ? 'done' : [{ name: 'delegate_task', args: { goal: 'write s.txt' } }];
    };
    const r = await m.agent.run({ principal: m.principalFor(), platform: 'cli', folder: localRunFolder(dir)!, input: 'go', codeMode: 'auto' });
    expect(readFileSync(join(dir, 's.txt'), 'utf8')).toBe('by the subagent\n');
    expect(r.changes).toEqual({ files: 1, added: 1, removed: 0 });
    m.checkpoints.rollback(undefined, r.sessionId);
    expect(existsSync(join(dir, 's.txt'))).toBe(false);
  });

  it('web: lists the files, takes one back, and only for the owner', async () => {
    m.users.register('bob', 'a-long-password-2');
    const app = await createServer(m);
    const login = async (username: string, password: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } })).json().token as string;
    const as = (token: string) => async (method: 'GET' | 'POST', url: string, payload?: object) => {
      const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
      return { status: r.statusCode, body: r.json() };
    };
    try {
      const ann = as(await login('ann', 'a-long-password-1'));
      const bob = as(await login('bob', 'a-long-password-2'));
      await ann('POST', '/api/folders', { name: 'app' });
      say(write('src/a.js', 'let a;\n'), 'done');
      const { sessionId, run } = (await ann('POST', '/api/chat', { message: 'go', folder: 'app', codeMode: 'auto' })).body;
      expect(run.changes).toEqual({ files: 1, added: 1, removed: 0 });
      expect((await ann('GET', `/api/sessions/${sessionId}`)).body.notes[run.runId].changes).toEqual(run.changes);
      const url = `/api/sessions/${sessionId}/changes`;
      expect((await ann('GET', `${url}?run=${run.runId}`)).body).toEqual({ files: [{ path: 'src/a.js', kind: 'added', lines: ['+let a;'], added: 1, removed: 0 }], added: 1, removed: 0, total: 1 });
      expect((await bob('GET', url)).status).toBe(404);
      expect((await bob('POST', `${url}/undo`, { path: 'src/a.js' })).status).toBe(404);
      expect((await ann('POST', `${url}/undo`, { path: '../x' })).status).toBe(404);
      expect((await ann('POST', `${url}/undo`, { path: 'src/a.js' })).status).toBe(200);
      expect((await ann('GET', url)).body).toMatchObject({ files: [], total: 0 });
    } finally {
      await app.close();
    }
  });
});
