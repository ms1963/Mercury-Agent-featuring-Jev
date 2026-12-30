/**
 * Per-user workspace (v5.3.0).
 *
 * Every user gets a private directory under `<dataDir>/workspace/<sanitized-username>/` where their
 * uploaded attachments AND documents the agent produces for them are kept together, separate from
 * other users' files. The directory is created on demand with restrictive 0700 permissions (owner
 * only), so one user can never read another user's workspace on a shared host.
 *
 * Layout:
 *   <dataDir>/workspace/<user>/
 *     uploads/   — copies of files the user uploaded (attachments)
 *     docs/      — documents the agent generated for the user
 *
 * This module is small and pure-ish (filesystem only, no LLM/network) so it is directly testable.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { trimOf } from '../text/markup.js';

/** Restrictive owner-only permissions for a user's private workspace. */
const DIR_MODE = 0o700;

/** The two well-known subdirectories inside each user workspace. */
export const WORKSPACE_SUBDIRS = ['uploads', 'docs'] as const;
export type WorkspaceSubdir = (typeof WORKSPACE_SUBDIRS)[number];

/**
 * Turn an arbitrary username into a safe single path segment: lowercase, keep word chars / dot /
 * dash, collapse everything else to a dash, trim leading/trailing dashes, and cap the length. Falls
 * back to a stable `user` segment so an exotic username never yields an empty or traversing path.
 */
export function sanitizeUsername(username: string): string {
  const safe = trimOf((username || '').toLowerCase().replace(/[^\w.-]+/g, '-'), '-.').slice(0, 64);
  return safe || 'user';
}

/** The root workspace directory holding every user's workspace. */
export function workspaceRoot(dataDir: string): string {
  return join(dataDir, 'workspace');
}

/** Absolute path to a user's workspace directory (not created by this call). */
export function userWorkspaceDir(dataDir: string, username: string): string {
  return join(workspaceRoot(dataDir), sanitizeUsername(username));
}

/**
 * Create (if needed) a user's workspace directory and its `uploads/` and `docs/` subdirectories with
 * 0700 permissions, and return the absolute path. Idempotent and safe to call on every request.
 */
export function ensureUserWorkspace(dataDir: string, username: string): string {
  const dir = userWorkspaceDir(dataDir, username);
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  for (const sub of WORKSPACE_SUBDIRS) {
    const path = join(dir, sub);
    // Commands in the container can write here. A link in the place of a folder would lead the server's own
    // file operations out of the workspace, so it is replaced by a real folder.
    if (isLink(path)) rmSync(path);
    mkdirSync(path, { recursive: true, mode: DIR_MODE });
  }
  return dir;
}

export function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** A single file entry in a user's workspace (used by the Web UI). */
export interface WorkspaceEntry {
  name: string;
  subdir: WorkspaceSubdir;
  size: number;
  modified: string;
}

/**
 * List the files in a user's workspace (both subdirectories), newest first. Returns an empty list if
 * the workspace does not exist yet. Directories inside the subdirs are skipped.
 */
export function listUserWorkspace(dataDir: string, username: string): { dir: string; files: WorkspaceEntry[] } {
  const dir = userWorkspaceDir(dataDir, username);
  const files: WorkspaceEntry[] = [];
  for (const sub of WORKSPACE_SUBDIRS) {
    const subPath = join(dir, sub);
    if (!existsSync(subPath)) continue;
    for (const name of readdirSync(subPath)) {
      try {
        const st = statSync(join(subPath, name));
        if (!st.isFile()) continue;
        files.push({ name, subdir: sub, size: st.size, modified: st.mtime.toISOString() });
      } catch {
        /* skip unreadable entries */
      }
    }
  }
  files.sort((a, b) => b.modified.localeCompare(a.modified));
  return { dir, files };
}
