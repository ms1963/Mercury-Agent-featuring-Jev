/** BaseAdapter: shared plumbing (config access, status, chunking, polling loops). */
import { redactSecrets } from '@mercury/core';
import type { Adapter, AdapterDeps, AdapterStatus, InboundMessage, InboundSink, OutboundMessage } from './types.js';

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

/** An adapter failure with a machine-readable reason; `code` ends up in `AdapterStatus.code`. */
export class AdapterError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'AdapterError';
  }
}

export abstract class BaseAdapter implements Adapter {
  abstract readonly type: string;
  readonly textOnly: boolean = true;
  protected sink?: InboundSink;
  protected state: AdapterStatus = { connected: false };
  private loops: AbortController[] = [];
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

  status(): AdapterStatus {
    return this.state;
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
