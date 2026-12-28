/**
 * Profile learning (v5.0.0) — the deterministic categoriser, observation→learned conversion, and the
 * ProfileLearner bridge (append + dedup). Learning is ALWAYS ON regardless of the Proactive toggle;
 * this suite exercises the pure learning path directly.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProfileLearner, UserProfileStore, categorize, interestTopic, toLearnedItems } from '@mercury/core';

const dirs: string[] = [];
const store = () => { const d = mkdtempSync(join(tmpdir(), 'mercury-learn-')); dirs.push(d); return new UserProfileStore(join(d, 'user-profile.json')); };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('categorize (deterministic heuristic)', () => {
  it('classifies common observation shapes', () => {
    expect(categorize('dislikes horror movies')).toBe('dislike');
    expect(categorize('supports FC Bayern')).toBe('team');
    expect(categorize('wants to buy a new laptop')).toBe('product');
    expect(categorize('likes fantasy movies')).toBe('like');
    expect(categorize('interested in agentic AI')).toBe('interest');
    expect(categorize('something unclassifiable xyz')).toBe('other');
  });
});

describe('interestTopic', () => {
  it.each([
    ['The user is interested in current agentic AI developments and explicitly requested an extended report.', 'current agentic AI developments'],
    ['The user is interested in Mercury-Agent-featuring-Jev, particularly its capabilities, flexibility, extensibility, integrations, availability, and installation.', 'Mercury-Agent-featuring-Jev'],
    ['The user is interested in a high-level overview of the most important subsystems in an agentic AI system.', 'subsystems in an agentic AI system'],
    ['Interest is in agentic AI specifically — reliability, governance, and real-world deployment — rather than general news.', 'agentic AI'],
    ['User is interested in chemistry and molecular structures, including visual representations.', 'chemistry and molecular structures'],
    ['The user follows Formula 1.', 'Formula 1'],
    ['interested in chess, go and poker', 'chess, go and poker'],
    ['rust', 'rust'],
  ])('finds the subject in "%s"', (text, topic) => expect(interestTopic(text)).toBe(topic));

  it.each([
    'User uses terse follow-up questions and expects the agent to resolve context from prior sessions.',
    'A follow-up asking for source context would likely improve search targeting for this kind of query.',
    'Cares about exact file contents and overwrite semantics.',
    'The user follows up with short questions.',
    'Values concise final replies.',
  ])('finds no subject in "%s"', (text) => {
    expect(interestTopic(text)).toBeUndefined();
    expect(categorize(text)).not.toBe('interest');
  });

  it('keeps notes already stored as interests away from the news skills', () => {
    const s = store();
    s.appendLearned([
      { category: 'interest', value: 'Cares about exact file contents and overwrite semantics.', confidence: 0.5 },
      { category: 'interest', value: 'The user is interested in agentic AI.', confidence: 0.5 },
    ]);
    expect(s.forSkills().interests).toEqual(['agentic AI']);
    expect(s.read().learned).toHaveLength(2); // the profile itself is not changed
  });
});

describe('toLearnedItems', () => {
  it('drops too-short observations and categorises the rest with provenance', () => {
    const items = toLearnedItems(['ok', 'likes fantasy movies', '   '], 'reflection:run_1');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ category: 'like', value: 'likes fantasy movies', provenance: 'reflection:run_1', confidence: 0.5 });
  });
});

describe('ProfileLearner', () => {
  it('records observations into the profile learned section (dedup across calls)', () => {
    const s = store();
    const learner = new ProfileLearner(s);
    const a = learner.recordObservations(['likes fantasy movies', 'supports FC Bayern'], 'reflection:run_1');
    expect(a.added).toBe(2);
    const b = learner.recordObservations(['likes fantasy movies'], 'reflection:run_2'); // duplicate
    expect(b).toEqual({ added: 0, reinforced: 1 });
    expect(s.read().learned).toHaveLength(2);
  });

  it('never touches user-authored expectations/preferences', () => {
    const s = store();
    s.save({ ...s.read(), expectations: ['keep me'], preferences: { ...s.read().preferences, interests: ['ai'] } });
    new ProfileLearner(s).recordObservations(['interested in rust'], 'reflection:run_3');
    const doc = s.read();
    expect(doc.expectations).toEqual(['keep me']);
    expect(doc.preferences.interests).toEqual(['ai']);
    expect(doc.learned.map((l) => l.value)).toContain('interested in rust');
  });

  it('reflect() pulls observations from the injected extractor and appends them', async () => {
    const s = store();
    const learner = new ProfileLearner(s);
    const r = await learner.reflect(async () => ['likes scifi', 'interested in agentic AI'], 'reflection:manual');
    expect(r).toMatchObject({ added: 2, reinforced: 0, observations: 2 });
    expect(s.read().learned).toHaveLength(2);
  });

  it('reflect() survives an extractor that throws (returns zero, never throws)', async () => {
    const learner = new ProfileLearner(store());
    const r = await learner.reflect(async () => { throw new Error('boom'); });
    expect(r).toEqual({ added: 0, reinforced: 0, observations: 0 });
  });
});
