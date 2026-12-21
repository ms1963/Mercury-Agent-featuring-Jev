/**
 * Proactive skill definitions (v5.3.1).
 *
 * Unification: a proactive (companion) skill is a NORMAL AgentSkills.io SKILL.md stored in the same
 * {@link SkillRegistry} as Skills-panel skills, distinguished only by `metadata.proactive === true`.
 * {@link loadProactiveSkills} filters the registry down to those skills and maps each to a typed
 * {@link ProactiveSkillDef} — the pure, testable input that {@link buildPlans} turns into runnable
 * plans. No I/O here beyond reading the registry's already-parsed skills.
 */
import type { ProactiveTrigger } from '../skills/parser.js';
import type { SkillRegistry } from '../skills/registry.js';

/** A parsed proactive skill: everything the daemon/plan-builder needs, nothing it does not. */
export interface ProactiveSkillDef {
  /** Stable id == skill name (slug). Also the per-skill config toggle key. */
  id: string;
  /** Skill name (same as id). */
  name: string;
  /** Event kind for ingest/dedupe (e.g. 'team.news'). */
  kind: string;
  /** Short human title base for the proactive event / digest line. */
  title: string;
  /** Skill description (shown in the Proactive + Skills panels). */
  description: string;
  /** The SKILL.md body — the task prompt the daemon runs (with placeholder substitution). */
  taskBody: string;
  /** Gateway platform this skill needs; the daemon skips it when the adapter is absent. */
  requiresPlatform?: string;
  /** When true, the daemon fulfils the skill itself (no subagent). */
  deterministic?: boolean;
  /** Per-profile-field fan-out trigger, or undefined for a single always-on plan. */
  trigger?: ProactiveTrigger;
  /** True when the companion derived this skill from the user's preferences. */
  derived?: boolean;
  /**
   * Minimum hours between two scheduled runs for the same subject (v5.19.0, `metadata.rerunHours`).
   * Undefined → `proactive.dedup.rerunHours`. 0 → every daemon cycle (e.g. urgent mail).
   */
  rerunHours?: number;
  /** Where the skill file lives (bundled library, user-created, or an external pack). */
  source: 'bundled' | 'user' | 'external';
}

/** Title-case a skill slug for a human label, e.g. "team-news" → "Team news". */
export function humanTitle(slug: string): string {
  const s = slug.replace(/[-_]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : slug;
}

/** Load every proactive skill (meta.proactive === true) from the registry as a typed def. */
export function loadProactiveSkills(registry: Pick<SkillRegistry, 'list'>): ProactiveSkillDef[] {
  return registry
    .list()
    .filter((s) => s.meta.proactive === true)
    .map((s) => ({
      id: s.meta.name,
      name: s.meta.name,
      kind: typeof s.meta.kind === 'string' && s.meta.kind ? s.meta.kind : `proactive.${s.meta.name}`,
      title: humanTitle(s.meta.name),
      description: s.meta.description,
      taskBody: s.body,
      requiresPlatform: s.meta.requiresPlatform,
      deterministic: s.meta.deterministic === true ? true : undefined,
      trigger: s.meta.trigger,
      derived: s.meta.derived === true ? true : undefined,
      rerunHours: typeof s.meta.rerunHours === 'number' && Number.isFinite(s.meta.rerunHours) && s.meta.rerunHours >= 0 ? s.meta.rerunHours : undefined,
      source: s.source,
    }));
}
