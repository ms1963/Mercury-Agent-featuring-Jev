/**
 * ProfileLearner — the bridge from session reflection to the profile `learned` section (v5.0.0).
 *
 * The existing {@link Reflector} already extracts user observations from each finished run and feeds
 * them to the UserModel. v5.0.0 ALSO appends them (categorised, with provenance + timestamp) to the
 * sensitive user profile's `learned` section, with dedup, so proactive skills can act on durable
 * likes/dislikes/interests/teams/products/people/topics.
 *
 * Learning is ALWAYS ON: it runs regardless of the Proactive toggle (the toggle only gates proactive
 * ACTIONS). This module never touches user-authored `expectations`/`preferences` — append-only to
 * `learned`.
 *
 * Categorisation is a pure, deterministic heuristic so it is unit-testable and needs no LLM; the
 * optional `reflect()` path can pull a richer extraction from an injected callback (LLM-backed in the
 * runtime) but still routes everything through the same append+dedup path.
 */
import { interestTopic } from './interest-topic.js';
import type { LearnedCategory, LearnedItem } from './schema.js';
import type { UserProfileStore } from './store.js';

/** Classify a free-form observation into a learned category (deterministic keyword heuristic). */
export function categorize(text: string): LearnedCategory {
  const t = text.toLowerCase();
  if (/\b(dislikes?|hates?|avoids?|annoyed by|not a fan of|can't stand)\b/.test(t)) return 'dislike';
  if (/\b(favou?rite (team|club)|supports?|fan of (fc|the )|root(s|ing)? for)\b/.test(t) || /\bfc\s+\w+/.test(t)) return 'team';
  if (/\b(buy|bought|purchas|looking (for|to buy)|shopping for|wants? to (buy|order)|product)\b/.test(t)) return 'product';
  if (/\b(likes?|loves?|enjoys?|prefers? watching|favou?rite)\b/.test(t)) return 'like';
  // Only a sentence that names a subject is an interest: "uses terse follow-up questions" is not.
  if (/\b(interested in|follows|keeps? up with|cares about|curious about)\b/.test(t) && interestTopic(text)) return 'interest';
  if (/\b(works? (with|in|on)|uses?|writes? in|codes? in|prefers?|always|usually|wants? (me|mercury) to|should)\b/.test(t)) return 'preference';
  if (/\b(topic|subject|field of)\b/.test(t)) return 'topic';
  return 'other';
}

/** Turn raw observation strings into categorised learned items (pure). */
export function toLearnedItems(observations: string[], provenance: string, timestamp?: string): LearnedItem[] {
  return observations
    .map((o) => o.trim())
    .filter((o) => o.length > 3)
    .map((value) => ({ category: categorize(value), value, provenance, timestamp: timestamp ?? '', confidence: 0.5 }));
}

export class ProfileLearner {
  constructor(private store: UserProfileStore) {}

  /** Append categorised observations to the profile `learned` section (dedup). Never throws. */
  recordObservations(observations: string[], provenance: string): { added: number; reinforced: number } {
    try {
      const items = toLearnedItems(observations, provenance);
      return this.store.appendLearned(items);
    } catch {
      return { added: 0, reinforced: 0 };
    }
  }

  /**
   * Manual reflection trigger: pull fresh observations via the injected extractor (LLM-backed in the
   * runtime; it inspects recent sessions) and append them. Returns a small summary.
   */
  async reflect(extract: () => Promise<string[]>, provenance = 'reflection:manual'): Promise<{ added: number; reinforced: number; observations: number }> {
    let observations: string[] = [];
    try {
      observations = await extract();
    } catch {
      observations = [];
    }
    const { added, reinforced } = this.recordObservations(observations, provenance);
    return { added, reinforced, observations: observations.length };
  }
}
