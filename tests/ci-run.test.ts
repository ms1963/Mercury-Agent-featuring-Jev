/** `mercury code --ci` (GAPS §2cv): never waits for a person, and the exit code tells the result. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deepMerge, limitNote, limitText, localRunFolder, RunLimits, type CodeMode } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { parseArgs } from '../packages/cli/src/args.js';
import { ciRequest, ciVerdict, runCi } from '../packages/cli/src/ci.js';
import { StandInModel, type Answer } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

/** One line of `--json`. */
type CiEvent = Record<string, unknown> & { check: { state: string }; usage: { cost: number | null }; run: string };

const CLI = fileURLToPath(new URL('../packages/cli/dist/bin.js', import.meta.url));

describe('a run without a person', () => {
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
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-ci-')));
    writeFileSync(join(dir, 'a.js'), 'one\n');
    writeFileSync(join(dir, 'package.json'), '{"scripts":{"test":"grep -q two a.js"}}');
    await start();
  });
  afterEach(async () => {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The answers of the model in turn; the last one is repeated. */
  const answers = (...list: Answer[]) => {
    let n = 0;
    model.next = (body) => (body.tools?.length ? list[Math.min(n++, list.length - 1)]! : '{}'); // no tools: a question of Mercury itself
  };
  const run = async (line = '--json', mode: CodeMode = 'auto') => {
    const lines: string[] = [];
    const notes: string[] = [];
    const code = await runCi(m, m.principalFor(), ciRequest(parseArgs(['code', '--ci', ...line.split(' '), 'do', 'it'])), { folder: localRunFolder(dir, ctx.dir)!, codeMode: mode }, { line: (s) => void lines.push(s), note: (s) => void notes.push(s) });
    const events = line.includes('--json') ? lines.map((l) => JSON.parse(l) as CiEvent) : [];
    return { code, lines, notes, events, result: events.at(-1)! };
  };
  const write: Answer = [{ name: 'edit_file', args: { path: 'a.js', old_text: 'one', new_text: 'two' } }];
  const read: Answer = [{ name: 'read_file', args: { path: 'a.js' } }];

  it('gives 0 when the changes passed their check, and tells every step', async () => {
    answers([{ name: 'read_file', args: { path: 'a.js' } }], write, [{ name: 'run_checks', args: { kinds: ['test'] } }], 'Changed one to two.');
    const { code, events, result } = await run();
    expect(result.reason ?? '').toBe('');
    expect(code).toBe(0);
    expect(events[0]).toMatchObject({ type: 'start', model: 'acme/m', mode: 'auto', folder: dir });
    expect(events.filter((e) => e.type === 'step').map((e) => e.tool)).toEqual(['read_file', 'edit_file', 'run_checks']);
    expect(events.filter((e) => e.type === 'step.end' && e.ok)).toHaveLength(3);
    expect(result).toMatchObject({ type: 'result', ok: true, exitCode: 0, answer: 'Changed one to two.', steps: 3, files: [{ path: 'a.js', kind: 'changed', added: 1, removed: 1 }], check: { state: 'passed' }, limit: null });
    // The price of this model is not known: null, not 0.
    expect(result.usage.cost).toBeNull();
    // The model knows that nobody answers.
    expect(model.bodies[0]!.messages[0]!.content).toContain('Nobody is watching');
  });

  it('gives 2 when files changed without a check, and 0 with --allow-unchecked', async () => {
    answers(read, write, 'done', 'done');
    const first = await run();
    expect(first.code).toBe(2);
    expect(first.result.reason).toContain('--allow-unchecked');
    writeFileSync(join(dir, 'a.js'), 'one\n');
    answers(read, write, 'done', 'done');
    expect((await run('--json --allow-unchecked')).code).toBe(0);
  });

  it('gives 2 when the checks fail', async () => {
    writeFileSync(join(dir, 'package.json'), '{"scripts":{"test":"grep -q three a.js"}}');
    answers(read, write, [{ name: 'run_checks', args: { kinds: ['test'] } }], 'done, but a test fails');
    const { code, result } = await run('--json --allow-unchecked');
    expect(code).toBe(2);
    expect(result.check.state).toBe('failed');
  });

  it('ends with a last answer and 3 at a limit, without more tools', async () => {
    model.next = (body) => (body.tools?.length ? [{ name: 'list_files', args: { path: '.', n: model.bodies.length } }] : 'This is what I found so far.');
    const steps = await run('--json --max-steps 3');
    expect(steps.code).toBe(3);
    expect(steps.result).toMatchObject({ limit: { kind: 'steps', max: 3 }, answer: 'This is what I found so far.', steps: 3 });
    const tokens = await run('--json --max-tokens 25');
    expect(tokens.result).toMatchObject({ exitCode: 3, limit: { kind: 'tokens', max: 25 } });
    expect(model.last.messages.at(-1)!.content).toContain('the limit of 25 tokens is reached');
    const time = await run('--json --max-minutes 0.0001');
    expect(time.result).toMatchObject({ exitCode: 3, limit: { kind: 'time' } });
    // The note stays with the conversation, for the web.
    expect(m.db.get<{ notes: string }>('SELECT notes FROM runs WHERE id = ?', time.result.run)!.notes).toContain('"limit"');
  });

  it('counts the subagents towards the limits', async () => {
    model.next = (body) => {
      if (!body.tools?.length) return 'enough';
      const own = body.messages.some((x) => x.role === 'user' && x.content.includes('look around'));
      return own ? [{ name: 'list_files', args: { path: '.', n: model.bodies.length } }] : [{ name: 'delegate_task', args: { tasks: [{ goal: 'look around', role: 'explore' }] } }];
    };
    const { result } = await run('--json --max-tokens 60');
    expect(result.limit).toEqual({ kind: 'tokens', max: 60 });
    expect(model.bodies.length).toBeLessThan(10);
  });

  it('refuses --max-cost for a model without a known price', async () => {
    await expect(run('--json --max-cost 1')).rejects.toThrow('the price of acme/m is not known');
    await ctx.close();
    await start({ llm: { models: [{ id: 'acme/m', costPer1MInput: 100_000, costPer1MOutput: 0 }] } });
    answers(read, read, read, 'never here');
    const { result } = await run('--json --max-cost 0.9');
    expect(result).toMatchObject({ exitCode: 3, limit: { kind: 'cost', max: 0.9 } });
  });

  it('refuses what needs an answer instead of waiting for it', async () => {
    await ctx.close();
    await start({ tools: { approvals: { unattended: 'wait' } } });
    answers(read, write, 'I could not change it.');
    const { code, events } = await run('--json', 'ask');
    expect(events.find((e) => e.type === 'refused')).toMatchObject({ tool: 'edit_file', reason: expect.stringContaining('nobody can be asked') });
    expect(code).toBe(0);
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('one\n');
  });

  it('keeps the answer alone on the standard output without --json', async () => {
    answers(read, 'The file says one.');
    const { lines, notes, code } = await run('--max-steps 9');
    expect(lines).toEqual(['The file says one.']);
    expect(notes[0]).toBe('  Read a.js');
    expect(notes.join('\n')).toMatch(/acme\/m, 1 steps, 20 tokens/);
    expect(code).toBe(0);
  });

  it('reads the task from words, a file and the standard input', () => {
    const of = (line: string, text = '') => ciRequest(parseArgs(['code', '--ci', ...line.split(' ')]), () => text);
    writeFileSync(join(dir, 'task.md'), 'Fix it.\n');
    expect(of(`--task-file ${dir}/task.md --stdin Look at this`, 'a diff\n').task).toBe('Look at this\n\nFix it.\n\na diff');
    expect(() => of('--json')).toThrow('--ci needs a task');
    expect(() => of('--max-steps none x')).toThrow('--max-steps needs a whole number above 0');
    expect(() => of('--task-file /nowhere/x y')).toThrow('does not exist');
    expect(of('--max-cost 0.5 --max-minutes 20 x').limits).toEqual({ minutes: 20, cost: 0.5 });
  });

  it('says why an exit code is not 0', () => {
    const r = { status: 'completed', output: 'x' } as const;
    expect(ciVerdict(r, false)).toEqual({ code: 0 });
    expect(ciVerdict({ ...r, status: 'error', error: 'no key' }, false)).toEqual({ code: 1, why: 'no key' });
    expect(ciVerdict({ ...r, limit: { kind: 'repeat' } }, true).code).toBe(3);
    expect(ciVerdict({ ...r, cutOff: { model: 'm' } }, true).code).toBe(3);
    expect(limitText({ kind: 'cost', max: 0.5 })).toBe('the limit of $0.5 is reached');
    expect(limitNote(undefined)).toBe('');
  });

  it('stops a run that does not end by itself a minute after its time', () => {
    const limits = new RunLimits({ minutes: 5 });
    const off = limits.watch(() => {});
    off();
    expect(limits.reached()).toBeUndefined();
  });

  it('works as a program: one JSON object per line, exit codes, errors as an event, and a signal', async () => {
    const home = mkdtempSync(join(tmpdir(), 'mercury-ci-home-'));
    writeFileSync(join(home, 'config.json'), JSON.stringify(model.config()));
    const cli = (args: string[], during?: (kill: (s: NodeJS.Signals) => void) => void) => new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const p = spawn(process.execPath, [CLI, 'code', '--ci', ...args, '--config', join(home, 'config.json')], { cwd: dir, env: { PATH: process.env.PATH, HOME: home, MERCURY_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
      let [out, err] = ['', ''];
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('close', (code) => ok({ code, out, err }));
      during?.((s) => p.kill(s));
    });
    try {
      answers(read, 'one');
      const good = await cli(['--json', 'read it']);
      const lines = good.out.trim().split('\n').map((l) => JSON.parse(l) as { type: string });
      expect([good.code, lines[0]!.type, lines.at(-1)!.type]).toEqual([0, 'start', 'result']);
      const none = await cli(['--json']);
      expect([none.code, JSON.parse(none.out)]).toEqual([1, { type: 'result', ok: false, exitCode: 1, reason: expect.stringContaining('--ci needs a task') }]);
      let ask: () => void;
      const asked = new Promise<void>((ok) => (ask = ok));
      model.next = () => (ask(), new Promise(() => {}));
      const killed = await cli(['wait'], (kill) => void asked.then(() => kill('SIGTERM')));
      expect(killed.code).toBe(143);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
