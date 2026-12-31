/**
 * LLM provider interface. A provider talks to one backend (OpenAI, Anthropic, Ollama...)
 * and translates the unified schema to the backend's wire format.
 */
import type { DeltaHandler, LLMRequest, LLMResponse, ModelCapabilities, ModelInfo } from '../types/messages.js';

export interface LLMProvider {
  /** Provider id used as the model prefix, e.g. "openai" in "openai/gpt-4o". */
  readonly id: string;
  /** Wire type, e.g. "openai-compatible", "anthropic", "mock". */
  readonly type: string;
  capabilities(model: string): ModelCapabilities;
  listModels(): Promise<ModelInfo[]>;
  /** Perform a chat completion. When `onDelta` is given the provider should stream. */
  chat(req: LLMRequest, onDelta?: DeltaHandler): Promise<LLMResponse>;
  /**
   * False when the provider can not work as configured (a cloud provider without a usable API key), so
   * `auto` skips its models (v5.20.0). Says nothing about reachability. Absent means "assume ready".
   */
  ready?(): boolean;
  /** Ask the service how much this model can read, when it publishes that; `capabilities` knows it afterwards (v6.7.0). */
  learnWindow?(model: string): Promise<void>;
}

export const DEFAULT_CAPS: ModelCapabilities = {
  tools: true,
  vision: false,
  audio: false,
  video: false,
  json: true,
  streaming: true,
  contextWindow: 8192,
};

/** Heuristic capabilities from well-known model names (overridable via config model profiles). */
export function guessCapabilities(model: string): ModelCapabilities {
  const m = model.toLowerCase();
  const caps = { ...DEFAULT_CAPS };
  if (/gpt-4o|gpt-4\.1|gpt-([5-9]|\d\d)|o[134]|claude-(3|sonnet|opus|haiku)|gemini|llava|vision|pixtral|qwen.*vl|llama-?4/.test(m)) caps.vision = true;
  if (/gpt-4o-audio|gemini/.test(m)) caps.audio = true;
  if (/gpt-4o|gpt-4\.1|gpt-([5-9]|\d\d)|o[134]|claude|gemini-1\.5|gemini-2|route-llm/.test(m)) caps.contextWindow = 128_000;
  if (/claude/.test(m)) caps.contextWindow = 200_000;
  if (/gemini/.test(m)) caps.contextWindow = 1_000_000;
  if (/llama-?3|mistral|qwen|phi|gemma|deepseek/.test(m)) caps.contextWindow = 32_768;
  if (/gemma|phi-2|tinyllama|text-only|instruct-notools/.test(m)) caps.tools = false;
  return caps;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number, readonly retryable = false) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** A streamed answer may take this many times `timeoutMs` in total, as long as something keeps arriving. */
export const STREAM_TIME_FACTOR = 10;
/** Above this output limit an answer is read as a stream even when nobody watches it (see postJson). */
export const STREAM_ABOVE_TOKENS = 8_192;

/** Time limit of a streamed answer: `timeoutMs` without a sign of life, or STREAM_TIME_FACTOR times that. */
interface StreamClock {
  signal: AbortSignal;
  /** Something arrived: start counting again. */
  alive(): void;
  stop(): void;
  /** Set once the time ran out. */
  expired?: string;
}
const clocks = new WeakMap<Response, StreamClock>();

function streamClock(host: string, timeoutMs: number): StreamClock {
  const ctl = new AbortController();
  const seconds = (ms: number): string => `${Math.round(ms / 100) / 10} s`;
  const expire = (why: string) => () => {
    clock.expired = why;
    ctl.abort(new DOMException(why, 'TimeoutError'));
  };
  const silence = expire(`${host} sent nothing for ${seconds(timeoutMs)} (llm.timeoutMs)`);
  const total = setTimeout(expire(`the answer of ${host} took longer than ${seconds(timeoutMs * STREAM_TIME_FACTOR)} (${STREAM_TIME_FACTOR} times llm.timeoutMs)`), timeoutMs * STREAM_TIME_FACTOR);
  let quiet = setTimeout(silence, timeoutMs);
  total.unref?.();
  quiet.unref?.();
  const clock: StreamClock = {
    signal: ctl.signal,
    alive: () => {
      clearTimeout(quiet);
      if (clock.expired) return;
      quiet = setTimeout(silence, timeoutMs);
      quiet.unref?.();
    },
    stop: () => {
      clearTimeout(quiet);
      clearTimeout(total);
    },
  };
  return clock;
}

/** Node gives up by itself when a server sends nothing for 5 minutes. */
const NODE_LIMIT_MS = 300_000;
let patient: object | undefined;

/** For longer limits: a connection without the limit of Node, made from the same class as its own. */
async function patience(timeoutMs: number): Promise<object> {
  if (timeoutMs < NODE_LIMIT_MS) return {};
  if (!patient) await fetch('data:,'); // the class is there after the first use of fetch
  if (!patient) {
    const all = globalThis as Record<symbol, unknown>;
    // Since Node 26 the class has a new name, and the old name holds something else.
    const own = (all[Symbol.for('undici.globalDispatcher.2')] ?? all[Symbol.for('undici.globalDispatcher.1')]) as { constructor: new (o: object) => object } | undefined;
    try {
      if (own) patient = new own.constructor({ headersTimeout: 0, bodyTimeout: 0 });
    } catch {
      // This Node builds its connections in another way: its own limit stays.
    }
  }
  return patient ? { dispatcher: patient } : {};
}

/**
 * POST JSON with timeout; throws ProviderError with retryable flag for 429/5xx/network.
 *
 * Without `stream`, `timeoutMs` is the time for the whole answer. With `stream` it is the longest
 * silence: a long answer that keeps arriving is not cut in the middle (read it with sseData).
 */
export async function postJson(url: string, body: unknown, headers: Record<string, string>, signal?: AbortSignal, timeoutMs = 120_000, stream = false): Promise<Response> {
  const clock = stream ? streamClock(new URL(url).host, timeoutMs) : undefined;
  const timeout = clock?.signal ?? AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: combined, ...(await patience(timeoutMs)) });
  } catch (err) {
    clock?.stop();
    if (signal?.aborted) throw new ProviderError('aborted', undefined, false);
    throw new ProviderError(`network error calling ${new URL(url).host}: ${String(err)}`, undefined, true);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    clock?.stop();
    throw new ProviderError(`${res.status} from ${new URL(url).host}: ${text.slice(0, 500)}`, res.status, res.status === 429 || res.status >= 500);
  }
  if (clock) clocks.set(res, clock);
  return res;
}

/** Whether the server really answers with a stream (some gateways ignore `stream: true`). */
export const isEventStream = (res: Response): boolean => /event-stream/i.test(res.headers.get('content-type') ?? '');

/** Iterate over Server-Sent-Events `data:` payloads of a streaming response. */
export async function* sseData(res: Response): AsyncGenerator<string> {
  const clock = clocks.get(res);
  if (!res.body) {
    clock?.stop();
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      clock?.alive();
      buffer += decoder.decode(chunk, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line.startsWith('data:')) yield line.slice(5).trimStart();
      }
    }
  } catch (err) {
    // Not retried: part of the answer may already be on the screen of the user.
    if (clock?.expired) throw new ProviderError(`timeout: ${clock.expired}`, undefined, false);
    throw err;
  } finally {
    clock?.stop();
  }
  if (buffer.startsWith('data:')) yield buffer.slice(5).trimStart();
}
