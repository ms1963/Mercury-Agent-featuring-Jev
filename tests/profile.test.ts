/**
 * User profile (v5.0.0) — schema validation, the sensitive store (load/save, 0600 permissions, log
 * redaction, append-only learned dedup) and the narrow skill-facing view. Uses throw-away temp
 * dirs; no mocks of product code.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UserProfileSchema, UserProfileStore, emptyProfile } from '@mercury/core';

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'mercury-profile-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const storePath = () => join(tmp(), 'user-profile.json');

describe('UserProfileSchema', () => {
  it('parses an empty object into a valid default profile', () => {
    const p = emptyProfile();
    expect(p.version).toBe(1);
    expect(p.expectations).toEqual([]);
    expect(p.learned).toEqual([]);
    expect(p.preferences.favouriteTeams).toEqual([]);
  });

  it('preserves unknown preference keys (passthrough) but rejects unknown top-level keys', () => {
    const p = UserProfileSchema.parse({ preferences: { favouriteTeams: ['FC Bayern'], myNote: 'keep me' } });
    expect(p.preferences.favouriteTeams).toEqual(['FC Bayern']);
    expect((p.preferences as Record<string, unknown>).myNote).toBe('keep me');
    expect(() => UserProfileSchema.parse({ bogusTop: 1 })).toThrow();
  });

  it('rejects an invalid learned item (empty value / bad confidence)', () => {
    expect(() => UserProfileSchema.parse({ learned: [{ value: '' }] })).toThrow();
    expect(() => UserProfileSchema.parse({ learned: [{ value: 'x', confidence: 2 }] })).toThrow();
  });
});

describe('UserProfileStore load/save', () => {
  it('treats a missing file as an empty, existed=false profile (no throw)', () => {
    const s = new UserProfileStore(storePath());
    const r = s.load();
    expect(r.existed).toBe(false);
    expect(r.error).toBeUndefined();
    expect(r.profile.learned).toEqual([]);
  });

  it('degrades a malformed file to empty + error (never throws)', () => {
    const p = storePath();
    writeFileSync(p, '{ not valid json');
    const r = new UserProfileStore(p).load();
    expect(r.existed).toBe(true);
    expect(r.error).toBeTruthy();
    expect(r.profile.learned).toEqual([]);
  });

  it('round-trips a saved profile', () => {
    const p = storePath();
    const s = new UserProfileStore(p);
    const saved = s.save(UserProfileSchema.parse({ expectations: ['Tell me FC Bayern news'], preferences: { favouriteTeams: ['FC Bayern'] } }));
    expect(saved.expectations).toEqual(['Tell me FC Bayern news']);
    const back = new UserProfileStore(p).read();
    expect(back.preferences.favouriteTeams).toEqual(['FC Bayern']);
  });

  it('writes the file with 0600 (owner-only) permissions', () => {
    const p = storePath();
    new UserProfileStore(p).save(emptyProfile());
    const mode = statSync(p).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe('appendLearned (append-only, dedup, reinforcement)', () => {
  it('appends new facts without touching user-authored fields', () => {
    const p = storePath();
    const s = new UserProfileStore(p);
    s.save(UserProfileSchema.parse({ expectations: ['keep'], preferences: { interests: ['ai'] } }));
    const r = s.appendLearned([{ category: 'team', value: 'follows FC Bayern' }, { category: 'like', value: 'likes fantasy movies' }]);
    expect(r).toEqual({ added: 2, reinforced: 0 });
    const doc = s.read();
    expect(doc.expectations).toEqual(['keep']);
    expect(doc.preferences.interests).toEqual(['ai']);
    expect(doc.learned).toHaveLength(2);
  });

  it('dedups a normalised repeat and reinforces its confidence instead of duplicating', () => {
    const s = new UserProfileStore(storePath());
    s.appendLearned([{ category: 'team', value: 'follows FC Bayern' }]);
    const r = s.appendLearned([{ category: 'team', value: '  Follows   FC  Bayern! ' }]);
    expect(r).toEqual({ added: 0, reinforced: 1 });
    const doc = s.read();
    expect(doc.learned).toHaveLength(1);
    expect(doc.learned[0].confidence).toBeCloseTo(0.6, 5);
  });
});

describe('redact (content-free summary) + forSkills (narrow view)', () => {
  it('redact returns only counts/keys, never the raw text', () => {
    const s = new UserProfileStore(storePath());
    s.save(UserProfileSchema.parse({ expectations: ['a', 'b'], preferences: { favouriteTeams: ['FC Bayern'], secret: 'hunter2' } }));
    s.appendLearned([{ category: 'team', value: 'follows FC Bayern' }, { category: 'like', value: 'likes scifi' }]);
    const red = s.redact();
    expect(red.expectations).toBe(2);
    expect(red.learned).toBe(2);
    expect(red.learnedByCategory).toEqual({ team: 1, like: 1 });
    expect(red.preferenceKeys).toContain('secret'); // the KEY is listed; the value never is
    expect(JSON.stringify(red)).not.toContain('hunter2');
    expect(JSON.stringify(red)).not.toContain('follows FC Bayern');
  });

  it('forSkills merges preferences with high-confidence learned facts', () => {
    const s = new UserProfileStore(storePath());
    s.save(UserProfileSchema.parse({ preferences: { favouriteTeams: ['FC Bayern'], interests: ['ai'] } }));
    s.appendLearned([{ category: 'team', value: 'Borussia Dortmund', confidence: 0.9 }, { category: 'topic', value: 'rust', confidence: 0.8 }]);
    const view = s.forSkills();
    expect(view.favouriteTeams).toEqual(expect.arrayContaining(['FC Bayern', 'Borussia Dortmund']));
    expect(view.interests).toEqual(expect.arrayContaining(['ai', 'rust']));
  });
});
