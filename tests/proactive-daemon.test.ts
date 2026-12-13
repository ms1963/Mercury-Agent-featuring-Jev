/**
 * Proactive companion daemon — now text-driven (v5.3.1). Proactive skills are ordinary
 * AgentSkills.io SKILL.md entries (metadata.proactive=true) loaded from the SAME SkillRegistry as
 * the Skills panel. This covers: profile-driven plan building from parsed defs, {{value}}/{{trip}}
 * substitution, deterministic kinds, per-skill + master gating, graceful adapter skipping, the
 * maxPerRun cap, the companion deriving new skills from preferences, and the legacy-toggle
 * migration. The core invariant holds: when Proactive is OFF the daemon takes NO actions, while
 * session learning is independent of the toggle.
 *
 * Uses an in-memory ProactiveService (real code), a real SkillRegistry over the bundled skills dir,
 * and a stub `run` callback; no network/LLM.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConfigSchema, DEFAULT_DAEMON_CRON, Db, EventBus, ProactiveDaemon, ProactiveService, ProfileLearner,
  UserProfileStore, SkillRegistry, buildPlans, daemonCron, loadProactiveSkills, deriveProactiveSkills,
  parseSkill, serializeSkill, migrateConfig, LEGACY_PROACTIVE_SKILL_KEYS,
  type ProactiveSkillDef,
} from '@mercury/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED_SKILLS = join(ROOT, 'skills');

const cfg = (p: Record<string, unknown> = {}) => ConfigSchema.parse({ proactive: p.proactive ?? {}, profile: p.profile ?? {} });
const view = (o: Partial<ReturnType<UserProfileStore['forSkills']>> = {}) => ({
  expectations: [], favouriteTeams: [], interests: [], movieGenres: [], watchedProducts: [], ...o,
});

// Build the bundled proactive skill defs from the real SKILL.md files once (also proves they parse).
let defsDb: Db; let defsDir: string; let defsRegistry: SkillRegistry; let defs: ProactiveSkillDef[];
beforeAll(() => {
  defsDb = new Db(':memory:');
  defsDir = mkdtempSync(join(tmpdir(), 'mercury-defs-'));
  defsRegistry = new SkillRegistry(defsDb, { bundled: BUNDLED_SKILLS, extra: [], user: join(defsDir, 'skills') });
  defs = loadProactiveSkills(defsRegistry);
});
afterAll(() => { defsDb.close(); rmSync(defsDir, { recursive: true, force: true }); });

describe('loadProactiveSkills (unified registry)', () => {
  it('loads the 9 bundled proactive skills with typed metadata', () => {
    const names = defs.map((d) => d.id).sort();
    expect(names).toEqual([
      'calendar-day-ahead', 'interest-news', 'morning-briefing', 'movie-recommendations',
      'product-offers', 'stocks-watch', 'team-news', 'travel-prep', 'urgent-mail',
    ]);
    const team = defs.find((d) => d.id === 'team-news')!;
    expect(team.trigger?.profileField).toBe('favouriteTeams');
    expect(team.kind).toBe('team.news');
    expect(team.taskBody).toContain('{{value}}');
    const cal = defs.find((d) => d.id === 'calendar-day-ahead')!;
    expect(cal.deterministic).toBe(true);
    expect(cal.requiresPlatform).toBe('calendar');
  });
  it('ignores non-proactive skills', () => {
    // web-research / code-review are bundled but NOT proactive → excluded.
    expect(defs.find((d) => d.id === 'web-research')).toBeUndefined();
  });
});

describe('skill parser round-trips proactive metadata', () => {
  it('serialises and re-parses proactive fields losslessly', () => {
    const text = serializeSkill(
      { name: 'x-watch', description: 'd', proactive: true, kind: 'x.watch', deterministic: true, requiresPlatform: 'email', trigger: { profileField: 'interests' } },
      'body {{value}}',
    );
    const { meta } = parseSkill(text, 'x-watch');
    expect(meta.proactive).toBe(true);
    expect(meta.kind).toBe('x.watch');
    expect(meta.deterministic).toBe(true);
    expect(meta.requiresPlatform).toBe('email');
    expect(meta.trigger?.profileField).toBe('interests');
  });
});

describe('buildPlans (text-driven, per-skill gating)', () => {
  it('produces one team-news plan per favourite team, substituting {{value}}', () => {
    const { plans } = buildPlans(view({ favouriteTeams: ['FC Bayern', 'BVB'] }), cfg({ proactive: { enabled: true } }), defs);
    const team = plans.filter((p) => p.skill === 'team-news');
    expect(team).toHaveLength(2);
    expect(team[0].title).toContain('FC Bayern');
    expect(team[0].task).toContain('FC Bayern');
    expect(team[0].task).not.toContain('{{value}}');
  });

  it('skips a data-driven skill with no data, recording a reason', () => {
    const { plans, skipped } = buildPlans(view(), cfg({ proactive: { enabled: true } }), defs);
    expect(plans.find((p) => p.skill === 'team-news')).toBeUndefined();
    expect(skipped.find((s) => s.skill === 'team-news')?.reason).toMatch(/no favouriteTeams/);
  });

  it('respects a per-skill toggle being OFF (by slug)', () => {
    const c = cfg({ proactive: { enabled: true, skills: { 'movie-recommendations': false } } });
    const { plans } = buildPlans(view({ movieGenres: ['fantasy'] }), c, defs);
    expect(plans.find((p) => p.skill === 'movie-recommendations')).toBeUndefined();
  });

  it('tags adapter-dependent skills with requiresPlatform', () => {
    const { plans } = buildPlans(view(), cfg({ proactive: { enabled: true } }), defs);
    expect(plans.find((p) => p.skill === 'urgent-mail')?.requiresPlatform).toBe('email');
    expect(plans.find((p) => p.skill === 'calendar-day-ahead')?.requiresPlatform).toBe('calendar');
  });

  it('carries deterministic kinds through for the daemon to fulfil itself', () => {
    const { plans } = buildPlans(view(), cfg({ proactive: { enabled: true } }), defs);
    const cal = plans.find((p) => p.kind === 'calendar.dayahead');
    expect(cal?.deterministic).toBe(true);
    expect(cal?.task).toBe(''); // deterministic skills carry no subagent task
    const briefing = plans.find((p) => p.kind === 'briefing.morning');
    expect(briefing?.deterministic).toBe(true);
  });

  it('produces one stocks plan per watched ticker', () => {
    const { plans } = buildPlans(view({ stocks: ['AAPL', 'MSFT'] }), cfg({ proactive: { enabled: true } }), defs);
    const stocks = plans.filter((p) => p.skill === 'stocks-watch');
    expect(stocks).toHaveLength(2);
    expect(stocks[0].title).toContain('AAPL');
    expect(stocks[0].kind).toBe('stocks.update');
  });

  it('produces one travel plan per upcoming trip, substituting {{destination}}/{{dates}}', () => {
    const { plans } = buildPlans(
      view({ trips: [{ destination: 'Lisbon', start: '2026-12-20', end: '2026-12-27' }] }),
      cfg({ proactive: { enabled: true } }), defs,
    );
    const travel = plans.filter((p) => p.skill === 'travel-prep');
    expect(travel).toHaveLength(1);
    expect(travel[0].title).toContain('Lisbon');
    expect(travel[0].task).toContain('Lisbon');
    expect(travel[0].task).toContain('2026-12-20 to 2026-12-27');
    expect(travel[0].task).not.toContain('{{destination}}');
  });

  it('skips stocks/travel with no profile data, recording a reason', () => {
    const { skipped } = buildPlans(view(), cfg({ proactive: { enabled: true } }), defs);
    expect(skipped.find((s) => s.skill === 'stocks-watch')?.reason).toMatch(/no stocks/);
    expect(skipped.find((s) => s.skill === 'travel-prep')?.reason).toMatch(/no upcoming trips/);
  });
});

describe('config migration (legacy proactive toggles → slugs)', () => {
  it('maps legacy camelCase skill keys to the new slug names, preserving values', () => {
    const migrated = migrateConfig({ proactive: { skills: { teamNews: false, movies: true, stocks: false } } });
    const skills = (migrated.proactive as { skills: Record<string, boolean> }).skills;
    expect(skills['team-news']).toBe(false);
    expect(skills['movie-recommendations']).toBe(true);
    expect(skills['stocks-watch']).toBe(false);
    expect(skills.teamNews).toBeUndefined();
  });
  it('lets an explicit new-slug key win over a migrated legacy value', () => {
    const migrated = migrateConfig({ proactive: { skills: { teamNews: false, 'team-news': true } } });
    const skills = (migrated.proactive as { skills: Record<string, boolean> }).skills;
    expect(skills['team-news']).toBe(true);
  });
  it('exposes the full legacy key map', () => {
    expect(LEGACY_PROACTIVE_SKILL_KEYS.morningBriefing).toBe('morning-briefing');
    expect(LEGACY_PROACTIVE_SKILL_KEYS.travel).toBe('travel-prep');
  });
});

describe('deriveProactiveSkills (companion learns new skills)', () => {
  let db: Db; let dir: string; let registry: SkillRegistry;
  beforeAll(() => {
    db = new Db(':memory:');
    dir = mkdtempSync(join(tmpdir(), 'mercury-derive-'));
    registry = new SkillRegistry(db, { bundled: BUNDLED_SKILLS, extra: [], user: join(dir, 'skills') });
  });
  afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  it('creates a derived skill from a free-form expectation', () => {
    const r = deriveProactiveSkills({
      view: view(), expectations: ['Tell me about quantum computing news'],
      registry, existingDefs: loadProactiveSkills(registry), config: cfg(),
    });
    expect(r.created).toContain('derived-quantum-computing-news');
    const created = registry.get('derived-quantum-computing-news');
    expect(created?.meta.proactive).toBe(true);
    expect(created?.meta.derived).toBe(true);
    expect(created?.meta.author).toBe('companion');
  });

  it('never overwrites an existing skill (idempotent across runs)', () => {
    const second = deriveProactiveSkills({
      view: view(), expectations: ['Tell me about quantum computing news'],
      registry, existingDefs: loadProactiveSkills(registry), config: cfg(),
    });
    expect(second.created).not.toContain('derived-quantum-computing-news');
    expect(second.skipped.find((s) => /quantum/.test(s.intent))?.reason).toMatch(/already exists/);
  });

  it('dedups duplicate intents within a run and respects the cap', () => {
    const r = deriveProactiveSkills({
      view: view(), expectations: ['Follow Mars exploration', 'Keep me posted on Mars exploration', 'Tell me about deep sea research'],
      registry, existingDefs: loadProactiveSkills(registry), config: cfg(), max: 1,
    });
    expect(r.created).toHaveLength(1);
    expect(r.skipped.some((s) => /duplicate intent|derive cap reached/.test(s.reason))).toBe(true);
  });

  it('does not re-derive a profile field already covered by a bundled skill', () => {
    const r = deriveProactiveSkills({
      view: view({ favouriteTeams: ['FC Bayern'] }), expectations: [],
      registry, existingDefs: loadProactiveSkills(registry), config: cfg(),
    });
    // favouriteTeams is covered by the bundled team-news skill → no derived-favouriteteams skill.
    expect(r.created.find((n) => /favourite/i.test(n))).toBeUndefined();
  });
});

describe('daemonCron (continuous interval schedule)', () => {
  it('derives "every N minutes" for sub-hour intervals', () => {
    expect(daemonCron({ intervalMinutes: 15 })).toBe('*/15 * * * *');
    expect(daemonCron({ intervalMinutes: 5 })).toBe('*/5 * * * *');
  });
  it('derives "every H hours" for whole-hour intervals', () => {
    expect(daemonCron({ intervalMinutes: 60 })).toBe('0 */1 * * *');
    expect(daemonCron({ intervalMinutes: 120 })).toBe('0 */2 * * *');
  });
  it('rounds odd intervals to whole hours', () => {
    expect(daemonCron({ intervalMinutes: 90 })).toBe('0 */2 * * *'); // 90min → ~1.5h → round to 2h
  });
  it('defaults to a 15-minute cadence when no interval is given', () => {
    expect(daemonCron({})).toBe('*/15 * * * *');
  });
  it('lets an explicit non-default cron override the interval', () => {
    expect(daemonCron({ cron: '0 9 * * *', intervalMinutes: 15 })).toBe('0 9 * * *');
  });
  it('treats the historical default cron as "derive from interval"', () => {
    expect(daemonCron({ cron: DEFAULT_DAEMON_CRON, intervalMinutes: 30 })).toBe('*/30 * * * *');
  });
});

describe('ProactiveDaemon.runOnce gating + robustness', () => {
  let db: Db; let dir: string; let bus: EventBus; let pro: ProactiveService; let profiles: UserProfileStore;
  const ranTasks: string[] = [];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mercury-daemon-'));
    db = new Db(':memory:');
    bus = new EventBus();
    pro = new ProactiveService(ConfigSchema.parse({ proactive: { enabled: true } }), db, bus);
    profiles = new UserProfileStore(join(dir, 'user-profile.json'));
    profiles.save({ ...profiles.read(), preferences: { ...profiles.read().preferences, favouriteTeams: ['FC Bayern'], interests: ['agentic AI'] } });
  });
  afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  const makeDaemon = (config: ReturnType<typeof ConfigSchema.parse>, platforms: string[] = []) => new ProactiveDaemon(
    config, profiles, pro,
    { run: async (task) => { ranTasks.push(task); return { output: `result for: ${task.slice(0, 20)}` }; }, skills: () => defs, availablePlatforms: () => platforms, bus },
  );

  it('does NOTHING when Proactive master is OFF', async () => {
    ranTasks.length = 0;
    const d = makeDaemon(ConfigSchema.parse({ proactive: { enabled: false, daemon: { enabled: true } } }));
    expect(d.enabled).toBe(false);
    const r = await d.runOnce();
    expect(r.ran).toBe(0);
    expect(ranTasks).toHaveLength(0);
  });

  it('does NOTHING when the daemon sub-toggle is OFF (even if master ON)', async () => {
    ranTasks.length = 0;
    const d = makeDaemon(ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: false } } }));
    expect(d.enabled).toBe(false);
    expect((await d.runOnce()).ran).toBe(0);
    expect(ranTasks).toHaveLength(0);
  });

  it('runs profile-driven skills when ON and ingests companion events', async () => {
    ranTasks.length = 0;
    const d = makeDaemon(ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: true } } }));
    const r = await d.runOnce();
    expect(r.ran).toBeGreaterThan(0);
    expect(ranTasks.length).toBe(r.ran);
    const events = pro.companionEvents();
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].source).toBe('companion');
  });

  it('skips adapter-dependent skills gracefully when the adapter is missing', async () => {
    const d = makeDaemon(ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: true } } }), []);
    const r = await d.runOnce();
    const reasons = r.skipped.map((s) => s.reason).join(' ');
    expect(reasons).toMatch(/adapter "email" not configured/);
    expect(reasons).toMatch(/adapter "calendar" not configured/);
  });

  it('honours the maxPerRun cap', async () => {
    ranTasks.length = 0;
    profiles.save({ ...profiles.read(), preferences: { ...profiles.read().preferences, favouriteTeams: ['A', 'B', 'C', 'D', 'E'] } });
    const d = makeDaemon(ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: true, maxPerRun: 2 } } }));
    const r = await d.runOnce();
    expect(r.ran).toBeLessThanOrEqual(2);
    expect(ranTasks.length).toBeLessThanOrEqual(2);
  });

  it('learning stays independent of the Proactive toggle', () => {
    // Daemon OFF, but the learner still records into the profile.
    const learner = new ProfileLearner(profiles);
    const before = profiles.read().learned.length;
    learner.recordObservations(['likes fantasy movies'], 'reflection:test');
    expect(profiles.read().learned.length).toBe(before + 1);
  });
});
