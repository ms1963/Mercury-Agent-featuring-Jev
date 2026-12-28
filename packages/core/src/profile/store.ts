/**
 * UserProfileStore — load/save the sensitive user profile with restrictive permissions, log
 * redaction and a minimal access path.
 *
 * Security properties:
 *   - On create, the file is written with mode 0600 (owner read/write only) and the store
 *     best-effort re-chmods it to 0600 on every save, so it never silently becomes world-readable.
 *   - {@link redact} returns a content-free summary (counts only) for logs/audit output; the actual
 *     expectations/preferences/learned text is NEVER logged.
 *   - {@link forSkills} hands a proactive skill only the fields it needs, not the whole profile.
 *   - A missing file is treated as an empty profile (no crash); a malformed file degrades to empty
 *     with a captured error rather than throwing into the daemon.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { nowIso } from '../types/common.js';
import { interestTopic } from './interest-topic.js';
import { emptyProfile, type LearnedItem, type UserProfileDoc, UserProfileSchema } from './schema.js';

const FILE_MODE = 0o600;

export interface LoadResult {
  profile: UserProfileDoc;
  /** True when the file existed and was read successfully. */
  existed: boolean;
  /** Set when the file existed but could not be parsed/validated (degraded to empty). */
  error?: string;
}

/** A redacted, content-free view of a profile safe to put in logs. */
export interface ProfileRedaction {
  version: number;
  expectations: number;
  preferenceKeys: string[];
  learned: number;
  learnedByCategory: Record<string, number>;
}

/** The narrow slice a proactive skill is given — never the raw learned text in bulk. */
export interface SkillProfileView {
  expectations: string[];
  favouriteTeams: string[];
  interests: string[];
  movieGenres: string[];
  watchedProducts: string[];
  /** Owned/watched stock tickers or names for the stocks skill. */
  stocks?: string[];
  /** Upcoming trips for the travel-prep skill. */
  trips?: Array<{ destination: string; start?: string; end?: string; notes?: string }>;
  timezone?: string;
  locale?: string;
  notify?: { platform: string; target: string };
}

/** Normalise a learned value for dedup (case/space/punctuation-insensitive). */
function normLearned(category: string, value: string): string {
  return `${category}|${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
}

export class UserProfileStore {
  constructor(private readonly path: string) {}

  get filePath(): string {
    return this.path;
  }

  exists(): boolean {
    return existsSync(this.path);
  }

  /** Load and validate the profile. Missing → empty; malformed → empty + error (never throws). */
  load(): LoadResult {
    if (!existsSync(this.path)) return { profile: emptyProfile(), existed: false };
    try {
      const raw = readFileSync(this.path, 'utf8');
      const json: unknown = JSON.parse(raw);
      const profile = UserProfileSchema.parse(json);
      return { profile, existed: true };
    } catch (err) {
      return { profile: emptyProfile(), existed: true, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Convenience: just the profile (empty on any problem). */
  read(): UserProfileDoc {
    return this.load().profile;
  }

  /** Persist the profile with 0600 permissions, creating the directory if needed. */
  save(profile: UserProfileDoc): UserProfileDoc {
    const validated = UserProfileSchema.parse(profile);
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(validated, null, 2) + '\n', { mode: FILE_MODE });
    try {
      chmodSync(this.path, FILE_MODE);
    } catch {
      /* best-effort: non-POSIX filesystems may not support chmod */
    }
    return validated;
  }

  /**
   * Append learned facts to the `learned` section with dedup, WITHOUT touching user-authored
   * `expectations`/`preferences`. Returns how many new facts were actually added. A fact whose
   * normalised (category,value) already exists reinforces the existing item's confidence/timestamp
   * instead of duplicating it.
   */
  appendLearned(items: Array<Partial<LearnedItem> & { value: string }>): { added: number; reinforced: number } {
    if (!items.length) return { added: 0, reinforced: 0 };
    const { profile } = this.load();
    const index = new Map<string, LearnedItem>();
    for (const l of profile.learned) index.set(normLearned(l.category, l.value), l);
    let added = 0;
    let reinforced = 0;
    const now = nowIso();
    for (const raw of items) {
      const value = (raw.value ?? '').trim();
      if (!value) continue;
      const category = raw.category ?? 'other';
      const key = normLearned(category, value);
      const existing = index.get(key);
      if (existing) {
        existing.confidence = Math.min(1, existing.confidence + 0.1);
        existing.timestamp = now;
        reinforced++;
      } else {
        const item: LearnedItem = {
          category,
          value,
          provenance: raw.provenance ?? 'reflection',
          timestamp: raw.timestamp || now,
          confidence: raw.confidence ?? 0.5,
        };
        profile.learned.push(item);
        index.set(key, item);
        added++;
      }
    }
    if (added || reinforced) this.save(profile);
    return { added, reinforced };
  }

  /** A content-free summary safe to log. */
  redact(profile?: UserProfileDoc): ProfileRedaction {
    const p = profile ?? this.read();
    const byCat: Record<string, number> = {};
    for (const l of p.learned) byCat[l.category] = (byCat[l.category] ?? 0) + 1;
    return {
      version: p.version,
      expectations: p.expectations.length,
      preferenceKeys: Object.keys(p.preferences),
      learned: p.learned.length,
      learnedByCategory: byCat,
    };
  }

  /** The narrow, skill-facing view — only the fields a proactive skill needs. */
  forSkills(profile?: UserProfileDoc): SkillProfileView {
    const p = profile ?? this.read();
    const pref = p.preferences;
    // Enrich preference lists with high-confidence learned facts of the matching category.
    const learnedOf = (cat: string) => p.learned.filter((l) => l.category === cat && l.confidence >= 0.5).map((l) => l.value);
    const uniq = (arr: string[]) => [...new Set(arr.map((s) => s.trim()).filter(Boolean))];
    return {
      expectations: p.expectations,
      favouriteTeams: uniq([...(pref.favouriteTeams ?? []), ...learnedOf('team')]),
      // Learned interests are whole sentences; the skills need the subject. Sentences without one are
      // left out here, so a profile that already contains them does not have to be edited.
      interests: uniq([...(pref.interests ?? []), ...[...learnedOf('interest'), ...learnedOf('topic')].flatMap((v) => interestTopic(v) ?? [])]),
      movieGenres: uniq(pref.movieGenres ?? []),
      watchedProducts: uniq([...(pref.watchedProducts ?? []), ...learnedOf('product')]),
      stocks: uniq([...(pref.stocks ?? []), ...learnedOf('stock'), ...learnedOf('ticker')]),
      trips: (pref.trips ?? []).filter((t) => t && typeof t.destination === 'string' && t.destination.trim()),
      timezone: typeof pref.timezone === 'string' ? pref.timezone : undefined,
      locale: typeof pref.locale === 'string' ? pref.locale : undefined,
      notify: pref.notify ? { platform: pref.notify.platform, target: pref.notify.target } : undefined,
    };
  }
}
