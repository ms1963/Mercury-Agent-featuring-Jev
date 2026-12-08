/**
 * Features (4.1.0):
 *   1. Delete user skills — registry.remove() deletes user-created skills and refuses built-in
 *      (bundled/external) ones.
 *   2. AgentSkills.io format for every skill — validateSkillText()/isSkillCompliant() detect
 *      non-compliant SKILL.md; registry.create() rejects a non-compliant skill.
 *   3. Compliance check on install — installSkills() validates BEFORE installing and rejects a
 *      non-compliant source (compliant + non-compliant covered) without half-installing.
 *
 * Tested against real subsystems (SQLite skill store + on-disk skill dirs via isolated Mercury
 * instances); no product-code mocks.
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateSkillText, isSkillCompliant, installSkills, type MercuryError } from '@mercury/core';
import { makeMercury } from './helpers.js';

const COMPLIANT = `---
name: demo-skill
description: A demo skill used in tests. Use when verifying compliance.
metadata:
  version: 1
  tags: [test]
---
# Demo skill

Step 1. Do the thing.
Step 2. Do the other thing.
`;

/** Make a throw-away folder containing one SKILL.md with the given text. */
function skillSource(text: string, dirName = 'some-skill'): string {
  const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'skill-src-'));
  const dir = join(root, dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), text);
  return root;
}

describe('skill format validation (AgentSkills.io)', () => {
  it('accepts a compliant SKILL.md', () => {
    expect(validateSkillText(COMPLIANT)).toEqual([]);
    expect(isSkillCompliant(COMPLIANT)).toBe(true);
  });

  it('flags missing frontmatter', () => {
    const issues = validateSkillText('# Just a heading\n\nNo frontmatter here.');
    expect(issues.some((i) => i.field === 'frontmatter')).toBe(true);
    expect(isSkillCompliant('# no frontmatter')).toBe(false);
  });

  it('flags a missing/empty name and description', () => {
    const issues = validateSkillText('---\nlicense: MIT\n---\n# Body\ntext');
    expect(issues.map((i) => i.field).sort()).toEqual(['description', 'name']);
  });

  it('flags an invalid skill name', () => {
    const issues = validateSkillText('---\nname: Not A Valid Name!\ndescription: x\n---\nbody');
    expect(issues.some((i) => i.field === 'name')).toBe(true);
  });

  it('flags an empty body', () => {
    const issues = validateSkillText('---\nname: ok-name\ndescription: desc\n---\n\n   ');
    expect(issues.some((i) => i.field === 'body')).toBe(true);
  });
});

describe('creating / deleting user skills', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>> | undefined;
  afterEach(async () => { await ctx?.close(); ctx = undefined; });

  it('creates a compliant user skill and then deletes it', async () => {
    ctx = await makeMercury();
    const created = ctx.m.skills.create({ name: 'my-user-skill', description: 'Does a thing when asked.', body: '# Do\nSteps here.' });
    expect(created.source).toBe('user');
    expect(isSkillCompliant(readFileSync(created.file, 'utf8'))).toBe(true);

    ctx.m.skills.remove('my-user-skill');
    expect(ctx.m.skills.get('my-user-skill')).toBeUndefined();
    expect(existsSync(created.dir)).toBe(false);
  });

  it('rejects creating a skill with an empty body (non-compliant)', async () => {
    ctx = await makeMercury();
    expect(() => ctx!.m.skills.create({ name: 'empty-body', description: 'desc', body: '   ' })).toThrow(/AgentSkills\.io/);
  });

  it('refuses to delete a built-in (external) skill', async () => {
    // Point an extra skills dir at the repo's bundled skills; the registry loads them as `external`.
    const repoSkills = join(process.cwd(), 'skills');
    ctx = await makeMercury({ skills: { dirs: [repoSkills] } });
    const builtin = ctx.m.skills.list().find((s) => s.source !== 'user');
    expect(builtin, 'expected at least one built-in/external skill to be loaded').toBeTruthy();
    expect(() => ctx!.m.skills.remove(builtin!.meta.name)).toThrow(/only user-created skills/);
    // still there
    expect(ctx.m.skills.get(builtin!.meta.name)).toBeTruthy();
  });
});

describe('compliance check on install', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>> | undefined;
  afterEach(async () => { await ctx?.close(); ctx = undefined; });

  it('installs a compliant source', async () => {
    ctx = await makeMercury();
    const installed = installSkills(ctx.m.skills, skillSource(COMPLIANT, 'demo-skill'));
    expect(installed).toEqual(['demo-skill']);
    expect(ctx.m.skills.get('demo-skill')?.source).toBe('user');
  });

  it('rejects a non-compliant source with a clear error and installs nothing', async () => {
    ctx = await makeMercury();
    const before = ctx.m.skills.list().length;
    let err: MercuryError | undefined;
    try {
      installSkills(ctx.m.skills, skillSource('# no frontmatter at all\n\njust text', 'bad-skill'));
    } catch (e) {
      err = e as MercuryError;
    }
    expect(err, 'install should have thrown').toBeTruthy();
    expect(err!.message).toMatch(/AgentSkills\.io/);
    expect(err!.message).toMatch(/frontmatter/);
    // nothing added, and no user dir created for the bad skill
    expect(ctx.m.skills.list().length).toBe(before);
    expect(readdirSync(ctx.m.skills.userDir).includes('bad-skill')).toBe(false);
  });

  it('rejects the whole multi-skill install if ANY skill is non-compliant', async () => {
    ctx = await makeMercury();
    const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'skill-multi-'));
    mkdirSync(join(root, 'good'), { recursive: true });
    writeFileSync(join(root, 'good', 'SKILL.md'), COMPLIANT);
    mkdirSync(join(root, 'bad'), { recursive: true });
    writeFileSync(join(root, 'bad', 'SKILL.md'), '---\nname: bad\n---\n'); // missing description + body
    expect(() => installSkills(ctx!.m.skills, root)).toThrow(/Refusing to install/);
    // the compliant one must NOT have been installed either (all-or-nothing)
    expect(ctx.m.skills.get('demo-skill')).toBeUndefined();
  });
});
