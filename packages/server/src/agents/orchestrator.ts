/**
 * Session-scoped background agent orchestrator (v5.4.0, §2bb).
 *
 * The chat SSE handler used to tie the in-flight generation to the request's stream:
 * when the browser EventSource closed (the user switched sessions) `onClose` aborted the
 * controller and killed the running turn — the prompt and its partial output were lost.
 *
 * This module decouples generation from the SSE connection. A `SessionAgent` owns the
 * background execution of one turn for a session: it buffers the concatenated delta text
 * and the ordered events it emits, forwards them live to any number of attached clients,
 * and keeps running to completion (persisting its assistant message exactly as before)
 * no matter how many clients detach. Clients attach/detach freely — a detach never aborts.
 * The only real abort path is an explicit user stop (handled by `/api/runs/:id/stop`) or
 * the orchestrator `delete` control operation.
 *
 * The `AgentOrchestrator` owns a map of agents, enforces a max-concurrency limit, and
 * auto-cleans finished agents after a short TTL so the map does not leak.
 */
import { newId, type MercuryEvent, type TurnOutput } from '@mercury/core';

/**
 * Agent events that are replayed/forwarded to attached chat streams. Kept in sync with the
 * set the chat route consumes; exported so the route uses a single source of truth.
 */
export const STREAM_EVENTS = new Set<string>([
  'run.start', 'run.end', 'tool.call', 'tool.result', 'tool.denied', 'tools.found', 'approval.request', 'approval.resolved',
  'subagent.spawn', 'subagent.end', 'decision', 'guardrail', 'thought', 'debug.paused', 'agent.status',
]);

export type AgentState = 'running' | 'paused' | 'done';

/** A sink for one attached client (an SSE stream writer). */
export interface AgentClient {
  send(event: string, data: unknown): void;
}

/** Minimal event-bus surface the orchestrator depends on (satisfied by core's EventBus). */
export interface BusLike {
  on(type: string, handler: (e: MercuryEvent) => void): () => void;
}

export interface SessionAgentInfo {
  sessionId: string;
  runId?: string;
  state: AgentState;
  startedAt: string;
  userId: string;
}

/** Map a completed turn result to the `done` SSE payload the web chat expects. */
function donePayload(r: TurnOutput): Record<string, unknown> {
  return {
    output: r.output,
    sessionId: r.sessionId,
    command: r.command,
    runId: r.run?.runId,
    status: r.run?.status,
    usage: r.run?.usage,
    model: r.run?.model,
    pattern: r.run?.pattern,
    data: r.data,
    queued: r.queued,
    receipt: r.run?.receipt,
    cutOff: r.run?.cutOff,
    limit: r.run?.limit,
    codeMode: r.run?.codeMode,
    check: r.run?.check,
    changes: r.run?.changes,
  };
}

/**
 * The background execution of a single turn for one session. Buffers deltas + events so a
 * client attaching mid-run is caught up immediately, then streamed live. Detaching a client
 * never aborts the run; only `abort()` (explicit stop/delete) does.
 */
export class SessionAgent {
  readonly id: string;
  readonly sessionId: string;
  readonly userId: string;
  readonly startedAt = new Date();
  runId?: string;
  state: AgentState = 'running';
  finishedAt?: Date;

  /** Full concatenated delta text streamed so far (replayed to late joiners). */
  private deltas = '';
  /** Ordered stream events emitted so far (replayed to late joiners). */
  private events: MercuryEvent[] = [];
  private clients = new Set<AgentClient>();
  /** Run ids (root + descendants) whose events belong to this turn. */
  private runs = new Set<string>();
  private off: () => void;
  private readonly controller = new AbortController();
  private result?: TurnOutput;
  private errorMsg?: string;
  private resolveDone!: () => void;
  readonly done: Promise<void>;

  constructor(bus: BusLike, opts: { id: string; sessionId: string; userId: string }) {
    this.id = opts.id;
    this.sessionId = opts.sessionId;
    this.userId = opts.userId;
    this.done = new Promise<void>((res) => (this.resolveDone = res));
    this.off = bus.on('*', (e) => this.onBusEvent(e));
  }

  /** Abort signal passed into the generation (aborted only on explicit stop/delete). */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  private onBusEvent(e: MercuryEvent): void {
    // Claim the root run for this session+user, then follow the parent→child chain (subagents).
    if (e.type === 'run.start' && e.userId === this.userId && e.sessionId === this.sessionId) {
      const parent = (e.data?.parentRunId as string | undefined) ?? undefined;
      if ((!parent && !this.runId) || (parent && this.runs.has(parent))) {
        if (!parent && !this.runId) this.runId = e.runId;
        if (e.runId) this.runs.add(e.runId);
      }
    }
    if (e.runId && this.runs.has(e.runId) && STREAM_EVENTS.has(e.type)) this.pushEvent(e);
  }

  /** Append streamed delta text; forward live unless paused. Called by the orchestrator. */
  pushDelta(text: string): void {
    this.deltas += text;
    if (this.state === 'running') for (const c of this.clients) c.send('delta', { text });
  }

  private pushEvent(e: MercuryEvent): void {
    this.events.push(e);
    if (this.state === 'running') for (const c of this.clients) c.send('event', e);
  }

  /**
   * Attach a client: replay the buffered output immediately (so switching back shows the
   * in-progress turn), then stream live updates. If the turn already finished, replay the
   * terminal `done`/`error` and do not retain the client. Returns a detach fn that only
   * removes the client — it never aborts the run.
   */
  attach(client: AgentClient): () => void {
    if (this.deltas) client.send('delta', { text: this.deltas, replace: true });
    for (const e of this.events) client.send('event', e);
    if (this.state === 'done') {
      if (this.result) client.send('done', donePayload(this.result));
      else if (this.errorMsg) client.send('error', { error: this.errorMsg });
      return () => undefined;
    }
    this.clients.add(client);
    return () => {
      this.clients.delete(client);
    };
  }

  /** Stop forwarding to attached clients but keep the agent alive and buffering. */
  pause(): void {
    if (this.state === 'running') this.state = 'paused';
  }

  /** Resume forwarding and replay the buffer so attached clients catch up on missed output. */
  resume(): void {
    if (this.state !== 'paused') return;
    this.state = 'running';
    for (const c of this.clients) {
      if (this.deltas) c.send('delta', { text: this.deltas, replace: true });
    }
  }

  /** Explicit abort (user stop / orchestrator delete). Passive detach never calls this. */
  abort(): void {
    this.controller.abort();
  }

  /** Mark the turn complete and flush the terminal `done` to attached clients. */
  complete(result: TurnOutput): void {
    if (this.state === 'done') return;
    this.result = result;
    const payload = donePayload(result);
    for (const c of this.clients) c.send('done', payload);
    this.finish();
  }

  /** Mark the turn failed and flush the terminal `error` to attached clients. */
  fail(message: string): void {
    if (this.state === 'done') return;
    this.errorMsg = message;
    for (const c of this.clients) c.send('error', { error: message });
    this.finish();
  }

  private finish(): void {
    this.state = 'done';
    this.finishedAt = new Date();
    this.clients.clear();
    this.off();
    this.resolveDone();
  }

  info(): SessionAgentInfo {
    return { sessionId: this.sessionId, runId: this.runId, state: this.state, startedAt: this.startedAt.toISOString(), userId: this.userId };
  }
}

/** Thrown by `start` when the max-concurrent live-agent limit is reached. */
export class OrchestratorBusyError extends Error {
  readonly status = 503;
  constructor(max: number) {
    super(`too many concurrent background agents (max ${max}); try again shortly`);
  }
}

export interface OrchestratorOptions {
  /** Max simultaneously live (running|paused) agents. Default 8. */
  maxConcurrent?: number;
  /** How long a finished agent is retained for late replay before cleanup. Default 120s. */
  ttlMs?: number;
  /** Map an internal error to a client-safe message (defaults to a generic text). */
  errorMapper?: (err: unknown) => string;
}

export interface StartOptions {
  sessionId: string;
  userId: string;
  /** The generation to run in the background — a call into `m.commands.handle`. */
  run: (hooks: { onDelta: (t: string) => void; signal: AbortSignal }) => Promise<TurnOutput>;
}

/** Owns session-scoped background agents: create (lazy), get, pause, resume, delete. */
export class AgentOrchestrator {
  private readonly agents = new Map<string, SessionAgent>();
  private readonly maxConcurrent: number;
  private readonly ttlMs: number;
  private readonly errorMapper: (err: unknown) => string;

  constructor(private readonly bus: BusLike, opts: OrchestratorOptions = {}) {
    this.maxConcurrent = opts.maxConcurrent ?? 8;
    this.ttlMs = opts.ttlMs ?? 120_000;
    this.errorMapper = opts.errorMapper ?? (() => 'the request failed; see server logs');
  }

  /** The live (running|paused) agent for a session, if any. */
  forSession(sessionId: string): SessionAgent | undefined {
    for (const a of this.agents.values()) if (a.sessionId === sessionId && a.state !== 'done') return a;
    return undefined;
  }

  /** Count of currently live agents. */
  activeCount(): number {
    let n = 0;
    for (const a of this.agents.values()) if (a.state !== 'done') n++;
    return n;
  }

  /** List agents (optionally scoped to one user). */
  list(userId?: string): SessionAgentInfo[] {
    return [...this.agents.values()].filter((a) => !userId || a.userId === userId).map((a) => a.info());
  }

  /**
   * Lazily start a background turn for a session. If a live agent already exists for the
   * session it is returned unchanged (defensive — the chat route only starts when the
   * session is idle). The returned agent runs to completion regardless of client attachment.
   */
  start(opts: StartOptions): SessionAgent {
    const existing = this.forSession(opts.sessionId);
    if (existing) return existing;
    if (this.activeCount() >= this.maxConcurrent) throw new OrchestratorBusyError(this.maxConcurrent);
    const agent = new SessionAgent(this.bus, { id: newId('sa'), sessionId: opts.sessionId, userId: opts.userId });
    this.agents.set(agent.id, agent);
    void this.drive(agent, opts.run);
    return agent;
  }

  private async drive(agent: SessionAgent, run: StartOptions['run']): Promise<void> {
    try {
      const r = await run({ onDelta: (t) => agent.pushDelta(t), signal: agent.signal });
      agent.complete(r);
    } catch (err) {
      agent.fail(this.errorMapper(err));
    } finally {
      const timer = setTimeout(() => this.agents.delete(agent.id), this.ttlMs);
      (timer as { unref?: () => void }).unref?.();
    }
  }

  pause(sessionId: string): boolean {
    const a = this.forSession(sessionId);
    if (!a) return false;
    a.pause();
    return true;
  }

  resume(sessionId: string): boolean {
    const a = this.forSession(sessionId);
    if (!a) return false;
    a.resume();
    return true;
  }

  /** Abort and remove a session's live agent (explicit delete). */
  delete(sessionId: string): boolean {
    const a = this.forSession(sessionId);
    if (!a) return false;
    a.abort();
    this.agents.delete(a.id);
    return true;
  }
}
