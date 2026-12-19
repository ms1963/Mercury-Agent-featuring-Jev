/**
 * Shared JSON-over-HTTP client for remote memory provider plugins (v5.18.0).
 *
 * Why it lives in core and reaches plugins as `api.createHttpClient(...)` instead of as a shared file
 * under plugins/: an installed plugin is a copied folder in `<dataDir>/plugins`, where neither a
 * repo-relative import nor `@mercury/core` resolves (global npm and Docker installs); the plugin API
 * object always does. It is built on the egress-guarded fetch (`api.safeFetch`), so the SSRF guard,
 * `memory.external.allowedHosts` and the timeout always apply. No dependencies, no vendor SDKs, and it
 * never logs: header values (API keys) and secrets are scrubbed from every error message it builds.
 */
import { redactSecrets } from '../security/redact.js';
import { MercuryError, errorMessage } from '../types/common.js';
import type { GuardedFetch } from './external.js';

export interface ProviderHttpClientOptions {
  /** Provider name used in error messages, e.g. 'mem0'. */
  name: string;
  /** Base URL without a trailing path, e.g. `http://localhost:8888`. */
  baseUrl: string;
  /** Sent with every request (auth headers). Their values never appear in errors. */
  headers?: Record<string, string>;
  /** Default per-request timeout in ms; unset = `memory.external.timeoutMs`. */
  timeoutMs?: number;
}

export interface ProviderHttpRequest {
  /** JSON-encoded as the request body (sets `content-type: application/json`). */
  body?: unknown;
  /** Query parameters; undefined values are skipped. */
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
  /** Statuses resolved as `undefined` instead of thrown, e.g. `[404]` where "missing" means "empty". */
  allowStatus?: number[];
  timeoutMs?: number;
}

export interface ProviderHttpClient {
  readonly baseUrl: string;
  /** Send a request; resolves the parsed JSON body (raw text if not JSON, undefined if empty). */
  request(method: string, path: string, req?: ProviderHttpRequest): Promise<unknown>;
}

/** A non-2xx answer from a provider. `upstreamStatus` is the provider's HTTP status. */
export class ProviderHttpError extends MercuryError {
  constructor(
    message: string,
    readonly upstreamStatus: number,
  ) {
    super(message, 'provider_http', 'memory', 502);
    this.name = 'ProviderHttpError';
  }
}

const EXCERPT_CHARS = 200;

/** Remove header values (keys) and known secret shapes, collapse whitespace, cap the length. */
function scrub(text: string, hidden: string[]): string {
  let out = text;
  for (const v of hidden) out = out.split(v).join('[REDACTED]');
  out = redactSecrets(out).text.replace(/\s+/g, ' ').trim();
  return out.length > EXCERPT_CHARS ? `${out.slice(0, EXCERPT_CHARS)}...` : out;
}

/**
 * Build the factory plugins get as `api.createHttpClient`. Each client joins `baseUrl` + path, sends
 * JSON, applies the timeout and turns failures into short, key-free errors:
 *   `<name> <METHOD> <path> -> HTTP <status>: <body excerpt>`  (ProviderHttpError, code provider_http)
 *   `<name> <METHOD> <path> failed: <reason>`                    (code provider_unreachable)
 * Guard denials keep their code (`ssrf_blocked`), prefixed with `<name> <METHOD> <path>: `.
 */
export function createProviderHttpClientFactory(fetch: GuardedFetch): (opts: ProviderHttpClientOptions) => ProviderHttpClient {
  return (opts) => {
    const base = opts.baseUrl.trim().replace(/\/+$/, '');
    const headers = { ...(opts.headers ?? {}) };
    // Header values (4+ chars) and their key-like parts (8+ chars, e.g. the key after "Token ") are hidden in errors.
    const hidden = Object.values(headers).flatMap((v) => [v, ...v.split(/\s+/).filter((part) => part.length >= 8)]).filter((v) => v.length >= 4);
    return {
      baseUrl: base,
      async request(method, path, req = {}) {
        const m = method.toUpperCase();
        const p = path.startsWith('/') ? path : `/${path}`;
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) qs.set(k, String(v));
        const search = qs.toString();
        const url = `${base}${p}${search ? `?${search}` : ''}`;
        const h: Record<string, string> = { accept: 'application/json', ...headers };
        if (req.body !== undefined) h['content-type'] = 'application/json';
        const timeoutMs = req.timeoutMs ?? opts.timeoutMs;
        const where = `${opts.name} ${m} ${p}`;
        let res: Response;
        try {
          res = await fetch(url, { method: m, headers: h, body: req.body === undefined ? undefined : JSON.stringify(req.body), signal: req.signal }, timeoutMs ? { timeoutMs } : {});
        } catch (err) {
          if (err instanceof MercuryError) {
            // Guard denials keep their code; a blocked localhost / LAN provider gets the fix as a hint.
            const hint = /private network|internal host/i.test(err.message) ? ' (self-hosted provider? set memory.external.allowPrivateNetworks: true)' : '';
            throw new MercuryError(`${where}: ${scrub(err.message, hidden)}${hint}`, err.code, err.helpTopic, err.status);
          }
          const name = (err as { name?: string })?.name;
          const cause = (err as { cause?: { code?: unknown } })?.cause?.code;
          const reason =
            name === 'TimeoutError' ? `timed out${timeoutMs ? ` after ${timeoutMs} ms` : ''}` : name === 'AbortError' ? 'aborted' : `${errorMessage(err)}${typeof cause === 'string' ? ` (${cause})` : ''}`;
          throw new MercuryError(`${where} failed: ${scrub(reason, hidden)}`, 'provider_unreachable', 'memory', 502);
        }
        const text = await res.text().catch(() => '');
        if (!res.ok) {
          if (req.allowStatus?.includes(res.status)) return undefined;
          throw new ProviderHttpError(`${where} -> HTTP ${res.status}${text.trim() ? `: ${scrub(text, hidden)}` : ''}`, res.status);
        }
        if (!text.trim()) return undefined;
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return text;
        }
      },
    };
  };
}
