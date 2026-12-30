/**
 * Connection test for one model (v5.20.0), behind the "Test connection" button in the LLM panel.
 *
 * It asks the model itself for one word: no fallback, no router, no mock and no cached result, so the
 * answer is about exactly this model with exactly the key and address Mercury would use for it.
 *
 *   ok       the model answered and nothing was wrong
 *   warning  the model answered, but something went wrong on the way (see `issues`)
 *   error    no answer; `code` says why
 */
import { errorMessage, MercuryError, sleep } from '../types/common.js';
import type { LLMRequest, LLMResponse } from '../types/messages.js';
import { redactSecrets } from '../security/redact.js';
import type { GenerationSettings } from './generation.js';
import { ProviderError, type LLMProvider } from './provider.js';

export type ConnectionStatus = 'ok' | 'warning' | 'error';
/** Machine-readable reasons; the Web UI translates them. */
export type ConnectionCode =
  | 'missing_key' | 'bad_key' | 'no_credit' | 'forbidden' | 'not_found' | 'rejected' | 'rate_limited'
  | 'server_error' | 'timeout' | 'unreachable' | 'not_an_api' | 'unknown_provider' | 'failed'
  | 'retried' | 'empty_reply' | 'slow' | 'tools_rejected' | 'provider_disabled' | 'model_disabled';

export interface ConnectionIssue {
  code: ConnectionCode;
  /** The provider's own words, shortened and without secrets. */
  detail?: string;
}
export interface ConnectionTest {
  status: ConnectionStatus;
  /** What went wrong: one entry for an error, one or more for a warning, none for ok. */
  issues: ConnectionIssue[];
  /** Time until the (last) answer or failure, in milliseconds. */
  latencyMs: number;
  /** The model name the server reported, and the start of its answer. */
  replyModel?: string;
  reply?: string;
}

export interface ConnectionTestOptions {
  /** Also check that the model accepts tools (for a model marked as tool-capable). */
  tools?: boolean;
  /** The settings of the model (temperature, output limit, `params`), so the test asks the way the chat does. */
  settings?: GenerationSettings;
  /** Limit per request, in milliseconds. */
  timeoutMs?: number;
  /** An answer slower than this is reported as a warning. */
  slowMs?: number;
  /** Pause before the single retry after a temporary failure. */
  retryDelayMs?: number;
}

/** Tests are run by hand, so one provider message is enough; it must never carry a key. */
const clean = (err: unknown): string => {
  const text = redactSecrets(errorMessage(err)).text.replace(/\s+/g, ' ').trim();
  // "404 from host: {"error":{"message":"…"},"user_id":…}" → "404 from host: …"
  const json = /^([^{]*)\{.*?"message" ?: ?"((?:[^"\\]|\\.)+)"/.exec(text);
  return (json ? json[1]! + json[2]!.replace(/\\(.)/g, '$1') : text).slice(0, 300);
};

/** Turn whatever a provider threw into one of the known reasons. */
export function connectionIssue(err: unknown, timedOut = false): ConnectionIssue {
  const detail = clean(err);
  if (timedOut) return { code: 'timeout' };
  if (err instanceof MercuryError) {
    if (err.code === 'missing_api_key') return { code: 'missing_key', detail };
    if (err.code === 'malformed_api_key') return { code: 'bad_key', detail };
    if (err.code === 'unknown_provider' || err.code === 'invalid_model') return { code: 'unknown_provider', detail };
    return { code: 'failed', detail };
  }
  if (err instanceof ProviderError) {
    const s = err.status;
    if (s === 401) return { code: 'bad_key', detail };
    if (s === 402) return { code: 'no_credit', detail };
    if (s === 403) return { code: 'forbidden', detail };
    if (s === 404 || (s === 400 && /model/i.test(detail) && /not (a )?(valid|found|exist)|invalid model|unknown model|does not exist/i.test(detail))) return { code: 'not_found', detail };
    if (s === 429) return { code: 'rate_limited', detail };
    if (s !== undefined && s >= 500) return { code: 'server_error', detail };
    if (s !== undefined && s >= 400) return { code: 'rejected', detail };
    if (/time(d )?out/i.test(detail)) return { code: 'timeout' };
    return { code: 'unreachable', detail };
  }
  // A 200 that is not JSON: a web page, usually because the base URL lacks "/v1".
  if (err instanceof SyntaxError) return { code: 'not_an_api', detail };
  return { code: 'failed', detail };
}

const temporary = (issue: ConnectionIssue): boolean => ['rate_limited', 'server_error', 'unreachable'].includes(issue.code);

export async function testConnection(provider: LLMProvider, model: string, opts: ConnectionTestOptions = {}): Promise<ConnectionTest> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const issues: ConnectionIssue[] = [];
  let latencyMs = 0;
  const { temperature, maxOutputTokens, extra: fields } = opts.settings ?? { extra: {} };

  const call = async (extra: Partial<LLMRequest>): Promise<{ res: LLMResponse } | { issue: ConnectionIssue }> => {
    const signal = AbortSignal.timeout(timeoutMs);
    const started = Date.now();
    try {
      return { res: await provider.chat({ model, messages: [{ role: 'user', content: 'Reply with the single word OK.' }], temperature: temperature ?? undefined, maxTokens: maxOutputTokens ?? 1024, extra: fields, signal, ...extra }) };
    } catch (err) {
      return { issue: connectionIssue(err, signal.aborted) };
    } finally {
      latencyMs = Date.now() - started;
    }
  };

  let out = await call({});
  // A server that refuses this limit of the test itself: without a limit of the user the chat sends none.
  if (maxOutputTokens === undefined && 'issue' in out && out.issue.code === 'rejected' && /max_(completion_)?tokens/.test(out.issue.detail ?? '')) out = await call({ maxTokens: undefined });
  if ('issue' in out && temporary(out.issue)) {
    const first = out.issue;
    await sleep(opts.retryDelayMs ?? 1500);
    out = await call({});
    if ('res' in out) issues.push({ code: 'retried', detail: first.detail });
  }
  if ('issue' in out) return { status: 'error', issues: [out.issue], latencyMs };

  const { res } = out;
  const answered = latencyMs;
  if (!res.content.trim()) issues.push({ code: 'empty_reply' });
  if (answered > (opts.slowMs ?? 15_000)) issues.push({ code: 'slow' });
  if (opts.tools) {
    const second = await call({ tools: [{ name: 'ping', description: 'Connection check. Do not call it.', parameters: { type: 'object', properties: {} } }] });
    if ('issue' in second) issues.push(['rejected', 'not_found'].includes(second.issue.code) ? { code: 'tools_rejected', detail: second.issue.detail } : second.issue);
  }
  return { status: issues.length ? 'warning' : 'ok', issues, latencyMs: answered, replyModel: res.model, reply: redactSecrets(res.content.trim()).text.slice(0, 80) };
}
