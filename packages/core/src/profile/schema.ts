/**
 * User profile schema (v5.0.0).
 *
 * The user profile is a HIGHLY SENSITIVE, user-owned file (default `<dataDir>/user-profile.json`,
 * i.e. `~/.mercury/user-profile.json`). It captures three things:
 *
 *   - `expectations` — free-form statements of what the user wants Mercury to proactively do on
 *     their behalf (e.g. "Tell me about new FC Bayern results", "Warn me about urgent mail").
 *   - `preferences`  — structured, user-authored settings the proactive skills read (favourite
 *     teams, interest topics, movie genres, watched products, notification channel, locale, tz).
 *   - `learned`      — facts Mercury itself appends from session reflection (likes/dislikes/
 *     interests/teams/products/people/topics), each with provenance + timestamp so it is auditable.
 *
 * Ownership rule enforced by the store: the user edits `expectations` and `preferences` by hand;
 * Mercury ONLY ever appends/extends the `learned` section and never clobbers user-authored fields.
 */
import { z } from 'zod';

/** A single notification target the proactive daemon can deliver to (reuses gateway platforms). */
export const NotifyTargetSchema = z
  .object({
    /** Gateway platform id, e.g. 'telegram', 'email', 'web'. Empty → in-app pending surface only. */
    platform: z.string().default(''),
    /** Platform-specific address (chat id, email address, ...). */
    target: z.string().default(''),
  })
  .strict();
export type NotifyTarget = z.infer<typeof NotifyTargetSchema>;

/** An upcoming trip the travel-prep skill prepares for (destination + optional dates/notes). */
export const TripSchema = z
  .object({
    /** Destination city/place, e.g. "Lisbon". */
    destination: z.string().min(1),
    /** Optional ISO start date (YYYY-MM-DD). */
    start: z.string().optional(),
    /** Optional ISO end date (YYYY-MM-DD). */
    end: z.string().optional(),
    /** Free-form notes (hotel, purpose, flight no.) passed to the prep subagent. */
    notes: z.string().optional(),
  })
  .strict();
export type Trip = z.infer<typeof TripSchema>;

/**
 * User-authored preferences. Known keys drive the shipped proactive skills; unknown keys are
 * preserved untouched (passthrough) so users can keep their own notes without them being dropped.
 */
export const PreferencesSchema = z
  .object({
    locale: z.string().optional(),
    timezone: z.string().optional(),
    /** Where proactive digests/alerts are delivered when a skill does not override it. */
    notify: NotifyTargetSchema.optional(),
    /** Favourite sports teams for the team-news skill (e.g. "FC Bayern"). */
    favouriteTeams: z.array(z.string()).default([]),
    /** Interest topics for the interest-news skill (e.g. "agentic AI"). */
    interests: z.array(z.string()).default([]),
    /** Movie genres for the movie-recommendations skill (e.g. "fantasy"). */
    movieGenres: z.array(z.string()).default([]),
    /** Products the user is tracking for price/offer monitoring. */
    watchedProducts: z.array(z.string()).default([]),
    /** Owned/watched stock tickers or names for the stocks skill (e.g. "AAPL", "SAP"). */
    stocks: z.array(z.string()).default([]),
    /** Upcoming trips for the travel-prep skill. */
    trips: z.array(TripSchema).default([]),
  })
  .passthrough();
export type Preferences = z.infer<typeof PreferencesSchema>;

/** Category of a learned fact. 'other' is the catch-all so extraction never fails validation. */
export const LearnedCategory = z.enum(['interest', 'like', 'dislike', 'team', 'product', 'person', 'topic', 'preference', 'other']);
export type LearnedCategory = z.infer<typeof LearnedCategory>;

/** A single fact Mercury learned about the user, with provenance for auditability. */
export const LearnedItemSchema = z
  .object({
    category: LearnedCategory.default('other'),
    /** The learned statement, e.g. "likes fantasy movies", "follows FC Bayern". */
    value: z.string().min(1),
    /** Where it came from, e.g. "reflection:run_abc", "session:sess_xyz". */
    provenance: z.string().default('reflection'),
    /** ISO timestamp when it was recorded. */
    timestamp: z.string().default(''),
    /** 0..1 confidence; reinforced observations raise it. */
    confidence: z.number().min(0).max(1).default(0.5),
  })
  .strict();
export type LearnedItem = z.infer<typeof LearnedItemSchema>;

/** The full user profile document. */
export const UserProfileSchema = z
  .object({
    version: z.number().int().positive().default(1),
    expectations: z.array(z.string()).default([]),
    preferences: PreferencesSchema.prefault({}),
    learned: z.array(LearnedItemSchema).default([]),
  })
  .strict();
export type UserProfileDoc = z.infer<typeof UserProfileSchema>;

/** An empty, valid profile (used when the file is missing or unreadable). */
export function emptyProfile(): UserProfileDoc {
  return UserProfileSchema.parse({});
}
