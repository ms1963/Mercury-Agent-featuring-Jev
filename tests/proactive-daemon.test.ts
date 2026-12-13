/**
 * Proactive companion daemon (v5.0.0) — profile-driven plan building, per-skill + master gating,
 * graceful adapter skipping, the maxPerRun cap, and the core invariant: when Proactive is OFF the
 * daemon takes NO actions, while session learning is independent of the toggle.
 *
 * Uses an in-memory ProactiveService (real code) and a stub `run` callback; no network/LLM.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigSchema, Db, EventBus, ProactiveDaemon, ProactiveService, ProfileLearner, UserProfileStore, buildPlans } from '@mercury/core';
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
