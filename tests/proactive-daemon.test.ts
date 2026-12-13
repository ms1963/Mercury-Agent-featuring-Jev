/**
 * Proactive companion daemon (v5.0.0) — profile-driven plan building, per-skill + master gating,
 * graceful adapter skipping, the maxPerRun cap, and the core invariant: when Proactive is OFF the
 * daemon takes NO actions, while session learning is independent of the toggle.
 *
 * Uses an in-memory ProactiveService (real code) and a stub `run` callback; no network/LLM.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigSchema, DEFAULT_DAEMON_CRON, Db, EventBus, ProactiveDaemon, ProactiveService, ProfileLearner, UserProfileStore, buildPlans, daemonCron } from '@mercury/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cfg = (p: Record<string, unknown> = {}) => ConfigSchema.parse({ proactive: p.proactive ?? {}, profile: p.profile ?? {} });
const view = (o: Partial<ReturnType<UserProfileStore['forSkills']>> = {}) => ({
  expectations: [], favouriteTeams: [], interests: [], movieGenres: [], watchedProducts: [], ...o,
});

describe('buildPlans (profile-driven, per-skill gating)', () => {
  it('produces one team-news plan per favourite team', () => {
    const { plans } = buildPlans(view({ favouriteTeams: ['FC Bayern', 'BVB'] }), cfg({ proactive: { enabled: true } }));
    const team = plans.filter((p) => p.skill === 'teamNews');
    expect(team).toHaveLength(2);
    expect(team[0].title).toContain('FC Bayern');
  });

  it('skips a data-driven skill with no data, recording a reason', () => {
    const { plans, skipped } = buildPlans(view(), cfg({ proactive: { enabled: true } }));
    expect(plans.find((p) => p.skill === 'teamNews')).toBeUndefined();
    expect(skipped.find((s) => s.skill === 'teamNews')?.reason).toMatch(/no favourite teams/);
  });

  it('respects a per-skill toggle being OFF', () => {
    const c = cfg({ proactive: { enabled: true, skills: { movies: false } } });
    const { plans } = buildPlans(view({ movieGenres: ['fantasy'] }), c);
    expect(plans.find((p) => p.skill === 'movies')).toBeUndefined();
  });

  it('tags adapter-dependent skills with requiresPlatform', () => {
    const { plans } = buildPlans(view(), cfg({ proactive: { enabled: true } }));
    expect(plans.find((p) => p.skill === 'mail')?.requiresPlatform).toBe('email');
    expect(plans.find((p) => p.skill === 'calendar')?.requiresPlatform).toBe('calendar');
  });

  it('produces one stocks plan per watched ticker (v5.3.0)', () => {
    const { plans } = buildPlans(view({ stocks: ['AAPL', 'MSFT'] }), cfg({ proactive: { enabled: true } }));
    const stocks = plans.filter((p) => p.skill === 'stocks');
    expect(stocks).toHaveLength(2);
    expect(stocks[0].title).toContain('AAPL');
    expect(stocks[0].kind).toBe('stocks.update');
  });

  it('produces one travel plan per upcoming trip, with dates when present (v5.3.0)', () => {
    const { plans } = buildPlans(
      view({ trips: [{ destination: 'Lisbon', start: '2026-12-20', end: '2026-12-27' }] }),
      cfg({ proactive: { enabled: true } }),
    );
    const travel = plans.filter((p) => p.skill === 'travel');
    expect(travel).toHaveLength(1);
    expect(travel[0].title).toContain('Lisbon');
    expect(travel[0].task).toContain('2026-12-20 to 2026-12-27');
  });

  it('skips stocks/travel with no profile data, recording a reason (v5.3.0)', () => {
    const { skipped } = buildPlans(view(), cfg({ proactive: { enabled: true } }));
    expect(skipped.find((s) => s.skill === 'stocks')?.reason).toMatch(/no stocks/);
    expect(skipped.find((s) => s.skill === 'travel')?.reason).toMatch(/no upcoming trips/);
  });
});

describe('daemonCron (v5.3.0 continuous interval schedule)', () => {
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
    { run: async (task) => { ranTasks.push(task); return { output: `result for: ${task.slice(0, 20)}` }; }, availablePlatforms: () => platforms, bus },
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
