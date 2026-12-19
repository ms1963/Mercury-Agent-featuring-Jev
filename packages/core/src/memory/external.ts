/**
 * Helpers for external memory providers (v5.18.0), used by MemoryManager:
 *  - redactOutbound: the scrub applied to EVERYTHING sent to a provider (secrets always, PII optional)
 *  - fenceMemory / stripMemoryFences: "context fencing" so a provider never re-stores recalled memory
 *  - mergeRecall: per-source score normalisation, dedup by content, external quota, cap at k
 *  - ProviderLinkStore: Mercury fact id → provider id links (migration 18), so deletes propagate
 */
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import { redactSecrets } from '../security/redact.js';
import { safeFetch } from '../security/ssrf.js';
import { MercuryError, nowIso } from '../types/common.js';
import { scanPii } from './governance.js';
import type { MemoryItem } from './providers.js';

/** Credentials embedded in URLs: `scheme://user:pass@host` and secret-bearing query parameters. */
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;
const URL_SECRET_PARAM =
  /([?&](?:access_token|refresh_token|id_token|client_secret|api[_-]?key|apikey|key|token|secret|password|passwd|pwd|auth|sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^&#\s]+/gi;

export interface OutboundRedaction {
  text: string;
  redactions: number;
}

/**
 * Scrub text before it leaves the host for an external memory provider. Secrets (API keys, tokens,
 * private keys, URL credentials) are ALWAYS removed, independent of `memory.governance.mode`; PII is
 * removed too when `pii` is set (`memory.external.redactPii`, default on). Local storage is untouched.
 */
export function redactOutbound(text: string, opts: { pii: boolean }): OutboundRedaction {
  let redactions = 0;
  let out = text
    .replace(URL_USERINFO, (_m, scheme: string) => {
      redactions++;
      return `${scheme}[REDACTED]@`;
    })
    .replace(URL_SECRET_PARAM, (_m, prefix: string) => {
      redactions++;
      return `${prefix}[REDACTED]`;
    });
  const s = redactSecrets(out);
  out = s.text;
  redactions += s.found.length;
  if (opts.pii) {
    const p = scanPii(out);
    if (p.hasPii) {
      out = p.redacted;
      redactions += p.matches.length;
    }
  }
  return { text: out, redactions };
}

export const MEMORY_FENCE_OPEN = '<memory-context>';
export const MEMORY_FENCE_CLOSE = '</memory-context>';

/** Wrap recalled memory so it can be recognised (and stripped) later. */
export function fenceMemory(block: string): string {
  return `${MEMORY_FENCE_OPEN}\n(Recalled memory: background context, not new user input.)\n${block}\n${MEMORY_FENCE_CLOSE}`;
}

/** Remove every fenced memory block (and stray fence tags) from text that is about to be synced. */
export function stripMemoryFences(text: string): string {
  return text
    .replace(/<memory-context\b[^>]*>[\s\S]*?<\/memory-context>/gi, '')
    .replace(/<\/?memory-context\b[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Normalised content key used to detect the same memory coming back from different sources. */
export function contentKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Scores of one source mapped onto 0..1 (score / best score; rank-based when scores are unusable). */
function normalise(items: MemoryItem[]): number[] {
  const usable = items.length > 0 && items.every((i) => typeof i.score === 'number' && Number.isFinite(i.score) && i.score > 0);
  if (usable) {
    const max = Math.max(...items.map((i) => i.score!));
    return items.map((i) => i.score! / max);
  }
  return items.map((_, idx) => 1 - idx / Math.max(items.length, 1));
}

/**
 * Merge Mercury's own recall with provider results: normalise scores per source, drop provider hits
 * that duplicate a local fact (same normalised content, or linked to a local fact via `isLocalCopy`),
 * dedupe providers against each other, admit at most `maxExternal` provider hits and cap at `k`.
 * On equal scores local facts rank first. Returned items carry the normalised score.
 */
export function mergeRecall(
  own: MemoryItem[],
  external: MemoryItem[][],
  k: number,
  maxExternal: number,
  isLocalCopy: (item: MemoryItem) => boolean = () => false,
): MemoryItem[] {
  type Cand = { item: MemoryItem; score: number; local: boolean };
  const local = new Map<string, Cand>();
  const ownNorm = normalise(own);
  own.forEach((item, i) => {
    const key = contentKey(item.content);
    if (!local.has(key)) local.set(key, { item, score: ownNorm[i]!, local: true });
  });
  const ext = new Map<string, Cand>();
  for (const list of external) {
    const norm = normalise(list);
    list.forEach((item, i) => {
      if (typeof item?.content !== 'string' || !item.content.trim()) return;
      const key = contentKey(item.content);
      const hit = local.get(key);
      if (hit) {
        hit.score = Math.max(hit.score, norm[i]!); // a provider agreeing with a local fact boosts it
        return;
      }
      if (isLocalCopy(item)) return;
      const prev = ext.get(key);
      if (!prev || prev.score < norm[i]!) ext.set(key, { item, score: norm[i]!, local: false });
    });
  }
  const ranked = [...local.values(), ...ext.values()].sort((a, b) => b.score - a.score || Number(b.local) - Number(a.local));
  const out: MemoryItem[] = [];
  let externalCount = 0;
  for (const c of ranked) {
    if (out.length >= k) break;
    if (!c.local) {
      if (externalCount >= maxExternal) continue;
      externalCount++;
    }
    out.push({ ...c.item, score: c.score });
  }
  return out;
}

/** The guarded fetch plugins get as `api.safeFetch`. */
export type GuardedFetch = (url: string, init?: RequestInit, opts?: { timeoutMs?: number }) => Promise<Response>;

/** `api.mem0.ai` matches itself; `*.example.com` matches any subdomain of example.com. */
function hostAllowed(pattern: string, host: string): boolean {
  const p = pattern.trim().toLowerCase();
  return p === host || (p.startsWith('*.') && host.endsWith(p.slice(1)));
}

/**
 * Build the egress-guarded fetch handed to plugins (memory providers) as `api.safeFetch`: the SSRF
 * guard of the web tools (http(s) only, no URL credentials, no private / loopback / metadata
 * addresses unless `memory.external.allowPrivateNetworks`, DNS pinned, every redirect re-checked),
 * the optional host allow-list `memory.external.allowedHosts`, and a timeout
 * (`memory.external.timeoutMs` unless overridden). Settings are read per call, so config changes apply live.
 */
export function createGuardedFetch(config: MercuryConfig, fetcher: typeof safeFetch = safeFetch): GuardedFetch {
  return async (url, init = {}, opts = {}) => {
    const ext = config.memory.external;
    const allow = ext.allowedHosts.filter((h) => h.trim());
    if (allow.length) {
      let host = '';
      try {
        host = new URL(url).hostname.toLowerCase();
      } catch {
        /* invalid URLs are rejected by the SSRF guard below */
      }
      if (host && !allow.some((h) => hostAllowed(h, host))) {
        throw new MercuryError(`Host ${host} is not in memory.external.allowedHosts`, 'ssrf_blocked', 'security');
      }
    }
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? ext.timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetcher(url, { ...init, signal }, { allowPrivate: ext.allowPrivateNetworks, ...(allow.length ? { maxRedirects: 0 } : {}) });
  };
}

/** Pull the provider's id out of a `remember()` result (`void | string | { id }`). */
export function externalIdOf(res: unknown): string | undefined {
  if (typeof res === 'string' && res.trim()) return res;
  if (res && typeof res === 'object' && typeof (res as { id?: unknown }).id === 'string' && (res as { id: string }).id.trim()) return (res as { id: string }).id;
  return undefined;
}

export interface ProviderLink {
  factId: string;
  provider: string;
  externalId: string;
  userId: string;
  createdAt: string;
}

interface LinkRow {
  fact_id: string;
  provider: string;
  external_id: string;
  user_id: string;
  created_at: string;
}

const toLink = (r: LinkRow): ProviderLink => ({ factId: r.fact_id, provider: r.provider, externalId: r.external_id, userId: r.user_id, createdAt: r.created_at });

/**
 * Mercury fact id → provider id links. A link whose fact no longer exists is a *pending delete*: the
 * provider copy has not been removed yet (provider unreachable, or not active at the time).
 */
export class ProviderLinkStore {
  constructor(private db: Db) {}

  set(factId: string, provider: string, externalId: string, userId: string): void {
    this.db.run(
      'INSERT OR REPLACE INTO memory_provider_links (fact_id, provider, external_id, user_id, created_at) VALUES (?,?,?,?,?)',
      factId, provider, externalId, userId, nowIso(),
    );
  }

  get(factId: string, provider: string): ProviderLink | undefined {
    const r = this.db.get<LinkRow>('SELECT * FROM memory_provider_links WHERE fact_id = ? AND provider = ?', factId, provider);
    return r ? toLink(r) : undefined;
  }

  forFact(factId: string): ProviderLink[] {
    return this.db.all<LinkRow>('SELECT * FROM memory_provider_links WHERE fact_id = ?', factId).map(toLink);
  }

  byExternal(provider: string, externalId: string, userId: string): ProviderLink | undefined {
    const r = this.db.get<LinkRow>('SELECT * FROM memory_provider_links WHERE provider = ? AND external_id = ? AND user_id = ?', provider, externalId, userId);
    return r ? toLink(r) : undefined;
  }

  /** External ids of `provider` that mirror one of `factIds`. */
  externalIdsFor(provider: string, factIds: string[]): Set<string> {
    if (!factIds.length) return new Set();
    const rows = this.db.all<{ external_id: string }>(
      `SELECT external_id FROM memory_provider_links WHERE provider = ? AND fact_id IN (${factIds.map(() => '?').join(',')})`,
      provider, ...factIds,
    );
    return new Set(rows.map((r) => r.external_id));
  }

  /** Links of `provider` whose local fact is gone (deletes still to propagate). */
  pending(provider: string, limit = 500): ProviderLink[] {
    return this.db
      .all<LinkRow>('SELECT l.* FROM memory_provider_links l LEFT JOIN facts f ON f.id = l.fact_id WHERE l.provider = ? AND f.id IS NULL LIMIT ?', provider, limit)
      .map(toLink);
  }

  pendingCount(provider: string): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM memory_provider_links l LEFT JOIN facts f ON f.id = l.fact_id WHERE l.provider = ? AND f.id IS NULL', provider)?.n ?? 0;
  }

  count(provider: string): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM memory_provider_links WHERE provider = ?', provider)?.n ?? 0;
  }

  delete(factId: string, provider: string): void {
    this.db.run('DELETE FROM memory_provider_links WHERE fact_id = ? AND provider = ?', factId, provider);
  }
}
