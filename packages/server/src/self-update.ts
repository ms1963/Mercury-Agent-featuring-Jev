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
 *     detached; the script pulls+builds and restarts (§2bj): via launchd (`launchctl kickstart -k`)
 *     when the LaunchAgent runs this server, otherwise by re-executing the recorded command line
 *     (PID/cwd/argv passed below). When no restart could be issued the progress record says so
 *     (`restarted: false`) and the UI shows the exact manual step.
 *   - npm installs (`npm install -g mercury-agent-jev`, e.g. Homebrew's prefix on a Mac; §2bw) have
 *     no git checkout: the package ships scripts/self-update.sh, which the server copies into the data
 *     dir and runs with MERCURY_UPDATE_KIND=npm, so it runs `npm install -g --prefix <prefix>
 *     mercury-agent-jev@<tag>` into the same place and restarts the same way. The npx cache cannot be
 *     updated in place; that case gets a clear 409 message instead of a masked 500.
 *   - package managers (§2cn): with Homebrew the same script runs `brew update` and `brew upgrade`
 *     (MERCURY_UPDATE_KIND=brew). apt, dnf, zypper, winget and Scoop need administrator rights or a
 *     stopped Mercury, so the panel shows their command instead of a button. "Latest" is what that
 *     package manager offers, not the newest GitHub release: it can be a little behind.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectPackageChannel, HOMEBREW_FORMULA, type PackageChannel } from '@mercury/core';
import { compareSemver } from './update-check.js';

/** The default GitHub repository (owner/name) whose releases are the source of truth for "latest". */
const DEFAULT_REPO = 'ms1963/Mercury-Agent-featuring-Jev';

/** How long a SUCCESSFUL version lookup is cached (5 minutes), keyed on its source. Failures are not cached. */
const STATUS_CACHE_TTL_MS = 5 * 60 * 1000;

/** `refresh: true` ("Check for updates", the update itself) skips the cache unless it is younger than this. */
const REFRESH_MIN_MS = 10 * 1000;

/** A network lookup that takes longer than this is given up (the panel then says so). */
const LOOKUP_TIMEOUT_MS = 15 * 1000;

/** An unfinished progress record older than this belongs to an update that died; it blocks nothing. */
const UPDATE_STALE_MS = 20 * 60 * 1000;

/** The file (under the data dir) the update script writes progress to and the progress endpoint reads. */
export const UPDATE_STATUS_FILE = 'update-status.json';

/** The trigger file (under the data dir) written in `pathunit` mode; a systemd .path unit watches it. */
export const UPDATE_TRIGGER_FILE = '.update-trigger';

/** The file (under the data dir) holding the server's command line, one argv entry per line (§2bj). */
export const UPDATE_ARGV_FILE = '.update-server-argv';

/** The copy of the update script (under the data dir) that npm-mode updates run (§2bw). */
export const UPDATE_SCRIPT_COPY = 'self-update.sh';

/** The name Mercury is published under on npm (must match NPM_NAME in scripts/npm-stage.mjs). */
export const NPM_PACKAGE = 'mercury-agent-jev';

/** The launchd label scripts/mercury-setup.sh installs (~/Library/LaunchAgents/com.mercury.agent.plist). */
export const DEFAULT_LAUNCHD_LABEL = 'com.mercury.agent';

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
  /** Set by the script on `done`: true only when a restart was actually issued (§2bj). */
  restarted?: boolean;
}

/** Two ways the server can kick off the update (see the module doc comment). */
export type UpdateMode = 'pathunit' | 'spawn';

/** Module-level in-memory cache of successful version lookups, keyed on source (`github:<repo>` / `npm:<package>`). */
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
    const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, { headers, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    if (res && res.ok) {
      const body = (await res.json()) as { tag_name?: unknown };
      const tag = typeof body?.tag_name === 'string' ? stripV(body.tag_name) : '';
      if (tag) return { tag };
    } else if (res && res.status !== 404) {
      return { tag: null, error: githubError(res.status) };
    }
    // 404 (no published release) or missing tag_name → fall back to the tags list.
    const tagsRes = await fetchFn(`https://api.github.com/repos/${repo}/tags?per_page=100`, { headers, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    if (!tagsRes || !tagsRes.ok) return { tag: null, error: tagsRes ? githubError(tagsRes.status) : 'GitHub API returned no response' };
    const tags = (await tagsRes.json()) as Array<{ name?: unknown }>;
    const names = Array.isArray(tags) ? tags.map((t) => (typeof t?.name === 'string' ? stripV(t.name) : '')).filter(Boolean) : [];
    if (!names.length) return { tag: null, error: 'no releases or tags found' };
    names.sort((a, b) => compareSemver(a, b));
    return { tag: names[names.length - 1] };
  } catch (err) {
    return { tag: null, error: networkError('api.github.com', err) };
  }
}

/** 403/429 without a token is GitHub's hourly limit per network address, not a permission problem. */
function githubError(status: number): string {
  const limited = status === 403 || status === 429;
  return `GitHub API returned ${status}${limited ? ' (hourly limit for requests without a GitHub token; try again within the hour)' : ''}`;
}

/**
 * The newest version on the npm registry (dist-tag `latest`). This, and not the GitHub release, is what
 * an npm install can really be updated to: the package appears a few minutes after the release, and an
 * update started in between would fail with "version not found". Never throws.
 */
export async function fetchLatestNpmVersion(
  opts: { fetchFn?: typeof fetch; npmPackage?: string } = {},
): Promise<{ tag: string | null; error?: string }> {
  const fetchFn = opts.fetchFn ?? fetch;
  try {
    const res = await fetchFn(`https://registry.npmjs.org/${opts.npmPackage ?? NPM_PACKAGE}/latest`, {
      headers: { 'User-Agent': 'Mercury-Agent', Accept: 'application/json' },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (!res || !res.ok) return { tag: null, error: `the npm registry returned ${res ? res.status : 'no response'}` };
    const body = (await res.json()) as { version?: unknown };
    const tag = typeof body?.version === 'string' ? stripV(body.version) : '';
    return tag ? { tag } : { tag: null, error: 'the npm registry returned no version' };
  } catch (err) {
    return { tag: null, error: networkError('registry.npmjs.org', err) };
  }
}

/** The newest version the package manager offers (its formula, manifest or catalog). Never throws. */
export async function fetchLatestPackageVersion(
  channel: PackageChannel,
  opts: { fetchFn?: typeof fetch } = {},
): Promise<{ tag: string | null; error?: string }> {
  const host = new URL(channel.latest.url).host;
  try {
    const res = await (opts.fetchFn ?? fetch)(channel.latest.url, {
      headers: { 'User-Agent': 'Mercury-Agent' },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (res?.status === 404) return { tag: null, error: `${channel.label} does not list Mercury yet` };
    if (!res || !res.ok) return { tag: null, error: `${host} returned ${res ? res.status : 'no response'}` };
    const tag = channel.latest.read(await res.text());
    return tag ? { tag } : { tag: null, error: `${channel.label} names no version` };
  } catch (err) {
    return { tag: null, error: networkError(host, err) };
  }
}

/** One readable line for a failed lookup ("fetch failed" alone does not say what was not reachable). */
function networkError(host: string, err: unknown): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } } | undefined;
  if (e?.name === 'TimeoutError') return `${host} did not answer within ${LOOKUP_TIMEOUT_MS / 1000} seconds`;
  const detail = e?.cause?.code ?? e?.message ?? 'network error';
  return `${host} could not be reached (${detail})`;
}

/**
 * Compare the running version to the newest release. Never throws. `source: 'npm'` asks the npm registry
 * (npm installs), `channel` asks the package manager's own list, otherwise the GitHub releases are used
 * (git checkouts). Successful lookups are cached
 * for 5 minutes; `refresh` skips a cache entry older than 10 seconds. `updateAvailable` is always
 * recomputed against the live `current`. When a lookup fails, `error` says why and the last known
 * `latest` (if any) is kept, so one failed request does not grey out the button.
 */
export async function getVersionStatus(
  current: string,
  opts: { fetchFn?: typeof fetch; repo?: string; token?: string; now?: () => number; source?: 'github' | 'npm'; npmPackage?: string; channel?: PackageChannel; refresh?: boolean } = {},
): Promise<VersionStatus> {
  const now = opts.now ?? Date.now;
  const key = opts.channel ? `package:${opts.channel.channel}` : opts.source === 'npm' ? `npm:${opts.npmPackage ?? NPM_PACKAGE}` : `github:${opts.repo ?? DEFAULT_REPO}`;
  const available = (latest: string | null): boolean => (latest ? compareSemver(latest, current) > 0 : false);
  const cached = statusCache.get(key);
  if (cached && now() - cached.at < (opts.refresh ? REFRESH_MIN_MS : STATUS_CACHE_TTL_MS)) {
    return { current, latest: cached.latest, updateAvailable: available(cached.latest), lastChecked: cached.at };
  }
  const { tag, error } = opts.channel ? await fetchLatestPackageVersion(opts.channel, opts) : opts.source === 'npm' ? await fetchLatestNpmVersion(opts) : await fetchLatestTag(opts);
  if (!tag) {
    const known = cached?.latest ?? null;
    return { current, latest: known, updateAvailable: available(known), lastChecked: cached?.at ?? now(), error };
  }
  statusCache.set(key, { at: now(), latest: tag });
  return { current, latest: tag, updateAvailable: available(tag), lastChecked: now() };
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
      ...(typeof parsed.restarted === 'boolean' ? { restarted: parsed.restarted } : {}),
    };
  } catch {
    return idleProgress();
  }
}

/** Is an update running right now (a second one must not start, and the panel resumes showing it)? */
export function isUpdateRunning(p: UpdateProgress, now: number = Date.now()): boolean {
  return !p.done && p.phase !== 'idle' && now - p.updatedAt < UPDATE_STALE_MS;
}

/**
 * Correct a progress record the script could not finish. A service manager that stops the whole process
 * group (a systemd unit, a container) also ends the script right after it asked for the restart, so the
 * file stays on "restarting" although the new version runs. When this server already IS the requested
 * version, the update is done; a record nobody has written to for 20 minutes is reported as failed.
 */
export function settleProgress(p: UpdateProgress, running: string, now: number = Date.now()): UpdateProgress {
  if (p.done || p.phase === 'idle') return p;
  if (p.phase === 'restarting' && p.tag && compareSemver(running, p.tag) >= 0) {
    return { ...p, phase: 'done', ok: true, done: true, restarted: true, message: `updated to v${stripV(p.tag)} and restarted` };
  }
  if (isUpdateRunning(p, now)) return p;
  return { ...p, phase: 'error', ok: false, done: true, message: `the update stopped during "${p.phase}" without a result (see logs/self-update.log in the data directory). You can start it again.` };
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

/** Absolute path of the argv file for a given data dir (written in `spawn` mode). */
export function serverArgvPath(dataDir: string): string {
  return join(dataDir, UPDATE_ARGV_FILE);
}

/**
 * The launchd label of the job running this server, for `launchctl kickstart -k gui/<uid>/<label>`.
 * MERCURY_LAUNCHD_LABEL wins; otherwise launchd's XPC_SERVICE_NAME, but only when it looks like a real
 * job label (a Terminal-started process inherits "0" or an "application.*" app id, which are not
 * kickstartable); otherwise the label mercury-setup.sh installs.
 */
export function resolveLaunchdLabel(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.MERCURY_LAUNCHD_LABEL ?? '').trim();
  if (/^[A-Za-z0-9._-]+$/.test(explicit)) return explicit;
  const xpc = (env.XPC_SERVICE_NAME ?? '').trim();
  if (/^[A-Za-z0-9._-]+$/.test(xpc) && xpc !== '0' && !xpc.startsWith('application.')) return xpc;
  return DEFAULT_LAUNCHD_LABEL;
}

/**
 * Default checkout to update when MERCURY_REPO_DIR is unset: the repo this module was built from
 * (packages/server/dist/self-update.js → three levels up), falling back to the process cwd. Using the
 * cwd alone broke the Mac case where `mercury serve` is started from another directory (§2bj).
 */
export function defaultRepoDir(
  moduleUrl: string = import.meta.url,
  cwd: string = process.cwd(),
  exists: (p: string) => boolean = existsSync,
): string {
  try {
    const root = resolve(dirname(fileURLToPath(moduleUrl)), '..', '..', '..');
    if (exists(join(root, 'scripts', 'self-update.sh'))) return root;
  } catch {
    /* non-file URL — fall back to the cwd */
  }
  return cwd;
}

/** How the running server was installed (mirrors detectInstall in packages/cli/src/npm-update.ts). */
export type InstallKind = 'git' | 'npm-global' | 'npm-local' | 'npx' | 'package' | 'unknown';

/** Where the running server lives and how `startUpdate` has to update it (§2bw). */
export interface SelfUpdateInstall {
  kind: InstallKind;
  /** The install root: the git checkout, or the `mercury-agent-jev` package directory. */
  root: string;
  /** npm-global only: the npm prefix the package lives under (`<prefix>/lib/node_modules/...`). */
  prefix?: string;
  /** npm-local only: the project whose node_modules holds the package. */
  projectDir?: string;
  /** package only: the package manager that installed the copy (§2cn). */
  channel?: PackageChannel;
}

/**
 * Work out how the running server was installed. In a git checkout this module is
 * packages/server/dist/self-update.js (the repo root is three levels up); in the npm package it is
 * <pkg>/node_modules/@mercury/server/dist/self-update.js (the package root is four levels up).
 * Never throws; `unknown` (root = cwd) when neither layout matches.
 */
export function detectServerInstall(
  moduleUrl: string = import.meta.url,
  fs: { exists(p: string): boolean; read(p: string): string } = { exists: existsSync, read: (p) => readFileSync(p, 'utf8') },
  cwd: string = process.cwd(),
): SelfUpdateInstall {
  let dir: string;
  try {
    dir = dirname(fileURLToPath(moduleUrl));
  } catch {
    return { kind: 'unknown', root: cwd };
  }
  const repo = resolve(dir, '..', '..', '..');
  if (fs.exists(join(repo, '.git')) || fs.exists(join(repo, 'scripts', 'self-update.sh'))) return { kind: 'git', root: repo };
  const root = resolve(dir, '..', '..', '..', '..');
  let name: unknown;
  try {
    name = (JSON.parse(fs.read(join(root, 'package.json'))) as { name?: unknown }).name;
  } catch {
    name = undefined;
  }
  if (name !== NPM_PACKAGE) return { kind: 'unknown', root: cwd };
  const channel = detectPackageChannel(root, fs);
  if (channel) return { kind: 'package', root, channel };
  if (/[\\/]_npx[\\/]/.test(root)) return { kind: 'npx', root };
  const nodeModules = dirname(root);
  if (basename(nodeModules) !== 'node_modules') return { kind: 'unknown', root: cwd };
  const above = dirname(nodeModules);
  if (fs.exists(join(above, 'package.json'))) return { kind: 'npm-local', root, projectDir: above };
  return { kind: 'npm-global', root, prefix: basename(above) === 'lib' ? dirname(above) : above };
}

/**
 * Is `origin` the release repository? Accepts the canonical repo and its GitHub redirect alias
 * (ms1963/mercury_agent). Returns a warning string otherwise, undefined when fine or unknown.
 */
export function originWarning(originUrl: string | undefined, repo: string = DEFAULT_REPO): string | undefined {
  const url = (originUrl ?? '').trim();
  if (!url) return undefined;
  const norm = url.toLowerCase().replace(/\.git$/, '');
  if (norm.endsWith(repo.toLowerCase()) || norm.endsWith('ms1963/mercury_agent')) return undefined;
  return `this checkout's origin is ${url}, not https://github.com/${repo}; the update looks for release tags there`;
}

/**
 * The `origin` URL of a checkout, read from `<repoDir>/.git/config` (no git process needed), with
 * any embedded credentials stripped. Undefined when absent/unreadable. Never throws.
 */
export function readOriginUrl(
  repoDir: string,
  readFileFn: (p: string) => string = (p) => readFileSync(p, 'utf8'),
): string | undefined {
  try {
    let inOrigin = false;
    for (const raw of readFileFn(join(repoDir, '.git', 'config')).split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('[')) { inOrigin = /^\[remote\s+"origin"\]$/.test(line); continue; }
      const m = inOrigin ? /^url\s*=\s*(.+)$/.exec(line) : null;
      if (m) return m[1].trim().replace(/\/\/[^/@\s]+@/, '//');
    }
  } catch {
    /* not a plain git checkout (or unreadable) */
  }
  return undefined;
}

/** Process facts passed to the script so it can restart the server (injectable for tests). */
export interface ServerProcessInfo {
  execPath: string;
  execArgv: string[];
  argv: string[];
  pid: number;
  cwd: string;
}

/** Options for `startUpdate`; side-effecting functions are injectable for testing. */
export interface StartUpdateOpts {
  dataDir: string;
  repoDir: string;
  tag: string;
  mode?: UpdateMode;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  /** Running version (passed to the script's downgrade guard as MERCURY_CURRENT_VERSION). */
  currentVersion?: string;
  /** This server's process facts (defaults to the live `process`), used in `spawn` mode. */
  processInfo?: ServerProcessInfo;
  /** Injectable existence check for the script (defaults to existsSync), used in `spawn` mode. */
  existsFn?: (p: string) => boolean;
  /** Injectable file writer (defaults to writeFileSync); used for the progress + trigger files. */
  writeFileFn?: (p: string, data: string) => void;
  /** Injectable process spawner (defaults to child_process.spawn), used in `spawn` mode. */
  spawnFn?: typeof spawn;
  /** How the server was installed (`detectServerInstall()`); omitted = the git checkout at repoDir. */
  install?: SelfUpdateInstall;
  /** Injectable file copier (defaults to copyFileSync), used for the npm-mode script copy. */
  copyFileFn?: (from: string, to: string) => void;
  /** Platform (defaults to process.platform); the update script needs bash, so not on Windows. */
  platform?: NodeJS.Platform;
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
      const existsFn = opts.existsFn ?? existsSync;
      const install = opts.install;
      const npmMode = install?.kind === 'npm-global' || install?.kind === 'npm-local';
      const brew = install?.kind === 'package' && install.channel?.inPlace ? install.channel : undefined;
      if (install?.channel && !brew) {
        const { label, update } = install.channel;
        throw new Error(`Mercury was installed with ${label}, so ${label} has to do the update: ${update} . Then start Mercury again.`);
      }
      const packaged = npmMode || !!brew;
      if (install?.kind === 'npx') {
        throw new Error('Mercury runs from the npx cache, which cannot be updated in place. Stop it and start the new version with: npx mercury-agent-jev@latest serve');
      }
      if ((opts.platform ?? process.platform) === 'win32') {
        throw new Error('the Web UI update needs bash, which Windows does not have. Update from a terminal with: mercury update, then restart Mercury.');
      }
      const repoDir = packaged ? install!.root : opts.repoDir;
      const script = join(repoDir, 'scripts', 'self-update.sh');
      if (!existsFn(script)) {
        throw new Error(
          packaged
            ? `this npm install has no update script (${script}). Update once from a terminal with: mercury update, then restart Mercury.`
            : `self-update script not found at ${script}. Installed from npm? Update from a terminal with: mercury update. ` +
                'Running a git checkout elsewhere? Set MERCURY_REPO_DIR to it and restart Mercury.',
        );
      }
      // npm and Homebrew replace the package directory while the update runs, so they run a copy of the
      // script from the data dir, with the data dir as cwd (never inside the package being replaced).
      let runScript = script;
      if (packaged) {
        mkdirSync(opts.dataDir, { recursive: true });
        runScript = join(opts.dataDir, UPDATE_SCRIPT_COPY);
        (opts.copyFileFn ?? copyFileSync)(script, runScript);
      }
      const baseEnv = opts.env ?? process.env;
      const proc: ServerProcessInfo = opts.processInfo ?? {
        execPath: process.execPath,
        execArgv: process.execArgv,
        argv: process.argv,
        pid: process.pid,
        cwd: process.cwd(),
      };
      // The exact command line to relaunch this server with (node + flags + script + args), one per
      // line so the bash 3.2 script can read it without word splitting.
      const argvFile = serverArgvPath(opts.dataDir);
      const argvLines = [proc.execPath, ...proc.execArgv, ...proc.argv.slice(1)];
      let argvOk = !argvLines.some((a) => /[\r\n]/.test(a));
      if (argvOk) {
        try {
          writeFileFn(argvFile, argvLines.join('\n') + '\n');
        } catch {
          argvOk = false;
        }
      }
      const env: NodeJS.ProcessEnv = {
        ...baseEnv,
        MERCURY_UPDATE_TAG: opts.tag,
        MERCURY_DATA_DIR: opts.dataDir,
        MERCURY_REPO_DIR: repoDir,
        // launchd starts jobs with a bare PATH; tell the script where this node (and its npm) live.
        MERCURY_NODE_BIN_DIR: dirname(proc.execPath),
        MERCURY_SERVER_PID: String(proc.pid),
        MERCURY_SERVER_CWD: proc.cwd,
        MERCURY_LAUNCHD_LABEL: resolveLaunchdLabel(baseEnv),
        ...(argvOk ? { MERCURY_SERVER_ARGV_FILE: argvFile } : {}),
        ...(opts.currentVersion ? { MERCURY_CURRENT_VERSION: opts.currentVersion } : {}),
        MERCURY_UPDATE_KIND: brew ? 'brew' : npmMode ? 'npm' : 'git',
        ...(brew
          ? {
              MERCURY_BREW_PREFIX: brew.prefix ?? '',
              MERCURY_BREW_FORMULA: HOMEBREW_FORMULA,
              // `brew services` on Linux starts a systemd user unit of this name.
              MERCURY_SERVICE_NAME: baseEnv.MERCURY_SERVICE_NAME ?? 'homebrew.mercury-agent',
            }
          : {}),
        ...(npmMode && install
          ? {
              MERCURY_NPM_PACKAGE: NPM_PACKAGE,
              ...(install.prefix ? { MERCURY_NPM_PREFIX: install.prefix } : {}),
              ...(install.projectDir ? { MERCURY_NPM_PROJECT: install.projectDir } : {}),
            }
          : {}),
      };
      const child = spawnFn('bash', [runScript], { cwd: packaged ? opts.dataDir : repoDir, detached: true, stdio: 'ignore', env });
      // If the script dies before reporting anything (e.g. bash missing), don't leave the UI on "queued".
      const markFailed = (message: string): void => {
        const cur = readUpdateProgress(opts.dataDir);
        if (cur.phase === 'queued' && cur.startedAt === at) {
          writeUpdateProgress(opts.dataDir, { phase: 'error', tag: opts.tag, startedAt: at, updatedAt: now(), ok: false, done: true, message }, writeFileFn);
        }
      };
      child.on?.('error', (err: Error) => markFailed(`could not start the update script: ${err.message}`));
      child.on?.('exit', (code: number | null) => {
        if (code) markFailed(`the update script exited with code ${code} before reporting progress (see ${join(opts.dataDir, 'logs', 'self-update.log')})`);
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
