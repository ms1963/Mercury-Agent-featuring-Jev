/**
 * Run receipts (v5.16.0, Earned Autonomy): after every agent run that executed at least one tool call, a
 * signed record of what the agent did is issued and stored in the `receipts` table.
 *
 * A receipt lists every action (tool, risk class, sha256 of the arguments, outcome, approval, matched
 * policy rule, whether it can be undone, a short piece of evidence plus the sha256 of the full output and
 * the autonomy level applied), the run's cost, and an anchor into the audit chain (sequence number and
 * hash of the audit head at the end of the run). The receipt hash is the sha256 of the canonical JSON
 * body; when the audit key is set it is additionally signed with HMAC-SHA256. A `receipt.issued` audit
 * entry carries the receipt hash, so the receipt is bound to the tamper-evident audit chain.
 *
 * verify() recomputes the hash and the HMAC, checks that the `receipt.issued` entry and the anchor entry
 * exist and that the whole audit chain still verifies. undo() reverts the run's workspace file changes
 * (see UndoStore) and marks the receipt `undone` (or `partial` when not everything could be reverted).
 */
import { createHash, randomBytes } from 'node:crypto';
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import type { EventBus } from '../events/bus.js';
import type { AuditLog } from '../security/audit.js';
import { redactSecrets } from '../security/redact.js';
import { NotFoundError, nowIso, type Principal } from '../types/common.js';
import type { AutonomyMode, AutonomyTracker, CallOutcome } from './track.js';
import type { UndoStore } from './undo.js';

/** How the approval step of one action went. */
export interface ActionApproval {
  /** A human was asked. */
  asked: boolean;
  /**
   * approved / rejected (by a human), allowed (no prompt needed or pre-authorized), blocked (refused
   * without asking), none (the call failed before the approval step, e.g. invalid arguments).
   */
  decision: 'approved' | 'rejected' | 'allowed' | 'blocked' | 'none';
  /** 'user' or 'admin' when a human answered. */
  approver?: string;
  /** The approval pipeline's reason. */
  reason: string;
}

/** One tool call as it appears in a receipt. */
export interface ReceiptAction {
  seq: number;
  tool: string;
  risk: string;
  /** Traffic-light state of the tool at call time (green/yellow/red). */
  state?: string;
  /** sha256 of the canonical JSON arguments. */
  argsSha: string;
  /** ok = ran and succeeded; error = ran and failed (or invalid arguments); denied = not allowed to run. */
  outcome: 'ok' | 'error' | 'denied';
  approval: ActionApproval;
  /** Id of the policy-as-code rule that matched (approve or deny), if any. */
  policyRule?: string;
  /** Whether the action's effects can be reverted with undo (workspace file changes only). */
  reversible: boolean;
  /** Why the action is not reversible. */
  reversibleNote?: string;
  /** Short, redacted start of the output. */
  evidence: string;
  /** sha256 of the full output the model received. */
  outputSha: string;
  /** Effective autonomy level for the tool when the call was made (absent in mode off). */
  level?: number;
  /** How the call counted for the autonomy track record (clean / failure / incident / neutral). */
  track?: CallOutcome['kind'];
  durationMs: number;
  at: string;
}

/** Recorder-side action: the receipt action plus classification hints that are not part of the body. */
export interface RecordedAction extends ReceiptAction {
  /** The tool actually executed (an error then counts as a tool error). */
  ran: boolean;
  /** A policy-as-code deny rule blocked the call. */
  policyDenied: boolean;
}

export interface ReceiptBody {
  v: 1;
  id: string;
  runId: string;
  sessionId?: string;
  userId: string;
  taskType: string;
  platform?: string;
  /** Final run status (completed / stopped / blocked / error). */
  runStatus: string;
  startedAt: string;
  endedAt: string;
  actions: ReceiptAction[];
  summary: { actions: number; approvals: number; rejected: number; errors: number; denied: number; reversible: number };
  cost: { inputTokens: number; outputTokens: number; money: number };
  autonomy: { mode: AutonomyMode };
  budgetOverrun: boolean;
  /** Audit chain head at the end of the run (before `receipt.issued` was written). */
  anchor: { seq: number; hash: string } | null;
}

export type ReceiptStatus = 'issued' | 'undone' | 'partial';

export interface Receipt extends ReceiptBody {
  hash: string;
  hmac?: string;
  status: ReceiptStatus;
  createdAt: string;
  undoneAt?: string;
  undoResult?: UndoOutcome;
  /** Whether the run still has workspace file changes that undo could revert. */
  undoable: boolean;
}

export interface ReceiptSummary {
  id: string;
  runId: string;
  sessionId?: string;
  userId: string;
  taskType: string;
  status: ReceiptStatus;
  startedAt: string;
  endedAt: string;
  actions: number;
  approvals: number;
  cost: number;
  hash: string;
  createdAt: string;
}

/** Compact form returned with the run result (chat done payload, gateway receipt line). */
export interface ReceiptBrief {
  id: string;
  runId: string;
  hash: string;
  actions: number;
  approvals: number;
  cost: number;
  /** Number of actions whose effects can be undone. */
  reversible: number;
  undoable: boolean;
  status: ReceiptStatus;
}

export interface ReceiptVerification {
  ok: boolean;
  receiptId: string;
  runId: string;
  hash: string;
  /** The stored hash matches the recomputed sha256 of the canonical body. */
  hashOk: boolean;
  /** The HMAC matches (null when the receipt is unsigned or the key is not available). */
  hmacOk: boolean | null;
  /** The `receipt.issued` audit entry carrying this hash (null when missing or audit is disabled). */
  auditEntry: { seq: number } | null;
  /** The anchor entry still has the recorded hash (null when the receipt has no anchor). */
  anchorOk: boolean | null;
  chain: { ok: boolean; brokenAt: number | null; count: number };
  auditEnabled: boolean;
}

export interface UndoOutcome {
  receiptId: string;
  runId: string;
  status: ReceiptStatus;
  restored: string[];
  conflicts: string[];
  alreadyRestored: number;
  /** Tools of actions that changed something but cannot be reverted (shell, http, messages, memory, ...). */
  notReversible: string[];
  force: boolean;
  /** Plain-language one-line result. */
  message: string;
}

export interface IssueInput {
  runId: string;
  sessionId?: string;
  userId: string;
  /** Username used as the audit actor. */
  actor?: string;
  taskType: string;
  platform?: string;
  runStatus: string;
  startedAt?: string;
  endedAt?: string;
  usage: { inputTokens: number; outputTokens: number; cost: number };
  /** The run ended because a budget was exceeded. */
  budgetExceeded?: boolean;
}

interface ReceiptRow {
  id: string;
  run_id: string;
  session_id: string | null;
  user_id: string;
  task_type: string;
  status: ReceiptStatus;
  started_at: string;
  ended_at: string;
  actions: number;
  approvals: number;
  cost: number;
  body: string;
  hash: string;
  hmac: string | null;
  audit_seq: number | null;
  audit_hash: string | null;
  undone_at: string | null;
  undo_result: string | null;
  created_at: string;
}

/** Deterministic JSON: object keys sorted, undefined values dropped (the hashing input of a receipt). */
export function receiptCanonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : walk(x)));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = walk(x);
    }
    return out;
  };
  return JSON.stringify(walk(value));
}

const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex');

/**
 * Per-run action recorder filled by the ToolExecutor and drained by the ReceiptService when the run ends.
 * Bounded: runs that never finish (e.g. direct tool calls outside an agent run) are evicted oldest-first.
 */
export class ActionLog {
  private runs = new Map<string, { next: number; actions: RecordedAction[] }>();
  static readonly MAX_RUNS = 500;
  static readonly MAX_ACTIONS = 1000;

  private slot(runId: string): { next: number; actions: RecordedAction[] } {
    let s = this.runs.get(runId);
    if (!s) {
      if (this.runs.size >= ActionLog.MAX_RUNS) {
        const first = this.runs.keys().next().value;
        if (first !== undefined) this.runs.delete(first);
      }
      s = { next: 1, actions: [] };
      this.runs.set(runId, s);
    }
    return s;
  }

  /** Allocate the next action number of a run (used to tie undo captures to receipt actions). */
  nextSeq(runId: string): number {
    return this.slot(runId).next++;
  }

  record(runId: string, action: RecordedAction): void {
    const s = this.slot(runId);
    if (s.actions.length < ActionLog.MAX_ACTIONS) s.actions.push(action);
  }

  peek(runId: string): RecordedAction[] {
    return [...(this.runs.get(runId)?.actions ?? [])].sort((a, b) => a.seq - b.seq);
  }

  /** Remove and return a run's actions, ordered by action number. */
  take(runId: string): RecordedAction[] {
    const out = this.peek(runId);
    this.runs.delete(runId);
    return out;
  }
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
export const formatMoney = (n: number): string => `$${(Number.isFinite(n) ? n : 0).toFixed(4)}`;

export interface ReceiptServiceDeps {
  config: MercuryConfig;
  db: Db;
  audit?: AuditLog;
  bus?: EventBus;
  undo: UndoStore;
  tracker: AutonomyTracker;
  actions: ActionLog;
}

export class ReceiptService {
  /** Runs for which a per-task budget overrun was reported on the bus (bounded). */
  private overruns = new Set<string>();

  constructor(private d: ReceiptServiceDeps) {
    d.bus?.on('task.budget.exceeded', (e) => {
      if (!e.runId) return;
      if (this.overruns.size >= 1000) {
        const first = this.overruns.values().next().value;
        if (first !== undefined) this.overruns.delete(first);
      }
      this.overruns.add(e.runId);
    });
  }

  get actions(): ActionLog {
    return this.d.actions;
  }

  get tracker(): AutonomyTracker {
    return this.d.tracker;
  }

  get undoStore(): UndoStore {
    return this.d.undo;
  }

  /** Classify one recorded action for the autonomy track record. */
  static classify(a: RecordedAction): CallOutcome {
    if (a.policyDenied) return { kind: 'incident', reason: `policy deny hit${a.policyRule ? ` (${a.policyRule})` : ''}` };
    if (a.approval.asked && a.approval.decision === 'rejected') return { kind: 'incident', reason: 'approval rejected' };
    if (a.outcome === 'error' && a.ran) return { kind: 'failure', reason: 'tool error' };
    if (a.outcome === 'ok') return { kind: 'clean' };
    return { kind: 'neutral' };
  }

  /**
   * Issue the receipt for a finished run: drains the run's recorded actions, applies their outcomes to the
   * autonomy track record, stores the signed receipt and writes `receipt.issued` to the audit log.
   * Returns undefined when the run recorded no tool action.
   */
  issue(input: IssueInput): ReceiptBrief | undefined {
    const recorded = this.d.actions.take(input.runId);
    if (!recorded.length) return undefined;
    const { config, db, audit, tracker } = this.d;
    const actor = input.actor ?? input.userId;
    const budgetOverrun = !!input.budgetExceeded || this.overruns.delete(input.runId);

    // Autonomy track record. A budget overrun in the run is an incident for every tool the run used.
    const tracking = tracker.mode !== 'off';
    const overrunTools = new Set<string>();
    for (const a of recorded) {
      let outcome = ReceiptService.classify(a);
      if (budgetOverrun && outcome.kind !== 'incident') {
        if (overrunTools.has(a.tool)) outcome = { kind: 'neutral' };
        else {
          overrunTools.add(a.tool);
          outcome = { kind: 'incident', reason: 'budget overrun in the run' };
        }
      }
      if (tracking) {
        a.track = outcome.kind;
        try {
          tracker.apply(a.tool, outcome, actor);
        } catch {
          /* the track record must never break a run */
        }
      }
    }

    const actions: ReceiptAction[] = recorded.map(({ ran: _ran, policyDenied: _pd, ...rest }) => rest);
    const startedAt = input.startedAt ?? db.get<{ started_at: string }>('SELECT started_at FROM runs WHERE id = ?', input.runId)?.started_at ?? actions[0]!.at;
    const head = audit?.isEnabled ? audit.head() : undefined;
    const createdAt = nowIso();
    const summary = {
      actions: actions.length,
      approvals: actions.filter((a) => a.approval.asked).length,
      rejected: actions.filter((a) => a.approval.decision === 'rejected').length,
      errors: actions.filter((a) => a.outcome === 'error').length,
      denied: actions.filter((a) => a.outcome === 'denied').length,
      reversible: actions.filter((a) => a.reversible && a.outcome === 'ok').length,
    };
    const money = Math.round((input.usage.cost || 0) * 1e8) / 1e8;

    for (let attempt = 0; attempt < 5; attempt++) {
      const id = `r_${randomBytes(3).toString('hex')}`;
      if (db.get('SELECT 1 AS x FROM receipts WHERE id = ?', id)) continue;
      const body: ReceiptBody = {
        v: 1,
        id,
        runId: input.runId,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        userId: input.userId,
        taskType: input.taskType,
        ...(input.platform ? { platform: input.platform } : {}),
        runStatus: input.runStatus,
        startedAt,
        endedAt: input.endedAt ?? createdAt,
        actions,
        summary,
        cost: { inputTokens: input.usage.inputTokens || 0, outputTokens: input.usage.outputTokens || 0, money },
        autonomy: { mode: config.autonomy.mode },
        budgetOverrun,
        anchor: head ? { seq: head.seq, hash: head.hash } : null,
      };
      const json = receiptCanonicalJson(body);
      const hash = sha256(json);
      const hmac = audit?.sign(hash);
      db.run(
        `INSERT INTO receipts (id, run_id, session_id, user_id, task_type, status, started_at, ended_at, actions, approvals, cost, body, hash, hmac, audit_seq, audit_hash, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, input.runId, input.sessionId ?? null, input.userId, input.taskType, 'issued', body.startedAt, body.endedAt, summary.actions, summary.approvals, money, json, hash, hmac ?? null, head?.seq ?? null, head?.hash ?? null, createdAt,
      );
      audit?.record(actor, 'receipt.issued', input.runId, { receiptId: id, hash, actions: summary.actions, taskType: input.taskType });
      this.d.bus?.emit({ type: 'receipt.issued', runId: input.runId, sessionId: input.sessionId, userId: input.userId, data: { receiptId: id, hash, actions: summary.actions } });
      return { id, runId: input.runId, hash, actions: summary.actions, approvals: summary.approvals, cost: money, reversible: summary.reversible, undoable: this.d.undo.hasChanges(input.runId), status: 'issued' };
    }
    return undefined;
  }

  private row(idOrRun: string): ReceiptRow | undefined {
    if (!idOrRun) return undefined;
    return this.d.db.get<ReceiptRow>('SELECT * FROM receipts WHERE id = ? OR run_id = ? LIMIT 1', idOrRun, idOrRun);
  }

  private toReceipt(r: ReceiptRow): Receipt {
    const body = JSON.parse(r.body) as ReceiptBody;
    let undoable = false;
    try {
      undoable = this.d.undo.hasChanges(r.run_id);
    } catch {
      undoable = false;
    }
    return {
      ...body,
      hash: r.hash,
      ...(r.hmac ? { hmac: r.hmac } : {}),
      status: r.status,
      createdAt: r.created_at,
      ...(r.undone_at ? { undoneAt: r.undone_at } : {}),
      ...(r.undo_result ? { undoResult: JSON.parse(r.undo_result) as UndoOutcome } : {}),
      undoable,
    };
  }

  /** Whether `p` may see/undo this receipt: the run owner or an admin. */
  static canAccess(userId: string, p: Pick<Principal, 'userId' | 'role'>): boolean {
    return p.role === 'admin' || userId === p.userId;
  }

  /** A receipt by receipt id or run id. With a principal, a receipt of another user is reported as not found. */
  get(idOrRun: string, p?: Pick<Principal, 'userId' | 'role'>): Receipt | undefined {
    const r = this.row(idOrRun);
    if (!r || (p && !ReceiptService.canAccess(r.user_id, p))) return undefined;
    return this.toReceipt(r);
  }

  /** Newest first. `userId` restricts to one user's runs (non-admin callers). */
  list(opts: { userId?: string; limit?: number; offset?: number } = {}): { receipts: ReceiptSummary[]; total: number } {
    const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), 500);
    const offset = Math.max(Math.trunc(opts.offset ?? 0), 0);
    const where = opts.userId ? ' WHERE user_id = ?' : '';
    const params = opts.userId ? [opts.userId] : [];
    const total = this.d.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM receipts${where}`, ...params)?.n ?? 0;
    const rows = this.d.db.all<ReceiptRow>(`SELECT * FROM receipts${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
    return {
      total,
      receipts: rows.map((r) => ({
        id: r.id,
        runId: r.run_id,
        ...(r.session_id ? { sessionId: r.session_id } : {}),
        userId: r.user_id,
        taskType: r.task_type,
        status: r.status,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        actions: r.actions,
        approvals: r.approvals,
        cost: r.cost,
        hash: r.hash,
        createdAt: r.created_at,
      })),
    };
  }

  /** Compact receipts of one session's runs (oldest first), for showing receipt cards in restored chat history. */
  briefsForSession(sessionId: string, userId: string): ReceiptBrief[] {
    if (!sessionId) return [];
    const rows = this.d.db.all<ReceiptRow>('SELECT * FROM receipts WHERE session_id = ? AND user_id = ? ORDER BY created_at, rowid LIMIT 500', sessionId, userId);
    return rows.map((r) => {
      let reversible = 0;
      try {
        reversible = (JSON.parse(r.body) as ReceiptBody).summary?.reversible ?? 0;
      } catch {
        reversible = 0;
      }
      let undoable = false;
      try {
        undoable = this.d.undo.hasChanges(r.run_id);
      } catch {
        undoable = false;
      }
      return { id: r.id, runId: r.run_id, hash: r.hash, actions: r.actions, approvals: r.approvals, cost: r.cost, reversible, undoable, status: r.status };
    });
  }

  /** Recompute the hash and HMAC, check the `receipt.issued` and anchor audit entries and the audit chain. */
  verify(idOrRun: string, p?: Pick<Principal, 'userId' | 'role'>): ReceiptVerification | undefined {
    const r = this.row(idOrRun);
    if (!r || (p && !ReceiptService.canAccess(r.user_id, p))) return undefined;
    const { audit, db } = this.d;
    let body: ReceiptBody | undefined;
    try {
      body = JSON.parse(r.body) as ReceiptBody;
    } catch {
      body = undefined;
    }
    const hashOk = !!body && sha256(receiptCanonicalJson(body)) === r.hash && body.id === r.id && body.runId === r.run_id;
    const hmacOk = r.hmac ? (audit?.hasKey ? audit.sign(r.hash) === r.hmac : null) : null;
    const auditEnabled = !!audit?.isEnabled;
    let auditEntry: { seq: number } | null = null;
    for (const e of db.all<{ seq: number; details: string | null }>('SELECT seq, details FROM audit WHERE action = ? AND target = ? ORDER BY seq DESC', 'receipt.issued', r.run_id)) {
      try {
        const det = JSON.parse(e.details ?? '{}') as { hash?: string; receiptId?: string };
        if (det.hash === r.hash && det.receiptId === r.id) {
          auditEntry = { seq: e.seq };
          break;
        }
      } catch {
        /* skip malformed details */
      }
    }
    const anchor = body?.anchor ?? null;
    const anchorOk = anchor ? db.get<{ hash: string }>('SELECT hash FROM audit WHERE seq = ?', anchor.seq)?.hash === anchor.hash : null;
    const v = audit ? audit.verify() : { ok: true, brokenAt: null, count: 0 };
    const chain = { ok: v.ok, brokenAt: v.brokenAt, count: v.count };
    const ok = hashOk && hmacOk !== false && (auditEnabled ? !!auditEntry && anchorOk !== false && chain.ok : true);
    return { ok, receiptId: r.id, runId: r.run_id, hash: r.hash, hashOk, hmacOk, auditEntry, anchorOk, chain, auditEnabled };
  }

  /**
   * Revert the run's workspace file changes (pre-images applied in reverse order). Files changed since the
   * run are conflicts and are skipped unless `force`. Idempotent; audited as `run.undo`; the first
   * successful revert counts as an incident ('run undone') for the tools whose changes were reverted.
   */
  undo(idOrRun: string, actor: Pick<Principal, 'userId' | 'username' | 'role'>, force = false): UndoOutcome {
    const r = this.row(idOrRun);
    if (!r || !ReceiptService.canAccess(r.user_id, actor)) throw new NotFoundError(`No receipt for "${idOrRun}"`, 'autonomy');
    const body = JSON.parse(r.body) as ReceiptBody;
    const res = this.d.undo.restore(r.run_id, force);
    const notReversible = [...new Set(body.actions.filter((a) => a.outcome === 'ok' && !a.reversible && a.risk !== 'safe').map((a) => a.tool))];
    const nothing = !res.restored.length && !res.alreadyRestored && !res.conflicts.length;
    let status: ReceiptStatus = r.status;
    let message: string;
    if (nothing) {
      message = `Nothing to undo for ${r.id}: the run made no workspace file changes${notReversible.length ? ` (not reversible: ${notReversible.join(', ')})` : ''}.`;
    } else {
      status = res.conflicts.length || notReversible.length ? 'partial' : 'undone';
      const parts = [`${plural(res.restored.length, 'file')} restored`];
      if (res.alreadyRestored) parts.push(`${res.alreadyRestored} already restored`);
      if (res.conflicts.length) parts.push(`${plural(res.conflicts.length, 'conflict')} skipped (changed since the run${force ? '' : '; use force to overwrite'}): ${res.conflicts.join(', ')}`);
      if (notReversible.length) parts.push(`not reversible: ${notReversible.join(', ')}`);
      message = `Undo ${r.id}: ${parts.join('; ')}.`;
    }
    const outcome: UndoOutcome = { receiptId: r.id, runId: r.run_id, status, restored: res.restored, conflicts: res.conflicts, alreadyRestored: res.alreadyRestored, notReversible, force, message };
    if (!nothing) {
      this.d.db.run('UPDATE receipts SET status = ?, undone_at = COALESCE(undone_at, ?), undo_result = ? WHERE id = ?', status, nowIso(), JSON.stringify(outcome), r.id);
    }
    this.d.audit?.record(actor.username, 'run.undo', r.run_id, { receiptId: r.id, restored: res.restored.length, conflicts: res.conflicts.length, alreadyRestored: res.alreadyRestored, force, status });
    this.d.bus?.emit({ type: 'run.undo', runId: r.run_id, ...(r.session_id ? { sessionId: r.session_id } : {}), userId: r.user_id, data: { receiptId: r.id, status, restored: res.restored.length, conflicts: res.conflicts.length, files: res.restored.slice(0, 50) } });
    if (res.restored.length) {
      const tools = new Set(body.actions.filter((a) => a.reversible && a.outcome === 'ok').map((a) => a.tool));
      for (const t of tools) {
        try {
          this.d.tracker.apply(t, { kind: 'incident', reason: `run undone (${r.id})` }, actor.username);
        } catch {
          /* ignore */
        }
      }
    }
    return outcome;
  }

  /** Delete undo pre-images older than autonomy.undoRetentionDays. */
  pruneUndo(): number {
    return this.d.undo.prune(this.d.config.autonomy.undoRetentionDays);
  }

  /** One plain-text line for gateway replies. */
  static summaryLine(b: Pick<ReceiptBrief, 'id' | 'actions' | 'approvals' | 'cost' | 'undoable'>): string {
    const undo = b.undoable ? ` Reply /undo ${b.id} to revert file changes.` : '';
    return `Receipt ${b.id}: ${plural(b.actions, 'action')}, ${plural(b.approvals, 'approval')}, ${formatMoney(b.cost)}.${undo}`;
  }

  /** Multi-line plain-text rendering (gateway `/receipt`, CLI). */
  static render(rc: Receipt): string {
    const lines = [
      `Receipt ${rc.id} for run ${rc.runId} (${rc.taskType}), status ${rc.status}`,
      `Started ${rc.startedAt}, ended ${rc.endedAt}, run ${rc.runStatus}`,
      'Actions:',
    ];
    for (const a of rc.actions) {
      const appr = a.approval.asked ? `${a.approval.decision} by ${a.approval.approver ?? 'user'}` : a.approval.decision === 'blocked' ? 'blocked' : 'no prompt';
      const bits = [a.outcome, appr, a.reversible ? 'reversible' : 'not reversible'];
      if (a.policyRule) bits.push(`policy ${a.policyRule}`);
      if (a.level !== undefined) bits.push(`level ${a.level}`);
      lines.push(`  ${a.seq}. ${a.tool} (${a.risk}): ${bits.join(', ')}`);
    }
    lines.push(`Cost: ${rc.cost.inputTokens} input + ${rc.cost.outputTokens} output tokens, ${formatMoney(rc.cost.money)}`);
    lines.push(`Hash: ${rc.hash.slice(0, 16)}${rc.hmac ? ' (signed)' : ''}`);
    if (rc.undoable) lines.push(`Undo: /undo ${rc.id}`);
    return lines.join('\n');
  }
}

/** Evidence helper: redacted, truncated start of an output. */
export function evidenceOf(content: string, chars: number): string {
  if (chars <= 0) return '';
  const text = redactSecrets(content).text.replace(/\s+/g, ' ').trim();
  return text.length > chars ? `${text.slice(0, chars)}…` : text;
}
