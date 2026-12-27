/**
 * Storage of capability gaps: what Mercury lacks, how often that was noticed, and what became of it.
 */
import type { Db } from '../db/db.js';
import { fromJson, toJson } from '../db/db.js';
import { newId, nowIso } from '../types/common.js';
import type { SynthBlocked } from './types.js';

/**
 * missing       no tool can do it;
 * inefficient   it was done, but with throwaway programs or many detours;
 * configuration a tool exists but lacks a key or a setting, or keeps failing.
 */
export type GapKind = 'missing' | 'inefficient' | 'configuration';

/**
 * open       noticed, not acted on yet;
 * building   a tool is being written;
 * draft      a tool passed its checks and waits for approval;
 * built      the tool is in use;
 * blocked    a permission, host, key or account is missing;
 * failed     no draft passed the checks after several attempts;
 * solved     a configuration gap whose tool works again;
 * dismissed  a person decided against it.
 */
export type GapStatus = 'open' | 'building' | 'draft' | 'built' | 'blocked' | 'failed' | 'solved' | 'dismissed';

export interface GapEvidence {
  runId: string;
  at: string;
  /** The request (shortened). Requests of other users are not quoted. */
  task: string;
  /** What showed that a tool was missing. */
  reason: string;
}

export interface CapabilityGap {
  id: string;
  key: string;
  title: string;
  spec: string;
  kind: GapKind;
  status: GapStatus;
  /** Number of runs that showed the gap. */
  count: number;
  /** An administrator asked for this tool. */
  requested: boolean;
  /** At least one run of an administrator showed it. Only then may a tool be built without being asked. */
  adminEvidence: boolean;
  /** Every run that showed it had read content from outside. */
  tainted: boolean;
  needs: SynthBlocked['needs'];
  evidence: GapEvidence[];
  advice: string;
  attempts: number;
  toolName?: string;
  toolId?: string;
  lastError?: string;
  userId?: string;
  createdAt: string;
  updatedAt: string;
}

interface GapRow {
  id: string; key: string; title: string; spec: string; kind: string; status: string; count: number; requested: number; admin_evidence: number; tainted: number;
  needs: string; evidence: string; advice: string; attempts: number; tool_name: string | null; tool_id: string | null; last_error: string | null; user_id: string | null;
  created_at: string; updated_at: string;
}

const MAX_EVIDENCE = 8;

const toGap = (r: GapRow): CapabilityGap => ({
  id: r.id, key: r.key, title: r.title, spec: r.spec, kind: r.kind as GapKind, status: r.status as GapStatus, count: Number(r.count),
  requested: !!r.requested, adminEvidence: !!r.admin_evidence, tainted: !!r.tainted,
  needs: fromJson(r.needs, {}), evidence: fromJson<GapEvidence[]>(r.evidence, []), advice: r.advice, attempts: Number(r.attempts),
  ...(r.tool_name ? { toolName: r.tool_name } : {}), ...(r.tool_id ? { toolId: r.tool_id } : {}),
  ...(r.last_error ? { lastError: r.last_error } : {}), ...(r.user_id ? { userId: r.user_id } : {}),
  createdAt: r.created_at, updatedAt: r.updated_at,
});

/** Marks a run as looked at although it showed no gap. */
const REVIEWED = '-';

export class GapStore {
  constructor(private db: Db) {}

  list(filter: { status?: GapStatus } = {}): CapabilityGap[] {
    const rows = filter.status
      ? this.db.all<GapRow>('SELECT * FROM capability_gaps WHERE status = ? ORDER BY requested DESC, count DESC, updated_at DESC', filter.status)
      : this.db.all<GapRow>('SELECT * FROM capability_gaps ORDER BY requested DESC, count DESC, updated_at DESC');
    return rows.map(toGap);
  }

  get(id: string): CapabilityGap | undefined {
    const r = this.db.get<GapRow>('SELECT * FROM capability_gaps WHERE id = ? OR key = ?', id, id);
    return r ? toGap(r) : undefined;
  }

  byTool(toolName: string): CapabilityGap[] {
    return this.db.all<GapRow>('SELECT * FROM capability_gaps WHERE tool_name = ?', toolName).map(toGap);
  }

  create(g: { key: string; title: string; spec?: string; kind: GapKind; advice?: string; userId?: string | null; requested?: boolean; adminEvidence?: boolean; tainted?: boolean; needs?: SynthBlocked['needs'] }): CapabilityGap {
    const id = newId('gap');
    const now = nowIso();
    this.db.run(
      'INSERT INTO capability_gaps (id, key, title, spec, kind, requested, admin_evidence, tainted, needs, advice, user_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, g.key, g.title, g.spec ?? '', g.kind, g.requested ? 1 : 0, g.adminEvidence ? 1 : 0, g.tainted ? 1 : 0, toJson(g.needs ?? {}), g.advice ?? '', g.userId ?? null, now, now,
    );
    return this.get(id)!;
  }

  update(id: string, patch: Partial<Omit<CapabilityGap, 'id' | 'key' | 'createdAt' | 'updatedAt'>>): CapabilityGap | undefined {
    const cols: Record<string, unknown> = {};
    if (patch.title !== undefined) cols.title = patch.title;
    if (patch.spec !== undefined) cols.spec = patch.spec;
    if (patch.kind !== undefined) cols.kind = patch.kind;
    if (patch.status !== undefined) cols.status = patch.status;
    if (patch.count !== undefined) cols.count = patch.count;
    if (patch.requested !== undefined) cols.requested = patch.requested ? 1 : 0;
    if (patch.adminEvidence !== undefined) cols.admin_evidence = patch.adminEvidence ? 1 : 0;
    if (patch.tainted !== undefined) cols.tainted = patch.tainted ? 1 : 0;
    if (patch.needs !== undefined) cols.needs = toJson(patch.needs);
    if (patch.evidence !== undefined) cols.evidence = toJson(patch.evidence.slice(-MAX_EVIDENCE));
    if (patch.advice !== undefined) cols.advice = patch.advice;
    if (patch.attempts !== undefined) cols.attempts = patch.attempts;
    if ('toolName' in patch) cols.tool_name = patch.toolName ?? null;
    if ('toolId' in patch) cols.tool_id = patch.toolId ?? null;
    if ('lastError' in patch) cols.last_error = patch.lastError ?? null;
    const keys = Object.keys(cols);
    if (keys.length) this.db.run(`UPDATE capability_gaps SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...(Object.values(cols) as string[]), nowIso(), id);
    return this.get(id);
  }

  remove(id: string): void {
    this.db.run('DELETE FROM capability_gap_runs WHERE gap_id = ?', id);
    this.db.run('DELETE FROM capability_gaps WHERE id = ?', id);
  }

  /** Connect a run with a gap; false when that was done before (so a run is never counted twice). */
  addRun(gapId: string, runId: string): boolean {
    if (this.db.get('SELECT 1 FROM capability_gap_runs WHERE gap_id = ? AND run_id = ?', gapId, runId)) return false;
    this.db.run('INSERT INTO capability_gap_runs (gap_id, run_id, created_at) VALUES (?,?,?)', gapId, runId, nowIso());
    return true;
  }

  markReviewed(runId: string): void {
    this.addRun(REVIEWED, runId);
  }

  reviewed(runId: string): boolean {
    return !!this.db.get('SELECT 1 FROM capability_gap_runs WHERE run_id = ?', runId);
  }

  state(key: string): string | undefined {
    return this.db.get<{ value: string }>('SELECT value FROM learning_state WHERE key = ?', key)?.value;
  }

  setState(key: string, value: string): void {
    this.db.run('INSERT INTO learning_state (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', key, value, nowIso());
  }
}
