/**
 * v6.5.0 (GAPS §2cr): long runs. Room is made in the conversation without losing the task, a model that
 * repeats itself is stopped, and what a stopped run had done stays in the conversation.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_PRINCIPAL, headAndTail, type ChatMessage } from '@mercury/core';
import { changedFiles, clearOldToolOutputs, compressMessages, countTokens, shortenLong, SUMMARY_MARK, transcriptOf } from '../packages/core/src/agent/compression.js';
import { StandInModel, type SentBody } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

const user = (content: string): ChatMessage => ({ role: 'user', content });
const call = (id: string, name: string, args: Record<string, unknown> = {}): ChatMessage => ({ role: 'assistant', content: '', toolCalls: [{ id, name, arguments: args }] });
const result = (id: string, name: string, content: string): ChatMessage => ({ role: 'tool', toolCallId: id, name, content });

/** Every tool result has its call right before it, every call its result: providers reject anything else. */
function wellFormed(messages: Array<{ role: string; toolCallId?: string; toolCalls?: Array<{ id: string }> }>): boolean {
  let open = new Set<string>();
  for (const m of messages) {
    if (m.role === 'tool') {
      if (!open.delete(m.toolCallId!)) return false;
    } else {
      if (open.size) return false;
      open = new Set(m.toolCalls?.map((c) => c.id));
    }
  }
  return !open.size;
}
const sentWellFormed = (b: SentBody): boolean => wellFormed(b.messages.map((m) => ({ role: m.role, toolCallId: m.tool_call_id, toolCalls: m.tool_calls })));

describe('making room', () => {
  const long = 'x'.repeat(2000);
  const run: ChatMessage[] = [
    { role: 'system', content: 'prompt' }, user('the task'),
    call('1', 'write_file', { path: 'src/a.ts' }), result('1', 'write_file', long),
    call('2', 'read_file', { path: 'src/b.ts' }), result('2', 'read_file', long),
    call('3', 'terminal', { command: 'npm test' }), result('3', 'terminal', long),
  ];

  it('drops outputs of older calls first and names the tool', () => {
    const r = clearOldToolOutputs(run, 2);
    expect(r.cleared).toBe(2);
    expect(r.messages[3]!.content).toMatch(/removed this output of write_file \(2000 characters\)/);
    expect(r.messages.at(-1)!.content).toBe(long);
    expect(run[3]!.content).toBe(long); // the stored conversation keeps it
  });

  it('a summary keeps the prompt, the task and whole pairs of call and result', async () => {
    const r = await compressMessages(run, 1, async (t) => {
      expect(t).toContain('src/b.ts');
      return 'what happened';
    });
    expect(r.messages[0]!.content).toBe('prompt');
    expect(r.messages[1]!.content.startsWith(SUMMARY_MARK)).toBe(true);
    expect(r.messages[1]!.content).toContain('what happened');
    expect(r.messages[1]!.content).toContain('Files changed in the summarised part: src/a.ts');
    expect(r.messages[2]).toEqual(user('the task'));
    expect(wellFormed(r.messages)).toBe(true);
    expect(r.removed).toBe(4);
  });

  it('a second summary carries on what the first one said', async () => {
    const first = await compressMessages(run, 1, async () => 'first part');
    const more = [...first.messages, call('4', 'edit_file', { path: 'src/c.ts' }), result('4', 'edit_file', 'ok'), call('5', 'terminal'), result('5', 'terminal', 'ok')];
    let seen = '';
    const second = await compressMessages(more, 1, async (t) => ((seen = t), 'both parts'));
    expect(seen).toContain('first part');
    expect(second.messages.filter((m) => m.content.startsWith(SUMMARY_MARK))).toHaveLength(1);
    expect(changedFiles(second.messages)).toEqual(['src/a.ts', 'src/c.ts']);
  });

  it('without a working model the requests are kept, and a stop stays a stop', async () => {
    const r = await compressMessages(run, 1, async () => Promise.reject(new Error('quota')));
    expect(r.summary).toContain('No model could summarise this part (quota)');
    expect(r.summary).toContain('the task');
    const stop = Object.assign(new Error('stopped'), { code: 'run_stopped' });
    await expect(compressMessages(run, 1, async () => Promise.reject(stop))).rejects.toBe(stop);
  });

  it('a long excerpt loses middles before whole messages, and never the earlier summary', () => {
    const many = [{ role: 'system', content: `${SUMMARY_MARK} earlier` } as ChatMessage, ...Array.from({ length: 300 }, (_, i) => user(`${i} ${'y'.repeat(3000)}`))];
    const t = transcriptOf(many, 20_000);
    expect(t.length).toBeLessThan(21_000);
    expect(t).toContain('earlier');
    expect(t).toContain('299 y');
    expect(t).toMatch(/older messages are left out/);
  });

  it('last resort: long messages are shortened until the rest fits', () => {
    const big = [user('task'), result('1', 'terminal', 'z'.repeat(80_000))];
    const out = shortenLong(big, (m) => countTokens(m) < 3000);
    expect(countTokens(out)).toBeLessThan(3000);
    expect(out[0]!.content).toBe('task');
  });

  it('an output that is cut keeps its end: that is where a build says what failed', () => {
    const cut = headAndTail(`start ${'.'.repeat(5000)} FAILED here`, 1000);
    expect(cut.length).toBeLessThan(1200);
    expect(cut.startsWith('start')).toBe(true);
    expect(cut.endsWith('FAILED here')).toBe(true);
  });
});

describe('in a running Mercury', () => {
  const model = new StandInModel();
  const principal = SYSTEM_PRINCIPAL;
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(() => model.reset());
  afterEach(() => ctx.close());
  const isSummary = (b: SentBody) => b.messages[0]!.content.startsWith('Summarise this conversation excerpt');
  const calc = (n: number) => [{ name: 'calculator', args: { expression: `${n}+1` } }];

  it('stops a model that repeats one call, and tells it first', async () => {
    ctx = await makeMercury({ ...model.config(), agent: { maxIterations: 40 } });
    model.next = (b) => (b.tools?.length ? calc(1) : 'I was stuck');
    const r = await ctx.m.agent.run({ input: 'go', principal, pattern: 'react', platform: 'test' });
    expect(r.output).toBe('I was stuck');
    expect(model.bodies).toHaveLength(7); // six times the call, then the closing answer
    expect(model.bodies[3]!.messages.at(-1)!.content).toContain('exactly this result 3 times in a row');
    expect(model.last.messages.at(-1)!.content).toContain('repeated the same call 6 times');
    // Different calls are no repetition.
    model.reset();
    model.next = (b, n) => (b.tools?.length && n < 12 ? calc(n) : 'fine');
    expect((await ctx.m.agent.run({ input: 'go', principal, pattern: 'react', platform: 'test' })).output).toBe('fine');
  });

  it('keeps what a stopped run had done', async () => {
    ctx = await makeMercury(model.config());
    const stop = new AbortController();
    model.next = async (_b, n) => {
      if (n === 1) return calc(41);
      stop.abort();
      await new Promise((r) => setTimeout(r, 50));
      return 'too late';
    };
    const r = await ctx.m.agent.run({ input: 'work', principal, pattern: 'react', platform: 'test', signal: stop.signal });
    expect(r.status).toBe('stopped');
    const kept = ctx.m.memory.episodic.messages(r.sessionId, 50);
    expect(kept.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(kept[2]!.content).toContain('42');
    model.reset();
    await ctx.m.agent.run({ input: 'continue', principal, pattern: 'react', platform: 'test', sessionId: r.sessionId });
    expect(model.last.messages.some((m) => m.role === 'tool' && m.content.includes('42'))).toBe(true);
    expect(sentWellFormed(model.last)).toBe(true);
  });

  it('summarises once, keeps the task, and uses the summary for the next message', async () => {
    ctx = await makeMercury({ ...model.config(24_000), agent: { maxIterations: 40 } });
    const text = 'lorem ipsum dolor '.repeat(900);
    let step = 0;
    model.next = (b) => {
      if (isSummary(b)) return JSON.stringify({ summary: 'THE SUMMARY' });
      return b.tools?.length && ++step <= 14 ? [{ name: 'calculator', args: { expression: `${step}+1` } }, { name: 'text_transform', args: { text: `${step} ${text}`, op: 'upper' } }] : 'finished';
    };
    const r = await ctx.m.agent.run({ input: 'THE TASK', principal, pattern: 'react', platform: 'test' });
    expect(r.output).toBe('finished');
    const summaries = model.bodies.filter(isSummary).length;
    expect(summaries).toBeGreaterThan(0);
    for (const b of model.bodies.filter((x) => !isSummary(x))) {
      expect(b.messages.some((m) => m.role === 'user' && m.content === 'THE TASK')).toBe(true);
      expect(sentWellFormed(b)).toBe(true);
    }
    model.reset();
    model.next = (b) => (isSummary(b) ? 'again' : 'next');
    await ctx.m.agent.run({ input: 'and now', principal, pattern: 'react', platform: 'test', sessionId: r.sessionId });
    expect(model.bodies.filter(isSummary)).toHaveLength(0);
    expect(model.last.messages.some((m) => m.content.includes('THE SUMMARY'))).toBe(true);
    expect(sentWellFormed(model.last)).toBe(true);
  });
});
