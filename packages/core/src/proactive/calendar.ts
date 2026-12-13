/**
 * Calendar source for the proactive calendar skill and the morning briefing (v5.1.0).
 *
 * The proactive calendar skill used to be a no-op because no calendar data source existed. This
 * module supplies a small, provider-agnostic calendar abstraction plus a file-backed default
 * implementation so the skill can list today's/upcoming events and produce real meeting prep that
 * the Morning Briefing consumes. It binds to NO live third-party provider — the default source is a
 * local JSON file (array of events, or `{ "events": [...] }`), which keeps the whole thing offline,
 * deterministic and directly unit-testable.
 *
 * Everything here is PURE except {@link FileCalendarProvider}, whose only I/O is reading one JSON
 * file. A missing file is an empty calendar (no crash); a malformed file degrades to empty rather
 * than throwing into the daemon, exactly like the user-profile store.
 */
import { existsSync, readFileSync } from 'node:fs';

export interface CalendarEvent {
  id: string;
  title: string;
  /** Event start as an ISO-8601 timestamp. */
  start: string;
  /** Optional event end as an ISO-8601 timestamp. */
  end?: string;
  location?: string;
  attendees?: string[];
  notes?: string;
  /** Optional linked context (a doc, ticket or URL) the skill surfaces in meeting prep. */
  context?: string;
}

/** A shaped, briefing-friendly view of one meeting with a deterministic prep checklist. */
export interface MeetingPrep {
  id: string;
  title: string;
  /** Human time window, e.g. "09:00-09:30" or just "09:00" when no end is known. */
  when: string;
  attendees: string[];
  location?: string;
  notes?: string;
  context?: string;
  /** Short, deterministic prep lines derived from the event's own fields. */
  prep: string[];
}

export interface CalendarListOptions {
  /** Only return events starting at/after this instant. */
  from?: Date;
  /** Only return events starting at/before this instant. */
  to?: Date;
}

/** A calendar data source. Implementations may be sync or async; callers always await. */
export interface CalendarProvider {
  listEvents(opts?: CalendarListOptions): Promise<CalendarEvent[]> | CalendarEvent[];
}

const asString = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/**
 * Normalise an arbitrary parsed JSON value into a clean, sorted `CalendarEvent[]`. Accepts either a
 * bare array or a `{ events: [...] }` wrapper. Entries without a usable title or a parseable start
 * time are skipped (never throws). Events are returned sorted by start time ascending.
 */
export function parseCalendarEvents(raw: unknown): CalendarEvent[] {
  const arr = Array.isArray(raw) ? raw : Array.isArray((raw as { events?: unknown })?.events) ? (raw as { events: unknown[] }).events : [];
  const out: CalendarEvent[] = [];
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const title = asString(o.title) ?? asString(o.summary);
    const start = asString(o.start) ?? asString(o.startsAt) ?? asString(o.when);
    if (!title || !start) continue;
    const startMs = Date.parse(start);
    if (Number.isNaN(startMs)) continue;
    const attendees = Array.isArray(o.attendees)
      ? (o.attendees as unknown[]).map((a) => (typeof a === 'string' ? a : asString((a as Record<string, unknown>)?.name) ?? asString((a as Record<string, unknown>)?.email))).filter((a): a is string => !!a)
      : undefined;
    out.push({
      id: asString(o.id) ?? `cal_${i}`,
      title,
      start: new Date(startMs).toISOString(),
      end: asString(o.end) ?? asString(o.endsAt),
      location: asString(o.location),
      attendees: attendees && attendees.length ? attendees : undefined,
      notes: asString(o.notes) ?? asString(o.description),
      context: asString(o.context) ?? asString(o.link) ?? asString(o.url),
    });
  }
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

const sameLocalDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Events whose start falls on the same local calendar day as `day`, sorted by start time. */
export function eventsOnDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  return events.filter((e) => sameLocalDay(new Date(e.start), day)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** Events starting within the window [now, now + days] (inclusive), sorted by start time. */
export function upcomingEvents(events: CalendarEvent[], now: Date, days = 1): CalendarEvent[] {
  const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  return events
    .filter((e) => {
      const t = Date.parse(e.start);
      return t >= now.getTime() && t <= end.getTime();
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

const hhmm = (iso: string): string => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Human time window for an event: "HH:MM-HH:MM" when an end is known, otherwise "HH:MM". */
export function formatEventWhen(ev: CalendarEvent): string {
  return ev.end && !Number.isNaN(Date.parse(ev.end)) ? `${hhmm(ev.start)}-${hhmm(ev.end)}` : hhmm(ev.start);
}

/**
 * Turn an event into briefing-ready meeting prep with a deterministic checklist derived ONLY from
 * the event's own fields (no LLM, no network) — so it is identical every run and easy to test.
 */
export function buildMeetingPrep(ev: CalendarEvent): MeetingPrep {
  const attendees = ev.attendees ?? [];
  const prep: string[] = [`Review your goal and the agenda for "${ev.title}".`];
  if (attendees.length) prep.push(`${attendees.length} attendee(s): ${attendees.join(', ')} - note who owns which item.`);
  if (ev.location) prep.push(`Location: ${ev.location}.`);
  if (ev.context) prep.push(`Linked context to skim beforehand: ${ev.context}.`);
  if (ev.notes) prep.push(`Notes: ${ev.notes}`);
  return {
    id: ev.id,
    title: ev.title,
    when: formatEventWhen(ev),
    attendees,
    location: ev.location,
    notes: ev.notes,
    context: ev.context,
    prep,
  };
}

/**
 * File-backed calendar provider — the usable default implementation. Reads a JSON events file once
 * per call; a missing file yields an empty calendar and a malformed one degrades to empty (never
 * throws). Supports the optional `from`/`to` window via start-time filtering.
 */
export class FileCalendarProvider implements CalendarProvider {
  constructor(private readonly path: string) {}

  get filePath(): string {
    return this.path;
  }

  listEvents(opts: CalendarListOptions = {}): CalendarEvent[] {
    if (!this.path || !existsSync(this.path)) return [];
    let events: CalendarEvent[];
    try {
      events = parseCalendarEvents(JSON.parse(readFileSync(this.path, 'utf8')));
    } catch {
      return [];
    }
    return events.filter((e) => {
      const t = Date.parse(e.start);
      if (opts.from && t < opts.from.getTime()) return false;
      if (opts.to && t > opts.to.getTime()) return false;
      return true;
    });
  }
}
