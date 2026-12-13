/**
 * Morning briefing (v5.1.0) — the pure aggregation `buildMorningBriefing` (empty-state and
 * with-calendar-events cases) and the daemon's on-demand `generateBriefing`, which composes
 * companion items + today's meetings from a wired calendar provider. No network/LLM.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConfigSchema,
  Db,
  EventBus,
  FileCalendarProvider,
  ProactiveDaemon,
  ProactiveService,
  UserProfileStore,
  buildMeetingPrep,
  buildMorningBriefing,
  type CalendarEvent,
  type ProactiveEvent,
} from '@mercury/core';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NOW = new Date('2026-06-15T07:30:00.000Z');

const ev = (over: Partial<ProactiveEvent> = {}): ProactiveEvent => ({
  id: over.id ?? 'e1',
  source: over.source ?? 'companion',
  kind: over.kind ?? 'news.item',
  title: over.title ?? 'Something happened',
  body: over.body ?? 'body',
  priority: over.priority ?? 0.5,
  decision: over.decision ?? 'defer',
  status: over.status ?? 'pending',
  createdAt: over.createdAt ?? '2026-06-15T06:00:00.000Z',
  ...over,
});

const calEvent = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: over.id ?? 'm1',
  title: over.title ?? 'Standup',
  start: over.start ?? '2026-06-15T09:00:00.000Z',
  end: over.end ?? '2026-06-15T09:30:00.000Z',
  attendees: over.attendees,
  location: over.location,
  notes: over.notes,
  context: over.context,
});

describe('buildMorningBriefing (pure aggregation)', () => {
  it('produces an empty-state briefing when there is nothing to report', () => {
    const b = buildMorningBriefing({ now: NOW, companionEvents: [], meetings: [] });
    expect(b.empty).toBe(true);
    expect(b.title).toBe('Morning briefing');
    expect(b.body).toMatch(/all caught up/i);
  });

  it('surfaces profile expectations even in the empty state', () => {
    const b = buildMorningBriefing({
      now: NOW,
      companionEvents: [],
      meetings: [],
      profile: { expectations: ['Watch the AI space'], favouriteTeams: [], interests: [], movieGenres: [], watchedProducts: [] },
    });
    expect(b.empty).toBe(true);
    expect(b.body).toContain('Watch the AI space');
  });

  it('ranks top priorities and lists today meetings with prep', () => {
    const events = [
      ev({ id: 'low', title: 'Low item', priority: 0.2 }),
      ev({ id: 'high', title: 'High item', priority: 0.9 }),
    ];
    const meetings = [buildMeetingPrep(calEvent({ attendees: ['Alice', 'Bob'] }))];
    const b = buildMorningBriefing({ now: NOW, companionEvents: events, meetings });
    expect(b.empty).toBe(false);
    expect(b.title).toMatch(/^Morning briefing - /);
    // highest priority is listed first
    const hiIdx = b.body.indexOf('High item');
    const loIdx = b.body.indexOf('Low item');
    expect(hiIdx).toBeGreaterThan(-1);
    expect(hiIdx).toBeLessThan(loIdx);
    expect(b.body).toMatch(/Today's meetings \(1\)/);
    expect(b.body).toContain('Standup');
    expect(b.body).toMatch(/prep:/);
    expect(b.body).toMatch(/Pending items \(2\)/);
  });

  it('reports no meetings when the calendar is empty but items exist', () => {
    const b = buildMorningBriefing({ now: NOW, companionEvents: [ev()], meetings: [] });
    expect(b.body).toMatch(/No meetings on your calendar today\./);
  });
});

describe('ProactiveDaemon.generateBriefing (with calendar provider)', () => {
  let db: Db; let dir: string; let bus: EventBus; let pro: ProactiveService; let profiles: UserProfileStore;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mercury-briefing-'));
    db = new Db(':memory:');
    bus = new EventBus();
    pro = new ProactiveService(ConfigSchema.parse({ proactive: { enabled: true } }), db, bus);
    profiles = new UserProfileStore(join(dir, 'user-profile.json'));
  });
  afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

  it('composes meetings from the wired calendar file into the briefing', async () => {
    const calFile = join(dir, 'calendar.json');
    writeFileSync(calFile, JSON.stringify({
      events: [
        { id: 'today', title: 'Design review', start: '2026-06-15T10:00:00.000Z', end: '2026-06-15T11:00:00.000Z', attendees: ['Carol'] },
        { id: 'other-day', title: 'Next week sync', start: '2026-06-22T10:00:00.000Z' },
      ],
    }));
    const daemon = new ProactiveDaemon(
      ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: true } } }),
      profiles, pro,
      { run: async () => ({ output: '' }), skills: () => [], availablePlatforms: () => [], calendar: new FileCalendarProvider(calFile), bus },
    );
    const b = await daemon.generateBriefing(NOW);
    expect(b.body).toContain('Design review');
    expect(b.body).not.toContain('Next week sync'); // not today
  });

  it('degrades gracefully to an empty briefing with no calendar and no items', async () => {
    const daemon = new ProactiveDaemon(
      ConfigSchema.parse({ proactive: { enabled: true, daemon: { enabled: true } } }),
      profiles, pro,
      { run: async () => ({ output: '' }), skills: () => [], availablePlatforms: () => [], bus },
    );
    const b = await daemon.generateBriefing(NOW);
    expect(b.body).toMatch(/Good morning/);
  });
});
