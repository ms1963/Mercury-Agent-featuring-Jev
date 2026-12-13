/**
 * Proactive skills (v5.0.0).
 *
 * Each skill is a small, independently-toggleable unit driven ENTIRELY by the user profile. A skill
 * turns profile data (favourite teams, interests, watched products, ...) into one or more
 * {@link SkillPlan}s — a titled task prompt the proactive daemon runs as a subagent. Skills that
 * need a gateway adapter (mail, calendar) declare `requiresPlatform`; the daemon skips them with a
 * clear log when that adapter is not configured, so a missing credential never crashes the daemon.
 *
 * This module is PURE (no I/O, no LLM, no network): `buildPlans` is a deterministic function of the
 * profile view + config, which makes the gating/skip logic directly unit-testable.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { SkillProfileView } from '../profile/store.js';

export type ProactiveSkillId =
  | 'teamNews'
  | 'calendar'
  | 'movies'
  | 'productOffers'
  | 'mail'
  | 'interestNews'
  | 'stocks'
  | 'travel'
  | 'morningBriefing';

export interface SkillPlan {
  /** Which skill produced this plan. */
  skill: ProactiveSkillId;
  /** Event kind used when ingesting the result (e.g. 'team.news'). */
  kind: string;
  /** Short human title for the proactive event / digest line. */
  title: string;
  /** The task prompt handed to a subagent. */
  task: string;
  /** Gateway platform this plan needs; the daemon skips the plan if it is not configured. */
  requiresPlatform?: string;
}

export interface SkillBuildResult {
  plans: SkillPlan[];
  /** Skills that were enabled but produced no plan, with a human reason (for logs/UI). */
  skipped: Array<{ skill: ProactiveSkillId; reason: string }>;
}

/** Instruct every skill to cite sources so proactive output is verifiable. */
const SOURCES = 'End with a "Sources:" list of the URLs you used.';

function skillEnabled(config: MercuryConfig, id: ProactiveSkillId): boolean {
  return config.proactive.skills[id] !== false;
}

/**
 * Build the proactive plans for one profile. Only enabled skills with the data they need produce a
 * plan; everything else is reported in `skipped` so the daemon can log exactly what ran and why.
 */
export function buildPlans(view: SkillProfileView, config: MercuryConfig): SkillBuildResult {
  const plans: SkillPlan[] = [];
  const skipped: Array<{ skill: ProactiveSkillId; reason: string }> = [];
  const add = (p: SkillPlan) => plans.push(p);
  const skip = (skill: ProactiveSkillId, reason: string) => skipped.push({ skill, reason });

  // 1) Favourite-team news + next fixture + recent results.
  if (skillEnabled(config, 'teamNews')) {
    if (view.favouriteTeams.length) {
      for (const team of view.favouriteTeams) {
        add({
          skill: 'teamNews',
          kind: 'team.news',
          title: `${team}: news, next fixture & recent result`,
          task: `Using web/news search, report for the sports team "${team}": (a) the most important news from the last few days, (b) the next scheduled fixture with date and opponent, and (c) the most recent result. Keep it concise (a short paragraph per item). ${SOURCES}`,
        });
      }
    } else skip('teamNews', 'no favourite teams in profile');
  }

  // 2) Calendar day-ahead (needs a calendar adapter).
  if (skillEnabled(config, 'calendar')) {
    add({
      skill: 'calendar',
      kind: 'calendar.dayahead',
      title: 'Your day ahead (today & tomorrow)',
      task: 'Summarise the user\'s calendar events for today and tomorrow (title, time, location if present). If there are no events, say so briefly.',
      requiresPlatform: 'calendar',
    });
  }

  // 3) Genre movie recommendations for upcoming releases.
  if (skillEnabled(config, 'movies')) {
    if (view.movieGenres.length) {
      for (const genre of view.movieGenres) {
        add({
          skill: 'movies',
          kind: 'movies.recommendations',
          title: `Upcoming ${genre} movies`,
          task: `Using web search, recommend upcoming or recently released ${genre} movies worth watching. For each: title, release date, and one sentence on why it fits the "${genre}" genre. ${SOURCES}`,
        });
      }
    } else skip('movies', 'no movie genres in profile');
  }

  // 4) Product-offer monitoring for watched products.
  if (skillEnabled(config, 'productOffers')) {
    if (view.watchedProducts.length) {
      for (const product of view.watchedProducts) {
        add({
          skill: 'productOffers',
          kind: 'product.offer',
          title: `Offers for ${product}`,
          task: `Using web search, check current prices and notable offers/deals for the product "${product}". Report the best current price you can find and whether it looks like a good deal. ${SOURCES}`,
        });
      }
    } else skip('productOffers', 'no watched products in profile');
  }

  // 5) Important/urgent mail (needs a mail adapter).
  if (skillEnabled(config, 'mail')) {
    add({
      skill: 'mail',
      kind: 'mail.urgent',
      title: 'Important or urgent mail',
      task: 'Check recent unread mail via the mail adapter and surface any messages that look urgent or important (deadlines, security, direct requests). For each, give sender, subject and a one-line reason it matters. If nothing is urgent, say so briefly.',
      requiresPlatform: 'email',
    });
  }

  // 6) News on the user's interest topics — each item with >=10 lines of explanation + sources.
  if (skillEnabled(config, 'interestNews')) {
    if (view.interests.length) {
      for (const topic of view.interests) {
        add({
          skill: 'interestNews',
          kind: 'news.interest',
          title: `News on ${topic}`,
          task: `Using web/news search, find the most important recent news on the topic "${topic}". Pick the top 1-3 items. For EACH item, write AT LEAST 10 lines of explanation (what happened, why it matters, context, implications) followed by the source link(s) for that item. ${SOURCES}`,
        });
      }
    } else skip('interestNews', 'no interest topics in profile');
  }

  // 7) Stocks — price + notable news for owned/watched tickers.
  if (skillEnabled(config, 'stocks')) {
    const stocks = view.stocks ?? [];
    if (stocks.length) {
      for (const ticker of stocks) {
        add({
          skill: 'stocks',
          kind: 'stocks.update',
          title: `${ticker}: price & news`,
          task: `Using web search, report for the stock "${ticker}": (a) the latest price and the move over the last trading day (percent), and (b) the most important recent news that could affect it. Keep it concise. ${SOURCES}`,
        });
      }
    } else skip('stocks', 'no stocks in profile');
  }

  // 8) Travel prep — weather, transit and flight status for upcoming trips.
  if (skillEnabled(config, 'travel')) {
    const trips = view.trips ?? [];
    if (trips.length) {
      for (const trip of trips) {
        const when = [trip.start, trip.end].filter(Boolean).join(' to ');
        const dates = when ? ` (${when})` : '';
        const notes = trip.notes ? ` Notes: ${trip.notes}.` : '';
        add({
          skill: 'travel',
          kind: 'travel.prep',
          title: `Trip prep: ${trip.destination}${dates}`,
          task: `Using web search, prepare for an upcoming trip to "${trip.destination}"${dates}. Cover: (a) the weather forecast for the travel dates, (b) getting from the airport/station to the city centre (transit options), and (c) any travel advisories or notable local events during the stay.${notes} Keep it concise and practical. ${SOURCES}`,
        });
      }
    } else skip('travel', 'no upcoming trips in profile');
  }

  // 9) Morning briefing — a daily digest that aggregates the companion's output (top priorities,
  // pending items, and today's meeting prep). It is produced DETERMINISTICALLY by the daemon from
  // existing proactive events + the calendar adapter (not via a subagent), so its plan carries no
  // task prompt; the daemon recognises the skill id and generates/ingests the briefing itself.
  if (skillEnabled(config, 'morningBriefing')) {
    add({
      skill: 'morningBriefing',
      kind: 'briefing.morning',
      title: 'Your morning briefing',
      task: '', // handled deterministically by the daemon (see ProactiveDaemon.runBriefing)
    });
  }

  return { plans, skipped };
}
