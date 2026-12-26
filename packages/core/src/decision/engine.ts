/**
 * DecisionEngine: provider chain with fallback, decision logging, events and calibration.
 */
import type { Db } from '../db/db.js';
import { fromJson, toJson } from '../db/db.js';
import type { EventBus } from '../events/bus.js';
import { errorMessage, newId, nowIso } from '../types/common.js';
import type { ChoiceAnswer, DecisionProvider, DecisionRequest, DecisionResult, NoulAnswer, Question, ScoreAnswer } from './types.js';
import { validateAnswers } from './types.js';

export interface CalibrationBin {
  bin: string;
  n: number;
  meanPredicted: number;
  meanObserved: number;
}

export interface CalibrationReport {
  purpose: string;
  n: number;
  brier: number | null;
  bins: CalibrationBin[];
}

/** A decision that was answered by a later provider in the chain because an earlier one failed. */
export interface DecisionFallback {
  at: string;
  purpose: string;
  /** The provider(s) that failed, in chain order. */
  from: string[];
  /** The provider that finally answered, or null when every provider failed. */
  to: string | null;
  error: string;
}

/** Snapshot of the decision layer for the admin status view (v5.12.0). */
export interface DecisionEngineStatus {
  /** Available providers in fallback order. */
  chain: string[];
  /** Every configured provider (available or not) in order. */
  configured: Array<{ name: string; available: boolean }>;
  jevInChain: boolean;
  lastJev: { at: string; model: string | null; purpose: string; latencyMs: number | null } | null;
  last24h: { total: number; byPurpose: Record<string, number>; byProvider: Record<string, number> };
  /** Fallbacks/failures are tracked in memory since `trackedSince` (process start). */
  fallbacks: { last24h: number; failures24h: number; sinceStart: number; trackedSince: string; last: DecisionFallback | null };
}

type WarnLogger = { warn(msg: string, meta?: Record<string, unknown>): void };

export class DecisionEngine {
  /** Recent fallbacks/failures (bounded ring) for the status view; counts survive until restart. */
  private readonly fallbackLog: DecisionFallback[] = [];
  private fallbackTotal = 0;
  private readonly trackedSince = nowIso();
  private lastWarnAt = 0;
  static readonly FALLBACK_LOG_MAX = 2000;

  constructor(
    private providers: DecisionProvider[],
    private bus?: EventBus,
    private db?: Db,
    private logger?: WarnLogger,
  ) {}

  setLogger(logger: WarnLogger): void {
    this.logger = logger;
  }

  /** Names of providers in fallback order (only available ones). */
  chain(): string[] {
    return this.providers.filter((p) => p.available()).map((p) => p.name);
  }

  setProviders(providers: DecisionProvider[]): void {
    this.providers = providers;
  }

  async decide(req: DecisionRequest): Promise<DecisionResult> {
    const errors: string[] = [];
    const failed: string[] = [];
    for (const p of this.providers) {
      if (!p.available()) continue;
      try {
        const result = await p.decide(req);
        // A refusal or a missing answer is a failure of this provider, so the next one is asked.
        validateAnswers(req.questions, result.answers);
        result.id = this.log(req, result);
        // A later provider answered because an earlier one (e.g. Jev) failed: make it loud (v5.12.0).
        if (failed.length) this.recordFallback(req, failed, result.provider, errors.join('; '));
        return result;
      } catch (err) {
        failed.push(p.name);
        errors.push(`${p.name}: ${errorMessage(err)}`);
      }
    }
    if (failed.length) this.recordFallback(req, failed, null, errors.join('; '));
    throw new Error(`All decision providers failed: ${errors.join('; ') || 'no provider available'}`);
  }

  /** Log a warning (rate-limited to one per 30 s), emit `decision.fallback` and count it. */
  private recordFallback(req: DecisionRequest, from: string[], to: string | null, error: string): void {
    const fb: DecisionFallback = { at: nowIso(), purpose: req.purpose ?? 'adhoc', from, to, error: error.slice(0, 500) };
    this.fallbackTotal++;
    this.fallbackLog.push(fb);
    if (this.fallbackLog.length > DecisionEngine.FALLBACK_LOG_MAX) this.fallbackLog.shift();
    this.bus?.emit({ type: 'decision.fallback', runId: req.runId, data: { ...fb } });
    const now = Date.now();
    if (now - this.lastWarnAt >= 30_000) {
      this.lastWarnAt = now;
      this.logger?.warn(to ? `Decision provider fallback: ${from.join(', ')} failed, answered by ${to}` : `All decision providers failed (${from.join(', ')})`, { purpose: fb.purpose, error: fb.error });
    }
  }

  /** Admin status snapshot: chain, last real Jev call, 24 h counts, fallbacks. */
  status(now = new Date()): DecisionEngineStatus {
    const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
    const chain = this.chain();
    const lastJevRow = this.db?.get<{ created_at: string; model: string | null; purpose: string; latency_ms: number | null }>(
      "SELECT created_at, model, purpose, latency_ms FROM decisions WHERE provider = 'jev' ORDER BY created_at DESC, rowid DESC LIMIT 1",
    );
    const byPurpose: Record<string, number> = {};
    const byProvider: Record<string, number> = {};
    let total = 0;
    for (const r of this.db?.all<{ purpose: string; provider: string; n: number }>('SELECT purpose, provider, COUNT(*) AS n FROM decisions WHERE created_at >= ? GROUP BY purpose, provider', since) ?? []) {
      byPurpose[r.purpose] = (byPurpose[r.purpose] ?? 0) + r.n;
      byProvider[r.provider] = (byProvider[r.provider] ?? 0) + r.n;
      total += r.n;
    }
    const recent = this.fallbackLog.filter((f) => f.at >= since);
    return {
      chain,
      configured: this.providers.map((p) => ({ name: p.name, available: p.available() })),
      jevInChain: chain.includes('jev'),
      lastJev: lastJevRow ? { at: lastJevRow.created_at, model: lastJevRow.model, purpose: lastJevRow.purpose, latencyMs: lastJevRow.latency_ms } : null,
      last24h: { total, byPurpose, byProvider },
      fallbacks: {
        last24h: recent.filter((f) => f.to !== null).length,
        failures24h: recent.filter((f) => f.to === null).length,
        sinceStart: this.fallbackTotal,
        trackedSince: this.trackedSince,
        last: this.fallbackLog[this.fallbackLog.length - 1] ?? null,
      },
    };
  }

  async choice(state: unknown, instructions: string, criteria: Record<string, string>, purpose = 'adhoc', runId?: string): Promise<ChoiceAnswer & { id?: string; provider: string }> {
    const r = await this.decide({ state, questions: { q: { type: 'choice', instructions, criteria } }, purpose, runId });
    return { ...(r.answers.q as ChoiceAnswer), id: r.id, provider: r.provider };
  }

  async noul(state: unknown, instructions: string, purpose = 'adhoc', runId?: string, criteria?: { true?: string; false?: string }): Promise<NoulAnswer & { id?: string; provider: string }> {
    const q: Question = { type: 'noul', instructions, ...(criteria ? { criteria } : {}) };
    const r = await this.decide({ state, questions: { q }, purpose, runId });
    return { ...(r.answers.q as NoulAnswer), id: r.id, provider: r.provider };
  }

  async score(state: unknown, instructions: string, levels: string[], purpose = 'adhoc', runId?: string): Promise<ScoreAnswer & { id?: string; provider: string; fraction: number }> {
    const r = await this.decide({ state, questions: { q: { type: 'score', instructions, criteria: levels } }, purpose, runId });
    const a = r.answers.q as ScoreAnswer;
    return { ...a, id: r.id, provider: r.provider, fraction: levels.length > 1 ? Math.max(0, Math.min(1, a.score / (levels.length - 1))) : 0 };
  }

  /** Record the observed outcome (0..1) of a previous decision for calibration. */
  recordOutcome(decisionId: string, outcome: number): void {
    this.db?.run('UPDATE decisions SET outcome = ? WHERE id = ?', Math.max(0, Math.min(1, outcome)), decisionId);
  }

  recent(limit = 50, purpose?: string): Array<Record<string, unknown>> {
    if (!this.db) return [];
    const rows = purpose
      ? this.db.all<Record<string, unknown>>('SELECT * FROM decisions WHERE purpose = ? ORDER BY created_at DESC LIMIT ?', purpose, limit)
      : this.db.all<Record<string, unknown>>('SELECT * FROM decisions ORDER BY created_at DESC LIMIT ?', limit);
    return rows.map((r) => ({ ...r, question: fromJson(r.question, {}), answer: fromJson(r.answer, {}) }));
  }

  /** Reliability diagram + Brier score over decisions that have an observed outcome. */
  calibration(purpose?: string): CalibrationReport {
    const rows = (this.db?.all<{ confidence: number; outcome: number }>(
      `SELECT confidence, outcome FROM decisions WHERE outcome IS NOT NULL AND confidence IS NOT NULL ${purpose ? 'AND purpose = ?' : ''}`,
      ...(purpose ? [purpose] : []),
    ) ?? []);
    const bins = [0, 0.2, 0.4, 0.6, 0.8].map((lo) => {
      const inBin = rows.filter((r) => r.confidence >= lo && (r.confidence < lo + 0.2 || (lo === 0.8 && r.confidence <= 1)));
      const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
      return { bin: `${lo.toFixed(1)}-${(lo + 0.2).toFixed(1)}`, n: inBin.length, meanPredicted: mean(inBin.map((r) => r.confidence)), meanObserved: mean(inBin.map((r) => r.outcome)) };
    });
    const brier = rows.length ? rows.reduce((s, r) => s + (r.confidence - r.outcome) ** 2, 0) / rows.length : null;
    return { purpose: purpose ?? 'all', n: rows.length, brier, bins };
  }

  /** Log a decision made outside decide() (e.g. the live `decisions check`) so status() reflects it. */
  record(req: DecisionRequest, result: DecisionResult): string {
    return this.log(req, result);
  }

  private log(req: DecisionRequest, result: DecisionResult): string {
    const id = newId('dec');
    const first = Object.values(result.answers)[0];
    const confidence = first ? (first.type === 'noul' ? first.noul : (first.confidence ?? null)) : null;
    this.db?.run(
      'INSERT INTO decisions (id, run_id, purpose, provider, model, question, answer, confidence, latency_ms, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, req.runId, req.purpose ?? 'adhoc', result.provider, result.model, toJson({ state: truncateState(req.state), questions: req.questions }), toJson(result.answers), confidence, result.latencyMs, nowIso(),
    );
    this.bus?.emit({ type: 'decision', runId: req.runId, data: { id, purpose: req.purpose ?? 'adhoc', provider: result.provider, model: result.model, answers: result.answers, latencyMs: result.latencyMs } });
    return id;
  }
}

function truncateState(state: unknown): unknown {
  const s = typeof state === 'string' ? state : JSON.stringify(state);
  return s.length > 4000 ? `${s.slice(0, 4000)}…` : state;
}
