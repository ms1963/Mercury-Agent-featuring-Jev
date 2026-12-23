/**
 * Update check (§2af).
 *
 * Tells the user whether the running Mercury version is the latest released version by comparing
 * the running version against the newest GitHub release tag of the project repository. Deliberately
 * DOM-free and dependency-free so it can be unit-tested under the plain Node test env; the network
 * call is made through an injectable `fetchFn` (defaulting to the global `fetch`).
 *
 * All failures are swallowed: a network error, a non-OK status (including GitHub rate limiting), or a
 * release payload missing `tag_name` yields `{ latest: null, upToDate: null }` rather than throwing,
 * so the "Check for updates" button degrades gracefully offline.
 */

/** The default GitHub repository (owner/name) whose releases are the source of truth for "latest". */
const DEFAULT_REPO = 'ms1963/Mercury-Agent-featuring-Jev';

/** How long a SUCCESSFUL lookup is cached (10 minutes), keyed on repo. Failures are never cached. */
const CACHE_TTL_MS = 10 * 60 * 1000;

/** The shape returned by `checkForUpdate`. `latest`/`upToDate` are null when the check could not run. */
export interface UpdateStatus {
  current: string;
  latest: string | null;
  upToDate: boolean | null;
  url: string;
}

/** Module-level in-memory cache of successful lookups, keyed on repo. */
const cache = new Map<string, { at: number; result: UpdateStatus }>();

/** Strip a single leading 'v'/'V' from a tag, e.g. "v3.6.0" → "3.6.0". */
function stripV(tag: string): string {
  return tag.replace(/^[vV]/, '');
}

/**
 * Pure semantic-version comparison. Handles an optional leading 'v', missing minor/patch parts
 * (treated as 0) and compares major.minor.patch numerically. Pre-release/build metadata after a
 * '-' or '+' is ignored (compared only as "has a release number" — the numeric core wins). Returns
 * a negative number when a < b, 0 when equal, a positive number when a > b.
 */
export function compareSemver(a: string, b: string): number {
  const core = (s: string): number[] => {
    const cleaned = stripV(String(s ?? '').trim()).split(/[-+]/)[0];
    const parts = cleaned.split('.');
    return [0, 1, 2].map((i) => {
      const n = Number.parseInt(parts[i] ?? '0', 10);
      return Number.isFinite(n) ? n : 0;
    });
  };
  const pa = core(a);
  const pb = core(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * Fetch the latest released version from GitHub and compare it to `current`. Never throws.
 *
 * @param current The running version (e.g. the server package version).
 * @param opts.fetchFn Injectable fetch (defaults to the global `fetch`).
 * @param opts.repo  GitHub `owner/name` (defaults to the Mercury repo).
 * @param opts.now   Injectable clock (defaults to `Date.now`) for cache-TTL testability.
 */
export async function checkForUpdate(
  current: string,
  opts: { fetchFn?: typeof fetch; repo?: string; now?: () => number } = {},
): Promise<UpdateStatus> {
  const fetchFn = opts.fetchFn ?? fetch;
  const repo = opts.repo ?? DEFAULT_REPO;
  const now = opts.now ?? Date.now;
  const url = `https://github.com/${repo}/releases/latest`;

  const cached = cache.get(repo);
  if (cached && now() - cached.at < CACHE_TTL_MS) {
    // Recompute upToDate against the live `current` (only the fetched `latest` is taken from the cache).
    const latest = cached.result.latest;
    return { current, latest, upToDate: latest ? compareSemver(current, latest) >= 0 : null, url };
  }

  try {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { 'User-Agent': 'Mercury-Agent', Accept: 'application/vnd.github+json' },
    });
    if (!res || !res.ok) return { current, latest: null, upToDate: null, url };
    const body = (await res.json()) as { tag_name?: unknown };
    const tag = typeof body?.tag_name === 'string' ? body.tag_name.trim() : '';
    if (!tag) return { current, latest: null, upToDate: null, url };
    const latest = stripV(tag);
    const upToDate = compareSemver(current, latest) >= 0;
    const result: UpdateStatus = { current, latest, upToDate, url };
    cache.set(repo, { at: now(), result });
    return result;
  } catch {
    return { current, latest: null, upToDate: null, url };
  }
}

/** Test helper: clear the module-level cache (not exported through the package barrel). */
export function __clearUpdateCache(): void {
  cache.clear();
}
