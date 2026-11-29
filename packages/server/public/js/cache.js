/**
 * Pure, DOM-free client-side cache for catalog-style GETs (models, tools, locale list & catalogs)
 * so navigating between panels doesn't refetch rarely-changing data. TTL-based with explicit
 * invalidation; no document/localStorage access, so it's unit-testable directly. A clock is injected
 * so TTL expiry is deterministic in tests. Re-exported from core.js as the single shared cache.
 */

/** Default time-to-live for catalog entries (5 minutes). */
export const CATALOG_TTL = 5 * 60 * 1000;

/** Create a cache instance. `now` is injectable for deterministic tests. */
export function makeCache(now = () => Date.now()) {
  const store = new Map();
  const self = {
    /** Read a value; returns undefined on miss or when older than `ttl` (ms; omit to ignore age). */
    get(key, ttl) {
      const e = store.get(key);
      if (!e) return undefined;
      if (ttl != null && now() - e.t > ttl) {
        store.delete(key);
        return undefined;
      }
      return e.v;
    },
    /** Store a value stamped with the current time; returns the value. */
    set(key, v) {
      store.set(key, { v, t: now() });
      return v;
    },
    /** Whether a fresh (within ttl) entry exists. */
    has(key, ttl) {
      return self.get(key, ttl) !== undefined;
    },
    /** Drop one entry (explicit bust after a mutation). */
    invalidate(key) {
      store.delete(key);
    },
    /** Drop every entry. */
    clear() {
      store.clear();
    },
    /** Number of stored entries (for tests/introspection). */
    get size() {
      return store.size;
    },
  };
  return self;
}

/**
 * Cache-aware loader: return the fresh cached value, else run `loader()`, store and return it.
 * Only the resolved value is cached (a rejected loader is not), so a failed fetch retries next time.
 */
export async function cachedGet(cache, key, loader, ttl = CATALOG_TTL) {
  const hit = cache.get(key, ttl);
  if (hit !== undefined) return hit;
  const v = await loader();
  return cache.set(key, v);
}
