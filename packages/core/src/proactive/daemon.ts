/**
 * ProactiveDaemon — the "companion" agent (v5.0.0).
 *
 * When the Proactive toggle is ON, this daemon runs on a schedule (the runtime wires it to the
 * existing Scheduler), reads the user profile + which gateway adapters are connected, and turns the
 * profile into a set of proactive {@link SkillPlan}s. Each plan is executed by SPAWNING A SUBAGENT
 * (via an injected `run` callback that the runtime backs with the real Spawner), and the result is
 * ingested into the {@link ProactiveService} so it lands on the proactive pending/digest surface and
 * can be delivered through the user's notification adapter. The daemon's output is what the Web UI
 * "Duet" companion panel shows.
 *
 * Gating: the daemon only ACTS when `config.proactive.enabled` is true. Session reflection/learning
 * is independent of this toggle (it always runs) — the daemon is purely the proactive-action side.
 *
 * Robustness: every skill runs inside try/catch; a skill whose adapter/credential is missing is
 * skipped with a clear log; one failing skill never aborts the run. Profile contents are NEVER
 * logged — only a redacted summary (counts) is.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { EventBus } from '../events/bus.js';
import type { UserProfileStore } from '../profile/store.js';
import { errorMessage } from '../types/common.js';
import type { ProactiveService } from './service.js';
import { buildPlans, type ProactiveSkillId } from './skills.js';

export interface DaemonDeps {
  /** Run one proactive task as a subagent; returns its final output (and optional error). */
  run: (task: string, meta: { skill: ProactiveSkillId; title: string }) => Promise<{ output: string; error?: string }>;
  /** Which gateway platforms/adapters are currently configured (for graceful skill skipping). */
  availablePlatforms: () => string[];
  /** Owner user id proactive events are attributed to (defaults to 'system'). */
  ownerUserId?: () => string | undefined;
  logger?: { info: (m: string, d?: Record<string, unknown>) => void; warn: (m: string, d?: Record<string, unknown>) => void };
  bus?: EventBus;
}

export interface DaemonRunResult {
  ran: number;
  skipped: Array<{ skill: ProactiveSkillId; reason: string }>;
  events: string[];
  errors: Array<{ skill: ProactiveSkillId; error: string }>;
}

export class ProactiveDaemon {
  constructor(
    private config: MercuryConfig,
    private profiles: UserProfileStore,
    private proactive: ProactiveService,
    private deps: DaemonDeps,
  ) {}

  /** The daemon only takes proactive actions while the Proactive toggle is ON. */
  get enabled(): boolean {
    return this.config.proactive.enabled && this.config.proactive.daemon.enabled;
  }

  /**
   * Execute one daemon cycle. Builds profile-driven plans, filters out skills whose adapter is not
   * configured, runs the rest as subagents (bounded by `daemon.maxPerRun`), and ingests each result
   * as a proactive event. Always resolves (never throws).
   */
  async runOnce(): Promise<DaemonRunResult> {
    const result: DaemonRunResult = { ran: 0, skipped: [], events: [], errors: [] };
    if (!this.enabled) return result;

    const load = this.profiles.load();
    const view = this.profiles.forSkills(load.profile);
    this.deps.logger?.info('proactive daemon: cycle start', { profile: this.profiles.redact(load.profile) });
    if (load.error) this.deps.logger?.warn('proactive daemon: profile unreadable, using empty profile', { error: load.error });

    const { plans, skipped } = buildPlans(view, this.config);
    result.skipped.push(...skipped);

    const platforms = new Set(this.deps.availablePlatforms());
    const runnable = plans.filter((p) => {
      if (p.requiresPlatform && !platforms.has(p.requiresPlatform)) {
        result.skipped.push({ skill: p.skill, reason: `adapter "${p.requiresPlatform}" not configured` });
        this.deps.logger?.info('proactive daemon: skip skill (adapter missing)', { skill: p.skill, platform: p.requiresPlatform });
        return false;
      }
      return true;
    });

    const cap = this.config.proactive.daemon.maxPerRun;
    const batch = runnable.slice(0, cap);
    if (runnable.length > cap) this.deps.logger?.info('proactive daemon: capping plans', { total: runnable.length, cap });

    const userId = this.deps.ownerUserId?.();
    for (const plan of batch) {
      try {
        const { output, error } = await this.deps.run(plan.task, { skill: plan.skill, title: plan.title });
        if (error) {
          result.errors.push({ skill: plan.skill, error });
          this.deps.logger?.warn('proactive daemon: skill run error', { skill: plan.skill, error });
          continue;
        }
        const body = (output || '').trim();
        if (!body) {
          result.skipped.push({ skill: plan.skill, reason: 'empty result' });
          continue;
        }
        const ev = await this.proactive.ingest({ source: 'companion', kind: plan.kind, userId, title: plan.title, body });
        result.ran++;
        result.events.push(ev.id);
      } catch (err) {
        result.errors.push({ skill: plan.skill, error: errorMessage(err) });
        this.deps.logger?.warn('proactive daemon: skill crashed (contained)', { skill: plan.skill, error: errorMessage(err) });
      }
    }

    this.deps.bus?.emit({ type: 'proactive.daemon', userId, data: { ran: result.ran, skipped: result.skipped.length, errors: result.errors.length } });
    this.deps.logger?.info('proactive daemon: cycle done', { ran: result.ran, skipped: result.skipped.length, errors: result.errors.length });
    return result;
  }
}
