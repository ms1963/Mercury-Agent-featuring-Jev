/**
 * Workspace & path policy (coding backbone §0.1).
 *
 * The core {@link import('./paths.js').PathJail} already resolves a path via realpath and confines
 * it to the workspace root(s) (plus any configured allowlist such as `/tmp/mercury-*`), rejecting
 * symlink escapes. This module layers an additional **deny list** on top of that confinement — paths
 * that must never be read or written *regardless of where they sit inside the workspace* — and a
 * helper that always returns a **workspace-relative** path for tool output (to save tokens).
 *
 * Dependency-free: Node built-ins only.
 */
import { relative, sep } from 'node:path';

/** Thrown when a path is inside the workspace but on the deny list. Mapped to an ERROR tool result. */
export class PathPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathPolicyError';
  }
}

/**
 * Patterns denied for ALL access (read or write). Matched against the resolved absolute path using
 * forward-slash normalisation so they are platform-independent. These are credential/secret stores
 * that an agent should never read or clobber, even when they happen to live inside the workspace.
 */
const DENY_ALL: RegExp[] = [
  /(^|\/)\.env(?!\.(?:example|sample|template|dist)$)(\.[^/]*)?$/i, // .env, .env.local, ... but not .env.example, which only shows the names
  /\.pem$/i, // TLS / private keys
  /\.key$/i, // generic private keys (id_ed25519.key, server.key, ...)
  /(^|\/)id_rsa(\.[^/]*)?$/i, // SSH private keys (id_rsa, id_rsa.pub guarded too — never needed)
  /(^|\/)id_ed25519(\.[^/]*)?$/i,
  /(^|\/)id_ecdsa(\.[^/]*)?$/i,
  /(^|\/)id_dsa(\.[^/]*)?$/i,
  /(^|\/)\.ssh(\/|$)/i, // ~/.ssh and any nested .ssh dir
  /(^|\/)\.aws(\/|$)/i, // ~/.aws credentials/config
  /(^|\/)\.gnupg(\/|$)/i, // GnuPG keyrings
  /(^|\/)\.netrc$/i, // netrc credentials
  /(^|\/)\.git-credentials$/i, // git stored credentials
  /(^|\/)\.npmrc$/i, // may carry registry auth tokens
  /(^|\/)credentials(\.json)?$/i, // common credential stores (gcloud, aws, ...)
];

/**
 * Patterns denied for WRITES only. Reading these may be legitimate (e.g. inspecting commit history),
 * but an agent must never write into git's internals and corrupt the repository.
 */
const DENY_WRITE: RegExp[] = [
  /(^|\/)\.git\//i, // anything under .git/ (objects, refs, HEAD, index, hooks, config)
];

/** Whether a file with this path holds secrets, as far as its name tells. */
export const isSecretFile = (path: string): boolean => DENY_ALL.some((re) => re.test(norm(path)));

function norm(p: string): string {
  return p.split(sep).join('/');
}

/**
 * Enforce the deny list on an already-confined absolute path. Throws {@link PathPolicyError} with an
 * actionable reason when denied. `write` extends the check to the write-only deny patterns.
 */
export function assertAllowed(absPath: string, opts: { write?: boolean } = {}): void {
  const p = norm(absPath);
  for (const re of DENY_ALL) {
    if (re.test(p)) throw new PathPolicyError(`access to ${describe(absPath)} is denied by the workspace secret/credential policy`);
  }
  if (opts.write) {
    for (const re of DENY_WRITE) {
      if (re.test(p)) throw new PathPolicyError(`writing inside git internals (.git/) is denied; use the git_* tools instead of editing ${describe(absPath)}`);
    }
  }
}

/** Short human label for an absolute path in an error (basename-ish, avoids leaking full host paths). */
function describe(absPath: string): string {
  const parts = norm(absPath).split('/').filter(Boolean);
  return parts.slice(-2).join('/') || absPath;
}

/**
 * Return `absPath` relative to the workspace root for compact, token-cheap tool output. Paths that
 * resolve outside the workspace (shouldn't happen after the jail, but defensive) are returned as-is.
 */
export function toWorkspaceRelative(workdir: string, absPath: string): string {
  const rel = relative(workdir, absPath);
  if (!rel) return '.';
  if (rel.startsWith('..') || rel.includes(`..${sep}`)) return absPath;
  return norm(rel);
}

/** Expose the deny patterns for tests/documentation (read-only copies). */
export function denyPatterns(): { all: RegExp[]; write: RegExp[] } {
  return { all: [...DENY_ALL], write: [...DENY_WRITE] };
}
