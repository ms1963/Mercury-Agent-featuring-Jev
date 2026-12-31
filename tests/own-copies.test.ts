/** v6.8.0 (GAPS §2cv): subagents that change files at the same time work in a copy of the project each. */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deepMerge, localRunFolder, type CodeMode } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { StandInModel, type Answer, type SentBody } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('own copies', () => {
  const model = new StandInModel();
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let m: Mercury;
  let dir: string;
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  const start = async (over: Record<string, unknown> = {}) => {
    model.reset();
    ctx = await makeMercury(deepMerge(model.config(), over));
    ({ m } = ctx);
    m.users.register('ann', 'a-long-password-1');
  };
  beforeEach(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-copies-')));
    dirs.push(dir);
    await start();
  });
  afterEach(() => ctx.close());

  const file = (name: string, text: string | Buffer) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  };
  const text = (name: string) => readFileSync(join(dir, name), 'utf8');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
  const numbers = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join('');
  const sh = (command: string): Answer => [{ name: 'terminal', args: { command } }];
  const steps = (b: SentBody) => b.messages.filter((x) => x.role === 'assistant').length;

  /** The main run hands over `tasks`, whose steps `subs` gives by the first word of the goal. */
  const delegate = async (tasks: object[], subs: Record<string, Answer[]>, o: { args?: object; mode?: CodeMode | null; after?: Answer[]; signal?: AbortSignal } = {}) => {
    const seen: Record<string, SentBody> = {};
    model.next = (b) => {
      if (!b.tools?.length) return 'title';
      const user = b.messages.find((x) => x.role === 'user')!.content;
      const name = Object.keys(subs).find((n) => user.startsWith(n));
      const n = steps(b);
      if (name) {
        seen[name] = b;
        return subs[name]![n] ?? `${name} done`;
      }
      return [[{ name: 'delegate_task', args: { tasks, ...o.args } }] as Answer, ...(o.after ?? [])][n] ?? 'all done';
    };
    const r = await m.agent.run({ principal: m.principalFor(), platform: 'cli', folder: localRunFolder(dir, ctx.dir)!, input: 'go', signal: o.signal, ...(o.mode === null ? {} : { codeMode: o.mode ?? 'auto' }) });
    const answer = model.bodies.filter((b) => b.tools?.length && b.messages.some((x) => x.role === 'tool' && x.content?.includes('### Subagent'))).at(-1)?.messages.find((x) => x.content?.includes('### Subagent'))?.content ?? '';
    return { r, seen, answer };
  };

  it('merges what does not touch, reports what does, and leaves the repository alone', async () => {
    git('init', '-q', '-b', 'main');
    file('.gitignore', 'node_modules\n.env\nbuild/\n');
    file('a.txt', numbers(20));
    file('b.txt', 'one\ntwo\nthree\n');
    file('gone.txt', 'x\n');
    file('sub/run.sh', 'echo hi\n');
    git('add', '-A');
    git('commit', '-qm', 'first');
    file('b.txt', 'one\ntwo, not committed\nthree\n');
    file('new.txt', 'not added\n');
    file('.env', 'KEY=1\n');
    file('build/out.js', 'x\n');
    file('node_modules/pkg/index.js', 'ok\n');
    const before = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain') };

    const { r, answer, seen } = await delegate(
      [{ goal: 'first: do it' }, { goal: 'second: do it', role: 'implement' }],
      {
        first: [
          sh(`pwd; ls -a; cat b.txt node_modules/pkg/index.js; sed -i 's/^line 2$/line 2 first/' a.txt; echo mine > c.txt; rm gone.txt; chmod +x sub/run.sh; echo tail >> sub/run.sh; ln -s a.txt l; git add -A; git -c user.name=x -c user.email=x@x commit -qm sub; git stash list; echo ignored > build2; mkdir -p build; echo y > build/y`),
          sh(`sed -i 's/^two.*/two first/' b.txt`),
        ],
        second: [sh(`sleep 1.5; sed -i 's/^line 19$/line 19 second/' a.txt; sed -i 's/^two.*/two second/' b.txt; printf 'a\\0b' > p.bin; test -e c.txt && echo SEES || echo alone`)],
      },
    );
    const out = seen.first!.messages.find((x) => x.role === 'tool')!.content;
    expect(out).toContain('copies/');
    expect(out).toContain('two, not committed'); // the state of now, not of the last commit
    expect(out).toContain('ok\n'); // installed packages
    expect(out).toContain('new.txt');
    expect(out).not.toContain('.env');
    expect(out).not.toContain('build\n');
    expect(seen.first!.messages.find((x) => x.role === 'user')!.content).toContain('in a copy of the project that only you have');
    expect(seen.second!.messages.find((x) => x.role === 'tool')!.content).toContain('alone');

    expect(text('a.txt')).toBe(numbers(20).replace('line 2\n', 'line 2 first\n').replace('line 19\n', 'line 19 second\n'));
    expect(text('b.txt')).toBe('one\ntwo first\nthree\n');
    expect([text('c.txt'), existsSync(join(dir, 'gone.txt')), text('p.bin')]).toEqual(['mine\n', false, 'a\0b']);
    expect(statSync(join(dir, 'sub/run.sh')).mode & 0o111).not.toBe(0);
    expect(existsSync(join(dir, 'l'))).toBe(false);
    expect(existsSync(join(dir, 'build/y'))).toBe(false);
    expect(answer).toContain('M a.txt (merged with a change made here meanwhile)');
    expect(answer).toMatch(/NOT merged, do this yourself:\nb\.txt: the same lines were changed here meanwhile\. The change of the subagent:\n one\n-two, not committed\n\+two second\n three/);
    expect(answer).toContain('l: a link, which is not taken over');
    expect(answer).not.toContain('copies/');

    expect(git('rev-parse', 'HEAD')).toBe(before.head);
    expect(git('diff', '--cached', '--name-only')).toBe('');
    expect(git('branch', '--list').trim()).toBe('* main');
    expect(readdirSync(join(ctx.dir, 'copies'))).toEqual([]);

    // The changes belong to the conversation, and can be taken back.
    const changed = m.checkpoints.changes(r.sessionId, { within: dir }).map((f) => `${f.kind} ${f.path}`);
    expect(changed).toEqual(['changed a.txt', 'changed b.txt', 'added build2', 'added c.txt', 'deleted gone.txt', 'added p.bin', 'changed sub/run.sh']);
    expect(r.check?.state).toBe('unchecked');
    m.checkpoints.rollback(undefined, r.sessionId);
    expect(git('status', '--porcelain').replace(' M sub/run.sh\n', '')).toBe(before.status); // the right to run a file stays
  });

  it('works without git, and with a folder inside a repository', async () => {
    file('a.txt', numbers(9));
    file('x/b.txt', 'b\n');
    const { answer } = await delegate([{ goal: 'one' }, { goal: 'two', workdir: 'x' }], { one: [sh('git log --oneline | wc -l; echo 1 >> a.txt')], two: [sh('pwd; echo 2 >> b.txt; echo n > n.txt')] });
    expect([text('a.txt'), text('x/b.txt'), text('x/n.txt')]).toEqual([`${numbers(9)}1\n`, 'b\n2\n', 'n\n']);
    expect(answer).toContain('Merged into the project:\nM a.txt');
    expect(existsSync(join(dir, '.git'))).toBe(false);
  });

  it('checks a copy with the packages of a virtual environment of its own', async () => {
    file('.venv/pyvenv.cfg', 'home = /usr/bin\n');
    file('.venv/bin/tool', `#!${dir}/.venv/bin/python\n`);
    chmodSync(join(dir, '.venv/bin/tool'), 0o755);
    symlinkSync('/usr/bin/python3', join(dir, '.venv/bin/python'));
    file('.venv/lib/python3.12/site-packages/me.pth', `${dir}/src\n`);
    file('.venv/lib/python3.12/site-packages/lib.py', 'x = 1\n');
    file('src/a.py', 'a\n');
    const { seen } = await delegate([{ goal: 'one' }, { goal: 'two' }], { one: [sh('cat .venv/bin/tool .venv/lib/*/site-packages/me.pth; test -x .venv/bin/tool && echo runs; stat -c %h .venv/lib/*/site-packages/lib.py; readlink .venv/bin/python')], two: [] });
    const out = seen.one!.messages.find((x) => x.role === 'tool')!.content;
    expect(out).toMatch(/#!\S*copies\/\S+\/\.venv\/bin\/python\n\S*copies\/\S+\/src\nruns\n2\n\/usr\/bin\/python3/);
    expect(text('.venv/bin/tool')).toContain(dir);
  });

  it('is for several that write, in code mode, or when it is asked for', async () => {
    file('a.txt', 'a\n');
    const where = async (tasks: Array<{ goal: string; role?: string }>, o: { args?: object; mode?: CodeMode | null } = {}) => {
      const { seen } = await delegate(tasks, { one: [[{ name: 'list_dir', args: {} }]], two: [[{ name: 'list_dir', args: {} }]] }, o);
      return Object.values(seen).map((b) => b.messages.some((x) => x.content?.includes('in a copy of the project')));
    };
    expect(await where([{ goal: 'one' }, { goal: 'two' }])).toEqual([true, true]);
    expect(await where([{ goal: 'one' }])).toEqual([false]);
    expect(await where([{ goal: 'one' }, { goal: 'two', role: 'explore' }])).toEqual([false, false]);
    expect(await where([{ goal: 'one' }, { goal: 'two' }], { args: { own_copy: false } })).toEqual([false, false]);
    expect(await where([{ goal: 'one' }], { args: { own_copy: true } })).toEqual([true]);
    expect(await where([{ goal: 'one' }, { goal: 'two' }], { mode: 'plan' })).toEqual([false, false]);
    expect(await where([{ goal: 'one' }, { goal: 'two' }], { mode: null })).toEqual([false, false]);
  });

  it('says so when the project is too large for copies', async () => {
    await ctx.close();
    await start({ tools: { codeMode: { ownCopies: { maxFiles: 1 } } } });
    file('a.txt', 'a\n');
    file('b.txt', 'b\n');
    const { answer } = await delegate([{ goal: 'one' }, { goal: 'two' }], { one: [sh('echo 1 >> a.txt')], two: [] });
    expect(answer).toContain('It worked in the project itself, not in a copy: the project has more than 1 files.');
    expect(text('a.txt')).toBe('a\n1\n');
  });

  it('takes over nothing of a run that was stopped, and leaves nothing behind', async () => {
    file('a.txt', 'a\n');
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1500);
    await delegate([{ goal: 'one' }, { goal: 'two' }], { one: [sh('echo half >> a.txt; sleep 20')], two: [sh('sleep 20')] }, { signal: stop.signal });
    expect(text('a.txt')).toBe('a\n');
    await expect.poll(() => readdirSync(join(ctx.dir, 'copies'))).toEqual([]);
  });

  it('lets a subagent check its copy before it ends', async () => {
    file('package.json', JSON.stringify({ scripts: { test: 'grep -q good a.txt' } }));
    file('a.js', 'a\n');
    file('a.txt', 'bad\n');
    const { answer } = await delegate(
      [{ goal: 'one' }, { goal: 'two' }],
      { one: [sh('echo 1 >> a.js'), 'finished', sh('echo good > a.txt && npm test'), 'finished now'], two: [] },
      { after: [sh('npm test')] },
    );
    const sub = model.bodies.filter((b) => b.messages.find((x) => x.role === 'user')?.content.startsWith('one')).at(-1)!;
    expect(sub.messages.some((x) => x.content?.includes('Not finished: a.js changed after the last check'))).toBe(true);
    expect(answer).toContain('In its copy: Checked: tests passed');
  });

  it('never writes through a link into another folder', async () => {
    file('a.txt', 'a\n');
    file('d/f.txt', 'f\n');
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-other-')));
    dirs.push(other);
    const { answer } = await delegate([{ goal: 'one' }, { goal: 'two' }], { one: [sh(`echo 1 >> d/f.txt; mv ${dir}/d ${dir}/e; ln -s ${other} ${dir}/d`)], two: [] });
    expect(readdirSync(other)).toEqual([]);
    expect(lstatSync(join(dir, 'd')).isSymbolicLink()).toBe(true);
    expect(answer).toContain('NOT merged');
  });
});
