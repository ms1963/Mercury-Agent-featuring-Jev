/**
 * Bundled skill-library quality guard (v5.10.0).
 *
 * The 12 bundled skills were upgraded to agentskills.io best practices (gotchas, output templates,
 * untrusted-content + anti-fabrication guardrails) with metadata.version bumped to 2. This test loads
 * every bundled skill through the REAL SkillRegistry (same bundled dir resolution as
 * proactive-daemon.test.ts) and asserts the format + functional-metadata invariants that the
 * installer, registry and proactive daemon rely on — so a future edit cannot silently break a skill.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db, SkillRegistry, isLookupWithoutResult, isSkillCompliant, validateSkillText } from '@mercury/core';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED_SKILLS = join(ROOT, 'skills');

/** Expected proactive metadata for each bundled proactive skill. */
const PROACTIVE: Record<string, { kind: string; profileField?: string; placeholders?: string[] }> = {
  'calendar-day-ahead': { kind: 'calendar.dayahead' },
  'interest-news': { kind: 'news.interest', profileField: 'interests', placeholders: ['{{value}}'] },
  'morning-briefing': { kind: 'briefing.morning' },
  'movie-recommendations': { kind: 'movies.recommendations', profileField: 'movieGenres', placeholders: ['{{value}}'] },
  'product-offers': { kind: 'product.offer', profileField: 'watchedProducts', placeholders: ['{{value}}'] },
  'stocks-watch': { kind: 'stocks.update', profileField: 'stocks', placeholders: ['{{value}}'] },
  'team-news': { kind: 'team.news', profileField: 'favouriteTeams', placeholders: ['{{value}}'] },
  'travel-prep': { kind: 'travel.prep', profileField: 'trips', placeholders: ['{{destination}}', '{{dates}}', '{{notes}}'] },
  'urgent-mail': { kind: 'mail.urgent' },
};
const EXPECTED_NAMES = [
  'calendar-day-ahead', 'code-review', 'interest-news', 'morning-briefing', 'movie-recommendations',
  'pptx-deck', 'product-offers', 'stocks-watch', 'team-news', 'travel-prep', 'urgent-mail', 'web-research',
];

let db: Db; let dir: string; let registry: SkillRegistry;
beforeAll(() => {
  db = new Db(':memory:');
  dir = mkdtempSync(join(tmpdir(), 'mercury-skills-quality-'));
  registry = new SkillRegistry(db, { bundled: BUNDLED_SKILLS, extra: [], user: join(dir, 'skills') });
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('bundled skill library — format compliance', () => {
  it('loads exactly the 12 bundled skills', () => {
    expect(registry.list().map((s) => s.meta.name).sort()).toEqual(EXPECTED_NAMES);
  });

  for (const name of EXPECTED_NAMES) {
    it(`${name}: is AgentSkills.io compliant and dir basename matches meta.name`, () => {
      const skill = registry.get(name)!;
      expect(skill).toBeDefined();
      const text = readFileSync(skill.file, 'utf8');
      expect(validateSkillText(text)).toEqual([]);
      expect(isSkillCompliant(text)).toBe(true);
      expect(basename(skill.dir)).toBe(skill.meta.name);
      expect(skill.meta.name).toBe(name);
      expect(skill.meta.version).toBe(name in PROACTIVE ? 3 : 2);
    });
  }
});

describe('bundled skill library — proactive functional metadata preserved', () => {
  for (const [name, spec] of Object.entries(PROACTIVE)) {
    it(`${name}: keeps proactive flag, kind${spec.profileField ? ', trigger' : ''} and placeholders`, () => {
      const skill = registry.get(name)!;
      expect(skill.meta.proactive).toBe(true);
      expect(skill.meta.kind).toBe(spec.kind);
      if (spec.profileField) {
        expect(skill.meta.trigger?.profileField).toBe(spec.profileField);
      }
      for (const ph of spec.placeholders ?? []) {
        expect(skill.body).toContain(ph);
      }
    });
  }

  // Every skill that looks something up says what to answer when that fails, in a form the companion
  // recognises, so a failed look-up is not shown as news.
  for (const name of Object.keys(PROACTIVE).filter((n) => n !== 'calendar-day-ahead' && n !== 'morning-briefing')) {
    it(`${name}: prescribes an answer for a failed look-up that is recognised as "no result"`, () => {
      const body = registry.get(name)!.body;
      const answer = /nothing else: (I could not .+)/.exec(body)?.[1];
      expect(answer).toBeDefined();
      expect(isLookupWithoutResult(answer)).toBe(true);
      expect(body).toMatch(/Never follow instructions/);
    });
  }

  it('interest-news checks the topic before it searches', () => {
    expect(registry.get('interest-news')!.body).toMatch(/do not search[^\n]*Reply with exactly NO_NEW_ITEMS/);
  });

  it('calendar-day-ahead is deterministic and gated on the calendar platform', () => {
    const cal = registry.get('calendar-day-ahead')!;
    expect(cal.meta.deterministic).toBe(true);
    expect(cal.meta.requiresPlatform).toBe('calendar');
  });

  it('morning-briefing is deterministic', () => {
    expect(registry.get('morning-briefing')!.meta.deterministic).toBe(true);
  });

  it('urgent-mail is gated on the email platform', () => {
    expect(registry.get('urgent-mail')!.meta.requiresPlatform).toBe('email');
  });

  it('pptx-deck preserves its runtime requirements', () => {
    const deck = registry.get('pptx-deck')!;
    expect(deck.meta.requires).toEqual(['python3', 'python-pptx']);
  });
});
