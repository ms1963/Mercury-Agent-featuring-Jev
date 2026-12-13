/**
 * Morning Briefing builder (v5.1.0).
 *
 * Aggregates the day's proactive output into a single digest the user can read first thing: the top
 * priorities (reusing the proactive priority ranking already stored on each companion event), a
 * summary of the pending/active proactive items, and meeting prep for today's calendar meetings
 * (from the calendar adapter via {@link MeetingPrep}). User context (timezone/locale) is drawn from
 * the profile view when available and degrades gracefully to sensible empty-state text otherwise.
 *
 * This module is PURE: {@link buildMorningBriefing} is a deterministic function of its inputs, so
 * both the empty-state and the with-events / with-meetings shapes are directly unit-testable.
 */
import type { SkillProfileView } from '../profile/store.js';
import type { MeetingPrep } from './calendar.js';
import type { ProactiveEvent } from './service.js';

export interface BriefingInput {
  /** The instant the briefing is generated for (defaults supplied by the caller). */
  now: Date;
  /** Current companion (Duet) proactive items — already priority-scored. */
  companionEvents: ProactiveEvent[];
  /** Today's meeting prep from the calendar adapter (empty when none / no adapter). */
  meetings: MeetingPrep[];
  /** Optional profile context for greeting/locale; the briefing works without it. */
  profile?: SkillProfileView;
  /** How many top priorities to list (default 3). */
  topN?: number;
}

export interface MorningBriefing {
  title: string;
  body: string;
  /** True when there is nothing to report (no priorities, meetings or pending items). */
  empty: boolean;
}

function briefingDate(now: Date): string {
  // Deterministic, locale-independent date label (avoids per-host Intl differences in tests).
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${days[now.getDay()]}, ${months[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
}

/**
 * Build the morning briefing. Top priorities are the highest-priority companion items (ties broken
 * by most-recent), so the existing priority ranking is reused verbatim.
 */
export function buildMorningBriefing(input: BriefingInput): MorningBriefing {
  const { now, companionEvents, meetings } = input;
  const topN = input.topN ?? 3;
  const events = [...companionEvents];
  const ranked = events
    .slice()
    .sort((a, b) => b.priority - a.priority || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const top = ranked.slice(0, topN);
  const empty = events.length === 0 && meetings.length === 0;

  const lines: string[] = [];
  lines.push(`Good morning. Here is your briefing for ${briefingDate(now)}.`);

  if (empty) {
    lines.push('');
    lines.push("You're all caught up - no priorities, meetings or pending items for today.");
    const expect = input.profile?.expectations ?? [];
    if (expect.length) {
      lines.push('');
      lines.push('What you asked me to keep an eye on:');
      for (const e of expect.slice(0, 3)) lines.push(`  - ${e}`);
    }
    return { title: 'Morning briefing', body: lines.join('\n'), empty: true };
  }

  // 1) Top priorities (reusing each event's stored priority score).
  lines.push('');
  lines.push('Top priorities:');
  if (top.length) {
    top.forEach((e, i) => lines.push(`  ${i + 1}. ${e.title ?? e.kind} [p=${e.priority.toFixed(2)}]`));
  } else {
    lines.push('  Nothing high-priority right now.');
  }

  // 2) Today's meetings with deterministic prep.
  lines.push('');
  if (meetings.length) {
    lines.push(`Today's meetings (${meetings.length}):`);
    for (const m of meetings) {
      const who = m.attendees.length ? ` | ${m.attendees.length} attendee(s)` : '';
      lines.push(`  - ${m.when}  ${m.title}${who}`);
      for (const p of m.prep) lines.push(`      prep: ${p}`);
    }
  } else {
    lines.push('No meetings on your calendar today.');
  }

  // 3) Pending/active proactive items, grouped by source.
  lines.push('');
  lines.push(`Pending items (${events.length}):`);
  const bySource = new Map<string, ProactiveEvent[]>();
  for (const e of events) {
    const key = e.kind.split('.')[0] || e.source;
    const bucket = bySource.get(key) ?? [];
    bucket.push(e);
    bySource.set(key, bucket);
  }
  for (const [group, evs] of bySource) {
    lines.push(`  ${group} (${evs.length}): ${evs.slice(0, 3).map((e) => e.title ?? e.kind).join('; ')}`);
  }

  return { title: `Morning briefing - ${briefingDate(now)}`, body: lines.join('\n'), empty: false };
}
