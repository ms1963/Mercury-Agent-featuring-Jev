/**
 * SKILL.md parsing/serialisation (agentskills.io format):
 *
 *   ---
 *   name: pdf-report
 *   description: Turn a folder of notes into a PDF report. Use when ...
 *   license: MIT                 # optional
 *   allowed-tools: [read_file]   # optional
 *   metadata: { version: 1, tags: [docs], author: mercury }
 *   ---
 *   # Markdown instructions ...
 */
import YAML from 'yaml';

/**
 * Trigger for a proactive (companion) skill. When `profileField` is set, the daemon emits one plan
 * per value of that {@link SkillProfileView} list, substituting `{{value}}` (and, for the trips
 * field, `{{destination}}`/`{{dates}}`/`{{notes}}`) into the skill body. Omit it for a single
 * always-on plan.
 */
export interface ProactiveTrigger {
  profileField?: string;
}

export interface SkillMeta {
  name: string;
  description: string;
  license?: string;
  allowedTools?: string[];
  version?: number;
  tags?: string[];
  platforms?: string[];
  author?: string;
  /** Proactive (companion) skill marker: shows in the Proactive panel and is run by the daemon. */
  proactive?: boolean;
  /** Event kind used for ingest/dedupe (e.g. 'team.news'). Proactive skills only. */
  kind?: string;
  /** OPTIONAL adapter gate (e.g. 'calendar', 'email'); the daemon skips the skill when absent. */
  requiresPlatform?: string;
  /** When true, the daemon fulfils the skill itself (no subagent) — see calendar/briefing. */
  deterministic?: boolean;
  /** Proactive trigger: per-profile-field fan-out, or omitted for a single always-on plan. */
  trigger?: ProactiveTrigger;
  /** True when this proactive skill was derived by the companion from user preferences. */
  derived?: boolean;
  /** Original user expectation/preference text a derived skill was generated from. */
  sourceExpectation?: string;
  [key: string]: unknown;
}

/** Normalise a raw `trigger` frontmatter value into a typed {@link ProactiveTrigger} (or undefined). */
function parseTrigger(raw: unknown): ProactiveTrigger | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const field = (raw as Record<string, unknown>).profileField;
  if (typeof field === 'string' && field.trim()) return { profileField: field.trim() };
  return {};
}

export interface ParsedSkill {
  meta: SkillMeta;
  body: string;
}

export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function parseSkill(text: string, fallbackName = 'skill'): ParsedSkill {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const raw = (m ? (YAML.parse(m[1]!) as Record<string, unknown>) : {}) ?? {};
  const body = (m ? m[2]! : text).trim();
  const metadata = (raw.metadata as Record<string, unknown>) ?? {};
  const meta: SkillMeta = {
    ...metadata,
    name: String(raw.name ?? fallbackName),
    description: String(raw.description ?? firstLine(body)),
    license: raw.license as string | undefined,
    allowedTools: (raw['allowed-tools'] ?? raw.allowedTools) as string[] | undefined,
    version: Number(metadata.version ?? raw.version ?? 1),
    tags: (metadata.tags ?? raw.tags ?? []) as string[],
    platforms: (metadata.platforms ?? raw.platforms) as string[] | undefined,
    author: (metadata.author ?? raw.author) as string | undefined,
    // Proactive (companion) skill metadata — typed access; raw keys also pass through via ...metadata.
    proactive: metadata.proactive === true ? true : undefined,
    kind: typeof metadata.kind === 'string' ? metadata.kind : undefined,
    requiresPlatform: typeof metadata.requiresPlatform === 'string' ? metadata.requiresPlatform : undefined,
    deterministic: typeof metadata.deterministic === 'boolean' ? metadata.deterministic : undefined,
    trigger: parseTrigger(metadata.trigger),
    derived: metadata.derived === true ? true : undefined,
    sourceExpectation: typeof metadata.sourceExpectation === 'string' ? metadata.sourceExpectation : undefined,
  };
  return { meta, body };
}

export function serializeSkill(meta: SkillMeta, body: string): string {
  const { name, description, license, allowedTools, version, tags, platforms, author, proactive, kind, requiresPlatform, deterministic, trigger, derived, sourceExpectation, ...rest } = meta;
  const front: Record<string, unknown> = { name, description };
  if (license) front.license = license;
  if (allowedTools?.length) front['allowed-tools'] = allowedTools;
  // Drop any undefined passthrough keys so a round-trip never emits `key: null` noise.
  const cleanRest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) cleanRest[k] = v;
  const metadata: Record<string, unknown> = { ...cleanRest, version: version ?? 1 };
  if (tags?.length) metadata.tags = tags;
  if (platforms?.length) metadata.platforms = platforms;
  if (author) metadata.author = author;
  // Proactive (companion) metadata — serialised only when present so non-proactive skills stay clean.
  if (proactive) metadata.proactive = true;
  if (kind) metadata.kind = kind;
  if (requiresPlatform) metadata.requiresPlatform = requiresPlatform;
  if (deterministic !== undefined) metadata.deterministic = deterministic;
  if (trigger && trigger.profileField) metadata.trigger = { profileField: trigger.profileField };
  else if (trigger) metadata.trigger = {};
  if (derived) metadata.derived = true;
  if (sourceExpectation) metadata.sourceExpectation = sourceExpectation;
  front.metadata = metadata;
  return `---\n${YAML.stringify(front).trim()}\n---\n\n${body.trim()}\n`;
}

/** A single reason a SKILL.md file is not in the required AgentSkills.io format. */
export interface SkillValidationIssue {
  field: 'frontmatter' | 'name' | 'description' | 'body';
  message: string;
}

/**
 * Validate that `text` is a compliant AgentSkills.io SKILL.md: YAML frontmatter delimited by
 * `--- … ---` that carries a non-empty, well-formed `name` and a non-empty `description`, followed
 * by a non-empty Markdown instructions body. Returns every problem found (empty array ⇒ compliant),
 * so callers can surface one clear, actionable error. Unlike `parseSkill` (which is deliberately
 * lenient and fills in fallbacks), this is the strict gate used on skill creation and install.
 */
export function validateSkillText(text: string): SkillValidationIssue[] {
  const issues: SkillValidationIssue[] = [];
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text ?? '');
  if (!m) {
    issues.push({ field: 'frontmatter', message: 'missing YAML frontmatter — a skill must begin with a "---" line, the name/description fields, and a closing "---" line' });
    return issues;
  }
  let raw: Record<string, unknown> = {};
  try {
    raw = (YAML.parse(m[1]!) as Record<string, unknown>) ?? {};
  } catch (err) {
    issues.push({ field: 'frontmatter', message: `invalid YAML frontmatter: ${err instanceof Error ? err.message : String(err)}` });
    return issues;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    issues.push({ field: 'frontmatter', message: 'frontmatter must be a YAML mapping of fields (name, description, …)' });
    return issues;
  }
  const name = raw.name;
  if (name === undefined || name === null || String(name).trim() === '') {
    issues.push({ field: 'name', message: 'frontmatter must include a non-empty "name"' });
  } else if (!SKILL_NAME_RE.test(String(name).trim())) {
    issues.push({ field: 'name', message: `"name" must be lowercase letters, digits and hyphens only (max 64 chars), e.g. "pdf-report" — got "${String(name).trim()}"` });
  }
  const description = raw.description;
  if (description === undefined || description === null || String(description).trim() === '') {
    issues.push({ field: 'description', message: 'frontmatter must include a non-empty "description" (one line saying what the skill does and when to use it)' });
  }
  if (!(m[2] ?? '').trim()) {
    issues.push({ field: 'body', message: 'the Markdown instructions body (everything after the closing "---") must not be empty' });
  }
  return issues;
}

/** True when `text` is a compliant AgentSkills.io SKILL.md. */
export function isSkillCompliant(text: string): boolean {
  return validateSkillText(text).length === 0;
}

/** Human-readable, multi-line rendering of validation issues for error messages. */
export function formatSkillIssues(issues: SkillValidationIssue[]): string {
  return issues.map((i) => `  • [${i.field}] ${i.message}`).join('\n');
}

/** Turn arbitrary text into a valid skill name. */
export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'skill';
}

function firstLine(body: string): string {
  return body.split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim().slice(0, 200) ?? '';
}
