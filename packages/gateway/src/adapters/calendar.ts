/**
 * Calendar adapter (read-only, v5.1.0).
 *
 * Backs the previously no-op "calendar" proactive skill with a real, file-backed calendar source so
 * the daemon and the morning briefing can produce genuine meeting prep. It wraps the core
 * {@link FileCalendarProvider}: events are read from a JSON file (a bare array or a `{ events: [...] }`
 * wrapper) whose path comes from config `file` or env `MERCURY_CALENDAR_FILE`.
 *
 * It is inbound/read-only: there is nothing to deliver TO a calendar here, so `send()` is a no-op.
 * The adapter exposes {@link listEvents} and {@link meetingPrep} for callers (the daemon reads the
 * provider directly, but exposing these keeps the adapter independently usable/testable).
 */
import { FileCalendarProvider, buildMeetingPrep, eventsOnDay, type CalendarEvent, type CalendarListOptions, type MeetingPrep } from '@mercury/core';
import { BaseAdapter } from '../base.js';
import type { AdapterDeps, OutboundMessage } from '../types.js';

export class CalendarAdapter extends BaseAdapter {
  readonly type = 'calendar';
  private provider: FileCalendarProvider;

  constructor(name: string, config: Record<string, unknown>, deps: AdapterDeps) {
    super(name, config, deps);
    const file = this.opt('file', 'MERCURY_CALENDAR_FILE') ?? '';
    this.provider = new FileCalendarProvider(file);
  }

  protected override async connect(): Promise<void> {
    this.state.detail = this.provider.filePath ? `file: ${this.provider.filePath}` : 'no calendar file configured';
  }

  /** List calendar events (optionally bounded by from/to). Never throws. */
  async listEvents(opts?: CalendarListOptions): Promise<CalendarEvent[]> {
    return this.provider.listEvents(opts);
  }

  /** Meeting prep for a given day (defaults to today). */
  async meetingPrep(day = new Date()): Promise<MeetingPrep[]> {
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0);
    const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    const events = await this.provider.listEvents({ from: start, to: end });
    return eventsOnDay(events, day).map(buildMeetingPrep);
  }

  // Read-only: there is no outbound channel for a calendar source.
  async send(_out: OutboundMessage): Promise<void> {
    /* no-op */
  }
}
