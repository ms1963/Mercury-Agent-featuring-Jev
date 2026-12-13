/**
 * Calendar adapter (v5.1.0) — the core file-backed provider + parse/prep helpers, the gateway
 * CalendarAdapter (listing + meeting-prep shaping, read-only send), and its registration in the
 * adapter registry. No network/LLM.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FileCalendarProvider,
  buildMeetingPrep,
  eventsOnDay,
  parseCalendarEvents,
} from '@mercury/core';
import { CalendarAdapter, adapterTypes } from '@mercury/gateway';
import { createLogger } from '@mercury/core';
import { MockTransport } from './mock-transport.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const deps = () => ({ transport: new MockTransport(), logger: createLogger('error') });

describe('parseCalendarEvents / buildMeetingPrep', () => {
  it('normalises a mixed array, skipping invalid entries and sorting by start', () => {
    const events = parseCalendarEvents([
      { title: 'Later', start: '2026-06-15T15:00:00.000Z' },
      { summary: 'Earlier', start: '2026-06-15T09:00:00.000Z' }, // `summary` alias
      { title: 'No start' }, // skipped: no start
      { start: '2026-06-15T10:00:00.000Z' }, // skipped: no title
      { title: 'Bad date', start: 'not-a-date' }, // skipped
    ]);
    expect(events.map((e) => e.title)).toEqual(['Earlier', 'Later']);
  });

  it('accepts a { events: [...] } wrapper', () => {
    const events = parseCalendarEvents({ events: [{ title: 'Wrapped', start: '2026-06-15T09:00:00.000Z' }] });
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Wrapped');
  });

  it('builds a deterministic prep checklist from the event fields', () => {
    const prep = buildMeetingPrep({
      id: 'm1', title: 'Launch sync', start: '2026-06-15T09:00:00.000Z', end: '2026-06-15T09:45:00.000Z',
      attendees: ['Ann', 'Ben'], location: 'Room 4', context: 'PRD-12', notes: 'bring metrics',
    });
    expect(prep.when).toMatch(/^\d{2}:\d{2}-\d{2}:\d{2}$/); // HH:MM-HH:MM (local time, format-checked)
    expect(prep.attendees).toEqual(['Ann', 'Ben']);
    expect(prep.prep[0]).toMatch(/Launch sync/);
    expect(prep.prep.join('\n')).toMatch(/2 attendee\(s\): Ann, Ben/);
    expect(prep.prep.join('\n')).toMatch(/Room 4/);
    expect(prep.prep.join('\n')).toMatch(/PRD-12/);
  });

  it('eventsOnDay filters to the given calendar day', () => {
    // Use midday starts so the calendar-day grouping is stable regardless of host timezone.
    const events = parseCalendarEvents([
      { title: 'Today', start: '2026-06-15T12:00:00.000Z' },
      { title: 'Tomorrow', start: '2026-06-16T12:00:00.000Z' },
    ]);
    const onDay = eventsOnDay(events, new Date('2026-06-15T12:00:00.000Z'));
    expect(onDay.map((e) => e.title)).toEqual(['Today']);
  });
});

describe('FileCalendarProvider', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mercury-cal-')); });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  it('returns [] for a missing or empty path (never throws)', () => {
    expect(new FileCalendarProvider('').listEvents()).toEqual([]);
    expect(new FileCalendarProvider(join(dir, 'nope.json')).listEvents()).toEqual([]);
  });

  it('returns [] for a malformed file (degrades, never throws)', () => {
    const f = join(dir, 'bad.json');
    writeFileSync(f, '{ not valid json');
    expect(new FileCalendarProvider(f).listEvents()).toEqual([]);
  });

  it('reads events and honours the from/to window', () => {
    const f = join(dir, 'cal.json');
    writeFileSync(f, JSON.stringify([
      { title: 'A', start: '2026-06-15T09:00:00.000Z' },
      { title: 'B', start: '2026-06-20T09:00:00.000Z' },
    ]));
    const p = new FileCalendarProvider(f);
    expect(p.listEvents().map((e) => e.title)).toEqual(['A', 'B']);
    const windowed = p.listEvents({ from: new Date('2026-06-14T00:00:00.000Z'), to: new Date('2026-06-16T00:00:00.000Z') });
    expect(windowed.map((e) => e.title)).toEqual(['A']);
  });
});

describe('CalendarAdapter (gateway)', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mercury-cal-ad-')); });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  it('is registered in the adapter registry', () => {
    expect(adapterTypes()).toContain('calendar');
  });

  it('lists events and shapes today meeting-prep from its file', async () => {
    const f = join(dir, 'cal.json');
    writeFileSync(f, JSON.stringify({
      events: [
        { id: 'x', title: 'Weekly review', start: '2026-06-15T10:00:00.000Z', end: '2026-06-15T10:30:00.000Z', attendees: ['Dee'] },
      ],
    }));
    const adapter = new CalendarAdapter('calendar', { file: f }, deps());
    const events = await adapter.listEvents();
    expect(events).toHaveLength(1);
    const prep = await adapter.meetingPrep(new Date('2026-06-15T08:00:00.000Z'));
    expect(prep).toHaveLength(1);
    expect(prep[0].title).toBe('Weekly review');
    expect(prep[0].when).toMatch(/^\d{2}:\d{2}-\d{2}:\d{2}$/);
  });

  it('connects with a status detail and treats send as a no-op (read-only)', async () => {
    const f = join(dir, 'cal2.json');
    writeFileSync(f, JSON.stringify([]));
    const adapter = new CalendarAdapter('calendar', { file: f }, deps());
    await adapter.start(async () => {});
    expect(adapter.status().connected).toBe(true);
    expect(adapter.status().detail).toMatch(/file:/);
    await expect(adapter.send({ chatId: 'c', text: 'ignored' })).resolves.toBeUndefined();
    await adapter.stop();
  });
});
