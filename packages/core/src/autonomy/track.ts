/**
 * Autonomy track record (v5.16.0, Earned Autonomy): a per-tool autonomy level that is earned by clean
 * calls and lost on errors and incidents.
 *
 *   Level 0  ask before every call, GREEN tools included
 *   Level 1  today's behaviour (traffic lights, risk, approval mode)  — the default
 *   Level 2  the YELLOW prompt is skipped unless the tool is dangerous (ask only for RED-risk calls)
 *   Level 3  the YELLOW prompt is skipped for every risk class (run without asking, within budget)
 *
 * Effective level = min(pinned level, or the earned level, maxLevel). A policy deny always blocks, a
 * policy approve always asks, budgets and the hard denials always apply, at every level.
 *
 * Promotion: after `promoteAfter` consecutive clean calls the level rises by one (up to maxLevel). A call
 * is clean when it succeeded, was approved if it was asked, its run had no budget overrun and it was not
 * undone later. Demotion is immediate and resets the clean count: a tool error lowers the level by one;
 * an incident (approval rejected, policy deny hit, budget overrun in the run, run undone) drops it to 0.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import type { EventBus } from '../events/bus.js';
import type { AuditLog } from '../security/audit.js';
import { nowIso } from '../types/common.js';

export type AutonomyMode = 'off' | 'track' | 'enforce';

export interface TrackRow {
  tool: string;
  level: number;
  clean_count: number;
  failures: number;
  incidents: number;
  last_incident_at: string | null;
  last_incident_reason: string | null;
  updated_at: string;
}

export interface ToolAutonomy {
  tool: string;
  /** Earned level (from the track record). */
  earned: number;
  /** Admin pin, when set. */
  pinned?: number;
  /** min(pinned ?? earned, maxLevel). */
  effective: number;
  cleanCount: number;
  /** Clean calls still needed for the next promotion; null when the tool is already at the ceiling or pinned. */
  toNextPromotion: number | null;
  failures: number;
  incidents: number;
  lastIncidentAt?: string;
  lastIncidentReason?: string;
  updatedAt?: string;
}

/** Outcome of one call as the tracker sees it. */
export type CallOutcome = { kind: 'clean' } | { kind: 'failure'; reason: string } | { kind: 'incident'; reason: string } | { kind: 'neutral' };

export class AutonomyTracker {
  constructor(
    private config: MercuryConfig,
    private db: Db,
    private audit?: AuditLog,
    private bus?: EventBus,
  ) {}

  get mode(): AutonomyMode {
    return this.config.autonomy.mode;
  }

  private row(tool: string): TrackRow | undefined {
    return this.db.get<TrackRow>('SELECT * FROM autonomy_track WHERE tool = ?', tool);
  }

  private clamp(level: number): number {
    return Math.max(0, Math.min(3, Math.trunc(level)));
  }

  /** The level used for `tool` right now (min(pin ?? earned, maxLevel)). */
  effectiveLevel(tool: string): number {
    const a = this.config.autonomy;
    const pin = a.pins[tool];
    const earned = this.row(tool)?.level ?? a.defaultLevel;
    return Math.min(this.clamp(pin ?? earned), a.maxLevel);
  }

  /** Whether the effective level drives approvals (mode enforce). */
  get enforcing(): boolean {
    return this.config.autonomy.mode === 'enforce';
  }

  describe(tool: string): ToolAutonomy {
    const a = this.config.autonomy;
    const r = this.row(tool);
    const earned = r?.level ?? a.defaultLevel;
    const pinned = a.pins[tool];
    const effective = Math.min(this.clamp(pinned ?? earned), a.maxLevel);
    const atCeiling = earned >= a.maxLevel || pinned !== undefined;
    return {
      tool,
      earned,
      ...(pinned !== undefined ? { pinned } : {}),
      effective,
      cleanCount: r?.clean_count ?? 0,
      toNextPromotion: atCeiling ? null : Math.max(0, a.promoteAfter - (r?.clean_count ?? 0)),
      failures: r?.failures ?? 0,
      incidents: r?.incidents ?? 0,
      ...(r?.last_incident_at ? { lastIncidentAt: r.last_incident_at } : {}),
      ...(r?.last_incident_reason ? { lastIncidentReason: r.last_incident_reason } : {}),
      ...(r?.updated_at ? { updatedAt: r.updated_at } : {}),
    };
  }

  /** Every tool with a track record or a pin, plus `extra` tool names (e.g. all registered tools). */
  list(extra: string[] = []): ToolAutonomy[] {
    const names = new Set<string>([...this.db.all<{ tool: string }>('SELECT tool FROM autonomy_track').map((r) => r.tool), ...Object.keys(this.config.autonomy.pins), ...extra]);
    return [...names].sort().map((t) => this.describe(t));
  }

  /** Apply one call's outcome to the track record (no-op in mode off). Returns the new earned level. */
  apply(tool: string, outcome: CallOutcome, actor = 'system'): number | undefined {
    if (this.mode === 'off' || outcome.kind === 'neutral') return undefined;
    const a = this.config.autonomy;
    const now = nowIso();
    const r = this.row(tool) ?? { tool, level: a.defaultLevel, clean_count: 0, failures: 0, incidents: 0, last_incident_at: null, last_incident_reason: null, updated_at: now };
    const before = r.level;
    if (outcome.kind === 'clean') {
      r.clean_count++;
      if (r.clean_count >= a.promoteAfter && r.level < a.maxLevel) {
        r.level++;
        r.clean_count = 0;
      }
    } else if (outcome.kind === 'failure') {
      r.failures++;
      r.clean_count = 0;
      r.level = Math.max(0, r.level - 1);
    } else {
      r.incidents++;
      r.clean_count = 0;
      r.level = 0;
      r.last_incident_at = now;
      r.last_incident_reason = outcome.reason.slice(0, 300);
    }
    r.updated_at = now;
    this.db.run(
      `INSERT INTO autonomy_track (tool, level, clean_count, failures, incidents, last_incident_at, last_incident_reason, updated_at) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(tool) DO UPDATE SET level=excluded.level, clean_count=excluded.clean_count, failures=excluded.failures, incidents=excluded.incidents,
       last_incident_at=excluded.last_incident_at, last_incident_reason=excluded.last_incident_reason, updated_at=excluded.updated_at`,
      r.tool, r.level, r.clean_count, r.failures, r.incidents, r.last_incident_at, r.last_incident_reason, r.updated_at,
    );
    if (r.level > before) {
      this.audit?.record(actor, 'autonomy.promote', tool, { from: before, to: r.level, reason: `${a.promoteAfter} consecutive clean calls` });
      this.bus?.emit({ type: 'autonomy.promote', data: { tool, from: before, to: r.level } });
    } else if (r.level < before || outcome.kind === 'incident') {
      const reason = outcome.kind === 'clean' ? '' : outcome.reason;
      this.audit?.record(actor, 'autonomy.demote', tool, { from: before, to: r.level, kind: outcome.kind, reason });
      this.bus?.emit({ type: 'autonomy.demote', data: { tool, from: before, to: r.level, kind: outcome.kind, reason } });
    }
    return r.level;
  }

  /** Forget a tool's track record (it starts again at defaultLevel). */
  reset(tool: string): void {
    this.db.run('DELETE FROM autonomy_track WHERE tool = ?', tool);
  }
}
