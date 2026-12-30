/** BaseAdapter: shared plumbing (config access, status, chunking, polling loops). */
import { redactSecrets } from '@mercury/core';
import type { Adapter, AdapterDeps, AdapterStatus, HttpRequestInit, HttpResponse, InboundMessage, InboundSink, OutboundMessage } from './types.js';

/** Split long text into platform-sized chunks, preferring paragraph/line boundaries. */
export function chunkText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/** A person answers an approval request: "approve 7f3a", "approve 7f3a always", "/deny apr_...", "@bot approve 7f3a". */
export function approvalReply(text: string): { approve: boolean; ref: string; always?: true } | undefined {
  const m = /^(?:@\S+\s+)?(?:\/(approve|deny)(?:@\S+)?\s+(\S+)|(approve|deny)\s+(apr_\w+|[0-9a-f]{4}))(\s+always)?\s*$/i.exec(text.trim());
  if (!m) return undefined;
  const approve = (m[1] ?? m[3])!.toLowerCase() === 'approve';
  return { approve, ref: (m[2] ?? m[4])!, ...(approve && m[5] ? { always: true as const } : {}) };
}

/** An adapter failure with a machine-readable reason; `code` ends up in `AdapterStatus.code`. */
export class AdapterError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'AdapterError';
  }
}

/** A platform that asks for a longer pause than this gets its error reported instead. */
const MAX_PAUSE_MS = 30_000;

/** The reason a platform gives for a refusal: the usual fields of a JSON error, else the text itself. */
export function refusalText(body: string): string {
  let text = body;
  try {
    const d = JSON.parse(body) as { description?: unknown; message?: unknown; detail?: unknown; error?: unknown; errors?: Array<{ message?: unknown }> };
    const nested = d.error && typeof d.error === 'object' ? (d.error as { message?: unknown }).message : d.error;
    const found = [d.description, d.message, nested, d.detail, d.errors?.[0]?.message].find((v) => typeof v === 'string' && v);
    if (found) text = String(found);
  } catch {
    /* not JSON */
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** How long a platform wants us to wait after "too many requests": the header, or the field Telegram and Discord use. */
function pauseMs(res: HttpResponse, body: string): number {
  let seconds = Number(res.headers['retry-after']);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    try {
      const d = JSON.parse(body) as { retry_after?: number; parameters?: { retry_after?: number } };
      seconds = Number(d.parameters?.retry_after ?? d.retry_after);
    } catch {
      /* no hint */
    }
  }
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000;
}

export abstract class BaseAdapter implements Adapter {
  abstract readonly type: string;
  readonly textOnly: boolean = true;
  readonly canApprove: boolean = false;
  protected sink?: InboundSink;
  protected state: AdapterStatus = { connected: false };
  private loops: AbortController[] = [];
  /** The last message of each chat that is still being answered. */
  private readonly chats = new Map<string, Promise<void>>();
  private sendFailed = false;
  /** Tokens and passwords this adapter has read; they never reach a status or a log line. */
  private sensitive = new Set<string>();

  constructor(readonly name: string, protected config: Record<string, unknown>, protected deps: AdapterDeps) {}

  /** Read a config value, falling back to an environment variable. */
  protected opt(key: string, env?: string): string | undefined {
    const own = this.config[key];
    const v = typeof own === 'string' && own ? own : env ? process.env[env] : undefined;
    if (v && v.length >= 6 && /token|secret|pass|key/i.test(key)) this.sensitive.add(v);
    return v;
  }

  /** Error text without credentials (some platforms carry the token in the request URL). */
  protected safeError(err: unknown): string {
    let text = String(err);
    for (const s of this.sensitive) text = text.split(s).join('[REDACTED]').split(encodeURIComponent(s)).join('[REDACTED]');
    return redactSecrets(text).text;
  }

  protected need(key: string, env?: string): string {
    const v = this.opt(key, env);
    if (!v) throw new Error(`${this.name}: missing config "${key}"${env ? ` (or env ${env})` : ''}`);
    return v;
  }

  async start(sink: InboundSink): Promise<void> {
    this.sink = sink;
    try {
      await this.connect();
    } catch (err) {
      const safe = this.safeError(err);
      throw safe === String(err) ? err : new Error(safe.replace(/^\w*Error: /, ''));
    }
    this.state = { ...this.state, connected: true, error: undefined, code: undefined };
  }

  async stop(): Promise<void> {
    this.loops.forEach((c) => c.abort());
    this.loops = [];
    await this.disconnect();
    this.state = { ...this.state, connected: false };
  }

  /** Many chat programs keep a message that starts with "/" for themselves, so commands are shown without it. */
  typed(command: string, _chatId: string): string {
    return command;
  }

  status(): AdapterStatus {
    return this.state;
  }

  /**
   * Hand something to the platform. A refused message is an error with the platform's reason, never
   * silence: the sender would otherwise believe that it arrived. The reason also shows in the status
   * until a message gets through again. "Too many requests" is repeated once after the pause the
   * platform asks for.
   */
  protected async post(url: string, init: HttpRequestInit): Promise<HttpResponse> {
    for (let attempt = 1; ; attempt++) {
      const res = await this.deps.transport.request(url, { method: 'POST', ...init });
      if (res.ok) {
        this.delivered();
        return res;
      }
      const body = await res.text().catch(() => '');
      const pause = pauseMs(res, body);
      if (res.status === 429 && attempt === 1 && pause <= MAX_PAUSE_MS) {
        await new Promise((r) => setTimeout(r, pause));
        continue;
      }
      const reason = refusalText(body);
      throw this.refused(`${this.type}: message not accepted, HTTP ${res.status}${reason ? ` (${reason})` : ''}`, res.status === 401 || res.status === 403 ? 'unauthorized' : 'api');
    }
  }

  /** Note a refused message in the status and return the error to throw. */
  protected refused(message: string, code: string): AdapterError {
    const error = this.safeError(message);
    this.sendFailed = true;
    this.state = { ...this.state, error, code };
    return new AdapterError(error, code);
  }

  /** A message got through: a refusal noted earlier is over. */
  protected delivered(): void {
    if (!this.sendFailed) return;
    this.sendFailed = false;
    this.state = { ...this.state, error: undefined, code: undefined };
  }

  /**
   * For adapters that fetch their messages: answer one without holding up the next fetch. One chat stays in order, but
   * the answer to an approval request goes ahead, because the turn in front of it may be waiting for exactly that answer.
   */
  protected inOrder(chat: string, text: string, handle: () => Promise<void>): Promise<void> {
    const run = (): Promise<void> => handle().catch((err: unknown) => this.deps.logger.warn(`${this.name} message failed`, { error: this.safeError(err) }));
    if (approvalReply(text)) {
      void run();
      return Promise.resolve();
    }
    const next = (this.chats.get(chat) ?? Promise.resolve()).then(run);
    this.chats.set(chat, next);
    void next.then(() => {
      if (this.chats.get(chat) === next) this.chats.delete(chat);
    });
    return Promise.resolve();
  }

  /** Push an inbound message to the gateway. */
  protected async receive(msg: Omit<InboundMessage, 'platform'>): Promise<void> {
    this.state.lastActivity = new Date().toISOString();
    await this.sink?.({ ...msg, platform: this.name });
  }

  /**
   * Run `fn` repeatedly until stop() (long polling). Errors back off exponentially. The status follows:
   * the last error is shown while it lasts, two failures in a row count as "not connected", and the
   * next success clears both.
   */
  protected poll(fn: (signal: AbortSignal) => Promise<void>, intervalMs = 0): void {
    const controller = new AbortController();
    this.loops.push(controller);
    void (async () => {
      let backoff = 1000;
      let failures = 0;
      while (!controller.signal.aborted) {
        try {
          await fn(controller.signal);
          if (controller.signal.aborted) break;
          backoff = 1000;
          if (failures) this.state = { ...this.state, connected: true, error: undefined, code: undefined };
          failures = 0;
          if (intervalMs) await new Promise((r) => setTimeout(r, intervalMs));
        } catch (err) {
          if (controller.signal.aborted) break;
          const error = this.safeError(err);
          failures++;
          this.state = { ...this.state, connected: failures < 2, error, code: err instanceof AdapterError ? err.code : undefined };
          this.deps.logger.warn(`${this.name} poll failed`, { error });
          await new Promise((r) => setTimeout(r, backoff));
          backoff = Math.min(backoff * 2, 60_000);
        }
      }
    })();
  }

  protected async connect(): Promise<void> {
    /* override */
  }
  protected async disconnect(): Promise<void> {
    /* override */
  }

  abstract send(out: OutboundMessage): Promise<void>;
}
