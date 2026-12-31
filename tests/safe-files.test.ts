/**
 * v6.8.1 (GAPS §2cw): files in a folder where commands write. A command can put a link or a pipe in the place of a
 * file or folder; nothing Mercury does with a file may follow it out of the folder. And what a review of work on code
 * found: text that got lost in edits and long outputs, the end of a run that repeats itself, what an "always" covers.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CheckpointManager, OpenAICompatibleProvider, contentNow, localRunFolder, makeFolders, modeOf, moveSafely, putBack, readSafely, removeSafely, storedCode, withFile, writeSafely, type PendingApproval, type RunResult,
} from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { unifiedDiffSnippet } from '../packages/tools/src/coding/edit-helpers.js';
import { KeptOutput, limitOutput } from '../packages/tools/src/coding/output-limit.js';
import { FolderContainer } from '../packages/tools/src/terminal/project-container.js';
import { StandInModel, type Answer } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

const dirs: string[] = [];
const temp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-safe-')));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const windows = process.platform === 'win32';
const read = (...path: string[]): string => readFileSync(join(...path), 'utf8');

describe.skipIf(windows)('a file in a folder where commands write', () => {
  let dir: string;
  let away: string;
  beforeEach(() => {
    dir = temp();
    away = temp();
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'sub/a'), 'mine');
    writeFileSync(join(away, 'a'), 'host');
  });

  it('is not followed when it is a link', async () => {
    symlinkSync(join(away, 'a'), join(dir, 'link'));
    const link = join(dir, 'link');
    expect(() => readSafely(link)).toThrow();
    expect(() => writeSafely(link, 'x')).toThrow();
    await expect(withFile(link, async () => 1)).rejects.toThrow();
    expect([contentNow(link, dir), modeOf(link)]).toEqual([undefined, undefined]);
    removeSafely(link);
    expect(existsSync(link)).toBe(false);
    expect(read(away, 'a')).toBe('host');
  });

  it('is not reached through a folder that became a link', async () => {
    rmSync(join(dir, 'sub'), { recursive: true });
    symlinkSync(away, join(dir, 'sub'));
    const file = join(dir, 'sub/a');
    for (const f of [() => readSafely(file), () => writeSafely(file, 'x'), () => removeSafely(file), () => moveSafely(file, join(dir, 'b')), () => makeFolders(join(dir, 'sub/new'))]) expect(f).toThrow(/moved or replaced/);
    await expect(withFile(file, async () => 1)).rejects.toThrow(/moved or replaced/);
    expect(contentNow(file, join(dir, 'sub'))).toBeUndefined();
    expect(putBack(file, join(dir, 'sub'))).toBe(false);
    expect([read(away, 'a'), existsSync(join(away, 'new'))]).toEqual(['host', false]);
  });

  it('can be a pipe, and nobody waits for it', async () => {
    const pipe = join(dir, 'pipe');
    execFileSync('mkfifo', [pipe]);
    expect(() => readSafely(pipe)).toThrow(/not a file/);
    expect(() => writeSafely(pipe, 'x')).toThrow();
    await expect(withFile(pipe, async () => 1)).rejects.toThrow(/not a file/);
    expect(contentNow(pipe, dir)).toBeUndefined();
  });

  it('keeps its rights, and gets the ones it is written with', () => {
    const file = join(dir, 'sub/run.sh');
    writeSafely(file, 'a', 0o755);
    writeSafely(file, 'b');
    expect([modeOf(file), read(file)]).toEqual([0o755, 'b']);
    writeFileSync(join(away, 'copy'), 'old');
    removeSafely(file);
    expect(putBack(file, join(dir, 'sub'), { copy: join(away, 'copy'), mode: 0o755 })).toBe(true);
    expect([modeOf(file), read(file)]).toEqual([0o755, 'old']);
  });

  it.runIf(process.platform === 'linux')('is written inside also while a command swaps the folder and a link all the time', async () => {
    symlinkSync(away, join(dir, 'link'));
    const swap = `const { renameSync: r } = require('node:fs'); const { workerData: d } = require('node:worker_threads');
      for (;;) { r(d + '/sub', d + '/kept'); r(d + '/link', d + '/sub'); r(d + '/sub', d + '/link'); r(d + '/kept', d + '/sub'); }`;
    const worker = new Worker(swap, { eval: true, workerData: dir });
    await new Promise((ok) => worker.once('online', ok));
    let written = 0;
    const until = Date.now() + 700;
    while (Date.now() < until) {
      try {
        writeSafely(join(dir, 'sub/a'), 'x');
        written++;
      } catch { /* the folder was a link just then, or not there */ }
    }
    await worker.terminate();
    expect(read(away, 'a')).toBe('host');
    expect(written).toBeGreaterThan(0);
  });

  it('is left out of a rollback while its folder leads elsewhere, and comes back later', () => {
    const c = new CheckpointManager(temp());
    c.snapshot('r1', join(dir, 'sub/a'), 'edit', 's');
    writeFileSync(join(dir, 'sub/a'), 'changed');
    renameSync(join(dir, 'sub'), join(dir, 'kept'));
    symlinkSync(away, join(dir, 'sub'));
    expect(c.changes('s', { within: dir }).flatMap((f) => f.lines).join()).not.toContain('host');
    expect(c.rollback(undefined, 's')).toMatchObject({ restored: [], left: [join(dir, 'sub/a')] });
    expect(read(away, 'a')).toBe('host');
    rmSync(join(dir, 'sub'));
    renameSync(join(dir, 'kept'), join(dir, 'sub'));
    expect(c.rollback(undefined, 's')).toMatchObject({ restored: [join(dir, 'sub/a')], left: [] });
    expect(read(dir, 'sub/a')).toBe('mine');
  });
});

describe('text that has to stay', () => {
  it('the lines around a change are shown whole, and counted', () => {
    expect(unifiedDiffSnippet('one\nlet a = 1;\nthree\n', 12, '1', '2', 1)).toBe('@@ -1,3 +1,3 @@\n one\n-let a = 1;\n+let a = 2;\n three');
    // Named only to be unique: they did not change.
    expect(unifiedDiffSnippet('a\nb\nc', 0, 'a\nb', 'a\nx\nb', 0)).toBe('@@ -2,0 +2,1 @@\n+x');
  });

  it('a long output keeps its beginning and says what is missing', () => {
    const o = new KeptOutput(1000);
    o.add('error 1: the first one\n');
    for (let i = 0; i < 500; i++) o.add(`line ${i}\n`);
    expect(o.text).toMatch(/^error 1: the first one\n/);
    expect(o.text).toMatch(/line 499\n$/);
    const lost = Number(/\[(\d+) chars left out\]/.exec(o.text)![1]);
    expect(o.text.replace(/\n…\[.*\]…\n/, '').length + lost).toBe(23 + 10 * 7 + 90 * 8 + 400 * 9);
    // Shortened once more, the number still counts everything.
    const shorter = limitOutput(o.text, 200);
    expect(shorter).toMatch(/^error 1/);
    expect(Number(/(\d+) chars truncated/.exec(shorter)![1])).toBeGreaterThan(lost + 700);
    const small = new KeptOutput(1000);
    small.add('a');
    small.add('b');
    expect(small.text).toBe('ab');
  });
});

describe('work on code', () => {
  const model = new StandInModel();
  let m: Mercury;
  let close: () => Promise<void>;
  let dir: string;
  let away: string;
  let asked: PendingApproval[];
  let answer: true | 'always';
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(async () => {
    model.reset();
    ({ m, close } = await makeMercury(model.config()));
    m.users.register('ann', 'a-long-password-1');
    dir = temp();
    away = temp();
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'sub/a.js'), 'let a = 1;\n');
    writeFileSync(join(away, 'a.js'), 'on the host\n');
    asked = [];
    answer = true;
    m.approvals.setHandler('cli', async (req) => {
      asked.push(req);
      return answer;
    });
  });
  afterEach(() => close());

  const run = (input: string, over: Record<string, unknown> = {}): Promise<RunResult> => m.agent.run({ principal: m.principalFor(), input, platform: 'cli', folder: localRunFolder(dir, m.config.dataDir), codeMode: 'auto', ...over });
  const steps = () => model.bodies.filter((b) => b.tools?.length);
  const say = (...answers: Answer[]): void => {
    model.bodies = [];
    model.next = (b) => (b.tools?.length ? answers[Math.min(steps().length, answers.length) - 1]! : 'title');
  };
  const results = () => steps().at(-1)!.messages.filter((x) => x.role === 'tool').map((x) => x.content);
  const call = (name: string, args: Record<string, unknown>) => [{ name, args }];
  const sh = (command: string) => call('terminal', { command });
  const READ = call('read_file', { path: 'sub/a.js' });
  const EDIT = call('edit_file', { path: 'sub/a.js', old_text: '1', new_text: '2' });
  const command = async (input: string, sessionId: string) => (await m.commands.handle({ principal: m.principalFor(), input, platform: 'cli', sessionId, folder: localRunFolder(dir, m.config.dataDir) })).output;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@x', ...args], { cwd: dir, encoding: 'utf8' });

  it.skipIf(windows)('a link that a command leaves behind does not lead undo and /changes to other files', async () => {
    m.config.tools.codeMode.finishCheck = false;
    say(READ, EDIT, sh(`mv sub kept; ln -s ${away} sub`), 'ok');
    const r = await run('go');
    expect(await command('/changes all', r.sessionId)).not.toContain('on the host');
    const checkpoints = m.checkpoints.list(r.sessionId).length;
    expect(m.agent.undoFile(r.sessionId, join(dir, 'sub/a.js'))).toBe(false);
    expect(m.checkpoints.list(r.sessionId)).toHaveLength(checkpoints);
    m.receipts.undo(r.receipt!.id, { ...m.principalFor(), role: 'admin' }, true);
    expect(await command('/rollback', r.sessionId)).toMatch(/Not restored, because the folder was moved or replaced: sub\/a\.js/);
    say(call('checkpoint_restore', { checkpoint_id: m.checkpoints.list(r.sessionId)[0]!.id }), 'ok');
    await run('go', { sessionId: r.sessionId });
    expect(m.checkpoints.list(r.sessionId)).toHaveLength(checkpoints);
    expect(read(away, 'a.js')).toBe('on the host\n');
  });

  it.skipIf(windows)('a pipe in the folder does not stop anything', async () => {
    execFileSync('mkfifo', [join(dir, 'pipe')]);
    say([...call('read_file', { path: 'pipe' }), ...call('search_files', { pattern: 'let a' }), ...READ], 'ok');
    await run('go');
    expect(results()[0]).toMatch(/not a (regular )?file/i);
    expect(results()[2]).toContain('let a = 1;');
  });

  it('/rollback names the files, waits for the answer, and the next answer is told', async () => {
    m.config.tools.codeMode.finishCheck = false;
    let busy = '';
    const s = m.memory.episodic.createSession(m.principalFor().userId, { platform: 'cli' });
    say(READ, EDIT, 'ok');
    const answers = model.next;
    model.next = async (b, n) => {
      if (b.tools?.length && steps().length === 3) busy = await command('/rollback', s.id);
      return answers(b, n);
    };
    await run('go', { sessionId: s.id });
    expect(busy).toMatch(/is working in this conversation/);
    expect(read(dir, 'sub/a.js')).toBe('let a = 2;\n');
    expect(await command('/rollback', s.id)).toBe('Restored 1 file(s):\nsub/a.js');
    say('ok');
    await run('and now?', { sessionId: s.id });
    expect(steps()[0]!.messages.map((x) => x.content).join('\n')).toMatch(/Taken back by the user[\s\S]*- sub\/a\.js/);
    say('ok');
    await run('and now?', { sessionId: s.id });
    expect(steps()[0]!.messages.map((x) => x.content).join('\n')).not.toMatch(/Taken back by the user/);
  });

  it.skipIf(windows)('a script stays a script when it is taken back', async () => {
    m.config.tools.codeMode.finishCheck = false;
    writeFileSync(join(dir, 'run.sh'), 'echo 1\n', { mode: 0o755 });
    say(call('read_file', { path: 'run.sh' }), sh('rm run.sh'), 'ok');
    const r = await run('go');
    m.receipts.undo(r.receipt!.id, { ...m.principalFor(), role: 'admin' });
    expect(statSync(join(dir, 'run.sh')).mode & 0o777).toBe(0o755);
  });

  it('numbers at the start of a line are text, unless the old text was copied with them', async () => {
    m.config.tools.codeMode.finishCheck = false;
    writeFileSync(join(dir, 'c.js'), 'const texts = {\n  200: "ok",\n};\n');
    say(
      call('read_file', { path: 'c.js' }),
      call('edit_file', { path: 'c.js', old_text: '  200: "ok",', new_text: '  200: "ok",\n  404: "not found",' }),
      call('multi_edit', { path: 'c.js', edits: [{ old_string: '  404: "not found",', new_string: '404: "gone",\n500: "error",' }] }),
      call('edit_file', { path: 'c.js', old_text: '1\tconst texts = {', new_text: '1\tconst messages = {' }),
      'ok',
    );
    await run('go');
    expect(read(dir, 'c.js')).toBe('const messages = {\n  200: "ok",\n404: "gone",\n500: "error",\n};\n');
  });

  it('git_commit leaves new files with secrets out, and a name is not an option', async () => {
    m.config.tools.codeMode.finishCheck = false;
    git('init', '-q', '-b', 'main');
    git('add', 'sub');
    git('commit', '-qm', 'one');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@x');
    git('branch', 'other');
    writeFileSync(join(dir, '.env'), 'TOKEN=x\n');
    writeFileSync(join(dir, 'b.js'), 'b\n');
    say(call('git_commit', { message: 'two' }), call('git_branch', { action: 'create', name: '-D', from: 'other' }), 'ok');
    await run('go');
    expect(git('show', '--stat', '--format=%s', 'HEAD')).toMatch(/^two[\s\S]*b\.js/);
    expect(git('ls-files')).not.toContain('.env');
    expect(results()[0]).toMatch(/\.env/);
    expect(results()[1]).toMatch(/names do not start with "-"/);
    expect(git('branch')).toContain('other');
  });

  it('a run that reads the same file again and again ends', async () => {
    say(READ);
    await run('go');
    expect(steps().filter((b) => b.messages.at(-1)!.role === 'tool').length).toBeLessThan(8);
  });

  it('a command that takes too long says how to get more time', async () => {
    say(call('terminal', { command: 'sleep 5', timeout_s: 1 }), 'ok');
    await run('go');
    expect(results()[0]).toMatch(/timed out after 1 s; timeout_s gives more/);
  });

  it('"always" ends when the conversation gets another folder, also when it comes back', async () => {
    const app = await createServer(m);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ann', password: 'a-long-password-1' } });
    const headers = { authorization: `Bearer ${(login.json() as { token: string }).token}` };
    for (const name of ['one', 'two']) expect((await app.inject({ method: 'POST', url: '/api/folders', headers, payload: { name } })).statusCode).toBe(200);
    const s = m.memory.episodic.createSession(m.principalFor().userId, { platform: 'web' });
    const patch = async (payload: object) => expect((await app.inject({ method: 'PATCH', url: `/api/sessions/${s.id}`, headers, payload })).statusCode).toBe(200);
    const meta = () => m.memory.episodic.getSession(s.id)!.meta;
    const allow = () => m.memory.episodic.updateSession(s.id, { meta: { ...meta(), code: { ...storedCode(meta())!, allow: ['edit'] } } });
    await patch({ folder: 'one', code: 'ask' });
    allow();
    await patch({ folder: 'one' });
    expect(storedCode(meta())).toMatchObject({ mode: 'ask', allow: ['edit'] });
    await patch({ folder: 'two' });
    await patch({ folder: 'one' });
    expect(storedCode(meta())).toEqual({ mode: 'ask', allow: [] });
    allow();
    for (const name of ['two', 'one']) await m.commands.handle({ principal: m.principalFor(), input: `/folder ${name}`, platform: 'web', sessionId: s.id });
    expect(storedCode(meta())).toEqual({ mode: 'ask', allow: [] });
    await app.close();
  });
});

describe('a commit in the container of a project folder', () => {
  const env = (o: Record<string, unknown>) => new FolderContainer({ image: 'img', folder: { name: 'x', dir: '/x', kind: 'project' } as never, memory: '4g', cpus: 2, user: '1000:1000', ...o }).program(['git', 'commit'], { cwd: '/x', secrets: [] } as never, 'box').join(' ');
  it('has an author, and the one the person chose comes first', () => {
    expect(env({})).not.toContain('GIT_AUTHOR_NAME');
    expect(env({ author: { name: 'Ann', email: 'ann@x' } })).toMatch(/GIT_AUTHOR_NAME=Ann .*GIT_AUTHOR_EMAIL=ann@x/);
  });
});

describe('the prompt cache of Abacus', () => {
  const real = globalThis.fetch;
  let sent: Array<Record<string, unknown>>;
  let refuse: string | undefined;
  beforeEach(() => {
    sent = [];
    refuse = undefined;
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      const no = refuse && 'prompt_cache_options' in body;
      return new Response(JSON.stringify(no ? { error: { message: refuse } } : { choices: [{ message: { content: 'ok' } }] }), { status: no ? 400 : 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = real; });
  const provider = (type: string) => new OpenAICompatibleProvider({ id: type, type, apiKey: 'k', baseUrl: 'http://x', timeoutMs: 1000 } as never);
  const messages = [{ role: 'system', content: 'fixed|today', stable: 6 }, { role: 'user', content: 'go' }];
  const tools = [{ name: 'read_file', description: 'd', parameters: { type: 'object', properties: {} } }];
  const options = () => sent.map((b) => b.prompt_cache_options);

  it('is asked to keep the whole conversation, for a run with tools only', async () => {
    const p = provider('chatllm');
    await p.chat({ model: 'gpt-x', messages, tools } as never);
    await p.chat({ model: 'gpt-x', messages } as never);
    await p.chat({ model: 'gpt-x', messages, tools, extra: { prompt_cache_options: { mode: 'explicit' } } } as never);
    await provider('openai').chat({ model: 'gpt-x', messages, tools } as never);
    expect(options()).toEqual([{ mode: 'implicit' }, undefined, { mode: 'explicit' }, undefined]);
  });

  it('a service that does not know the option is asked again without it, once; other errors stay', async () => {
    refuse = "Unknown parameter: 'prompt_cache_options'";
    const p = provider('chatllm');
    await p.chat({ model: 'gpt-x', messages, tools } as never);
    await p.chat({ model: 'gpt-x', messages, tools } as never);
    expect(options()).toEqual([{ mode: 'implicit' }, undefined, undefined]);
    refuse = 'context too long';
    await expect(provider('chatllm').chat({ model: 'gpt-x', messages, tools } as never)).rejects.toThrow(/too long/);
  });
});
