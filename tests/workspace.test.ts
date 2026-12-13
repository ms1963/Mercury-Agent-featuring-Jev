/**
 * Per-user workspace (v5.3.0, Feature 4).
 *
 * Guards the filesystem helpers that give every user a private 0700 directory:
 *   - sanitizeUsername is traversal-safe (no slashes, dots-only, or "..").
 *   - userWorkspaceDir stays inside the workspace root.
 *   - ensureUserWorkspace creates the dir + uploads/docs subdirs with owner-only perms (idempotent).
 *   - listUserWorkspace returns files newest-first and ignores a missing workspace.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import {
  WORKSPACE_SUBDIRS,
  ensureUserWorkspace,
  listUserWorkspace,
  sanitizeUsername,
  userWorkspaceDir,
  workspaceRoot,
} from '@mercury/core';

const root = mkdtempSync(join(tmpdir(), 'mercury-ws-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('sanitizeUsername', () => {
  it('lowercases and keeps safe word characters', () => {
    expect(sanitizeUsername('Alice.Doe-1')).toBe('alice.doe-1');
  });
  it('is traversal-safe (no slashes or parent refs leak through)', () => {
    expect(sanitizeUsername('../../etc/passwd')).not.toContain('..');
    expect(sanitizeUsername('../../etc/passwd')).not.toContain('/');
    expect(sanitizeUsername('a/b\\c')).toBe('a-b-c');
  });
  it('falls back to a stable segment for empty/exotic names', () => {
    expect(sanitizeUsername('')).toBe('user');
    expect(sanitizeUsername('...')).toBe('user');
    expect(sanitizeUsername('/////')).toBe('user');
  });
  it('caps the length', () => {
    expect(sanitizeUsername('x'.repeat(200)).length).toBeLessThanOrEqual(64);
  });
});

describe('userWorkspaceDir', () => {
  it('always resolves inside the workspace root', () => {
    const dir = userWorkspaceDir(root, '../escape');
    expect(dir.startsWith(workspaceRoot(root) + sep)).toBe(true);
  });
});

describe('ensureUserWorkspace', () => {
  it('creates the user dir + uploads/docs subdirs with 0700 perms, idempotently', () => {
    const dir = ensureUserWorkspace(root, 'bob');
    // second call must not throw
    expect(ensureUserWorkspace(root, 'bob')).toBe(dir);
    const mode = statSync(dir).mode & 0o777;
    expect(mode).toBe(0o700);
    for (const sub of WORKSPACE_SUBDIRS) {
      expect(statSync(join(dir, sub)).isDirectory()).toBe(true);
    }
  });
});

describe('listUserWorkspace', () => {
  it('returns an empty list for a user with no workspace yet', () => {
    expect(listUserWorkspace(root, 'nobody').files).toEqual([]);
  });
  it('lists files across subdirs, newest first', () => {
    const dir = ensureUserWorkspace(root, 'carol');
    writeFileSync(join(dir, 'uploads', 'old.txt'), 'a');
    writeFileSync(join(dir, 'docs', 'new.txt'), 'b');
    // Force a strictly newer mtime on the docs file.
    const future = new Date(Date.now() + 10_000);
    utimesSync(join(dir, 'docs', 'new.txt'), future, future);
    const { files } = listUserWorkspace(root, 'carol');
    expect(files.map((f) => f.name)).toContain('old.txt');
    expect(files.map((f) => f.name)).toContain('new.txt');
    expect(files[0].name).toBe('new.txt'); // newest first
    expect(files.find((f) => f.name === 'old.txt')?.subdir).toBe('uploads');
  });
});
