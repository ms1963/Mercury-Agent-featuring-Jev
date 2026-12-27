/**
 * Self-distilling skills — the service that turns winning run traces into reusable, parameterized
 * skills, governs them (review → approve, versioned, auto-retire by success-rate), and reuses an
 * approved matching skill to run proven paths.
 *
 * Integration is opt-in (`skills.distill.enabled`) and degrades gracefully: when disabled or when
 * nothing matches, every entry point is a no-op and a run proceeds exactly as before. All trace
 * reading / distillation is wrapped so it can never break a run (mirrors learning/recorder).
 *
 * The service depends only on the {@link SkillStore} port for persistence; it reads run traces
 * from the same {@link Db} the rest of the system uses (the `runs` + `events` history), exactly as
 * the reliability RunRecorder does. No mocks in product code.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import { fromJson } from '../db/db.js';
import { safeJsonParse } from '../types/common.js';
import type { EventBus } from '../events/bus.js';
import { loadRunTrace, type LearningTrace } from '../learning/trace.js';
import type { RecordedToolCall } from '../reliability/regression.js';
import { parseSkill, renderDetails, skillPrompt } from './authoring.js';
import { deriveSkillName, generalizeToolCalls, triggerSimilarity } from './generalize.js';
import type { DistilledSkill, SkillStatus, SkillStore } from './ports.js';

/** Outcome recorded against a reused skill (drives stats + auto-retire). */
export interface SkillOutcome {
  success: boolean;
  cost?: number;
  tokens?: number;
}

/** A planner hint built from a matched approved skill (injected into the system prompt). */
export interface SkillPlanHint {
  text: string;
  skill: DistilledSkill;
  similarity: number;
}

interface RunRow {
  id: string;
  input: string | null;
  output: string | null;
  status: string | null;
}

export class DistillerService {
  private off?: () => void;
  private complete?: (prompt: string) => Promise<string>;
  private modelUsable: () => boolean = () => false;
  private settleMs = 20_000;
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private config: MercuryConfig,
    private store: SkillStore,
    private db: Db,
    private bus?: EventBus,
  ) {}

  get enabled(): boolean {
    return this.config.skills.distill.enabled;
  }

  /**
   * Let a model write the skills. `usable` says whether there is a real model right now; without one the
   * tool calls are generalized as before. `settleMs` is the pause after a run in which its answer is scored.
   */
  useModel(complete: (prompt: string) => Promise<string>, usable: () => boolean = () => true, settleMs = 20_000): void {
    this.complete = complete;
    this.modelUsable = usable;
    this.settleMs = settleMs;
  }

  /** Subscribe to run.end so outcomes are recorded / new skills distilled automatically. Idempotent. */
  start(): void {
    if (this.off || !this.bus) return;
    this.off = this.bus.on('run.end', (e) => {
      try {
        this.handleRunEnd(e.runId, e.data as RunEndData | undefined);
      } catch {
        /* distillation must never break a run */
      }
    });
  }

  stop(): void {
    this.off?.();
    this.off = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  // ---- governance / CRUD ------------------------------------------------------------------

  list(status?: SkillStatus): DistilledSkill[] {
    return this.store.list(status);
  }

  get(id: string): DistilledSkill | undefined {
    return this.store.get(id);
  }

  /** Promote a skill to `approved` so the planner may reuse it. */
  approve(id: string): DistilledSkill | undefined {
    const s = this.store.get(id);
    if (!s) return undefined;
    if (s.status !== 'approved') {
      s.status = 'approved';
      this.bus?.emit({ type: 'skill.approved', data: { id: s.id, name: s.name, version: s.version } });
    }
    return this.store.save(s);
  }

  /** Demote a skill to `retired` so it is no longer matched. */
  retire(id: string, reason = 'manual'): DistilledSkill | undefined {
    const s = this.store.get(id);
    if (!s) return undefined;
    if (s.status !== 'retired') {
      s.status = 'retired';
      this.bus?.emit({ type: 'skill.retired', data: { id: s.id, name: s.name, version: s.version, reason } });
    }
    return this.store.save(s);
  }

  /**
   * Edit a distilled skill's name and/or trigger (v5.12.0). The name stays the kebab-case dedup key
   * (unique); the steps/params are not editable here (they come from a proven run trace). Bumps the
   * version. Returns undefined when the id is unknown; throws on an invalid or duplicate name.
   */
  edit(id: string, patch: { name?: string; trigger?: string }): DistilledSkill | undefined {
    const s = this.store.get(id);
    if (!s) return undefined;
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw Object.assign(new Error(`invalid skill name "${name}" (lower-case letters, digits and -)`), { status: 400 });
      const clash = this.store.getByName(name);
      if (clash && clash.id !== s.id) throw Object.assign(new Error(`a distilled skill named "${name}" already exists`), { status: 409 });
      s.name = name;
    }
    if (patch.trigger !== undefined) {
      const trigger = patch.trigger.trim();
      if (!trigger) throw Object.assign(new Error('trigger must not be empty'), { status: 400 });
      s.trigger = trigger;
    }
    s.version += 1;
    const saved = this.store.save(s);
    this.bus?.emit({ type: 'skill.edited', data: { id: s.id, name: s.name, version: s.version } });
    return saved;
  }

  /** Permanently delete a distilled skill (v5.12.0). Returns the deleted record, or undefined. */
  remove(id: string): DistilledSkill | undefined {
    const s = this.store.get(id);
    if (!s) return undefined;
    this.store.remove(id);
    this.bus?.emit({ type: 'skill.deleted', data: { id: s.id, name: s.name, version: s.version } });
    return s;
  }

  // ---- matching / reuse -------------------------------------------------------------------

  /** Best approved skill whose trigger matches the task above the configured threshold, else undefined. */
  match(task: string): SkillPlanHint | undefined {
    if (!this.enabled || !task.trim()) return undefined;
    const min = this.config.skills.distill.matchMinSimilarity;
    let best: { skill: DistilledSkill; sim: number } | undefined;
    for (const skill of this.store.list('approved')) {
      const sim = Math.max(...[skill.trigger, ...(skill.details?.examples ?? [])].map((t) => triggerSimilarity(task, t)));
      if (sim >= min && (!best || sim > best.sim)) best = { skill, sim };
    }
    if (!best) return undefined;
    return { text: this.renderHint(best.skill, best.sim), skill: best.skill, similarity: best.sim };
  }

  /** Planner hint for the agent system prompt (empty/undefined when nothing matches). */
  planHintFor(task: string): SkillPlanHint | undefined {
    return this.match(task);
  }

  private renderHint(skill: DistilledSkill, sim: number): string {
    const steps = skill.steps
      .map((s, i) => {
        const args = Object.keys(s.args).length ? ` ${JSON.stringify(s.args)}` : '';
        return `  ${i + 1}. ${s.tool}${args}`;
      })
      .join('\n');
    const params = skill.params.length
      ? `\nParameters: ${skill.params.map((p) => `${p.name}:${p.type}`).join(', ')}`
      : '';
    const rate = skill.stats.uses > 0 ? ` (proven over ${skill.stats.uses} use(s), ${Math.round(skill.stats.successRate * 100)}% success)` : '';
    if (skill.details) {
      return (
        `## Proven skill: ${skill.name}${rate}\n` +
        `A past run solved this kind of task (match ${Math.round(sim * 100)}%). Follow it unless the request clearly differs; a step that does not apply is left out.\n` +
        renderDetails(skill.details)
      );
    }
    return (
      `## Proven skill: ${skill.name}${rate}\n` +
      `A past run handled a very similar request (match ${Math.round(sim * 100)}%) with this tool sequence. ` +
      `Prefer it unless the request clearly differs:\n${steps}${params}`
    );
  }

  /** Record the outcome of reusing a skill; updates stats and auto-retires if it degrades. */
  recordOutcome(skillId: string, outcome: SkillOutcome): DistilledSkill | undefined {
    const s = this.store.get(skillId);
    if (!s) return undefined;
    const prevUses = s.stats.uses;
    const prevCostSum = s.stats.avgCost * prevUses;
    const prevTokensSum = s.stats.avgTokens * prevUses;
    const uses = prevUses + 1;
    const successes = s.stats.successes + (outcome.success ? 1 : 0);
    const failures = s.stats.failures + (outcome.success ? 0 : 1);
    const costSum = prevCostSum + (outcome.cost ?? 0);
    const tokensSum = prevTokensSum + (outcome.tokens ?? 0);
    const denom = successes + failures;
    s.stats = {
      uses,
      successes,
      failures,
      successRate: denom > 0 ? Math.round((successes / denom) * 1e4) / 1e4 : 0,
      avgCost: uses > 0 ? Math.round((costSum / uses) * 1e6) / 1e6 : 0,
      avgTokens: uses > 0 ? Math.round(tokensSum / uses) : 0,
      lastUsed: new Date().toISOString(),
    };
    const { minRunsBeforeRetire, retireBelowSuccessRate } = this.config.skills.distill;
    const saved = this.store.save(s);
    if (saved.status === 'approved' && saved.stats.uses >= minRunsBeforeRetire && saved.stats.successRate < retireBelowSuccessRate) {
      return this.retire(saved.id, 'success-rate-below-threshold');
    }
    return saved;
  }

  // ---- distillation -----------------------------------------------------------------------

  /**
   * Distil (or version) a skill from a run's trace. Returns the created/updated skill, or
   * undefined when the run is ineligible (too few tool calls, missing, disabled). Safe to call
   * repeatedly: a trace matching an existing skill's intent versions it rather than duplicating.
   */
  distillFromRun(runId: string, opts?: { force?: boolean }): DistilledSkill | undefined {
    if (!this.enabled && !opts?.force) return undefined;
    const run = this.db.get<RunRow>('SELECT id, input, output, status FROM runs WHERE id = ?', runId);
    if (!run) return undefined;
    const trigger = (run.input ?? '').trim();
    if (!trigger) return undefined;

    const toolEvents = this.db.all<{ data: unknown }>(
      "SELECT data FROM events WHERE run_id = ? AND type = 'tool.call' ORDER BY ts, rowid",
      runId,
    );
    const calls: RecordedToolCall[] = toolEvents.map((r) => {
      const d = fromJson<{ name?: string; args?: unknown }>(r.data, {});
      // tool.call events persist args as a (redacted) JSON string; parse it back so concrete
      // values can be generalized into parameter slots (falls back to {} when unparseable).
      const args = typeof d.args === 'string' ? safeJsonParse<Record<string, unknown>>(d.args) ?? {} : d.args;
      return { name: String(d.name ?? ''), args };
    });
    if (calls.length < this.config.skills.distill.minToolCalls) return undefined;

    const { steps, params } = generalizeToolCalls(calls);
    if (!steps.length) return undefined;

    // Dedup / versioning: a trace whose intent is close enough to an existing skill versions it.
    const dedupMin = this.config.skills.distill.dedupMinSimilarity;
    let dupe: { skill: DistilledSkill; sim: number } | undefined;
    for (const existing of this.store.list()) {
      if (existing.status === 'retired') continue;
      const sim = triggerSimilarity(trigger, existing.trigger);
      if (sim >= dedupMin && (!dupe || sim > dupe.sim)) dupe = { skill: existing, sim };
    }

    let result: DistilledSkill;
    if (dupe) {
      const s = dupe.skill;
      s.version += 1;
      s.steps = steps;
      s.params = params;
      s.trigger = trigger;
      s.sourceRuns = [runId, ...s.sourceRuns.filter((r) => r !== runId)].slice(0, 20);
      result = this.store.save(s);
      this.bus?.emit({ type: 'skill.versioned', runId, data: { id: s.id, name: s.name, version: s.version } });
    } else {
      const toolNames = steps.map((s) => s.tool).filter(Boolean);
      const name = this.uniqueName(deriveSkillName(trigger, toolNames));
      const status: SkillStatus = this.config.skills.distill.autoApprove ? 'approved' : 'pending';
      result = this.store.insert({ name, trigger, params, steps, status, sourceRun: runId });
      this.bus?.emit({ type: 'skill.distilled', runId, data: { id: result.id, name: result.name, status } });
    }

    try {
      this.store.pruneRetired(this.config.skills.distill.maxSkills);
    } catch {
      /* pruning is best-effort */
    }
    return result;
  }

  /** Distil from a run on positive (👍) feedback, regardless of its original completion path. */
  onFeedback(runId: string, positive: boolean): DistilledSkill | undefined {
    if (!this.enabled || !positive) return undefined;
    try {
      return this.distillFromRun(runId);
    } catch {
      return undefined;
    }
  }

  private uniqueName(base: string): string {
    if (!this.store.getByName(base)) return base;
    let i = 2;
    while (this.store.getByName(`${base}-${i}`)) i++;
    return `${base}-${i}`;
  }

  // ---- run.end handling -------------------------------------------------------------------

  private handleRunEnd(runId: string | undefined, data: RunEndData | undefined): void {
    if (!this.enabled || !runId) return;
    const run = this.db.get<RunRow>('SELECT id, input, output, status FROM runs WHERE id = ?', runId);
    const input = (run?.input ?? '').trim();
    if (!input) return;
    const completed = (data?.status ?? run?.status) === 'completed';
    const cost = data?.usage?.cost ?? 0;
    const tokens = (data?.usage?.inputTokens ?? 0) + (data?.usage?.outputTokens ?? 0);

    // If this run reused a proven path, attribute the outcome to the matched skill (stats +
    // auto-retire). Otherwise, a successful novel run is a candidate to distil a new skill.
    const matched = this.match(input);
    if (matched) {
      // A similar request is not a use: the skill only counts when the run went its way.
      if (!this.followed(runId, matched.skill)) return;
      this.recordOutcome(matched.skill.id, { success: completed, cost, tokens });
      return;
    }
    if (this.complete && this.modelUsable()) {
      this.schedule();
      return;
    }
    if (completed) this.distillFromRun(runId);
  }

  /** The run called at least half of the tools the skill names. A run without records counts as before. */
  private followed(runId: string, skill: DistilledSkill): boolean {
    const wanted = new Set(skill.steps.map((s) => s.tool).filter(Boolean));
    const called = new Set((loadRunTrace(this.db, runId)?.steps ?? []).map((s) => s.tool));
    if (!wanted.size || (!called.size && !skill.details)) return true;
    return [...wanted].filter((t) => called.has(t)).length * 2 >= wanted.size;
  }

  // ---- skills written by a model ------------------------------------------------------------

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.catchUp().catch(() => undefined);
    }, this.settleMs);
    this.timer.unref?.();
  }

  /**
   * Examine finished runs that were not looked at yet (oldest first), then rewrite a few old skills that
   * only list tool names. What a short-lived process leaves behind is done by the next one.
   */
  async catchUp(limits: { runs?: number; weak?: number } = {}): Promise<{ examined: number; distilled: number; retired: number }> {
    const done = { examined: 0, distilled: 0, retired: 0 };
    if (!this.enabled || !this.complete || this.busy) return done;
    this.busy = true;
    try {
      const mark = this.db.get<{ value: string }>("SELECT value FROM learning_state WHERE key = 'distill.watermark'")?.value ?? new Date(Date.now() - 3_600_000).toISOString();
      const rows = this.db.all<{ id: string; started_at: string }>(
        "SELECT id, started_at FROM runs WHERE started_at > ? AND status = 'completed' AND depth = 0 AND kind = 'chat' ORDER BY started_at LIMIT ?",
        mark, limits.runs ?? 5,
      );
      for (const r of rows) {
        done.examined += 1;
        const res = await this.distillWithModel(r.id);
        if (res.skill) done.distilled += 1;
        this.db.run("INSERT INTO learning_state (key, value, updated_at) VALUES ('distill.watermark', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", r.started_at, new Date().toISOString());
      }
      const weak = this.store.list().filter((s) => !s.details && s.status !== 'retired' && s.sourceRuns.length).slice(0, limits.weak ?? 2);
      for (const s of weak) {
        const res = await this.distillWithModel(s.sourceRuns[0]!, s);
        if (res.skill) done.distilled += 1;
        // Never used, never approved, and the run holds nothing worth keeping.
        else if (res.decided && s.status === 'pending' && !s.stats.uses) {
          this.retire(s.id, 'nothing worth keeping');
          done.retired += 1;
        }
      }
    } finally {
      this.busy = false;
    }
    return done;
  }

  /**
   * Write a skill for one run. `decided` is false when the model could not be asked or its answer was
   * unusable; the tool calls are then generalized without it.
   */
  async distillWithModel(runId: string, weak?: DistilledSkill): Promise<{ skill?: DistilledSkill; decided: boolean }> {
    const trace = loadRunTrace(this.db, runId);
    if (!trace || !this.complete || !this.worthwhile(trace)) return { decided: Boolean(weak) };
    const others = this.store.list().filter((s) => s.id !== weak?.id && s.status !== 'retired');
    let prompt = skillPrompt(trace, others);
    let answer: ReturnType<typeof parseSkill> | undefined;
    try {
      answer = parseSkill(await this.complete(prompt), trace);
      if (answer.problems.length) {
        prompt += `\n\nYour last answer had these problems, correct them:\n${answer.problems.map((p) => `- ${p}`).join('\n')}`;
        answer = parseSkill(await this.complete(prompt), trace);
      }
    } catch {
      answer = undefined;
    }
    if (!answer || answer.problems.length) return { skill: weak ? undefined : this.distillFromRun(runId), decided: false };
    if (!answer.skill) return { decided: true };
    const a = answer.skill;

    // Text from outside may have reached the run: such a skill always waits for a person.
    const outside = trace.taintedFrom < trace.steps.length;
    const min = this.config.skills.distill.dedupMinSimilarity;
    const twin = others.find((s) => s.name === a.name || triggerSimilarity(a.trigger, s.trigger) >= min);
    // The old list of calls says nothing that a detailed skill does not say already.
    if (weak && twin?.details && weak.status === 'pending') return { decided: true };
    const same = weak ?? twin ?? others.find((s) => !s.details && s.sourceRuns.includes(runId));
    if (same) {
      same.sourceRuns = [runId, ...same.sourceRuns.filter((r) => r !== runId)].slice(0, 20);
      // An approved skill keeps what was approved; only a bare list of calls is filled in.
      if (same.status === 'approved' && (same.details || outside)) return { skill: this.store.save(same), decided: true };
      const clash = this.store.getByName(a.name);
      if (same.status !== 'approved' && (!clash || clash.id === same.id)) same.name = a.name;
      Object.assign(same, { trigger: a.trigger, steps: a.steps, params: a.params, details: a.details, version: same.version + 1 });
      const saved = this.store.save(same);
      this.bus?.emit({ type: 'skill.versioned', runId, data: { id: saved.id, name: saved.name, version: saved.version } });
      return { skill: saved, decided: true };
    }
    const status: SkillStatus = this.config.skills.distill.autoApprove && !outside ? 'approved' : 'pending';
    const skill = this.store.insert({ name: this.uniqueName(a.name), trigger: a.trigger, params: a.params, steps: a.steps, details: a.details, status, sourceRun: runId });
    this.bus?.emit({ type: 'skill.distilled', runId, data: { id: skill.id, name: skill.name, status } });
    try {
      this.store.pruneRetired(this.config.skills.distill.maxSkills);
    } catch {
      /* pruning is best-effort */
    }
    return { skill, decided: true };
  }

  private worthwhile(trace: LearningTrace): boolean {
    if (trace.status !== 'completed' || trace.depth !== 0 || trace.kind !== 'chat' || !trace.input.trim()) return false;
    if (trace.steps.filter((s) => s.ok).length < this.config.skills.distill.minToolCalls) return false;
    return !this.db.get("SELECT 1 AS x FROM reflections WHERE run_id = ? AND verdict = 'needs_improvement'", trace.runId);
  }
}

interface RunEndData {
  status?: string;
  usage?: { inputTokens?: number; outputTokens?: number; cost?: number };
}
