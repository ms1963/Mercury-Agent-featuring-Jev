/**
 * Proactive skills (v5.3.1) — text-driven.
 *
 * A proactive skill is a normal AgentSkills.io SKILL.md (see {@link ProactiveSkillDef}); the SKILL.md
 * BODY is the task prompt the daemon runs. `buildPlans` turns a list of parsed defs + the user
 * profile view into one or more {@link SkillPlan}s: for a def with `trigger.profileField`, it emits
 * one plan per value of that profile list (substituting `{{value}}`, or for trips
 * `{{destination}}`/`{{dates}}`/`{{notes}}`); otherwise a single always-on plan. Skills that need a
 * gateway adapter declare `requiresPlatform`; the daemon skips them when that adapter is missing, so
 * a missing credential never crashes the daemon.
 *
 * This module is PURE (no I/O, no LLM, no network): `buildPlans` is a deterministic function of the
 * defs + profile view + config, which makes the gating/fan-out/substitution logic unit-testable.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { SkillProfileView } from '../profile/store.js';
import type { ProactiveSkillDef } from './skill-defs.js';

/**
 * Historically a fixed union of the 9 built-in skills. Skills are now dynamic (any proactive
 * SKILL.md), so this is just `string` — kept as a named alias for readability at call sites.
 */
export type ProactiveSkillId = string;

export interface SkillPlan {
  /** Which skill (id/slug) produced this plan. */
  skill: ProactiveSkillId;
  /** Event kind used when ingesting the result (e.g. 'team.news'). */
  kind: string;
  /** Short human title for the proactive event / digest line. */
  title: string;
  /** The task prompt handed to a subagent (empty for deterministic skills the daemon fulfils). */
  task: string;
  /** Gateway platform this plan needs; the daemon skips the plan if it is not configured. */
  requiresPlatform?: string;
  /** When true, the daemon fulfils this plan itself (no subagent) — keyed by kind. */
  deterministic?: boolean;
  /** The profile value this plan is about (topic/team/product/trip label); '' for always-on skills. Used for DRY delivery. */
  subject: string;
}

export interface SkillBuildResult {
  plans: SkillPlan[];
  /** Skills that were enabled but produced no plan, with a human reason (for logs/UI). */
  skipped: Array<{ skill: ProactiveSkillId; reason: string }>;
}

/** A per-skill toggle: absent key ⇒ enabled; only an explicit `false` disables it. */
function skillEnabled(config: MercuryConfig, id: string): boolean {
  return (config.proactive.skills as Record<string, boolean>)[id] !== false;
}

/** Resolve a string-list profile field by name (trips are handled separately — array of objects). */
function listField(view: SkillProfileView, field: string): string[] | undefined {
  switch (field) {
    case 'favouriteTeams':
      return view.favouriteTeams;
    case 'interests':
      return view.interests;
    case 'movieGenres':
      return view.movieGenres;
    case 'watchedProducts':
      return view.watchedProducts;
    case 'stocks':
      return view.stocks ?? [];
    default:
      return undefined;
  }
}

/** Substitute `{{value}}` into a skill body for a single string profile value. */
function substituteValue(body: string, value: string): string {
  return body.split('{{value}}').join(value);
}

/** Substitute trip placeholders (`{{destination}}`/`{{dates}}`/`{{notes}}`) into a skill body. */
function substituteTrip(body: string, trip: { destination: string; start?: string; end?: string; notes?: string }): { task: string; label: string } {
  const when = [trip.start, trip.end].filter(Boolean).join(' to ');
  const dates = when ? ` (${when})` : '';
  const notes = trip.notes ? ` Notes: ${trip.notes}.` : '';
  const task = body
    .split('{{destination}}').join(trip.destination)
    .split('{{dates}}').join(dates)
    .split('{{notes}}').join(notes);
  return { task, label: `${trip.destination}${dates}` };
}

function planFor(def: ProactiveSkillDef, task: string, title: string, subject = ''): SkillPlan {
  return { skill: def.id, kind: def.kind, title, task, requiresPlatform: def.requiresPlatform, deterministic: def.deterministic, subject };
}

/**
 * Build the proactive plans for one profile from a list of parsed proactive skill defs. Only enabled
 * skills with the data they need produce a plan; everything else is reported in `skipped` so the
 * daemon can log exactly what ran and why.
 */
export function buildPlans(view: SkillProfileView, config: MercuryConfig, defs: ProactiveSkillDef[]): SkillBuildResult {
  const plans: SkillPlan[] = [];
  const skipped: Array<{ skill: ProactiveSkillId; reason: string }> = [];

  for (const def of defs) {
    if (!skillEnabled(config, def.id)) continue;
    const field = def.trigger?.profileField;

    if (field === 'trips') {
      const trips = view.trips ?? [];
      if (!trips.length) {
        skipped.push({ skill: def.id, reason: 'no upcoming trips in profile' });
        continue;
      }
      for (const trip of trips) {
        const { task, label } = substituteTrip(def.taskBody, trip);
        plans.push(planFor(def, task, `${def.title}: ${label}`, label));
      }
    } else if (field) {
      const values = listField(view, field) ?? [];
      if (!values.length) {
        skipped.push({ skill: def.id, reason: `no ${field} in profile` });
        continue;
      }
      for (const value of values) {
        plans.push(planFor(def, substituteValue(def.taskBody, value), `${def.title}: ${value}`, value));
      }
    } else {
      // Always-on skill: a single plan. Deterministic skills (calendar/briefing) carry no task;
      // the daemon recognises their kind and fulfils them itself.
      plans.push(planFor(def, def.deterministic ? '' : def.taskBody, def.title));
    }
  }

  return { plans, skipped };
}
