/**
 * Profile learning (v5.0.0) — the deterministic categoriser, observation→learned conversion, and the
 * ProfileLearner bridge (append + dedup). Learning is ALWAYS ON regardless of the Proactive toggle;
 * this suite exercises the pure learning path directly.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProfileLearner, UserProfileStore, categorize, toLearnedItems } from '@mercury/core';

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
