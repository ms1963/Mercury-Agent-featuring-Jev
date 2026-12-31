/**
 * The conversation with one language server: JSON-RPC over its input and output, as the Language Server
 * Protocol describes it. Knows nothing about languages; `server.ts` builds on it.
 */
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

/** Lines and columns count from 0, columns in UTF-16 units, as in JavaScript strings. */
export interface Position {
  line: number;
  character: number;
}
export interface Range {
  start: Position;
  end: Position;
}

interface Message {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

interface Waiting {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  done: () => void;
}

/** The server answered with an error. */
export class LanguageServerError extends Error {
  constructor(
    message: string,
    readonly code = 0,
  ) {
    super(message);
    this.name = 'LanguageServerError';
  }
}

/** An answer larger than this is not a sensible one. */
const MAX_MESSAGE = 64 * 1024 * 1024;
const MAX_ERRORS = 4_000;

export interface ClientHandlers {
  /** A question of the server; what is returned is the answer. `undefined`: not known here. */
  onRequest: (method: string, params: unknown) => { result: unknown } | undefined;
  onNotification: (method: string, params: unknown) => void;
  onExit: (reason: string) => void;
}

export class LanguageClient {
  /** The end of what the server wrote to its error output. */
  errors = '';
  closed = false;
  private data: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private waiting = new Map<number, Waiting>();

  constructor(
    private child: ChildProcessWithoutNullStreams,
    private handlers: ClientHandlers,
  ) {
    child.stdout.on('data', (d: Buffer) => this.receive(d));
    child.stderr.on('data', (d: Buffer) => (this.errors = (this.errors + d.toString()).slice(-MAX_ERRORS)));
    child.stdin.on('error', () => undefined); // the end of the program is reported by 'close'
    child.on('error', (e) => this.close(e.message));
    child.on('close', (code, signal) => this.close(signal ? `it was stopped (${signal})` : `it ended with ${code}`));
  }

  /** Ask the server. Ends with its answer, after `timeoutMs`, or when `signal` fires. */
  request<T>(method: string, params: unknown, o: { timeoutMs: number; signal?: AbortSignal }): Promise<T> {
    if (this.closed) return Promise.reject(new LanguageServerError('the language server is not running'));
    if (o.signal?.aborted) return Promise.reject(new LanguageServerError('stopped'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const give = (why: string) => {
        this.waiting.delete(id);
        done();
        this.notify('$/cancelRequest', { id });
        reject(new LanguageServerError(why));
      };
      const timer = setTimeout(() => give(`no answer to ${method} within ${Math.round(o.timeoutMs / 1000)} s`), o.timeoutMs);
      const stop = () => give('stopped');
      const done = () => {
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', stop);
      };
      o.signal?.addEventListener('abort', stop, { once: true });
      this.waiting.set(id, { method, resolve: resolve as (v: unknown) => void, reject, done });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.closed) this.send({ jsonrpc: '2.0', method, params });
  }

  private send(m: Message): void {
    const body = Buffer.from(JSON.stringify(m));
    this.child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
  }

  private receive(d: Buffer): void {
    this.data = this.data.length ? Buffer.concat([this.data, d]) : d;
    for (;;) {
      const head = this.data.indexOf('\r\n\r\n');
      if (head < 0) return;
      const size = Number(/content-length:\s*(\d+)/i.exec(this.data.toString('latin1', 0, head))?.[1]);
      if (!Number.isFinite(size) || size > MAX_MESSAGE) {
        this.child.kill('SIGKILL');
        return this.close('it sent something that is not the language server protocol');
      }
      const end = head + 4 + size;
      if (this.data.length < end) return;
      const text = this.data.toString('utf8', head + 4, end);
      this.data = this.data.subarray(end);
      try {
        this.handle(JSON.parse(text) as Message);
      } catch {
        /* one message that cannot be read does not end the conversation */
      }
    }
  }

  private handle(m: Message): void {
    if (m.method !== undefined) {
      if (m.id === undefined) return this.handlers.onNotification(m.method, m.params);
      const answer = this.handlers.onRequest(m.method, m.params);
      return this.send({ jsonrpc: '2.0', id: m.id, ...(answer ? { result: answer.result ?? null } : { error: { code: -32601, message: `${m.method} is not supported` } }) });
    }
    const w = this.waiting.get(Number(m.id));
    if (!w) return;
    this.waiting.delete(Number(m.id));
    w.done();
    if (m.error) w.reject(new LanguageServerError(String(m.error.message).slice(0, 500), m.error.code));
    else w.resolve(m.result);
  }

  private close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiting.values()) {
      w.done();
      w.reject(new LanguageServerError(`the language server stopped: ${reason}`));
    }
    this.waiting.clear();
    this.handlers.onExit(reason);
  }
}
