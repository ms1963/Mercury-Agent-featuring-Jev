/**
 * Per-session confirm-and-queue FIFO turn queue.
 *
 * A session is strictly serial: only one turn runs at a time. When a new turn is
 * submitted while that session is already busy, it is enqueued FIFO and the caller
 * receives an immediate "queued" acknowledgement (with its position) instead of the
 * turn running concurrently or blocking silently. When the running turn finishes the
 * queue drains in order, one turn at a time.
 *
 * Because every queued turn drains into the *same* session, a follow-up submitted
 * mid-turn (for example to add information to the request already in flight) is
 * processed with the just-completed turn's full context — its answer and any tool
 * results — already in the session history, so it flows as a continuation rather than
 * an isolated, context-free conversation.
 *
 * The module is transport-agnostic: it only coordinates "who runs next" via opaque
 * `DrainTask` thunks, so the CLI REPL, the web chat and the HTTP API all share one
 * tested implementation. It touches no LLM, network, database or filesystem.
 */
import { newId, nowIso } from '../types/common.js';

/** A not-yet-started turn waiting in a session's FIFO queue. */
export interface QueuedTurn {
  /** Stable id used to cancel this specific queued turn. */
  id: string;
  sessionId: string;
  /** Owner of the turn (used to scope list/cancel for non-admin callers). */
  userId?: string;
  /** Short preview of the queued input (for list output). */
  preview: string;
  /** ISO timestamp of when it was enqueued. */
  enqueuedAt: string;
}

/** Result of enqueuing a turn behind a busy session. */
export interface EnqueueResult {
  id: string;
  /** 1-based position in the waiting line (1 = next to run after the current turn). */
  position: number;
}

/** Opaque unit of work that fully runs one queued turn to completion. */
export type DrainTask = () => Promise<unknown>;

interface Entry {
  turn: QueuedTurn;
  task: DrainTask;
}

export class SessionQueue {
  /** Sessions that currently have a turn running (or draining). */
  private running = new Set<string>();
  /** FIFO of not-yet-started turns, keyed by session id. */
  private queues = new Map<string, Entry[]>();

  /** Is a turn currently running (or draining) for this session? */
  isBusy(sessionId: string): boolean {
    return this.running.has(sessionId);
  }

  /**
   * Atomically claim the running slot for a session when it is idle. Returns true if
   * the caller now owns the slot (and must call {@link finish} when its turn ends),
   * or false if a turn is already running (the caller should {@link enqueue} instead).
   * JavaScript's single-threaded execution makes this check-and-set race-free.
   */
  tryBegin(sessionId: string): boolean {
    if (this.running.has(sessionId)) return false;
    this.running.add(sessionId);
    return true;
  }

  /**
   * Enqueue a turn behind the currently running one. Returns its id and 1-based
   * position. The task runs later, in order, when the session drains.
   */
  enqueue(sessionId: string, task: DrainTask, meta: { userId?: string; preview?: string }): EnqueueResult {
    const q = this.queues.get(sessionId) ?? [];
    const turn: QueuedTurn = {
      id: newId('q'),
      sessionId,
      userId: meta.userId,
      preview: (meta.preview ?? '').slice(0, 200),
      enqueuedAt: nowIso(),
    };
    q.push({ turn, task });
    this.queues.set(sessionId, q);
    return { id: turn.id, position: q.length };
  }

  /**
   * Mark the current turn finished and, if any turns are queued for this session,
   * drain the next one (serially, in the background). Releases the session's running
   * slot only once the queue is empty.
   */
  finish(sessionId: string): void {
    const q = this.queues.get(sessionId);
    const next = q?.shift();
    if (q && q.length === 0) this.queues.delete(sessionId);
    if (!next) {
      this.running.delete(sessionId);
      return;
    }
    // Keep the running slot held while the next queued turn runs.
    void this.runDrain(sessionId, next.task);
  }

  private async runDrain(sessionId: string, task: DrainTask): Promise<void> {
    try {
      await task();
    } catch {
      // A failed queued turn records its own error (run status/events); draining must
      // continue regardless so one bad turn never wedges the session.
    } finally {
      this.finish(sessionId);
    }
  }

  /**
   * List queued (not-yet-started) turns. Optionally scope to a single session and/or
   * a single user. Oldest-first within each session.
   */
  list(opts: { sessionId?: string; userId?: string } = {}): QueuedTurn[] {
    const out: QueuedTurn[] = [];
    for (const [sid, q] of this.queues) {
      if (opts.sessionId && sid !== opts.sessionId) continue;
      for (const e of q) {
        if (opts.userId && e.turn.userId !== opts.userId) continue;
        out.push(e.turn);
      }
    }
    return out;
  }

  /**
   * Cancel a queued (not-yet-started) turn by id. A currently running turn cannot be
   * cancelled here (use the agent's stop path). When `userId` is given, only that
   * user's queued turns can be cancelled. Returns true if a turn was removed.
   */
  cancel(id: string, userId?: string): boolean {
    for (const [sid, q] of this.queues) {
      const idx = q.findIndex((e) => e.turn.id === id && (userId === undefined || e.turn.userId === userId));
      if (idx >= 0) {
        q.splice(idx, 1);
        if (q.length === 0) this.queues.delete(sid);
        return true;
      }
    }
    return false;
  }

  /** Number of turns waiting for a session (excludes the running one). */
  depth(sessionId: string): number {
    return this.queues.get(sessionId)?.length ?? 0;
  }
}
