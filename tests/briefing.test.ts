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
  readableTitle,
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
    expect(b.body).not.toMatch(/Pending items/); // both are listed as priorities already
    expect(b.body).not.toMatch(/p=0/);
  });

  it('reports no meetings when the calendar is empty but items exist', () => {
    const b = buildMorningBriefing({ now: NOW, companionEvents: [ev()], meetings: [] });
    expect(b.body).toMatch(/No meetings on your calendar today\./);
  });
});

describe('morning briefing content', () => {
  const NOTE = 'A follow-up asking for source context would likely improve search targeting for this kind of query.';
  const FAILED = "I couldn't verify any genuinely new, relevant items. Web search failed, and the news pages I could open did not establish a reportable development.";
  const news = (id: string, about: string, body: string, priority = 0.5) => ev({ id, kind: 'news.interest', title: `Interest news: ${about}`, body, priority });

  it('shows the headline, the subject and the source instead of the sentence Mercury wrote about the user', () => {
    const b = buildMorningBriefing({ now: NOW, meetings: [], companionEvents: [
      news('n', 'The user is interested in current agentic AI developments and explicitly requested an extended report.', '- **Attackers delegate work to teams of AI agents** (June 14)\n  Text.\n  Source: https://example.com/agents.\n- **A scanner for agent skills arrives** (June 14)\n  https://example.org/scan'),
    ] });
    expect(b.body).toContain('1. **Attackers delegate work to teams of AI agents**');
    expect(b.body).toContain('Current agentic AI developments. Also: A scanner for agent skills arrives. [Source](https://example.com/agents)');
    expect(b.body).not.toMatch(/The user is interested|Interest news/);
  });

  it('names look-ups without a result at the end and never ranks them', () => {
    const b = buildMorningBriefing({ now: NOW, meetings: [], companionEvents: [
      news('f1', NOTE, FAILED, 0.8),
      news('f2', 'interested in rust', FAILED, 0.8),
      news('ok', 'agentic AI', '**A real headline of the day**\nhttps://example.com/x', 0.5),
    ] });
    expect(b.body).toContain('1. **A real headline of the day**');
    expect(b.body).toContain('Nothing could be confirmed for: Rust, 1 more. The web search did not work.');
    expect(b.body).not.toContain('source context');
    expect(b.body).not.toContain('2. **');
  });

  it('does not list an earlier briefing as a pending item', () => {
    const b = buildMorningBriefing({ now: NOW, meetings: [], companionEvents: [ev({ kind: 'briefing.morning', title: 'Morning briefing' })] });
    expect(b.empty).toBe(true);
  });

  it('gives a card a readable title', () => {
    expect(readableTitle(news('a', 'The user is interested in agentic AI.', 'x'))).toBe('Agentic AI');
    expect(readableTitle(news('b', NOTE, '**A real headline of the day**'))).toBe('A real headline of the day');
    expect(readableTitle(news('c', NOTE, FAILED))).toBe('News');
    expect(readableTitle(ev({ kind: 'team.news', title: 'Team news: FC Bayern' }))).toBe('Team news: FC Bayern');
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
