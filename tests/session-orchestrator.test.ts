/**
 * Session-scoped background agent orchestrator (v5.4.0, §2bb).
 *
 * Unit tests drive `AgentOrchestrator` / `SessionAgent` with a fake event bus and a deferred run so
 * the buffer/replay, pause/resume/delete, lazy creation + reuse + TTL cleanup, and max-concurrency
 * behaviours are fully deterministic (no network, timers only where the TTL is explicitly asserted).
 *
 * The integration test drives the real `CommandProcessor.handle` on an isolated Mercury (mock LLM)
 * through the orchestrator and proves the core fix: a client that disconnects (detaches) does NOT
 * abort the in-flight generation — the run completes and the assistant message is persisted.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentOrchestrator, OrchestratorBusyError, type AgentClient, type BusLike } from '@mercury/server';
import { newId, type MercuryEvent, type TurnOutput } from '@mercury/core';
import { makeMercury } from './helpers.js';

/** A promise plus its resolve handle, for ordering tests. */
function deferred<T = void>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Minimal in-memory bus satisfying BusLike, with an `emit` to drive run-claim tests. */
class FakeBus implements BusLike {
  private handlers = new Set<(e: MercuryEvent) => void>();
  on(_type: string, handler: (e: MercuryEvent) => void): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }
  emit(e: MercuryEvent): void {
    for (const h of [...this.handlers]) h(e);
  }
}

/** A fake attached client that records every forwarded (event, data) pair. */
function recorder(): { client: AgentClient; got: Array<{ event: string; data: unknown }> } {
  const got: Array<{ event: string; data: unknown }> = [];
  return { got, client: { send: (event, data) => got.push({ event, data }) } };
}

/** Minimal valid TurnOutput. */
function turn(output: string, sessionId: string, runId = 'r1'): TurnOutput {
  return { output, sessionId, run: { runId, status: 'completed' } } as unknown as TurnOutput;
}

describe('AgentOrchestrator / SessionAgent (unit)', () => {
  it('a detach never aborts the run; the generation completes regardless of attached clients', async () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { ttlMs: 1000 });
    const gate = deferred<TurnOutput>();
    let seenSignal: AbortSignal | undefined;
    const agent = orch.start({
      sessionId: 's1', userId: 'u1',
      run: ({ onDelta, signal }) => { seenSignal = signal; onDelta('partial'); return gate.promise; },
    });
    // A client attaches then immediately detaches (simulating the browser closing the SSE on a switch).
    const { client } = recorder();
    const detach = agent.attach(client);
    detach();
    // The run is still pending and NOT aborted.
    expect(seenSignal?.aborted).toBe(false);
    expect(agent.state).toBe('running');
    // Completing the run resolves done cleanly.
    gate.resolve(turn('partial done', 's1'));
    await agent.done;
    expect(agent.state).toBe('done');
    expect(seenSignal?.aborted).toBe(false);
  });

  it('a client attaching mid-run receives the replayed buffer (deltas + events) then live updates', async () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { ttlMs: 1000 });
    const gate = deferred<TurnOutput>();
    const agent = orch.start({
      sessionId: 's2', userId: 'u1',
      run: ({ onDelta }) => { onDelta('Hello '); onDelta('world'); return gate.promise; },
    });
    // Drive a claimed run event through the bus so it is buffered for replay too.
    bus.emit({ type: 'run.start', runId: 'run2', userId: 'u1', sessionId: 's2', data: { input: 'hi' } } as unknown as MercuryEvent);
    bus.emit({ type: 'tool.call', runId: 'run2', userId: 'u1', sessionId: 's2', data: { name: 'search' } } as unknown as MercuryEvent);

    const { client, got } = recorder();
    agent.attach(client);
    // Buffer replayed immediately: the full delta text with replace:true, then the buffered events.
    expect(got[0]).toEqual({ event: 'delta', data: { text: 'Hello world', replace: true } });
    expect(got.some((g) => g.event === 'event' && (g.data as MercuryEvent).type === 'run.start')).toBe(true);
    expect(got.some((g) => g.event === 'event' && (g.data as MercuryEvent).type === 'tool.call')).toBe(true);

    // Live updates after attach are forwarded.
    agent.pushDelta('!');
    expect(got.at(-1)).toEqual({ event: 'delta', data: { text: '!' } });

    // On completion the client gets a terminal done.
    gate.resolve(turn('Hello world!', 's2', 'run2'));
    await agent.done;
    expect(got.some((g) => g.event === 'done')).toBe(true);
  });

  it('a client attaching AFTER completion replays the terminal done and is not retained', async () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { ttlMs: 1000 });
    const gate = deferred<TurnOutput>();
    const agent = orch.start({ sessionId: 's3', userId: 'u1', run: ({ onDelta }) => { onDelta('done text'); return gate.promise; } });
    gate.resolve(turn('done text', 's3'));
    await agent.done;

    const { client, got } = recorder();
    const detach = agent.attach(client);
    expect(got.some((g) => g.event === 'delta' && (g.data as { replace?: boolean }).replace)).toBe(true);
    expect(got.some((g) => g.event === 'done')).toBe(true);
    // No further forwarding and detach is a no-op (agent already finished).
    expect(() => detach()).not.toThrow();
  });

  it('pause stops forwarding, resume replays the buffer, delete aborts and removes the agent', async () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { ttlMs: 1000 });
    const gate = deferred<TurnOutput>();
    let seenSignal: AbortSignal | undefined;
    const agent = orch.start({
      sessionId: 's4', userId: 'u1',
      run: ({ onDelta, signal }) => { seenSignal = signal; onDelta('a'); return gate.promise; },
    });
    const { client, got } = recorder();
    agent.attach(client);
    got.length = 0; // ignore the initial replay

    // Paused: new output is buffered but NOT forwarded.
    expect(orch.pause('s4')).toBe(true);
    agent.pushDelta('b');
    expect(got).toEqual([]);

    // Resumed: the full buffer ('ab') is replayed with replace:true.
    expect(orch.resume('s4')).toBe(true);
    expect(got.some((g) => g.event === 'delta' && (g.data as { text: string; replace?: boolean }).text === 'ab' && (g.data as { replace?: boolean }).replace)).toBe(true);

    // Delete aborts the run signal and removes the live agent.
    expect(orch.delete('s4')).toBe(true);
    expect(seenSignal?.aborted).toBe(true);
    expect(orch.forSession('s4')).toBeUndefined();
    gate.resolve(turn('ab', 's4')); // let the pending run settle without leaking
  });

  it('pause/resume/delete on an unknown session return false', () => {
    const orch = new AgentOrchestrator(new FakeBus());
    expect(orch.pause('nope')).toBe(false);
    expect(orch.resume('nope')).toBe(false);
    expect(orch.delete('nope')).toBe(false);
  });

  it('lazily creates one agent per session, reuses it while live, and cleans up after the TTL', async () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { ttlMs: 30 });
    const gate = deferred<TurnOutput>();
    const run = () => gate.promise;
    const a1 = orch.start({ sessionId: 's5', userId: 'u1', run });
    const a2 = orch.start({ sessionId: 's5', userId: 'u1', run }); // same live session → reused
    expect(a2).toBe(a1);
    expect(orch.activeCount()).toBe(1);
    expect(orch.forSession('s5')).toBe(a1);

    gate.resolve(turn('x', 's5'));
    await a1.done;
    // A finished agent is no longer "live".
    expect(orch.forSession('s5')).toBeUndefined();
    expect(orch.activeCount()).toBe(0);
    // ...and is dropped from the map entirely after the TTL.
    await new Promise((r) => setTimeout(r, 60));
    expect(orch.list()).toHaveLength(0);
  });

  it('enforces the max-concurrency limit with OrchestratorBusyError (503)', () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { maxConcurrent: 1 });
    const gate = deferred<TurnOutput>();
    orch.start({ sessionId: 'a', userId: 'u1', run: () => gate.promise });
    let thrown: unknown;
    try { orch.start({ sessionId: 'b', userId: 'u1', run: () => gate.promise }); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(OrchestratorBusyError);
    expect((thrown as OrchestratorBusyError).status).toBe(503);
    gate.resolve(turn('x', 'a'));
  });

  it('list() is scoped by user id', () => {
    const bus = new FakeBus();
    const orch = new AgentOrchestrator(bus, { maxConcurrent: 10 });
    const gate = deferred<TurnOutput>();
    orch.start({ sessionId: 's-u1', userId: 'u1', run: () => gate.promise });
    orch.start({ sessionId: 's-u2', userId: 'u2', run: () => gate.promise });
    expect(orch.list('u1')).toHaveLength(1);
    expect(orch.list('u1')[0].sessionId).toBe('s-u1');
    expect(orch.list()).toHaveLength(2); // unscoped sees all
    gate.resolve(turn('x', 's-u1'));
  });
});

describe('orchestrator + CommandProcessor + Mercury (mock LLM): disconnect does not lose the turn', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let p: Awaited<ReturnType<Awaited<ReturnType<typeof makeMercury>>['m']['localPrincipal']>>;

  beforeEach(async () => {
    ctx = await makeMercury();
    p = await ctx.m.localPrincipal();
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('the SSE client disconnecting mid-generation does not abort the run; the assistant message is persisted', async () => {
    const { m } = ctx;
    const orch = new AgentOrchestrator(m.bus, { ttlMs: 50 });
    const sessionId = newId('ses');
    const agent = orch.start({
      sessionId, userId: p.userId,
      run: ({ onDelta, signal }) => m.commands.handle({ principal: p, input: 'remember this prompt', platform: 'web', sessionId, signal, onDelta }),
    });
    // A client attaches, then disconnects almost immediately (like switching sessions).
    const { client } = recorder();
    const detach = agent.attach(client);
    detach();

    // The generation keeps running to completion despite the detach.
    await agent.done;

    const msgs = m.memory.episodic.messages(sessionId);
    expect(msgs.length).toBeGreaterThan(0);
    expect(msgs.some((x) => x.role === 'user' && /remember this prompt/.test(x.content))).toBe(true);
    expect(msgs.some((x) => x.role === 'assistant' && x.content.trim().length > 0)).toBe(true);
    expect(orch.forSession(sessionId)).toBeUndefined(); // finished agent is no longer live
  });
});
