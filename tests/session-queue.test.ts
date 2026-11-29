/**
 * Confirm-and-queue FIFO session turn queue.
 *
 * Unit tests drive the transport-agnostic `SessionQueue` with deferred promises so the
 * busy detection, immediate queued acknowledgement (with position), strict in-order
 * drain, list and cancel behaviour are fully deterministic (no timers, no network).
 *
 * Integration tests drive the real `CommandProcessor.handle` on an isolated Mercury
 * (mock LLM): a normal turn runs and releases the slot, a turn submitted while the
 * session is busy comes back as a queued acknowledgement, the drained turn runs in
 * order into the same session, and the /queue command lists and cancels queued turns.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionQueue } from '@mercury/core';
import { makeMercury } from './helpers.js';

/** A promise plus its resolve handle, for ordering tests. */
function deferred<T = void>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('SessionQueue (unit)', () => {
  it('runs the first turn immediately and queues the rest in FIFO order', async () => {
    const q = new SessionQueue();
    const sid = 's1';
    const order: string[] = [];
    const gates = [deferred(), deferred(), deferred()];

    // Turn A claims the slot and "runs".
    expect(q.tryBegin(sid)).toBe(true);
    expect(q.isBusy(sid)).toBe(true);
    const runA = (async () => {
      await gates[0].promise;
      order.push('A');
      q.finish(sid);
    })();

    // B and C arrive while busy → queued, with increasing positions.
    const b = q.enqueue(sid, async () => {
      await gates[1].promise;
      order.push('B');
    }, { userId: 'u1', preview: 'B input' });
    const c = q.enqueue(sid, async () => {
      await gates[2].promise;
      order.push('C');
    }, { userId: 'u1', preview: 'C input' });
    expect(b.position).toBe(1);
    expect(c.position).toBe(2);
    expect(q.depth(sid)).toBe(2);

    // Drain strictly in order: A, then B, then C.
    gates[0].resolve();
    await runA;
    gates[1].resolve();
    await new Promise((r) => setTimeout(r, 0));
    gates[2].resolve();
    await new Promise((r) => setTimeout(r, 0));
    // allow the final finish() microtasks to settle
    await new Promise((r) => setTimeout(r, 0));

    expect(order).toEqual(['A', 'B', 'C']);
    expect(q.isBusy(sid)).toBe(false);
    expect(q.depth(sid)).toBe(0);
  });

  it('isolates queues per session', () => {
    const q = new SessionQueue();
    expect(q.tryBegin('a')).toBe(true);
    expect(q.tryBegin('b')).toBe(true); // different session, independent slot
    q.enqueue('a', async () => {}, { preview: 'x' });
    expect(q.depth('a')).toBe(1);
    expect(q.depth('b')).toBe(0);
  });

  it('tryBegin is idempotent-safe: a second begin while busy fails', () => {
    const q = new SessionQueue();
    expect(q.tryBegin('s')).toBe(true);
    expect(q.tryBegin('s')).toBe(false);
  });

  it('lists queued turns scoped by session and user', () => {
    const q = new SessionQueue();
    q.tryBegin('s');
    q.enqueue('s', async () => {}, { userId: 'u1', preview: 'one' });
    q.enqueue('s', async () => {}, { userId: 'u2', preview: 'two' });
    expect(q.list({ sessionId: 's' })).toHaveLength(2);
    expect(q.list({ sessionId: 's', userId: 'u1' })).toHaveLength(1);
    expect(q.list({ userId: 'u2' })[0].preview).toBe('two');
  });

  it('cancels a queued (not-yet-started) turn by id, honouring the user scope', async () => {
    const q = new SessionQueue();
    const sid = 's';
    const order: string[] = [];
    const gateA = deferred();
    q.tryBegin(sid);
    const runA = (async () => { await gateA.promise; order.push('A'); q.finish(sid); })();
    const b = q.enqueue(sid, async () => { order.push('B'); }, { userId: 'u1', preview: 'b' });
    const c = q.enqueue(sid, async () => { order.push('C'); }, { userId: 'u1', preview: 'c' });

    // Wrong user cannot cancel.
    expect(q.cancel(b.id, 'someone-else')).toBe(false);
    // Owner cancels B before it runs.
    expect(q.cancel(b.id, 'u1')).toBe(true);
    expect(q.depth(sid)).toBe(1);
    // Cancelling an unknown id returns false.
    expect(q.cancel('q_nope')).toBe(false);

    gateA.resolve();
    await runA;
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    // B was cancelled, so only A then C ran.
    expect(order).toEqual(['A', 'C']);
    expect(q.cancel(c.id)).toBe(false); // already drained
  });

  it('a failing queued turn does not wedge the queue (drain continues)', async () => {
    const q = new SessionQueue();
    const sid = 's';
    const order: string[] = [];
    const gateA = deferred();
    q.tryBegin(sid);
    const runA = (async () => { await gateA.promise; order.push('A'); q.finish(sid); })();
    q.enqueue(sid, async () => { order.push('B'); throw new Error('boom'); }, { preview: 'b' });
    q.enqueue(sid, async () => { order.push('C'); }, { preview: 'c' });

    gateA.resolve();
    await runA;
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    expect(order).toEqual(['A', 'B', 'C']);
    expect(q.isBusy(sid)).toBe(false);
  });
});

describe('session queue wiring (CommandProcessor + Mercury, mock LLM)', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let p: Awaited<ReturnType<Awaited<ReturnType<typeof makeMercury>>['m']['localPrincipal']>>;

  beforeEach(async () => {
    ctx = await makeMercury();
    p = await ctx.m.localPrincipal();
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('a normal turn runs and leaves the session idle (slot released)', async () => {
    const { m } = ctx;
    const r = await m.commands.handle({ principal: p, input: 'hello', platform: 'cli' });
    expect(r.queued).toBeUndefined();
    expect(r.output.length).toBeGreaterThan(0);
    expect(m.queue.isBusy(r.sessionId)).toBe(false);
  });

  it('returns an immediate queued acknowledgement with position when the session is busy', async () => {
    const { m } = ctx;
    // Create a session and simulate a turn already running in it.
    const first = await m.commands.handle({ principal: p, input: 'first', platform: 'cli' });
    const sid = first.sessionId;
    expect(m.queue.tryBegin(sid)).toBe(true); // hold the slot (simulate in-flight turn)

    const r = await m.commands.handle({ principal: p, input: 'follow-up while busy', platform: 'cli', sessionId: sid });
    expect(r.queued).toBeDefined();
    expect(r.queued!.position).toBe(1);
    expect(r.output).toMatch(/queued at position 1/i);
    expect(m.queue.list({ sessionId: sid })).toHaveLength(1);

    // Draining the slot runs the queued turn into the SAME session.
    const before = m.memory.episodic.messages(sid).length;
    m.queue.finish(sid);
    for (let i = 0; i < 50 && m.queue.isBusy(sid); i++) await new Promise((res) => setTimeout(res, 20));
    expect(m.queue.isBusy(sid)).toBe(false);
    const after = m.memory.episodic.messages(sid).length;
    expect(after).toBeGreaterThan(before); // the queued turn actually ran and recorded
  });

  it('/queue lists and /queue cancel drops a queued turn; slash commands bypass the queue', async () => {
    const { m } = ctx;
    const first = await m.commands.handle({ principal: p, input: 'first', platform: 'cli' });
    const sid = first.sessionId;
    expect(m.queue.tryBegin(sid)).toBe(true);

    const q1 = await m.commands.handle({ principal: p, input: 'queued one', platform: 'cli', sessionId: sid });
    expect(q1.queued).toBeDefined();

    // /queue is a control command — it runs immediately even while busy.
    const list = await m.commands.handle({ principal: p, input: '/queue', platform: 'cli', sessionId: sid });
    expect(list.command).toBe('queue');
    expect(list.output).toContain(q1.queued!.id);

    const cancel = await m.commands.handle({ principal: p, input: `/queue cancel ${q1.queued!.id}`, platform: 'cli', sessionId: sid });
    expect(cancel.output).toMatch(/cancelled/i);
    expect(m.queue.list({ sessionId: sid })).toHaveLength(0);

    // Release the simulated in-flight slot so nothing drains.
    m.queue.finish(sid);
    expect(m.queue.isBusy(sid)).toBe(false);
  });
});
