/**
 * Concrete skills and lessons: what a model writes about a run is kept only when the recorded calls bear
 * it out, and recurring tool errors reach the next prompt together with what helped.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isConcrete, loadRunTrace, newId, nowIso, parseDistilledSkill, type DistilledSkill } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { makeMercury } from './helpers.js';

interface Call { tool: string; args?: Record<string, unknown>; ok?: boolean; error?: string; untrusted?: boolean }

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let m: Mercury;

function run(input: string, calls: Call[], o: { output?: string; verdict?: string; at?: string } = {}): string {
  const id = newId('run');
  const at = o.at ?? nowIso();
  m.db.run('INSERT INTO runs (id, user_id, kind, status, input, output, depth, started_at, ended_at, model) VALUES (?,?,?,?,?,?,0,?,?,?)', id, 'admin', 'chat', 'completed', input, o.output ?? 'Done.', at, at, 'some/model');
  let n = 0;
  const ev = (type: string, data: unknown): void => m.db.run('INSERT INTO events (id, run_id, user_id, type, ts, data) VALUES (?,?,?,?,?,?)', newId('evt'), id, 'admin', type, new Date(Date.parse(at) + n++).toISOString(), JSON.stringify(data));
  for (const [i, c] of calls.entries()) {
    ev('tool.call', { id: `c${i}`, name: c.tool, args: JSON.stringify(c.args ?? {}) });
    ev('tool.result', { id: `c${i}`, name: c.tool, ok: c.ok !== false, durationMs: 5, untrusted: c.untrusted === true, ...(c.error ? { error: c.error } : {}) });
    if (c.untrusted) ev('taint.mark', { source: c.tool });
  }
  if (o.verdict) m.db.run('INSERT INTO reflections (id, run_id, user_id, score, verdict, lessons, data, created_at) VALUES (?,?,?,?,?,?,?,?)', newId('ref'), id, 'admin', 0.2, o.verdict, '[]', '{}', at);
  return id;
}

const CALLS: Call[] = [
  { tool: 'write_file', args: { path: 'sum.c', content: 'int main(){}' }, ok: false, error: 'read it first' },
  { tool: 'read_file', args: { path: 'sum.c' } },
  { tool: 'write_file', args: { path: 'sum.c', content: 'int main(){return 0;}' } },
  { tool: 'terminal', args: { command: 'gcc -Wall sum.c -o sum && ./sum' } },
];
const SKILL = {
  name: 'Compile and run C file',
  task: 'Compile a C file and show what it prints',
  examples: ['build and start my C program', 'does this C source compile?'],
  whenToUse: 'For a single C file without a makefile; not for whole projects.',
  inputs: [{ name: 'source', description: 'path of the C file', example: 'sum.c' }],
  steps: [
    { tool: 'read_file', args: { path: '{source}' }, why: 'needed before the file may be changed' },
    { tool: 'terminal', args: { command: 'gcc -Wall {source} -o program && ./program' }, why: 'compiles and starts it' },
  ],
  pitfalls: ['write_file refuses to change a file that was not read: call read_file first'],
  check: 'gcc prints nothing and the exit code is 0',
  result: 'the output of the program',
};
const answer = (skill: unknown): string => JSON.stringify({ skill });

beforeEach(async () => {
  ctx = await makeMercury({ skills: { distill: { enabled: true, autoApprove: false, minToolCalls: 2 } }, learning: { enabled: true } } as never);
  m = ctx.m;
});
afterEach(async () => ctx.close());

const weakSkill = (over: Partial<DistilledSkill> = {}): DistilledSkill => {
  const src = run('please compile sum.c', CALLS);
  m.distiller.distillFromRun(src);
  const s = m.distiller.store.list()[0]!;
  Object.assign(s, over);
  return m.distiller.store.save(s);
};

describe('the gate for skills written by a model', () => {
  it('accepts a skill that the recorded calls bear out', () => {
    const trace = loadRunTrace(m.db, run('compile sum.c', CALLS))!;
    const r = parseDistilledSkill(answer(SKILL), trace);
    expect(r.problems).toEqual([]);
    expect(r.skill?.name).toBe('compile-and-run-c-file');
    expect(r.skill?.params.map((p) => p.name)).toEqual(['source']);
  });

  it('names what is wrong with an invented tool, an invented argument, an unknown slot and a missing check', () => {
    const trace = loadRunTrace(m.db, run('compile sum.c', CALLS))!;
    const r = parseDistilledSkill(answer({ ...SKILL, name: 'compile', check: '', steps: [{ tool: 'compile_c', args: {} }, { tool: 'terminal', args: { command: '{other}', shell: 'zsh' } }] }), trace);
    expect(r.skill).toBeNull();
    const all = r.problems.join('\n');
    for (const part of ['"name"', 'compile_c', 'shell', '{other}', '"check"']) expect(all).toContain(part);
  });

  it('puts the inputs in place of the old values and drops a repeated call', () => {
    const trace = loadRunTrace(m.db, run('compile sum.c', CALLS))!;
    const steps = [{ tool: 'read_file', args: { path: 'sum.c' } }, { tool: 'read_file', args: { path: '{source}' } }, { tool: 'terminal', args: { command: 'gcc -Wall sum.c -o sum' } }];
    const r = parseDistilledSkill(answer({ ...SKILL, steps }), trace);
    expect(r.skill?.steps).toEqual([{ tool: 'read_file', args: { path: '{source}' } }, { tool: 'terminal', args: { command: 'gcc -Wall {source} -o sum' } }]);
  });

  it('takes "no skill" as an answer and anything else than JSON as a problem', () => {
    const trace = loadRunTrace(m.db, run('compile sum.c', CALLS))!;
    expect(parseDistilledSkill('{"skill": null, "reason": "one-off"}', trace)).toEqual({ skill: null, problems: [] });
    expect(parseDistilledSkill('sorry', trace).problems).toHaveLength(1);
  });
});

describe('distilling with a model', () => {
  it('asks once more with the problems, stores the details and shows them in the prompt', async () => {
    const prompts: string[] = [];
    m.distiller.useModel(async (p) => { prompts.push(p); return answer(prompts.length === 1 ? { ...SKILL, check: '' } : SKILL); });
    const { skill } = await m.distiller.distillWithModel(run('compile sum.c', CALLS));
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('"check" must say');
    expect(m.distiller.store.get(skill!.id)?.details?.pitfalls[0]).toContain('read_file first');
    m.distiller.approve(skill!.id);
    const hint = m.distiller.match('does this C source compile?');
    expect(JSON.stringify(hint)).toContain('gcc -Wall {source}');
    expect(JSON.stringify(hint)).toContain('Check: gcc prints nothing');
  });

  it('rewrites an old list of calls and retires one that holds nothing', async () => {
    const weak = weakSkill();
    m.distiller.useModel(async () => answer(SKILL));
    await m.distiller.catchUp({ runs: 1, weak: 5 });
    const now = m.distiller.store.get(weak.id)!;
    expect(now.name).toBe('compile-and-run-c-file');
    expect(now.details?.steps).toHaveLength(2);
    m.distiller.store.save({ ...now, details: undefined, status: 'pending' });
    m.distiller.useModel(async () => '{"skill": null}');
    const r = await m.distiller.catchUp({ runs: 1, weak: 5 });
    expect(r.retired).toBe(1);
    expect(m.distiller.store.get(weak.id)?.status).toBe('retired');
  });

  it('keeps a skill from a run with outside content for a person, even with auto-approve on', async () => {
    m.config.skills.distill.autoApprove = true;
    m.distiller.useModel(async () => answer(SKILL));
    const tainted = await m.distiller.distillWithModel(run('compile sum.c', [{ tool: 'web_fetch', args: { url: 'https://example.com' }, untrusted: true }, ...CALLS]));
    expect(tainted.skill?.status).toBe('pending');
  });

  it('writes nothing for a run that was rated poor', async () => {
    let asked = 0;
    m.distiller.useModel(async () => { asked += 1; return answer(SKILL); });
    expect((await m.distiller.distillWithModel(run('compile sum.c', CALLS, { verdict: 'needs_improvement' }))).skill).toBeUndefined();
    expect(asked).toBe(0);
  });
});

describe('lessons', () => {
  it('drops a sentence that fits any task and keeps one that names something', () => {
    const trace = loadRunTrace(m.db, run('compile sum.c', CALLS));
    expect(isConcrete('Verify the results carefully before answering.', trace)).toBe(false);
    expect(isConcrete('Call read_file before write_file changes an existing file.', trace)).toBe(true);
  });

  it('counts recurring tool errors, finds what helped and tells the next run', () => {
    for (let i = 0; i < 4; i += 1) run(`compile sum.c, attempt ${i}`, CALLS, { at: new Date(Date.now() - 60_000 * (i + 1)).toISOString() });
    const last = run('compile sum.c again', CALLS);
    m.learning.recordOutcome({ type: 'run.end', runId: last, userId: 'admin', data: { status: 'completed' } } as never);
    const l = m.learning.toolLessons()[0]!;
    expect(l).toMatchObject({ tool: 'write_file', occurrences: 5, recovered: 5, remedy: 'call read_file first' });
    const hint = m.learning.hintFor('compile sum.c for me', 'admin');
    expect(JSON.stringify(hint)).toContain('call read_file first');
  });
});
