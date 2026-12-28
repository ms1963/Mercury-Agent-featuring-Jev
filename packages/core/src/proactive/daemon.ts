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
import { buildMeetingPrep, eventsOnDay, type CalendarProvider, type MeetingPrep } from './calendar.js';
import { buildMorningBriefing, type MorningBriefing } from './briefing.js';
import type { ProactiveEvent, ProactiveService } from './service.js';
import { buildPlans, type ProactiveSkillId, type SkillPlan } from './skills.js';
import type { ProactiveSkillDef } from './skill-defs.js';
import { type DeriveResult } from './derive.js';
import { compareWithHistory, dedupNote, dropSeenItems, fingerprint, isLookupWithoutResult, isNoNewItems, subjectKey, type DeliveryFingerprint } from './dedup.js';

/** The historical default daemon cron. When `cron` still equals this, {@link daemonCron} derives the schedule from `intervalMinutes`. */
export const DEFAULT_DAEMON_CRON = '0 */4 * * *';

/**
 * Compute the effective cron for the companion daemon (v5.3.0). The daemon runs CONTINUOUSLY on a
 * configurable interval so the companion keeps working ahead of the user. `intervalMinutes` drives
 * the schedule by default; a `cron` set to any non-default value is an advanced override that wins.
 *
 *   - interval < 60       → "every N minutes"           (e.g. 15 → `* /15 * * * *`)
 *   - interval multiple of 60 → "every H hours"         (e.g. 120 → `0 * /2 * * *`)
 *   - otherwise           → rounded to whole hours (min 1)
 */
export function daemonCron(d: { cron?: string; intervalMinutes?: number }): string {
  if (d.cron && d.cron !== DEFAULT_DAEMON_CRON) return d.cron;
  const n = Math.max(1, Math.floor(d.intervalMinutes ?? 15));
  if (n < 60) return `*/${n} * * * *`;
  if (n % 60 === 0) return `0 */${n / 60} * * *`;
  return `0 */${Math.max(1, Math.round(n / 60))} * * *`;
}

export interface DaemonDeps {
  /** Run one proactive task as a subagent; returns its final output (and optional error). */
  run: (task: string, meta: { skill: ProactiveSkillId; title: string }) => Promise<{ output: string; error?: string }>;
  /** Load the current proactive skill defs (from the unified SkillRegistry). */
  skills: () => ProactiveSkillDef[];
  /** Which gateway platforms/adapters are currently configured (for graceful skill skipping). */
  availablePlatforms: () => string[];
  /** Derive new proactive skills from the user's preferences (best-effort) and reload the registry. */
  derive?: () => DeriveResult;
  /** Owner user id proactive events are attributed to (defaults to 'system'). */
  ownerUserId?: () => string | undefined;
  /** Calendar source (v5.1.0) for the calendar skill + morning-briefing meeting prep. Optional. */
  calendar?: CalendarProvider;
  logger?: { info: (m: string, d?: Record<string, unknown>) => void; warn: (m: string, d?: Record<string, unknown>) => void };
  bus?: EventBus;
  /** Clock (tests inject one to simulate the next day). Defaults to `new Date()`. */
  now?: () => Date;
}

/** Options for one daemon cycle. */
export interface RunOnceOptions {
  /**
   * Manual run ("Run companion now", `mercury proactive daemon`): ignore the per-subject rerun gap.
   * Content dedup still applies, so a manual run never repeats an earlier message either.
   */
  force?: boolean;
}

export interface DaemonRunResult {
  ran: number;
  skipped: Array<{ skill: ProactiveSkillId; reason: string }>;
  events: string[];
  errors: Array<{ skill: ProactiveSkillId; error: string }>;
  /** Messages NOT delivered because they carried no new information (v5.19.0 DRY delivery). */
  repeats: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Base priority of a look-up that brought nothing. */
const NO_RESULT_PRIORITY = 0.2;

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
   * Run companion derivation once, on demand (from the Proactive panel's "Derive skills from my
   * preferences" action). Independent of the Proactive toggle and the daemon schedule. Returns the
   * derivation result (created + skipped), or an empty result when no derive dep is wired.
   */
  deriveNow(): DeriveResult {
    if (!this.deps.derive) return { created: [], skipped: [] };
    return this.deps.derive();
  }

  /**
   * Execute one daemon cycle. Builds profile-driven plans, filters out skills whose adapter is not
   * configured, runs the rest as subagents (bounded by `daemon.maxPerRun`), and ingests each result
   * as a proactive event. Always resolves (never throws).
   */
  async runOnce(opts: RunOnceOptions = {}): Promise<DaemonRunResult> {
    const result: DaemonRunResult = { ran: 0, skipped: [], events: [], errors: [], repeats: 0 };
    if (!this.enabled) return result;
    const dedup = this.config.proactive.dedup;

    const load = this.profiles.load();
    const view = this.profiles.forSkills(load.profile);
    this.deps.logger?.info('proactive daemon: cycle start', { profile: this.profiles.redact(load.profile) });
    if (load.error) this.deps.logger?.warn('proactive daemon: profile unreadable, using empty profile', { error: load.error });

    // Derive new proactive skills from freshly-learned preferences at the START of the cycle so they
    // are picked up this run. Best-effort: a derivation failure never aborts the cycle.
    if (this.deps.derive) {
      try {
        const d = this.deps.derive();
        if (d.created.length) this.deps.logger?.info('proactive daemon: derived new skills', { created: d.created.length });
      } catch (err) {
        this.deps.logger?.warn('proactive daemon: derivation failed (contained)', { error: errorMessage(err) });
      }
    }

    const defs = this.deps.skills();
    const { plans, skipped } = buildPlans(view, this.config, defs);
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

    // The morning briefing is a deterministic digest produced AFTER the normal batch (it summarises
    // the companion items this cycle produced). It never spawns a subagent, so it is excluded from
    // the maxPerRun cap and from result.ran (which counts subagent runs).
    // DRY delivery (v5.19.0): on the schedule, a subject that ran recently is not run again until its
    // rerun gap has passed; the rest is ordered least-recently-run first so the maxPerRun cap rotates
    // through all subjects instead of always taking the first few.
    const rerunHours = new Map(defs.map((d) => [d.id, d.rerunHours ?? dedup.rerunHours]));
    const due = this.duePlans(runnable, rerunHours, opts, result);

    const briefingPlan = due.find((p) => p.kind === 'briefing.morning');
    const normalRunnable = due.filter((p) => p.kind !== 'briefing.morning');

    const cap = this.config.proactive.daemon.maxPerRun;
    const batch = normalRunnable.slice(0, cap);
    if (normalRunnable.length > cap) this.deps.logger?.info('proactive daemon: capping plans', { total: normalRunnable.length, cap });

    const userId = this.deps.ownerUserId?.();
    for (const plan of batch) {
      try {
        // Calendar is fulfilled deterministically from the configured calendar provider (not a
        // subagent) when one is wired, so it produces real meeting prep instead of a no-op.
        if (plan.kind === 'calendar.dayahead' && this.deps.calendar) {
          const meetings = await this.meetingsToday();
          const body = meetings.length
            ? meetings.map((m) => [`${m.when}  ${m.title}`, ...m.prep.map((p) => `  - ${p}`)].join('\n')).join('\n\n')
            : 'No meetings on your calendar today.';
          await this.deliver(plan, body, [], userId, result);
          continue;
        }
        const history = dedup.enabled ? this.history(plan) : [];
        const task = dedup.enabled ? `${plan.task}\n${dedupNote(history, dedup.windowDays)}` : plan.task;
        const { output, error } = await this.deps.run(task, { skill: plan.skill, title: plan.title });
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
        await this.deliver(plan, body, history, userId, result);
      } catch (err) {
        result.errors.push({ skill: plan.skill, error: errorMessage(err) });
        this.deps.logger?.warn('proactive daemon: skill crashed (contained)', { skill: plan.skill, error: errorMessage(err) });
      }
    }

    if (briefingPlan) {
      try {
        if ((this.config.proactive.skills as Record<string, boolean>)['morning-briefing'] !== false) {
          const briefing = await this.generateBriefing(this.now());
          await this.deliver({ ...briefingPlan, title: briefing.title }, briefing.body, null, userId, result, { countRun: false });
        }
      } catch (err) {
        result.errors.push({ skill: 'morning-briefing', error: errorMessage(err) });
        this.deps.logger?.warn('proactive daemon: briefing crashed (contained)', { error: errorMessage(err) });
      }
    }

    this.deps.bus?.emit({ type: 'proactive.daemon', userId, data: { ran: result.ran, skipped: result.skipped.length, errors: result.errors.length, repeats: result.repeats } });
    this.deps.logger?.info('proactive daemon: cycle done', { ran: result.ran, skipped: result.skipped.length, errors: result.errors.length, repeats: result.repeats });
    return result;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** Dedup key of a plan (skill + normalised subject). */
  private key(plan: SkillPlan): string {
    return subjectKey(plan.skill, plan.subject ?? '');
  }

  /** What was already delivered for this plan's subject within the dedup window. */
  private history(plan: SkillPlan): DeliveryFingerprint[] {
    const since = new Date(this.now().getTime() - this.config.proactive.dedup.windowDays * DAY).toISOString();
    return this.proactive.deliveryHistory({ subject: this.key(plan), kind: plan.kind, title: plan.title, sinceIso: since, skill: plan.skill });
  }

  /**
   * Plans that may run this cycle. With dedup on and not forced, a plan whose subject ran less than
   * its rerun gap ago is skipped (reported in `result.skipped`); the rest are ordered
   * least-recently-run first (never-run subjects first, then oldest), keeping the original order
   * among equals.
   */
  private duePlans(plans: SkillPlan[], rerunHours: Map<string, number>, opts: RunOnceOptions, result: DaemonRunResult): SkillPlan[] {
    if (!this.config.proactive.dedup.enabled) return plans;
    const now = this.now().getTime();
    const due: Array<{ plan: SkillPlan; last: number; i: number }> = [];
    plans.forEach((plan, i) => {
      const lastIso = this.proactive.lastAttempt({ subject: this.key(plan), kind: plan.kind, title: plan.title });
      const last = lastIso ? Date.parse(lastIso) : Number.NaN;
      const gap = (rerunHours.get(plan.skill) ?? this.config.proactive.dedup.rerunHours) * HOUR;
      if (!opts.force && Number.isFinite(last) && gap > 0 && now - last < gap) {
        const hours = Math.max(1, Math.ceil((gap - (now - last)) / HOUR));
        result.skipped.push({ skill: plan.skill, reason: `ran recently for "${plan.subject || plan.title}" (next run in about ${hours}h)` });
        return;
      }
      due.push({ plan, last: Number.isFinite(last) ? last : -Infinity, i });
    });
    due.sort((a, b) => a.last - b.last || a.i - b.i);
    return due.map((d) => d.plan);
  }

  /**
   * DRY delivery of one result: drop the "nothing new" sentinel, strip items already delivered for
   * this subject, and suppress what is still a repeat. Otherwise ingest it with its fingerprint.
   * `history` null → load it here (deterministic skills). The attempt is recorded either way, so the
   * rerun gap starts now even when nothing was sent.
   */
  private async deliver(plan: SkillPlan, rawBody: string, history: DeliveryFingerprint[] | null, userId: string | undefined, result: DaemonRunResult, o: { countRun?: boolean } = {}): Promise<void> {
    const dedup = this.config.proactive.dedup;
    const key = this.key(plan);
    const countRun = o.countRun !== false;
    let body = rawBody;
    if (dedup.enabled) {
      const hist = history ?? this.history(plan);
      const suppress = (reason: string) => {
        this.proactive.markAttempt(key, this.now().toISOString());
        if (countRun) result.ran++;
        result.repeats++;
        result.skipped.push({ skill: plan.skill, reason });
        this.deps.logger?.info('proactive daemon: nothing new, not delivered', { skill: plan.skill, reason });
      };
      if (isNoNewItems(body)) return suppress('nothing new since the last update');
      const whole = fingerprint(key, body);
      if (hist.some((h) => h.hash && h.hash === whole.hash)) return suppress('same message as an earlier delivery');
      const stripped = dropSeenItems(body, hist);
      if (stripped.dropped > 0 && stripped.kept === 0) return suppress('no new information (all items were already delivered)');
      body = stripped.body;
      const verdict = compareWithHistory(fingerprint(key, body), hist);
      if (verdict.repeat) return suppress(verdict.reason === 'same-content' ? 'same message as an earlier delivery' : 'no new information (all items were already delivered)');
    }
    // A look-up without a result is no reason to interrupt. Its text usually says "search failed",
    // which the priority model reads as an urgent failure, so it starts from a lower base.
    const priority = isLookupWithoutResult(body) ? NO_RESULT_PRIORITY : undefined;
    const ev = await this.proactive.ingest({ source: 'companion', kind: plan.kind, userId, title: plan.title, body, priority, data: { dedup: fingerprint(key, body) } });
    this.proactive.markAttempt(key, this.now().toISOString());
    if (countRun) result.ran++;
    result.events.push(ev.id);
  }

  /** Today's meeting prep from the configured calendar provider (empty when none/unavailable). */
  async meetingsToday(now = new Date()): Promise<MeetingPrep[]> {
    if (!this.deps.calendar) return [];
    try {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      const events = await this.deps.calendar.listEvents({ from: start, to: end });
      return eventsOnDay(events, now).map(buildMeetingPrep);
    } catch (err) {
      this.deps.logger?.warn('proactive daemon: calendar read failed', { error: errorMessage(err) });
      return [];
    }
  }

  /**
   * Build the morning briefing on demand (used by the CLI `proactive briefing` command and the
   * `/briefing` slash command). Pure aggregation over current companion items + today's meetings +
   * profile context; does not check the enabled toggle, so it always works when invoked directly.
   */
  async generateBriefing(now = new Date()): Promise<MorningBriefing> {
    const meetings = await this.meetingsToday(now);
    const companionEvents = this.proactive.companionEvents();
    const view = this.profiles.forSkills(this.profiles.load().profile);
    return buildMorningBriefing({ now, companionEvents, meetings, profile: view });
  }

  /**
   * Generate the briefing and ingest it as a companion event so it appears on the Duet surface.
   * Returns undefined when the morningBriefing skill is disabled in config.
   */
  async runBriefing(now = new Date()): Promise<ProactiveEvent | undefined> {
    if ((this.config.proactive.skills as Record<string, boolean>)['morning-briefing'] === false) return undefined;
    const briefing = await this.generateBriefing(now);
    const userId = this.deps.ownerUserId?.();
    return this.proactive.ingest({ source: 'companion', kind: 'briefing.morning', userId, title: briefing.title, body: briefing.body });
  }
}
