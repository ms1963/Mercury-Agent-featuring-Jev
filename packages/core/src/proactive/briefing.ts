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
import { interestTopic } from '../profile/interest-topic.js';
import type { SkillProfileView } from '../profile/store.js';
import type { MeetingPrep } from './calendar.js';
import { fingerprint, isLookupWithoutResult } from './dedup.js';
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

const BRIEFING_KIND = 'briefing.morning';
const INTEREST_KIND = 'news.interest';
const SEARCH_DOWN = /\bsearch\b[^.\n]{0,60}\b(?:failed|unavailable|no results|rate[- ]limit\w*)|\brate[- ]limit/i;

const count = (n: number, noun: string): string => `${n || 'no'} ${noun}${n === 1 ? '' : 's'}`;
const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The subject an interest update is about, without the skill name or the sentence around it. */
function subjectOf(e: ProactiveEvent): string | undefined {
  const title = e.title ?? '';
  if (e.kind !== INTEREST_KIND) return title || undefined;
  const topic = interestTopic(title.replace(/^[^:]{1,40}:\s+/, ''));
  return topic && capitalise(topic);
}

/** The item headlines inside an update, in order. */
function headlinesOf(e: ProactiveEvent): string[] {
  return e.body ? fingerprint('', e.body).display : [];
}

/** The first source address that follows the lead headline, as a Markdown link. */
function sourceLink(body: string, headline: string): string {
  const from = Math.max(0, body.indexOf(headline));
  const url = /https?:\/\/[^\s<>()[\]"'`|*]+/i.exec(body.slice(from))?.[0].replace(/[.,;:!?]+$/, '');
  return url ? ` [Source](${url})` : '';
}

/** A short title for one companion item: its subject, else its first headline. */
export function readableTitle(e: ProactiveEvent): string {
  if (e.kind !== INTEREST_KIND) return e.title ?? e.kind;
  return subjectOf(e) ?? headlinesOf(e)[0] ?? 'News';
}

/** One item as a headline with a line below it that names the subject, further headlines and the source. */
function itemLines(e: ProactiveEvent, marker: string): string[] {
  const [lead, ...more] = headlinesOf(e);
  const subject = subjectOf(e);
  const head = `${marker} **${lead ?? subject ?? readableTitle(e)}**`;
  const about: string[] = [];
  if (lead && subject) about.push(`${subject}.`);
  if (more.length) about.push(`Also: ${more.slice(0, 2).join('; ')}.`);
  const detail = `${about.join(' ')}${lead ? sourceLink(e.body ?? '', lead) : ''}`.trim();
  return detail ? [head, detail] : [head];
}

/** One paragraph that names the look-ups that brought nothing. */
function noResultText(events: ProactiveEvent[]): string {
  const subjects = [...new Set(events.map(subjectOf).filter((s): s is string => !!s))];
  const unnamed = events.length - events.filter((e) => subjectOf(e)).length;
  const parts = [...subjects];
  if (unnamed) parts.push(subjects.length ? `${unnamed} more` : `${unnamed} ${unnamed === 1 ? 'look-up' : 'look-ups'}`);
  const down = events.some((e) => SEARCH_DOWN.test(e.body ?? ''));
  return `Nothing could be confirmed for: ${parts.join(', ')}.${down ? ' The web search did not work.' : ''}`;
}

/**
 * Build the morning briefing as short Markdown. Top priorities are the highest-priority companion
 * items (ties broken by most-recent). Earlier briefings are not items of their own, and look-ups
 * that brought nothing are named at the end instead of being ranked.
 */
export function buildMorningBriefing(input: BriefingInput): MorningBriefing {
  const { now, meetings } = input;
  const topN = input.topN ?? 3;
  const events = input.companionEvents.filter((e) => e.kind !== BRIEFING_KIND);
  const without = events.filter((e) => isLookupWithoutResult(e.body));
  const ranked = events
    .filter((e) => !without.includes(e))
    .sort((a, b) => b.priority - a.priority || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const top = ranked.slice(0, topN);
  const rest = ranked.slice(topN);
  const empty = events.length === 0 && meetings.length === 0;

  if (empty) {
    const lines = [`Good morning. Here is your briefing for ${briefingDate(now)}.`, '', "You're all caught up - no priorities, meetings or pending items for today."];
    const expect = input.profile?.expectations ?? [];
    if (expect.length) lines.push('', '### What you asked me to keep an eye on', ...expect.slice(0, 3).map((e) => `- ${e}`));
    return { title: 'Morning briefing', body: lines.join('\n'), empty: true };
  }

  // The title names the date, so the first line says what the day brings.
  const intro = `Good morning. You have ${count(ranked.length, 'update')} and ${count(meetings.length, 'meeting')} today.`;
  const lines: string[] = [intro, '', '### Top priorities'];
  if (top.length) top.forEach((e, i) => lines.push('', ...itemLines(e, `${i + 1}.`)));
  else lines.push('Nothing needs your attention right now.');

  lines.push('');
  if (meetings.length) {
    lines.push(`### Today's meetings (${meetings.length})`);
    for (const m of meetings) {
      const n = m.attendees.length;
      lines.push(`- **${m.when}** ${m.title}${n ? ` (${n} ${n === 1 ? 'attendee' : 'attendees'})` : ''}`);
      for (const p of m.prep) lines.push(`  - prep: ${p}`);
    }
  } else {
    lines.push("### Today's meetings", 'No meetings on your calendar today.');
  }

  if (rest.length) {
    lines.push('', `### Pending items (${rest.length})`);
    for (const e of rest.slice(0, 5)) lines.push(`- ${headlinesOf(e)[0] ?? readableTitle(e)}`);
    if (rest.length > 5) lines.push(`- and ${rest.length - 5} more`);
  }

  if (without.length) lines.push('', '### Without a result', noResultText(without));

  return { title: `Morning briefing - ${briefingDate(now)}`, body: lines.join('\n'), empty: false };
}
