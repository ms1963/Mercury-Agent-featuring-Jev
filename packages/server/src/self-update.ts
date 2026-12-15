/**
 * Self-update (§2bg).
 *
 * Extends the read-only update *check* (§2af, update-check.ts) into a self-update capability driven
 * from the Settings panel. This module holds the DOM-free, dependency-free logic so it can be
 * unit-tested under the plain Node test env:
 *   - `getVersionStatus`  — compares the running version to the newest GitHub release (tags fallback),
 *                           with a short success cache; never throws.
 *   - progress file I/O   — `readUpdateProgress` / `writeUpdateProgress` over `<dataDir>/update-status.json`.
 *   - `startUpdate`       — kicks off the detached update (two modes, see below); never throws.
 *
 * Restart strategy is layered and best-effort (documented in docs/help/updates.md):
 *   - On the VM the server runs under a HARDENED systemd unit (NoNewPrivileges/RestrictSUIDSGID), so
 *     it cannot `sudo` or restart itself, and any child it spawns is in its cgroup (killed on restart).
 *     There `MERCURY_SELF_UPDATE_MODE=pathunit`: the server only writes a trigger file into its data
 *     dir; a separate, unsandboxed `mercury-update.path`/`.service` pair runs scripts/self-update.sh
 *     (git fetch/checkout tag, npm install, npm run build, `sudo -n systemctl restart mercury`).
 *   - Elsewhere (default, e.g. a Mac started directly) the server spawns scripts/self-update.sh itself,
 *     detached; the script pulls+builds and best-effort restarts, otherwise the UI tells the user to
 *     restart Mercury manually to run the new version.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareSemver } from './update-check.js';

/** The default GitHub repository (owner/name) whose releases are the source of truth for "latest". */
const DEFAULT_REPO = 'ms1963/Mercury-Agent-featuring-Jev';

/** How long a SUCCESSFUL version lookup is cached (5 minutes), keyed on repo. Failures are not cached. */
const STATUS_CACHE_TTL_MS = 5 * 60 * 1000;

/** The file (under the data dir) the update script writes progress to and the progress endpoint reads. */
export const UPDATE_STATUS_FILE = 'update-status.json';

/** The trigger file (under the data dir) written in `pathunit` mode; a systemd .path unit watches it. */
export const UPDATE_TRIGGER_FILE = '.update-trigger';

/** The shape returned by `getVersionStatus`. `latest` is null when the check could not run. */
export interface VersionStatus {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  lastChecked: number;
  error?: string;
}

/** The phases the update script walks through, surfaced to the UI via the progress endpoint. */
export type UpdatePhase =
  | 'idle'
  | 'queued'
  | 'fetching'
  | 'checkout'
  | 'installing'
  | 'building'
  | 'restarting'
  | 'done'
  | 'error';

/** The shape read from / written to the progress file. */
export interface UpdateProgress {
  phase: UpdatePhase;
  tag: string | null;
  startedAt: number;
  updatedAt: number;
  ok: boolean;
  done: boolean;
  message?: string;
}

/** Two ways the server can kick off the update (see the module doc comment). */
export type UpdateMode = 'pathunit' | 'spawn';

/** Module-level in-memory cache of successful version lookups, keyed on repo. */
const statusCache = new Map<string, { at: number; latest: string | null }>();

/** Strip a single leading 'v'/'V' from a tag, e.g. "v5.9.0" → "5.9.0". */
function stripV(tag: string): string {
  return String(tag ?? '').replace(/^[vV]/, '').trim();
}

/**
 * Resolve the update mode from the environment. `pathunit` only when explicitly requested (the VM's
 * hardened systemd unit sets it); everything else defaults to `spawn`.
 */
export function resolveUpdateMode(env: NodeJS.ProcessEnv = process.env): UpdateMode {
  return (env.MERCURY_SELF_UPDATE_MODE ?? '').trim() === 'pathunit' ? 'pathunit' : 'spawn';
}

/**
 * Best-effort GitHub token for the version lookup: raises the rate limit / allows private repos, but
 * the lookup also works fully unauthenticated. Order: explicit env vars, then an optional secrets file
 * (the platform's connector store). NEVER thrown, NEVER logged by callers.
 */
export function readGithubToken(
  env: NodeJS.ProcessEnv = process.env,
  readFileFn: (p: string) => string = (p) => readFileSync(p, 'utf8'),
): string | undefined {
  const fromEnv = env.MERCURY_GITHUB_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const file = (env.MERCURY_GH_TOKEN_FILE ?? '/home/ubuntu/.config/abacusai_auth_secrets.json').trim();
  if (!file) return undefined;
  try {
    const json = JSON.parse(readFileFn(file)) as Record<string, unknown>;
    // Shape: { githubpat: { secrets: { github_token: { value } } } } (also accept a couple of aliases).
    for (const svc of ['githubpat', 'github_pat_ms1963', 'github']) {
      const v = (((json[svc] as Record<string, unknown>)?.secrets as Record<string, unknown>)
        ?.github_token as Record<string, unknown>)?.value;
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  } catch {
    /* no token file / unreadable / malformed — proceed unauthenticated */
  }
  return undefined;
}

/** Build the request headers for the GitHub API, adding Authorization only when a token is present. */
function ghHeaders(token?: string): Record<string, string> {
  const h: Record<string, string> = { 'User-Agent': 'Mercury-Agent', Accept: 'application/vnd.github+json' };
  if (token) h.Authorization = `token ${token}`;
  return h;
}

/**
 * Fetch the newest released version tag from GitHub. Tries `releases/latest` first; if that 404s (a
 * repo with tags but no published release), falls back to the `tags` list and picks the highest semver.
 * Never throws: returns `{ tag: null, error }` on any failure.
 */
export async function fetchLatestTag(
  opts: { fetchFn?: typeof fetch; repo?: string; token?: string } = {},
): Promise<{ tag: string | null; error?: string }> {
  const fetchFn = opts.fetchFn ?? fetch;
  const repo = opts.repo ?? DEFAULT_REPO;
  const headers = ghHeaders(opts.token);
  try {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
    if (res && res.ok) {
      const body = (await res.json()) as { tag_name?: unknown };
      const tag = typeof body?.tag_name === 'string' ? stripV(body.tag_name) : '';
      if (tag) return { tag };
    } else if (res && res.status !== 404) {
      return { tag: null, error: `GitHub API returned ${res.status}` };
    }
    // 404 (no published release) or missing tag_name → fall back to the tags list.
    const tagsRes = await fetchFn(`https://api.github.com/repos/${repo}/tags?per_page=100`, { headers });
    if (!tagsRes || !tagsRes.ok) return { tag: null, error: `GitHub API returned ${tagsRes ? tagsRes.status : 'no response'}` };
    const tags = (await tagsRes.json()) as Array<{ name?: unknown }>;
    const names = Array.isArray(tags) ? tags.map((t) => (typeof t?.name === 'string' ? stripV(t.name) : '')).filter(Boolean) : [];
    if (!names.length) return { tag: null, error: 'no releases or tags found' };
    names.sort((a, b) => compareSemver(a, b));
    return { tag: names[names.length - 1] };
  } catch (err) {
    return { tag: null, error: err instanceof Error ? err.message : 'network error' };
  }
}

/**
 * Compare the running version to the newest GitHub release. Never throws. Successful lookups are
 * cached for 5 minutes (keyed on repo); `updateAvailable` is always recomputed against the live
 * `current`. On any failure `latest` is null, `updateAvailable` false and `error` is set.
 */
export async function getVersionStatus(
  current: string,
  opts: { fetchFn?: typeof fetch; repo?: string; token?: string; now?: () => number } = {},
): Promise<VersionStatus> {
  const repo = opts.repo ?? DEFAULT_REPO;
  const now = opts.now ?? Date.now;
  const cached = statusCache.get(repo);
  if (cached && now() - cached.at < STATUS_CACHE_TTL_MS) {
    const latest = cached.latest;
    return { current, latest, updateAvailable: latest ? compareSemver(latest, current) > 0 : false, lastChecked: cached.at };
  }
  const { tag, error } = await fetchLatestTag(opts);
  if (!tag) return { current, latest: null, updateAvailable: false, lastChecked: now(), error };
  statusCache.set(repo, { at: now(), latest: tag });
  return { current, latest: tag, updateAvailable: compareSemver(tag, current) > 0, lastChecked: now() };
}

/** Test helper: clear the module-level version cache. */
export function __clearStatusCache(): void {
  statusCache.clear();
}

/** Absolute path of the progress file for a given data dir. */
export function updateStatusPath(dataDir: string): string {
  return join(dataDir, UPDATE_STATUS_FILE);
}

/** A neutral "no update in progress" record. */
export function idleProgress(): UpdateProgress {
  return { phase: 'idle', tag: null, startedAt: 0, updatedAt: 0, ok: true, done: true };
}

/** Read the update progress file. Never throws: returns an idle record when absent/unreadable. */
export function readUpdateProgress(
  dataDir: string,
  readFileFn: (p: string) => string = (p) => readFileSync(p, 'utf8'),
): UpdateProgress {
  try {
    const parsed = JSON.parse(readFileFn(updateStatusPath(dataDir))) as Partial<UpdateProgress>;
    const phase = (parsed.phase as UpdatePhase) ?? 'idle';
    return {
      phase,
      tag: typeof parsed.tag === 'string' ? parsed.tag : null,
      startedAt: Number(parsed.startedAt) || 0,
      updatedAt: Number(parsed.updatedAt) || 0,
      ok: parsed.ok !== false,
      done: typeof parsed.done === 'boolean' ? parsed.done : phase === 'done' || phase === 'error' || phase === 'idle',
      message: typeof parsed.message === 'string' ? parsed.message : undefined,
    };
  } catch {
    return idleProgress();
  }
}

/** Write the update progress file (creates the data dir if needed). Never throws. */
export function writeUpdateProgress(
  dataDir: string,
  progress: UpdateProgress,
  writeFileFn: (p: string, data: string) => void = (p, data) => writeFileSync(p, data),
): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileFn(updateStatusPath(dataDir), JSON.stringify(progress, null, 2));
  } catch {
    /* progress is best-effort — a write failure must never break the update */
  }
}

/** Options for `startUpdate`; side-effecting functions are injectable for testing. */
export interface StartUpdateOpts {
  dataDir: string;
  repoDir: string;
  tag: string;
  mode?: UpdateMode;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  /** Injectable file writer (defaults to writeFileSync); used for the progress + trigger files. */
  writeFileFn?: (p: string, data: string) => void;
  /** Injectable process spawner (defaults to child_process.spawn), used in `spawn` mode. */
  spawnFn?: typeof spawn;
}

/**
 * Kick off the self-update. Writes an initial "queued" progress record, then either writes the trigger
 * file (`pathunit` mode) or spawns scripts/self-update.sh detached (`spawn` mode). Returns the initial
 * progress record. Never throws (failures are captured into an `error` progress record and returned).
 */
export function startUpdate(opts: StartUpdateOpts): UpdateProgress {
  const now = opts.now ?? Date.now;
  const mode = opts.mode ?? resolveUpdateMode(opts.env);
  const writeFileFn = opts.writeFileFn ?? ((p: string, data: string) => writeFileSync(p, data));
  const at = now();
  const progress: UpdateProgress = { phase: 'queued', tag: opts.tag, startedAt: at, updatedAt: at, ok: true, done: false, message: 'update queued' };
  writeUpdateProgress(opts.dataDir, progress, writeFileFn);
  try {
    if (mode === 'pathunit') {
      // Only write the trigger file; the unsandboxed systemd .path/.service pair does the real work.
      mkdirSync(opts.dataDir, { recursive: true });
      writeFileFn(join(opts.dataDir, UPDATE_TRIGGER_FILE), JSON.stringify({ tag: opts.tag, at }));
    } else {
      const spawnFn = opts.spawnFn ?? spawn;
      const script = join(opts.repoDir, 'scripts', 'self-update.sh');
      const child = spawnFn('bash', [script], {
        cwd: opts.repoDir,
        detached: true,
        stdio: 'ignore',
        env: {
          ...(opts.env ?? process.env),
          MERCURY_UPDATE_TAG: opts.tag,
          MERCURY_DATA_DIR: opts.dataDir,
          MERCURY_REPO_DIR: opts.repoDir,
        },
      });
      child.unref();
    }
    return progress;
  } catch (err) {
    const failed: UpdateProgress = { phase: 'error', tag: opts.tag, startedAt: at, updatedAt: now(), ok: false, done: true, message: err instanceof Error ? err.message : 'failed to start update' };
    writeUpdateProgress(opts.dataDir, failed, writeFileFn);
    return failed;
  }
}

/** Absolute path of the trigger file for a given data dir (written in `pathunit` mode). */
export function updateTriggerPath(dataDir: string): string {
  return join(dataDir, UPDATE_TRIGGER_FILE);
}
