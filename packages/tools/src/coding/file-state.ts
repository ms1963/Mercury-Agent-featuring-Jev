/**
 * File state tracker / read-before-write guard (coding backbone §0.2).
 *
 * Records a signature {mtimeMs, size, sha256} for every file the agent READS in a session. Before an
 * edit/overwrite of an EXISTING file, the guard requires that the file was read in this session and
 * has not changed on disk since (e.g. a formatter or a concurrent process rewrote it). This prevents
 * the agent from silently clobbering external changes it never saw.
 *
 * Session-scoped: keyed by the ToolContext session id (falling back to the run id, then a process-wide
 * key). Node built-ins only; no new dependency.
 */
import { createHash } from 'node:crypto';
import { lchownSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, sep } from 'node:path';
import type { RunFolder } from '@mercury/core';

export interface FileSig {
  mtimeMs: number;
  size: number;
  sha256: string;
}

/** session key -> (absolute path -> signature captured at last read) */
const SESSIONS = new Map<string, Map<string, FileSig>>();

const NO_SESSION = '__no_session__';

/** Thrown when a write/edit would clobber an unread or externally-modified file. */
export class ReadBeforeWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadBeforeWriteError';
  }
}

function keyOf(ctx: { sessionId?: string; runId?: string }): string {
  return ctx.sessionId || ctx.runId || NO_SESSION;
}

/** Compute the current on-disk signature of a file. */
export function signatureOf(absPath: string): FileSig {
  const st = statSync(absPath);
  const sha256 = createHash('sha256').update(readFileSync(absPath)).digest('hex');
  return { mtimeMs: st.mtimeMs, size: st.size, sha256 };
}

/** Record that a file was read in this session (called by read_file). Safe to call repeatedly. */
export function recordRead(ctx: { sessionId?: string; runId?: string }, absPath: string): void {
  let map = SESSIONS.get(keyOf(ctx));
  if (!map) {
    map = new Map();
    SESSIONS.set(keyOf(ctx), map);
  }
  try {
    map.set(absPath, signatureOf(absPath));
  } catch {
    /* unreadable file — nothing to record */
  }
}

/** Record a freshly-written signature so a subsequent edit in the same session passes the guard. */
export function recordWrite(ctx: { sessionId?: string; runId?: string; folder?: RunFolder }, absPath: string): void {
  recordRead(ctx, absPath);
  handOver(ctx.folder, absPath);
}

/**
 * Give a new file or folder, and the folders made for it, to the owner of the folder it lies in. Matters when
 * Mercury runs as root: commands in the container do not, and could otherwise not change these files.
 */
export function handOver(folder: RunFolder | undefined, absPath: string): void {
  if (!folder || process.getuid?.() !== 0) return;
  const { uid, gid } = statSync(folder.dir);
  for (let p = absPath; p.startsWith(folder.dir + sep) && lstatSync(p).uid !== uid; p = dirname(p)) lchownSync(p, uid, gid);
}

/**
 * Guard an edit/overwrite of an EXISTING file. Throws {@link ReadBeforeWriteError} when the file was
 * never read this session, or when it changed on disk since the last read. The caller must have
 * confirmed the file exists (creating a new file is exempt — don't call this for new files).
 */
export function assertReadBeforeWrite(ctx: { sessionId?: string; runId?: string }, absPath: string): void {
  const map = SESSIONS.get(keyOf(ctx));
  const prev = map?.get(absPath);
  if (!prev) {
    throw new ReadBeforeWriteError('file was not read in this session - read it first (read_file) before editing, so you edit the current content');
  }
  const now = signatureOf(absPath);
  if (now.sha256 !== prev.sha256 || now.size !== prev.size) {
    throw new ReadBeforeWriteError('File modified externally - re-read before editing');
  }
}

/** Whether a file has a recorded read signature in this session (for tests/diagnostics). */
export function wasRead(ctx: { sessionId?: string; runId?: string }, absPath: string): boolean {
  return SESSIONS.get(keyOf(ctx))?.has(absPath) ?? false;
}

/** Clear a session's tracked files (used by tests; the runtime may call on session end). */
export function clearSession(ctx: { sessionId?: string; runId?: string }): void {
  SESSIONS.delete(keyOf(ctx));
}

/** Clear ALL tracked state (tests only). */
export function clearAll(): void {
  SESSIONS.clear();
}
