/**
 * DRY proactive delivery (v5.19.0).
 *
 * The companion daemon runs every few minutes and fans out one plan per profile value. Before
 * v5.19.0 it had no memory of what it had already delivered, so the same interest produced the
 * same "Interest news" message day after day. These tests cover the pure dedup helpers and the
 * daemon behaviour: a subject is not re-run inside its rerun gap, already-delivered items are listed
 * to the subagent as "do not repeat", items whose sources were delivered before are stripped, a
 * message with nothing new is not delivered (counted as a repeat), manual runs ignore the gap but
 * never the content dedup, and `proactive.dedup.enabled: false` restores the old behaviour.
 *
 * Real ProactiveService over an in-memory Db, real SkillRegistry over the bundled skills, stub
 * subagent `run`, injected clock; no network/LLM.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConfigSchema, Db, EventBus, ProactiveDaemon, ProactiveService, SkillRegistry, UserProfileStore,
  NO_NEW_ITEMS, compareWithHistory, dedupNote, dropSeenItems, extractUrls, fingerprint, isNoNewItems,
  loadProactiveSkills, normUrl, subjectKey,
  type ProactiveSkillDef,
} from '@mercury/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED_SKILLS = join(ROOT, 'skills');

/** The learned interest from the user's report. */
const ENV_INTEREST = 'Interested in environment-variable-based configuration, implying they run tooling locally or in a deployment setup';

const DAY1 = [
  '**Twelve-factor config gets a refresh for 2027** (2026-12-20)',
  'The twelve-factor manifesto was updated with guidance on layered environment configuration.',
  '**Why it matters:** teams mixing env vars and config files get one documented precedence order.',
  'Source(s): https://example.com/12factor-refresh',
  '',
  '**dotenv 17 ships encrypted .env files** (2026-12-19)',
  'The popular loader can now decrypt .env.vault files at startup with a key from the environment.',
  'Source(s): https://www.news.example.org/dotenv-17?utm_source=feed',
  '',
  'Sources:',
  '- https://example.com/12factor-refresh',
  '- https://news.example.org/dotenv-17',
].join('\n');

const DAY3_MIXED = [
  '**dotenv 17 ships encrypted .env files** (2026-12-19)',
  'Recap: encrypted vault files, key read from the environment.',
  'Source(s): https://news.example.org/dotenv-17',
  '',
  '**Kubernetes 1.36 adds env-file secrets** (2026-12-22)',
  'A new field mounts a whole .env file from a Secret into a container environment.',
  'Source(s): https://k8s.example.io/blog/env-files',
  '',
  'Sources:',
  '- https://news.example.org/dotenv-17',
  '- https://k8s.example.io/blog/env-files',
].join('\n');

describe('dedup helpers', () => {
  it('normalises URLs (host case, www, tracking params, fragment, trailing slash)', () => {
    expect(normUrl('https://www.Example.com/a/b/?utm_source=x&id=2#frag')).toBe('example.com/a/b?id=2');
    expect(normUrl('http://example.com/a/b')).toBe(normUrl('https://example.com/a/b/'));
  });

  it('extracts distinct URLs and strips trailing punctuation', () => {
    expect(extractUrls('see https://x.com/a. and (https://x.com/a) or https://y.org/b,')).toEqual(['x.com/a', 'y.org/b']);
  });

  it('builds a stable subject key per skill + subject', () => {
    expect(subjectKey('interest-news', 'Agentic AI!')).toBe(subjectKey('interest-news', '  agentic   ai '));
    expect(subjectKey('interest-news', 'x')).not.toBe(subjectKey('team-news', 'x'));
  });

  it('fingerprints headlines and sources, ignoring labels and the Sources list', () => {
    const fp = fingerprint('interest-news::env', DAY1);
    expect(fp.urls).toEqual(['example.com/12factor-refresh', 'news.example.org/dotenv-17']);
    expect(fp.display).toEqual(['Twelve-factor config gets a refresh for 2027', 'dotenv 17 ships encrypted .env files']);
    expect(fp.headlines.some((h) => h.includes('why it matters'))).toBe(false);
    expect(fp.hash).toBe(fingerprint('other', `${DAY1}\n`).hash); // whitespace-insensitive
  });

  it('detects repeats: same text, all sources seen, all headlines seen, near-identical wording', () => {
    const hist = [fingerprint('s', DAY1)];
    expect(compareWithHistory(fingerprint('s', DAY1), hist)).toEqual({ repeat: true, reason: 'same-content' });
    const reworded = '**Encrypted dotenv files arrive**\nNew words entirely.\nhttps://news.example.org/dotenv-17';
    expect(compareWithHistory(fingerprint('s', reworded), hist)).toEqual({ repeat: true, reason: 'no-new-items' });
    expect(compareWithHistory(fingerprint('s', DAY3_MIXED), hist)).toEqual({ repeat: false });
    const noLinks = '**Twelve-factor config gets a refresh for 2027**\nSame story, other words, no link.';
    expect(compareWithHistory(fingerprint('s', noLinks), hist).repeat).toBe(true);
    const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu';
    const prose = [fingerprint('s', `Market update: ${words} closing strong`)];
    expect(compareWithHistory(fingerprint('s', `Market update: ${words} closing weak`), prose).repeat).toBe(true);
    expect(compareWithHistory(fingerprint('s', 'Completely different text about other things entirely'), prose).repeat).toBe(false);
  });

  it('drops items whose sources were already delivered, including their Sources entries', () => {
    const r = dropSeenItems(DAY3_MIXED, [fingerprint('s', DAY1)]);
    expect(r).toMatchObject({ kept: 1, dropped: 1 });
    expect(r.body).toContain('Kubernetes 1.36 adds env-file secrets');
    expect(r.body).toContain('https://k8s.example.io/blog/env-files');
    expect(r.body).not.toContain('dotenv-17');
    expect(r.body).toMatch(/Sources:/);
    // Nothing recognisable / no history → unchanged.
    expect(dropSeenItems('plain text', [fingerprint('s', DAY1)])).toEqual({ body: 'plain text', kept: 0, dropped: 0 });
    expect(dropSeenItems(DAY1, [])).toEqual({ body: DAY1, kept: 0, dropped: 0 });
  });

  it('recognises the NO_NEW_ITEMS sentinel', () => {
    expect(isNoNewItems(NO_NEW_ITEMS)).toBe(true);
    expect(isNoNewItems('`NO_NEW_ITEMS`.')).toBe(true);
    expect(isNoNewItems('Nothing new on this topic today. NO_NEW_ITEMS')).toBe(true);
    expect(isNoNewItems(`${'x'.repeat(500)} NO_NEW_ITEMS`)).toBe(false);
    expect(isNoNewItems(DAY1)).toBe(false);
  });

  it('builds the "do not repeat yourself" note from history', () => {
    const note = dedupNote([fingerprint('s', DAY1)], 30);
    expect(note).toContain('## Do not repeat yourself');
    expect(note).toContain('in the last 30 days');
    expect(note).toContain('- Twelve-factor config gets a refresh for 2027');
    expect(note).toContain('- https://news.example.org/dotenv-17');
    expect(note).toContain(`reply with exactly ${NO_NEW_ITEMS}`);
    const empty = dedupNote([], 30);
    expect(empty).not.toContain('already received');
    expect(empty).toContain(NO_NEW_ITEMS);
  });
});

describe('ProactiveDaemon DRY delivery', () => {
  let defs: ProactiveSkillDef[];
  let defsDb: Db; let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mercury-dedup-'));
    defsDb = new Db(':memory:');
    defs = loadProactiveSkills(new SkillRegistry(defsDb, { bundled: BUNDLED_SKILLS, extra: [], user: join(dir, 'skills') }));
  });
  afterAll(() => { defsDb.close(); rmSync(dir, { recursive: true, force: true }); });

  /** A fresh world: one profile with the given interests, an empty DB, a controllable clock and subagent. */
  function world(interests: string[], proactive: Record<string, unknown> = {}) {
    const db = new Db(':memory:');
    const config = ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: true }, skills: { 'morning-briefing': false }, ...proactive } });
    const pro = new ProactiveService(config, db, new EventBus());
    const profiles = new UserProfileStore(join(mkdtempSync(join(dir, 'p-')), 'user-profile.json'));
    profiles.save({ ...profiles.read(), preferences: { ...profiles.read().preferences, interests } });
    const w = {
      db, pro,
      clock: new Date(),
      outputs: new Map<string, string>(),
      output: DAY1,
      tasks: [] as string[],
      daemon: undefined as unknown as ProactiveDaemon,
      advance(hours: number) { w.clock = new Date(w.clock.getTime() + hours * 3_600_000); },
      delivered: () => pro.companionEvents(),
    };
    w.daemon = new ProactiveDaemon(config, profiles, pro, {
      run: async (task, meta) => { w.tasks.push(task); return { output: w.outputs.get(meta.title) ?? w.output }; },
      skills: () => defs,
      availablePlatforms: () => [],
      now: () => w.clock,
    });
    return w;
  }

  it('does not deliver the same interest news again the next day', async () => {
    const w = world([ENV_INTEREST]);
    const r1 = await w.daemon.runOnce();
    expect(r1.events).toHaveLength(1);
    expect(r1.repeats).toBe(0);
    expect(w.delivered()[0]!.title).toBe(`Interest news: ${ENV_INTEREST}`);

    w.advance(21); // next day, same subagent output
    const r2 = await w.daemon.runOnce();
    expect(r2.ran).toBe(1);
    expect(r2.events).toHaveLength(0);
    expect(r2.repeats).toBe(1);
    expect(r2.skipped.map((s) => s.reason).join(' ')).toMatch(/same message as an earlier delivery/);
    expect(w.delivered()).toHaveLength(1);

    // The subagent was told what was already delivered and how to say "nothing new".
    const task = w.tasks[1]!;
    expect(task).toContain('## Do not repeat yourself');
    expect(task).toContain('Twelve-factor config gets a refresh for 2027');
    expect(task).toContain('https://news.example.org/dotenv-17');
    expect(task).toContain(NO_NEW_ITEMS);
    w.db.close();
  });

  it('skips a subject inside its rerun gap on the schedule, but a manual run ignores the gap', async () => {
    const w = world([ENV_INTEREST]);
    await w.daemon.runOnce();
    w.advance(0.25); // the next 15-minute cycle
    const r = await w.daemon.runOnce();
    expect(w.tasks).toHaveLength(1); // no second subagent run
    expect(r.ran).toBe(0);
    expect(r.skipped.map((s) => s.reason).join(' ')).toMatch(/ran recently for ".*environment-variable-based configuration.*" \(next run in about 20h\)/);

    const forced = await w.daemon.runOnce({ force: true });
    expect(w.tasks).toHaveLength(2);
    expect(forced.events).toHaveLength(0); // content dedup still applies to manual runs
    expect(forced.repeats).toBe(1);
    w.db.close();
  });

  it('delivers only the new item when the output mixes old and new items', async () => {
    const w = world([ENV_INTEREST]);
    await w.daemon.runOnce();
    w.advance(24);
    w.output = DAY3_MIXED;
    const r = await w.daemon.runOnce();
    expect(r.events).toHaveLength(1);
    const latest = w.delivered().find((e) => e.id === r.events[0])!;
    expect(latest.body).toContain('Kubernetes 1.36 adds env-file secrets');
    expect(latest.body).not.toContain('dotenv-17');
    expect((latest.data as { dedup?: { urls: string[] } }).dedup?.urls).toEqual(['k8s.example.io/blog/env-files']);
    w.db.close();
  });

  it('does not deliver a NO_NEW_ITEMS reply, and still records the attempt', async () => {
    const w = world([ENV_INTEREST]);
    w.output = NO_NEW_ITEMS;
    const r1 = await w.daemon.runOnce();
    expect(r1.events).toHaveLength(0);
    expect(r1.repeats).toBe(1);
    expect(r1.skipped.map((s) => s.reason).join(' ')).toMatch(/nothing new since the last update/);
    w.advance(1);
    const r2 = await w.daemon.runOnce();
    expect(r2.skipped.map((s) => s.reason).join(' ')).toMatch(/ran recently/);
    expect(w.tasks).toHaveLength(1);
    w.db.close();
  });

  it('does not deliver the same article again under an overlapping interest', async () => {
    const w = world(['dotenv', 'environment variables']);
    w.outputs.set('Interest news: dotenv', DAY1);
    w.outputs.set('Interest news: environment variables', DAY1.replace('**dotenv 17 ships encrypted .env files**', '**Encrypted .env files land in dotenv**'));
    const r = await w.daemon.runOnce();
    expect(r.events).toHaveLength(1); // the second interest only had already-delivered sources
    expect(r.repeats).toBe(1);
    w.db.close();
  });

  it('rotates through subjects least-recently-run first under the maxPerRun cap', async () => {
    const w = world(['topic a', 'topic b', 'topic c'], { daemon: { enabled: true, maxPerRun: 2 }, dedup: { rerunHours: 0 } });
    for (const t of ['a', 'b', 'c']) w.outputs.set(`Interest news: topic ${t}`, `**Fresh headline about topic ${t}**\nhttps://example.com/${t}`);
    await w.daemon.runOnce();
    w.advance(1);
    await w.daemon.runOnce();
    const topic = (task: string) => /"(topic [abc])"/.exec(task)?.[1];
    expect(w.tasks.map(topic)).toEqual(['topic a', 'topic b', 'topic c', 'topic a']); // never-run "c" goes first next cycle
    w.db.close();
  });

  it('knows messages delivered before the upgrade (events without a stored fingerprint)', async () => {
    const w = world([ENV_INTEREST]);
    // A companion event written by 5.18.0: same kind + title, no data.dedup.
    await w.pro.ingest({ source: 'companion', kind: 'news.interest', title: `Interest news: ${ENV_INTEREST}`, body: DAY1 });
    const scheduled = await w.daemon.runOnce();
    expect(w.tasks).toHaveLength(0); // the old event starts the rerun gap
    expect(scheduled.skipped.map((s) => s.reason).join(' ')).toMatch(/ran recently/);
    const forced = await w.daemon.runOnce({ force: true });
    expect(w.tasks[0]).toContain('Twelve-factor config gets a refresh for 2027');
    expect(forced.events).toHaveLength(0);
    expect(forced.repeats).toBe(1);
    expect(w.delivered()).toHaveLength(1);
    w.db.close();
  });

  it('honours a skill-level metadata.rerunHours (urgent mail checks every cycle)', () => {
    expect(defs.find((d) => d.id === 'urgent-mail')?.rerunHours).toBe(0);
    expect(defs.find((d) => d.id === 'interest-news')?.rerunHours).toBeUndefined();
  });

  it('keeps the old behaviour when proactive.dedup.enabled is false', async () => {
    const w = world([ENV_INTEREST], { dedup: { enabled: false } });
    await w.daemon.runOnce();
    w.advance(0.25);
    const r = await w.daemon.runOnce();
    expect(r.events).toHaveLength(1);
    expect(r.repeats).toBe(0);
    expect(w.delivered()).toHaveLength(2);
    expect(w.tasks.every((t) => !t.includes('## Do not repeat yourself'))).toBe(true);
    w.db.close();
  });
});

describe('digest collapses identical updates', () => {
  it('lists the same title + headline once with a count', async () => {
    const delivered: string[] = [];
    const svc = new ProactiveService(ConfigSchema.parse({ proactive: { enabled: true, interruptThreshold: 0.95 } }), new Db(':memory:'), new EventBus(), {
      deliver: async (t) => void delivered.push(t),
    });
    for (let i = 0; i < 3; i++) await svc.ingest({ source: 'companion', kind: 'news.interest', title: 'Interest news: env config', body: DAY1, priority: 0.3 });
    await svc.ingest({ source: 'companion', kind: 'news.interest', title: 'Interest news: other', body: '**Another headline entirely**', priority: 0.3 });
    const d = await svc.flushDigest();
    expect(d.count).toBe(4);
    expect(d.summary).toContain('companion (4)');
    expect(d.summary).toContain('Interest news: env config — Twelve-factor config gets a refresh for 2027 (x3)');
    expect(d.summary.match(/Interest news: env config/g)).toHaveLength(1);
    expect(d.summary).toContain('Interest news: other — Another headline entirely [');
    expect(delivered).toHaveLength(1);
  });
});
